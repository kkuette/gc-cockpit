// Tests de la disposition radiale du graphe de la city : déterminisme (mêmes positions quel que soit l'ordre
// et quels que soient les états), non-recouvrement des boîtes englobantes (12 rigs × 60 agents, un rig à
// 20 agents, un agent avec bead et 5 contributions), bandes radiales, troncature. Fixtures factices.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { disposer, ID_MAIRE, idRig, nomCourt, TAILLES, tronquer, type Disposition, type Structure } from '../web/disposition.ts';

type Session = { id: string; rig: string | null; active_bead?: string | null; activity?: string | null; state?: string };
const charge = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'charge-12x60.json'), 'utf8')) as {
  status: { rig_details: { name: string }[] };
  sessions: Session[];
};

// Structure tirée des sessions de la fixture (le maire, sans rig, est le centre et n'y figure pas) ; l'état n'y entre jamais.
function structureDe(sessions: Session[], contributions = 0): Structure {
  const agents = sessions.filter((s) => s.rig).map((s) => ({ id: s.id, rig: s.rig as string }));
  const satellites: Structure['satellites'] = [];
  for (const s of sessions) {
    if (!s.rig) continue;
    if (s.active_bead) satellites.push({ id: `bead:${s.active_bead}`, parent: s.id, genre: 'bead' });
    for (let k = 0; k < contributions; k++) satellites.push({ id: `mod:${s.id}:${k}`, parent: s.id, genre: 'contribution' });
  }
  return { rigs: charge.status.rig_details.map((r) => r.name), agents, satellites };
}

// Boîtes englobantes des nœuds posés : aucun couple ne doit se recouvrir (les bords qui se touchent sont admis).
function recouvrements(d: Disposition): string[] {
  const ids = Object.keys(d.positions).sort();
  const boite = (id: string) => {
    const p = d.positions[id];
    const { l, h } = TAILLES[p.genre];
    return { x0: p.x - l / 2, x1: p.x + l / 2, y0: p.y - h / 2, y1: p.y + h / 2 };
  };
  const trouves: string[] = [];
  for (let i = 0; i < ids.length; i++) {
    const a = boite(ids[i]);
    for (let j = i + 1; j < ids.length; j++) {
      const b = boite(ids[j]);
      if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) trouves.push(`${ids[i]} / ${ids[j]}`);
    }
  }
  return trouves;
}

const distance = (d: Disposition, id: string) => Math.hypot(d.positions[id].x, d.positions[id].y);
const melange = <T>(l: T[]): T[] => l.map((x, i) => [x, (i * 7919) % 101] as const).sort((a, b) => b[1] - a[1] || 0).map((x) => x[0]);

describe('déterminisme (EX-004, BR-008)', () => {
  const s = structureDe(charge.sessions, 2);

  it('mêmes positions sur deux appels et sur des listes permutées', () => {
    const a = disposer(s);
    assert.deepEqual(disposer(s), a);
    const permutee: Structure = { rigs: [...s.rigs].reverse(), agents: melange(s.agents), satellites: [...s.satellites].reverse() };
    assert.deepEqual(disposer(permutee), a);
  });

  it('mêmes positions quand seuls les états changent', () => {
    const autres = charge.sessions.map((x) => ({ ...x, activity: x.activity === 'in-turn' ? 'idle' : 'in-turn', state: 'asleep' }));
    assert.deepEqual(disposer(structureDe(autres, 2)), disposer(s));
  });

  it('chaque nœud a une position finie, le maire est au centre, tous les ids de la structure sont placés', () => {
    const d = disposer(s);
    assert.deepEqual(d.positions[ID_MAIRE], { x: 0, y: 0, genre: 'maire' });
    const attendus = [ID_MAIRE, ...s.rigs.map(idRig), ...s.agents.map((a) => a.id), ...s.satellites.map((x) => x.id)];
    assert.deepEqual(Object.keys(d.positions).sort(), attendus.sort());
    for (const p of Object.values(d.positions)) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  });

  it('un agent de plus dans un rig peu chargé ne déplace que ses voisins de secteur : les rayons restent ceux de la charge maximale', () => {
    const base = disposer(structureDe(charge.sessions));
    const plus = structureDe([...charge.sessions, { id: 'ses-extra', rig: 'rig-02', active_bead: null }]);
    const d = disposer(plus);
    // rig-02 n'est pas le plus chargé : les rayons, fixés par la charge maximale (rig-01), ne bougent pas.
    const dansRig02 = new Set(charge.sessions.filter((x) => x.rig === 'rig-02').flatMap((x) => [x.id, `bead:${x.active_bead}`]));
    for (const id of Object.keys(base.positions).filter((i) => !dansRig02.has(i))) assert.deepEqual(d.positions[id], base.positions[id], id);
  });
});

