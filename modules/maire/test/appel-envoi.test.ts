// Le mode appel côté serveur (gc-cockpit#121 étape 1, `maire` 0.23.0) : E-3, E-8 à E-16 et E-16b (REQ-002, REQ-004, REQ-006, REQ-009 à REQ-014). Tout est
// factice : tmux (`MaireMesure`, qui montre le texte collé dans la saisie et la vide à Entrée), Gas City (un `submit` enregistré), noms `projet-a`, `maire-1`,
// chemin d'exemple `/srv/maire-1/gabarit-vocal.md`. Aucune horloge réelle : latence 0, états observés avec une borne.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ecraser, estCommande, type EvtFile } from '../file.ts';
import { APPEL_ETEINT, APPEL_SANS_PIECE, demarquer, MARQUE_IMITEE, MARQUE_APPEL, marqueDe, marquer, MOTS_APPEL, MOTS_RELANCE, SEUIL_COLLAGE, vueDe, type Tour, type VueEcran } from '../maire.ts';
import { attendre, E, fauxGasCity, MaireMesure, tous } from './fixtures-envoi.ts';
import { RE_LIGNE_MESURE_109 } from './reference-93.ts';

const G = '/srv/maire-1/gabarit-vocal.md';
const S1 = 'a1b2c3d4';
const S2 = 'a1b2c3d5';
const S3 = 'a1b2c3d6';
const PIECE = 'p1p1p1p1';
const MARQUE = marqueDe(G);
const livraisons = (m: MaireMesure): { id: string; etat: string; erreur?: string }[] | undefined => m.etat().livraisons as { id: string; etat: string; erreur?: string }[] | undefined;
const nb = (m: MaireMesure, nom: string): number => m.appels.filter((a) => a[0] === nom).length;
const ecritures = (m: MaireMesure): number => m.appels.filter((a) => ['load-buffer', 'paste-buffer', 'send-keys'].includes(a[0])).length;
const interne = (m: MaireMesure) => m as unknown as { envoisPanneau: { texte: string }[]; position: Map<string, { norme: string }>; evts: EvtFile[]; noterEvt: (e: Omit<EvtFile, 'i'>) => void; turns: Tour[]; executee: (e: { texte: string; apres?: number }) => boolean };

// Un maire d'essai : les trames qu'il publie (état, tours ajoutés au fil) sont gardées pour les juger. `voix: false` = clé absente.
async function monde(o: { voix?: boolean; cfg?: Record<string, unknown>; etat?: string } = {}) {
  const gc = await fauxGasCity();
  tous.push(gc);
  const trames = { etats: [] as unknown[], tours: [] as Tour[] };
  const m = new MaireMesure(
    gc.api,
    { envoi: 'tmux', ...(o.voix === false ? {} : { voix: { gabarit: G } }), ...o.cfg },
    o.etat ?? '',
    undefined,
    { publier: (e) => void trames.etats.push(JSON.parse(JSON.stringify(e))), ajouter: (...t) => void trames.tours.push(...t.map((x) => JSON.parse(JSON.stringify(x)) as Tour)) },
  );
  return { gc, m, trames };
}
const ligneUser = (uuid: string, text: string) => ({ uuid, type: 'user', timestamp: '2026-12-16T10:00:00Z', message: { role: 'user', content: [{ type: 'text', text }] } });
const ligneAbsorbee = (uuid: string, prompt: string) => ({ uuid, type: 'attachment', timestamp: '2026-12-16T10:00:01Z', attachment: { type: 'queued_command', commandMode: 'prompt', prompt } });
const ligneMaire = (uuid: string, text: string) => ({ uuid, type: 'assistant', timestamp: '2026-12-16T10:00:02Z', message: { id: `m${uuid}`, role: 'assistant', content: [{ type: 'text', text }] } });
const livre = async (m: MaireMesure, id: string) => attendre(() => livraisons(m)?.some((l) => l.id === id && l.etat === 'livre') ?? false, `issue livre de ${id}`);
// Une ligne de mesure vocale, sans son mot `vocal`, est la ligne de mesure d'un envoi ordinaire (grammaire de #109).
const sansMot = (l: string): string => l.replace(' · vocal', '');

