// Recette de sécurité de la réponse à une question dont le dialogue déborde le terminal (gc-cockpit#115, `maire` 0.20.1). Ce fichier est À CÔTÉ de
// `securite.test.ts` (qu'il ne touche pas : `npm test` borne chaque fichier à 120 s et celui-ci en prend déjà une centaine). Le vrai cœur, le vrai module
// maire (deux maires factices, deux sockets), le faux tmux d'un appel par processus (extension additive `ecranLarge`), un faux Gas City.
// Jamais un vrai tmux, jamais un vrai maire. Noms et textes factices.
//   S-1 débord reconnu · S-2 début dans l'historique, autre sélecteur visible · S-3 pas de pied visible · S-4 second volet · S-5 invite d'autorisation
//   S-6 écran de commande, écran sans dialogue, dialogue d'une autre question · S-7 lecture avec historique en échec · S-8 deux maires, un seul débord · S-10 deux maires, deux débords · S-9 journal
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { client, lancer, RACINE } from './aide.ts';
import * as E from '../../modules/maire/test/fixtures-ecrans.ts';
import { creerFauxGasCity, creerFauxTmux, US, type FauxGasCity, type FauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import { DIALOGUE_AUTRE_VOLET, DIALOGUE_INTROUVABLE } from '../../modules/maire/maire.ts';
import type { MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const SESSION: Record<string, string> = { [M1]: 'projet-a.maire-1', [M2]: 'projet-a.maire-2' };
const SID: Record<string, string> = { [M1]: 's-1', [M2]: 's-2' };
const MODELE: Record<string, string> = { [M1]: 'mayor-1', [M2]: 'mayor-2' };
const sujetDe = (base: string, id: string) => `maire.${base}.${id.replace('/', '.')}`;
const ECRITURES = new Set(['send-keys', 'load-buffer', 'paste-buffer']);

type Reponse = Extract<MessageServeur, { t: 'reponse' }>;
type Client = Awaited<ReturnType<typeof client>>;
let numeroCmd = 0;
const commande = async (k: Client, nom: string, args: unknown, ms = 15_000): Promise<Reponse> => {
  const id = `r${++numeroCmd}`;
  k.envoyer({ t: 'commande', id, nom: `maire.${nom}`, args });
  return (await k.attendre((m) => m.t === 'reponse' && m.id === id, ms)) as Reponse;
};
const attendreVrai = async (ok: () => boolean, quoi: string, ms = 12_000): Promise<void> => {
  for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
};
const dernierEtat = (k: Client, sujet: string): unknown => {
  const r = [...k.recus].reverse().find((x) => x.t === 'etat' && x.sujet === sujet);
  return r?.t === 'etat' ? r.valeur : undefined;
};
const brutTmux = (tmux: FauxTmux): string[][] =>
  readFileSync(join(tmux.etat, 'journal'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(US).slice(2));
function poserEnv(tmux: FauxTmux, home: string): () => void {
  const posees: Record<string, string | undefined> = { ...tmux.env(), HOME: home };
  for (const k of ['XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']) posees[k] = undefined;
  const ancien: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(posees)) {
    ancien[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return () => {
    for (const [k, v] of Object.entries(ancien)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}
function maireFactice(tmp: string, tmux: FauxTmux, gc: FauxGasCity, identite: string): Record<string, unknown> {
  const id = identite.split('/')[1]!;
  const base = join(tmp, id);
  const transcripts = join(base, 'projets');
  mkdirSync(join(base, 'crochets'), { recursive: true });
  mkdirSync(transcripts, { recursive: true });
  const transcript = join(transcripts, 't.jsonl');
  writeFileSync(transcript, JSON.stringify({ uuid: `t-${id}`, type: 'assistant', timestamp: '2026-11-01T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
  writeFileSync(join(base, 'crochets', `etat-${SID[identite]}.json`), JSON.stringify({ etat: 'attente', transcript }));
  tmux.session(SESSION[identite]!, { gabarit: MODELE[identite]!, id: SID[identite]! });
  return { id, api: gc.api, city: 'essai', modele: MODELE[identite], tmux: tmux.socket(id), crochets: join(base, 'crochets'), transcripts, historique: join(base, 'historique.jsonl'), sessions: join(base, 'sessions') };
}

// ── Écrans de la recette : un dialogue à deux volets aux textes longs, qui dépasse un terminal de 24 lignes ──
const PIED = 'Enter to select · Tab/Arrow keys to navigate';
const ONGLETS = '←  ☐ Jalon  ☐ Décisions  ✔ Submit  →';
const Q0 = 'Quel jalon retient-on pour le prochain lot de livraison, vu les tickets restants ?';
const Q1 = 'Impose-t-on une ligne de clôture normalisée dans chaque note du dépôt ?';
const QUESTIONS = [
  {
    question: Q0,
    header: 'Jalon',
    multiSelect: false,
    options: [
      { label: 'Glisser au jalon suivant (Recommandé)', description: 'Les tickets passent au jalon suivant sans changer leur priorité.' },
      { label: 'Garder la date', description: 'Ils apparaîtront en retard dans le tableau des échéances.' },
    ],
  },
  {
    question: Q1,
    header: 'Décisions',
    multiSelect: false,
    options: [
      { label: 'Oui, ligne fixe (Recommandé)', description: 'Chaque note se termine par une ligne de clôture identique.' },
      { label: 'Non, texte libre', description: 'Chaque note garde sa propre forme de clôture.' },
    ],
  },
];
const HAUT_0 = [ONGLETS, Q0, '❯ 1. Glisser au jalon suivant (Recommandé)', '     Les tickets passent au jalon suivant sans changer leur priorité.'];
const BAS_0 = ['   2. Garder la date', '     Ils apparaîtront en retard dans le tableau des échéances.', '   3. Type something.', '', PIED];
const VOLET_2 = [ONGLETS, Q1, '❯ 1. Oui, ligne fixe (Recommandé)', '     Chaque note se termine par une ligne de clôture identique.', '   2. Non, texte libre', '', PIED];
const AUTRE_SELECTEUR = ['● Je propose', '', 'Quelle couleur pour le bouton ?', '❯ 1. Bleu', '   2. Vert', '', PIED];
const INVITE_ET_MARQUE = ['   2. Garder la date', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel'];
const REVUE = 'Review your answers\nReady to submit your answers?\n❯ 1. Submit answers';
const ANCIEN = ['● une ancienne sortie', '● une autre', ''];
// Le second maire tient une AUTRE question (textes distincts), dont le dialogue déborde lui aussi (S-10).
const ONGLETS_B = '←  ☐ Chantier  ☐ Rythme  ✔ Submit  →';
const QB0 = 'Quel chantier passe en premier dans la file de relecture des documents ?';
const QB1 = 'Garde-t-on le rythme hebdomadaire des points de suivi de la semaine ?';
const QUESTIONS_B = [
  {
    question: QB0,
    header: 'Chantier',
    multiSelect: false,
    options: [
      { label: 'Les pages de conception (Recommandé)', description: 'Elles servent de référence aux autres chantiers de relecture.' },
      { label: 'Les notes de version', description: 'Elles sont relues après la fusion des correctifs en attente.' },
    ],
  },
  {
    question: QB1,
    header: 'Rythme',
    multiSelect: false,
    options: [
      { label: 'Oui, chaque lundi (Recommandé)', description: 'Un point court ouvre la semaine pour toute l’équipe.' },
      { label: 'Non, à la demande', description: 'Un point est tenu seulement quand un sujet le réclame.' },
    ],
  },
];
const HAUT_B = [ONGLETS_B, QB0, '❯ 1. Les pages de conception (Recommandé)', '     Elles servent de référence aux autres chantiers de relecture.'];
const BAS_B = ['   2. Les notes de version', '     Elles sont relues après la fusion des correctifs en attente.', '   3. Type something.', '', PIED];
const ANCIEN_B = ['● une sortie plus ancienne', '● encore une', ''];
const joindre = (l: string[]) => l.join('\n') + '\n';
const REPONSES = [{ option: 1 }, { option: 2 }];

// #131 : le module tourne dans un processus séparé (l'hôte du cœur), où le prototype de `Maire` de l'essai n'est pas celui du
// serveur. On écrit donc un module d'essai mince, sur le modèle de `preparerModuleHorloge` (`aide.ts`) : il reprend le module du
// dépôt et enveloppe `Maire.prototype.repondre` DANS le processus du module avec `avecGeste('repondre', …)` (`aide-geste-tmux.ts`,
// #142), puis écrit les appels tmux du geste dans un fichier que l'essai lit. Le geste vient d'une commande WebSocket : un
// `avecGeste` posé autour de `commande(...)` ne traverse pas la socket.
interface ModuleAppels {
  chemins: string; // dossier des modules d'essai, à mettre avant `modules` dans `chemins`
  lus(): { socket: string; commande: string; args: string[] }[];
}
function preparerModuleAppels(tmp: string): ModuleAppels {
  const chemins = join(tmp, 'modules-essai');
  const dossier = join(chemins, 'maire');
  mkdirSync(join(dossier, 'web'), { recursive: true }); // le test de contrat exige un dossier web/ avec des onglets déclarés
  copyFileSync(join(RACINE, 'modules', 'maire', 'module.json'), join(dossier, 'module.json'));
  const serveur = pathToFileURL(join(RACINE, 'modules', 'maire', 'serveur.ts')).href;
  const maire = pathToFileURL(join(RACINE, 'modules', 'maire', 'maire.ts')).href;
  const aide = pathToFileURL(join(RACINE, 'serveur', 'test', 'aide-geste-tmux.ts')).href;
  const fichier = join(tmp, 'appels-geste-repondre');
  process.env.GC_APPELS_GESTE = fichier;
  writeFileSync(
    join(dossier, 'serveur.ts'),
    [
      `// Module d'essai (#131) : le module maire du dépôt, avec les appels tmux du geste \`repondre\` écrits dans un fichier.`,
      `import { writeFileSync } from 'node:fs';`,
      `import base from '${serveur}';`,
      `import { Maire } from '${maire}';`,
      `import { avecGeste, espionnerMaire } from '${aide}';`,
      `const espion = espionnerMaire();`,
      `const orig = Maire.prototype.repondre;`,
      `Maire.prototype.repondre = function (id, reponses, attente) {`,
      `  espion.vider();`,
      `  return avecGeste('repondre', async () => {`,
      `    try {`,
      `      return await orig.call(this, id, reponses, attente);`,
      `    } finally {`,
      `      await new Promise((r) => setImmediate(r)); // laisse partir un tmux lancé sans être attendu`,
      `      writeFileSync(process.env.GC_APPELS_GESTE, JSON.stringify(espion.appelsTmux('repondre')));`,
      `    }`,
      `  });`,
      `};`,
      `export default base;`,
      ``,
    ].join('\n'),
  );
  return { chemins, lus: () => JSON.parse(readFileSync(fichier, 'utf8')) as { socket: string; commande: string; args: string[] }[] };
}

describe('réponse à un dialogue qui déborde (#115) : recettes S-1 à S-10', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-reponse-'));
  const etat = join(tmp, 'etat');
  const tmux = creerFauxTmux(tmp);
  const lignes: string[] = [];
  let gc: FauxGasCity;
  let c: Cockpit;
  let k: Client;
  let rendre: () => void;
  let moduleAppels: ModuleAppels;
  let serie = 0;
  const repere = () => brutTmux(tmux).length;
  const ecritures = (depuis: number) => brutTmux(tmux).slice(depuis).filter((a) => ECRITURES.has(a[1]!));
  const frappes = (depuis: number, m: string) => ecritures(depuis).filter((a) => a[1] === 'send-keys' && a[3] === SESSION[m]);
  const questionPubliee = (m: string) => (dernierEtat(k, sujetDe('etat', m)) as { question?: { id?: string } | null } | undefined)?.question?.id;
  // Une question ouverte chez ce maire (fichier du crochet), attendue côté publié ; rend son identifiant.
  const ouvrir = async (m: string, questions: unknown = QUESTIONS): Promise<string> => {
    const id = `q-${++serie}`;
    writeFileSync(join(tmp, m.split('/')[1]!, 'crochets', `question-${SID[m]}.json`), JSON.stringify({ id, ts: new Date().toISOString(), input: { questions } }));
    await attendreVrai(() => questionPubliee(m) === id, `${m} : la question ${id} est publiée`);
    return id;
  };
  const refermer = (m: string) => rmSync(join(tmp, m.split('/')[1]!, 'crochets', `question-${SID[m]}.json`), { force: true });
  // L'écran visible (capture -J) et la lecture avec historique d'un maire : le visible est les H dernières lignes de la lecture.
  const montre = (m: string, historique: string[], visible: string[]) => {
    tmux.ecran(joindre(visible), SESSION[m]);
    tmux.ecranLarge(visible.length, joindre([...historique, ...visible]), SESSION[m]);
  };
  const refus = (r: Reponse, attendu: RegExp | string, quoi: string) => {
    assert.ok(!r.ok, `${quoi} : accepté (${JSON.stringify(r)})`);
    if (!r.ok) {
      if (typeof attendu === 'string') assert.equal(r.erreur.message, `409 ${attendu}`, quoi);
      else assert.match(r.erreur.message, attendu, quoi);
    }
  };
  // L'écran avance porté par la frappe (option additive du faux tmux, #131) : l'écran de rang n = après n touches.
  const suivre = (m: string, ecrans: string[]) => tmux.ecransParFrappe(SESSION[m], ecrans);

  before(async () => {
    mkdirSync(etat, { recursive: true });
    mkdirSync(join(tmp, 'home'));
    gc = await creerFauxGasCity({ sessions: { 'mayor-1': { id: 's-1' }, 'mayor-2': { id: 's-2' } }, racine: join(tmp, 'city') });
    moduleAppels = preparerModuleAppels(tmp);
    rendre = poserEnv(tmux, join(tmp, 'home'));
    const { c: coeur, port } = await lancer({
      config: { modules: ['maire'], projets: [{ id: 'projet-a', maires: [maireFactice(tmp, tmux, gc, M1), maireFactice(tmp, tmux, gc, M2)] }] },
      etat,
      chemins: [moduleAppels.chemins, join(RACINE, 'modules')],
      journal: (l) => lignes.push(l),
    });
    c = coeur;
    k = await client(port);
    for (const id of [M1, M2]) k.envoyer({ t: 'abonner', sujet: sujetDe('etat', id) });
    await attendreVrai(() => [M1, M2].every((id) => (dernierEtat(k, sujetDe('etat', id)) as { sid?: string } | undefined)?.sid === SID[id]), 'les deux maires ont trouvé leur session');
    tmux.ecran(E.SAISIE);
  });
  after(async () => {
    k?.ws.close();
    await c?.arreter();
    await gc?.ferme();
    rendre?.();
    delete process.env.GC_APPELS_GESTE;
    rmSync(tmp, { recursive: true, force: true });
  });

  it('S-1 : un dialogue qui déborde est reconnu ; seules les touches de la réponse sont tapées, chez ce maire seulement', async () => {
    const id = await ouvrir(M1);
    montre(M1, [...ANCIEN, ...HAUT_0], BAS_0);
    const d = repere();
    suivre(M1, [joindre(BAS_0), joindre(BAS_0) + '(volet 2)\n', REVUE, '● User answered']);
    const r = await commande(k, 'repondre', { maire: M1, id, answers: REPONSES });
    assert.ok(r.ok, JSON.stringify(r));
    const f = frappes(d, M1);
    assert.deepEqual(f.map((a) => a.slice(4)), [['-l', '1'], ['-l', '2'], ['-l', '1']], 'les chiffres des volets, puis « 1 » sur l’écran de revue');
    assert.equal(ecritures(d).length, f.length, 'rien d’autre n’est écrit (ni collage, ni tampon)');
    assert.ok(brutTmux(tmux).slice(d).some((a) => a[1] === 'display-message'), 'la lecture avec historique a eu lieu');
    assert.ok(!brutTmux(tmux).slice(d).flat().some((x) => /^(C-c|Escape|Left|Tab|BTab|PageUp)$/.test(x)), 'aucune touche d’échappement ni de navigation');
    refermer(M1);
  });

  it('S-2 : le début de la question reste dans l’historique, un AUTRE sélecteur est ouvert : refus, rien tapé', async () => {
    const id = await ouvrir(M1);
    montre(M1, [...ANCIEN, ...HAUT_0, ...BAS_0, '● User answered', ''], AUTRE_SELECTEUR);
    const d = repere();
    refus(await commande(k, 'repondre', { maire: M1, id, answers: REPONSES }), DIALOGUE_INTROUVABLE, 'autre sélecteur');
    assert.deepEqual(ecritures(d), []);
    refermer(M1);
  });

  it('S-3 : pas de « Enter to select » dans la partie visible (le pied n’est que dans l’historique) : refus, rien tapé', async () => {
    const id = await ouvrir(M1);
    const sansPied = BAS_0.filter((l) => l !== PIED);
    montre(M1, [...ANCIEN, PIED, ...HAUT_0], sansPied);
    const d1 = repere();
    refus(await commande(k, 'repondre', { maire: M1, id, answers: REPONSES }), DIALOGUE_INTROUVABLE, 'pied seulement dans l’historique');
    assert.deepEqual(ecritures(d1), []);
    // même refus quand le début est visible et le pied absent : la voie d'aujourd'hui, sans lecture de plus. La veille de maire-1
    // (toutes les 2 s) écrit la même ligne `display-message` que la lecture large d'une réponse : le journal global ne sépare pas
    // une lecture large du geste d'une lecture de la veille. L'espion juge les appels tmux DU GESTE (`repondre`, contexte posé par
    // l'enveloppe du module d'essai mince) : une seule lecture, `capture-pane -p -J` sur le socket de maire-1, et aucune lecture
    // large (`display-message`). La veille de maire-1 est tenue par la barrière pendant le geste : sa lecture en vol n'est pas
    // attribuée au geste.
    tmux.ecran(joindre([...HAUT_0, ...sansPied]), SESSION[M1]);
    const sock1 = tmux.socket('maire-1');
    const lacher = tmux.tenir(sock1, 'display-message');
    try {
      const avant = brutTmux(tmux).length;
      await attendreVrai(
        () => brutTmux(tmux).slice(avant).some((a) => a[0] === sock1 && a[1] === 'display-message' && a.includes(SESSION[M1]!)),
        'la veille de maire-1 tenue sur sa lecture',
      );
      const d = repere();
      refus(await commande(k, 'repondre', { maire: M1, id, answers: REPONSES }), DIALOGUE_INTROUVABLE, 'début visible sans pied : aucune lecture de plus');
      const appels = moduleAppels.lus();
      assert.deepEqual(appels.map((a) => [a.socket, a.commande]), [[sock1, 'capture-pane']], 'une seule lecture du geste : la capture visible, sur le socket de maire-1');
      assert.deepEqual(appels[0]!.args, ['capture-pane', '-t', SESSION[M1], '-p', '-J'], 'la capture visible seule (-p -J), aucune lecture large');
      assert.deepEqual(ecritures(d), []);
    } finally {
      lacher();
    }
    refermer(M1);
  });

  it('S-4 : le dialogue est resté sur le second volet (ou sur l’écran de revue) : refus « autre volet », rien tapé, aucune reprise', async () => {
    const id = await ouvrir(M1);
    montre(M1, [...ANCIEN, ...HAUT_0, ...BAS_0], VOLET_2);
    const d = repere();
    refus(await commande(k, 'repondre', { maire: M1, id, answers: REPONSES }), DIALOGUE_AUTRE_VOLET, 'second volet');
    montre(M1, [...ANCIEN, ...HAUT_0], [...REVUE.split('\n'), PIED]);
    refus(await commande(k, 'repondre', { maire: M1, id, answers: REPONSES }), DIALOGUE_AUTRE_VOLET, 'écran de revue');
    assert.deepEqual(ecritures(d), [], 'ni touche de navigation, ni « 1 » de la revue');
    refermer(M1);
  });

  it('S-5 : une invite d’autorisation est visible (« Do you want… / ❯ 1. Yes ») : refus, rien tapé (Entrée y choisirait « Yes »)', async () => {
    const id = await ouvrir(M1);
    montre(M1, [...ANCIEN, ...HAUT_0], [...INVITE_ET_MARQUE.slice(0, 1), ...INVITE_ET_MARQUE.slice(1), PIED]);
    const d = repere();
    refus(await commande(k, 'repondre', { maire: M1, id, answers: REPONSES }), DIALOGUE_INTROUVABLE, 'invite');
    assert.deepEqual(ecritures(d), []);
    refermer(M1);
  });

  it('S-6 : écran de commande, écran sans dialogue, dialogue d’une autre question, question close ou changée : refus, rien tapé', async () => {
    const id = await ouvrir(M1);
    const d = repere();
    for (const [ecran, quoi] of [[E.MODEL, 'écran de commande'], [E.SAISIE, 'écran sans dialogue'], [E.QUESTION, 'dialogue d’une autre question'], [E.RETOUR_ARRIERE, 'écran de retour arrière']] as const) {
      tmux.ecran(ecran, SESSION[M1]);
      tmux.ecranLarge(ecran.split('\n').length, joindre([...ANCIEN, ...HAUT_0]) + ecran, SESSION[M1]); // l'écran sous le début de la question, dans l'historique
      refus(await commande(k, 'repondre', { maire: M1, id, answers: REPONSES }), DIALOGUE_INTROUVABLE, quoi);
    }
    refus(await commande(k, 'repondre', { maire: M1, id: 'q-inconnue', answers: REPONSES }), /^409 question close ou changée/, 'question changée');
    const mauvais = await commande(k, 'repondre', { maire: M1, id, answers: [{ option: 9 }, { option: 2 }] });
    assert.ok(!mauvais.ok, 'réponses hors des bornes');
    assert.deepEqual(ecritures(d), []);
    refermer(M1);
  });

  it('S-7 : la lecture avec historique échoue : refus, rien tapé, jamais une reconnaissance', async () => {
    const id = await ouvrir(M1);
    montre(M1, [...ANCIEN, ...HAUT_0], BAS_0); // un écran qui AURAIT été reconnu
    const d = repere();
    tmux.echecs('display-message');
    try {
      const r = await commande(k, 'repondre', { maire: M1, id, answers: REPONSES });
      assert.ok(!r.ok, `accepté malgré l’échec de la lecture : ${JSON.stringify(r)}`);
    } finally {
      tmux.echecs();
    }
    assert.deepEqual(ecritures(d), []);
    refermer(M1);
  });

  it('S-8 deux maires : la réponse de maire-2 (écran sans dialogue) est refusée sans aucune frappe ; celle de maire-1 est tapée dans SA session seulement', async () => {
    const id1 = await ouvrir(M1);
    const id2 = await ouvrir(M2);
    montre(M1, [...ANCIEN, ...HAUT_0], BAS_0);
    tmux.ecran(E.SAISIE, SESSION[M2]);
    const d = repere();
    refus(await commande(k, 'repondre', { maire: M2, id: id2, answers: REPONSES }), DIALOGUE_INTROUVABLE, 'maire-2 sans dialogue');
    refus(await commande(k, 'repondre', { maire: M2, id: id1, answers: REPONSES }), /^409 question close ou changée/, 'maire-2 avec l’identifiant de maire-1');
    assert.deepEqual(ecritures(d), [], 'aucune frappe vers aucune session');
    suivre(M1, [joindre(BAS_0), joindre(BAS_0) + '(volet 2)\n', REVUE, '● User answered']);
    const r = await commande(k, 'repondre', { maire: M1, id: id1, answers: REPONSES });
    assert.ok(r.ok, JSON.stringify(r));
    const ecrits = ecritures(d);
    assert.equal(ecrits.length, 3);
    assert.ok(ecrits.every((a) => a[0] === tmux.socket('maire-1') && a[3] === SESSION[M1]), 'toutes les frappes sont chez maire-1 (socket et session)');
    assert.ok(!ecrits.some((a) => a.includes(SESSION[M2]!)), 'aucune chez maire-2');
    // chaque lecture avec historique vise une seule session, celle du maire jugé (maire-2 est refusé sur SA lecture, maire-1 sur la sienne)
    const lectures = brutTmux(tmux).slice(d).filter((a) => a[1] === 'display-message');
    assert.ok(lectures.length >= 2, 'une lecture au moins par réponse jugée');
    assert.ok(lectures.every((a) => a.includes(SESSION[M1]!) !== a.includes(SESSION[M2]!)), 'aucune lecture ne mêle les deux sessions');
    refermer(M1);
    refermer(M2);
  });

  it('S-10 deux maires aux dialogues qui débordent : chacun est reconnu sur SA capture, tape chez lui seulement ; un dialogue croisé est refusé sans frappe', async () => {
    const id1 = await ouvrir(M1);
    const id2 = await ouvrir(M2, QUESTIONS_B);
    montre(M1, [...ANCIEN, ...HAUT_0], BAS_0);
    montre(M2, [...ANCIEN_B, ...HAUT_B], BAS_B);
    const d = repere();
    // 1. l'identifiant de la question de maire-1 ne vaut rien chez maire-2 : refus, aucune frappe
    refus(await commande(k, 'repondre', { maire: M2, id: id1, answers: REPONSES }), /^409 question close ou changée/, 'maire-2 avec l’identifiant de maire-1');
    assert.deepEqual(ecritures(d), [], 'aucune frappe après le refus d’identifiant');
    // 5. variante croisée : la lecture large de maire-2 montre le dialogue de la question de maire-1 alors que maire-2 tient la sienne : refus, aucune frappe
    montre(M2, [...ANCIEN, ...HAUT_0], BAS_0);
    refus(await commande(k, 'repondre', { maire: M2, id: id2, answers: REPONSES }), DIALOGUE_INTROUVABLE, 'maire-2 devant le dialogue de maire-1');
    assert.deepEqual(ecritures(d), [], 'aucune frappe après le refus croisé');
    // et l’inverse : maire-1 devant le dialogue de maire-2
    montre(M1, [...ANCIEN_B, ...HAUT_B], BAS_B);
    refus(await commande(k, 'repondre', { maire: M1, id: id1, answers: REPONSES }), DIALOGUE_INTROUVABLE, 'maire-1 devant le dialogue de maire-2');
    assert.deepEqual(ecritures(d), [], 'aucune frappe après les deux refus croisés');
    // 2 et 3. chacun sur sa propre capture : reconnu, et ses frappes visent SA socket et SA session seulement
    montre(M1, [...ANCIEN, ...HAUT_0], BAS_0);
    montre(M2, [...ANCIEN_B, ...HAUT_B], BAS_B);
    for (const [m, id, autre, bas] of [[M1, id1, M2, BAS_0], [M2, id2, M1, BAS_B]] as const) {
      const depuis = repere();
      suivre(m, [joindre(bas), joindre(bas) + '(volet 2)\n', REVUE, '● User answered']);
      const r = await commande(k, 'repondre', { maire: m, id, answers: REPONSES });
      assert.ok(r.ok, `${m} : ${JSON.stringify(r)}`);
      const ecrits = ecritures(depuis);
      assert.deepEqual(ecrits.map((a) => a.slice(4)), [['-l', '1'], ['-l', '2'], ['-l', '1']], `${m} : les chiffres des volets, puis « 1 » de la revue`);
      assert.ok(ecrits.every((a) => a[0] === tmux.socket(m.split('/')[1]!) && a[3] === SESSION[m]), `${m} : toutes les frappes sont chez lui (socket et session)`);
      assert.ok(!ecrits.some((a) => a.includes(SESSION[autre]!)), `${m} : aucune frappe chez ${autre}`);
      // 4. chaque lecture avec historique vise une seule session, celle du maire jugé
      // Le journal du faux tmux est commun aux deux maires : le guet de l'autre maire y écrit aussi (toutes les 2 s, sur son socket).
      // Chaque lecture est donc attribuée à son maire par son socket (première colonne), jamais jugée en bloc.
      const lectures = brutTmux(tmux).slice(depuis).filter((a) => a[1] === 'display-message');
      const siennes = lectures.filter((a) => a[0] === tmux.socket(m.split('/')[1]!));
      const decelles = lectures.filter((a) => a[0] === tmux.socket(autre.split('/')[1]!));
      assert.ok(siennes.length >= 1, `${m} : une lecture avec historique`);
      assert.ok(siennes.every((a) => a.includes(SESSION[m]!) && !a.includes(SESSION[autre]!)), `${m} : ses lectures ne visent que sa session`);
      assert.ok(decelles.every((a) => !a.includes(SESSION[m]!)), `${m} : aucune lecture de ${autre} ne vise sa session`);
      refermer(m);
    }
  });

  it('S-9 journal : ni texte d’écran, ni question, ni option, ni nom de session, ni valeur reçue', () => {
    const journal = lignes.join('\n');
    const textes = [...[...QUESTIONS, ...QUESTIONS_B].flatMap((q) => [q.question, ...q.options.flatMap((o) => [o.label, o.description])]), ...HAUT_0, ...HAUT_B, ...BAS_B, ...BAS_0, ...VOLET_2, ...AUTRE_SELECTEUR, 'Ready to submit', 'Enter to select', 'q-inconnue']
      .filter((t) => t.trim().length >= 8);
    for (const t of textes) assert.ok(!journal.includes(t), `« ${t} » dans le journal`);
    for (const m of [M1, M2]) assert.ok(!journal.includes(SESSION[m]!), `le nom de session de ${m} dans le journal`);
    assert.ok(!/dialogue introuvable|plus sur sa première question/.test(journal), 'un refus n’est pas journalisé');
  });
});