describe('non-recouvrement (BR-009, EX-004)', () => {
  it('12 rigs × 60 agents, un bead par agent', () => {
    const d = disposer(structureDe(charge.sessions));
    assert.equal(Object.values(d.positions).filter((p) => p.genre === 'agent').length, 60);
    assert.deepEqual(recouvrements(d), []);
  });

  it('12 rigs × 60 agents, avec deux contributions par agent', () => {
    assert.deepEqual(recouvrements(disposer(structureDe(charge.sessions, 2))), []);
  });

  it('un rig à 20 agents (plusieurs anneaux), beads et contributions', () => {
    const sessions: Session[] = Array.from({ length: 20 }, (_, i) => ({ id: `a-${String(i).padStart(2, '0')}`, rig: 'rig-x', active_bead: i % 2 ? `b-${i}` : null }));
    const s = structureDe(sessions, 1);
    s.rigs = ['rig-x'];
    const d = disposer(s);
    assert.deepEqual(recouvrements(d), []);
    // R-3 : bandes distinctes, toutes les positions d'agents plus proches du centre que tout bead, puis toute contribution.
    const rayons = (g: string) => Object.entries(d.positions).filter(([, p]) => p.genre === g).map(([id]) => distance(d, id));
    assert.ok(Math.max(...rayons('agent')) < Math.min(...rayons('bead')));
    assert.ok(Math.max(...rayons('bead')) < Math.min(...rayons('contribution')));
  });

  it('un agent, son bead et 5 contributions (R-2)', () => {
    const s: Structure = {
      rigs: ['rig-1'],
      agents: [{ id: 'a-1', rig: 'rig-1' }],
      satellites: [
        { id: 'bead-1', parent: 'a-1', genre: 'bead' },
        ...Array.from({ length: 5 }, (_, i) => ({ id: `mod:${i}`, parent: 'a-1', genre: 'contribution' as const })),
      ],
    };
    const d = disposer(s);
    assert.equal(Object.keys(d.positions).length, 1 + 1 + 1 + 1 + 5);
    assert.deepEqual(recouvrements(d), []);
    const pts = Object.entries(d.positions).filter(([, p]) => p.genre === 'contribution').map(([, p]) => `${p.x},${p.y}`);
    assert.equal(new Set(pts).size, 5);
  });

  it('cas limites : aucun rig, un rig, deux rigs, trois rigs sans agent, rig contribué sans agent', () => {
    assert.deepEqual(Object.keys(disposer({ rigs: [], agents: [], satellites: [] }).positions), [ID_MAIRE]);
    for (const n of [1, 2, 3, 5]) {
      const rigs = Array.from({ length: n }, (_, i) => `r${i}`);
      const agents = rigs.flatMap((r) => Array.from({ length: 7 }, (_, k) => ({ id: `${r}-a${k}`, rig: r })));
      const satellites = [
        ...agents.map((a) => ({ id: `b-${a.id}`, parent: a.id, genre: 'bead' as const })),
        ...rigs.map((r) => ({ id: `m-${r}`, parent: idRig(r), genre: 'contribution' as const })),
      ];
      assert.deepEqual(recouvrements(disposer({ rigs, agents, satellites })), [], `${n} rigs`);
      assert.deepEqual(recouvrements(disposer({ rigs, agents: [], satellites: [] })), [], `${n} rigs vides`);
    }
  });

  it('un agent d\'un rig non déclaré crée son secteur ; un satellite au parent inconnu est écarté ; un id doublé compte une fois', () => {
    const d = disposer({
      rigs: ['rig-1'],
      agents: [{ id: 'a-1', rig: 'rig-2' }, { id: 'a-1', rig: 'rig-2' }],
      satellites: [
        { id: 'fantome', parent: 'inconnu', genre: 'contribution' },
        { id: 's', parent: 'a-1', genre: 'bead' },
        { id: 's', parent: 'a-1', genre: 'contribution' },
        { id: 'a-1', parent: 'a-1', genre: 'bead' },
      ],
    });
    assert.deepEqual(Object.keys(d.positions).sort(), [ID_MAIRE, 'a-1', 'rig:rig-1', 'rig:rig-2', 's'].sort());
    assert.equal(d.positions['a-1'].genre, 'agent');
    assert.equal(d.positions.s.genre, 'bead');
  });
});

describe('vue et taille', () => {
  it('le viewBox contient la boîte de chaque nœud avec une marge', () => {
    const d = disposer(structureDe(charge.sessions, 1));
    const { x, y, largeur, hauteur } = d.viewBox;
    for (const p of Object.values(d.positions)) {
      const { l, h } = TAILLES[p.genre];
      assert.ok(p.x - l / 2 > x && p.x + l / 2 < x + largeur && p.y - h / 2 > y && p.y + h / 2 < y + hauteur);
    }
  });

  it('la taille grandit avec la charge sans jamais se recouvrir', () => {
    const tailles = [5, 20, 60].map((n) => {
      const sessions: Session[] = Array.from({ length: n }, (_, i) => ({ id: `a-${String(i).padStart(3, '0')}`, rig: `rig-${i % 4}`, active_bead: `b-${i}` }));
      const s = structureDe(sessions);
      s.rigs = ['rig-0', 'rig-1', 'rig-2', 'rig-3'];
      const d = disposer(s);
      assert.deepEqual(recouvrements(d), [], `${n} agents`);
      return d.viewBox.largeur;
    });
    assert.ok(tailles[0] <= tailles[1] && tailles[1] <= tailles[2]);
  });
});

describe('nomCourt (#33)', () => {
  it('le rôle seul, sans rig ni pack ; un nom simple inchangé', () => {
    assert.equal(nomCourt('atelier/superpowers.implementer'), 'implementer');
    assert.equal(nomCourt('atelier/core.control-dispatcher'), 'control-dispatcher');
    assert.equal(nomCourt('atelier/relais'), 'relais');
    assert.equal(nomCourt('mayor'), 'mayor');
    assert.equal(nomCourt('atelier/'), 'atelier/'); // rien après le séparateur : le nom tel quel
  });
});

describe('tronquer', () => {
  it('texte court intact, long coupé avec une ellipse dans la limite, points de code entiers', () => {
    assert.equal(tronquer('court', 10), 'court');
    assert.equal(tronquer('exactement10', 12), 'exactement10');
    assert.equal(tronquer('un titre beaucoup trop long', 10), 'un titre …');
    assert.equal(Array.from(tronquer('un titre beaucoup trop long', 10)).length, 10);
    assert.equal(tronquer('😀😀😀😀😀', 3), '😀😀…');
    assert.equal(tronquer('abc', 0), '');
    assert.equal(tronquer('', 5), '');
  });
});