describe('clé absente : le code d’avant, à l’octet (E-3, REQ-002, REQ-004, REQ-013)', () => {
  it('l’état ne porte ni `appel_permis` ni `vocal` ; une ligne qui commence par la marque est publiée telle quelle, sans `vocal`', async () => {
    const { m, trames } = await monde({ voix: false });
    assert.equal('appel_permis' in m.etat(), false);
    m.merge([ligneUser('u1', `${MARQUE} bonjour`)]);
    assert.equal(trames.tours.length, 1);
    assert.equal(trames.tours[0].text, `${MARQUE} bonjour`);
    assert.equal('vocal' in trames.tours[0], false);
    for (const e of trames.etats) assert.doesNotMatch(JSON.stringify(e), /appel_permis|vocal/);
    assert.equal(JSON.stringify((await m.precedents(99)).tours).includes('"vocal"'), false);
  });

  it('un envoi qui imite la marque n’est pas jugé : rien n’est refusé, rien n’est journalisé de plus', async () => {
    const { gc, m } = await monde({ voix: false });
    await m.envoyer(`${MARQUE} bonjour`, [], S1);
    await livre(m, S1);
    assert.equal(m.journal.filter((l) => l.startsWith('appel :')).length, 0);
    assert.equal(m.tampon, `${MARQUE} bonjour`, 'le texte part tel que reçu');
    assert.deepEqual(gc.recu, []);
  });

  it('`vocal` sur une clé absente : 403 au texte fermé, une ligne fermée, rien d’écrit', async () => {
    const { gc, m } = await monde({ voix: false });
    await assert.rejects(m.envoyer('bonjour', [], S1, true), (e: Error) => e.message === `403 ${APPEL_ETEINT}`);
    assert.deepEqual(m.journal.filter((l) => l.startsWith('appel :')), [MOTS_APPEL[0]]);
    assert.equal(ecritures(m), 0);
    assert.deepEqual(gc.recu, []);
  });
});

describe('la voie tmux d’abord avec la marque (E-8, REQ-009)', () => {
  const marge = SEUIL_COLLAGE - (MARQUE.length + 1);

  it('message court avec `suivi` : collé, vérifié, Entrée ; le texte collé est la ligne marquée ; « livré »', async () => {
    const { gc, m } = await monde();
    assert.deepEqual(await m.envoyer('bonjour maire-1', [], S1, true), { status: 'remis', id: S1 });
    await livre(m, S1);
    assert.equal(m.tampon, marquer('bonjour maire-1', G));
    assert.equal(nb(m, 'load-buffer'), 1);
    assert.equal(nb(m, 'paste-buffer'), 1);
    assert.equal(m.appels.filter((a) => a[0] === 'send-keys' && a[1] === 'Enter').length, 1);
    assert.deepEqual(gc.recu, [], 'Gas City n’est pas appelé');
    assert.match(m.derniere(), /^envoi : envoi · vocal · .* · collage \d+ ms · vu · total \d+ ms · livré$/);
  });

  it('exactement 800 caractères avec la marque : tmux ; 801 : repli sur Gas City AVANT toute frappe, `submit` reçoit la ligne marquée, livré', async () => {
    const a = await monde();
    await a.m.envoyer('x'.repeat(marge), [], S1, true);
    await livre(a.m, S1);
    assert.equal(a.m.tampon.length, SEUIL_COLLAGE);
    assert.equal(nb(a.m, 'paste-buffer'), 1);
    assert.deepEqual(a.gc.recu, []);

    const b = await monde();
    await b.m.envoyer('x'.repeat(marge + 1), [], S1, true);
    await livre(b.m, S1);
    assert.equal(nb(b.m, 'load-buffer') + nb(b.m, 'paste-buffer'), 0, 'rien n’a été tapé avant le repli');
    assert.deepEqual(b.gc.soumis(), [marquer('x'.repeat(marge + 1), G)]);
    assert.match(b.m.derniere(), /· vocal · .*repli gc \(forme hors liste\) · gc \d+ ms · total \d+ ms · livré$/);
  });

  it('message à plusieurs lignes : Gas City, la marque sur la première ligne', async () => {
    const { gc, m } = await monde();
    await m.envoyer('un\ndeux', [], S1, true);
    await livre(m, S1);
    assert.deepEqual(gc.soumis(), [`${MARQUE} un\ndeux`]);
    assert.equal(nb(m, 'paste-buffer'), 0);
  });

  it('sans `suivi` : Gas City (la voie tmux exige un accusé de la page), le texte marqué', async () => {
    const { gc, m } = await monde();
    await m.envoyer('bonjour', [], undefined, true);
    assert.deepEqual(gc.soumis(), [marquer('bonjour', G)]);
    assert.equal(nb(m, 'paste-buffer'), 0);
  });

  it('clé `envoi: gascity` : Gas City d’abord, le texte marqué', async () => {
    const { gc, m } = await monde({ cfg: { envoi: 'gascity' } });
    await m.envoyer('bonjour', [], S1, true);
    await livre(m, S1);
    assert.deepEqual(gc.soumis(), [marquer('bonjour', G)]);
    assert.equal(nb(m, 'paste-buffer'), 0);
  });

  it('un message non vocal, clé allumée : parti sans marque, ligne de mesure sans le mot `vocal`', async () => {
    const { m } = await monde();
    await m.envoyer('bonjour', [], S1, false);
    await livre(m, S1);
    assert.equal(m.tampon, 'bonjour');
    assert.doesNotMatch(m.derniere(), /vocal/);
  });

  it('la borne de 20 000 porte sur ce qui part : 400 « message vide ou trop long », rien d’écrit', async () => {
    const { gc, m } = await monde();
    await assert.rejects(m.envoyer('x'.repeat(20_000), [], S1, true), /^Error: 400 message vide ou trop long$/);
    assert.equal(ecritures(m), 0);
    assert.deepEqual(gc.recu, []);
  });
});

