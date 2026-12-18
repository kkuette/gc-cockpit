// « Remis » dès l'accusé, suivi de la livraison, ordre des envois d'un maire (gc-cockpit#106, WI-2 : BR-9 à BR-15, BR-23 ;
// AC-3, AC-5 ; TS-4 ; conditions C-1 partie 2 et C-3, points mineurs 1 et 3 de la revue du plan). Tout est factice : tmux et Gas City
// (réponse retenue que l'essai libère après avoir avancé l'horloge injectée), noms `projet-a`, `maire-1`. Jamais une session vivante.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { GARDE_ISSUE_MS, MAX_EN_ATTENTE } from '../maire.ts';
import { Pieces } from '../pieces.ts';
import { RE_LIGNE_MESURE_106 } from './reference-93.ts';
import * as E from './fixtures-ecrans.ts';
import { attendre, fauxGasCity, MaireMesure, monde, portFerme, SID, TEXTE, TMP, tous } from './fixtures-envoi.ts';

interface Livraison {
  id: string;
  etat: 'livre' | 'echec';
  erreur?: string;
}
const livraisons = (m: MaireMesure): Livraison[] | undefined => m.etat().livraisons as Livraison[] | undefined;
const S1 = 'a1b2c3d4';
const S2 = 'a1b2c3d5';
const S3 = 'a1b2c3d6';
const S4 = 'a1b2c3d7';
const S5 = 'a1b2c3d8';
const ENVOI_EN_COURS = /^Error: 409 un envoi est en cours/;
// Toute ligne de mesure de ces essais est de la grammaire fermée (la même que celle que la recette 11 écarte, ligne entière).
const lignesBonnes = (m: MaireMesure): void => {
  for (const l of m.mesures()) assert.match(l, RE_LIGNE_MESURE_106, `la ligne sort de la grammaire : ${l}`);
};
const remis = (id: string) => ({ status: 'remis', id });
// Une question du maire (AskUserQuestion, sans réponse) arrive dans le fil : `question()` devient non nul.
const poserQuestion = (m: MaireMesure): void => {
  m.merge([
    {
      uuid: 'u3',
      type: 'assistant',
      timestamp: '2026-10-16T17:40:00Z',
      message: { role: 'assistant', id: 'msg_b', content: [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Lequel ?', header: 'Choix', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] } }] },
    },
  ]);
};

describe('« remis » dès l’accusé, la livraison suit à part (BR-9, BR-10, BR-11, BR-13, AC-3)', () => {
  it('submit de 19 s retenu par le faux Gas City : « remis » avant la fin, puis l’issue « livre » ; exactement un submit', async () => {
    const { gc, m } = await monde({ latence: 400 });
    gc.retenir();
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), remis(S1));
    await gc.arrivee(1);
    assert.equal(livraisons(m), undefined, 'rien n’est publié avant l’issue');
    m.t += 19_000;
    gc.relacher();
    await attendre(() => livraisons(m) !== undefined, 'l’issue de la livraison');
    assert.deepEqual(livraisons(m), [{ id: S1, etat: 'livre' }]);
    assert.deepEqual(gc.soumis(), [TEXTE], 'un seul submit');
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 400 ms · gc 19000 ms · total 19400 ms · livré']);
    assert.equal(m['envoisEnVol'], 0);
    lignesBonnes(m);
  });

  it('sans `suivi` : la réponse est celle de Gas City, rien n’est publié', async () => {
    const { gc, m } = await monde();
    assert.deepEqual(await m.envoyer(TEXTE), { status: 'accepted' });
    assert.equal(livraisons(m), undefined);
    assert.ok(!('livraisons' in m.etat()), 'champ omis, pas vide');
    assert.deepEqual(gc.soumis(), [TEXTE]);
  });

  it('500 après l’accusé : issue « echec » avec le message du serveur, jamais un rejet de la commande', async () => {
    const { gc, m } = await monde();
    gc.etat.reponse = { code: 500, corps: 'détail interne du serveur' };
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), remis(S1));
    await attendre(() => livraisons(m) !== undefined, 'l’issue');
    assert.deepEqual(livraisons(m), [{ id: S1, etat: 'echec', erreur: '500 détail interne du serveur' }]);
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 0 ms · gc 0 ms · total 0 ms · échec : 500']);
    assert.equal(m['envoisPanneau'].length, 0, 'un envoi échoué n’entre pas dans le journal des envois du panneau');
  });

  it('C-3 : un submit refusé en moins d’une seconde (autorisation en attente, connexion coupée) donne « remis » puis « echec », jamais un rejet', async () => {
    let { gc, m } = await monde({ ecran: E.SAISIE });
    gc.etat.reponse = { code: 409, corps: JSON.stringify({ title: 'Conflict', detail: 'session has a pending interaction' }) };
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), remis(S1));
    await attendre(() => livraisons(m) !== undefined, 'l’issue');
    assert.equal(livraisons(m)?.[0].etat, 'echec');
    assert.match(livraisons(m)?.[0].erreur ?? '', /^409 une autorisation attend ta réponse.*il n’est pas parti/);
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 0 ms · gc 0 ms · total 0 ms · refusé : autorisation en attente']);

    ({ gc, m } = await monde());
    gc.etat.coupe = true;
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), remis(S1));
    await attendre(() => livraisons(m) !== undefined, 'l’issue');
    assert.match(livraisons(m)?.[0].erreur ?? '', /^502 Gas City injoignable/);
    lignesBonnes(m);
  });

  it('« composer drained but busy state was never observed » : « livre », pas d’échec', async () => {
    const { gc, m } = await monde();
    gc.etat.reponse = { code: 500, corps: JSON.stringify({ detail: 'nudge: submit Enter delivered and composer drained but busy state was never observed: session "x"' }) };
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), remis(S1));
    await attendre(() => livraisons(m) !== undefined, 'l’issue');
    assert.deepEqual(livraisons(m), [{ id: S1, etat: 'livre' }]);
    assert.ok(m.journal.includes('submit : livré, activité du maire non observée par Gas City'), 'la ligne d’avant #106 reste');
  });

  it('voie tmux (enquête à l’écran) : « remis » avant la frappe, issue « livre », rien chez Gas City', async () => {
    const { gc, m } = await monde({ ecran: E.ENQUETE });
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), remis(S1));
    await attendre(() => livraisons(m) !== undefined, 'l’issue');
    assert.deepEqual(livraisons(m), [{ id: S1, etat: 'livre' }]);
    assert.deepEqual(gc.recu, []);
  });

  it('superviseur arrêté (connexion refusée) : « remis » une fois, la frappe tmux suit, issue « livre »', async () => {
    const { m } = await monde({ api: await portFerme() });
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), remis(S1));
    await attendre(() => livraisons(m) !== undefined, 'l’issue');
    assert.deepEqual(livraisons(m), [{ id: S1, etat: 'livre' }]);
    assert.equal(m.appels.filter((a) => a[0] === 'paste-buffer').length, 1, 'une seule frappe');
  });

  it('les refus de garde sont des rejets avant « remis », avec les codes et les messages d’avant', async () => {
    // question ouverte, message vide, trop long, session inconnue
    let { gc, m } = await monde();
    m.merge([
      {
        uuid: 'u3',
        type: 'assistant',
        timestamp: '2026-10-16T17:40:00Z',
        message: { role: 'assistant', id: 'msg_b', content: [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Lequel ?', header: 'Choix', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] } }] },
      },
    ]);
    await assert.rejects(m.envoyer(TEXTE, [], S1), /^Error: 409 question ouverte/);
    ({ gc, m } = await monde());
    await assert.rejects(m.envoyer('   ', [], S1), /^Error: 400 message vide ou trop long/);
    await assert.rejects(m.envoyer('x'.repeat(20_001), [], S1), /^Error: 400 message vide ou trop long/);
    m.state.sid = '';
    await assert.rejects(m.envoyer(TEXTE, [], S1), /^Error: 503 session du maire inconnue/);
    // invite à l'écran
    ({ gc, m } = await monde({ ecran: E.INVITE }));
    await assert.rejects(m.envoyer(TEXTE, [], S1), /^Error: 409 le terminal du maire attend une réponse/);
    assert.equal(livraisons(m), undefined, 'un refus de garde ne publie aucune issue');
    assert.deepEqual(gc.recu, []);
    // annulation en cours
    ({ gc, m } = await monde());
    m['reprise'] = 1;
    await assert.rejects(m.envoyer(TEXTE, [], S1), /^Error: 409 annulation en cours/);
    m['reprise'] = 0;
    assert.deepEqual(gc.recu, []);
    assert.equal(m['envoisEnVol'], 0);
    // le `suivi` d'un envoi refusé n'est pas pris : il repart
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), remis(S1));
    await attendre(() => livraisons(m) !== undefined, 'l’issue');
    lignesBonnes(m);
  });

  it('BR-13 : un `suivi` répété donne 409 sans rien envoyer, en vol comme après l’issue', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), remis(S1));
    await gc.arrivee(1);
    await assert.rejects(m.envoyer('autre texte', [], S1), /^Error: 409 cet envoi est déjà parti \(rien n’est renvoyé\)/);
    gc.relacher();
    await attendre(() => livraisons(m) !== undefined, 'l’issue');
    await assert.rejects(m.envoyer('autre texte', [], S1), /^Error: 409 cet envoi est déjà parti/);
    assert.deepEqual(gc.soumis(), [TEXTE], 'exactement un submit');
  });

  it('envoi avec pièces : marquées envoyées à la livraison ; libérées si la livraison échoue (le texte et les pièces reviennent)', async () => {
    const gc = await fauxGasCity();
    tous.push(gc);
    const d = join(TMP, 'pj-remis');
    const pieces = new Pieces(join(d, 'pieces'));
    const m = new MaireMesure(gc.api, {}, d, pieces);
    const recevoir = (nom: string): string => {
      const contenu = `contenu factice de ${nom}`;
      const { id } = pieces.debut({ nom, type: 'text/plain', taille: Buffer.byteLength(contenu) });
      pieces.morceau({ id, rang: 0, donnees: Buffer.from(contenu).toString('base64') });
      pieces.fin({ id, sha256: createHash('sha256').update(contenu).digest('hex') });
      return id;
    };
    const a = recevoir('notes-a.txt');
    assert.deepEqual(await m.envoyer('regarde ça', [a], S1), remis(S1));
    await attendre(() => livraisons(m) !== undefined, 'l’issue');
    assert.deepEqual(livraisons(m), [{ id: S1, etat: 'livre' }]);
    assert.throws(() => pieces.prendre([a]), /pièce déjà envoyée/, 'marquée envoyée : on ne la renvoie pas');
    assert.match(m.mesures().at(-1) ?? '', /^envoi : pieces · /);

    const b = recevoir('notes-b.txt');
    gc.etat.reponse = { code: 500, corps: 'panne de Gas City' };
    assert.deepEqual(await m.envoyer('et ça', [b], S2), remis(S2));
    await attendre(() => livraisons(m)?.length === 2, 'la seconde issue');
    assert.equal(livraisons(m)?.[1].etat, 'echec');
    assert.doesNotThrow(() => pieces.prendre([b]), 'libérée : elle peut repartir');
    assert.ok(!JSON.stringify(m.etat()).includes('notes-b'), 'ni le nom ni le chemin de la pièce dans l’état publié');
  });
});

