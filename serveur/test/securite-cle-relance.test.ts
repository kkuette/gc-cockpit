// Recette de sécurité de la clé `relance` par maire (gc-cockpit#119, `maire` 0.21.1), À CÔTÉ de `securite-relance.test.ts` (#116, qui tourne clé
// allumée et compte « deux `kill` en tout » : les essais clé éteinte vivent donc ici). Le VRAI cœur, le VRAI module maire (trois maires factices),
// le faux tmux d'un appel par processus, le faux superviseur STRICT de `fixtures-relance.ts`. Noms factices.
//   E-4 clé éteinte : 403 fermé, aucune écriture vers la ville, session inconnue sans attente de la première lecture (« zéro lecture » : `relance-cle-garde.test.ts`)
//   E-8 clé éteinte : le refus ne pose aucun « relance en cours » sur les écritures qui suivent · E-9 par maire, dans les deux sens
//   E-10 aucune voie d'allumage : schéma fermé, `seulementPage`, un champ reçu ne change rien.
// Rien n'attend un délai fixe : états observés avec une borne. Le suivi de fond lit la ville sans cesse : aucun compteur global de requêtes ne sert de preuve.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { client, lancer, RACINE } from './aide.ts';
import { creerFauxTmux, type FauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import { creerFauxSuperviseur, type FauxSuperviseur } from '../../modules/maire/test/fixtures-relance.ts';
import { RELANCE_EN_COURS_ECRITURE } from '../../modules/maire/maire.ts';
import type { MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const M3 = 'projet-a/maire-3';
const SESSION: Record<string, string> = { [M1]: 'projet-a.maire-1', [M2]: 'projet-a.maire-2' };
const SID: Record<string, string> = { [M1]: 's-1', [M2]: 's-2' };
const MODELE: Record<string, string> = { [M1]: 'mayor-1', [M2]: 'mayor-2', [M3]: 'mayor-3' };
const sujetDe = (base: string, id: string) => `maire.${base}.${id.replace('/', '.')}`;
const FERME_ECRITURE = `409 ${RELANCE_EN_COURS_ECRITURE}`;
const NON_OFFERTE = /^403 la relance n’est pas offerte pour ce maire \(rien n’est relancé\)$/;

type Reponse = Extract<MessageServeur, { t: 'reponse' }>;
type Client = Awaited<ReturnType<typeof client>>;
type Cle = boolean | undefined;
let numeroCmd = 0;
const commande = async (k: Client, nom: string, args: unknown): Promise<Reponse> => {
  const id = `c${++numeroCmd}`;
  k.envoyer({ t: 'commande', id, nom, args });
  return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 15_000)) as Reponse;
};
const attendreVrai = async (ok: () => boolean, quoi: string, ms = 15_000): Promise<void> => {
  for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
};
const dernierEtat = (k: Client, sujet: string): unknown => {
  const r = [...k.recus].reverse().find((x) => x.t === 'etat' && x.sujet === sujet);
  return r?.t === 'etat' ? r.valeur : undefined;
};
const refus = (r: Reponse, attendu: RegExp, quoi: string) => {
  assert.ok(!r.ok, `${quoi} : accepté (${JSON.stringify(r)})`);
  if (!r.ok) assert.match(r.erreur.message, attendu, quoi);
};
function poserEnv(tmux: FauxTmux, home: string): () => void {
  const posees: Record<string, string | undefined> = { ...tmux.env(), HOME: home };
  for (const k of ['XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']) posees[k] = undefined;
  const ancien: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(posees)) {
    ancien[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return () => {
    for (const [k, v] of Object.entries(ancien)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}
// Un maire factice, sa clé `relance` dite par l'essai (`undefined` : la clé n'est pas dans sa config). `avecTmux` faux : pas de terminal listé.
function maireFactice(tmp: string, tmux: FauxTmux, api: string, identite: string, cle: Cle, avecTmux = true): Record<string, unknown> {
  const id = identite.split('/')[1]!;
  const base = join(tmp, id);
  const transcripts = join(base, 'projets');
  mkdirSync(join(base, 'crochets'), { recursive: true });
  mkdirSync(transcripts, { recursive: true });
  writeFileSync(join(transcripts, 't.jsonl'), JSON.stringify({ uuid: `t-${id}`, type: 'assistant', timestamp: '2026-11-01T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
  if (avecTmux) {
    writeFileSync(join(base, 'crochets', `etat-${SID[identite]}.json`), JSON.stringify({ etat: 'travail', transcript: join(transcripts, 't.jsonl') }));
    tmux.session(SESSION[identite]!, { gabarit: MODELE[identite]!, id: SID[identite]! });
  }
  return { id, api, city: 'essai', ...(cle === undefined ? {} : { relance: cle }), modele: MODELE[identite], tmux: tmux.socket(id), crochets: join(base, 'crochets'), transcripts, historique: join(base, 'historique.jsonl'), sessions: join(base, 'sessions') };
}
const session = (sid: string, template: string, plus: Record<string, unknown> = {}) => ({ id: sid, template, state: 'active', running: true, session_name: sid, ...plus });

interface Harnais {
  gc: () => FauxSuperviseur;
  k: () => Client;
  tmux: FauxTmux;
  etatDe: (m: string) => { sid?: string; relance?: unknown; relance_permise?: unknown } | undefined;
  requetesDe: (sid: string, ecritures?: boolean) => number;
}
// Une instance : trois maires dont la clé est dite par `cles` ; `maire-3` n'a aucune session à l'API (son `sid` reste inconnu).
function instance(nom: string, cles: Record<string, Cle>, corps: (h: Harnais) => void): void {
  describe(nom, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-cle-relance-'));
    const etat = join(tmp, 'etat');
    const tmux = creerFauxTmux(tmp);
    let gc: FauxSuperviseur;
    let c: Cockpit;
    let k: Client;
    let rendre: () => void;
    const etatDe = (m: string) => dernierEtat(k, sujetDe('etat', m)) as ReturnType<Harnais['etatDe']>;
    before(async () => {
      mkdirSync(etat, { recursive: true });
      mkdirSync(join(tmp, 'home'));
      gc = await creerFauxSuperviseur({ sessions: { 's-1': session('s-1', 'mayor-1', { session_name: SESSION[M1] }), 's-2': session('s-2', 'mayor-2', { session_name: SESSION[M2] }) } });
      rendre = poserEnv(tmux, join(tmp, 'home'));
      const { c: coeur, port } = await lancer({
        config: {
          modules: ['maire', 'relanceur'],
          projets: [{ id: 'projet-a', maires: [maireFactice(tmp, tmux, gc.api, M1, cles[M1]), maireFactice(tmp, tmux, gc.api, M2, cles[M2]), maireFactice(tmp, tmux, gc.api, M3, cles[M3], false)] }],
        },
        chemins: [join(import.meta.dirname, 'modules'), join(RACINE, 'modules')],
        etat,
        journal: () => {},
      });
      c = coeur;
      k = await client(port);
      for (const id of [M1, M2, M3]) k.envoyer({ t: 'abonner', sujet: sujetDe('etat', id) });
      await attendreVrai(() => etatDe(M1)?.sid === 's-1' && etatDe(M2)?.sid === 's-2' && etatDe(M3) !== undefined, 'les maires ont publié leur état');
    });
    after(async () => {
      k?.ws.close();
      await c?.arreter();
      await gc?.ferme();
      rendre?.();
      rmSync(tmp, { recursive: true, force: true });
    });
    // Jamais une écriture hors `kill`, ici comme dans #116.
    afterEach(() => assert.deepEqual(gc.interdits, [], 'le faux superviseur n’a reçu aucune écriture hors `kill`'));
    corps({
      gc: () => gc,
      k: () => k,
      tmux,
      etatDe,
      requetesDe: (sid, ecritures = false) => gc.requetes.filter((v) => (v.chemin.includes(`/session/${sid}/`) || v.chemin.endsWith(`/session/${sid}`)) && (!ecritures || v.methode !== 'GET')).length,
    });
  });
}

// ── Sens 1 : maire-1 allumé, maire-2 clé absente, maire-3 clé fausse (session inconnue) ────────────────────────────────────────────────
instance('clé `relance` par maire (#119) : maire-1 allumé, maire-2 absente, maire-3 éteinte sans session', { [M1]: true, [M2]: undefined, [M3]: false }, (h) => {
  it('E-6 (serveur) : l’état publié porte `relance_permise: true` pour le maire allumé et rien de la relance pour les deux autres', () => {
    assert.equal(h.etatDe(M1)?.relance_permise, true);
    for (const m of [M2, M3]) {
      const e = h.etatDe(m)!;
      assert.equal('relance_permise' in e, false, m);
      assert.equal('relance' in e, false, m);
    }
  });

  it('E-4 : clé éteinte (absente, puis `false`) : 403 au texte fermé, zéro requête vers la ville, même quand la session du maire est inconnue', async () => {
    for (const [m, quoi] of [[M2, 'clé absente'], [M3, 'clé fausse, session inconnue']] as const) {
      const avant = h.requetesDe(m === M2 ? 's-2' : 's-3', true); // les écritures vers la ville : aucune (le suivi de fond lit, lui, sans cesse : « zéro requête » est jugé par `relance-cle-garde.test.ts`)
      const t0 = Date.now();
      const r = await commande(h.k(), 'maire.relancer', { maire: m });
      refus(r, NON_OFFERTE, quoi);
      // La session inconnue de maire-3 ferait attendre la première lecture (jusqu'à 10 s) si la garde passait après `attendreSession`.
      assert.ok(Date.now() - t0 < 5_000, `${quoi} : le refus a attendu une lecture`);
      assert.equal(h.requetesDe(m === M2 ? 's-2' : 's-3', true), avant, `${quoi} : une écriture est partie vers la ville`);
    }
    assert.equal(h.gc().kills().length, 0, 'aucun kill');
  });

  it('E-8 : après le refus, aucune écriture vers maire-2 n’est refusée pour « relance en cours » ; aucune relance dans son état', async () => {
    const ecritures: [string, unknown][] = [
      ['envoyer', { message: 'bonjour', maire: M2 }],
      ['repondre', { id: 'q1', answers: [], maire: M2 }],
      ['approuver', { action: 'approve', maire: M2 }],
      ['annuler_claude', { id: 'c1-0123abcd', maire: M2 }],
      ['modifier_claude', { id: 'c1-0123abcd', maire: M2 }],
      ['interrompre', { maire: M2 }],
      ['touches', { touche: 'Enter', maire: M2 }],
      ['geste', { nom: 'fond', maire: M2 }],
    ];
    refus(await commande(h.k(), 'maire.relancer', { maire: M2 }), NON_OFFERTE, 'refus avant les écritures');
    for (const [nom, args] of ecritures) {
      const r = await commande(h.k(), `maire.${nom}`, args);
      if (!r.ok) assert.notEqual(r.erreur.message, FERME_ECRITURE, `${nom} : refusé pour une relance qui n'existe pas`);
    }
    assert.equal(h.etatDe(M2) !== undefined && 'relance' in h.etatDe(M2)!, false, 'aucune relance dans l’état');
    assert.equal(h.gc().kills().length, 0);
  });

  it('E-9 (sens 1) : maire-1 allumé relance SA session et seulement elle ; maire-2 n’a reçu aucune écriture, sa trame n’a pas le champ', async () => {
    const avant2 = h.requetesDe('s-2', true);
    const r = await commande(h.k(), 'maire.relancer', { maire: M1 });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(h.gc().kills().length, 1);
    assert.equal(h.gc().kills()[0]!.chemin, '/v0/city/essai/session/s-1/kill');
    assert.equal(h.gc().kills('s-2').length, 0);
    refus(await commande(h.k(), 'maire.relancer', { maire: M2 }), NON_OFFERTE, 'maire-2 éteint, maire-1 relancé');
    assert.equal(h.requetesDe('s-2', true), avant2, 'aucune écriture vers la session de maire-2');
    await attendreVrai(() => (h.etatDe(M1)?.relance as { etat?: string } | undefined)?.etat === 'demandée', 'maire-1 publie « demandée »');
    assert.equal('relance' in h.etatDe(M2)!, false);
    assert.equal(h.etatDe(M1)?.relance_permise, true, 'le champ reste publié pendant la relance');
  });

  it('E-10 : aucune voie d’allumage : schéma fermé, aucun champ de clé ni d’état accepté, la commande reste réservée à la page', async () => {
    const ecrit2 = h.requetesDe('s-2', true); // les écritures ordinaires de E-8 vers maire-2 sont déjà passées
    for (const args of [{ maire: M2, relance: true }, { maire: M2, relance_permise: true }, { maire: M2, force: true }, { maire: M3, relance: true }, { relance: true }]) {
      const r = await commande(h.k(), 'maire.relancer', args);
      assert.ok(!r.ok && r.erreur.code === 'schema', `${JSON.stringify(args)} : ${JSON.stringify(r).slice(0, 160)}`);
    }
    // Un module qui appelle `maire.relancer` par `ctx.commande` est refusé par le cœur, que la clé de ce maire soit allumée ou non.
    for (const m of [M1, M2]) {
      const r = await commande(h.k(), 'relanceur.tenter', { maire: m });
      assert.ok(r.ok, JSON.stringify(r));
      assert.deepEqual(r.ok && r.resultat, { refus: '403 commande réservée à la page' }, m);
    }
    assert.equal(h.gc().kills().length, 1, 'le seul kill est celui de E-9');
    assert.equal(h.requetesDe('s-2', true), ecrit2, 'aucune écriture de plus vers maire-2');
    assert.equal('relance' in h.etatDe(M2)!, false, 'rien reçu ne change l’état de maire-2');
    assert.equal('relance_permise' in h.etatDe(M2)!, false);
  });
});

// ── Sens 2 : maire-1 éteint (`false`), maire-2 allumé ────────────────────────────────────────────────────────────────────────────────
instance('clé `relance` par maire (#119) : le sens inverse, maire-1 éteint, maire-2 allumé', { [M1]: false, [M2]: true, [M3]: undefined }, (h) => {
  it('E-9 (sens 2) : maire-2 allumé relance sa session ; maire-1 éteint : 403, aucune écriture vers s-1, trame sans le champ', async () => {
    const avant1 = h.requetesDe('s-1', true);
    refus(await commande(h.k(), 'maire.relancer', { maire: M1 }), NON_OFFERTE, 'maire-1 éteint');
    const r = await commande(h.k(), 'maire.relancer', { maire: M2 });
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(h.gc().kills().map((v) => v.chemin), ['/v0/city/essai/session/s-2/kill']);
    refus(await commande(h.k(), 'maire.relancer', { maire: M1 }), NON_OFFERTE, 'maire-1 éteint, après la relance de maire-2 : toujours le refus de clé, jamais « en cours »');
    assert.equal(h.requetesDe('s-1', true), avant1, 'aucune écriture vers la session de maire-1');
    await attendreVrai(() => (h.etatDe(M2)?.relance as { etat?: string } | undefined)?.etat === 'demandée', 'maire-2 publie « demandée »');
    assert.equal(h.etatDe(M2)?.relance_permise, true);
    assert.equal('relance' in h.etatDe(M1)!, false);
    assert.equal('relance_permise' in h.etatDe(M1)!, false);
    // Maire-1 éteint écrit encore : la relance de maire-2 ne le bloque pas.
    const e = await commande(h.k(), 'maire.touches', { touche: 'Enter', maire: M1 });
    if (!e.ok) assert.notEqual(e.erreur.message, FERME_ECRITURE);
  });

  it('E-4 (clé absente, maire-3) : 403 sans attendre la première lecture d’une session inconnue', async () => {
    const t0 = Date.now();
    refus(await commande(h.k(), 'maire.relancer', { maire: M3 }), NON_OFFERTE, 'maire-3, clé absente');
    assert.ok(Date.now() - t0 < 5_000);
  });
});
