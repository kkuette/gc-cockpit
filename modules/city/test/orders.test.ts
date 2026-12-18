// Tests du calcul pur des orders (modules/city/orders.ts) : classement, rôles, reconnaissance et attribution
// des prises, fusion sur 24 h, vue publiée sans `exec`. Données factices.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attribuer, compilerPrise, enAttente, famille, fusionner, PRISE_DEFAUT, reconnaitre, role, tableRoles, TABLE_ROLES, vueOrders, type Prise } from '../orders.ts';

const T0 = Date.parse('2026-01-02T10:00:00Z');
const il = (s: number) => new Date(T0 + s * 1000).toISOString();
const prise = (bead: string, s: number, extra: Partial<Prise> = {}): Prise => ({ bead, ref: 'depot#1', titre: 'un titre', a: T0 + s * 1000, statut: 'closed', ferme_a: null, ...extra });

test('famille : $PACK_DIR et commande gc = pack, le reste = city, exec absent sans erreur', () => {
  assert.equal(famille({ name: 'a', exec: '$PACK_DIR/assets/a.sh' }), 'pack');
  assert.equal(famille({ name: 'a', exec: '  ${PACK_DIR}/a.sh' }), 'pack');
  assert.equal(famille({ name: 'a', exec: 'gc order sweep' }), 'pack');
  assert.equal(famille({ name: 'a', exec: 'gcc build' }), 'city');
  assert.equal(famille({ name: 'a', exec: 'python3 a.py' }), 'city');
  assert.equal(famille({ name: 'a' }), 'city');
  assert.equal(famille({ name: 'a', exec: 42 }), 'city');
});

test('EX-011 famille : un exec en chemin absolu est de la city', () => {
  assert.equal(famille({ name: 'a', exec: '/opt/factice/a.py' }), 'city');
});

test('famille : orders_city force un order « gc … » dans la city, par nom ou nom complet', () => {
  assert.equal(famille({ name: 'a', scoped_name: 'rig/a', exec: 'gc x' }, ['a']), 'city');
  assert.equal(famille({ name: 'a', scoped_name: 'rig/a', exec: 'gc x' }, ['rig/a']), 'city');
  assert.equal(famille({ name: 'a', exec: 'gc x' }, ['b']), 'pack');
});

test('EX-005 role : un déclencheur event passe avant la table', () => {
  assert.equal(role({ name: 'dolt-health', trigger: 'event' }, TABLE_ROLES), 'evenement');
});

test('role : nom connu, nom complet, nom absent = autres, noms hérités du prototype ignorés', () => {
  assert.equal(role({ name: 'dolt-health', trigger: 'cooldown' }, TABLE_ROLES), 'sante');
  assert.equal(role({ name: 'x', scoped_name: 'reaper', trigger: 'cooldown' }, TABLE_ROLES), 'menage');
  assert.equal(role({ name: 'inconnu', trigger: 'cooldown' }, TABLE_ROLES), 'autres');
  assert.equal(role({ name: 'constructor', trigger: 'cooldown' }, TABLE_ROLES), 'autres');
});

test('TABLE_ROLES : 21 orders du pack, que des rôles connus', () => {
  assert.equal(Object.keys(TABLE_ROLES).length, 21);
  assert.deepEqual([...new Set(Object.values(TABLE_ROLES))].sort(), ['base', 'evenement', 'menage', 'sante']);
});

test('tableRoles : orders_roles ajoute et corrige, valeur invalide ignorée, table du code intacte', () => {
  const t = tableRoles({ inconnu: 'base', 'dolt-health': 'menage', mauvais: 'nimporte', autre: 3 });
  assert.equal(t.inconnu, 'base');
  assert.equal(t['dolt-health'], 'menage');
  assert.equal('mauvais' in t, false);
  assert.equal('autre' in t, false);
  assert.equal(TABLE_ROLES['dolt-health'], 'sante');
  assert.deepEqual(tableRoles(null), TABLE_ROLES);
  assert.deepEqual(tableRoles(['x']), TABLE_ROLES);
});

test('compilerPrise : défaut (aussi sans argument), expression invalide, expression sans deux groupes', () => {
  const re = compilerPrise(PRISE_DEFAUT);
  assert.deepEqual(re.exec('depot#12 : Un titre — prise en charge automatique')?.slice(1), ['depot#12', 'Un titre']);
  assert.equal(compilerPrise().source, re.source);
  for (const mauvais of ['(', '^(a)$', '^a b$', 42, null]) {
    assert.throws(
      () => compilerPrise(mauvais),
      (e: Error) => e.message === 'city.prise : expression invalide',
    );
  }
});

