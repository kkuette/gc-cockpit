// La garde de la clé `relance` passe AVANT `tenir()` (gc-cockpit#119, E-4, REQ-003, OQ-004). `tenir` réveille le suivi (donc peut lire la ville) et
// monte `attendreSession` : un refus placé après lui arriverait trop tard pour « zéro requête ». Le VRAI `serveur.ts` démarré dans ce processus
// (comme `plusieurs.test.ts`), `Maire.prototype.tenir` remplacé par un espion qui compte et n'exécute rien : aucune lecture ne peut partir, et le
// compte est exact (aucun bruit de suivi, contrairement à un compteur de requêtes de la ville). Ordre de `avecMaire` jugé aussi dans les sources.
// Noms factices : `projet-a`, `maire-1` (éteint), `maire-2` (allumé), `maire-3` (clé fausse refusée au chargement : voir relance-cle.test.ts).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { Maire } from '../maire.ts';
import serveur from '../serveur.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-relance-cle-garde-'));
const ac = new AbortController();
const vrai = Maire.prototype.tenir;
let tenues = 0;
const NON_OFFERTE = /^403 la relance n’est pas offerte pour ce maire \(rien n’est relancé\)$/;
const refuse = (p: Promise<unknown>) => assert.rejects(p, (e: Error) => NON_OFFERTE.test(e.message) || assert.fail(`message : ${e.message}`) === undefined);
const relancer = serveur.commandes.relancer.traiter as (a: { maire?: string }) => Promise<unknown>;

const cfg = (m: string, plus: Record<string, unknown> = {}) => {
  mkdirSync(join(TMP, m, 'crochets'), { recursive: true });
  mkdirSync(join(TMP, m, 'projets'), { recursive: true });
  // Une ville injoignable : si une lecture partait, elle échouerait, mais l'espion de `tenir` la verrait d'abord.
  return { id: m, api: 'http://127.0.0.1:9', city: 'essai', modele: `mayor-${m}`, tmux: join(TMP, `${m}.sock`), crochets: join(TMP, m, 'crochets'), transcripts: join(TMP, m, 'projets'), historique: join(TMP, m, 'historique.jsonl'), sessions: join(TMP, m, 'sessions'), ...plus };
};

before(() => {
  const ctx = {
    nom: 'maire', config: {}, instance: { nom: 'essai', port: 0, etat: join(TMP, 'etat'), theme: '' },
    projets: [{ id: 'projet-a', nom: 'Projet A', maires: [cfg('maire-1'), cfg('maire-2', { relance: true })], rigs: [], sources: [], racines: [] }],
    publier: () => undefined, ajouter: () => undefined, vider: () => undefined, lire: () => undefined, commande: async () => undefined, adresse: (c: string) => `/document/${c}`,
    journal: () => undefined, signal: ac.signal, regarde: () => false, surRegard: () => () => undefined,
  };
  serveur.demarrer(ctx as never);
  Maire.prototype.tenir = function espion<T>(): Promise<T> {
    tenues++;
    return Promise.resolve('espion' as T);
  };
});
afterEach(() => {
  tenues = 0;
});
after(() => {
  Maire.prototype.tenir = vrai;
  ac.abort();
  rmSync(TMP, { recursive: true, force: true });
});

describe('la garde de la clé passe avant `tenir()` et avant `attendreSession()` (E-4)', () => {
  it('clé éteinte : 403 au texte fermé, `tenir` n’est jamais appelé (ni le suivi réveillé, ni une lecture de la ville)', async () => {
    await refuse(relancer({ maire: 'projet-a/maire-1' }));
    assert.equal(tenues, 0);
  });

  it('clé allumée : le chemin d’avant, `tenir` est appelé une fois (l’espion n’est donc pas vide de sens)', async () => {
    assert.equal(await relancer({ maire: 'projet-a/maire-2' }), 'espion');
    assert.equal(tenues, 1);
  });

  it('un autre maire de l’instance n’est pas touché : le refus de maire-1 ne change rien pour maire-2', async () => {
    await refuse(relancer({ maire: 'projet-a/maire-1' }));
    assert.equal(await relancer({ maire: 'projet-a/maire-2' }), 'espion');
    assert.equal(tenues, 1);
  });

  it('un maire inconnu reste 404 (jugé avant la clé) ; sans `maire` avec deux maires, 400 : rien ne change pour eux', async () => {
    await assert.rejects(relancer({ maire: 'projet-a/maire-9' }), /^Error: 404 maire inconnu$/);
    await assert.rejects(relancer({}), /^Error: 400 champ maire requis/);
    assert.equal(tenues, 0);
  });

  it('sources : dans `avecMaire`, `avant?.(m)` suit `vivant(cle)` et précède `m.tenir(` ; la commande passe `gardeCleRelance`', () => {
    const t = readFileSync(new URL('../serveur.ts', import.meta.url), 'utf8').replace(/\s\/\/\s.*$/gm, '');
    const corps = t.slice(t.indexOf('const avecMaire'), t.indexOf('const rangee'));
    const [iv, ia, it_] = [corps.indexOf('vivant(cle)'), corps.indexOf('avant?.(m)'), corps.indexOf('m.tenir(')];
    assert.ok(iv >= 0 && ia > iv && it_ > ia, `ordre vivant < avant < tenir : ${[iv, ia, it_]}`);
    assert.match(t, /avecMaire\(a\.maire, \(m\) => m\.relancer\(\), true, \(m\) => m\.gardeCleRelance\(\)\)/);
    assert.equal([...t.matchAll(/gardeCleRelance/g)].length, 1, 'une seule commande porte la garde');
  });
});
