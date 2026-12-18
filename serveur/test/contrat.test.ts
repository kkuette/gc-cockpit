// Test de contrat : chaque module du dépôt, les écarts refusés, et le parcours complet
// générateur → installation (tests du module, contrat, construction web, échange atomique).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { MAX_NOEUDS_GRAPHE, validerEnveloppeGraphe, validerNoeudGraphe, verifierModule } from '../src/modules.ts';
import type { Description } from '../src/contrat.ts';
import { decrire } from '../src/registre.ts';
import { installerModule } from '../../outils/installation.ts';
import { nouveauModule } from '../../outils/module.ts';
import { RACINE } from './aide.ts';

const MODULES = join(RACINE, 'modules');

describe('contrat', () => {
  for (const nom of readdirSync(MODULES).filter((n) => existsSync(join(MODULES, n, 'module.json')))) {
    it(`modules/${nom} est conforme`, async () => {
      assert.deepEqual(verifierModule(join(MODULES, nom), await decrire(join(MODULES, nom))), []);
    });
  }

  it('les écarts sont nommés', async () => {
    const d = join(import.meta.dirname, 'modules', 'mauvais');
    const e = verifierModule(d, await decrire(d)).join('\n');
    assert.match(e, /nom de sujet invalide : Pas-Bon/);
    assert.match(e, /commande ouverte : schéma sans type object et additionalProperties false/);
    assert.match(e, /onglets déclarés sans dossier web/);
    assert.match(e, /t\.json : sujet inconnu autre\.chose/);
  });
});

// `titre` du manifeste (#7, AC-004) : facultatif, texte non vide.
describe('titre du manifeste', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-titre-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const verifier = (titre: unknown) => {
    const dossier = join(tmp, 'essai');
    mkdirSync(dossier, { recursive: true });
    writeFileSync(join(dossier, 'module.json'), JSON.stringify({ nom: 'essai', version: '0.0.1', description: 'd', coeur: 1, onglets: [], ...(titre === undefined ? {} : { titre }) }));
    writeFileSync(join(dossier, 'serveur.ts'), '');
    return verifierModule(dossier, { nom: 'essai' });
  };

  it('absent ou texte : conforme', () => {
    assert.deepEqual(verifier(undefined), []);
    assert.deepEqual(verifier('Essai'), []);
  });
  it('vide ou non textuel : refusé', () => {
    for (const t of ['', 3, null, ['x']]) assert.match(verifier(t).join('\n'), /module\.json : .*titre/, JSON.stringify(t));
  });
});

// `indicateur` du manifeste (#11, WI-1) : facultatif, sujet d'état du module, ancre vers un de ses onglets.
describe('indicateur du manifeste', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-indicateur-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const verifier = (indicateur: unknown, sujets: Description['sujets'] = { etat: { genre: 'etat' }, fil: { genre: 'journal' } }) => {
    const dossier = join(tmp, 'essai');
    mkdirSync(join(dossier, 'web'), { recursive: true });
    const onglets = [{ id: 'page', titre: 'Page' }];
    writeFileSync(join(dossier, 'module.json'), JSON.stringify({ nom: 'essai', version: '0.0.1', description: 'd', coeur: 1, onglets, ...(indicateur === undefined ? {} : { indicateur }) }));
    writeFileSync(join(dossier, 'serveur.ts'), '');
    return verifierModule(dossier, { nom: 'essai', sujets });
  };

  it('absent : conforme ; sujet d’état et onglet du module (avec ou sans détail) : conforme', () => {
    assert.deepEqual(verifier(undefined), []);
    assert.deepEqual(verifier({ sujet: 'etat', ancre: 'page' }), []);
    assert.deepEqual(verifier({ sujet: 'etat', ancre: 'page/taches' }), []);
  });
  it('sujet non déclaré, sujet de genre journal, onglet absent : refusés par le test de contrat', () => {
    assert.deepEqual(verifier({ sujet: 'autre', ancre: 'page' }), ['indicateur : sujet autre non déclaré']);
    assert.deepEqual(verifier({ sujet: 'fil', ancre: 'page' }), ['indicateur : sujet fil : genre etat attendu']);
    assert.deepEqual(verifier({ sujet: 'etat', ancre: 'ailleurs/taches' }), ['indicateur : onglet ailleurs absent du module']);
  });
  it('ancre hors motif, propriété en trop ou en moins : refusés par le schéma', () => {
    for (const ancre of ['Page', 'page/', 'page/a/b', '#page', '']) assert.match(verifier({ sujet: 'etat', ancre }).join('\n'), /module\.json : .*indicateur/, ancre);
    for (const i of [{ sujet: 'etat', ancre: 'page', x: 1 }, { sujet: 'etat' }, { ancre: 'page' }, 'etat', null]) assert.match(verifier(i).join('\n'), /module\.json : .*indicateur/, JSON.stringify(i));
  });
});