test('compilerPrise : le message ne cite pas l’expression', () => {
  assert.throws(
    () => compilerPrise('(secret'),
    (e: Error) => !e.message.includes('secret'),
  );
});

test('reconnaitre : groupes 1 et 2, statut, fermeture ; titre de plus de 300 caractères ignoré', () => {
  const re = compilerPrise();
  const b = { id: 'b1', title: 'depot#7 : Corriger — prise en charge automatique', created_at: il(0), status: 'closed', closed_at: il(60) };
  assert.deepEqual(reconnaitre(b, re), { bead: 'b1', ref: 'depot#7', titre: 'Corriger', a: T0, statut: 'closed', ferme_a: T0 + 60_000 });
  assert.equal(reconnaitre({ ...b, status: 'in_progress', closed_at: il(60) }, re)?.ferme_a, null);
  assert.equal(reconnaitre({ ...b, status: 'blocked' }, re)?.statut, 'open');
  const long = { ...b, title: `depot#7 : ${'x'.repeat(300)} — prise en charge automatique` };
  assert.equal(reconnaitre(long, re), null);
  assert.equal(reconnaitre({ ...b, title: 'order:dolt-health' }, re), null);
  assert.equal(reconnaitre({ ...b, created_at: 'hier' }, re), null);
  assert.equal(reconnaitre({ ...b, id: undefined }, re), null);
  assert.equal(reconnaitre({ ...b, title: undefined }, re), null);
});

test('EX-004 attribuer : un passage 16 s avant la prise lui est attribué', () => {
  const passages = new Map([['ordre-a', [T0 - 16_000]]]);
  assert.equal(attribuer(prise('b', 0), passages), 'ordre-a');
});

test('EX-010 attribuer : un passage 121 s avant, ou après la prise, ne l’explique pas', () => {
  assert.equal(attribuer(prise('b', 0), new Map([['ordre-a', [T0 - 121_000]]])), null);
  assert.equal(attribuer(prise('b', 0), new Map([['ordre-a', [T0 + 1000]]])), null);
  assert.equal(attribuer(prise('b', 0), new Map([['ordre-a', [T0 - 120_000]]])), 'ordre-a');
  assert.equal(attribuer(prise('b', 0), new Map()), null);
});

test('attribuer : le passage le plus proche l’emporte, égalité = nom alphabétique', () => {
  const p = prise('b', 0);
  assert.equal(attribuer(p, new Map([['a', [T0 - 60_000]], ['b', [T0 - 10_000]]])), 'b');
  assert.equal(attribuer(p, new Map([['zeta', [T0 - 10_000]], ['alpha', [T0 - 10_000]], ['milieu', [T0 - 10_000]]])), 'alpha');
});

test('EX-010 enAttente : une prise de moins de 120 s est à retenter, une plus vieille non', () => {
  assert.equal(enAttente(prise('b', 0), T0 + 90_000), true);
  assert.equal(enAttente(prise('b', 0), T0 + 121_000), false);
});

test('fusionner : la lecture récente remplace l’ancienne, l’order attribué est gardé, coupe à 24 h, récent d’abord', () => {
  const maintenant = T0 + 25 * 3_600_000;
  const gardees = [prise('vieille', 0), prise('milieu', 3600, { statut: 'in_progress', order: 'ordre-a' }), prise('recente', 3 * 3600)];
  const vues = [prise('milieu', 3600, { statut: 'closed', ferme_a: T0 + 7_200_000 }), prise('neuve', 20 * 3600)];
  const r = fusionner(gardees, vues, maintenant);
  assert.deepEqual(r.map((p) => p.bead), ['neuve', 'recente', 'milieu']);
  const milieu = r.find((p) => p.bead === 'milieu');
  assert.equal(milieu?.statut, 'closed');
  assert.equal(milieu?.order, 'ordre-a');
  assert.equal('order' in r[0], false);
});

const ordreCity = { name: 'ordre-a', scoped_name: 'ordre-a', description: 'desc', type: 'exec', trigger: 'cooldown', interval: '5m', enabled: true, exec: '/opt/factice/secret.py', gate: 'cooldown', timeout_ms: 300000, capture_output: true };
const ordrePack = (nom: string, extra: Record<string, unknown> = {}) => ({ name: nom, scoped_name: nom, trigger: 'cooldown', interval: '30s', enabled: true, exec: '$PACK_DIR/assets/secret.sh', ...extra });

