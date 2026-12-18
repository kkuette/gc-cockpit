// Référence d'avant #93 (AC-003, recette 11, EX-009) : ce que le module maire fait, avec une config à section `maire` seule,
// sur un scénario fixe : noms de sujets et de commandes, ancre de l'indicateur, arborescence et contenu du dossier d'état,
// trames publiées (dernière valeur de chaque sujet d'état, tous les tours du fil, journal du module), requêtes faites à Gas City.
// `capturerReference` rend un objet JSON ; `fixtures/reference-93.json` est celui du code de `9d4f632`, capturé AVANT toute
// modification du module, et `plusieurs.test.ts` exige que le code d'aujourd'hui rende le même, octet pour octet.
// Pour régénérer (jamais pour « faire passer » un test : un écart est un défaut du module) :
//   git switch --detach 9d4f632 && node modules/maire/test/regenerer-reference-93.ts
// Le faux tmux et le faux Gas City sont ceux de fixtures-plusieurs.ts ; tout est factice (session `s1`, city `essai`).
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Contexte } from '../../../serveur/src/contrat.ts';
import module from '../serveur.ts';
import * as E from './fixtures-ecrans.ts';
import { creerFauxGasCity, creerFauxTmux } from './fixtures-plusieurs.ts';

type Json = Record<string, unknown>;

