// `seulementPage` (#116, plan §2.9) : une commande de module que seule la page appelle. Le registre refuse l'appel de `ctx.commande` d'un
// autre module (et du même), avant la validation et avant le module ; la voie de la page ne change pas ; une commande qui ne porte pas le
// drapeau reste appelable d'un module. Vrai cœur, deux modules d'essai (`reserve`, `appelant`).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Cockpit } from '../src/serveur.ts';
import { verifierModule } from '../src/modules.ts';
import { decrire } from '../src/registre.ts';
import { client, lancer, RACINE, type Client } from './aide.ts';

const FIXTURES = join(import.meta.dirname, 'modules');
type Reponse = { t: 'reponse'; id: string; ok: true; resultat: unknown } | { t: 'reponse'; id: string; ok: false; erreur: { code: string; message: string } };
let c: Cockpit;
let k: Client;
let n = 0;
const commande = async (nom: string, args: unknown): Promise<Reponse> => {
  const id = `sp${++n}`;
  k.envoyer({ t: 'commande', id, nom, args });
  return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 10_000)) as Reponse;
};
const valeur = (r: Reponse): Record<string, unknown> => {
  assert.ok(r.ok, JSON.stringify(r));
  return r.resultat as Record<string, unknown>;
};

before(async () => {
  const l = await lancer({ config: { modules: ['reserve', 'appelant'] }, chemins: [FIXTURES] });
  c = l.c;
  k = await client(l.port);
});
after(async () => {
  k.ws.close();
  await c.arreter();
});

describe('seulementPage : le contrat du cœur', () => {
  it('le drapeau est décrit par le module, et il ne vaut que `true`', async () => {
    const d = await decrire(join(FIXTURES, 'reserve'));
    assert.equal(d.commandes?.fermee?.seulementPage, true);
    assert.equal('seulementPage' in (d.commandes?.ouverte ?? {}), false, 'une commande ordinaire ne porte pas le champ');
    assert.deepEqual(verifierModule(join(FIXTURES, 'reserve'), d), []);
    for (const mauvais of [false, 'oui', 1, null]) {
      const faux = { ...d, commandes: { fermee: { ...d.commandes?.fermee, seulementPage: mauvais as never } } };
      assert.match(verifierModule(join(FIXTURES, 'reserve'), faux).join('\n'), /commande fermee : seulementPage doit valoir true/, JSON.stringify(mauvais));
    }
  });

  it('dans le dépôt, `relancer` est la seule commande réservée à la page', async () => {
    const reservees: string[] = [];
    for (const nom of ['maire', 'city', 'planches', 'documents', 'tickets']) {
      let d;
      try {
        d = await decrire(join(RACINE, 'modules', nom));
      } catch {
        continue;
      }
      for (const [cmd, desc] of Object.entries(d.commandes ?? {})) if (desc.seulementPage) reservees.push(`${nom}.${cmd}`);
    }
    assert.deepEqual(reservees, ['maire.relancer']);
  });
});

describe('seulementPage : le registre', () => {
  it('la page appelle la commande réservée comme les autres', async () => {
    assert.equal(valeur(await commande('reserve.fermee', {})).fait, 1);
    assert.equal(valeur(await commande('reserve.fermee', {})).fait, 2);
  });

  it('un autre module reçoit le refus fermé du cœur, et le module visé n’est pas appelé', async () => {
    const avant = valeur(await commande('reserve.compte', {})).fermee;
    const r = valeur(await commande('appelant.appeler', { nom: 'reserve.fermee' }));
    assert.deepEqual(r, { refus: '403 commande réservée à la page' });
    assert.equal(valeur(await commande('reserve.compte', {})).fermee, avant, 'le module visé n’a rien traité');
  });

  it('le refus précède la validation : des arguments faux reçoivent le même refus (rien du schéma n’en sort)', async () => {
    const r = valeur(await commande('appelant.appeler', { nom: 'reserve.fermee' }));
    assert.equal(r.refus, '403 commande réservée à la page');
  });

  it('un module n’appelle pas non plus sa propre commande réservée', async () => {
    const avant = valeur(await commande('reserve.compte', {})).fermee;
    assert.deepEqual(valeur(await commande('reserve.elle_meme', {})), { refus: '403 commande réservée à la page' });
    assert.equal(valeur(await commande('reserve.compte', {})).fermee, avant);
  });

  it('une commande qui ne porte pas le drapeau reste appelable d’un module', async () => {
    const r = valeur(await commande('appelant.appeler', { nom: 'reserve.ouverte' }));
    assert.deepEqual((r.valeur as { fait: number }).fait > 0, true);
  });

  it('une commande inconnue garde son refus d’avant', async () => {
    const r = valeur(await commande('appelant.appeler', { nom: 'reserve.inconnue' }));
    assert.match(String(r.refus), /commande inconnue : reserve\.inconnue/);
  });
});
