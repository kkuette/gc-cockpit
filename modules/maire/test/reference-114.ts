// Référence d'avant #114 (REQ-013, AC-14, recette « sans clé, à l'octet ») : ce que le module maire fait des pièces jointes, sur une config
// à DEUX maires explicites (`projet-a/maire-1`, `projet-a/maire-2`) sans la clé `pieces`, sur un scénario fixe : réponses des commandes `piece_*`
// et du document, arborescence ET MODES de `<état>/pieces`, texte remis au faux tmux, trames, journal. Deux variantes : `base` (aucun `acces`)
// et `acces` (un `acces` factice pour `maire-1`, sans clé `pieces`).
// `capturerReference114` rend un objet JSON ; `fixtures/reference-114.json` est celui du code de `002718c`, capturé AVANT toute modification,
// et `reference-114.test.ts` exige que le code d'aujourd'hui rende le même, octet pour octet, sauf l'exception nommée de la variante `acces`
// (`sansExceptionAcces`) : la réponse de `piece_debut` pour `maire-1`, que le code de #114 refuse par un texte fermé.
// Pour régénérer (jamais pour « faire passer » un essai : un écart est un défaut du module) :
//   git worktree add --detach <dossier> 002718c && cp regenerer-reference-114.ts reference-114.ts <dossier>/modules/maire/test/ \
//     && ln -s <node_modules> <dossier>/node_modules && node modules/maire/test/regenerer-reference-114.ts
// R-6 : seules les API présentes à `002718c` sont employées. Le champ `maire` des commandes `piece_*` n'existe pas encore dans leurs schémas ;
// `traiter` est appelé directement, sans schéma : le champ est ignoré par l'ancien code et lu par le nouveau.
// Tout est factice (sessions `s-maire-1`, `s-maire-2`, city `essai`, noms `projet-a`, `maire-1`, `maire-2`).
import { createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Contexte } from '../../../serveur/src/contrat.ts';
import module from '../serveur.ts';
import { Pieces } from '../pieces.ts';
import * as E from './fixtures-ecrans.ts';
import { creerFauxGasCity, creerFauxTmux } from './fixtures-plusieurs.ts';

type Json = Record<string, unknown>;
export type Variante = 'base' | 'acces';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const SESSION = (m: string) => `s-${m}`;

