// Le document des licences tierces (gc-cockpit#136), jouée par `npm test`.
// PROUVE : LICENCES-TIERCES.md est à jour (`document(RACINE)` identique au fichier, message d'échec = commande) ; le rendu est déterministe
// et sans chemin absolu ; la complétude des trois ensembles embarqués (fermeture racine, imports nus des sources web, module documents)
// par une lecture indépendante des manifestes, verrous et sources, et l'absence des outils de construction seuls ; les cas particuliers ;
// les refus sur copies temporaires (dépendance ajoutée ou retirée, version ou licence changée dans le verrou, document modifié à la main,
// import nu absent, licence inconnue ou absente, paquet sans fichier de licence, fichier de licence illisible, cas fermé à une autre version,
// borne de taille). Mutations vues rouges : vider l'ensemble page ou retirer optionalDependencies fait échouer la complétude ;
// neutraliser controlerTaille fait échouer la borne ; accepter une version absente de CAS_FERMES (M1), recopier un fichier de licence
// illisible (M2) ou lister sans refus un paquet sans fichier de licence (M3) fait échouer le refus correspondant.
// NE PROUVE PAS la construction de l'image ni `npm ci`, ni qu'un outil de construction n'embarque rien de plus que les imports lus ici.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, it } from 'node:test';
import * as ts from 'typescript';
import {
  BORNE_OCTETS,
  CHEMIN_DOCUMENT,
  COMMANDE,
  controlerTaille,
  document,
  ensembles,
  verifierDocument,
} from '../../outils/licences-tierces.ts';
import { RACINE } from './aide.ts';

interface EntreeTest {
  version?: string;
  license?: string;
  optional?: boolean;
  dev?: boolean;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}
interface VerrouTest {
  packages: Record<string, EntreeTest>;
}
interface ManifesteTest {
  dependencies?: Record<string, string>;
}

const temporaires: string[] = [];
after(() => {
  for (const d of temporaires) rmSync(d, { recursive: true, force: true });
});

function lireJson<T>(fichier: string): T {
  return JSON.parse(readFileSync(fichier, 'utf8')) as T;
}
function ecrireJson(fichier: string, valeur: unknown): void {
  writeFileSync(fichier, `${JSON.stringify(valeur, null, 2)}\n`);
}
function copieDepot(dest: string): void {
  const copier = (rel: string): void => {
    const src = join(RACINE, rel);
    if (!existsSync(src)) return;
    mkdirSync(dirname(join(dest, rel)), { recursive: true });
    cpSync(src, join(dest, rel), { recursive: true });
  };
  for (const rel of ['package.json', 'package-lock.json', CHEMIN_DOCUMENT, 'web/src']) copier(rel);
  for (const m of readdirSync(join(RACINE, 'modules'), { withFileTypes: true })) {
    if (!m.isDirectory()) continue;
    for (const rel of [`modules/${m.name}/package.json`, `modules/${m.name}/package-lock.json`, `modules/${m.name}/web`]) copier(rel);
  }
  symlinkSync(join(RACINE, 'node_modules'), join(dest, 'node_modules'), 'dir');
}
function nouvelleCopie(): string {
  const dest = mkdtempSync(join(tmpdir(), 'gc-cockpit-licences-'));
  temporaires.push(dest);
  copieDepot(dest);
  return dest;
}
function noeudsReels(dest: string): void {
  rmSync(join(dest, 'node_modules'), { force: true });
  mkdirSync(join(dest, 'node_modules'));
  for (const e of readdirSync(join(RACINE, 'node_modules'), { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    symlinkSync(join(RACINE, 'node_modules', e.name), join(dest, 'node_modules', e.name), e.isDirectory() ? 'dir' : 'file');
  }
}
function fauxPaquet(dest: string, nom: string, fichiers: Record<string, string>): void {
  const manifeste = lireManifeste(dest);
  manifeste.dependencies = { ...manifeste.dependencies, [nom]: '1.0.0' };
  ecrireJson(join(dest, 'package.json'), manifeste);
  const lock = lireVerrou(dest);
  lock.packages['']!.dependencies = { ...lock.packages['']!.dependencies, [nom]: '1.0.0' };
  lock.packages[`node_modules/${nom}`] = { version: '1.0.0', license: 'MIT' };
  ecrireJson(join(dest, 'package-lock.json'), lock);
  const dir = join(dest, 'node_modules', nom);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: nom, version: '1.0.0', license: 'MIT' }));
  for (const [fichier, contenu] of Object.entries(fichiers)) writeFileSync(join(dir, fichier), contenu);
}
function lireManifeste(dossier: string): ManifesteTest {
  return lireJson<ManifesteTest>(join(dossier, 'package.json'));
}
function lireVerrou(dossier: string): VerrouTest {
  return lireJson<VerrouTest>(join(dossier, 'package-lock.json'));
}
function lignePaquet(doc: string, nom: string, version: string): string | undefined {
  return doc.split('\n').find((l) => l.startsWith(`- ${nom} ${version} `));
}
function messageCommande(e: unknown): boolean {
  return e instanceof Error && e.message.includes(COMMANDE);
}

