// Tests du pont graphe → disposition (modules/city/web/placer.ts) : tout nœud de la structure reçoit une
// position, deux boîtes ne se recouvrent pas (enfants du centre compris), l'ordre et le filtre ne changent
// aucune position, la vue contient tout. Fixtures factices partagées.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { vueCity } from '../serveur.ts';
import { TAILLES } from '../web/disposition.ts';
import { construire, type VueGraphe } from '../web/graphe.ts';
import { genreDe, placer, type Placement } from '../web/placer.ts';

type Fixture = { status: Record<string, unknown>; sessions: Record<string, unknown>[]; beads: Record<string, unknown>[]; mail: Record<string, unknown>[] };
const vue = (nom: string) => {
  const f = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', nom), 'utf8')) as Fixture;
  return vueCity(f.status, f.sessions, f.beads, f.mail) as unknown as VueGraphe;
};
const boite = (p: Placement, id: string) => {
  const { l, h } = TAILLES[genreDe(id)];
  const { x, y } = p.positions[id];
  return { x0: x - l / 2, x1: x + l / 2, y0: y - h / 2, y1: y + h / 2 };
};
function verifier(structure: { id: string; parent?: string }[], p: Placement) {
  const ids = structure.map((s) => s.id);
  for (const id of ids) assert.ok(p.positions[id], `position de ${id}`);
  const v = p.viewBox;
  for (const id of ids) {
    const b = boite(p, id);
    assert.ok(b.x0 >= v.x && b.x1 <= v.x + v.largeur && b.y0 >= v.y && b.y1 <= v.y + v.hauteur, `${id} dans la vue`);
  }
  const trouves: string[] = [];
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const a = boite(p, ids[i]);
      const b = boite(p, ids[j]);
      if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) trouves.push(`${ids[i]} / ${ids[j]}`);
    }
  assert.deepEqual(trouves, []);
}

describe('placer (BR-008, BR-009)', () => {
  for (const nom of ['petite.json', 'charge-12x60.json']) {
    const g = construire(vue(nom), []);
    const p = placer(g.structure);
    it(`${nom} : tout est placé, sans recouvrement, dans la vue`, () => verifier(g.structure, p));
    it(`${nom} : l'ordre d'entrée ne change aucune position`, () => {
      assert.deepEqual(placer([...g.structure].reverse()), p);
    });
    it(`${nom} : le filtre « actifs seulement » ne déplace rien`, () => {
      const f = construire(vue(nom), [], { actifsSeulement: true });
      assert.ok(f.noeuds.length < g.noeuds.length || nom === 'petite.json');
      assert.deepEqual(placer(f.structure), p);
    });
  }

  it('enfants du centre : rangés sous le graphe, sans recouvrement, la vue s’étend', () => {
    const structure = [
      { id: 'centre' },
      { id: 'rig:a' },
      { id: 'agent:s1', parent: 'rig:a' },
      { id: 'secteur-city' },
      { id: 'agent:s2', parent: 'secteur-city' },
      ...Array.from({ length: 8 }, (_, k) => ({ id: `mod:j${k}` })), // parent absent = le centre
      { id: 'bead:m' },
    ];
    const base = placer(structure.filter((s) => !s.id.startsWith('mod:') && s.id !== 'bead:m'));
    const p = placer(structure);
    verifier(structure, p);
    assert.ok(p.viewBox.hauteur > base.viewBox.hauteur);
    for (const id of ['centre', 'rig:a', 'agent:s1', 'secteur-city', 'agent:s2']) assert.deepEqual(p.positions[id], base.positions[id]);
    const bas = Math.max(...['rig:a', 'agent:s1', 'agent:s2', 'secteur-city'].map((id) => boite(p, id).y1));
    for (const id of ['bead:m', 'mod:j0', 'mod:j7']) assert.ok(boite(p, id).y0 > bas, `${id} sous le graphe`);
  });

  it('structure vide ou sans rig : le centre seul', () => {
    verifier([{ id: 'centre' }], placer([{ id: 'centre' }]));
    assert.deepEqual(Object.keys(placer([]).positions), ['centre']);
  });
});