const attendre = async (ok: () => boolean, quoi: string, ms = 15_000): Promise<void> => {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`référence 114 : attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

// Le résultat d'une commande, ou son refus (texte seul) : le scénario ne s'arrête jamais sur un refus, il le consigne.
async function essai(f: () => unknown): Promise<Json> {
  try {
    return { ok: await f() };
  } catch (e) {
    return { refus: (e as Error).message };
  }
}

// Valeurs qui dépendent de l'horloge ou du hasard : remplacées par une valeur fixe. Les ids de pièce (16 hexadécimaux) sont renommés
// `ID16-<n>` dans l'ordre de leur première apparition, les jours `AAAA-MM-JJ`, les durées `N ms`.
function normaliser(brut: unknown, racine: string, connus: string[] = []): unknown {
  const ids = new Map<string, string>();
  for (const id of connus) if (!ids.has(id)) ids.set(id, `ID16-${ids.size + 1}`); // l'ordre des ids tirés au hasard est celui du scénario, pas celui d'un tri
  const texte = JSON.stringify(brut)
    .replaceAll(JSON.stringify(racine).slice(1, -1), 'RACINE')
    .replace(/\b[0-9a-f]{16}\b/g, (id) => {
      if (!ids.has(id)) ids.set(id, `ID16-${ids.size + 1}`);
      return ids.get(id) as string;
    })
    .replace(/\b\d{4}-\d\d-\d\d\b/g, 'AAAA-MM-JJ')
    .replace(/\b\d+ ms\b/g, 'N ms')
    .replace(/\d+\.\d+ s/g, 'N s');
  const horloge = new Set(['now', 'ts', 'a', 'depuis', 'outil_ts', 'epoch', 'mtime', 'e', 'epoque', 'timestamp']);
  const TRIEES = new Set(['pieces_etat', 'avant', 'apres_purger', 'apres_menage']); // arborescences : triées APRÈS le renommage des ids
  const passe = (v: unknown, cle = ''): unknown => {
    if (Array.isArray(v)) return TRIEES.has(cle) ? v.map((x) => passe(x)).sort() : v.map((x) => passe(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, passe(x, k)]));
    if (typeof v === 'number' && horloge.has(cle)) return 0;
    if (typeof v === 'string' && horloge.has(cle)) return 'HORLOGE';
    return v;
  };
  return passe(JSON.parse(texte));
}

// Arborescence d'un dossier : chemin relatif, type, mode effectif (droits seuls) et taille d'un fichier ; triée.
function arbre(dossier: string): string[] {
  try {
    return readdirSync(dossier, { recursive: true, withFileTypes: true })
      .map((e) => {
        const chemin = join(e.parentPath, e.name);
        const st = lstatSync(chemin);
        const genre = st.isSymbolicLink() ? 'l' : st.isDirectory() ? 'd' : 'f';
        return `${relative(dossier, chemin)} ${genre} ${(st.mode & 0o7777).toString(8)}${genre === 'f' ? ` ${st.size}` : ''}`;
      })
      .sort();
  } catch {
    return [];
  }
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('donnees factices de l’image')]);
const NOTE = Buffer.from('contenu de la pièce factice\n');
const empreinte = (o: Buffer) => createHash('sha256').update(o).digest('hex');

// `racine` : un dossier vide, créé par l'appelant. Rend la référence (objet JSON stable).
export async function capturerReference114(racine: string, variante: Variante): Promise<Json> {
  const tmux = creerFauxTmux(racine);
  const etat = join(racine, 'etat');
  const home = join(racine, 'home');
  mkdirSync(etat, { recursive: true });
  mkdirSync(home, { recursive: true });
  tmux.vider();
  const ids = ['maire-1', 'maire-2'] as const;
  const gc = await creerFauxGasCity({ sessions: Object.fromEntries(ids.map((m) => [`mayor-${m}`, { id: SESSION(m) }])), racine: join(racine, 'city') });
  // Un `acces` factice (variante `acces`) : un script qui relaie l'appel, comme celui de `acces.test.ts`.
  const acces = join(racine, 'bin', 'acces-factice');
  mkdirSync(join(racine, 'bin'), { recursive: true });
  writeFileSync(acces, '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done; shift\nexec "$@"\n');
  chmodSync(acces, 0o755);
  const ligne = (u: string, type: string, content: unknown) => JSON.stringify({ uuid: u, type, timestamp: '2026-11-01T10:00:00Z', message: { role: type, content } }) + '\n';
  const cfg = (m: string) => ({
    id: m,
    api: gc.api,
    city: 'essai',
    modele: `mayor-${m}`,
    tmux: tmux.socket(m),
    crochets: join(racine, m, 'crochets'),
    transcripts: join(racine, m, 'projets'),
    historique: join(racine, m, 'historique.jsonl'),
    sessions: join(racine, m, 'sessions'),
    ...(variante === 'acces' && m === 'maire-1' ? { acces: [acces, '--'] } : {}),
  });
  for (const m of ids) {
    mkdirSync(join(racine, m, 'crochets'), { recursive: true });
    mkdirSync(join(racine, m, 'projets'), { recursive: true });
    const transcript = join(racine, m, 'projets', 't.jsonl');
    writeFileSync(transcript, ligne('t0', 'user', 'avant') + ligne('t1', 'assistant', [{ type: 'text', text: 'bonjour' }]));
    writeFileSync(join(racine, m, 'crochets', `etat-${SESSION(m)}.json`), JSON.stringify({ etat: 'repos', transcript }));
    tmux.session(`mayor-${m}`, { gabarit: `mayor-${m}`, id: SESSION(m) });
  }
  tmux.ecran(E.SAISIE);
  // Un `.part` d'un processus précédent : `demarrer` le purge (la référence le consigne dans l'arborescence).
  const dossierPieces = join(etat, 'pieces');
  mkdirSync(join(dossierPieces, '2026-01-01'), { recursive: true, mode: 0o700 });
  writeFileSync(join(dossierPieces, '2026-01-01', '.0123456789abcdef.part'), 'reste');
  writeFileSync(join(dossierPieces, '2026-01-01', 'abcdef0123456789-ancienne.txt'), 'pièce d’une journée passée');

  const ancien: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries({ ...tmux.env(), HOME: home, FAUX_LOAD_BUFFER_S: '0' })) {
    ancien[k] = process.env[k];
    process.env[k] = v;
  }
  tmux.lenteur(0);
  const trames: Record<string, unknown> = {};
  const fil: Record<string, unknown[]> = {};
  const journal: string[] = [];
  const arret = new AbortController();
  const ctx = {
    nom: 'maire',
    config: {},
    projets: [{ id: 'projet-a', nom: 'Projet A', maires: ids.map(cfg), rigs: [], sources: [], racines: [] }],
    instance: { nom: 'essai', port: 0, etat, theme: '' },
    publier: (sujet: string, valeur: unknown) => void (trames[sujet] = JSON.parse(JSON.stringify(valeur))),
    ajouter: (sujet: string, ...evs: unknown[]) => void (fil[sujet] = [...(fil[sujet] ?? []), ...evs.map((e) => JSON.parse(JSON.stringify(e)))]),
    vider: () => undefined,
    lire: () => undefined,
    commande: async () => undefined,
    adresse: (c: string) => `/document/${c}`,
    journal: (s: string) => void journal.push(s),
    signal: arret.signal,
  } as unknown as Contexte;

  const retours: Json = {};
  const exception: Json = {};
  const connus: string[] = []; // ids tirés au hasard, dans l'ordre du scénario (celui de l'exception n'en fait pas partie : le code de #114 n'en tire pas)
  let idAutre: string | undefined;
  const commandes = module.commandes as unknown as Record<string, { traiter(a: unknown, c: Contexte): Promise<unknown> }>;
  const cmd = (nom: string, a: Json) => commandes[nom]!.traiter(a, ctx);
  const piece = async (nom: string, contenu: Buffer, type: string, maire: string) => {
    const d = (await cmd('piece_debut', { nom, type, taille: contenu.length, maire })) as { id: string };
    const m = await cmd('piece_morceau', { id: d.id, rang: 0, donnees: contenu.toString('base64'), maire });
    const f = await cmd('piece_fin', { id: d.id, sha256: empreinte(contenu), maire });
    connus.push(d.id);
    return { debut: d, morceau: m, fin: f as { id: string; jour: string } };
  };
  try {
    module.demarrer?.(ctx);
    const etatDe = (m: string) => trames[`etat.projet-a.${m}`] as Json | undefined;
    await attendre(() => ids.every((m) => etatDe(m)?.sid === SESSION(m)) && (fil['fil.projet-a.maire-2']?.length ?? 0) >= 2, 'sessions suivies et fils chargés');
    await attendre(() => Array.isArray(etatDe('maire-2')?.gestes), 'trame `etat` de maire-2 publiée après le premier tour du guet (gestes)');

    // 1. Une pièce texte et une image, pour maire-2 : début, morceau, fin, adresse, document.
    const note = await essai(() => piece('note.txt', NOTE, 'text/plain', M2));
    retours.note = note;
    const idNote = ((note.ok as { fin: { id: string; jour: string } } | undefined)?.fin) as { id: string; jour: string };
    const image = await essai(() => piece('capture.png', PNG, 'image/png', M2));
    retours.image = image;
    const idImage = ((image.ok as { fin: { id: string; jour: string } } | undefined)?.fin) as { id: string; jour: string };
    retours.adresse_note = await essai(() => cmd('piece_adresse', { id: idNote.id, jour: idNote.jour, maire: M2 }));
    retours.adresse_inconnue = await essai(() => cmd('piece_adresse', { id: '0123456789abcdef', jour: idNote.jour, maire: M2 }));
    const doc = async (chemin: string) => {
      const d = await module.document?.(chemin);
      return d ? { type: d.type, telechargement: (d as { telechargement?: boolean }).telechargement ?? false, octets: d.corps.length, sha256: empreinte(Buffer.from(d.corps)) } : null;
    };
    retours.document_note = await doc(`pieces/${idNote.jour}/${idNote.id}`);
    retours.document_image = await doc(`pieces/${idImage.jour}/${idImage.id}`);
    retours.document_inconnu = await doc(`pieces/${idNote.jour}/0123456789abcdef`);

    // 2. Une pièce annulée (début, morceau, annuler) et une pièce refusée (empreinte fausse).
    const annulee = await essai(() => piece('brouillon.txt', NOTE, 'text/plain', M2));
    retours.annulee = annulee;
    retours.annuler = await essai(() => cmd('piece_annuler', { id: ((annulee.ok as { fin: { id: string } }).fin).id, maire: M2 }));
    const faux = (await cmd('piece_debut', { nom: 'faux.txt', type: 'text/plain', taille: NOTE.length, maire: M2 })) as { id: string };
    connus.push(faux.id);
    await cmd('piece_morceau', { id: faux.id, rang: 0, donnees: NOTE.toString('base64'), maire: M2 });
    retours.fin_fausse = await essai(() => cmd('piece_fin', { id: faux.id, sha256: '0'.repeat(64), maire: M2 }));

    // 3. Variante `acces` : la seule différence attendue de la branche de #114 (le refus fermé de `piece_debut` pour maire-1).
    // L'exception est consignée à part, sous `exception_maire_1`, pour que `sansExceptionAcces` ne retire que cette réponse.
    exception.maire_1_debut = await essai(() => cmd('piece_debut', { nom: 'chez-un-autre.txt', type: 'text/plain', taille: NOTE.length, maire: M1 }));
    idAutre = ((exception.maire_1_debut as { ok?: { id: string } }).ok)?.id;
    if (idAutre) exception.maire_1_annuler = await essai(() => cmd('piece_annuler', { id: idAutre, maire: M1 }));

    // 4. L'envoi avec pièce vers maire-2 (faux superviseur et faux tmux) ; la pièce envoyée reste sur le disque.
    retours.envoyer = await essai(() => cmd('envoyer', { message: 'voici la note et la capture', pieces: [idNote.id, idImage.id], maire: M2 }));
    retours.envoyer_encore = await essai(() => cmd('envoyer', { message: 'encore', pieces: [idNote.id], maire: M2 }));
    retours.adresse_envoyee = await essai(() => cmd('piece_adresse', { id: idNote.id, jour: idNote.jour, maire: M2 }));
    retours.document_envoyee = await doc(`pieces/${idNote.jour}/${idNote.id}`);
    await attendre(() => gc.soumis.length >= 1, 'message remis au faux Gas City');
    await attendre(() => Array.isArray(etatDe('maire-2')?.gestes), 'trame `etat` de maire-2 après l’envoi');
  } finally {
    arret.abort();
    await new Promise((r) => setTimeout(r, 200));
    await gc.ferme();
    for (const [k, v] of Object.entries(ancien)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  // 5. `purger` et `menage` sur un dossier à part, à horloge figée : le magasin de l'instance, hors du cycle de vie du module.
  const isole = join(racine, 'pieces-isole');
  let t = Date.parse('2026-11-01T10:00:00');
  const magasin = new Pieces(isole, () => t);
  const isolees: Json = {};
  const d1 = magasin.debut({ nom: 'une.txt', type: 'text/plain', taille: NOTE.length });
  magasin.morceau({ id: d1.id, rang: 0, donnees: NOTE.toString('base64') });
  magasin.fin({ id: d1.id, sha256: empreinte(NOTE) });
  const d2 = magasin.debut({ nom: 'deux.txt', type: 'text/plain', taille: NOTE.length });
  magasin.morceau({ id: d2.id, rang: 0, donnees: NOTE.toString('base64') }); // reste un `.part`
  isolees.avant = arbre(isole);
  isolees.purger = new Pieces(isole, () => t).purger();
  isolees.apres_purger = arbre(isole);
  t += 2 * 60 * 60_000;
  isolees.menage = magasin.menage(t);
  isolees.apres_menage = arbre(isole);

  const lire = (f: string) => {
    try {
      return readFileSync(f, 'utf8');
    } catch {
      return null;
    }
  };
  const reference: Json = {
    variante,
    manifeste_version_ignoree: true,
    commandes: Object.keys(module.commandes as Json).sort(),
    retours,
    pieces_etat: arbre(dossierPieces),
    pieces_isole: isolees,
    remis_maire_1: tmux.recu('mayor-maire-1'),
    remis_maire_2: tmux.recu('mayor-maire-2'),
    requetes_gas_city: [...new Set(gc.vus)].sort(),
    soumis: gc.soumis,
    trame_etat_maire_2: etatDe2(trames),
    fil_maire_2: fil['fil.projet-a.maire-2'] ?? [],
    journal,
    fichier_envois_maire_2: lire(join(etat, 'projet-a.maire-2', 'envois.jsonl')) !== null,
  };
  connus.push(d1.id, d2.id);
  return { ...(normaliser(reference, racine, connus) as Json), exception_maire_1: normaliser(exception, racine, idAutre ? [idAutre] : []) } as Json;
}

const etatDe2 = (trames: Record<string, unknown>) => trames['etat.projet-a.maire-2'] ?? null;

// ── L'exception nommée et étroite de la variante `acces` ─────────────────────────────────────────────
// La seule réponse que le code de #114 change quand un maire a `acces` sans clé `pieces` : `piece_debut` pour ce maire (et l'annulation qui
// ne lui répond plus de pièce). Elle est consignée à part (`exception_maire_1`) ; rien d'autre n'est écarté, et le reste de la capture est
// comparé à l'octet. Une réponse de `piece_debut` pour maire-1 qui n'est ni l'ancienne ni le refus fermé fait échouer `reference-114.test.ts`.
export function sansExceptionAcces(json: string): string {
  const r = JSON.parse(json) as Json;
  delete r.exception_maire_1;
  return JSON.stringify(r, null, 2) + '\n';
}
