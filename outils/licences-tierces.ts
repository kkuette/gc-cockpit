// Licences tierces de ce que la page construite et l'image embarquent (#136). Sans réseau ni horloge, la sortie est identique sur toute
// machine : trois ensembles lus dans le dépôt (fermeture d'exécution des `dependencies` racine, imports nus des sources web, dépendances
// des modules à `package.json`), les textes lus dans le `node_modules` installé. Ne remplace pas les licences des composants système de
// l'image, récupérés à sa construction (section dédiée du document).
//   node outils/licences-tierces.ts ecrire [dépôt]   écrit <dépôt>/LICENCES-TIERCES.md (refuse une sortie >= 40 000 octets, jamais de troncature)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as ts from 'typescript';

export const CHEMIN_DOCUMENT = 'LICENCES-TIERCES.md';
export const COMMANDE = 'node outils/licences-tierces.ts ecrire';
export const BORNE_OCTETS = 40_000;

interface EntreeVerrou { version?: string; license?: string; optional?: boolean; dev?: boolean; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; }
interface Verrou { packages: Record<string, EntreeVerrou>; }
interface Manifeste { version?: string; dependencies?: Record<string, string>; author?: unknown; }
interface Collecte { verrouRacine: Verrou; clesRacine: string[]; clesPage: string[]; modules: { nom: string; verrou: Verrou; cles: string[] }[]; }
interface Entree { cle: string; nom: string; version: string; declaree: string | undefined; donnees: EntreeVerrou; }
interface GroupeTexte { corps: string; etiquette: string; premierNom: string; premierVersion: string; }
type Groupes = Map<string, GroupeTexte>;
interface PaquetAnalyse { entree: Entree; libelle: string; mentions: string[]; textes: string[]; precision?: string; }

const EXPRESSIONS_SIMPLES = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'BlueOak-1.0.0', 'Apache-2.0', 'Zlib']);
const NOMS_FERMES = new Set(['jszip', 'pako', 'duck', 'abstract-logging', 'isarray', 'glob', 'marked', '@napi-rs/canvas']);
const CAS_FERMES: Record<string, { licence: string; declaree: string }> = {
  'jszip@3.10.2': { licence: '(MIT OR GPL-3.0-or-later) — utilisé sous MIT', declaree: '(MIT OR GPL-3.0-or-later)' },
  'pako@1.0.11': { licence: '(MIT AND Zlib)', declaree: '(MIT AND Zlib)' },
  'duck@0.1.12': { licence: 'BSD', declaree: 'BSD' },
  'abstract-logging@2.0.1': { licence: 'MIT', declaree: 'MIT' },
  'isarray@1.0.0': { licence: 'MIT', declaree: 'MIT' },
  'glob@13.0.6': { licence: 'BlueOak-1.0.0', declaree: 'BlueOak-1.0.0' },
  'marked@18.1.1': { licence: 'MIT', declaree: 'MIT' },
  '@napi-rs/canvas@1.1.0': { licence: 'MIT', declaree: 'MIT' },
};
const DEBUTS_CORPS = ['Permission is hereby granted', 'Permission to use, copy', 'Permission is granted', 'Redistribution and use', 'This software is provided', '# Blue Oak Model License', 'Blue Oak Model License', 'Apache License'];
const REGLE_FICHIER = /^(licen[cs]e|copying|notice)(\..*)?$/i;