describe('les envois d’un maire partent l’un après l’autre (BR-14, BR-15, AC-5, points mineurs 1 et 3)', () => {
  it('deux envois rapprochés : ordre de livraison = ordre des clics ; le second ne part qu’après le premier et le dit (attente)', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    assert.deepEqual(await m.envoyer('premier', [], S1), remis(S1));
    await gc.arrivee(1);
    assert.deepEqual(await m.envoyer('second', [], S2), remis(S2), 'le second reçoit « remis » dès sa mise en file');
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(gc.soumis(), ['premier'], 'le second ne part pas avant le premier');
    assert.equal(m['envoisEnVol'], 2);
    m.t += 5000;
    gc.relacher();
    await attendre(() => livraisons(m)?.length === 2, 'les deux issues');
    assert.deepEqual(gc.soumis(), ['premier', 'second'], 'ordre des clics');
    assert.deepEqual(livraisons(m), [{ id: S1, etat: 'livre' }, { id: S2, etat: 'livre' }]);
    assert.deepEqual(m.mesures(), [
      'envoi : envoi · capture 0 ms · gc 5000 ms · total 5000 ms · livré',
      'envoi : envoi · capture 0 ms · attente 5000 ms · gc 0 ms · total 5000 ms · livré',
    ]);
    lignesBonnes(m);
    assert.equal(m['envoisEnVol'], 0);
  });

  it('R-3 : sans `suivi`, un envoi en vol refuse tout de suite le second (409 « rien n’est parti »), jamais une attente en file', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    const p1 = m.envoyer('premier');
    await gc.arrivee(1);
    await assert.rejects(m.envoyer('second'), /^Error: 409 un envoi est en cours : rien n’est parti, renvoie dans un instant$/);
    assert.equal(m['envoisEnVol'], 1, 'le refus ne prend pas de place dans la file');
    gc.relacher();
    assert.deepEqual(await p1, { status: 'accepted' });
    assert.deepEqual(gc.soumis(), ['premier'], 'rien du second');
    assert.ok(m.mesures().some((l) => l.endsWith('refusé : envoi en cours')));
    lignesBonnes(m);
    // sans envoi en vol : inchangé
    assert.deepEqual(await m.envoyer('troisième'), { status: 'accepted' });
    assert.deepEqual(gc.soumis(), ['premier', 'troisième']);
    // avec `suivi`, la mise en file reste (« remis » dès la mise en file)
    gc.retenir();
    await m.envoyer('quatrième', [], S1);
    await gc.arrivee(3);
    assert.deepEqual(await m.envoyer('cinquième', [], S2), remis(S2));
    gc.relacher();
    await attendre(() => livraisons(m)?.length === 2, 'les deux issues');
  });

  it('R-3 : la file du panneau (`origine file`, hors commande du cœur) attend derrière un envoi en vol et part ensuite', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    await m.envoyer('premier', [], S1);
    await gc.arrivee(1);
    const p = m['expedier']('de la file', 'file');
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(gc.soumis(), ['premier'], 'elle attend');
    gc.relacher();
    assert.deepEqual(await p, { status: 'accepted' });
    assert.deepEqual(gc.soumis(), ['premier', 'de la file']);
  });

  it('R-1 sans `suivi` : une question qui s’ouvre entre la garde de `envoyer` et la livraison : 409, rien n’est parti', async () => {
    const { gc, m } = await monde();
    const orig = m['execTmux'].bind(m) as (a: string[], s?: string) => Promise<string>;
    m['execTmux'] = async (a: string[], s?: string) => {
      if (a[0] === 'capture-pane' && a.includes('-S')) poserQuestion(m); // pendant la capture d'avant envoi
      return orig(a, s);
    };
    await assert.rejects(m.envoyer('seul'), /^Error: 409 question ouverte/);
    assert.deepEqual(gc.soumis(), []);
    assert.equal(m.appels.filter((a) => a[0] === 'send-keys' || a[0] === 'paste-buffer').length, 0, 'aucune frappe');
    assert.match(m.derniere(), /· refusé : question ouverte$/);
    lignesBonnes(m);
    assert.equal(m['envoisEnVol'], 0);
  });

  it('un échec du premier ne bloque pas le second', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    gc.etat.suite = [{ code: 500, corps: 'panne' }]; // la première requête seulement
    await m.envoyer('premier', [], S1);
    await gc.arrivee(1);
    await m.envoyer('second', [], S2);
    gc.relacher();
    await attendre(() => livraisons(m)?.length === 2, 'les deux issues');
    assert.deepEqual(livraisons(m)?.map((l) => l.etat), ['echec', 'livre']);
    assert.deepEqual(gc.soumis(), ['premier', 'second']);
  });

  it('BR-14 : `envoisEnVol` reste non nul pendant la livraison de fond : annuler, modifier et interrompre sont refusés', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    await m.envoyer(TEXTE, [], S1);
    await gc.arrivee(1);
    assert.equal(m['envoisEnVol'], 1, '« remis » rendu, la livraison court encore');
    m.live = { etat: 'travail' };
    await assert.rejects(m.interrompre(), ENVOI_EN_COURS);
    await assert.rejects(m.annulerClaude('c1-aaaaaaaa'), ENVOI_EN_COURS);
    await assert.rejects(m.modifierClaude('c1-aaaaaaaa'), ENVOI_EN_COURS);
    assert.equal(m['reprise'], 0, 'le verrou de reprise est rendu');
    assert.equal(m.appels.filter((a) => a[0] === 'send-keys').length, 0, 'aucune touche');
    gc.relacher();
    await attendre(() => m['envoisEnVol'] === 0, 'la fin de la livraison');
  });

  it('point mineur 1 : un envoi en attente de sa place exclut `reprendre` (file de deux, annuler refusé pendant l’attente du second)', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    await m.envoyer('premier', [], S1);
    await gc.arrivee(1);
    await m.envoyer('second', [], S2);
    // le premier va finir, le second attend encore : l'exclusion tient jusqu'à la fin du second
    await assert.rejects(m.annulerClaude('c1-aaaaaaaa'), ENVOI_EN_COURS);
    assert.equal(m['envoisEnVol'], 2);
    gc.relacher();
    await attendre(() => m['envoisEnVol'] === 0, 'la fin des deux livraisons');
    assert.deepEqual(gc.soumis(), ['premier', 'second']);
  });

  it('point mineur 3 : un changement de session pendant l’attente : le second est refusé (« session changée : rien n’est parti »), jamais envoyé à l’autre session', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    await m.envoyer('premier', [], S1);
    await gc.arrivee(1);
    await m.envoyer('second', [], S2);
    m.reset('sid-autre-session', 'tmux-autre');
    gc.relacher();
    await attendre(() => livraisons(m)?.length === 2, 'les deux issues');
    assert.deepEqual(gc.soumis(), ['premier'], 'le second ne part pas');
    assert.deepEqual(livraisons(m)?.[1], { id: S2, etat: 'echec', erreur: '409 session changée : rien n’est parti' });
    assert.equal(m.mesures().at(-1), 'envoi : envoi · attente 0 ms · total 0 ms · refusé : session changée');
    lignesBonnes(m);
    assert.equal(m['envoisEnVol'], 0);
    // la chaîne est libre : un envoi de la nouvelle session part
    gc.retenir();
    gc.relacher();
    await m.envoyer('troisième', [], S3);
    await attendre(() => livraisons(m)?.some((l) => l.id === S3) === true, 'l’issue du troisième');
    assert.deepEqual(gc.soumis(), ['premier', 'troisième']);
    assert.ok(gc.recu.at(-1)?.chemin.includes('sid-autre-session'), 'vers la session d’aujourd’hui');
  });

  it('R-1 : une question ouverte pendant l’attente : le second, déjà « remis », est refusé à son tour (409), sans submit ni frappe', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    await m.envoyer('premier', [], S1);
    await gc.arrivee(1);
    assert.deepEqual(await m.envoyer('second', [], S2), remis(S2));
    poserQuestion(m); // le maire pose sa question pendant que le second attend
    assert.ok(m.question(), 'la question est ouverte');
    const frappes = m.appels.filter((a) => a[0] === 'send-keys' || a[0] === 'paste-buffer').length;
    gc.relacher();
    await attendre(() => livraisons(m)?.length === 2, 'les deux issues');
    assert.deepEqual(gc.soumis(), ['premier'], 'le second ne part pas');
    assert.deepEqual(livraisons(m)?.[1], { id: S2, etat: 'echec', erreur: '409 question ouverte : réponds-y d’abord (ou « autre réponse »)' });
    assert.equal(m.appels.filter((a) => a[0] === 'send-keys' || a[0] === 'paste-buffer').length, frappes, 'aucune frappe tmux pour le second');
    assert.match(m.mesures().at(-1) ?? '', /^envoi : envoi · capture \d+ ms · attente \d+ ms · total \d+ ms · refusé : question ouverte$/);
    lignesBonnes(m);
    assert.equal(m['envoisEnVol'], 0);
  });

  it('R-1 : la session perdue pendant l’attente : le second est refusé (503), issue « échec : 503 », rien n’est envoyé', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    await m.envoyer('premier', [], S1);
    await gc.arrivee(1);
    await m.envoyer('second', [], S2);
    m.state.sid = '';
    gc.relacher();
    await attendre(() => livraisons(m)?.length === 2, 'les deux issues');
    assert.deepEqual(gc.soumis(), ['premier']);
    assert.deepEqual(livraisons(m)?.[1], { id: S2, etat: 'echec', erreur: '503 session du maire inconnue' });
    assert.match(m.mesures().at(-1) ?? '', /· échec : 503$/);
    lignesBonnes(m);
  });

  it('C-1 partie 2 : au-delà de MAX_EN_ATTENTE envois en attente, 409 « rien n’est parti » avant « remis » ; les autres partent tous', async () => {
    const { gc, m } = await monde();
    gc.retenir();
    const ids = [S1, S2, S3, S4];
    assert.equal(ids.length, MAX_EN_ATTENTE + 1, 'celui qui part et ceux qui attendent');
    for (const [k, id] of ids.entries()) {
      assert.deepEqual(await m.envoyer(`envoi ${k}`, [], id), remis(id));
      if (k === 0) await gc.arrivee(1);
    }
    await assert.rejects(m.envoyer('un de trop', [], S5), /^Error: 409 trop d’envois en attente : rien n’est parti$/);
    assert.equal(m['envoisEnVol'], MAX_EN_ATTENTE + 1);
    gc.relacher();
    await attendre(() => livraisons(m)?.length === ids.length, 'les issues');
    assert.deepEqual(gc.soumis(), ['envoi 0', 'envoi 1', 'envoi 2', 'envoi 3'], 'rien de l’envoi refusé');
    assert.equal(m.mesures().at(-1)?.includes('refusé : file pleine'), false, 'la ligne du refus est écrite à son tour');
    assert.ok(m.mesures().some((l) => l.endsWith('refusé : file pleine')));
    lignesBonnes(m);
    // la file vidée, un envoi repart avec le `suivi` refusé tout à l'heure
    assert.deepEqual(await m.envoyer('de nouveau', [], S5), remis(S5));
  });
});