const attendre = async (ok: () => boolean, quoi: string, ms = 10_000): Promise<void> => {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`référence : attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

// Valeurs qui dépendent de l'horloge ou du hasard : remplacées par une valeur fixe (les clés), ou par la forme (les textes).
const CLES_HORLOGE = new Set(['now', 'ts', 'a', 'depuis', 'outil_ts', 'epoch', 'mtime']);
function normaliser(v: unknown, cle = ''): unknown {
  if (Array.isArray(v)) return v.map((x) => normaliser(x));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normaliser(x, k)]));
  if (typeof v === 'number' && CLES_HORLOGE.has(cle)) return 0;
  if (typeof v === 'string') {
    if (cle === 'ts' || cle === 'timestamp') return 'HORODATAGE';
    if (cle === 'id' && /^[0-9a-f]{8}$/.test(v)) return 'ID8';
    if (cle === 'e' || cle === 'epoque') return 'EPOQUE';
    return v.replace(/\d+\.\d+ s/g, 'N s');
  }
  return v;
}

function arborescence(dossier: string): string[] {
  try {
    return readdirSync(dossier, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => relative(dossier, join(e.parentPath, e.name)))
      .sort();
  } catch {
    return [];
  }
}

// `racine` : un dossier vide, créé par l'appelant. Rend la référence (objet JSON stable).
// #109 : `o.envoi` pose la clé `envoi` du maire (absente par défaut : le défaut du module) ; `o.suivi` donne un `suivi` au premier envoi (sans lui,
// le scénario est celui d'avant, et la référence ne bouge pas).
export async function capturerReference(racine: string, o: { envoi?: 'tmux' | 'gascity'; suivi?: string } = {}): Promise<Json> {
  const tmux = creerFauxTmux(racine);
  const etat = join(racine, 'etat');
  const crochets = join(racine, 'crochets');
  const projets = join(racine, 'projets', 'p');
  const home = join(racine, 'home');
  for (const d of [etat, crochets, projets, home]) mkdirSync(d, { recursive: true });
  const transcript = join(projets, 't.jsonl');
  const ligne = (u: string, type: string, content: unknown) => JSON.stringify({ uuid: u, type, timestamp: '2026-11-01T10:00:00Z', message: { role: type, content } }) + '\n';
  writeFileSync(transcript, ligne('t0', 'user', 'avant') + ligne('t1', 'assistant', [{ type: 'text', text: 'bonjour' }]));
  writeFileSync(join(crochets, 'etat-s1.json'), JSON.stringify({ etat: 'travail', transcript }));
  tmux.session('mayor', { id: 's1' });
  tmux.ecran(E.SAISIE);
  const gc = await creerFauxGasCity({ sessions: { mayor: { id: 's1', session_name: 'mayor' } }, racine: join(racine, 'city') });
  const ancien: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries({ ...tmux.env(), HOME: home })) {
    ancien[k] = process.env[k];
    process.env[k] = v;
  }
  const trames: { etat?: unknown; taches?: unknown; ecran?: unknown; indicateur?: unknown } = {};
  const fil: unknown[] = [];
  const journal: string[] = [];
  const publies = new Set<string>();
  const arret = new AbortController();
  const ctx = {
    nom: 'maire',
    config: {
      ...(module.defauts as Json),
      api: gc.api,
      city: 'essai',
      tmux: tmux.socket('ref'),
      ...(o.envoi ? { envoi: o.envoi } : {}),
      crochets,
      transcripts: join(racine, 'projets'),
      historique: join(home, 'history.jsonl'),
      sessions: join(home, 'sessions'),
    },
    projets: [{ id: 'principal', nom: 'cockpit', maires: [{ id: 'maire' }], rigs: [], sources: [], racines: [], implicite: true }],
    instance: { nom: 'essai', port: 0, etat, theme: '' },
    publier: (sujet: string, valeur: unknown) => {
      publies.add(sujet);
      (trames as Record<string, unknown>)[sujet] = JSON.parse(JSON.stringify(valeur));
    },
    ajouter: (sujet: string, ...evs: unknown[]) => {
      if (sujet === 'fil') fil.push(...evs.map((e) => JSON.parse(JSON.stringify(e))));
    },
    vider: () => undefined,
    lire: () => undefined,
    commande: async () => undefined,
    adresse: () => '',
    journal: (s: string) => void journal.push(s),
    signal: arret.signal,
  } as unknown as Contexte;

  const retours: Json = {};
  try {
    module.demarrer?.(ctx);
    await attendre(() => (trames.etat as Json | undefined)?.sid === 's1' && fil.length >= 2, 'session suivie et fil chargé');
    const commandes = module.commandes as Record<string, { traiter(a: never, c: Contexte): Promise<unknown> }>;
    retours.envoyer = await commandes.envoyer!.traiter({ message: 'bonjour maire', ...(o.suivi ? { suivi: o.suivi } : {}) } as never, ctx);
    retours.envoyer_commande = await commandes.envoyer!.traiter({ message: '!pwd' } as never, ctx); // le maire travaille : la commande attend dans la file du panneau
    await attendre(() => ((trames.etat as { file?: { panneau?: unknown[] } } | undefined)?.file?.panneau?.length ?? 0) === 1, 'élément de la file publié');
    await attendre(() => readdirSync(join(etat, 'maire')).includes('envois.jsonl'), 'journal des envois écrit');
    await attendre(() => publies.has('indicateur') && publies.has('taches'), 'première veille des tâches de fond (2 s)', 15_000);
    // R-2 (#118) : la dernière trame `etat` doit être jugée sur un écran vu. `gestes` ne se publie qu'après le premier tour du guet (qui pose
    // la capture visible, `ecranVu`) et la publication régulée qui suit ; la veille des tâches de fond (ci-dessus) ne l'attend pas, donc sous charge
    // la dernière trame d'une capture précédait parfois le guet et la comparaison de deux voies différait par ce seul champ. On attend cet état
    // observé (avec une borne), au lieu de battre un délai : le champ reste comparé tel quel, aucune exception n'est ajoutée.
    await attendre(() => Array.isArray((trames.etat as Json | undefined)?.gestes), 'trame `etat` publiée après le premier tour du guet (gestes)', 15_000);
  } finally {
    arret.abort();
    await new Promise((r) => setTimeout(r, 150));
    await gc.ferme();
    for (const [k, v] of Object.entries(ancien)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  const lire = (f: string) => {
    try {
      return readFileSync(join(etat, 'maire', f), 'utf8');
    } catch {
      return null;
    }
  };
  const json = (t: string | null) => (t === null ? null : normaliser(JSON.parse(t)));
  const nonVides = (t: string | null) => (t === null ? null : t.split('\n').filter(Boolean).map((l) => normaliser(JSON.parse(l))));
  return normaliser({
    manifeste: JSON.parse(readFileSync(new URL('../module.json', import.meta.url), 'utf8')),
    sujets: Object.keys(typeof module.sujets === 'function' ? module.sujets({}, undefined) : (module.sujets as Json)),
    commandes: Object.keys(module.commandes as Json).sort(),
    retours,
    sujets_publies: [...publies].sort(),
    dossier_etat: arborescence(etat),
    file_json: json(lire('file.json')),
    envois_jsonl: nonVides(lire('envois.jsonl')),
    trames: { ...trames, fil },
    journal,
    requetes_gas_city: [...new Set(gc.vus)].sort(),
    soumis: gc.soumis,
  }) as Json;
}

// ── Évolutions voulues de la recette 11 ─────────────────────────────────────────────────────────────
// Une seule définition, partagée par `plusieurs.test.ts` et `serveur/test/securite.test.ts` : les deux comparent la capture
// d'aujourd'hui à `fixtures/reference-93.json` (jamais régénéré) en n'écartant que ce qui suit.
//  - #93 : trois clés du manifeste (version, description, `projets`) ;
//  - #106 (EVOLUTIONS_106) : la ligne de mesure de chaque envoi, que le module écrit au journal pour toute config, celle à
//    `maire` seule comprise (BR-1). Seule une ligne ENTIÈRE de la grammaire de la ligne est écartée (jamais un préfixe) ; tout
//    le reste, `journal` compris, est comparé à l'octet. #113 : le seul mot fermé ajouté est `sans terminal`, à la place de la capture.
export const RE_LIGNE_MESURE_106 =
  /^envoi : (?:envoi|pieces|file)(?: · (?:capture(?: réutilisée \(âge \d+ ms\)| illisible \d+ ms| \d+ ms)|sans terminal))?(?: · attente \d+ ms)?(?: · (?:gc|nudge|tmux) \d+ ms)? · total \d+ ms · (?:livré|refusé : (?:invite|autorisation en attente|annulation en cours|file pleine|session changée|question ouverte|envoi en cours)|échec : (?:\d{3}|injoignable|tmux))$/;

//  - #109 (`RE_LIGNE_MESURE_109`) : la grammaire de #106 ÉTENDUE, jamais remplacée : les mots nouveaux de l'envoi par tmux d'abord et rien d'autre.
//    Voie tmux : `tmux <N> ms · collage <N> ms · <verdict> · total …` ; repli : `repli gc (<raison>) · gc <N> ms · total …` ; issues nouvelles.
//    Les envois qui ne prennent pas la voie nouvelle (sans `suivi`, pièces, commandes, file) gardent leur ligne à l'octet : `RE_LIGNE_MESURE_106`
//    les reconnaît toujours, et les références (`reference-93`, `-94`, `-101`, qui n'envoient aucun message suivi) n'en changent pas.
export const RE_LIGNE_MESURE_109 =
  /^envoi : (?:envoi|pieces|file)(?: · (?:capture(?: réutilisée \(âge \d+ ms\)| illisible \d+ ms| \d+ ms)|sans terminal))?(?: · attente \d+ ms)?(?: · repli gc \((?:forme hors liste|terminal injoignable|écran inconnu|saisie occupée|session autre)\))?(?: · (?:gc|nudge|tmux) \d+ ms)?(?: · collage \d+ ms · (?:vu|non vu|autre|forme inconnue))? · total \d+ ms · (?:livré|issue inconnue|refusé : (?:invite|autorisation en attente|annulation en cours|file pleine|session changée|question ouverte|envoi en cours|dialogue|cible changée|collage non vu|collage autre|forme inconnue)|échec : (?:\d{3}|injoignable|tmux|collage incertain|resté dans la saisie))$/;

//  - #110 (`sansGestes`) : exactement deux choses, ajoutées par la barre de gestes et rien d'autre : le champ additif `gestes` de la dernière trame
//    `etat` (les gestes possibles d'après la capture du guet : liste vide, donc omise, ou non vide selon l'écran et le moment) et le nom de la
//    commande `geste` dans la liste des commandes ; `reference-93.json` n'est pas régénéré.
export const sansChampGestes = (etat: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(etat).filter(([k]) => k !== 'gestes'));
export function sansGestes(r: { trames?: { etat?: Record<string, unknown> }; commandes?: unknown }): void {
  if (r.trames?.etat && typeof r.trames.etat === 'object') r.trames.etat = sansChampGestes(r.trames.etat);
  if (Array.isArray(r.commandes)) r.commandes = r.commandes.filter((n) => n !== 'geste');
}

//  - #109 (`sansEnvoiTmux`) : exception NOMMÉE et ÉTROITE pour comparer deux captures d'un envoi AVEC `suivi`, l'une sous la clé `gascity` (la voie
//    d'avant) et l'autre sous la clé par défaut (tmux d'abord). Elle retire exactement : (1) le champ additif `positions` de la dernière trame `etat`,
//    (2) le champ `livraisons` de cette trame (même issue `livre`, à un instant différent), (3) la ligne de mesure ENTIÈRE du journal
//    (`RE_LIGNE_MESURE_109`), et — conséquences de la voie elle-même, sans lesquelles les deux voies ne se compareraient pas — (4) le `submit`
//    de ce message chez Gas City (`soumis`, `requetes_gas_city` : `POST …/submit`), que la voie tmux d'abord ne lance pas. Rien d'autre :
//    ni un champ voisin de l'état, ni une autre trame, ni une autre ligne du journal, ni un autre `submit` (essai négatif de `plusieurs.test.ts`).
export function sansEnvoiTmux(json: string): string {
  const r = JSON.parse(json) as { manifeste: Record<string, unknown>; journal: string[]; trames?: { etat?: Record<string, unknown> }; commandes?: unknown; soumis?: { corps?: { message?: string } }[]; requetes_gas_city?: string[] };
  if (r.trames?.etat && typeof r.trames.etat === 'object') r.trames.etat = Object.fromEntries(Object.entries(r.trames.etat).filter(([k]) => k !== 'positions' && k !== 'livraisons'));
  r.journal = r.journal.filter((l) => !RE_LIGNE_MESURE_109.test(l));
  if (Array.isArray(r.soumis)) r.soumis = r.soumis.filter((x) => x.corps?.message !== 'bonjour maire');
  if (Array.isArray(r.requetes_gas_city)) r.requetes_gas_city = r.requetes_gas_city.filter((x) => !/^POST \/v0\/city\/[^/]+\/session\/[^/]+\/submit$/.test(x));
  return JSON.stringify(r, null, 2) + '\n';
}

//  - #116 (`sansRelance`) : exactement UNE chose, ajoutée par le bouton « Relancer » : le nom de la commande `relancer` dans la liste des
//    commandes. Le champ `relance` de `maire.etat` n'est PAS retiré : il est omis tant qu'aucune relance n'a eu lieu, donc absent de la
//    trame capturée (un essai négatif de `plusieurs.test.ts` le prouve : un champ `relance` présent fait échouer la comparaison).
//    #119 : clé `relance` éteinte, c'est la SEULE exception de #116 qui subsiste : la commande `relancer` reste enregistrée (table fixe du module,
//    refus 403 fermé observable), donc son nom reste dans la liste. Aucun champ de l'état n'est toléré : `relance_permise` présent fait échouer.
export function sansRelance(r: { commandes?: unknown }): void {
  if (Array.isArray(r.commandes)) r.commandes = r.commandes.filter((n) => n !== 'relancer');
}

export function sansEvolutions(json: string): string {
  const r = JSON.parse(json) as { manifeste: Record<string, unknown>; journal: string[]; trames?: { etat?: Record<string, unknown> }; commandes?: unknown };
  for (const k of ['version', 'description', 'projets']) delete r.manifeste[k];
  sansGestes(r);
  sansRelance(r);
  r.journal = r.journal.filter((l) => !RE_LIGNE_MESURE_106.test(l));
  return JSON.stringify(r, null, 2) + '\n';
}

// Nombre de lignes de mesure d'une capture : le scénario de référence fait un envoi, donc exactement une.
export const lignesMesure106 = (json: string): number => (JSON.parse(json) as { journal: string[] }).journal.filter((l) => RE_LIGNE_MESURE_106.test(l)).length;