function resoudre(verrou: VerrouTest, depuis: string, nom: string): string | undefined {
  let base = depuis;
  for (;;) {
    const candidat = `${base === '' ? '' : `${base}/`}node_modules/${nom}`;
    if (Object.hasOwn(verrou.packages, candidat)) return candidat;
    if (base === '') return undefined;
    const i = base.lastIndexOf('/node_modules/');
    base = i >= 0 ? base.slice(0, i) : '';
  }
}
function fermeture(verrou: VerrouTest, racines: string[], sauterDev = true): string[] {
  const vus = new Set<string>();
  const pile: string[] = [];
  for (const nom of racines) {
    const cle = resoudre(verrou, '', nom);
    assert.ok(cle, `racine ${nom} absente du verrou`);
    pile.push(cle);
  }
  while (pile.length > 0) {
    const cle = pile.pop() as string;
    if (vus.has(cle)) continue;
    vus.add(cle);
    const e = verrou.packages[cle];
    assert.ok(e, `entrée ${cle} absente`);
    for (const dep of [...Object.keys(e.dependencies ?? {}), ...Object.keys(e.optionalDependencies ?? {})]) {
      const cible = resoudre(verrou, cle, dep);
      assert.ok(cible, `${cle} → ${dep} absent`);
      if (sauterDev && verrou.packages[cible]?.dev === true) continue;
      if (!vus.has(cible)) pile.push(cible);
    }
  }
  return [...vus];
}
function nomDuPaquet(cle: string): string {
  return cle.slice(cle.lastIndexOf('node_modules/') + 'node_modules/'.length);
}
function verifierCloture(doc: string, lock: VerrouTest, racines: string[], sauterDev = true): void {
  for (const cle of fermeture(lock, racines, sauterDev)) {
    const nom = nomDuPaquet(cle);
    if (nom.startsWith('@napi-rs/canvas-')) continue;
    const version = lock.packages[cle]?.version as string;
    assert.ok(lignePaquet(doc, nom, version), `paquet ${nom}@${version} absent du document`);
  }
}