describe('les commandes `/` et `!` partent sans marque (E-9, REQ-006, REQ-010 a)', () => {
  it('`/compact` et `!ls` avec `vocal` : le texte reçu par Gas City ou la file du panneau est le texte tapé', async () => {
    for (const texte of ['/compact', '!ls']) {
      const { gc, m } = await monde();
      await m.envoyer(texte, [], undefined, true);
      const partis = [...gc.soumis(), ...((m.etat().file as { panneau: { texte: string }[] }).panneau.map((e) => e.texte))];
      assert.deepEqual(partis, [texte], texte);
      assert.equal(estCommande(texte), true);
      assert.equal(m.journal.some((l) => l.includes('vocal')), false, 'pas de mot `vocal` : ce n’est pas un message vocal');
    }
  });

  it('maire au repos : la commande part tout de suite, et rien de ce qui part ne porte la marque', async () => {
    // L'essai d'au-dessus passe par la file du panneau (maire pas encore au repos). Ici la commande part directement : c'est la branche que garde
    // `!estCommande(msg)` dans `envoyer` (sans elle, `/compact` partirait précédé de la marque et ne serait plus une commande).
    for (const texte of ['/compact', '!ls']) {
      const { gc, m } = await monde();
      m.state.activity = 'idle'; // le maire est au repos : `libre()` est vrai, rien n'attend
      await m.envoyer(texte, [], undefined, true);
      assert.deepEqual((m.etat().file as { panneau: unknown[] }).panneau, [], `${texte} : rien en file, la commande est partie`);
      const parti = JSON.stringify(gc.recu) + (m.tampon ?? '');
      assert.ok(parti.includes(texte), `${texte} est parti`);
      assert.equal(parti.includes('Message vocal'), false, `${texte} : aucune marque dans ce qui part`);
      assert.equal(m.journal.some((l) => l.includes('vocal')), false);
    }
  });

  it('une commande en file derrière un tour garde son texte, sans marque', async () => {
    const { m } = await monde();
    m.merge([ligneMaire('a1', 'je travaille')]);
    (m as unknown as { repos: unknown }).repos = null; // un tour est en cours : la commande attend dans la file du panneau
    const r = await m.envoyer('/compact', [], undefined, true);
    assert.equal((r as { status: string }).status, 'en_file');
    assert.deepEqual((m.etat().file as { panneau: { texte: string }[] }).panneau.map((e) => e.texte), ['/compact']);
  });
});

