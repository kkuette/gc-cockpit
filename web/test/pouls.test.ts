// Pouls des sources (web/src/pouls.ts) : compte et couleur (EX-001 à EX-003), groupes et titres
// (EX-004), texte d'une ligne (EX-006), absence de source (AC-001). Données factices.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ConfigVue, EtatSource } from '../../serveur/src/protocole.ts';
import { etatLigne, pouls, SIGNE } from '../src/pouls.ts';

type Onglets = ConfigVue['onglets'];
const src = (nom: string, etat: EtatSource['etat'], plus: Partial<EtatSource> = {}): EtatSource => ({ nom, libelle: nom, etat, ...plus });
const lot = (module: string, etats: EtatSource['etat'][]): EtatSource[] => etats.map((e, i) => src(`${module}.s${i}`, e));
const age = (a: number): string => `âge ${a}`;

describe('pouls : compte et couleur', () => {
  it('EX-001 : 5 ok et 1 erreur → 5/6, erreur', () => {
    const p = pouls(lot('x', ['ok', 'ok', 'ok', 'ok', 'ok', 'erreur']), [], {})!;
    assert.deepEqual([p.n, p.m, p.etat], [5, 6, 'erreur']);
  });
  it('EX-002 : 4 ok, 1 erreur et 1 jamais → 4/6, jamais', () => {
    const p = pouls(lot('x', ['ok', 'ok', 'ok', 'ok', 'erreur', 'jamais']), [], {})!;
    assert.deepEqual([p.n, p.m, p.etat], [4, 6, 'jamais']);
  });
  it('EX-003 : 6 ok → 6/6, ok', () => {
    const p = pouls(lot('x', ['ok', 'ok', 'ok', 'ok', 'ok', 'ok']), [], {})!;
    assert.deepEqual([p.n, p.m, p.etat], [6, 6, 'ok']);
  });
  it('aucune source → pas de pouls', () => {
    assert.equal(pouls([], [{ id: 'a', titre: 'A', module: 'x' }], { x: 'X' }), null);
  });
  it('un signe par état', () => {
    assert.deepEqual(SIGNE, { ok: '✓', erreur: '!', jamais: '✗' });
  });
});

describe('pouls : groupes', () => {
  const onglets: Onglets = [
    { id: 'city', titre: 'City', module: 'city' },
    { id: 'planches', titre: 'Planches', module: 'planches' },
    { id: 'aujourdhui', titre: "Aujourd'hui", module: 'tickets' },
    { id: 'tickets', titre: 'Tickets', module: 'tickets' },
    { id: 'demo', titre: 'Démo', module: 'demo' },
  ];

  it("EX-004 : ordre des onglets, pas de groupe sans source, titre du manifeste", () => {
    // sources dans un autre ordre que les onglets, aucune de `planches`
    const sources = [...lot('demo', ['ok']), ...lot('tickets', ['ok', 'erreur']), ...lot('city', ['ok'])];
    const p = pouls(sources, onglets, { tickets: 'Mes tickets' })!;
    assert.deepEqual(p.groupes.map((g) => [g.module, g.titre, g.sources.length]), [
      ['city', 'City', 1],
      ['tickets', 'Mes tickets', 2],
      ['demo', 'Démo', 1],
    ]);
  });
  it("dans un groupe, les sources gardent l'ordre de déclaration", () => {
    const p = pouls([src('tickets.b', 'ok'), src('city.a', 'ok'), src('tickets.a', 'ok')], onglets, {})!;
    assert.deepEqual(p.groupes.find((g) => g.module === 'tickets')!.sources.map((s) => s.nom), ['tickets.b', 'tickets.a']);
  });
  it('un module à deux onglets sans titre est titré par son nom', () => {
    const p = pouls(lot('tickets', ['ok']), onglets, {})!;
    assert.equal(p.groupes[0]!.titre, 'tickets');
  });
  it('un module sans onglet passe en fin, par nom', () => {
    const sources = [...lot('zeta', ['ok']), ...lot('alpha', ['ok']), ...lot('city', ['ok'])];
    const p = pouls(sources, onglets, {})!;
    assert.deepEqual(p.groupes.map((g) => [g.module, g.titre]), [['city', 'City'], ['alpha', 'alpha'], ['zeta', 'zeta']]);
  });
  it('la clé du module est le préfixe avant le premier point', () => {
    const p = pouls([src('demo.flux.v2', 'ok')], [], {})!;
    assert.equal(p.groupes[0]!.module, 'demo');
  });
});

