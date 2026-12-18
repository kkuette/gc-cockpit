// Mesure de chaque envoi et capture du guet réutilisée (gc-cockpit#106, WI-1 : BR-1 à BR-8, BR-16 ; AC-1, AC-2 ; TS-2, TS-3, TS-5).
// Tout est factice : tmux (qui avance l'horloge injectée de sa latence, aucune attente réelle pour la mesure), Gas City (une réponse
// retenue que l'essai libère après avoir avancé l'horloge) et les noms (`projet-a`, `maire-1`…). Jamais une session vivante.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { AGE_CAPTURE_MS, CAPTURE_MS, INVITE_MS, Maire, SUBMIT_MS, type ConfigMaire, type Json } from '../maire.ts';
import { decouperCapture } from '../capture-large.ts';
import { Pieces } from '../pieces.ts';
import * as E from './fixtures-ecrans.ts';
import { monde as mondeTmux, type MaireMesure as MaireTmux } from './fixtures-envoi.ts';
import { RE_LIGNE_MESURE_106, RE_LIGNE_MESURE_109 } from './reference-93.ts';

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-mesure-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

const TEXTE = 'bonjour de projet-a, ceci est un message secret';
const MARQUEUR = 'MARQUEUR-ECRAN-4711';
const SID = 'sid-secret-42';
const SESSION = 'tmux-secret-maire-1';
const DIALOGUE = 'Bash command\n  rm -rf $X\nDangerous rm operation on possibly-empty variable path\nDo you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel';
const attendre = async (ok: () => boolean, quoi: string, ms = 10_000): Promise<void> => {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

// ── Gas City factice : `submit` enregistré, réponse réglable, retenue possible ─────────────────────────────────
interface Reponse {
  code: number;
  corps: string;
}
async function fauxGasCity() {
  const recu: { chemin: string; corps: Json }[] = [];
  const etat = { reponse: { code: 202, corps: '{"status":"accepted"}' } as Reponse, coupe: false, pending: null as Json | null };
  let liberer: (() => void) | null = null;
  let barriere: Promise<void> = Promise.resolve();
  const srv: Server = createServer((req, r) => {
    const u = req.url ?? '';
    if (req.method === 'GET') return void (u.endsWith('/pending') ? r.end(JSON.stringify({ pending: etat.pending })) : r.writeHead(404).end('{}'));
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      recu.push({ chemin: u, corps: JSON.parse(b) as Json });
      void barriere.then(() => {
        if (etat.coupe) return req.socket.destroy(); // coupure en route : ni refus de connexion ni réponse
        r.writeHead(etat.reponse.code).end(etat.reponse.corps);
      });
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return {
    api: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`,
    recu,
    etat,
    soumis: () => recu.filter((r) => r.chemin.endsWith('/submit')).map((r) => r.corps.message as string),
    // Retient la prochaine réponse jusqu'à `relacher()`.
    retenir: () => void (barriere = new Promise<void>((ok) => (liberer = ok))),
    relacher: () => liberer?.(),
    arrivee: (n: number) => attendre(() => recu.length >= n, `requête ${n} chez Gas City`),
    fermer: () => srv.close(),
  };
}
type GasCity = Awaited<ReturnType<typeof fauxGasCity>>;

// Un port où personne n'écoute : connexion refusée (superviseur arrêté).
async function portFerme(): Promise<string> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const port = (s.address() as AddressInfo).port;
  await new Promise((ok) => s.close(ok));
  return `http://127.0.0.1:${port}`;
}

// ── Maire à tmux factice et horloge injectée ────────────────────────────────────────────────────────────────
// `execTmux` est remplacé (pas `tmux`) : l'époque d'écran que `tmux` incrémente à chaque geste reste donc celle du vrai code.
class MaireMesure extends Maire {
  t = 0; // l'horloge injectée (ms)
  latence = 0; // chaque appel tmux la fait avancer d'autant
  appels: string[][] = [];
  histo: string[] = []; // lignes d'historique (au-dessus de l'écran visible)
  ecran = E.SAISIE; // écran du maire, sans la zone de saisie (ajoutée ensuite)
  brut: string | null = null; // écran visible tel quel (écrans interactifs)
  zone = '';
  tampon = '';
  casse = false; // tmux muet
  hauteur = 40;
  journal: string[] = [];
  vues: { ouvert: boolean }[] = [];
  constructor(api: string, o: Partial<ConfigMaire> = {}, etat = '', pieces?: Pieces) {
    const journal: string[] = [];
    const vues: { ouvert: boolean }[] = [];
    const sortie = {
      publier: () => undefined,
      ajouter: () => undefined,
      vider: () => undefined,
      journal: (m: string) => void journal.push(m),
      ecran: (v: { ouvert: boolean }) => void vues.push(v),
    };
    super({ api, city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: join(TMP, 'crochets'), transcripts: join(TMP, 'projects'), ...o }, sortie, etat, pieces);
    this.journal = journal;
    this.vues = vues;
    this.horloge = () => this.t;
    this.reset(SID, SESSION);
  }
  private visible(): string[] {
    const texte = this.brut ?? `${this.ecran}\n───\n❯ ${this.zone}\n───\n  ⏵⏵ bypass permissions on`;
    const l = texte.split('\n');
    return [...Array<string>(Math.max(0, this.hauteur - l.length)).fill(''), ...l.slice(-this.hauteur)];
  }
  protected override async execTmux(args: string[], stdin?: string): Promise<string> {
    this.appels.push(args);
    this.t += this.latence;
    if (this.casse) throw new Error(`tmux ${args[0]} : no server running`);
    if (args[0] === 'display-message') return `${this.hauteur}\n${[...this.histo, ...this.visible()].join('\n')}\n`;
    if (args[0] === 'capture-pane') return `${(args.includes('-S') ? [...this.histo, ...this.visible()] : this.visible()).join('\n')}\n`;
    if (args[0] === 'load-buffer') this.tampon = stdin ?? '';
    else if (args[0] === 'paste-buffer') this.zone = this.tampon;
    else if (args[0] === 'send-keys' && args[1] === 'Enter') this.zone = '';
    return '';
  }
  // Captures d'avant envoi lancées depuis `depuis` (forme `-S -120`, sans le tour du guet).
  capturesEnvoi = (depuis: number): number => this.appels.slice(depuis).filter((a) => a[0] === 'capture-pane' && a.includes('-S')).length;
  mesures = (): string[] => this.journal.filter((l) => l.startsWith('envoi : '));
  derniere = (): string => this.mesures().at(-1) ?? '';
}

const tous: GasCity[] = [];
// Une commande d'accès factice (#76) : jamais lancée ici (`execTmux` est remplacé), elle ne sert qu'à dire « maire derrière un accès ».
// La capture du guet n'est réutilisée que dans ce cas (R-4, #106) : les essais de réutilisation passent par `mondeAcces`.
const ACCES = ['/usr/local/bin/acces-factice'];
async function monde(o: { latence?: number; ecran?: string; api?: string; acces?: boolean } = {}) {
  const gc = await fauxGasCity();
  tous.push(gc);
  const m = new MaireMesure(o.api ?? gc.api, o.acces ? { acces: ACCES } : {});
  m.latence = o.latence ?? 0;
  if (o.ecran !== undefined) m.ecran = o.ecran;
  return { gc, m };
}
const mondeAcces = (o: { latence?: number; ecran?: string; api?: string } = {}) => monde({ ...o, acces: true });
after(() => tous.forEach((g) => g.fermer()));

describe('la ligne de mesure de chaque envoi (BR-1, BR-2, BR-3, AC-1)', () => {
  it('voie Gas City : capture 400 ms, submit 7000 ms (faux Gas City lent) → total 7400 ms, une seule ligne', async () => {
    const { gc, m } = await monde({ latence: 400 });
    gc.retenir();
    const p = m.envoyer(TEXTE);
    await gc.arrivee(1);
    m.t += 7000; // Gas City répond enfin
    gc.relacher();
    assert.deepEqual(await p, { status: 'accepted' });
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 400 ms · gc 7000 ms · total 7400 ms · livré']);
    assert.deepEqual(gc.soumis(), [TEXTE], 'un seul submit');
  });

  it('livré malgré « busy state never observed » : voie nudge, issue livré', async () => {
    const { gc, m } = await monde({ latence: 400 });
    gc.etat.reponse = { code: 500, corps: JSON.stringify({ detail: 'nudge: submit Enter delivered and composer drained but busy state was never observed: session "x"' }) };
    gc.retenir();
    const p = m.envoyer(TEXTE);
    await gc.arrivee(1);
    m.t += 2500;
    gc.relacher();
    assert.equal((await p).via, 'nudge');
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 400 ms · nudge 2500 ms · total 2900 ms · livré']);
    assert.ok(m.journal.includes('submit : livré, activité du maire non observée par Gas City'), 'la ligne d’avant #106 reste (BR-11)');
  });

  // #109 (#78) : PROUVAIT « frappe de quatre appels tmux » (load-buffer, paste-buffer, Entrée, une capture). PROUVE : cinq appels, la capture de
  // vérification du collage s'insérant avant Entrée (la pause fixe de 500 ms a disparu : aucune horloge réelle n'entre dans la ligne).
  it('voie tmux par l’enquête : frappe de cinq appels tmux de 100 ms (la vérification du collage en plus)', async () => {
    const { gc, m } = await monde({ latence: 100, ecran: E.ENQUETE });
    assert.equal((await m.envoyer(TEXTE)).via, 'tmux');
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 100 ms · tmux 500 ms · total 600 ms · livré']);
    assert.deepEqual(gc.recu, [], 'rien n’est parti vers Gas City');
  });

  // #109 : PROUVAIT « tmux 500 ms » (capture de plus et quatre appels de frappe) ; PROUVE « tmux 600 ms » (la vérification du collage : un appel de plus).
  it('voie tmux sans superviseur (connexion refusée) : la capture de plus et la frappe comptent dans la voie tmux', async () => {
    const { m } = await monde({ latence: 100, api: await portFerme() });
    assert.equal((await m.envoyer(TEXTE)).via, 'tmux');
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 100 ms · tmux 600 ms · total 700 ms · livré']);
  });

  it('envoi avec pièces : origine « pieces », sans le nom ni le chemin de la pièce', async () => {
    const gc = await fauxGasCity();
    tous.push(gc);
    const d = join(TMP, 'pj');
    const pieces = new Pieces(join(d, 'pieces'));
    const m = new MaireMesure(gc.api, {}, d, pieces);
    const contenu = 'contenu de la pièce factice';
    const { id } = pieces.debut({ nom: 'notes-secretes.txt', type: 'text/plain', taille: Buffer.byteLength(contenu) });
    pieces.morceau({ id, rang: 0, donnees: Buffer.from(contenu).toString('base64') });
    pieces.fin({ id, sha256: createHash('sha256').update(contenu).digest('hex') });
    await m.envoyer('regarde ça', [id]);
    assert.deepEqual(m.mesures(), ['envoi : pieces · capture 0 ms · gc 0 ms · total 0 ms · livré']);
    assert.ok(!m.journal.join('\n').includes('notes-secretes'), 'ni le nom ni le chemin de la pièce');
  });

  it('élément de la file du panneau : origine « file »', async () => {
    const { gc, m } = await monde({ latence: 10 });
    m.calmeMs = 0;
    m.live = { etat: 'travail' };
    assert.equal((await m.envoyer('!git log --oneline -3')).status, 'en_file');
    assert.deepEqual(m.mesures(), [], 'en file : rien n’est encore parti, donc pas de ligne');
    m.live = { etat: 'attente' };
    await m.vider();
    assert.deepEqual(gc.soumis(), ['!git log --oneline -3']);
    assert.deepEqual(m.mesures(), ['envoi : file · capture 10 ms · gc 0 ms · total 10 ms · livré']);
  });

  it('issues : invite à l’écran, autorisation en attente, 500, injoignable, tmux en panne, annulation en cours', async () => {
    // refusé par une invite : la capture est mesurée, aucune voie
    let { gc, m } = await monde({ latence: 100, ecran: E.INVITE });
    await assert.rejects(m.envoyer(TEXTE), /^Error: 409 le terminal du maire attend une réponse/);
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 100 ms · total 100 ms · refusé : invite']);
    assert.deepEqual(gc.recu, []);

    // refusé par Gas City : autorisation en attente (le message du serveur n'entre pas dans la ligne)
    ({ gc, m } = await monde());
    gc.etat.reponse = { code: 409, corps: JSON.stringify({ title: 'Conflict', detail: 'session has a pending interaction' }) };
    await assert.rejects(m.envoyer(TEXTE), /^Error: 409 une autorisation attend ta réponse/);
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 0 ms · gc 0 ms · total 0 ms · refusé : autorisation en attente']);

    // erreur HTTP : le code seulement, jamais le message du serveur
    ({ gc, m } = await monde());
    gc.etat.reponse = { code: 500, corps: 'détail interne du serveur' };
    await assert.rejects(m.envoyer(TEXTE), /^Error: 500 détail interne/);
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 0 ms · gc 0 ms · total 0 ms · échec : 500']);

    // Gas City coupe la connexion en route (ni refus de connexion ni réponse)
    ({ gc, m } = await monde());
    gc.etat.coupe = true;
    await assert.rejects(m.envoyer(TEXTE), /^Error: 502 Gas City injoignable/);
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 0 ms · gc 0 ms · total 0 ms · échec : injoignable']);

    // tmux muet : écran illisible (voie Gas City), puis la frappe d'une enquête qui échoue (erreur de tmux, pas de code HTTP)
    ({ gc, m } = await monde({ latence: 5 }));
    m.casse = true;
    await m.envoyer(TEXTE);
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture illisible 5 ms · gc 0 ms · total 5 ms · livré']);
    ({ gc, m } = await monde({ latence: 5, ecran: E.ENQUETE }));
    const execute = m['execTmux'].bind(m);
    m['execTmux'] = async (a: string[], s?: string) => {
      if (a[0] === 'load-buffer') throw new Error('tmux load-buffer : secret interne');
      return execute(a, s);
    };
    await assert.rejects(m.envoyer(TEXTE), /secret interne/);
    // #109 : PROUVAIT « tmux 0 ms » ; PROUVE « tmux 5 ms » : le tampon est supprimé (`delete-buffer`) quand `load-buffer` échoue, un appel de plus.
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 5 ms · tmux 5 ms · total 10 ms · échec : tmux']);

    // annulation en cours : refusé avant tout, total 0
    ({ gc, m } = await monde());
    (m as unknown as { reprise: number }).reprise = 1;
    await assert.rejects(m.envoyer(TEXTE), /^Error: 409 annulation en cours/);
    assert.deepEqual(m.mesures(), ['envoi : envoi · total 0 ms · refusé : annulation en cours']);
    assert.deepEqual(m.appels, [], 'rien n’a même été capturé');
  });

  it('les gardes d’avant `expedier` (question, message vide, session inconnue) ne sont pas des envois : aucune ligne', async () => {
    const { m } = await monde();
    await assert.rejects(m.envoyer('   '), /^Error: 400/);
    m.reset('', null);
    m.state.sid = '';
    await assert.rejects(m.envoyer(TEXTE), /^Error: 503/);
    assert.deepEqual(m.mesures(), []);
  });

  it('BR-2 : ni le texte envoyé, ni un marqueur de l’écran, ni la session, ni le terminal dans tout le journal', async () => {
    for (const ecran of [`${MARQUEUR}\n${E.SAISIE}`, `${MARQUEUR}\n${E.ENQUETE}`, `${MARQUEUR}\n${E.INVITE}`]) {
      const { gc, m } = await monde({ latence: 3, ecran });
      m.histo = [`${MARQUEUR} dans l’historique`];
      gc.etat.reponse = { code: 500, corps: `${TEXTE} ${MARQUEUR}` };
      await m.majInvite();
      await m.envoyer(TEXTE).catch(() => undefined);
      await m.envoyer(`${TEXTE} bis`).catch(() => undefined);
      const tout = m.journal.join('\n');
      assert.ok(m.mesures().length >= 2, 'des lignes de mesure existent');
      for (const interdit of [TEXTE, 'bonjour', MARQUEUR, SID, SESSION, 'secret']) assert.ok(!tout.includes(interdit), `« ${interdit} » ne doit pas être au journal`);
      assert.ok(m.mesures().every((l) => l.length <= 300));
    }
  });
});

describe('capture du guet réutilisée pour l’envoi (BR-4 à BR-7, AC-2, TS-3)', () => {
  it('le guet est une seule invocation tmux, et sa capture large sert aussi l’invite (BR-5)', async () => {
    const { m } = await mondeAcces({ ecran: E.INVITE });
    m.histo = ['de l’historique'];
    await m.majInvite();
    assert.equal(m.appels.length, 1, 'une invocation, pas deux');
    assert.deepEqual(m.appels[0], ['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', SESSION, '-p', '-S', '-120']);
    assert.equal(m.etat().invite, 'Do you want to proceed?', 'l’invite est lue sur l’écran visible');
  });

  it('âge 1000 ms : réutilisée (zéro capture d’avant envoi) ; 1001 ms : refaite comme avant', async () => {
    assert.equal(AGE_CAPTURE_MS, 1000);
    let { gc, m } = await mondeAcces();
    await m.majInvite();
    m.t = 1000;
    let avant = m.appels.length;
    await m.envoyer(TEXTE);
    assert.equal(m.capturesEnvoi(avant), 0, 'aucune capture d’avant envoi');
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture réutilisée (âge 1000 ms) · gc 0 ms · total 0 ms · livré']);
    assert.deepEqual(gc.soumis(), [TEXTE]);

    ({ gc, m } = await mondeAcces());
    await m.majInvite();
    m.t = 1001;
    avant = m.appels.length;
    await m.envoyer(TEXTE);
    assert.equal(m.capturesEnvoi(avant), 1, 'une capture neuve, comme avant');
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 0 ms · gc 0 ms · total 0 ms · livré']);
  });

  it('R-4 : un maire local (sans commande d’accès) fait toujours une capture neuve, même derrière une capture du guet toute jeune', async () => {
    const { gc, m } = await monde();
    await m.majInvite();
    m.t = 100; // capture du guet jeune, même époque, même session
    const avant = m.appels.length;
    await m.envoyer(TEXTE);
    assert.equal(m.capturesEnvoi(avant), 1, 'capture neuve');
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 0 ms · gc 0 ms · total 0 ms · livré']);
    assert.ok(!m.mesures().some((l) => /réutilisée/.test(l)));
    assert.deepEqual(gc.soumis(), [TEXTE]);
  });

  it('jamais deux tours de guet : l’âge admis est sous INVITE_MS', () => assert.ok(AGE_CAPTURE_MS < INVITE_MS));

  it('l’âge se compte depuis le lancement de la capture du guet, pas depuis sa fin (prudent)', async () => {
    const { m } = await mondeAcces({ latence: 600 });
    await m.majInvite(); // lancée à t = 0, rendue à t = 600
    m.latence = 0;
    m.t = 1000;
    const avant = m.appels.length;
    await m.envoyer(TEXTE);
    assert.equal(m.capturesEnvoi(avant), 0);
    assert.match(m.derniere(), /capture réutilisée \(âge 1000 ms\)/);
    m.t = 5000;
    await m.majInvite();
    m.t = 6001;
    await m.envoyer(TEXTE);
    assert.match(m.derniere(), /capture 0 ms/, 'plus d’une seconde depuis le lancement : refaite');
  });

  it('BR-6 : un envoi, une frappe, une touche, un collage, un changement de session ou de vue la rendent inutilisable', async () => {
    const neuve = async (m: MaireMesure, quoi: string) => {
      const avant = m.appels.length;
      await m.envoyer(TEXTE);
      assert.equal(m.capturesEnvoi(avant), 1, `${quoi} : capture neuve`);
      assert.match(m.derniere(), /capture 0 ms/, quoi);
    };
    // deux envois rapprochés : le second ne réutilise pas une capture antérieure au premier
    let { m } = await mondeAcces();
    await m.majInvite();
    await m.envoyer(TEXTE);
    assert.match(m.derniere(), /capture réutilisée/);
    await neuve(m, 'second envoi, 0 ms après le premier');
    // gestes tmux
    for (const geste of [['send-keys', 'Up'], ['send-keys', '-l', 'x'], ['paste-buffer', '-d', '-b', 'b'], ['load-buffer', '-b', 'b', '-']]) {
      ({ m } = await mondeAcces());
      await m.majInvite();
      await m.tmux(geste);
      await neuve(m, `geste ${geste[0]}`);
    }
    // une lecture de l'écran, elle, ne change rien
    ({ m } = await mondeAcces());
    await m.majInvite();
    await m.tmux(['capture-pane', '-p', '-J']);
    await m.envoyer(TEXTE);
    assert.match(m.derniere(), /capture réutilisée/);
    // autre session
    ({ m } = await mondeAcces());
    await m.majInvite();
    m.reset(SID, SESSION);
    await neuve(m, 'reset');
    // une réponse de Gas City en cours de pose (ici : submit refusé) vaut aussi un geste
    ({ m } = await mondeAcces());
    await m.majInvite();
    await m.envoyer(TEXTE);
    await neuve(m, 'après le submit');
  });

  it('BR-6 : deux envois lancés ensemble (sans attendre le premier) : un seul réutilise la capture, jamais les deux', async () => {
    // La voie tmux (enquête) ne touche l'écran qu'après un tour de la file des frappes : c'est `expedier` qui date le premier geste.
    const { m } = await mondeAcces({ ecran: E.ENQUETE });
    await m.majInvite();
    const avant = m.appels.length;
    // Avec `suivi` (sans lui, le second serait refusé tout de suite : R-3) : les deux sont « remis », le second attend le premier.
    await Promise.all([m.envoyer(`${TEXTE} 1`, [], 'a1b2c3d4'), m.envoyer(`${TEXTE} 2`, [], 'a1b2c3d5')]);
    await attendre(() => m['envoisEnVol'] === 0, 'la fin des deux livraisons');
    assert.equal(m.capturesEnvoi(avant), 1, 'le second capture : l’écran change dès que le premier part');
    assert.deepEqual(m.mesures().map((l) => /capture réutilisée/.test(l)).sort(), [false, true]);
    assert.equal(m.appels.filter((a) => a[0] === 'load-buffer').length, 2);
  });

  it('BR-6 : la vue de l’écran interactif qui change invalide la capture, et tant qu’elle est ouverte rien n’est réutilisé', async () => {
    const { m } = await mondeAcces();
    m.confirmeMs = 0;
    m.brut = E.MODEL; // un sélecteur interactif
    try {
      await m.majInvite();
      await attendre(() => m.vues.some((v) => v.ouvert), 'la vue s’ouvre');
      await m.majInvite(); // vue ouverte, écran inchangé : capture valable en tout point sauf la vue
      let avant = m.appels.length;
      await m.envoyer(TEXTE);
      assert.equal(m.capturesEnvoi(avant), 1, 'vue ouverte : capture neuve');
      // l'écran redevient la saisie : le tour du guet referme la vue, ce qui change l'écran pendant son propre tour
      m.brut = null;
      await m.majInvite();
      assert.equal(m.vues.at(-1)?.ouvert, false);
      avant = m.appels.length;
      await m.envoyer(TEXTE);
      assert.equal(m.capturesEnvoi(avant), 1, 'la vue a changé pendant le tour : capture neuve');
      // tour suivant sans changement : réutilisable
      await m.majInvite();
      avant = m.appels.length;
      await m.envoyer(TEXTE);
      assert.equal(m.capturesEnvoi(avant), 0);
    } finally {
      m.fermerVue();
    }
  });

  it('BR-7 : guet jamais passé, terminal inconnu ou capture en erreur : exactement le comportement d’avant', async () => {
    let { m } = await mondeAcces();
    let avant = m.appels.length;
    await m.envoyer(TEXTE);
    assert.deepEqual(m.appels.slice(avant).map((a) => a.join(' ')), ['capture-pane -p -S -120']);
    assert.match(m.derniere(), /capture 0 ms/);

    ({ m } = await mondeAcces());
    m.reset(SID, null); // terminal inconnu : le guet ne capture rien
    await m.majInvite();
    assert.deepEqual(m.appels, []);
    await m.envoyer(TEXTE);
    // #113 — prouvait : sans cible, la capture d'avant envoi est tentée quand même (le défaut). Prouve : sans cible, aucun processus tmux
    // pour l'envoi, et le mot fermé `sans terminal` à la place de la capture.
    assert.match(m.derniere(), /sans terminal/);
    assert.doesNotMatch(m.derniere(), /capture/);

    ({ m } = await mondeAcces());
    await m.majInvite();
    m.casse = true; // la capture d'avant envoi échoue : voie Gas City
    avant = m.appels.length;
    m.t = 5000; // trop vieille pour être réutilisée
    await m.envoyer(TEXTE);
    assert.match(m.derniere(), /capture illisible 0 ms · gc 0 ms/);

    ({ m } = await mondeAcces());
    m.casse = true; // le guet lui-même échoue : rien à réutiliser
    await m.majInvite();
    m.casse = false;
    avant = m.appels.length;
    await m.envoyer(TEXTE);
    assert.equal(m.capturesEnvoi(avant), 1);
    assert.match(m.derniere(), /capture 0 ms/);
  });

  it('BR-5 : même verdict avec et sans réutilisation (invite, enquête, enquête dans l’historique, dialogue, saisie)', async () => {
    const cas: [string, string, string[]][] = [
      ['invite', E.INVITE, []],
      ['dialogue', DIALOGUE, []],
      ['enquête à l’écran', E.ENQUETE, []],
      ['enquête dans l’historique, hors de l’écran visible', E.SAISIE, ['● ' + ['1: Bad', '2: Fine', '3: Good', '0: Dismiss'].join('    ')]],
      ['saisie normale', E.SAISIE, []],
    ];
    const jouer = async (ecran: string, histo: string[], avecGuet: boolean) => {
      const { gc, m } = await mondeAcces({ ecran });
      m.histo = histo;
      if (avecGuet) await m.majInvite();
      const avant = m.appels.length;
      const issue = await m.envoyer(TEXTE).then((r) => `ok ${String(r.via ?? '')}`, (e: Error) => e.message);
      assert.equal(m.capturesEnvoi(avant), avecGuet ? 0 : 1);
      assert.match(m.derniere(), avecGuet ? /capture réutilisée/ : /capture 0 ms/);
      return { issue, soumis: gc.soumis().length, colle: m.appels.some((a) => a[0] === 'load-buffer'), voie: / · (gc|nudge|tmux) /.exec(m.derniere())?.[1] ?? null, fin: m.derniere().split(' · ').at(-1) };
    };
    for (const [nom, ecran, histo] of cas) assert.deepEqual(await jouer(ecran, histo, true), await jouer(ecran, histo, false), nom);
    // les verdicts eux-mêmes
    assert.match((await jouer(E.INVITE, [], true)).issue, /^409 le terminal du maire attend une réponse/);
    assert.equal((await jouer(E.ENQUETE, [], true)).voie, 'tmux');
    assert.equal((await jouer(E.SAISIE, ['● 1: Bad    2: Fine    3: Good    0: Dismiss'], true)).voie, 'tmux', 'la ligne d’enquête de l’historique compte, comme chez Gas City');
    assert.equal((await jouer(E.SAISIE, [], true)).voie, 'gc');
  });

  it('une question ouverte refuse l’envoi avant toute capture, avec ou sans guet', async () => {
    for (const avecGuet of [true, false]) {
      const { gc, m } = await mondeAcces();
      m.merge([
        {
          uuid: 'u3',
          type: 'assistant',
          timestamp: '2026-10-16T17:40:00Z',
          message: { role: 'assistant', id: 'msg_b', content: [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Lequel ?', header: 'Choix', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] } }] },
        },
      ]);
      if (avecGuet) await m.majInvite();
      const avant = m.appels.length;
      await assert.rejects(m.envoyer(TEXTE), /^Error: 409 question ouverte/);
      assert.equal(m.appels.length, avant, 'aucun appel tmux');
      assert.deepEqual(gc.recu, []);
      assert.deepEqual(m.mesures(), []);
    }
  });

  it('une capture réutilisée ne dispense pas du `pending` connu : même règle que la capture neuve', async () => {
    const { gc, m } = await mondeAcces({ ecran: E.INVITE });
    gc.etat.pending = m.state.pending = { request_id: 'r1', options: ['approve'] };
    await m.majInvite(); // relit `pending`, puis capture
    // `pending` connu : l'invite de l'écran n'arrête pas l'envoi (Gas City la recouvre par `pending interaction`)
    gc.etat.reponse = { code: 409, corps: 'session has a pending interaction' };
    await assert.rejects(m.envoyer(TEXTE), /^Error: 409 une autorisation attend/);
    assert.equal(m.derniere(), 'envoi : envoi · capture réutilisée (âge 0 ms) · gc 0 ms · total 0 ms · refusé : autorisation en attente');
  });
});

describe('découpage de la capture du guet (BR-5, C-2)', () => {
  // Forme réelle vue sur tmux 3.4 : la hauteur, puis `capture-pane -p -S -120` = l'historique, puis tout l'écran visible, vides compris.
  const historique = Array.from({ length: 120 }, (_, i) => `ligne d’historique ${i + 1} ${'x'.repeat(70)}`);
  const visibles = ['● Voilà.', '', ...Array.from({ length: 6 }, (_, i) => `sortie ${i}`), '', '───', '❯ ', '───', '  ⏵⏵ bypass permissions on'];
  const H = visibles.length;
  const lignes = (l: string[]) => l.map((x) => `${x}\n`).join('');

  it('les H dernières lignes sont exactement `capture-pane -p`, la capture large `-S -120`', () => {
    const c = decouperCapture(`${H}\n${lignes(historique)}${lignes(visibles)}`);
    assert.ok(c);
    assert.equal(c.visible, lignes(visibles));
    assert.equal(c.large, lignes(historique) + lignes(visibles));
    // sans historique (session neuve) : la grande capture est l'écran
    assert.deepEqual(decouperCapture(`${H}\n${lignes(visibles)}`), { visible: lignes(visibles), large: lignes(visibles) });
    // des lignes vides en fin d'écran restent des lignes
    const creux = [...visibles.slice(0, 5), '', '', ''];
    assert.equal(decouperCapture(`8\n${lignes(historique)}${lignes(creux)}`)?.visible, lignes(creux));
  });

  it('hauteur illisible, nulle ou capture plus courte que H : null (le guet refait `capture-pane -p`)', () => {
    for (const s of ['', '\n', 'abc\nx\n', '0\nx\n', `${H}\n`, '5\nune seule ligne\n', '5\n1\n2\n3\n4', 'x12\n1\n', '12 \n1\n']) assert.equal(decouperCapture(s), null, JSON.stringify(s));
  });

  it('C-2 : taille de sortie d’un tour de guet sur cette fixture (120 lignes d’historique de 90 caractères et un écran de 12 lignes)', () => {
    const sortie = `${H}\n${lignes(historique)}${lignes(visibles)}`;
    const avant = lignes(visibles); // ce que rendait `capture-pane -p`
    assert.ok(Buffer.byteLength(sortie) < 16 * 1024, `${Buffer.byteLength(sortie)} octets`);
    assert.ok(Buffer.byteLength(sortie) > Buffer.byteLength(avant));
  });

  it('les durées de bornes sont celles d’avant : tmux 10 s, submit 20 s', () => {
    assert.equal(CAPTURE_MS, 10_000);
    assert.equal(SUBMIT_MS, 20_000);
  });
});

// ── #109 : la grammaire de la ligne s'étend de mots nommés, et d'eux seuls (REQ-016, AC-17) ─────────────────────────────────────────
describe('la ligne de mesure de l’envoi par tmux d’abord : grammaire fermée étendue (#109)', () => {
  const S = 'a1b2c3d4';
  const issue = (m: MaireTmux) => (m.etat().livraisons as { etat: string }[] | undefined)?.[0]?.etat;

  it('chaque mot nouveau est reconnu par RE_LIGNE_MESURE_109 ; l’ancienne grammaire l’est toujours, et RE_LIGNE_MESURE_106 refuse les mots nouveaux', () => {
    const bonnes = [
      'envoi : envoi · capture 100 ms · tmux 600 ms · collage 300 ms · vu · total 700 ms · livré',
      'envoi : envoi · capture réutilisée (âge 20 ms) · attente 40 ms · tmux 6 ms · collage 3 ms · vu · total 50 ms · livré',
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage 3 ms · non vu · total 9 ms · refusé : collage non vu',
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage 3 ms · autre · total 9 ms · refusé : collage autre',
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage 3 ms · forme inconnue · total 9 ms · refusé : forme inconnue',
      'envoi : envoi · capture 5 ms · tmux 4 ms · total 9 ms · échec : collage incertain',
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage 3 ms · vu · total 9 ms · échec : resté dans la saisie',
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage 3 ms · vu · total 9 ms · issue inconnue',
      'envoi : envoi · capture 5 ms · total 5 ms · refusé : dialogue',
      'envoi : envoi · capture 5 ms · tmux 4 ms · total 9 ms · refusé : cible changée',
      'envoi : envoi · capture 5 ms · repli gc (forme hors liste) · gc 4 ms · total 9 ms · livré',
      'envoi : envoi · sans terminal · repli gc (terminal injoignable) · gc 4 ms · total 9 ms · livré',
      'envoi : envoi · capture 5 ms · repli gc (écran inconnu) · gc 4 ms · total 9 ms · livré',
      'envoi : envoi · capture 5 ms · repli gc (saisie occupée) · gc 4 ms · total 9 ms · livré',
      'envoi : envoi · capture 5 ms · repli gc (session autre) · gc 4 ms · total 9 ms · livré',
      'envoi : pieces · capture 0 ms · gc 0 ms · total 0 ms · livré', // l'ancienne grammaire, inchangée
    ];
    for (const l of bonnes) assert.match(l, RE_LIGNE_MESURE_109, l);
    for (const l of bonnes.slice(0, -1)) if (/collage|repli|dialogue|cible changée|issue inconnue|incertain|resté/.test(l)) assert.doesNotMatch(l, RE_LIGNE_MESURE_106, `la grammaire de #106 ne les connaît pas : ${l}`);
    assert.match(bonnes[bonnes.length - 1], RE_LIGNE_MESURE_106);
  });

  it('rien d’autre n’y entre : ni texte, ni longueur, ni écran, ni mot inconnu, ni raison libre', () => {
    const mauvaises = [
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage 3 ms · vu · total 9 ms · livré · bonjour',
      'envoi : envoi · capture 5 ms · repli gc (une raison libre) · gc 4 ms · total 9 ms · livré',
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage 3 ms · vu de 47 caractères · total 9 ms · livré',
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage 3 ms · vu · total 9 ms · refusé : texte secret',
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage 3 ms · peut-être · total 9 ms · livré',
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage trois ms · vu · total 9 ms · livré',
      'envoi : envoi · capture 5 ms · tmux 4 ms · collage 3 ms · vu · total 9 ms · échec : MARQUEUR-ECRAN',
    ];
    for (const l of mauvaises) assert.doesNotMatch(l, RE_LIGNE_MESURE_109, l);
  });

  it('horloge injectée : « collage <N> ms » court de load-buffer au verdict ; un autre texte et une forme inconnue ont leur mot, sans Entrée', async () => {
    let { m } = await mondeTmux({ latence: 100, cfg: { envoi: 'tmux' } });
    m.coller = (t) => `relance ${t}`;
    await assert.rejects(m.envoyer(TEXTE, [], S), /^Error: 409 la saisie du maire porte un autre texte/);
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 100 ms · tmux 500 ms · collage 300 ms · autre · total 600 ms · refusé : collage autre']);
    ({ m } = await mondeTmux({ latence: 100, cfg: { envoi: 'tmux' } }));
    m.coller = () => '[Pasted text #1 +4 lines]';
    await assert.rejects(m.envoyer(TEXTE, [], S), /^Error: 409 forme de la saisie du maire non reconnue/);
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 100 ms · tmux 500 ms · collage 300 ms · forme inconnue · total 600 ms · refusé : forme inconnue']);
  });

  it('collage non vu : « collage <N> ms · non vu », jamais « vu » ; repli : « repli gc (<raison>) · gc <N> ms » avec le temps de Gas City seul', async () => {
    let { m } = await mondeTmux({ latence: 1, cfg: { envoi: 'tmux' } });
    m.coller = () => '';
    await assert.rejects(m.envoyer(TEXTE, [], S), /^Error: 502 collage non vu/);
    assert.match(m.derniere(), /^envoi : envoi · capture 1 ms · tmux \d+ ms · collage \d+ ms · non vu · total \d+ ms · refusé : collage non vu$/);
    assert.match(m.derniere(), RE_LIGNE_MESURE_109);
    ({ m } = await mondeTmux({ latence: 100, cfg: { envoi: 'tmux' } }));
    m.zone = 'quelqu’un tape ici';
    await m.envoyer(TEXTE, [], S);
    await attendre(() => issue(m) === 'livre', 'issue livre');
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 100 ms · repli gc (saisie occupée) · gc 0 ms · total 200 ms · livré']);
  });

  it('les envois qui ne prennent pas la voie nouvelle, ou sous la clé « gascity », gardent leur ligne à l’octet', async () => {
    const { m } = await mondeTmux({ latence: 100, cfg: { envoi: 'gascity' } });
    await m.envoyer(TEXTE, [], S);
    await attendre(() => issue(m) === 'livre', 'issue livre');
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 100 ms · gc 0 ms · total 100 ms · livré']);
    assert.match(m.derniere(), RE_LIGNE_MESURE_106);
  });
});
