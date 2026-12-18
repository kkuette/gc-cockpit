// Référence d'avant #94 (US-8, BR-35, AC-12, AC-30, D-1) : ce que les modules `planches`, `questions` et `city` font, avec une
// config à section `maire` seule (un seul maire), sur un scénario fixe. `capturerReference` rend un objet JSON ;
// `fixtures/reference-94.json` est celui du code de `181127c`, capturé AVANT toute modification de #94, et la recette de
// comparaison (WI-9) exige que le code d'aujourd'hui rende le même, octet pour octet.
// Contenu : noms de sujets et de commandes de chaque module ; `meta.json` d'une planche publiée par la CLI ; valeurs publiées
// `planches.liste`, `planches.coin`, `questions.liste` (avec l'indicateur et l'écoute) ; arguments reçus par un faux
// `ctx.commande` (un commentaire, un lot de trois, un envoi d'état, une réponse de chaîne) ; clés ajoutées à l'environnement
// de la commande de `valider` ; vue des questions de chaînes de `fixtures-chaines.ts`.
// Ne contient PAS la sortie de `planche.ts lister` : sa colonne maire change volontairement (AC-7).
// L'horloge (`Date.now`) est figée pendant la capture : les horodatages sont donc fixes. Seuls les ids tirés au hasard (notes,
// fils) sont renommés `ID8-1`, `ID8-2`… dans l'ordre où ils apparaissent. Rien de réel : planches `planche-a` et `aujourdhui`,
// instance `essai`, maire `mayor-1` jamais nommé, projet jamais nommé (aucun `projets` : section `maire` seule).
// Pour régénérer (jamais pour « faire passer » un test : un écart est un défaut du module) :
//   git switch --detach 181127c && node serveur/test/reference-94.ts
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Contexte, ModuleServeur, Source } from '../src/contrat.ts';
import { chaine, indexerEvenements, nouveauTemps, questions as questionsDeChaines, type Bead, type Graphe, type Textes } from '../../modules/city/chaines.ts';
import city, { relayer } from '../../modules/city/serveur.ts';
import { MIN, t0 } from '../../modules/city/test/fixtures-chaines.ts';
import planches, { commenter, envoyerEtat, ecrireEtatPlanche } from '../../modules/planches/serveur.ts';
import { principal } from '../../modules/planches/planche.ts';
import questions from '../../modules/questions/serveur.ts';

type Json = Record<string, unknown>;

// Mercredi 11 novembre 2026, 10 h 37 UTC : n'importe quel instant fixe convient, tant qu'il ne change jamais.
const FIXE = Date.UTC(2026, 10, 11, 9, 37, 0);
const NOW_S = FIXE / 1000;