describe("pouls : texte d'une ligne", () => {
  const a = new Date(2026, 9, 21, 6, 20).getTime(); // 06:20 en heure locale, indépendant du fuseau

  it('EX-006 : erreur avec heure gardée et message', () => {
    const s = src('demo.flux', 'erreur', { libelle: 'Flux', a, erreur: 'délai dépassé' });
    assert.equal(etatLigne(s, age), 'en erreur, données de 06:20 gardées — délai dépassé');
  });
  it('erreur sans heure ni message', () => {
    assert.equal(etatLigne(src('x.y', 'erreur'), age), 'en erreur');
  });
  it('jamais, avec et sans message', () => {
    assert.equal(etatLigne(src('x.y', 'jamais'), age), 'jamais répondu');
    assert.equal(etatLigne(src('x.y', 'jamais', { erreur: 'refusé' }), age), 'jamais répondu — refusé');
  });
  it("ok : l'âge injecté, ou « à jour » sans horodatage", () => {
    assert.equal(etatLigne(src('x.y', 'ok', { a }), age), `âge ${a}`);
    assert.equal(etatLigne(src('x.y', 'ok'), age), 'à jour');
  });
});

describe('pouls : onglet caché', () => {
  it('ne change ni le titre ni le rang de son module', () => {
    const sources = [src('maire.a', 'ok'), src('city.a', 'ok')];
    const onglets: Onglets = [
      { id: 'city', titre: 'City', module: 'city' },
      { id: 'maire', titre: 'Maire', module: 'maire' },
      { id: 'maire-vue', titre: 'Vue', module: 'maire', cache: true },
    ];
    const p = pouls(sources, onglets, {})!;
    assert.deepEqual(p.groupes.map((g) => [g.module, g.titre]), [['city', 'City'], ['maire', 'Maire']]);
    // le seul onglet d'un module est caché : le module n'a plus d'onglet, il prend le nom du module
    const seul = pouls([src('x.a', 'ok')], [{ id: 'x-vue', titre: 'Vue', module: 'x', cache: true }], {})!;
    assert.deepEqual(seul.groupes.map((g) => g.titre), ['x']);
  });
});

describe('pouls : « en rafraîchissement » (#111)', () => {
  const a = new Date(2026, 9, 21, 6, 20).getTime();

  it('la source en rafraîchissement n’est pas comptée « à jour » ; la couleur reste celle de l’état', () => {
    const sources = [src('x.a', 'ok'), src('x.b', 'ok', { a, rafraichit: true }), src('x.c', 'ok')];
    const p = pouls(sources, [], {})!;
    assert.deepEqual([p.n, p.m, p.etat], [2, 3, 'ok']);
    assert.equal(SIGNE.ok, '✓');
  });

  it('sans le champ, le compte est celui d’avant', () => {
    assert.deepEqual([pouls(lot('x', ['ok', 'ok']), [], {})!.n], [2]);
  });

  it('le texte de la ligne dit le mot, avec l’heure des données gardées si elle existe', () => {
    assert.equal(etatLigne(src('x.y', 'ok', { a, rafraichit: true }), age), 'en rafraîchissement (données de 06:20)');
    assert.equal(etatLigne(src('x.y', 'jamais', { rafraichit: true }), age), 'en rafraîchissement');
    assert.equal(etatLigne(src('x.y', 'erreur', { a, erreur: 'refusé', rafraichit: true }), age), 'en rafraîchissement (données de 06:20)');
    assert.equal(etatLigne(src('x.y', 'ok', { a }), age), `âge ${a}`, 'sans le champ : inchangé');
  });
});