// `sections` du manifeste (#12, WI-1) : facultatif, rendues sous l'onglet d'un autre module ou d'un tableau.
describe('sections du manifeste', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-sections-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const verifier = (sections: unknown, { web = true, onglets = [{ id: 'page', titre: 'Page' }] } = {}) => {
    const dossier = join(tmp, 'essai');
    rmSync(dossier, { recursive: true, force: true });
    mkdirSync(join(dossier, web ? 'web' : '.'), { recursive: true });
    writeFileSync(join(dossier, 'module.json'), JSON.stringify({ nom: 'essai', version: '0.0.1', description: 'd', coeur: 1, onglets, ...(sections === undefined ? {} : { sections }) }));
    writeFileSync(join(dossier, 'serveur.ts'), '');
    return verifierModule(dossier, { nom: 'essai' });
  };
  const s = (id: string, onglet = 'aujourdhui') => ({ id, onglet, titre: `Titre ${id}` });

  it('absente ou vide : conforme ; une section sur l’onglet d’un autre module, ou sur le sien : conforme', () => {
    assert.deepEqual(verifier(undefined), []);
    assert.deepEqual(verifier([]), []);
    assert.deepEqual(verifier([s('chaines')]), []);
    assert.deepEqual(verifier([s('chaines', 'page')]), []);
    assert.deepEqual(verifier([s('a'), s('b'), s('c'), s('d')]), []);
  });
  it('EX-005 : place « tete » ou « pied » conforme ; « milieu », vide ou non textuelle refusée par le schéma', () => {
    assert.deepEqual(verifier([{ ...s('coin'), place: 'tete' }]), []);
    assert.deepEqual(verifier([{ ...s('coin'), place: 'pied' }]), []);
    for (const place of ['milieu', '', 'TETE', 1, null]) assert.match(verifier([{ ...s('coin'), place }]).join('\n'), /module\.json : .*sections/, JSON.stringify(place));
  });
  it('id en double, sections sans dossier web/ : refusés par le test de contrat', () => {
    assert.deepEqual(verifier([s('chaines'), s('chaines', 'autre')]), ['module.json : section en double']);
    assert.deepEqual(verifier([s('chaines')], { web: false, onglets: [] }), ['sections déclarées sans dossier web/']);
  });
  it('id ou onglet hors motif, propriété en trop ou en moins, plus de 4, non-tableau : refusés par le schéma', () => {
    const refus = (v: unknown) => assert.match(verifier(v).join('\n'), /module\.json : .*sections/, JSON.stringify(v));
    for (const id of ['Chaines', '1a', 'a_b', '', 'a'.repeat(33)]) refus([s(id)]);
    for (const onglet of ['Aujourdhui', 'a/b', '']) refus([s('chaines', onglet)]);
    refus([{ ...s('chaines'), x: 1 }]);
    refus([{ id: 'chaines', onglet: 'page' }]);
    refus([{ id: 'chaines', titre: 'T' }]);
    refus([s('a'), s('b'), s('c'), s('d'), s('e')]);
    refus('chaines');
    refus({ id: 'chaines' });
  });
});