// Date.now est figée pendant la capture : l'attente se borne en tours de boucle (10 ms chacun), jamais en temps lu.
const attendre = async (ok: () => boolean, quoi: string, ms = 10_000): Promise<void> => {
  for (let i = 0; !ok(); i++) {
    if (i * 10 > ms) throw new Error(`référence : attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

// Les ids tirés au hasard (8 chiffres hexadécimaux) → ID8-n, dans l'ordre d'apparition ; la racine temporaire → <racine>.
function normaliser(v: unknown, racine: string): unknown {
  const ids = new Map<string, string>();
  const texte = JSON.stringify(v)
    .split(JSON.stringify(racine).slice(1, -1))
    .join('<racine>')
    .replace(/(?<![0-9a-zA-Z])[0-9a-f]{8}(?![0-9a-zA-Z])/g, (id) => {
      if (!ids.has(id)) ids.set(id, `ID8-${ids.size + 1}`);
      return ids.get(id)!;
    });
  return JSON.parse(texte);
}

// Un contexte factice : ce qui est publié est gardé (dernière valeur par sujet), la commande est notée.
interface Faux {
  ctx: Contexte;
  publies: Map<string, unknown>;
  appels: { commande: string; args: unknown }[];
  arret: AbortController;
}
function faux(nom: string, config: Record<string, unknown>, etat: string, appels: Faux['appels'], theme = ''): Faux {
  const publies = new Map<string, unknown>();
  const arret = new AbortController();
  const ctx: Contexte = {
    nom,
    config,
    // section `maire` seule : le projet implicite, tel que le cœur le donne (les modules d'avant #94 l'ignorent)
    projets: [{ id: 'principal', nom: 'principal', maires: [{ id: 'maire' }], rigs: [], sources: [], racines: [], implicite: true }],
    instance: { nom: 'essai', port: 8791, etat, theme },
    publier: (sujet, valeur) => void publies.set(sujet, JSON.parse(JSON.stringify(valeur))),
    ajouter: () => {},
    vider: () => {},
    lire: (sujet) => publies.get(sujet),
    commande: async (commande, args) => {
      appels.push({ commande, args: JSON.parse(JSON.stringify(args ?? null)) });
      return { status: 'accepted' };
    },
    adresse: (chemin) => `adresse:${chemin}`,
    journal: () => {},
    signal: arret.signal,
  };
  return { ctx, publies, appels, arret };
}

// Noms déclarés par un module : sujets, commandes, sources (fonction ou liste), défauts.
function interfaceDe(m: ModuleServeur & { defauts?: Record<string, unknown> }): Json {
  const projets = [{ id: 'principal', nom: 'principal', maires: [{ id: 'maire' }], rigs: [], sources: [], racines: [], implicite: true }] as const;
  const sujets = typeof m.sujets === 'function' ? m.sujets(m.defauts ?? {}, projets) : (m.sujets ?? {});
  const sources: Source[] = typeof m.sources === 'function' ? m.sources({ ...(m.defauts ?? {}), commande: '/x/commande' }, projets) : (m.sources ?? []);
  return {
    nom: m.nom,
    sujets: Object.entries(sujets).map(([nom, s]) => ({ nom, ...s })),
    commandes: Object.keys(m.commandes ?? {}),
    sources: sources.map((s) => ({ nom: s.nom, cadence: s.cadence })),
    defauts: m.defauts ?? {},
  };
}

// La planche du scénario : un SVG avec deux points d'accroche.
const HTML = "<!doctype html><html><head><title>A</title></head><body><svg><rect data-ancre='barre A'/><rect data-ancre='barre B'/></svg></body></html>";

// `racine` : un dossier vide, créé par l'appelant. Rend la référence (objet JSON stable).
export async function capturerReference(racine: string): Promise<Json> {
  const dateAvant = Date.now;
  Date.now = () => FIXE;
  const appels: Faux['appels'] = [];
  const arrets: AbortController[] = [];
  try {
    // ------------------------------------------------------------------------------------------ planches
    const dossier = join(racine, 'planches');
    const html = join(racine, 'planche.html');
    writeFileSync(html, HTML);
    const lieu = { racine: dossier, lien: 'http://localhost:8791/#planches/{id}' };
    const cli: { argv: string[]; code: number; sortie: string[] }[] = [];
    const lancer = (...argv: string[]): number => {
      const sortie: string[] = [];
      const code = principal(argv, lieu, (s) => void sortie.push(s));
      cli.push({ argv: argv.map((a) => (a === html ? '<planche.html>' : a)), code, sortie });
      return code;
    };
    // Publication par la CLI : une planche à description et icône, et la planche épinglée du coin.
    lancer('publier', html, '--titre', 'Planche A', '--id', 'planche-a', '--description', 'Une planche factice', '--icone', 'graphe');
    lancer('publier', html, '--titre', "Aujourd'hui", '--id', 'aujourdhui');
    lancer('note', 'Première note du maire');
    lancer('note', 'Seconde note du maire');
    const metas = {
      'planche-a': readFileSync(join(dossier, 'planche-a', 'meta.json'), 'utf8'),
      aujourdhui: readFileSync(join(dossier, 'aujourdhui', 'meta.json'), 'utf8'),
    };

    const pl = faux('planches', { ...(planches.defauts as Json), dossier }, '', appels);
    arrets.push(pl.arret);
    // Un commentaire sur la planche épinglée, un lot de trois et l'état de l'autre, tous relayés au faux maire.
    appels.length = 0;
    await commenter(pl.ctx, { id: 'aujourdhui', texte: 'Un commentaire du user', ancres: ['barre A'] });
    await commenter(pl.ctx, {
      id: 'planche-a',
      commentaires: [{ texte: 'Premier du lot', ancres: ['barre A'] }, { texte: 'Deuxième du lot' }, { texte: 'Troisième du lot\nsur deux lignes', ancres: ['barre A', 'barre B'] }],
    });
    ecrireEtatPlanche(pl.ctx, { id: 'planche-a', cle: 'choix', valeur: 'b' }, FIXE);
    ecrireEtatPlanche(pl.ctx, { id: 'planche-a', cle: 'coches', valeur: ['x', 'y'] }, FIXE);
    await envoyerEtat(pl.ctx, 'planche-a', FIXE);
    const appelsPlanches = appels.splice(0);
    lancer('repondre', 'aujourdhui', 'Réponse du maire au commentaire');
    // Les sujets que le module publie (veille du dossier) : liste et coin.
    planches.demarrer(pl.ctx);
    await attendre(() => pl.publies.has('liste') && pl.publies.has('coin'), 'planches.liste et planches.coin');
    pl.arret.abort();

    // ------------------------------------------------------------------------------------------ questions
    const fichier = join(racine, 'questions.json');
    const commande = join(racine, 'faux-questions');
    const journalEnv = join(racine, 'faux-questions.env.json');
    const brut = (n: number, o: Json = {}): Json => ({ n, sujet: 'Sujet factice', titre: `Question ${n}`, texte: '**Le contexte.**', choix: [['a', 'Oui'], ['b', 'Non']], avis: 'a', conseil: 'Pourquoi.', ref: 'Message factice', presse: false, posee: NOW_S - 600, ...o });
    writeFileSync(fichier, JSON.stringify({ mise_a_jour: NOW_S, prochain: 900, questions: [brut(1), brut(2, { presse: true, titre: 'Question qui presse' })], repondues: [] }));
    // Faux outil du maire : `etat --json` puis `valider`, et il note les clés d'environnement qu'il a reçues en plus du parent.
    writeFileSync(
      commande,
      `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs';
const argv = process.argv.slice(2);
const parent = JSON.parse(process.env.FAUX_PARENT ?? '{}');
const ajoutees = Object.keys(process.env).filter((k) => parent[k] !== process.env[k] && k !== 'FAUX_PARENT').sort();
let entree = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) entree += c;
const d = JSON.parse(readFileSync(process.env.QUESTIONS_DONNEES, 'utf8'));
if (argv[0] === 'etat') {
  console.log(JSON.stringify({ en_attente: d.questions.length, presse: d.questions.filter((q) => q.presse).length, maire_ecoute: true, a_lire: 0, mise_a_jour: d.mise_a_jour }));
} else {
  const n = Number(argv[1]);
  writeFileSync(process.env.FAUX_JOURNAL, JSON.stringify({ argv, entree, ajoutees }));
  console.log(JSON.stringify({ n, reponse: \`\${n} = a — \${entree.trim()}\`, quand: ${NOW_S}, maire_ecoute: true }));
}
`,
    );
    chmodSync(commande, 0o755);
    const parent: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(process.env)) parent[k] = v;
    const poses = { FAUX_PARENT: JSON.stringify(parent), FAUX_JOURNAL: journalEnv };
    const ancien: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(poses)) {
      ancien[k] = process.env[k];
      process.env[k] = v;
    }
    let questionsRef: Json;
    try {
      const q = faux('questions', { ...(questions.defauts as Json), fichier, commande }, '', appels);
      arrets.push(q.arret);
      questions.demarrer?.(q.ctx);
      const [source] = typeof questions.sources === 'function' ? questions.sources(q.ctx.config) : [];
      await attendre(() => q.publies.has('liste'), 'questions.liste');
      const ecoute = await source.lire(q.ctx);
      const avant = Object.fromEntries(q.publies);
      const resultat = await (questions.commandes!.valider as { traiter(a: unknown, c: Contexte): Promise<unknown> }).traiter({ n: 1, lettre: 'a', commentaire: 'Oui, comme proposé' }, q.ctx);
      const env = JSON.parse(readFileSync(journalEnv, 'utf8')) as { argv: string[]; entree: string; ajoutees: string[] };
      q.arret.abort();
      questionsRef = { publies: avant, ecoute, valider: { resultat, argv: env.argv, entree: env.entree, clesAjouteesALEnvironnement: env.ajoutees.filter((k) => !k.startsWith('FAUX_')) }, apres: q.publies.get('liste') };
    } finally {
      for (const [k, v] of Object.entries(ancien)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    // ------------------------------------------------------------------------------------------ city
    const dirChaines = join(import.meta.dirname, '..', '..', 'modules', 'city', 'test', 'fixtures', 'chaines');
    const jeu = JSON.parse(readFileSync(join(dirChaines, 'ex002.json'), 'utf8')) as { racine: Bead; graphe: Graphe; evenements: Record<string, unknown>[] };
    const temps = nouveauTemps();
    indexerEvenements(jeu.evenements, temps);
    const ouverte = { ...chaine(jeu.racine, jeu.graphe, temps, t0 + 45 * MIN), mouvement: t0 + 10 * MIN };
    const mails = JSON.parse(readFileSync(join(dirChaines, 'mails.json'), 'utf8')) as Record<string, unknown>[];
    const textes = new Map<string, Textes>([['ab-r2', { exigences: readFileSync(join(dirChaines, 'exigences.md'), 'utf8'), plan: readFileSync(join(dirChaines, 'plan.md'), 'utf8') }]]);
    const vueQuestions = questionsDeChaines([ouverte], mails, textes, { maintenant: t0 + 45 * MIN });
    const cible = vueQuestions.find((x) => x.sorte === 'confirmer')!;
    const ci = faux('city', { ...(city.defauts as Json) }, join(racine, 'etat-city'), appels);
    arrets.push(ci.arret);
    appels.length = 0;
    await relayer(ci.ctx, { cle: cible.cle, texte: 'Plutôt la seconde option', chaine: cible.ticket ?? cible.chaine, question: cible.question });
    const appelsCity = appels.splice(0);

    return normaliser(
      {
        reference: 'avant #94 : config à section `maire` seule, code de 181127c',
        interfaces: { planches: interfaceDe(planches), questions: interfaceDe(questions), city: interfaceDe(city) },
        planches: { cli, metas, valeurs: Object.fromEntries(pl.publies), appelsMaire: appelsPlanches },
        questions: questionsRef,
        city: { questions: vueQuestions, appelsMaire: appelsCity },
      },
      racine,
    ) as Json;
  } finally {
    for (const a of arrets) a.abort();
    Date.now = dateAvant;
  }
}

if (process.argv[1] === import.meta.filename) {
  const racine = mkdtempSync(join(tmpdir(), 'reference-94-'));
  try {
    mkdirSync(join(import.meta.dirname, 'fixtures'), { recursive: true });
    const r = await capturerReference(racine);
    const sortie = join(import.meta.dirname, 'fixtures', 'reference-94.json');
    writeFileSync(sortie, JSON.stringify(r, null, 2) + '\n');
    process.stdout.write(`écrit ${sortie}\n`);
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
  process.exit(0);
}
