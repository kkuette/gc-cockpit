// Tests de la correspondance données → graphe (modules/city/web/graphe.ts), sur les fixtures
// factices partagées : états des agents, rig endormi et filtre, bead et ticket lus dans le titre,
// agent sur une étape de workflow, contributions d'autres modules, survol sans données.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { GrapheAgrege } from '../../../serveur/src/protocole.ts';
import { vueCity } from '../serveur.ts';
import { construire, ticket, type Graphe, type VueGraphe } from '../web/graphe.ts';

type Fixture = { status: Record<string, unknown>; sessions: Record<string, unknown>[]; beads: Record<string, unknown>[]; mail: Record<string, unknown>[] };
const fixture = (nom: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', nom), 'utf8')) as Fixture;
const vue = (f: Fixture) => vueCity(f.status, f.sessions, f.beads, f.mail) as unknown as VueGraphe;
const petite = () => vue(fixture('petite.json'));
const noeud = (g: Graphe, id: string) => g.noeuds.find((n) => n.id === id);
const ids = (g: Graphe) => g.noeuds.map((n) => n.id);

describe('états (EX-001, AC-001)', () => {
  const g = construire(petite(), []);
  it('en tour = actif, plein qui pulse', () => {
    const n = noeud(g, 'agent:ses-01');
    assert.deepEqual([n?.etat, n?.libelleEtat, n?.forme], ['travaille', 'actif', 'plein-pulse']);
  });
  it('hors tour sans bead = inactif, cercle creux', () => {
    const n = noeud(g, 'agent:ses-02');
    assert.deepEqual([n?.etat, n?.libelleEtat, n?.forme], ['inactif', 'inactif', 'cercle']);
  });
  it('hors tour avec un bead = attend, plein marqué', () => {
    const n = noeud(g, 'agent:ses-03');
    assert.deepEqual([n?.etat, n?.libelleEtat, n?.forme], ['attend', 'attend', 'plein-marque']);
  });
  it('rig endormi : libellé et forme grisée ; rig actif sans état', () => {
    assert.deepEqual([noeud(g, 'rig:rig-02')?.etat, noeud(g, 'rig:rig-02')?.libelleEtat, noeud(g, 'rig:rig-02')?.forme], ['endormi', 'endormi', 'grise']);
    assert.equal(noeud(g, 'rig:rig-01')?.etat, undefined);
  });
  it('tout nœud d’état porte un libellé et une forme', () => {
    for (const n of g.noeuds.filter((x) => x.etat)) assert.ok(n.libelleEtat && n.forme, n.id);
  });
});

describe('maire, centre et secteurs', () => {
  it('le maire est au centre, avec son état ; les sessions fermées n’y sont pas', () => {
    const g = construire(petite(), []);
    assert.equal(noeud(g, 'centre')?.genre, 'centre');
    assert.equal(noeud(g, 'centre')?.libelle, 'maire');
    assert.equal(noeud(g, 'centre')?.etat, 'inactif');
    assert.equal(noeud(g, 'agent:ses-00'), undefined);
    assert.equal(noeud(g, 'agent:ses-06'), undefined);
    assert.equal(noeud(g, 'agent:ses-01')?.parent, 'rig:rig-01');
  });
  it('sans maire : centre neutre nommé d’après la city ; session sans rig = secteur city ; rig vu seulement dans les sessions', () => {
    const v: VueGraphe = {
      city: 'ville-factice',
      sessions: [
        { id: 's1', title: 'a', rig: null },
        { id: 's2', title: 'b', rig: 'rig-x', activity: 'in-turn' },
      ],
      beads: [],
    };
    const g = construire(v, []);
    assert.equal(noeud(g, 'centre')?.libelle, 'ville-factice');
    assert.equal(noeud(g, 'centre')?.etat, undefined);
    assert.equal(noeud(g, 'agent:s1')?.parent, 'secteur-city');
    assert.equal(noeud(g, 'agent:s2')?.parent, 'rig:rig-x');
    assert.ok(noeud(g, 'rig:rig-x') && noeud(g, 'secteur-city'));
  });
  it('le bead du maire a le centre pour parent (pas de parent)', () => {
    const v = petite();
    v.sessions.find((s) => s.id === 'ses-00')!.active_bead = 'bd-900';
    const g = construire(v, []);
    assert.equal(noeud(g, 'bead:ses-00')?.parent, undefined);
    assert.deepEqual(g.liens.find((l) => l.vers === 'bead:ses-00'), { de: 'centre', vers: 'bead:ses-00', style: 'trait' });
  });
});

describe('bead et ticket (EX-003, AC-002)', () => {
  const g = construire(petite(), []);
  it('ticket lu dans le titre, retiré du libellé, trait plein de l’agent au bead', () => {
    const b = noeud(g, 'bead:ses-01');
    assert.equal(b?.libelle, 'module tickets : onglets');
    assert.equal(b?.ticket, '#2');
    assert.equal(b?.parent, 'agent:ses-01');
    assert.deepEqual(g.liens.find((l) => l.vers === 'bead:ses-01'), { de: 'agent:ses-01', vers: 'bead:ses-01', style: 'trait' });
  });
  it('sans « (#N) » : pas de numéro, pas d’erreur', () => {
    const b = noeud(g, 'bead:ses-03');
    assert.equal(b?.libelle, 'revue du plan sans numéro de ticket');
    assert.equal(b?.ticket, undefined);
    assert.equal('ticket' in (b?.panneau ?? {}), false);
  });
  it('ticket() : le dernier « (#N) » compte, un titre vide ou nul ne casse rien', () => {
    assert.deepEqual(ticket('a (#1) b (#22)'), { ticket: '#22', titre: 'a (#1) b' });
    assert.deepEqual(ticket('x(#7)'), { ticket: '#7', titre: 'x' });
    assert.deepEqual(ticket(null), { titre: '' });
    assert.deepEqual(ticket('pas (#) de numéro'), { titre: 'pas (#) de numéro' });
  });
  it('agent sur une étape de workflow : titre de l’étape, formule et étape au survol et au panneau (R-1)', () => {
    const n = noeud(g, 'bead:ses-04');
    assert.equal(n?.libelle, 'Implement owned work');
    assert.deepEqual(noeud(g, 'agent:ses-04')?.panneau.workflow, { etape: 'implement', formule: 'do-work', racine: 'do-work : exemple factice' });
    assert.equal(noeud(g, 'agent:ses-04')?.survol.etape, 'do-work › implement');
  });
  it('bead assigné par alias, sans active_bead : trait plein, ticket, état attend (BR-001, BR-004)', () => {
    const v = petite();
    v.sessions.find((s) => s.id === 'ses-02')!.active_bead = null;
    v.beads.push({ id: 'bd-alias', title: 'tâche par alias (#9)', assignee: 'rig-01/agent-02' });
    const h = construire(v, []);
    assert.equal(noeud(h, 'agent:ses-02')?.etat, 'attend');
    assert.equal(noeud(h, 'bead:ses-02')?.libelle, 'tâche par alias');
    assert.equal(noeud(h, 'bead:ses-02')?.ticket, '#9');
    assert.deepEqual(h.liens.find((l) => l.vers === 'bead:ses-02'), { de: 'agent:ses-02', vers: 'bead:ses-02', style: 'trait' });
  });
  it('bead assigné + étape active : l’étape reste au survol et au panneau (BR-006)', () => {
    const v = petite();
    v.sessions.find((s) => s.id === 'ses-01')!.active_bead = 'st-1';
    const h = construire(v, []);
    assert.deepEqual(noeud(h, 'agent:ses-01')?.panneau.workflow, { etape: 'implement', formule: 'do-work', racine: 'do-work : exemple factice' });
    assert.equal(noeud(h, 'agent:ses-01')?.survol.etape, 'do-work › implement');
    assert.equal(noeud(h, 'bead:ses-01')?.libelle, 'module tickets : onglets');
  });
  it('bead actif inconnu des listes : l’id seul fait le libellé', () => {
    const v = petite();
    v.sessions.find((s) => s.id === 'ses-02')!.active_bead = 'bd-inconnu';
    assert.equal(noeud(construire(v, []), 'bead:ses-02')?.libelle, 'bd-inconnu');
  });
});

describe('survol et panneau (BR-006, BR-007)', () => {
  const g = construire(petite(), []);
  it('modèle, étape et dernière activité quand ils existent', () => {
    assert.deepEqual(noeud(g, 'agent:ses-01')?.survol, { modele: 'modele-a', derniere_activite: '2026-10-21T05:01:00Z' });
  });
  it('données absentes : clés absentes, rien d’inventé, jamais d’outil en cours', () => {
    assert.deepEqual(noeud(g, 'agent:ses-05')?.survol, {});
    for (const n of g.noeuds) assert.equal('outil' in n.survol, false);
  });
  it('panneau : bead, ticket et derniers mails où l’agent est expéditeur ou destinataire', () => {
    const p = noeud(g, 'agent:ses-01')?.panneau;
    assert.deepEqual(p?.bead, { id: 'bd-101', titre: 'module tickets : onglets' });
    assert.equal(p?.ticket, '#2');
    assert.deepEqual(p?.mails?.map((m) => [m.sujet, m.n]), [["point d'étape", 2]]);
    assert.deepEqual(noeud(g, 'agent:ses-02')?.panneau.mails, []);
  });
  it('au plus 5 mails au panneau', () => {
    const v = petite();
    v.mail = Array.from({ length: 8 }, (_, i) => ({ subject: `s${i}`, from: 'rig-01/agent-02', to: 'mayor', last: null, n: 1 }));
    assert.equal(noeud(construire(v, []), 'agent:ses-02')?.panneau.mails?.length, 5);
  });
});

describe('filtre « actifs seulement » (EX-002, BR-003)', () => {
  it('masque rig endormi, ses agents et les agents inactifs ; la structure complète ne bouge pas', () => {
    const v = petite();
    v.sessions.push(
      ...['ses-11', 'ses-12'].map((id) => ({ id, alias: `rig-02/${id}`, title: id, rig: 'rig-02', activity: 'in-turn' })),
    );
    const tout = construire(v, []);
    const actifs = construire(v, [], { actifsSeulement: true });
    for (const id of ['rig:rig-02', 'agent:ses-05', 'agent:ses-11', 'agent:ses-12', 'agent:ses-02']) {
      assert.ok(noeud(tout, id), id);
      assert.equal(noeud(actifs, id), undefined, id);
    }
    for (const id of ['centre', 'rig:rig-01', 'agent:ses-01', 'agent:ses-03', 'agent:ses-04', 'bead:ses-01']) assert.ok(noeud(actifs, id), id);
    assert.deepEqual(actifs.structure, tout.structure);
    assert.deepEqual(actifs.noeuds, tout.noeuds.filter((n) => ids(actifs).includes(n.id)));
    assert.ok(actifs.liens.every((l) => ids(actifs).includes(l.de) && ids(actifs).includes(l.vers)));
  });
  it('sans le filtre, rien n’est masqué', () => {
    const g = construire(petite(), []);
    assert.ok(noeud(g, 'rig:rig-02') && noeud(g, 'agent:ses-05') && noeud(g, 'agent:ses-02'));
  });
  it('ce qui est rattaché à un nœud masqué l’est aussi', () => {
    const c: GrapheAgrege = [{ module: 'm', noeuds: [{ id: 'a', libelle: 'sur rig endormi', rig: 'rig-02' }, { id: 'b', libelle: 'sur agent inactif', agent: 'ses-02' }, { id: 'c', libelle: 'sur agent actif', agent: 'ses-01' }] }];
    const actifs = construire(petite(), c, { actifsSeulement: true });
    assert.deepEqual(ids(actifs).filter((i) => i.startsWith('m:')), ['m:c']);
    assert.equal(construire(petite(), c).noeuds.filter((n) => n.genre === 'contribue').length, 3);
  });
});

describe('contributions (EX-005, BR-005, BR-010)', () => {
  const c: GrapheAgrege = [
    {
      module: 'calcul',
      noeuds: [
        { id: 'j1', libelle: 'job un', agent: 'ses-01', etat: 'travaille', detail: 'détail factice' },
        { id: 'j2', libelle: 'par alias', agent: 'rig-01/agent-02', lien: 'trait' },
        { id: 'j3', libelle: 'par nom de session', agent: 'agent-03-s' },
        { id: 'j4', libelle: 'sur un rig', rig: 'rig-01' },
        { id: 'inconnu', libelle: 'agent inconnu', agent: 'ses-999' },
        { id: 'inconnu2', libelle: 'rig inconnu', rig: 'rig-999' },
      ],
    },
  ];
  const g = construire(petite(), c);
  it('rattachée à un agent connu : id préfixé, pointillé par défaut, état et détail repris', () => {
    const n = noeud(g, 'calcul:j1');
    assert.equal(n?.parent, 'agent:ses-01');
    assert.deepEqual([n?.libelleEtat, n?.forme, n?.survol], ['actif', 'plein-pulse', { detail: 'détail factice' }]);
    assert.deepEqual(g.liens.find((l) => l.vers === 'calcul:j1'), { de: 'agent:ses-01', vers: 'calcul:j1', style: 'pointille' });
  });
  it('rattachement par id, alias ou nom de session ; lien « trait » respecté ; rig connu', () => {
    assert.equal(noeud(g, 'calcul:j2')?.parent, 'agent:ses-02');
    assert.equal(g.liens.find((l) => l.vers === 'calcul:j2')?.style, 'trait');
    assert.equal(noeud(g, 'calcul:j3')?.parent, 'agent:ses-03');
    assert.equal(noeud(g, 'calcul:j4')?.parent, 'rig:rig-01');
  });
  it('agent ou rig inconnu : ignoré sans erreur ; pas de doublon d’id', () => {
    assert.equal(noeud(g, 'calcul:inconnu'), undefined);
    assert.equal(noeud(g, 'calcul:inconnu2'), undefined);
    const double = construire(petite(), [...c, ...c]);
    assert.equal(new Set(ids(double)).size, ids(double).length);
  });
  it('contributions absentes (null, undefined) : le graphe se construit', () => {
    assert.deepEqual(construire(petite(), null).structure, construire(petite(), undefined).structure);
  });
});

describe('déterminisme et charge (BR-008)', () => {
  it('ordre des sessions et des beads sans effet sur le résultat', () => {
    const v = petite();
    const permute: VueGraphe = { ...v, sessions: [...v.sessions].reverse(), beads: [...v.beads].reverse() };
    assert.deepEqual(construire(permute, []), construire(v, []));
  });
  it('un changement d’état seul laisse la structure identique', () => {
    const v = petite();
    const avant = construire(v, []).structure;
    v.sessions.find((s) => s.id === 'ses-02')!.activity = 'in-turn';
    v.sessions.find((s) => s.id === 'ses-01')!.activity = 'idle';
    assert.deepEqual(construire(v, []).structure, avant);
  });
  it('12 rigs, 60 agents : un nœud par agent et par rig, un seul bead par agent qui en a un', () => {
    const g = construire(vue(fixture('charge-12x60.json')), []);
    assert.equal(g.noeuds.filter((n) => n.genre === 'rig').length, 12);
    assert.equal(g.noeuds.filter((n) => n.genre === 'agent').length, 60);
    assert.equal(g.noeuds.find((n) => n.id === 'rig:rig-09')?.etat, 'endormi');
    assert.equal(new Set(ids(g)).size, ids(g).length);
    assert.equal(g.structure.length, g.noeuds.length);
  });
});