describe('les issues publiées (`livraisons`, BR-10, BR-23)', () => {
  it('gardées GARDE_ISSUE_MS puis retirées (champ omis quand vide) ; vingt au plus', async () => {
    const { m } = await monde();
    for (let k = 0; k < 24; k++) {
      await m.envoyer(`envoi ${k}`, [], k.toString(16).padStart(8, '0'));
      await attendre(() => m['envoisEnVol'] === 0, `la fin de l'envoi ${k}`);
    }
    assert.equal(livraisons(m)?.length, 20, 'vingt au plus : les plus vieilles partent');
    assert.equal(livraisons(m)?.[0].id, '00000004');
    m.t += GARDE_ISSUE_MS - 1;
    assert.equal(livraisons(m)?.length, 20, 'encore là une milliseconde avant');
    m.t += 1;
    await m.majInvite();
    assert.ok(!('livraisons' in m.etat()), 'toutes retirées : le champ est omis');
  });

  it('non-fuite : ni le texte, ni un marqueur d’écran, ni la session, ni le terminal, ni un chemin dans l’état publié', async () => {
    const { gc, m } = await monde({ ecran: `${E.SAISIE}\nMARQUEUR-ECRAN-4711` });
    gc.etat.reponse = { code: 500, corps: 'panne de Gas City' };
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(m) !== undefined, 'l’issue');
    // L'état publié porte déjà `sid` et `tmux` (d'avant #106) : le champ nouveau, lui, n'en porte aucun, ni texte ni écran ni chemin.
    for (const interdit of [TEXTE, 'MARQUEUR-ECRAN-4711']) assert.ok(!JSON.stringify(m.etat()).includes(interdit), `l'état publié ne porte pas « ${interdit} »`);
    for (const interdit of [TEXTE, 'MARQUEUR-ECRAN-4711', SID, 'tmux-secret-maire-1', '/nulle/part', 'notes']) assert.ok(!JSON.stringify(livraisons(m)).includes(interdit), `les livraisons ne portent pas « ${interdit} »`);
    assert.deepEqual(Object.keys((livraisons(m) as Livraison[])[0]).sort(), ['erreur', 'etat', 'id']);
  });
});
