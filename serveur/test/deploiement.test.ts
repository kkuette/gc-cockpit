// Les exemples de déploiement (deploiement/, gc-cockpit#91) restent d'accord avec le code qu'ils nomment : les modules et les clés
// de l'exemple de production existent, le jeton d'une forge est un chemin et non une valeur, le Job ne fige plus la liste des modules,
// le volume de la ville n'est écrit que là où le manifeste le dit, et l'image dérivée réécrit la marque après avoir ajouté ses modules.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ecartsConfig } from '../src/forme-config.ts';
import { RE_NOM_MODULE } from '../src/modules.ts';

const RACINE = join(import.meta.dirname, '..', '..');
const lire = (f: string) => readFileSync(join(RACINE, f), 'utf8');
const json = (f: string) => JSON.parse(lire(f)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const sansCommentaires = (t: string) => t.split('\n').filter((l) => !/^\s*#/.test(l));

// Ce que le cœur lit lui-même ; tout le reste d'une config est la section d'un module.
const CLES_DU_COEUR = ['titre', 'port', 'ecoute', 'relais', 'noms', 'relais_jeton_fichier', 'utilisateurs', 'sources_modules', 'modules', 'onglets', 'accueil'];

describe('exemples de déploiement (gc-cockpit#91)', () => {
  const prod = json('deploiement/config.production.exemple.json');
  const miroir = json('deploiement/config.exemple.json');

  it('les deux configs d\'exemple sont de forme admise par le cœur', () => {
    assert.deepEqual(ecartsConfig(miroir), []);
    assert.deepEqual(ecartsConfig(prod), []);
  });

  it('production : huit modules, sept du dépôt et celui de la ville ; chaque section de config est celle d\'un module listé', () => {
    const modules: string[] = prod.modules;
    assert.equal(modules.length, 8);
    assert.equal(new Set(modules).size, modules.length);
    for (const m of modules) assert.match(m, RE_NOM_MODULE);
    const duDepot = modules.filter((m) => existsSync(join(RACINE, 'modules', m, 'module.json')));
    assert.deepEqual(duDepot, ['city', 'maire', 'planches', 'tickets', 'questions', 'documents', 'usage']);
    assert.deepEqual(modules.filter((m) => !duDepot.includes(m)), ['module_ville']);
    const sections = Object.keys(prod).filter((k) => !CLES_DU_COEUR.includes(k));
    for (const s of sections) assert.ok(modules.includes(s), `section ${s} : aucun module de ce nom dans « modules »`);
    assert.equal(prod.sources_modules.length, 1, 'une seule source de modules : /depot/modules (le module de la ville est dans l\'image)');
    assert.equal(prod.sources_modules[0], '/depot/modules');
  });

  it('production : l\'accueil est un onglet listé ; le jeton de la forge est un chemin de fichier, jamais la valeur', () => {
    assert.ok(prod.onglets.includes(prod.accueil));
    assert.equal(new Set(prod.onglets).size, prod.onglets.length);
    for (const s of prod.tickets.sources) {
      assert.match(s.jeton, /^\/secrets\/[\w./-]+$/, 'jeton : un chemin sous /secrets, pas une valeur');
      assert.doesNotMatch(s.jeton, /glpat|ghp_|github_pat/);
    }
    assert.doesNotMatch(lire('deploiement/config.production.exemple.json'), /glpat-|ghp_|github_pat_/);
  });

  it('le Job : la liste des modules est une variable (défaut = ceux de la ville miroir), reprise par creer et mettre-a-jour', () => {
    const job = lire('deploiement/k8s/60-installation.yaml');
    assert.doesNotMatch(job, /--modules city,maire,planches/);
    assert.equal(job.match(/--modules "\$MODULES"/g)?.length, 2, 'creer et mettre-a-jour');
    assert.ok(job.includes(`MODULES="\${MODULES:-${miroir.modules.join(',')}}"`));
    assert.ok(job.includes(`{name: MODULES, value: "${miroir.modules.join(',')}"}`));
  });

  it('40-cockpit.yaml : le volume de la ville n\'est écrit que par deux montages bornés (planches, fils de questions) ; aucun fichier n\'est monté', () => {
    const montages = sansCommentaires(lire('deploiement/k8s/40-cockpit.yaml')).filter((l) => /\{name: ville, mountPath:/.test(l));
    const ecrits = montages.filter((l) => !/readOnly: true/.test(l));
    assert.equal(ecrits.length, 2, ecrits.join('\n'));
    assert.ok(ecrits.some((l) => /mountPath: \/workspace\/\.cockpit\/planches,/.test(l)));
    assert.ok(ecrits.some((l) => /questions,/.test(l)));
    for (const l of ecrits) assert.match(l, /subPath: cities\/[\w-]+\/\.cockpit\//, 'un sous-dossier précis de .cockpit');
    for (const l of montages) assert.doesNotMatch(l.match(/subPath: ([^,}]+)/)?.[1] ?? '', /\.(json|jsonl|toml|ts)$/, 'un montage de fichier suit un ancien inode');
  });

  it('l\'image dérivée : refuse un nom déjà pris, passe lint et tests sur l\'ensemble, réécrit la marque après l\'ajout des modules', () => {
    const d = lire('deploiement/Dockerfile.ville.exemple');
    const code = sansCommentaires(d).join('\n');
    assert.match(code, /^ARG BASE$/m);
    assert.match(code, /^FROM \$\{BASE\}$/m);
    assert.match(code, /nom déjà pris par un module du cœur/);
    assert.match(code, /nom de module invalide/, 'le nom est vérifié à la construction');
    assert.doesNotMatch(code, /npm ci/, 'pas de dépendance propre à la ville : dependances-modules.test.ts la refuserait');
    const copie = code.indexOf('COPY modules/');
    const marque = code.indexOf('node outils/marque.ts ecrire /opt/gc-cockpit');
    assert.ok(copie >= 0 && marque > copie, 'la marque est écrite APRÈS l\'ajout des modules');
    assert.match(code, /npm run lint && npm test && node outils\/marque\.ts ecrire/);
    assert.match(code, /^USER 10001:10001$/m, 'l\'image repart en 10001');
  });
});

// #119 : la clé `relance` d'un maire ne se pose jamais dans un exemple ni dans les défauts du module : elle se pose à la main, par maire, après l'essai V34 du guide.
describe('clé `relance` (gc-cockpit#119) : ni défaut ni exemple', () => {
  const cles = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(cles) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...cles(x)]) : []);

  it('aucun `deploiement/*.json` ne porte une clé `relance`, à aucune profondeur', () => {
    const fichiers = readdirSync(join(RACINE, 'deploiement')).filter((f) => f.endsWith('.json'));
    assert.ok(fichiers.length >= 3, `exemples lus : ${fichiers.join(', ')}`);
    for (const f of fichiers) assert.equal(cles(json(`deploiement/${f}`)).includes('relance'), false, f);
  });

  it('`DEFAUTS` du module maire ne porte pas `relance`', async () => {
    const { default: maire } = await import('../../modules/maire/serveur.ts');
    assert.ok(maire.defauts && typeof maire.defauts === 'object');
    assert.equal('relance' in (maire.defauts as object), false);
  });
});

// #114 : la clé `pieces` d'un maire (dossier partagé avec le pod du maire) ne se pose jamais dans un exemple ni dans les défauts du module : elle se pose à la
// main, par maire, avec ses deux chemins, après la lecture du guide (§10.7) et l'essai V35.
describe('clé `pieces` (gc-cockpit#114) : ni défaut ni exemple', () => {
  const cles = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(cles) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...cles(x)]) : []);

  it('aucune entrée de maire d\'un `deploiement/*.json` ne porte `pieces`, à aucune profondeur', () => {
    const fichiers = readdirSync(join(RACINE, 'deploiement')).filter((f) => f.endsWith('.json'));
    assert.ok(fichiers.length >= 3, `exemples lus : ${fichiers.join(', ')}`);
    for (const f of fichiers) assert.equal(cles(json(`deploiement/${f}`)).includes('pieces'), false, f);
  });

  it('`DEFAUTS` du module maire ne porte pas `pieces`', async () => {
    const { default: maire } = await import('../../modules/maire/serveur.ts');
    assert.ok(maire.defauts && typeof maire.defauts === 'object');
    assert.equal('pieces' in (maire.defauts as object), false);
  });
});