// `projets` du manifeste et sujets calculés (#96) : `sujets` peut être une fonction de la config et des projets ; au test de
// contrat (sans config) elle reçoit le projet implicite, donc les sujets d'aujourd'hui ; chaque nom rendu est revérifié.
describe('projets du manifeste et sujets calculés', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-sujets-calcules-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const FIXTURES = join(import.meta.dirname, 'modules');
  const verifier = (description: Partial<Description>, manifeste: Record<string, unknown> = {}) => {
    const dossier = join(tmp, 'essai');
    mkdirSync(dossier, { recursive: true });
    writeFileSync(join(dossier, 'module.json'), JSON.stringify({ nom: 'essai', version: '0.0.1', description: 'd', coeur: 1, onglets: [], ...manifeste }));
    writeFileSync(join(dossier, 'serveur.ts'), '');
    return verifierModule(dossier, { nom: 'essai', ...description });
  };

  it('sans config, une fonction de sujets donne ceux de l’instance à un seul maire (projet implicite) ; un module à sujets statiques reste valable', async () => {
    const calcule = await decrire(join(FIXTURES, 'lecteur'));
    assert.deepEqual(Object.keys(calcule.sujets ?? {}).sort(), ['etat', 'etat.principal']);
    assert.equal(calcule.sujetsCalcules, true);
    assert.deepEqual(verifierModule(join(FIXTURES, 'lecteur'), calcule), []);
    const statique = await decrire(join(FIXTURES, 'sourd'));
    assert.deepEqual(Object.keys(statique.sujets ?? {}), ['etat']);
    assert.equal(statique.sujetsCalcules, undefined);
    assert.deepEqual(verifierModule(join(FIXTURES, 'sourd'), statique), []);
  });

  it('un module à sujets calculés sans `projets: true` est refusé (un changement de `projets` ne le rechargerait pas)', () => {
    assert.match(verifier({ sujets: { etat: { genre: 'etat' } }, sujetsCalcules: true }).join('\n'), /sujets calculés sans `projets: true`/);
    assert.deepEqual(verifier({ sujets: { etat: { genre: 'etat' } }, sujetsCalcules: true }, { projets: true }), []);
    assert.match(verifier({ sujetsCalcules: true }, { projets: false }).join('\n'), /sujets calculés sans `projets: true`/);
    assert.deepEqual(verifier({ sujets: { etat: { genre: 'etat' } } }), [], 'sujets statiques : pas de condition');
    assert.deepEqual(verifier({ sujets: { etat: { genre: 'etat' } } }, { projets: true }), [], 'un module peut lire les projets sans calculer ses sujets');
  });

  it('un nom calculé invalide est refusé comme un nom statique', () => {
    for (const nom of ['Pas Bon', 'etat/projet', '1a', '', 'a'.repeat(65), 'etat.Projet A']) {
      assert.match(verifier({ sujets: { [nom]: { genre: 'etat' } }, sujetsCalcules: true }, { projets: true }).join('\n'), new RegExp('nom de sujet invalide'), JSON.stringify(nom));
    }
    assert.deepEqual(verifier({ sujets: { 'etat.projet-a.maire-1': { genre: 'etat' }, ['a'.repeat(64)]: { genre: 'journal' } }, sujetsCalcules: true }, { projets: true }), [], 'identité à points et tirets, 64 caractères : à la borne');
  });

  it('`projets` du manifeste : un booléen ; tout autre type est refusé par le schéma, comme une clé inconnue que refuserait un cœur d’avant', () => {
    for (const ok of [true, false]) assert.deepEqual(verifier({}, { projets: ok }), []);
    for (const mauvais of ['oui', 1, null, [], {}]) assert.match(verifier({}, { projets: mauvais }).join('\n'), /module\.json : .*projets/, JSON.stringify(mauvais));
    // Le schéma du manifeste est fermé (`additionalProperties: false`) : c'est ce qui fait refuser `projets` par un cœur d'avant #96.
    assert.match(verifier({}, { cle_inconnue_d_un_futur_coeur: true }).join('\n'), /module\.json : .*additional properties/);
  });
});