test('EX-011 vueOrders : ni exec, ni gate, ni timeout, ni capture, ni chemin dans la trame', () => {
  const v = vueOrders([ordreCity, ordrePack('dolt-health')], [], [prise('b', 0)], { historiques: new Map([['ordre-a', [T0 - 5000]]]) });
  const json = JSON.stringify(v);
  for (const interdit of ['exec', 'gate', 'timeout_ms', 'capture_output', 'secret', '/opt/', 'PACK_DIR']) assert.equal(json.includes(interdit), false, interdit);
});

test('vueOrders : champs publiés, check joint, role seulement pour le pack, historique null pour le pack', () => {
  const check = [
    { name: 'ordre-a', scoped_name: 'ordre-a', due: true, last_run: il(-300), last_run_outcome: 'failed: x', reason: 'texte libre' },
    { name: 'dolt-health', scoped_name: 'dolt-health', due: false, last_run_outcome: 'success' },
  ];
  const v = vueOrders([ordrePack('dolt-health'), ordreCity], check, [], { historiques: new Map([['ordre-a', []]]) });
  assert.deepEqual(v.orders.map((o) => o.nom), ['ordre-a', 'dolt-health'], 'city d’abord');
  const [c, p] = v.orders;
  assert.deepEqual(c, { nom: 'ordre-a', scoped: 'ordre-a', description: 'desc', famille: 'city', projet: null, trigger: 'cooldown', interval: '5m', enabled: true, due: true, last_run: il(-300), outcome: 'failed: x', historique: 'ok', prises: [], n_prises: 0 });
  assert.equal(p.role, 'sante');
  assert.equal(p.historique, null);
  assert.equal('last_run' in p, false);
  assert.equal(JSON.stringify(v).includes('texte libre'), false, 'reason jamais publié');
  assert.equal(v.controle, true);
});

test('vueOrders : historique illisible = indisponible, controle faux relayé, désactivé conservé', () => {
  const v = vueOrders([{ ...ordreCity, enabled: false }], [], [], { historiques: new Map([['ordre-a', null]]), controle: false });
  assert.equal(v.orders[0].historique, 'indisponible');
  assert.equal(v.orders[0].enabled, false);
  assert.equal(v.controle, false);
});

test('vueOrders : on d’un order sur événement ; textes coupés', () => {
  const v = vueOrders([ordrePack('x', { trigger: 'event', interval: undefined, on: 'bead.closed', description: 'd'.repeat(900), name: 'n'.repeat(400), scoped_name: undefined })], [], []);
  assert.equal(v.orders[0].on, 'bead.closed');
  assert.equal('interval' in v.orders[0], false);
  assert.equal(v.orders[0].description.length, 500);
  assert.equal(v.orders[0].nom.length, 200);
  assert.equal(v.orders[0].role, 'evenement');
});

test('vueOrders : 25 prises → 20 gardées (récentes d’abord), n_prises à 25 ; prise sans passage écartée', () => {
  const prises = Array.from({ length: 25 }, (_, i) => prise(`b${i}`, i * 60));
  const v = vueOrders([ordreCity], [], [...prises, prise('orpheline', 5000)], { historiques: new Map([['ordre-a', [T0 - 1000]]]) });
  // Seules les prises dans les 120 s après le passage (b0, b1) s'attribuent par le calcul ; les autres portent leur order.
  assert.equal(v.orders[0].n_prises, 2);
  const attribuees = prises.map((p) => ({ ...p, order: 'ordre-a' }));
  const w = vueOrders([ordreCity], [], attribuees, { historiques: new Map([['ordre-a', [T0 - 1000]]]) });
  assert.equal(w.orders[0].n_prises, 25);
  assert.equal(w.orders[0].prises.length, 20);
  assert.equal(w.orders[0].prises[0].bead, 'b24');
});

test('vueOrders : une prise attribuée à un order du pack n’est pas montrée', () => {
  const v = vueOrders([ordrePack('dolt-health')], [], [prise('b', 0, { order: 'dolt-health' })]);
  assert.equal(v.orders[0].n_prises, 0);
});

test('vueOrders : plafond de 100 orders, city d’abord, trame sous 64 Kio', () => {
  const orders = [...Array.from({ length: 150 }, (_, i) => ordrePack(`pack-${String(i).padStart(3, '0')}`)), ordreCity];
  const v = vueOrders(orders, [], []);
  assert.equal(v.orders.length, 100);
  assert.equal(v.orders[0].nom, 'ordre-a');
  assert.ok(JSON.stringify(v).length < 64 * 1024);
});
