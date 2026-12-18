// Pause des lectures quand aucun onglet n'est ouvert (#111) : l'état « regardé » du cœur, son réglage, le signal offert aux
// modules, la reprise « en rafraîchissement ». Les essais comptent les requêtes qui arrivent à un faux Gas City et attendent un
// état observé, avec une borne, ou un nombre de tours de `tic` du registre : jamais un délai fixe. Noms factices seulement.
import assert from 'node:assert/strict';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ecartsConfig, GRACE_DEFAUT_S, nettoyerConfig, reglageRegard } from '../src/forme-config.ts';
import type { EtatSource } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { client, lancer } from './aide.ts';

const FIXTURES = join(import.meta.dirname, 'modules');

// Faux Gas City : compte chaque requête ; `tenir()` laisse les réponses en suspens jusqu'à `relacher()`.
async function fauxGasCity() {
  let n = 0;
  let tenu = false;
  const enAttente: ServerResponse[] = [];
  const srv: Server = createServer((_req, res) => {
    n += 1;
    if (tenu) enAttente.push(res);
    else res.end('ok');
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`,
    vus: () => n,
    tenir: () => void (tenu = true),
    relacher: () => {
      tenu = false;
      for (const r of enAttente.splice(0)) r.end('ok');
    },
    fermer: async () => {
      for (const r of enAttente.splice(0)) r.destroy();
      srv.closeAllConnections();
      await new Promise((ok) => srv.close(ok));
    },
  };
}
type Faux = Awaited<ReturnType<typeof fauxGasCity>>;

// Attente d'un état observé, avec une borne.
async function jusqua(ok: () => boolean, quoi: string, ms = 10_000): Promise<void> {
  for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 25))) assert.ok(Date.now() < fin, `non atteint en ${ms} ms : ${quoi}`);
}

// Fenêtre d'observation : n tours de `tic` du registre (une seconde chacun), jamais un sommeil de durée fixe.
const tours = (c: Cockpit, n: number) => {
  const cible = c.registre.tours + n;
  return jusqua(() => c.registre.tours >= cible, `${n} tours de tic`);
};

const vu = (c: Cockpit) => c.bus.lire('guetteur.vu') as { regarde: boolean; historique: boolean[] } | undefined;
const lente = (c: Cockpit) => c.registre.etatsSources().find((s) => s.nom === 'guetteur.lente');

// Un cockpit sur le module `guetteur`, lisant le faux Gas City ; `plus` : options du cockpit ; `module` : sa section de config.
async function instance(faux: Faux, plus: Parameters<typeof lancer>[0] = {}, module: Record<string, unknown> = {}) {
  const journal: string[] = [];
  const { c, port } = await lancer({
    config: { modules: ['guetteur'], guetteur: { url: faux.url, ...module } },
    chemins: [FIXTURES],
    regardMs: 300,
    journal: (m) => journal.push(m),
    ...plus,
  });
  return { c, port, journal };
}

describe('regard : réglage de la config (forme et défauts)', () => {
  it('sans la clé : pause active, grâce par défaut ; clé réglée : lue telle quelle', () => {
    assert.deepEqual(reglageRegard(undefined), { pause: true, graceMs: GRACE_DEFAUT_S * 1000 });
    assert.deepEqual(reglageRegard({}), { pause: true, graceMs: 30_000 });
    assert.deepEqual(reglageRegard({ regard: { pause: false } }), { pause: false, graceMs: 30_000 });
    assert.deepEqual(reglageRegard({ regard: { grace_s: 90 } }), { pause: true, graceMs: 90_000 });
  });

  it('bornes de grace_s : 5 et 3600 admis, 4 et 3601 refusés', () => {
    for (const bon of [5, 3600, 30]) assert.deepEqual(ecartsConfig({ regard: { grace_s: bon } }), [], String(bon));
    for (const mauvais of [4, 3601, 0, -1, 7.5, '30', null, true]) {
      const e = ecartsConfig({ regard: { grace_s: mauvais } });
      assert.deepEqual(e, ['`regard.grace_s` doit être un entier de 5 à 3600'], String(mauvais));
    }
  });

  it('types : objet, booléen ; clé inconnue sans recopier son nom', () => {
    assert.deepEqual(ecartsConfig({ regard: { pause: false, grace_s: 10 } }), []);
    for (const pas of ['oui', 1, null, [], true]) assert.deepEqual(ecartsConfig({ regard: pas }), ['`regard` doit être un objet'], JSON.stringify(pas));
    assert.deepEqual(ecartsConfig({ regard: { pause: 'non' } }), ['`regard.pause` doit être un booléen']);
    const e = ecartsConfig({ regard: { 'cle-secrete-factice': 1 } });
    assert.deepEqual(e, ['`regard` : clé inconnue (admises : pause, grace_s)']);
    assert.ok(!JSON.stringify(e).includes('cle-secrete-factice'), 'le nom de la clé inconnue n’est pas recopié');
  });

  it('au démarrage : la sous-clé fautive est retirée (défaut), ou `regard` entier s’il n’est pas un objet', () => {
    const a = nettoyerConfig({ regard: { pause: false, grace_s: 3 } });
    assert.deepEqual(a.config.regard, { pause: false });
    assert.equal(a.ecarts.length, 1);
    const b = nettoyerConfig({ regard: 'toujours' });
    assert.equal(b.config.regard, undefined);
    assert.deepEqual(reglageRegard(b.config), { pause: true, graceMs: 30_000 });
    const c = nettoyerConfig({ regard: { pause: true, inconnue: 1 } });
    assert.deepEqual(c.config.regard, { pause: true });
  });
});

describe('regard : aucun client, un client (BR-18.1, BR-18.2)', () => {
  it('aucun client : plus aucune requête vers le faux Gas City, sur 3 tours', async () => {
    const faux = await fauxGasCity();
    const { c } = await instance(faux);
    try {
      assert.equal(c.regarde(), false);
      await tours(c, 3);
      assert.equal(faux.vus(), 0);
      assert.equal(lente(c)?.etat, 'jamais');
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });

  it('un client : une lecture part tout de suite, bien avant la fin de la cadence (60 s)', async () => {
    const faux = await fauxGasCity();
    const { c, port } = await instance(faux);
    try {
      const k = await client(port);
      await jusqua(() => faux.vus() === 1, 'une requête arrivée');
      assert.equal(c.regarde(), true);
      await jusqua(() => lente(c)?.etat === 'ok', 'source lue');
      k.ws.close();
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });

  it('le dernier client parti : après la grâce, la pause s’installe et plus rien n’est lu', async () => {
    const faux = await fauxGasCity();
    const { c, port, journal } = await instance(faux, {}, { cadence: 1 });
    try {
      const k = await client(port);
      await jusqua(() => faux.vus() >= 1, 'première lecture');
      k.ws.close();
      await jusqua(() => !c.regarde(), 'regard tombé après la grâce');
      await jusqua(() => journal.some((l) => /regard : plus personne depuis \d+ s, lectures vers Gas City en pause/.test(l)), 'ligne de journal de la pause');
      await jusqua(() => c.registre.lecturesEnVol === 0, 'aucune lecture en vol'); // une lecture lancée avant la pause finit, sans relance
      const fixe = faux.vus();
      await tours(c, 3);
      assert.equal(faux.vus(), fixe, 'aucune requête une fois la pause installée, cadence échue plusieurs fois');
      assert.ok(!journal.some((l) => l.includes('client') && l.includes('plus personne')), 'aucun nom de client au journal');
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });
});

describe('regard : rechargement de page et clients sans bonjour (BR-18.3, BR-18.10)', () => {
  it('fermeture puis réouverture dans la grâce : aucun changement, aucune ligne « plus personne », `vu` jamais faux ensuite', async () => {
    const faux = await fauxGasCity();
    const { c, port, journal } = await instance(faux, { regardMs: 8000 });
    try {
      const k = await client(port);
      await jusqua(() => vu(c)?.historique.length === 2, 'vu : faux au démarrage, puis vrai');
      k.ws.close();
      await tours(c, 1); // la minuterie passe pendant la grâce
      const k2 = await client(port);
      await tours(c, 1);
      assert.deepEqual(vu(c)?.historique, [false, true], 'aucun faux entre la fermeture et la réouverture');
      assert.ok(!journal.some((l) => l.includes('plus personne')), 'aucune ligne de pause');
      assert.equal(c.regarde(), true);
      k2.ws.close();
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });

  it('une socket ouverte sans bonjour, ou un bonjour de version fautive : pas regardée, compteur fixe', async () => {
    const faux = await fauxGasCity();
    const { c, port } = await instance(faux);
    try {
      const muet = await client(port, { bonjour: false });
      const faute = await client(port, { bonjour: false });
      faute.envoyer({ t: 'bonjour', v: 999 });
      assert.equal((await faute.fermeture).raison, 'version');
      assert.equal(c.regarde(), false);
      await tours(c, 3);
      assert.equal(c.regarde(), false);
      assert.equal(faux.vus(), 0);
      muet.ws.close();
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });
});

describe('regard : réglage par la config (BR-18.5, BR-18.6)', () => {
  it('`regard.pause: false` : lectures sans client, instance toujours regardée', async () => {
    const faux = await fauxGasCity();
    const { c } = await instance(faux, { config: { modules: ['guetteur'], guetteur: { url: '', cadence: 1 }, regard: { pause: false } }, regardMs: undefined });
    try {
      // l'URL de la section est celle du faux Gas City : posée ici, la config étant lue au chargement du module
      await c.appliquer({ modules: ['guetteur'], guetteur: { url: faux.url, cadence: 1 }, regard: { pause: false } });
      assert.equal(c.regarde(), true);
      await jusqua(() => faux.vus() >= 1, 'lecture sans aucun client');
      assert.deepEqual(vu(c)?.historique.at(-1), true);
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });

  it('config sans clé : la grâce par défaut (30 s) s’applique et `regardMs` l’emporte', async () => {
    const faux = await fauxGasCity();
    // sans `regardMs` : la grâce de 30 s tient un moment après le départ du client
    const a = await instance(faux, { regardMs: undefined });
    try {
      const k = await client(a.port);
      k.ws.close();
      await k.fermeture;
      await tours(a.c, 2);
      assert.equal(a.c.regarde(), true, 'moins de 30 s après le départ : toujours regardée');
    } finally {
      await a.c.arreter();
    }
    // `regard.grace_s` de 3600 s, mais `regardMs` à 0 : l'injection des tests l'emporte
    const b = await instance(faux, { config: { modules: ['guetteur'], guetteur: { url: faux.url }, regard: { grace_s: 3600 } }, regardMs: 0 });
    try {
      const k = await client(b.port);
      k.ws.close();
      await jusqua(() => !b.c.regarde(), '`regardMs` plus fort que `regard.grace_s`');
    } finally {
      await b.c.arreter();
      await faux.fermer();
    }
  });
});

describe('regard : signal aux modules (BR-18.7, AC-3, OQ-7)', () => {
  it('un module qui ignore le signal tourne comme avant (`bavard` publie sans client)', async () => {
    const { c } = await lancer({ config: { modules: ['bavard'] }, chemins: [FIXTURES], regardMs: 0 });
    try {
      await jusqua(() => typeof c.bus.lire('bavard.n') === 'number' && (c.bus.lire('bavard.n') as number) > 3, 'bavard publie sans client');
      assert.equal(c.regarde(), false);
    } finally {
      await c.arreter();
    }
  });

  it('`guetteur` voit faux au demarrer, puis vrai, puis faux après la grâce ; un rechargement lui donne l’état courant dès son demarrer', async () => {
    const faux = await fauxGasCity();
    const { c, port } = await instance(faux);
    try {
      await jusqua(() => vu(c)?.historique.length === 1, 'vu publié au demarrer');
      assert.deepEqual(vu(c)?.historique, [false]);
      const k = await client(port);
      await jusqua(() => vu(c)?.historique.length === 2, 'vrai à la première connexion');
      assert.deepEqual(vu(c)?.historique, [false, true]);
      // rechargement à chaud pendant qu'un client regarde : le nouveau processus connaît l'état dès son `demarrer`
      assert.deepEqual(await c.registre.charger(join(FIXTURES, 'guetteur'), { url: faux.url }), []);
      await jusqua(() => vu(c)?.historique.length === 1, 'vu republié par le nouveau processus');
      assert.deepEqual(vu(c)?.historique, [true], 'jamais faux avant le premier message, ni après un rechargement');
      k.ws.close();
      await jusqua(() => vu(c)?.historique.at(-1) === false, 'faux après la grâce');
      assert.deepEqual(vu(c)?.historique, [true, false]);
      // et un module rechargé quand plus personne ne regarde se sait non regardé dès son demarrer
      assert.deepEqual(await c.registre.charger(join(FIXTURES, 'guetteur'), { url: faux.url }), []);
      await jusqua(() => vu(c)?.historique.length === 1 && vu(c)?.historique[0] === false, 'rechargé non regardé');
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });
});

describe('regard : reprise « en rafraîchissement » (BR-18.9, C-1, C-2)', () => {
  const etats = (c: Cockpit) => c.bus.lire('coeur.sources') as EtatSource[] | undefined;

  it('première connexion : la première trame de sources porte `rafraichit` ; la lecture revenue, le champ disparaît', async () => {
    const faux = await fauxGasCity();
    faux.tenir();
    const { c, port } = await instance(faux, {}, { retenir: true });
    try {
      const k = await client(port);
      k.envoyer({ t: 'abonner', sujet: 'coeur.sources' });
      const premiere = await k.attendre((m) => m.t === 'etat' && m.sujet === 'coeur.sources');
      const s = (premiere.t === 'etat' ? (premiere.valeur as EtatSource[]) : []).find((e) => e.nom === 'guetteur.lente');
      assert.equal(s?.rafraichit, true, 'marqué avant le bienvenue');
      faux.relacher();
      k.envoyer({ t: 'commande', id: 'l', nom: 'guetteur.liberer', args: {} });
      await k.attendre((m) => {
        if (m.t !== 'etat' || m.sujet !== 'coeur.sources') return false;
        const e = (m.valeur as EtatSource[]).find((x) => x.nom === 'guetteur.lente');
        return e?.etat === 'ok' && e.rafraichit === undefined;
      });
      k.ws.close();
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });

  it('reprise après une pause, cadence échue : la source due est marquée ; une source lue depuis moins d’une cadence ne l’est pas', async () => {
    const faux = await fauxGasCity();
    const { c, port } = await instance(faux, {}, { cadence: 1 });
    try {
      const k = await client(port);
      await jusqua(() => lente(c)?.etat === 'ok', 'première lecture');
      k.ws.close();
      await jusqua(() => !c.regarde(), 'pause installée');
      await tours(c, 2); // la cadence d'une seconde est échue
      faux.tenir(); // la prochaine lecture reste en suspens : on observe « en rafraîchissement » sans course
      const k2 = await client(port);
      k2.envoyer({ t: 'abonner', sujet: 'coeur.sources' });
      const m = await k2.attendre((x) => x.t === 'etat' && x.sujet === 'coeur.sources');
      assert.equal((m.t === 'etat' ? (m.valeur as EtatSource[]) : []).find((e) => e.nom === 'guetteur.lente')?.rafraichit, true);
      const ancienne = lente(c)?.a;
      assert.ok(ancienne, 'les données gardées restent, avec leur heure');
      faux.relacher();
      await jusqua(() => lente(c)?.rafraichit === undefined && lente(c)?.a !== ancienne, 'lecture revenue, champ retiré');
      k2.ws.close();
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });

  it('source lue il y a moins d’une cadence : pas due, donc pas marquée à la reprise', async () => {
    const faux = await fauxGasCity();
    const { c, port } = await instance(faux, {}, { cadence: 3600 });
    try {
      const k = await client(port);
      await jusqua(() => lente(c)?.etat === 'ok', 'première lecture');
      k.ws.close();
      await jusqua(() => !c.regarde(), 'pause installée');
      const k2 = await client(port);
      assert.equal(lente(c)?.rafraichit, undefined);
      assert.equal(etats(c)?.some((e) => e.rafraichit), false);
      k2.ws.close();
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });

  it('C-2 : un module en panne n’est pas marqué « en rafraîchissement » à la reprise', async () => {
    const { c, port } = await lancer({ config: { modules: ['panne'] }, chemins: [FIXTURES], regardMs: 0 });
    try {
      const k0 = await client(port);
      await jusqua(() => c.registre.etatsSources().length > 0, 'source déclarée');
      const mv = c.registre.modules.get('panne')!;
      mv.proc.kill('SIGKILL');
      await jusqua(() => mv.panne !== undefined, 'module tombé');
      k0.ws.close();
      await jusqua(() => !c.regarde(), 'pause');
      const k = await client(port);
      assert.ok(c.registre.etatsSources().every((s) => s.rafraichit === undefined), 'aucune source du module en panne n’est marquée');
      k.ws.close();
    } finally {
      await c.arreter();
    }
  });

  it('C-1 : un rechargement pendant l’attente retire le champ', async () => {
    const faux = await fauxGasCity();
    faux.tenir();
    const { c, port } = await instance(faux, {}, { cadence: 1 });
    try {
      const k = await client(port);
      await jusqua(() => faux.vus() === 1 && lente(c)?.rafraichit === true, 'lecture en suspens, source marquée');
      assert.deepEqual(await c.registre.charger(join(FIXTURES, 'guetteur'), { url: faux.url, cadence: 1 }), []);
      assert.ok(c.registre.etatsSources().every((s) => s.rafraichit === undefined), 'le champ a disparu avec l’ancien module');
      faux.relacher();
      await jusqua(() => lente(c)?.etat === 'ok' && lente(c)?.rafraichit === undefined, 'le nouveau module lit et reste sans marque');
      k.ws.close();
    } finally {
      await c.arreter();
      await faux.fermer();
    }
  });
});