// Sources du cœur calculées (#95, D-2) : `sources` peut être une fonction de la config et des projets ; une fonction à un seul
// argument (la forme d'avant) continue de marcher. Au test de contrat (sans config) elle reçoit le projet implicite.
describe('sources calculées d’après les projets', () => {
  const FIXTURES = join(import.meta.dirname, 'modules');

  it('une fonction à deux arguments reçoit les projets (le projet implicite au test de contrat) et ses sources sont celles de l’instance', async () => {
    const d = await decrire(join(FIXTURES, 'sourcesdeux'));
    assert.deepEqual((d.sources ?? []).map((s) => [s.nom, s.libelle]), [['src-principal', 'cockpit']]);
    assert.deepEqual(verifierModule(join(FIXTURES, 'sourcesdeux'), d), []);
  });

  it('une fonction à un seul argument continue de marcher (le second argument est ignoré)', async () => {
    const d = await decrire(join(FIXTURES, 'sourcesun'));
    assert.deepEqual((d.sources ?? []).map((s) => s.nom), ['une']);
    assert.deepEqual(verifierModule(join(FIXTURES, 'sourcesun'), d), []);
  });

  it('les sources d’un module restent déclarées sous `<module>.<nom>` dans le pouls', async () => {
    const d = await decrire(join(FIXTURES, 'sourcesdeux'));
    assert.deepEqual(Object.keys(d.sujets ?? {}), []);
    assert.equal((d.sources ?? []).length, 1);
  });
});

describe('générateur et installation', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-contrat-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const sources = join(tmp, 'sources');
  const installes = join(tmp, 'installes');
  mkdirSync(sources);

  it('le modèle généré est conforme, s’installe, et sa partie web est construite ; son skill part avec lui', { timeout: 120_000 }, async () => {
    // Un nom avec `_` (#10) : le modèle en tire des ids d'onglet et de tableau sans `_`.
    const dossier = nouveauModule('mon_essai', sources);
    // Un skill du maire (#16, #20) : dossier `skill/` emporté tel quel, sans gêner le contrat.
    mkdirSync(join(dossier, 'skill'));
    writeFileSync(join(dossier, 'skill', 'SKILL.md'), '---\nname: essai\ndescription: essai\n---\n');
    assert.deepEqual(verifierModule(dossier, await decrire(dossier)), []);
    const i = await installerModule(dossier, { modules: installes, autorises: [sources], construction: join(tmp, 'cache') });
    assert.equal(i.nom, 'mon_essai');
    const cible = join(installes, 'mon_essai');
    assert.ok(existsSync(join(cible, 'web', 'index.js')));
    assert.ok(!existsSync(join(cible, 'web', 'index.tsx')) && !existsSync(join(cible, 'test')));
    assert.match(readFileSync(join(cible, 'skill', 'SKILL.md'), 'utf8'), /name: essai/);
    assert.match(readFileSync(join(cible, 'web', 'index.js'), 'utf8'), /from\s*"@gc-cockpit\/coeur"/);
    assert.deepEqual(JSON.parse(readFileSync(join(cible, 'installe.json'), 'utf8')).version, '0.1.0');
    assert.deepEqual(verifierModule(cible, await decrire(cible)), []);
  });

  it('refuse une source hors des dossiers configurés', async () => {
    await assert.rejects(
      installerModule(join(RACINE, 'modules', 'demo'), { modules: installes, autorises: [sources], construction: join(tmp, 'cache') }),
      /n'est sous aucun dossier de sources_modules/,
    );
  });

  it('refuse un module dont les tests échouent, sans rien installer', { timeout: 60_000 }, async () => {
    const dossier = nouveauModule('rouge', sources);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(dossier, 'test', 'rouge.test.ts'), "import { test } from 'node:test';\ntest('rouge', () => { throw new Error('rouge'); });\n");
    await assert.rejects(installerModule(dossier, { modules: installes, autorises: [sources], construction: join(tmp, 'cache') }), /échec/);
    assert.ok(!existsSync(join(installes, 'rouge')));
  });
});