function estSourceWeb(nom: string): boolean {
  return !nom.endsWith('.d.ts') && (nom.endsWith('.ts') || nom.endsWith('.tsx'));
}
function fichiersWeb(abs: string, sortie: string[]): void {
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    const p = join(abs, e.name);
    if (e.isDirectory()) fichiersWeb(p, sortie);
    else if (e.isFile() && estSourceWeb(e.name)) sortie.push(p);
  }
}
function specNoeud(n: ts.Node): string | undefined {
  if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
    return n.moduleSpecifier !== undefined && ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : undefined;
  }
  if (ts.isImportEqualsDeclaration(n)) {
    const r = n.moduleReference;
    return ts.isExternalModuleReference(r) && ts.isStringLiteral(r.expression) ? r.expression.text : undefined;
  }
  if (ts.isCallExpression(n) && n.arguments.length > 0 && ts.isStringLiteral(n.arguments[0])) {
    const estImport = n.expression.kind === ts.SyntaxKind.ImportKeyword;
    const estRequire = ts.isIdentifier(n.expression) && n.expression.text === 'require';
    return estImport || estRequire ? (n.arguments[0] as ts.StringLiteral).text : undefined;
  }
  return undefined;
}
function importsDuFichier(fichier: string): string[] {
  const kind = fichier.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fichier, readFileSync(fichier, 'utf8'), ts.ScriptTarget.Latest, true, kind);
  const specs: string[] = [];
  const voir = (n: ts.Node): void => {
    const spec = specNoeud(n);
    if (spec !== undefined) specs.push(spec);
    ts.forEachChild(n, voir);
  };
  ts.forEachChild(source, voir);
  return specs;
}
function nomPaquet(spec: string): string {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] as string);
}
function importsNus(depot: string): string[] {
  const fichiers: string[] = [];
  fichiersWeb(join(depot, 'web', 'src'), fichiers);
  for (const m of readdirSync(join(depot, 'modules'), { withFileTypes: true })) {
    if (m.isDirectory() && existsSync(join(depot, 'modules', m.name, 'web'))) fichiersWeb(join(depot, 'modules', m.name, 'web'), fichiers);
  }
  const paquets = new Set<string>();
  for (const f of fichiers) {
    for (const spec of importsDuFichier(f)) {
      const ignore = spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/') || spec.startsWith('node:');
      if (!ignore && spec !== '@gc-cockpit/coeur' && !spec.startsWith('@gc-cockpit/coeur/')) paquets.add(nomPaquet(spec));
    }
  }
  return [...paquets].sort();
}

it('le document est à jour et identique octet pour octet au fichier', () => {
  verifierDocument(RACINE);
  assert.equal(document(RACINE), readFileSync(join(RACINE, CHEMIN_DOCUMENT), 'utf8'));
});

it('le rendu est déterministe et ne porte ni RACINE ni chemin absolu', () => {
  const a = document(RACINE);
  assert.equal(a, document(RACINE));
  assert.ok(!a.includes(RACINE) && !a.includes('/workspace') && !a.includes('/home'));
});

it('la complétude des fermetures racine et module documents est couverte par nom et version', () => {
  const doc = document(RACINE);
  const lockRacine = lireVerrou(RACINE);
  verifierCloture(doc, lockRacine, Object.keys(lireManifeste(RACINE).dependencies ?? {}));
  const dossierDocs = join(RACINE, 'modules', 'documents');
  const lockDocs = lireJson<VerrouTest>(join(dossierDocs, 'package-lock.json'));
  verifierCloture(doc, lockDocs, Object.keys(lireManifeste(dossierDocs).dependencies ?? {}), false);
  const ensemblesRacine = ensembles(RACINE);
  assert.ok(ensemblesRacine.racine.length > 0 && ensemblesRacine.page.length > 0 && ensemblesRacine.modules.length > 0);
  assert.ok(ensemblesRacine.modules.some((cle) => nomDuPaquet(cle) === '@napi-rs/canvas'));
});

it('chaque import nu des sources web et sa fermeture figurent dans le document', () => {
  const doc = document(RACINE);
  const lock = lireVerrou(RACINE);
  const noms = importsNus(RACINE);
  assert.ok(noms.length > 0);
  verifierCloture(doc, lock, noms, false);
  for (const nom of ['react', 'react-dom', 'marked', 'prismjs']) {
    assert.ok(noms.includes(nom), `import attendu absent des sources web : ${nom}`);
    const version = lock.packages[`node_modules/${nom}`]?.version as string;
    assert.ok(lignePaquet(doc, nom, version), `${nom}@${version} absent`);
  }
  const vScheduler = lock.packages['node_modules/scheduler']?.version as string;
  assert.ok(lignePaquet(doc, 'scheduler', vScheduler), `scheduler@${vScheduler} absent`);
});

it('ne liste aucun outil de construction seul', () => {
  const doc = document(RACINE);
  const lock = lireVerrou(RACINE);
  for (const nom of ['vite', 'typescript', 'eslint', 'caniuse-lite']) {
    const version = lock.packages[`node_modules/${nom}`]?.version as string;
    assert.ok(version);
    assert.equal(lignePaquet(doc, nom, version), undefined, `${nom} ne doit pas figurer`);
  }
  for (const cle of Object.keys(lock.packages)) {
    if (!cle.startsWith('node_modules/@types/')) continue;
    const nom = nomDuPaquet(cle);
    const version = lock.packages[cle]?.version as string;
    assert.equal(lignePaquet(doc, nom, version), undefined, `${nom} ne doit pas figurer`);
  }
});

