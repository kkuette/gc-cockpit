// La clé `relance` par maire (#119, `maire` 0.21.1) : lecture, refus clé éteinte, état publié. Le vrai `Maire`, le faux superviseur STRICT de
// `fixtures-relance.ts` et le faux tmux en script. Ce fichier prouve la clé ÉTEINTE ; la relance clé allumée est prouvée, inchangée, par les
// essais de #116 (`relance*.test.ts`, dont la config porte `relance: true`). Noms factices : `projet-a/maire-1`, `maire-2`, sessions `s-1`.
//   E-1 la clé et ses trois formes de config · E-2 valeur fautive, jamais recopiée · E-5 une ligne de journal fermée, rien de posé
//   E-6 les trames : éteinte sans rien, allumée = éteinte + `relance_permise: true`.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { describe, it } from 'node:test';
import { lireRelance, Maire, MOTS_RELANCE, type ConfigMaire } from '../maire.ts';
import { interne, preparer, relanceDe, rejet } from './fixtures-relance.ts';

const { TMP, monde } = preparer('relance-cle');

const SORTIE = { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined };
const MOT_NON_OFFERTE = 'relance : refusée (non offerte)';
const TEXTE_403 = /^403 la relance n’est pas offerte pour ce maire \(rien n’est relancé\)$/;
const sansTexte = (e: Error, piege: string): boolean => !e.message.includes(piege);
const config = (plus: Partial<ConfigMaire> = {}): ConfigMaire => ({ api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor', tmux: '/inexistant', crochets: '/inexistant', transcripts: '/inexistant', ...plus });
const sansHorloge = (e: Record<string, unknown>): Record<string, unknown> => {
  const reste = { ...e }; // l'horloge (`now`) et l'identifiant d'instance (`e`) changent d'un maire à l'autre
  delete reste.now;
  delete reste.e;
  return reste;
};

describe('clé `relance` : absente ou fausse = éteinte, vraie = allumée (E-1, REQ-001, REQ-009)', () => {
  it('`lireRelance` : absent et false éteints, true allumé', () => {
    assert.equal(lireRelance(undefined), false);
    assert.equal(lireRelance(false), false);
    assert.equal(lireRelance(true), true);
  });

  it('trois formes de config : maire historique, maire seul, maire de `projets`', () => {
    for (const identite of [undefined, 'principal/maire', 'projet-a/maire-1']) {
      const opts = identite === undefined ? {} : { identite };
      for (const [plus, permis] of [[{}, false], [{ relance: false }, false], [{ relance: true }, true]] as const) {
        const m = new Maire(config(plus), SORTIE, '', undefined, opts);
        assert.equal(m.etat().relance_permise, permis ? true : undefined, `${identite ?? 'historique'} ${JSON.stringify(plus)}`);
        if (permis) m.gardeCleRelance(); // allumée : ne lève pas
        else assert.throws(() => m.gardeCleRelance(), /^Error: 403 la relance n’est pas offerte/);
        m.fermerLiaison();
      }
    }
  });
});

describe('clé `relance` fautive : refus au chargement, jamais la valeur (E-2, REQ-002, REQ-014)', () => {
  it('sept valeurs fautives : texte nommé, valeur piégée absente', () => {
    for (const v of ['true', 1, 0, null, [], {}, 'pod-secret-relance-x/chemin']) {
      assert.throws(() => lireRelance(v), (e: Error) => e.message === '`maire.relance` doit être un booléen (true ou false)' && sansTexte(e, 'secret'));
      assert.throws(() => new Maire(config({ relance: v as never }), SORTIE), (e: Error) => e.message === '`maire.relance` doit être un booléen (true ou false)' && sansTexte(e, 'secret'));
      assert.throws(
        () => new Maire(config({ relance: v as never }), SORTIE, '', undefined, { identite: 'projet-a/maire-1' }),
        (e: Error) => e.message === '`relance` du maire projet-a/maire-1 doit être un booléen (true ou false)' && sansTexte(e, 'secret'),
      );
    }
  });
});

describe('clé éteinte : le refus ne laisse rien (E-5, REQ-004)', () => {
  const listage = (): string[] => readdirSync(TMP, { recursive: true }).map(String).sort();

  it('une seule ligne de journal fermée, rien de posé, aucune requête, aucune publication, aucun fichier', async () => {
    const publies: unknown[] = [];
    class Espion extends Maire {
      constructor(...a: ConstructorParameters<typeof Maire>) {
        const [cfg, sortie, ...reste] = a;
        super(cfg, { ...sortie, publier: (e) => void (publies.push(e), sortie.publier(e)) }, ...reste);
      }
    }
    for (const cfg of [{ relance: undefined }, { relance: false }]) { // `monde()` pose `relance: true` : la clé absente se dit `undefined`
      const w = await monde({ cfg, classe: Espion });
      assert.ok(MOTS_RELANCE.includes(MOT_NON_OFFERTE), 'le mot est de la liste fermée');
      await new Promise<void>((ok) => setImmediate(ok)); // les publications d'amorçage passent avant
      const avant = { fichiers: listage(), publies: publies.length, journal: w.journal.length, requetes: w.faux.requetes.length };
      await rejet(w.m.relancer(), TEXTE_403);
      await new Promise<void>((ok) => setImmediate(ok));
      await new Promise<void>((ok) => setImmediate(ok));
      assert.deepEqual(w.journal.slice(avant.journal), [MOT_NON_OFFERTE], 'une seule ligne, fermée');
      assert.equal(interne(w.m).relanceSession, null);
      assert.equal((w.m as unknown as { relanceDerniere: unknown }).relanceDerniere, null);
      assert.equal(publies.length, avant.publies, 'aucun bump : rien de publié');
      assert.deepEqual(listage(), avant.fichiers);
      assert.equal(w.faux.requetes.length, avant.requetes, 'aucune requête vers la ville');
      assert.deepEqual(w.faux.interdits, []);
      // Un second refus n'ajoute que sa propre ligne : rien ne s'est posé, donc ni « en cours » ni « trop proche ».
      await rejet(w.m.relancer(), TEXTE_403);
      assert.deepEqual(w.journal.slice(avant.journal), [MOT_NON_OFFERTE, MOT_NON_OFFERTE]);
    }
  });
});

describe('les trames de l’état (E-6, REQ-005, REQ-007)', () => {
  it('éteinte : ni `relance` ni `relance_permise` ; allumée au repos : la même trame plus `relance_permise: true`', async () => {
    const eteinte = await monde({ cfg: { relance: false } });
    const absente = await monde({ cfg: { relance: undefined } });
    const allumee = await monde({ cfg: { relance: true } });
    for (const w of [eteinte, absente]) {
      const e = w.m.etat();
      assert.equal('relance' in e, false);
      assert.equal('relance_permise' in e, false);
    }
    const e0 = sansHorloge(eteinte.m.etat());
    assert.deepEqual(sansHorloge(absente.m.etat()), e0);
    assert.deepEqual(sansHorloge(allumee.m.etat()), { ...e0, relance_permise: true });
    assert.equal(allumee.m.etat().relance_permise, true);
    assert.equal(relanceDe(allumee.m), undefined, 'au repos, le champ `relance` de #116 reste omis');
  });

  it('allumée en relance : le champ `relance` de #116 est là, avec `relance_permise`', async () => {
    const w = await monde({ cfg: { relance: true } });
    await w.m.relancer();
    const e = w.m.etat();
    assert.equal(e.relance_permise, true);
    assert.equal(relanceDe(w.m)?.etat, 'demandée');
    assert.deepEqual(w.faux.interdits, []);
  });
});