// Contribution au graphe de la city (US-005, BR-010, EX-005) : le schéma des nœuds et la règle de contrat du sujet `graphe`.
describe('graphe de la city : schéma et contrat', () => {
  const noeud = { id: 'job:12', libelle: 'job 12', rig: 'rig-01' };

  it('un nœud valide : rattaché à un rig, ou à un agent, avec tous ses champs', () => {
    assert.ok(validerNoeudGraphe(noeud));
    assert.ok(validerNoeudGraphe({ id: 'a', libelle: 'x', agent: 'agent-07', etat: 'travaille', lien: 'trait', detail: 'd'.repeat(300) }));
    for (const etat of ['travaille', 'attend', 'inactif']) assert.ok(validerNoeudGraphe({ ...noeud, etat }), etat);
    for (const lien of ['trait', 'pointille']) assert.ok(validerNoeudGraphe({ ...noeud, lien }), lien);
  });

  it('un nœud mal formé est refusé', () => {
    const mauvais: Record<string, unknown> = {
      'ni rig ni agent': { id: 'a', libelle: 'x' },
      'rig et agent': { ...noeud, agent: 'agent-07' },
      'clé en trop': { ...noeud, couleur: 'rouge' },
      'id sans libellé': { id: 'a', rig: 'r' },
      'id vide': { ...noeud, id: '' },
      'id à espace': { ...noeud, id: 'a b' },
      'id de 65 caractères': { ...noeud, id: 'a'.repeat(65) },
      'libellé vide': { ...noeud, libelle: '' },
      'libellé de 121 caractères': { ...noeud, libelle: 'x'.repeat(121) },
      'détail de 301 caractères': { ...noeud, detail: 'x'.repeat(301) },
      'état inconnu': { ...noeud, etat: 'bloque' },
      'lien inconnu': { ...noeud, lien: 'fleche' },
      'rig vide': { id: 'a', libelle: 'x', rig: '' },
      'texte': 'noeud',
      'null': null,
    };
    for (const [nom, v] of Object.entries(mauvais)) assert.equal(validerNoeudGraphe(v), false, nom);
  });

  it('l\'enveloppe : objet à liste de nœuds, 200 au plus', () => {
    assert.ok(validerEnveloppeGraphe({ noeuds: [] }));
    assert.ok(validerEnveloppeGraphe({ noeuds: Array.from({ length: MAX_NOEUDS_GRAPHE }, () => noeud) }));
    assert.equal(validerEnveloppeGraphe({ noeuds: Array.from({ length: MAX_NOEUDS_GRAPHE + 1 }, () => noeud) }), false);
    for (const v of [{}, [], [noeud], { noeuds: noeud }, { noeuds: [], autre: 1 }, null]) assert.equal(validerEnveloppeGraphe(v), false, JSON.stringify(v));
  });

  describe('test de contrat', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-graphe-'));
    after(() => rmSync(tmp, { recursive: true, force: true }));
    const dossier = join(tmp, 'g');
    mkdirSync(join(dossier, 'tableaux'), { recursive: true });
    writeFileSync(join(dossier, 'module.json'), JSON.stringify({ nom: 'g', version: '0.1.0', description: 'essai', coeur: 1, onglets: [] }));
    writeFileSync(join(dossier, 'serveur.ts'), 'export default {};\n');
    const description = (genre: 'etat' | 'journal'): Description => ({ nom: 'g', sujets: { graphe: { genre } } });

    it('le sujet graphe doit être de genre etat', () => {
      assert.deepEqual(verifierModule(dossier, description('etat')), []);
      assert.deepEqual(verifierModule(dossier, description('journal')), ['sujet graphe : genre etat attendu (contribution au graphe de la city)']);
    });

    it('un tableau peut lire coeur.graphe ; un sujet inconnu reste refusé', () => {
      const f = join(dossier, 'tableaux', 't.json');
      const tableau = (sujet: string) => JSON.stringify({ id: 't', titre: 'T', cartes: [{ widget: 'frise', titre: 'Graphe', sujet }] });
      writeFileSync(f, tableau('coeur.graphe'));
      assert.deepEqual(verifierModule(dossier, description('etat')), []);
      writeFileSync(f, tableau('coeur.inconnu'));
      assert.deepEqual(verifierModule(dossier, description('etat')), ['t.json : sujet inconnu coeur.inconnu']);
    });
  });
});