describe('pas de pièce en mode appel (E-10, REQ-011)', () => {
  it('`vocal` + pièces : 400 au texte fermé, zéro requête, rien d’écrit, aucune pièce réservée', async () => {
    const gc = await fauxGasCity();
    tous.push(gc);
    let prises = 0;
    const pieces = { prendre: () => void prises++, marquer: () => undefined, liberer: () => undefined } as never;
    const m = new MaireMesure(gc.api, { envoi: 'tmux', voix: { gabarit: G } }, '', pieces);
    await assert.rejects(m.envoyer('bonjour', [PIECE], S1, true), (e: Error) => e.message === `400 ${APPEL_SANS_PIECE}`);
    assert.equal(prises, 0, '`prendre` n’a jamais été appelé');
    assert.equal(ecritures(m), 0);
    assert.deepEqual(gc.recu, []);
    assert.deepEqual(m.journal.filter((l) => l.startsWith('appel :')), [MOTS_APPEL[1]]);
    assert.equal(livraisons(m), undefined);
  });
});

describe('la mémoire du serveur garde la ligne marquée (E-11, REQ-012)', () => {
  it('envois du panneau, position, et file de Claude Code : texte marqué contre texte marqué', async () => {
    const { m } = await monde();
    m.calmeMs = 1e9;
    await m.envoyer('bonjour maire-1', [], S1, true);
    await livre(m, S1);
    const ligne = marquer('bonjour maire-1', G);
    assert.equal(interne(m).envoisPanneau.at(-1)?.texte, ligne, '`envoisPanneau` (et `envois.jsonl`, même texte)');
    assert.equal(interne(m).position.get(S1)?.norme, ecraser(ligne), '`poserPosition` : la norme de la ligne marquée');
    assert.match(m.derniere(), /· collage \d+ ms · vu ·/, '`reconnaitreCollage` a jugé la zone entière contre la ligne marquée');

    // Claude Code met la ligne reçue en file : l'élément est publié sans marque, `vocal: true`, et l'origine est `panneau` (reconnue sur la ligne marquée).
    interne(m).noterEvt({ ts: Date.now(), op: 'enqueue', texte: ligne });
    const claude = (m.etat().file as { claude: { id: string; texte: string; origine: string; vocal?: boolean }[] }).claude;
    assert.equal(claude.length, 1);
    assert.deepEqual([claude[0].texte, claude[0].origine, claude[0].vocal], ['bonjour maire-1', 'panneau', true]);
    const pos = m.etat().positions as { id: string; ou: string; element?: string }[];
    assert.deepEqual([pos[0].id, pos[0].ou, pos[0].element], [S1, 'en file', claude[0].id], 'position « en file » : une seule candidate, de même texte normé');

    // Le message est absorbé : un tour `user` de même texte marqué (`evtTour`) le fait sortir de la file ; « pris ».
    m.merge([ligneUser('u1', ligne)]);
    assert.equal((m.etat().file as { claude: unknown[] }).claude.length, 0, 'sorti de `file.claude`');
    assert.equal((m.etat().positions as { ou: string }[])[0].ou, 'pris');
    assert.equal(interne(m).turns.at(-1)?.text, ligne, 'le tour en mémoire garde le texte reçu, marqué');
  });

  it('`executee` compare le texte marqué d’un élément de la file du panneau au tour reçu, marqué', async () => {
    const { m } = await monde();
    const ligne = marquer('bonjour', G);
    assert.equal(interne(m).executee({ texte: ligne }), false);
    m.merge([ligneUser('u2', ligne)]);
    assert.equal(interne(m).executee({ texte: ligne }), true);
    assert.equal(interne(m).executee({ texte: 'bonjour' }), false, 'le texte démarqué n’est pas celui qui est reçu');
  });
});