it('traite les cas particuliers et porte tous les textes de licence attendus', () => {
  const doc = document(RACINE);
  const lockRacine = lireVerrou(RACINE);
  const lockDocs = lireJson<VerrouTest>(join(RACINE, 'modules', 'documents', 'package-lock.json'));
  const versions = (nom: string): string | undefined =>
    lockDocs.packages[`node_modules/${nom}`]?.version ?? lockRacine.packages[`node_modules/${nom}`]?.version;
  const particuliers = [
    'jszip', 'pako', 'duck', 'pdfjs-dist', '@napi-rs/canvas', 'marked', 'prismjs', 'glob',
    'readable-stream', 'string_decoder', 'abstract-logging', 'isarray', 'lru-cache', 'minimatch', 'minipass', 'path-scurry',
  ];
  for (const nom of particuliers) {
    const version = versions(nom);
    assert.ok(version, `version de ${nom} introuvable`);
    assert.ok(lignePaquet(doc, nom, version), `${nom}@${version} absent du document`);
  }
  const titres = doc.split('\n').filter((l) => l.startsWith('### T'));
  for (const etiquette of ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'BlueOak-1.0.0', 'Apache-2.0', 'Zlib']) {
    assert.ok(
      titres.some((t) => t.endsWith(` — ${etiquette}`) || t.includes(` — ${etiquette} (`)),
      `texte ${etiquette} absent`,
    );
  }
});

it('réagit à une dépendance ajoutée et au document périmé', () => {
  const d = nouvelleCopie();
  const original = readFileSync(join(RACINE, CHEMIN_DOCUMENT), 'utf8');
  const lock = lireVerrou(d);
  const version = lock.packages['node_modules/typescript']?.version as string;
  assert.ok(version);
  const manifeste = lireManifeste(d);
  manifeste.dependencies = { ...manifeste.dependencies, typescript: version };
  ecrireJson(join(d, 'package.json'), manifeste);
  lock.packages['']!.dependencies = { ...lock.packages['']!.dependencies, typescript: version };
  ecrireJson(join(d, 'package-lock.json'), lock);
  const rendu = document(d);
  assert.notEqual(rendu, original);
  assert.ok(lignePaquet(rendu, 'typescript', version));
  assert.throws(() => verifierDocument(d), messageCommande);
});

it('réagit à une dépendance retirée', () => {
  const d = nouvelleCopie();
  const original = readFileSync(join(RACINE, CHEMIN_DOCUMENT), 'utf8');
  const manifeste = lireManifeste(d);
  const version = manifeste.dependencies!.ws as string;
  assert.ok(version);
  delete manifeste.dependencies!.ws;
  ecrireJson(join(d, 'package.json'), manifeste);
  const lock = lireVerrou(d);
  delete lock.packages['']!.dependencies!.ws;
  ecrireJson(join(d, 'package-lock.json'), lock);
  const rendu = document(d);
  assert.notEqual(rendu, original);
  assert.equal(lignePaquet(rendu, 'ws', version), undefined);
  assert.throws(() => verifierDocument(d), messageCommande);
});

it('refuse une version du verrou différente de la version installée', () => {
  const d = nouvelleCopie();
  const lock = lireVerrou(d);
  const avant = lock.packages['node_modules/fastify']?.version as string;
  const apres = avant.replace(/(\d+)$/, (_m, n: string) => String(Number(n) + 1));
  lock.packages['node_modules/fastify']!.version = apres;
  lock.packages['']!.dependencies!.fastify = apres;
  ecrireJson(join(d, 'package-lock.json'), lock);
  const manifeste = lireManifeste(d);
  manifeste.dependencies!.fastify = apres;
  ecrireJson(join(d, 'package.json'), manifeste);
  assert.throws(() => document(d), (e: unknown) => {
    return e instanceof Error && e.message.includes('fastify') && e.message.includes(avant) && messageCommande(e);
  });
});

