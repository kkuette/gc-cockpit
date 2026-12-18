// Sources et pannes : dernières données bonnes gardées, état au bandeau, processus relancé.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { EtatSource, MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { decrire } from '../src/registre.ts';
import { client, lancer } from './aide.ts';

const FIXTURES = join(import.meta.dirname, 'modules');
const etat = (m: MessageServeur) => (m.t === 'etat' ? (m.valeur as EtatSource[]) : []).find((e) => e.nom === 'panne.capricieuse');

describe('sources', () => {
  let c: Cockpit;
  let port: number;
  before(async () => ({ c, port } = await lancer({ config: { modules: ['panne'] }, chemins: [FIXTURES] })));
  after(() => c.arreter());

  it('jamais répondu (rouge), puis ok, puis en erreur avec les dernières données bonnes', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.sources' });
    const rouge = await k.attendre((m) => m.t === 'etat' && etat(m)?.etat === 'jamais' && !!etat(m)?.erreur);
    assert.equal(etat(rouge)?.erreur, 'panne voulue');
    k.envoyer({ t: 'commande', id: 'ok', nom: 'panne.regler', args: { echec: false } });
    await k.attendre((m) => m.t === 'etat' && etat(m)?.etat === 'ok');
    const bonnes = c.bus.lire('panne.capricieuse');
    k.envoyer({ t: 'commande', id: 'ko', nom: 'panne.regler', args: { echec: true } });
    await k.attendre((m) => m.t === 'etat' && etat(m)?.etat === 'erreur');
    assert.deepEqual(c.bus.lire('panne.capricieuse'), bonnes);
    k.ws.close();
  });

  it('un processus de module qui meurt : commandes en échec, puis relance', { timeout: 25_000 }, async () => {
    const k = await client(port);
    k.envoyer({ t: 'commande', id: 'p', nom: 'panne.planter', args: {} });
    const r = await k.attendre((m) => m.t === 'reponse' && m.id === 'p');
    assert.ok(r.t === 'reponse' && !r.ok && r.erreur.code === 'echec');
    k.envoyer({ t: 'commande', id: 'q', nom: 'panne.regler', args: { echec: false } });
    const q = await k.attendre((m) => m.t === 'reponse' && m.id === 'q');
    assert.ok(q.t === 'reponse' && !q.ok && /en panne/.test(q.erreur.message));
    // relance attendue sur l'état du registre, bornée, jamais sur un délai fixe
    for (const fin = Date.now() + 15_000; c.registre.modules.get('panne')?.panne !== undefined; ) {
      assert.ok(Date.now() < fin, 'module non relancé en 15 s');
      await new Promise((ok) => setTimeout(ok, 50));
    }
    k.envoyer({ t: 'commande', id: 's', nom: 'panne.regler', args: { echec: false } });
    const s = await k.attendre((m) => m.t === 'reponse' && m.id === 's');
    assert.ok(s.t === 'reponse' && s.ok, JSON.stringify(s));
    k.ws.close();
  });
});

describe('arrêt pendant un chargement', () => {
  it('un module encore en chargement à l’arrêt du registre ne reste ni inscrit ni vivant', async () => {
    const { c } = await lancer({ config: { modules: [] }, chemins: [FIXTURES] });
    try {
      const enVol = c.registre.charger(join(FIXTURES, 'panne'), {});
      c.registre.arreter(); // relance à 5 s, ou rechargement, qui tombe pendant l'arrêt
      assert.deepEqual(await enVol, ['registre arrêté']);
      assert.equal(c.registre.modules.size, 0);
    } finally {
      await c.arreter();
    }
  });
});

describe('sources sans regard', () => {
  let c: Cockpit;
  before(async () => ({ c } = await lancer({ config: { modules: ['panne'] }, chemins: [FIXTURES], regardMs: 0 })));
  after(() => c.arreter());

  it('ne tournent pas quand personne ne regarde', async () => {
    await new Promise((ok) => setTimeout(ok, 1_500));
    assert.equal(c.bus.lire('panne.appels'), undefined);
    assert.equal(c.registre.etatsSources()[0].etat, 'jamais');
    assert.equal(c.registre.etatsSources()[0].erreur, undefined);
  });
});

describe('sources en fonction de la config', () => {
  let c: Cockpit;
  let port: number;
  before(async () => ({ c, port } = await lancer({ config: { modules: ['dyn'], dyn: { noms: ['a', 'b'] } }, chemins: [FIXTURES] })));
  after(() => c.arreter());

  it('une source `<module>.<nom>` par entrée de la config, lue à son tour', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.sources' });
    await k.attendre((m) => m.t === 'etat' && ['dyn.a', 'dyn.b'].every((n) => (m.valeur as EtatSource[]).some((e) => e.nom === n && e.etat === 'ok')));
    assert.deepEqual(c.registre.etatsSources().map((e) => e.nom).sort(), ['dyn.a', 'dyn.b']);
    assert.deepEqual(c.bus.lire('dyn.b'), { nom: 'b' });
    k.ws.close();
  });

  it('la description, sans config, vient des défauts du module', async () => {
    assert.deepEqual((await decrire(join(FIXTURES, 'dyn'))).sources?.map((s) => s.nom), ['defaut']);
  });
});