describe('les sorties publient le texte tapé, jamais la marque (E-12, REQ-010 b et c)', () => {
  it('« Modifier » d’un élément de la file de Claude Code rend le texte tapé ; `historique()` aussi', async () => {
    const { m } = await monde({ etat: mkdtempSync(join(tmpdir(), 'gc-cockpit-appel-etat-')) });
    await m.envoyer('bonjour maire-1', [], S1, true);
    await livre(m, S1);
    const ligne = marquer('bonjour maire-1', G);
    // Le rappel ↑ : l'envoi du panneau (texte marqué) est rendu sans marque.
    assert.deepEqual(await m.historique(), ['bonjour maire-1']);
    // `reprendreSous` rend `cible.envoi` : la fonction de sortie de `modifierClaude` le démarque.
    const sortie = (m as unknown as { sansMarque(t: string): { texte: string } }).sansMarque(ligne);
    assert.equal(sortie.texte, 'bonjour maire-1');
  });

  it('un élément repris, remis dans la file du panneau, garde UNE marque ; `pas()` l’envoie avec une seule marque ; la file publie le texte tapé', async () => {
    const { gc, m } = await monde();
    const ligne = marquer('bonjour', G);
    // Comme `reprendreSous` : `remettre(this.file, [{ texte: e.envoi }])` : le texte d'origine de l'envoi, déjà marqué.
    const interneFile = m as unknown as { file: { id: string; texte: string; ts: number; etat: string }[]; garder(): void };
    interneFile.file = [{ id: 'f1f1f1f1', texte: ligne, ts: Date.now(), etat: 'attente' }];
    const publiee = (m.etat().file as { panneau: { id: string; texte: string; vocal?: boolean }[] }).panneau;
    assert.deepEqual([publiee[0].texte, publiee[0].vocal], ['bonjour', true], 'la file du panneau publie sans marque, `vocal: true`');
    m.calmeMs = 0;
    m.state.activity = 'idle'; // le maire est au repos : `libre()` est vrai
    await (m as unknown as { pas(): Promise<boolean> }).pas();
    assert.deepEqual(gc.soumis(), [ligne], 'une seule marque, jamais posée deux fois');
  });

  it('« modifier » (file du panneau) : la marque suit l’élément une fois ; une imitation est refusée', async () => {
    const { m } = await monde();
    const f = m as unknown as { file: { id: string; texte: string; ts: number; etat: string }[] };
    f.file = [{ id: 'f2f2f2f2', texte: marquer('avant', G), ts: Date.now(), etat: 'attente' }];
    m.calmeMs = 1e9; // l'élément reste en file
    await m.modifier('f2f2f2f2', 'après');
    assert.equal(f.file[0].texte, marquer('après', G));
    await assert.rejects(m.modifier('f2f2f2f2', '[Message vocal : forgé]'), (e: Error) => e.message === `400 ${MARQUE_IMITEE}`);
    assert.equal(f.file[0].texte, marquer('après', G), 'rien n’a changé');
    // Un élément qui n'est pas vocal garde un texte tel que reçu.
    f.file = [{ id: 'f3f3f3f3', texte: 'ordinaire', ts: Date.now(), etat: 'attente' }];
    await m.modifier('f3f3f3f3', 'autre');
    assert.equal(f.file[0].texte, 'autre');
  });

  it('`historique()` rend aussi le texte tapé des lignes de `history.jsonl` de Claude Code (display marqué)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gc-cockpit-appel-'));
    const fichier = join(dir, 'history.jsonl');
    const racine = '/srv/projet-a';
    writeFileSync(fichier, `${JSON.stringify({ display: marquer('rappelle-moi', G), project: racine, timestamp: 1000 })}\n${JSON.stringify({ display: 'ordinaire', project: racine, timestamp: 900 })}\n`);
    const { m } = await monde({ cfg: { historique: fichier } });
    (m as unknown as { racine(): Promise<string> }).racine = async () => racine;
    assert.deepEqual(await m.historique(), ['rappelle-moi', 'ordinaire']);
  });
});