it('réagit à une licence changée dans le verrou copié', () => {
  const d = nouvelleCopie();
  const original = readFileSync(join(RACINE, CHEMIN_DOCUMENT), 'utf8');
  const lock = lireVerrou(d);
  const version = lock.packages['node_modules/fastify']?.version as string;
  lock.packages['node_modules/fastify']!.license = 'ISC';
  ecrireJson(join(d, 'package-lock.json'), lock);
  const rendu = document(d);
  assert.notEqual(rendu, original);
  const ligne = lignePaquet(rendu, 'fastify', version);
  assert.ok(ligne !== undefined && ligne.includes(' — ISC — '));
  assert.throws(() => verifierDocument(d), messageCommande);
});

it('refuse un document modifié à la main', () => {
  const d = nouvelleCopie();
  const octets = readFileSync(join(d, CHEMIN_DOCUMENT));
  octets[0] = octets[0] === 0x23 ? 0x24 : 0x23;
  writeFileSync(join(d, CHEMIN_DOCUMENT), octets);
  assert.throws(() => verifierDocument(d), (e: unknown) => {
    return e instanceof Error && e.message.includes('périmé') && messageCommande(e);
  });
});

it('refuse un import nu absent du verrou en nommant l’import et le fichier', () => {
  const d = nouvelleCopie();
  const f = join(d, 'web', 'src', 'palette.ts');
  writeFileSync(f, `import 'paquet-absent';\n${readFileSync(f, 'utf8')}`);
  assert.throws(() => document(d), (e: unknown) => {
    return e instanceof Error && e.message.includes('paquet-absent') && e.message.includes('web/src/palette.ts') && messageCommande(e);
  });
});

it('refuse une licence inconnue ou absente sur un paquet de la fermeture', () => {
  const d = nouvelleCopie();
  const lock = lireVerrou(d);
  lock.packages['node_modules/fastify']!.license = 'WTFPL';
  ecrireJson(join(d, 'package-lock.json'), lock);
  assert.throws(() => document(d), (e: unknown) => {
    return e instanceof Error && e.message.includes('fastify') && e.message.includes('WTFPL') && messageCommande(e);
  });
  const d2 = nouvelleCopie();
  const lock2 = lireVerrou(d2);
  delete lock2.packages['node_modules/fastify']!.license;
  ecrireJson(join(d2, 'package-lock.json'), lock2);
  assert.throws(() => document(d2), (e: unknown) => {
    return e instanceof Error && e.message.includes('fastify') && e.message.includes('absente') && messageCommande(e);
  });
});

it('refuse un paquet sans fichier de licence en le nommant', () => {
  const d = nouvelleCopie();
  noeudsReels(d);
  fauxPaquet(d, 'paquet-a', {});
  assert.throws(() => document(d), (e: unknown) => {
    return e instanceof Error && e.message.includes('paquet-a') && e.message.includes('aucun fichier de licence') && messageCommande(e);
  });
});

it('refuse un fichier de licence illisible en le nommant', () => {
  const d = nouvelleCopie();
  noeudsReels(d);
  fauxPaquet(d, 'paquet-a', { LICENSE: 'Tous droits réservés, sans texte de licence.\n' });
  assert.throws(() => document(d), (e: unknown) => {
    return e instanceof Error && e.message.includes('paquet-a') && e.message.includes('fichier de licence illisible') && messageCommande(e);
  });
});

it('refuse un cas fermé à une autre version que celle prévue', () => {
  const d = nouvelleCopie();
  const chemin = join(d, 'modules', 'documents', 'package-lock.json');
  const lock = lireJson<VerrouTest>(chemin);
  lock.packages['node_modules/jszip']!.version = '3.10.3';
  ecrireJson(chemin, lock);
  assert.throws(() => document(d), (e: unknown) => {
    return e instanceof Error && e.message.includes('jszip') && e.message.includes('cas fermé non reconnu pour cette version') && messageCommande(e);
  });
});

it('refuse une sortie à 40 000 octets ou au-delà, accepte juste en dessous', () => {
  assert.doesNotThrow(() => controlerTaille('a'.repeat(BORNE_OCTETS - 1)));
  assert.throws(() => controlerTaille('a'.repeat(BORNE_OCTETS)), (e: unknown) => {
    return e instanceof Error && e.message.includes(String(BORNE_OCTETS)) && e.message.includes('borne') && messageCommande(e);
  });
});