function cmp(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function erreur(message: string): Error { return new Error(`${message} (rejouer ${COMMANDE})`); }
function lireJson<T>(chemin: string): T { return JSON.parse(readFileSync(chemin, 'utf8')) as T; }
function lireTexte(chemin: string): string { return readFileSync(chemin, 'utf8').replace(/^\uFEFF/, ''); }

function resoudre(verrou: Verrou, depuis: string, nom: string): string | undefined {
  let base = depuis;
  for (;;) {
    const candidat = (base === '' ? '' : `${base}/`) + `node_modules/${nom}`;
    if (Object.hasOwn(verrou.packages, candidat)) return candidat;
    if (base === '') return undefined;
    const i = base.lastIndexOf('/node_modules/');
    base = i >= 0 ? base.slice(0, i) : '';
  }
}
function ajouteDependances(verrou: Verrou, cle: string, e: EntreeVerrou, vus: Set<string>, pile: string[], contexte: string, sauterDev: boolean): void {
  const noms = [...Object.keys(e.dependencies ?? {}), ...Object.keys(e.optionalDependencies ?? {})];
  for (const dep of noms) {
    const cible = resoudre(verrou, cle, dep);
    if (cible === undefined) throw erreur(`${contexte} : ${cle} → ${dep} absent du verrou`);
    if (sauterDev && verrou.packages[cible]?.dev === true) continue;
    if (!vus.has(cible)) pile.push(cible);
  }
}
function fermer(verrou: Verrou, racines: string[], contexte: string, sauterDev: boolean): string[] {
  const vus = new Set<string>();
  const pile: string[] = [];
  for (const nom of racines) {
    const cle = resoudre(verrou, '', nom);
    if (cle === undefined) throw erreur(`${contexte} : ${nom} absent du verrou`);
    pile.push(cle);
  }
  while (pile.length > 0) {
    const cle = pile.pop() as string;
    if (vus.has(cle)) continue;
    const e = verrou.packages[cle];
    if (e === undefined) throw erreur(`${contexte} : entrée ${cle} absente du verrou`);
    vus.add(cle);
    ajouteDependances(verrou, cle, e, vus, pile, contexte, sauterDev);
  }
  return [...vus].sort(cmp);
}
function verifierDeclarees(deps: Record<string, string>, verrou: Verrou, contexte: string): void {
  const racine = verrou.packages['']?.dependencies ?? {};
  for (const [nom, version] of Object.entries(deps)) {
    if (racine[nom] !== version) throw erreur(`${contexte} : ${nom} ${version} dans package.json, ${racine[nom] ?? 'absent'} dans le verrou`);
  }
}

function estSourceWeb(nom: string): boolean {
  return !nom.endsWith('.d.ts') && (nom.endsWith('.ts') || nom.endsWith('.tsx'));
}
function parcourirWeb(abs: string, rel: string, sortie: string[]): void {
  const entrees = readdirSync(abs, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name));
  for (const e of entrees) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) parcourirWeb(join(abs, e.name), r, sortie);
    else if (e.isFile() && estSourceWeb(e.name)) sortie.push(r);
  }
}
function sourcesWeb(depot: string): { fichier: string; chemin: string }[] {
  const rels: string[] = [];
  const ajoute = (rel: string): void => {
    const abs = join(depot, rel);
    if (existsSync(abs)) parcourirWeb(abs, rel, rels);
  };
  ajoute('web/src');
  const modules = join(depot, 'modules');
  if (existsSync(modules)) for (const m of readdirSync(modules, { withFileTypes: true })) if (m.isDirectory()) ajoute(`modules/${m.name}/web`);
  return rels.sort(cmp).map((fichier) => ({ fichier, chemin: join(depot, fichier) }));
}
function specDuNoeud(n: ts.Node): string | undefined {
  if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return n.moduleSpecifier !== undefined && ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : undefined;
  if (ts.isImportEqualsDeclaration(n)) {
    const r = n.moduleReference;
    return ts.isExternalModuleReference(r) && ts.isStringLiteral(r.expression) ? r.expression.text : undefined;
  }
  if (!ts.isCallExpression(n) || n.arguments.length === 0) return undefined;
  const a = n.arguments[0];
  if (!ts.isStringLiteral(a)) return undefined;
  const estImport = n.expression.kind === ts.SyntaxKind.ImportKeyword;
  const estRequire = ts.isIdentifier(n.expression) && n.expression.text === 'require';
  return estImport || estRequire ? a.text : undefined;
}
function specificateurs(fichier: string, texte: string): string[] {
  const kind = fichier.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fichier, texte, ts.ScriptTarget.Latest, true, kind);
  const sortie: string[] = [];
  const voir = (n: ts.Node): void => {
    const spec = specDuNoeud(n);
    if (spec !== undefined) sortie.push(spec);
    ts.forEachChild(n, voir);
  };
  ts.forEachChild(source, voir);
  return sortie;
}
function ignorerSpec(spec: string): boolean {
  return spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/') || spec.startsWith('node:') || spec === '@gc-cockpit/coeur' || spec.startsWith('@gc-cockpit/coeur/');
}
function nomPaquet(spec: string): string { const parts = spec.split('/'); return spec.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] as string); }
function ensemblePage(depot: string, verrou: Verrou): string[] {
  const imports = new Map<string, { spec: string; fichier: string }>();
  for (const { fichier, chemin } of sourcesWeb(depot)) {
    for (const spec of specificateurs(fichier, lireTexte(chemin))) {
      if (ignorerSpec(spec)) continue;
      const paquet = nomPaquet(spec);
      if (!imports.has(paquet)) imports.set(paquet, { spec, fichier });
    }
  }
  if (imports.size === 0) throw erreur('ensemble page vide : aucune source web lue');
  for (const [paquet, info] of imports) {
    if (resoudre(verrou, '', paquet) === undefined) throw erreur(`import « ${info.spec} » (${info.fichier}) absent du verrou racine`);
  }
  return fermer(verrou, [...imports.keys()], 'page', false);
}
function collecterModules(depot: string): Collecte['modules'] {
  const dossier = join(depot, 'modules');
  if (!existsSync(dossier)) return [];
  const noms = readdirSync(dossier, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(cmp);
  const sortie: Collecte['modules'] = [];
  for (const nomModule of noms) {
    const dossierModule = join(dossier, nomModule);
    if (!existsSync(join(dossierModule, 'package.json'))) continue;
    const manifeste = lireJson<Manifeste>(join(dossierModule, 'package.json'));
    const cheminVerrou = join(dossierModule, 'package-lock.json');
    if (!existsSync(cheminVerrou)) throw erreur(`module ${nomModule} : package-lock.json absent`);
    const verrou = lireJson<Verrou>(cheminVerrou);
    const deps = manifeste.dependencies ?? {};
    verifierDeclarees(deps, verrou, `module ${nomModule}`);
    sortie.push({ nom: nomModule, verrou, cles: fermer(verrou, Object.keys(deps), `module ${nomModule}`, false) });
  }
  return sortie;
}
function collecter(depot: string): Collecte {
  const manifeste = lireJson<Manifeste>(join(depot, 'package.json'));
  const verrouRacine = lireJson<Verrou>(join(depot, 'package-lock.json'));
  const depsRacine = manifeste.dependencies ?? {};
  verifierDeclarees(depsRacine, verrouRacine, 'racine');
  return {
    verrouRacine,
    clesRacine: fermer(verrouRacine, Object.keys(depsRacine), 'racine', true),
    clesPage: ensemblePage(depot, verrouRacine),
    modules: collecterModules(depot),
  };
}
export function ensembles(depot: string): { racine: string[]; page: string[]; modules: string[] } {
  const c = collecter(depot);
  return {
    racine: c.clesRacine,
    page: c.clesPage,
    modules: [...new Set(c.modules.flatMap((m) => m.cles))].sort(cmp),
  };
}
function nomDuPaquet(cle: string): string {
  return cle.slice(cle.lastIndexOf('node_modules/') + 'node_modules/'.length);
}
function rassemblerEntrees(collecte: Collecte): Entree[] {
  const candidats: { cle: string; verrou: Verrou }[] = [];
  for (const cle of [...collecte.clesRacine, ...collecte.clesPage]) candidats.push({ cle, verrou: collecte.verrouRacine });
  for (const m of collecte.modules) for (const cle of m.cles) candidats.push({ cle, verrou: m.verrou });
  candidats.sort((a, b) => cmp(a.cle, b.cle));
  const parPaquet = new Map<string, Entree>();
  for (const c of candidats) {
    const e = c.verrou.packages[c.cle];
    if (e === undefined || typeof e.version !== 'string') throw erreur(`verrou : entrée ${c.cle} sans version`);
    const nom = nomDuPaquet(c.cle);
    const id = `${nom}\0${e.version}`;
    if (parPaquet.has(id)) continue;
    parPaquet.set(id, { cle: c.cle, nom, version: e.version, declaree: e.license, donnees: e });
  }
  return [...parPaquet.values()].sort((a, b) => cmp(a.nom, b.nom) || cmp(a.version, b.version));
}

function fichiersLicence(dir: string): string[] {
  const rang = (f: string): number => {
    const bas = f.toLowerCase();
    const exacts = ['license', 'license.md', 'license.txt', 'license.markdown'];
    const i = exacts.indexOf(bas);
    if (i >= 0) return i;
    if (bas.startsWith('license') || bas.startsWith('licence')) return 4;
    return bas.startsWith('copying') ? 5 : 6;
  };
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && REGLE_FICHIER.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => rang(a) - rang(b) || cmp(a, b));
}
function lirePaquetInstalle(depot: string, entree: Entree): { dir: string; manifeste: Manifeste } {
  const dir = join(depot, 'node_modules', entree.cle.slice('node_modules/'.length));
  if (!existsSync(join(dir, 'package.json'))) throw erreur(`paquet ${entree.nom}@${entree.version} : absent de node_modules`);
  const manifeste = lireJson<Manifeste>(join(dir, 'package.json'));
  if (manifeste.version !== entree.version) throw erreur(`paquet ${entree.nom} : verrou ${entree.version}, installé ${manifeste.version ?? 'sans version'}`);
  return { dir, manifeste };
}
function lireLicence(depot: string, entree: Entree): { dir: string; manifeste: Manifeste; raw: string } {
  const { dir, manifeste } = lirePaquetInstalle(depot, entree);
  const fichiers = fichiersLicence(dir);
  if (fichiers.length === 0) throw erreur(`paquet ${entree.nom}@${entree.version} : aucun fichier de licence`);
  return { dir, manifeste, raw: lireTexte(join(dir, fichiers[0] as string)) };
}
function decouperLicence(raw: string): { mentions: string[]; corps: string } | undefined {
  const lignes = raw.replace(/\r\n?/g, '\n').split('\n');
  const debut = lignes.findIndex((l) => DEBUTS_CORPS.some((d) => l.trim().startsWith(d)));
  if (debut < 0) return undefined;
  const mentions: string[] = [];
  for (const ligne of lignes.slice(0, debut)) {
    const propre = ligne.trim().replace(/^[#*]+/, '').replace(/[#*]+$/, '').trim();
    if (propre !== '' && /copyright|\(c\)|©/i.test(propre)) mentions.push(propre);
  }
  return { mentions, corps: lignes.slice(debut).join('\n').replace(/^\n+|\n+$/g, '') };
}
function paragraphes(raw: string): string {
  const blocs: string[] = [];
  for (const bloc of raw.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lignes = bloc.split('\n').map((l) => l.trim()).filter((l) => l !== '');
    if (lignes.length > 0) blocs.push(lignes.join(' '));
  }
  return blocs.join('\n\n');
}
function normaliser(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').replace(/[‘’‚‛′“”„‟«»'`]/g, '"').replace(/[*_#]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
function texteAuteur(auteur: unknown): string | undefined {
  if (typeof auteur === 'string' && auteur.trim() !== '') return auteur.trim();
  if (auteur !== null && typeof auteur === 'object' && 'name' in auteur) {
    const nom = (auteur as { name?: unknown }).name;
    if (typeof nom === 'string' && nom.trim() !== '') return nom.trim();
  }
  return undefined;
}
function completerMentions(entree: Entree, brutes: string[], auteur: unknown): string[] {
  if (brutes.length > 0) return brutes;
  const declare = texteAuteur(auteur);
  if (declare !== undefined) return [`auteur déclaré : ${declare}`];
  if (entree.declaree === 'Apache-2.0') return ["aucune mention de droit d'auteur dans le fichier de licence"];
  throw erreur(`paquet ${entree.nom}@${entree.version} : aucune mention de droit d'auteur`);
}
function ajouterTexte(groupes: Groupes, cle: string, corps: string, etiquette: string, entree: Entree): string {
  if (!groupes.has(cle)) {
    groupes.set(cle, { corps, etiquette, premierNom: entree.nom, premierVersion: entree.version });
  }
  return cle;
}
function analyserGenerique(depot: string, entree: Entree, groupes: Groupes): PaquetAnalyse {
  const { dir, manifeste } = lirePaquetInstalle(depot, entree);
  const expr = entree.declaree;
  if (expr === undefined || !EXPRESSIONS_SIMPLES.has(expr)) throw erreur(`paquet ${entree.nom}@${entree.version} : licence ${expr ?? 'absente'} non reconnue`);
  const fichiers = fichiersLicence(dir);
  if (fichiers.length === 0) throw erreur(`paquet ${entree.nom}@${entree.version} : aucun fichier de licence`);
  const principal = fichiers[0] as string;
  const decoupe = decouperLicence(lireTexte(join(dir, principal)));
  if (decoupe === undefined) throw erreur(`paquet ${entree.nom}@${entree.version} : fichier de licence illisible (${principal})`);
  const mentions = completerMentions(entree, decoupe.mentions, manifeste.author);
  const textes = [ajouterTexte(groupes, normaliser(decoupe.corps), decoupe.corps, expr, entree)];
  for (const f of fichiers.slice(1).filter((x) => /^notice/i.test(x))) {
    const brut = lireTexte(join(dir, f));
    const d = decouperLicence(brut);
    if (d !== undefined) mentions.push(...d.mentions);
    textes.push(ajouterTexte(groupes, normaliser(d?.corps ?? brut), d?.corps ?? brut, expr, entree));
  }
  return { entree, libelle: expr, mentions, textes };
}
function analyserGlob(depot: string, entree: Entree, groupes: Groupes): PaquetAnalyse {
  const { manifeste, raw } = lireLicence(depot, entree);
  const auteur = texteAuteur(manifeste.author);
  if (auteur === undefined) throw erreur(`paquet ${entree.nom}@${entree.version} : auteur déclaré absent`);
  const corps = raw;
  const cle = `propre:${entree.nom}@${entree.version}`;
  ajouterTexte(groupes, cle, corps, 'BlueOak-1.0.0', entree);
  return { entree, libelle: 'BlueOak-1.0.0', mentions: [`auteur déclaré : ${auteur}`], textes: [cle] };
}
function analyserJszip(depot: string, entree: Entree, groupes: Groupes): PaquetAnalyse {
  const { manifeste, raw } = lireLicence(depot, entree);
  const fin = raw.indexOf('GPL version 3');
  if (fin < 0) throw erreur(`paquet ${entree.nom}@${entree.version} : section MIT introuvable`);
  const decoupe = decouperLicence(raw.slice(0, fin));
  if (decoupe === undefined) throw erreur(`paquet ${entree.nom}@${entree.version} : fichier de licence illisible`);
  const mentions = completerMentions(entree, decoupe.mentions, manifeste.author);
  const textes = [ajouterTexte(groupes, normaliser(decoupe.corps), decoupe.corps, 'MIT', entree)];
  return { entree, libelle: (CAS_FERMES['jszip@3.10.2'] as { licence: string }).licence, mentions, textes };
}
function analyserPako(depot: string, entree: Entree, groupes: Groupes): PaquetAnalyse {
  const { dir, manifeste, raw } = lireLicence(depot, entree);
  const decoupe = decouperLicence(raw);
  if (decoupe === undefined) throw erreur(`paquet ${entree.nom}@${entree.version} : fichier de licence illisible`);
  const mentions = completerMentions(entree, decoupe.mentions, manifeste.author);
  const textes = [ajouterTexte(groupes, normaliser(decoupe.corps), decoupe.corps, 'MIT', entree)];
  const cheminZlib = join(dir, 'lib', 'zlib', 'README');
  if (!existsSync(cheminZlib)) throw erreur(`paquet ${entree.nom}@${entree.version} : texte Zlib (lib/zlib/README) absent`);
  const lignes = lireTexte(cheminZlib).replace(/\r\n?/g, '\n').split('\n');
  const debut = lignes.findIndex((l) => l.trim().startsWith('This software is provided'));
  const fin3 = lignes.findIndex((l, i) => i >= debut && debut >= 0 && l.startsWith('3. '));
  if (debut < 0 || fin3 < 0) throw erreur(`paquet ${entree.nom}@${entree.version} : texte Zlib illisible`);
  const zMentions = [...new Set(lignes.slice(0, debut).map((l) => l.trim()).filter((l) => /\(c\)|©/i.test(l) && /\d{4}/.test(l)))];
  let fin = fin3 + 1;
  while (fin < lignes.length && (lignes[fin] as string).trim() !== '') fin++;
  const zCorps = lignes.slice(debut, fin).join('\n');
  textes.push(ajouterTexte(groupes, normaliser(zCorps), zCorps, 'Zlib', entree));
  return { entree, libelle: '(MIT AND Zlib)', mentions: [...mentions, ...zMentions], textes };
}
function analyserDeuxTextes(depot: string, entree: Entree, groupes: Groupes, etiquette2: string): PaquetAnalyse {
  const { raw } = lireLicence(depot, entree);
  const separateur = entree.nom === '@napi-rs/canvas' ? '\n---\n' : '## Markdown';
  const i = raw.indexOf(separateur);
  if (i < 0) throw erreur(`paquet ${entree.nom}@${entree.version} : séparateur de licences introuvable`);
  const debut2 = entree.nom === '@napi-rs/canvas' ? i + 1 : i;
  const d1 = decouperLicence(raw.slice(0, i));
  const d2 = decouperLicence(raw.slice(debut2));
  if (d1 === undefined || d2 === undefined) throw erreur(`paquet ${entree.nom}@${entree.version} : fichier de licence illisible`);
  const textes = [
    ajouterTexte(groupes, normaliser(d1.corps), d1.corps, 'MIT', entree),
    ajouterTexte(groupes, normaliser(d2.corps), d2.corps, etiquette2, entree),
  ];
  return { entree, libelle: 'MIT', mentions: [...d1.mentions, ...d2.mentions], textes };
}
function analyserSansFichier(depot: string, entree: Entree, groupes: Groupes, cleMit: string): PaquetAnalyse {
  const { dir, manifeste } = lirePaquetInstalle(depot, entree);
  let mention: string;
  if (entree.nom === 'abstract-logging') {
    const auteur = texteAuteur(manifeste.author);
    if (auteur === undefined) throw erreur(`paquet ${entree.nom}@${entree.version} : auteur déclaré absent`);
    mention = `auteur déclaré : ${auteur}`;
  } else {
    const chemin = join(dir, 'README.md');
    if (!existsSync(chemin)) throw erreur(`paquet ${entree.nom}@${entree.version} : README.md absent`);
    const lignes = lireTexte(chemin).split('\n');
    const section = lignes.findIndex((l) => l.trim() === '## License');
    const ligne = section < 0 ? undefined : lignes.slice(section).find((l) => /^\s*copyright/i.test(l));
    if (ligne === undefined) throw erreur(`paquet ${entree.nom}@${entree.version} : ligne de droit d'auteur absente du README`);
    mention = ligne.trim();
  }
  if (!groupes.has(cleMit)) throw erreur(`paquet ${entree.nom}@${entree.version} : texte MIT standard introuvable`);
  return { entree, libelle: 'MIT', mentions: [mention], textes: [cleMit] };
}
function analyserDuck(depot: string, entree: Entree, groupes: Groupes): PaquetAnalyse {
  const { manifeste, raw } = lireLicence(depot, entree);
  const decoupe = decouperLicence(raw);
  if (decoupe === undefined) throw erreur(`paquet ${entree.nom}@${entree.version} : fichier de licence illisible`);
  const mentions = completerMentions(entree, decoupe.mentions, manifeste.author);
  const cle = normaliser(decoupe.corps);
  const groupe = groupes.get(cle);
  if (groupe === undefined || (groupe.etiquette !== 'BSD-2-Clause' && groupe.etiquette !== 'BSD-3-Clause')) {
    throw erreur(`paquet ${entree.nom}@${entree.version} : variante BSD non reconnue dans son fichier de licence`);
  }
  const libelle = `BSD (variante ${groupe.etiquette} lue dans son fichier de licence)`;
  return { entree, libelle, mentions, textes: [cle] };
}
function verifierCasFerme(entree: Entree): void {
  if (!NOMS_FERMES.has(entree.nom)) return;
  const cas = CAS_FERMES[`${entree.nom}@${entree.version}`];
  if (cas === undefined) throw erreur(`paquet ${entree.nom}@${entree.version} : cas fermé non reconnu pour cette version`);
  if (entree.declaree !== cas.declaree) throw erreur(`paquet ${entree.nom}@${entree.version} : licence déclarée ${entree.declaree ?? 'absente'}, cas fermé attendu ${cas.declaree}`);
}
function verifierBinairesCanvas(entrees: Entree[]): number {
  const canvas = entrees.find((e) => e.nom === '@napi-rs/canvas');
  const binaires = entrees.filter((e) => e.nom.startsWith('@napi-rs/canvas-'));
  if (binaires.length > 0 && canvas === undefined) throw erreur(`paquet ${(binaires[0] as Entree).nom} : sans paquet principal @napi-rs/canvas`);
  for (const b of binaires) {
    if (b.donnees.optional !== true) throw erreur(`paquet ${b.nom}@${b.version} : binaire de plateforme non optionnel`);
    if (b.version !== canvas?.version) throw erreur(`paquet ${b.nom}@${b.version} : version différente de @napi-rs/canvas`);
  }
  return binaires.length;
}
function analyserPaquets(depot: string, entrees: Entree[]): { paquets: PaquetAnalyse[]; groupes: Groupes } {
  const groupes: Groupes = new Map();
  const paquets: PaquetAnalyse[] = [];
  const differes: Entree[] = [];
  const nbBinaires = verifierBinairesCanvas(entrees);
  for (const entree of entrees) {
    if (entree.nom.startsWith('@napi-rs/canvas-')) continue;
    verifierCasFerme(entree);
    if (entree.nom === 'duck' || entree.nom === 'abstract-logging' || entree.nom === 'isarray') {
      differes.push(entree);
    } else if (entree.nom === 'glob') paquets.push(analyserGlob(depot, entree, groupes));
    else if (entree.nom === 'jszip') paquets.push(analyserJszip(depot, entree, groupes));
    else if (entree.nom === 'pako') paquets.push(analyserPako(depot, entree, groupes));
    else if (entree.nom === 'marked') paquets.push(analyserDeuxTextes(depot, entree, groupes, 'BSD-3-Clause (licence Markdown)'));
    else if (entree.nom === '@napi-rs/canvas') {
      const p = analyserDeuxTextes(depot, entree, groupes, 'BSD-3-Clause (licence Chromium)');
      p.precision = ` (famille : ${nbBinaires} binaires de plateforme optionnels, jamais chargés)`;
      paquets.push(p);
    } else paquets.push(analyserGenerique(depot, entree, groupes));
  }
  const fastify = paquets.find((p) => p.entree.nom === 'fastify');
  const cleMit = fastify?.textes[0];
  for (const entree of differes) {
    if (entree.nom === 'duck') paquets.push(analyserDuck(depot, entree, groupes));
    else {
      if (cleMit === undefined) throw erreur(`paquet ${entree.nom}@${entree.version} : texte MIT standard (fastify) introuvable`);
      paquets.push(analyserSansFichier(depot, entree, groupes, cleMit));
    }
  }
  paquets.sort((a, b) => cmp(a.entree.nom, b.entree.nom) || cmp(a.entree.version, b.entree.version));
  return { paquets, groupes };
}
function rendreDocument(paquets: PaquetAnalyse[], groupes: Groupes): string {
  const mentions = new Map<string, number>();
  for (const p of paquets) {
    for (const ligne of p.mentions) if (!mentions.has(ligne)) mentions.set(ligne, mentions.size + 1);
  }
  const textesTries = [...groupes.entries()].sort((a, b) => cmp(a[1].premierNom, b[1].premierNom) || cmp(a[1].premierVersion, b[1].premierVersion) || cmp(a[1].etiquette, b[1].etiquette));
  const idsTextes = new Map<string, number>();
  textesTries.forEach(([cle], i) => idsTextes.set(cle, i + 1));
  const lignesPaquets = paquets.map((p) => {
    const mids = [...new Set(p.mentions)].map((ligne) => `M${mentions.get(ligne) as number}`).join(' ');
    const t = p.textes.map((cle) => `T${idsTextes.get(cle) as number}`).join(' ');
    return `- ${p.entree.nom} ${p.entree.version}${p.precision ?? ''} — ${p.libelle} — ${mids} — ${t}`;
  });
  const lignesMentions = [...mentions.entries()].map(([texte, id]) => `- M${id} ${texte}`);
  const morceaux: string[] = [
    '# Licences tierces',
    `Document produit par \`${COMMANDE}\` ; ne pas modifier à la main.`,
    "Ce document couvre ce que la page construite (`npm run build`) et l'image embarquent de code tiers : fermeture d'exécution des `dependencies` racine, paquets de la page, dépendances du module `documents` ; les outils de construction seuls (Vite, TypeScript, ESLint, types, …) sont exclus. Les textes reprennent le fichier de licence de chaque paquet installé, une fois par texte identique à la mise en forme près ; chaque ligne cite ses mentions.",
    "## Composants système de l'image",
    "L'image (`deploiement/Dockerfile`) récupère à sa construction, sans les redistribuer : Node.js (MIT), kubectl (Apache-2.0), tini (MIT), git (GPL-2.0-only), procps (GPL/LGPL), base Debian (licences de ses paquets). Textes non recopiés.",
    '## Paquets',
    lignesPaquets.join('\n'),
    "## Mentions de droit d'auteur",
    lignesMentions.join('\n'),
    '## Textes de licence',
  ];
  for (const [cle, id] of idsTextes) {
    const g = groupes.get(cle) as GroupeTexte;
    morceaux.push(`### T${id} — ${g.etiquette}`, paragraphes(g.corps));
  }
  return `${morceaux.join('\n\n')}\n`;
}
export function document(depot: string): string {
  const entrees = rassemblerEntrees(collecter(depot));
  const { paquets, groupes } = analyserPaquets(depot, entrees);
  return rendreDocument(paquets, groupes);
}
export function verifierDocument(depot: string): void {
  const attendu = document(depot);
  const chemin = join(depot, CHEMIN_DOCUMENT);
  if (!existsSync(chemin) || !readFileSync(chemin).equals(Buffer.from(attendu, 'utf8'))) {
    throw new Error(`LICENCES-TIERCES.md est périmé : rejouer ${COMMANDE}`);
  }
}
export function controlerTaille(texte: string): void {
  const taille = Buffer.byteLength(texte, 'utf8');
  if (taille >= BORNE_OCTETS) throw erreur(`LICENCES-TIERCES.md : ${taille} octets mesurés, borne ${BORNE_OCTETS} octets`);
}

if (process.argv[1] === import.meta.filename) {
  const [commande, dossier] = process.argv.slice(2);
  if (commande === 'ecrire') {
    try {
      const depot = resolve(dossier ?? join(import.meta.dirname, '..'));
      const texte = document(depot);
      controlerTaille(texte);
      writeFileSync(join(depot, CHEMIN_DOCUMENT), texte, 'utf8');
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  } else {
    console.error('usage : node outils/licences-tierces.ts ecrire [dépôt]');
    process.exit(2);
  }
}