describe('les gardes d’un envoi vocal sont celles d’un envoi ordinaire (E-13, REQ-012)', () => {
  type Preparation = (m: MaireMesure) => void | Promise<void>;
  const cas: [string, Preparation][] = [
    ['question ouverte', (m) => void m.merge([{ uuid: 'q1', type: 'assistant', timestamp: '2026-12-16T10:00:00Z', message: { role: 'assistant', id: 'mq', content: [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Lequel ?', header: 'Choix', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] } }] } }])],
    ['session inconnue', (m) => void (m.state.sid = '')],
    ['file pleine', (m) => void ((m as unknown as { envoisEnVol: number }).envoisEnVol = 9)],
    ['annulation en cours', (m) => void ((m as unknown as { reprise: number }).reprise = 1)],
    ['invite à l’écran', (m) => void (m.brut = E.INVITE)],
  ];
  for (const [nom, prepare] of cas) {
    it(`${nom} : même erreur pour un envoi vocal et un envoi ordinaire, aucune écriture`, async () => {
      const erreurs: string[] = [];
      for (const vocal of [false, true]) {
        const { gc, m } = await monde();
        await prepare(m);
        const avant = ecritures(m);
        try {
          await m.envoyer('bonjour', [], undefined, vocal);
          erreurs.push('accepté');
        } catch (e) {
          erreurs.push((e as Error).message);
        }
        assert.equal(ecritures(m), avant, `${nom} (vocal ${vocal}) : une écriture tmux est partie`);
        assert.deepEqual(gc.soumis(), [], `${nom} (vocal ${vocal}) : un submit est parti`);
      }
      assert.equal(erreurs[0], erreurs[1], nom);
      assert.notEqual(erreurs[0], 'accepté', `${nom} : le cas doit refuser`);
    });
  }

  it('l’envoi vocal ne double aucun envoi en vol : un second, sans `suivi`, est refusé comme un envoi ordinaire', async () => {
    const { gc, m } = await monde({ cfg: { envoi: 'gascity' } });
    gc.retenir();
    const premier = m.envoyer('un', [], S1, true);
    await gc.arrivee(1);
    await assert.rejects(m.envoyer('deux', [], undefined, true), /^Error: 409 un envoi est en cours/);
    gc.relacher();
    await premier;
    assert.deepEqual(gc.soumis(), [marquer('un', G)]);
  });
});

describe('le fil publie les tours vocaux sans marque (E-14, REQ-013)', () => {
  it('un tour `user` marqué : `vocal: true`, texte sans marque, par `ajouter` et par `precedents` ; les formes `user` et `attachment` sont reconnues', async () => {
    const { m, trames } = await monde();
    m.merge([ligneUser('u1', marquer('bonjour', G)), ligneAbsorbee('u2', marquer('encore', G))]);
    assert.deepEqual(trames.tours.map((t) => [t.text, t.vocal]), [['bonjour', true], ['encore', true]]);
    const p = await m.precedents(99);
    assert.deepEqual(p.tours.map((t) => [t.text, t.vocal]), [['bonjour', true], ['encore', true]]);
    assert.equal(interne(m).turns[0].text, marquer('bonjour', G), 'la mémoire garde le texte reçu');
  });

  it('une marque d’un autre chemin, un tour du maire, un outil, une commande : intacts, sans `vocal`', async () => {
    const { m, trames } = await monde();
    const autre = marquer('bonjour', '/srv/maire-2/gabarit-vocal.md');
    m.merge([
      ligneUser('u1', autre),
      ligneMaire('a1', marquer('réponse qui cite la marque', G)),
      { uuid: 'a2', type: 'assistant', timestamp: '2026-12-16T10:00:03Z', message: { id: 'm2', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: G } }] } },
      ligneUser('u3', '<command-name>/compact</command-name><command-message>compact</command-message><command-args></command-args>'),
    ]);
    for (const t of trames.tours) assert.equal('vocal' in t, false, JSON.stringify(t).slice(0, 80));
    assert.equal(trames.tours[0].text, autre);
    assert.equal(trames.tours[1].text, marquer('réponse qui cite la marque', G));
  });
});

describe('les mots fermés du journal (E-15, REQ-014)', () => {
  it('`MOTS_APPEL` est figée', () => {
    assert.deepEqual([...MOTS_APPEL], ['appel : refusé (voix éteinte)', 'appel : refusé (pièce jointe)', 'appel : refusé (marque imitée)']);
    for (const mot of MOTS_APPEL) assert.equal(MOTS_RELANCE.includes(mot), false, 'les listes fermées ne se mêlent pas');
  });

  it('chaque refus écrit exactement sa ligne, jamais le texte ni le chemin', async () => {
    const eteint = await monde({ voix: false });
    await assert.rejects(eteint.m.envoyer('bonjour', [], S1, true), /^Error: 403 /);
    assert.deepEqual(eteint.m.journal.filter((l) => l.startsWith('appel :')), [MOTS_APPEL[0]]);
    const { m } = await monde();
    await assert.rejects(m.envoyer('bonjour', [PIECE], S1, true), /^Error: 400 /);
    await assert.rejects(m.envoyer('[Message vocal : forgé]', [], S1), (e: Error) => e.message === `400 ${MARQUE_IMITEE}`);
    await assert.rejects(m.envoyer('[message vocal', [], S2, true), (e: Error) => e.message === `400 ${MARQUE_IMITEE}`);
    assert.deepEqual(m.journal.filter((l) => l.startsWith('appel :')), [MOTS_APPEL[1], MOTS_APPEL[2], MOTS_APPEL[2]]);
    for (const l of m.journal) assert.ok(!l.includes(G) && !l.includes('forgé'), l);
  });

  it('la ligne de mesure d’un envoi vocal = celle d’un envoi ordinaire plus le seul mot `vocal`, en deuxième place ; elle reste dans la grammaire de #109', async () => {
    const a = await monde();
    await a.m.envoyer('bonjour maire-1', [], S1, true);
    await livre(a.m, S1);
    const b = await monde();
    await b.m.envoyer('bonjour maire-1', [], S1, false);
    await livre(b.m, S1);
    assert.equal(sansMot(a.m.derniere()), b.m.derniere());
    assert.match(a.m.derniere(), /^envoi : envoi · vocal · /);
    assert.match(sansMot(a.m.derniere()), RE_LIGNE_MESURE_109);
    assert.ok(!a.m.derniere().includes(String(marquer('bonjour maire-1', G).length)), 'jamais la longueur');
  });

  it('un refus de la ville après « remis » : la ligne de mesure porte `vocal` et l’échec', async () => {
    const { gc, m } = await monde({ cfg: { envoi: 'gascity' } });
    gc.etat.reponse = { code: 500, corps: '{"error":"x"}' };
    await m.envoyer('bonjour', [], S1, true);
    await attendre(() => livraisons(m)?.[0]?.etat === 'echec', 'issue echec');
    assert.match(m.derniere(), /^envoi : envoi · vocal · /);
  });
});

describe('le chemin du gabarit n’est dans aucune sortie propre du cockpit (E-16, REQ-013, REQ-014)', () => {
  // Le sujet `ecran` (vue du terminal) est HORS de ce balayage, voulu : il reflète le terminal du maire tel qu'il est et n'est pas modifié (REQ-013, limite 1).
  // Le chemin n'est pas un secret ; l'essai E-16b garde que cette vue n'est pas retouchée.
  it('un cycle complet : envoi vocal tmux, repli, refus des trois sortes, échec dont l’erreur recopie le message, relecture, « charger plus », rappel ↑', async () => {
    const { gc, m, trames } = await monde();
    const publie: string[] = [];
    const noter = (x: unknown) => void publie.push(JSON.stringify(x));
    const erreurs: string[] = [];
    const essayer = async (p: Promise<unknown>) => {
      try {
        noter(await p);
      } catch (e) {
        erreurs.push((e as Error).message);
      }
    };
    await essayer(m.envoyer('court', [], S1, true));
    await livre(m, S1);
    await essayer(m.envoyer('un\ndeux', [], S2, true)); // repli Gas City
    await livre(m, S2);
    await essayer(m.envoyer('x', [PIECE], S3, true)); // pièce
    await essayer(m.envoyer('[Message vocal : forgé]', [], 'a1b2c3d8', true));
    // Un échec dont le texte d'erreur recopie le message de la ville, chemin compris.
    gc.etat.reponse = { code: 500, corps: JSON.stringify({ error: `échec sur ${marquer('boucle', G)}` }) };
    await essayer(m.envoyer('x'.repeat(500) + '\nsuite', [], 'a1b2c3d9', true));
    await attendre(() => livraisons(m)?.some((l) => l.etat === 'echec') ?? false, 'issue echec');
    const eteint = await monde({ voix: false });
    await essayer(eteint.m.envoyer('bonjour', [], S1, true));
    // Le journal de session relu : le tour marqué, par `ajouter`, par « charger plus », par le rappel ↑.
    m.merge([ligneUser('u1', marquer('court', G)), ligneUser('u2', marquer('un\ndeux', G))]);
    noter((await m.precedents(99)).tours);
    noter(await m.historique());
    for (const e of trames.etats) noter(e);
    noter(m.etat());
    for (const t of trames.tours) noter(t);
    for (const l of [...m.journal, ...eteint.m.journal]) publie.push(l);
    publie.push(...erreurs);
    const tout = publie.join('\n');
    assert.ok(tout.length > 500, 'le balayage a vu quelque chose');
    const k = tout.indexOf(G);
    assert.equal(tout.includes(G), false, `le chemin du gabarit est dans une sortie propre du cockpit : …${tout.slice(Math.max(0, k - 120), k + 60)}…`);
  });
});

describe('la vue du terminal n’est pas touchée, clé allumée comme éteinte (E-16b, REQ-013, REQ-014)', () => {
  // Un écran de commande (/model) dont le haut porte l'historique du terminal : la ligne marquée, coupée à la largeur du faux terminal.
  const ecran = (ligne: string, largeur: number): string => {
    const coupes: string[] = [];
    for (let i = 0; i < ligne.length; i += largeur - 2) coupes.push(`${i === 0 ? '> ' : '  '}${ligne.slice(i, i + largeur - 2)}`);
    return [...coupes, '', E.MODEL].join('\n');
  };
  const LONG = `/${'a'.repeat(299)}`;
  // Largeur 80 : la ligne marquée est coupée (le chemin peut être à cheval sur deux rangées) ; largeur 500 : elle tient sur une seule rangée, le chemin entier
  // y est (c'est le cas où un masquage ajouté à la vue le ferait disparaître : M11).
  for (const [g, largeur] of [[G, 80], [G, 500], [LONG, 80], [LONG, 500]] as const) {
    it(`chemin de ${g.length} caractères, terminal de ${largeur} colonnes : les mêmes lignes, ligne marquée comprise, avec et sans la clé`, async () => {
      const texte = ecran(marquer('bonjour', g), largeur);
      const vues = async (voix: boolean) => {
        const x = await monde(voix ? { cfg: { voix: { gabarit: g } } } : { voix: false });
        x.m.confirmeMs = 5;
        x.m.ecranMs = 5;
        x.m.brut = texte;
        await x.m.majInvite();
        await attendre(() => x.m.vues.at(-1)?.ouvert === true, 'vue ouverte');
        return (x.m.vues as VueEcran[]).filter((v) => v.ouvert);
      };
      const avec = await vues(true);
      const sans = await vues(false);
      assert.deepEqual(avec.at(-1), sans.at(-1), 'la vue publiée est la même, clé allumée ou éteinte');
      const sansEspace = (t: string) => t.replace(/\s+/g, '');
      assert.equal(sansEspace(avec.at(-1)!.lignes.join('')).includes(sansEspace(marquer('bonjour', g))), true, 'la ligne marquée entière, chemin compris, est dans la vue');
      if (largeur === 500) assert.equal(avec.at(-1)!.lignes.some((l) => l.includes(g)), true, 'le chemin entier tient sur une seule rangée de la vue');
      // La fonction elle-même : aucune ligne n'est retouchée.
      const lignes = avec.at(-1)!.lignes;
      assert.deepEqual(lignes.slice(lignes.findIndex((l) => l !== '')), vueDe(texte).lignes, 'le faux terminal ajoute des rangées vides en tête, rien d’autre');
    });
  }
});

describe('la marque ne sort pas de `demarquer` altérée (coup d’œil de cohérence)', () => {
  it('le texte figé et la marque d’un chemin se retrouvent dans une ligne marquée', () => {
    assert.ok(marquer('x', G).startsWith(MARQUE_APPEL.replace('{gabarit}', G)));
    assert.deepEqual(demarquer(marquer('x', G), G), { texte: 'x', vocal: true });
  });
});
