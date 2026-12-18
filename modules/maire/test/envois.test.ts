// Le magasin des envois par maire (gc-cockpit#105), sous node : commande, minuteries et stockage injectés, promesses réglées par
// l'essai lui-même, aucune attente d'horloge. Noms factices seulement.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BORNE_SUIVI_MS, bulleRevenue, creerEnvois, DELAI_RECU_MS, ENTREE_VIDE, LIBELLE_BULLE, LIBELLE_POSITION, libelleBulle, MOTIF_SUIVI, NOM_POSITION, NOM_REMIS, rattraper, type Bulle, type Commande, type Livraison, type PositionPubliee } from '../web/envois.ts';
import { versBrouillon as versBrouillonDe, type Tour } from '../web/fil.ts';
import type { Puce } from '../web/pieces.ts';
import { cleBrouillon, CLE_BROUILLON_BASE } from '../web/roster.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const M3 = 'projet-b/maire-3';
const UN = ''; // un seul maire

interface Differe<T = unknown> {
  promesse: Promise<T>;
  ok: (v?: T) => void;
  ko: (message: string) => void;
}
const differe = <T = unknown>(): Differe<T> => {
  let ok!: (v?: T) => void;
  let ko!: (m: string) => void;
  const promesse = new Promise<T>((res, rej) => {
    ok = (v) => res(v as T);
    ko = (m) => rej(new Error(m));
  });
  return { promesse, ok, ko };
};
// Attend un état observé, au plus `max` tours de la boucle d'événements : une borne en tours, jamais un délai.
const jusqua = async (cond: () => boolean, max = 50) => {
  for (let i = 0; i < max && !cond(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(cond(), 'état attendu non atteint');
};
const tours = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

// Une commande factice : compte ses appels, rend des promesses que l'essai règle.
const faux = () => {
  const appels: { nom: string; args: unknown }[] = [];
  const attentes: Differe[] = [];
  const cmd: Commande = (nom, args) => {
    appels.push({ nom, args });
    const d = differe();
    attentes.push(d);
    return d.promesse;
  };
  return { cmd, appels, attentes };
};

const monde = (initial: Record<string, string> = {}, refuse = false) => {
  const rappels: { f: () => void; ms: number }[] = [];
  const stock = new Map(Object.entries(initial));
  const stockage = {
    getItem: (k: string) => stock.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuse) throw new Error('refusé');
      stock.set(k, v);
    },
    removeItem: (k: string) => void stock.delete(k),
  };
  const pieces = { envoyees: [] as Puce[][], echecs: [] as { lot: Puce[]; message: string }[] };
  let n = 0;
  const magasin = creerEnvois({
    suivi: () => (++n).toString(16).padStart(8, '0'), // 00000001, 00000002… : de quoi écrire les issues du serveur
    minuterie: (f, ms) => void rappels.push({ f, ms }),
    stockage: () => stockage,
    pieces: { envoyees: (lot) => void pieces.envoyees.push(lot), echec: (lot, message) => void pieces.echecs.push({ lot, message }) },
  });
  const declencher = (ms: number) => {
    const faits = rappels.filter((r) => r.ms === ms);
    for (const r of faits) rappels.splice(rappels.indexOf(r), 1);
    for (const r of faits) r.f();
  };
  return { magasin, rappels, stock, pieces, declencher };
};

const puce = (nom: string): Puce => ({ cle: 1, nom, taille: 10, etat: 'envoi', octets: 10, ctrl: new AbortController(), maire: '', piece: { id: 'p', jour: 'j', nom, type: 't', taille: 10 } });
const tour = (n: number, text: string, role: 'user' | 'assistant' = 'user'): Tour => ({ n, role, text, tool: false });
const cleB = (cle: string) => cleBrouillon(cle === '' ? null : cle);

const opts = (cmd: Commande, texte: string, plus: Partial<{ lot: Puce[]; bulle: boolean; apres: number }> = {}) => ({
  cmd,
  texte,
  lot: plus.lot ?? [],
  bulle: plus.bulle ?? true,
  apres: plus.apres ?? 3,
  args: { message: texte },
});

for (const [titre, A, B] of [
  ['deux maires', M1, M2],
  ['un seul maire', UN, UN],
] as const) {
  const deux = A !== B;
  describe(`(a) succès après changement de maire : ${titre}`, () => {
    it('la bulle suit le maire du clic, passe à « reçu ✓ », se purge sans doublon, ou disparaît à 60 s', async () => {
      const { magasin, declencher, pieces } = monde();
      const f = faux();
      const demonter = magasin.monter(A);
      const lot = [puce('a.png')];
      magasin.envoyer(A, opts(f.cmd, 'bonjour', { lot }));
      assert.deepEqual(magasin.lire(A).bulles.map((b) => [b.text, b.etat, b.apres, b.pieces]), [['bonjour', 'envoi…', 3, [{ nom: 'a.png', taille: 10 }]]]);
      demonter();
      const demonter2 = magasin.monter(B);
      f.attentes[0].ok({});
      await jusqua(() => magasin.lire(A).bulles[0]?.etat === 'reçu ✓');
      if (deux) assert.equal(magasin.lire(B), ENTREE_VIDE, 'rien chez l’autre maire');
      assert.deepEqual(pieces.envoyees, [lot]);
      // le fil renvoie le message : la bulle part, une seule fois, sans doublon
      magasin.purger(A, [tour(2, 'bonjour'), tour(5, 'autre chose'), tour(6, 'bonjour', 'assistant')]);
      assert.equal(magasin.lire(A).bulles.length, 1, 'ni un tour trop ancien ni celui du maire ne la retire');
      magasin.purger(A, [tour(4, 'bonjour  tout\nle monde'), tour(5, 'bonjour')]);
      assert.equal(magasin.lire(A).bulles.length, 0);
      declencher(60000); // la minuterie trouve la bulle déjà partie
      assert.equal(magasin.lire(A).bulles.length, 0);
      demonter2();
      assert.equal(magasin.taille(), 0);
    });

    it('sans purge, « reçu ✓ » disparaît au rappel de 60 s', async () => {
      const { magasin, declencher, rappels } = monde();
      const f = faux();
      magasin.envoyer(A, opts(f.cmd, 'salut'));
      f.attentes[0].ok({ status: 'envoye' });
      await jusqua(() => magasin.lire(A).bulles[0]?.etat === 'reçu ✓');
      assert.deepEqual(rappels.map((r) => r.ms), [60000]);
      declencher(60000);
      assert.equal(magasin.lire(A).bulles.length, 0);
      assert.equal(magasin.taille(), 0);
    });

    it('`en_file` : pas de bulle ; commande sans bulle : aucune bulle, mais son échec rend son texte (OQ-6)', async () => {
      const { magasin, stock } = monde();
      const f = faux();
      magasin.envoyer(A, opts(f.cmd, 'un', { bulle: true }));
      f.attentes[0].ok({ status: 'en_file' });
      await jusqua(() => magasin.lire(A).bulles.length === 0);
      assert.equal(magasin.taille(), 0);
      magasin.envoyer(A, opts(f.cmd, '!ls', { bulle: false }));
      assert.equal(magasin.lire(A).bulles.length, 0);
      f.attentes[1].ko('503 en panne');
      await jusqua(() => magasin.lire(A).erreur !== null);
      assert.equal(stock.get(cleB(A)), '!ls');
    });
  });

  describe(`(b) échec après changement de maire : ${titre}`, () => {
    it('texte dans le brouillon de ce maire, erreur lisible, signal sur sa ligne, effacé au retour', async () => {
      const { magasin, stock, pieces } = monde();
      const f = faux();
      const demonter = magasin.monter(A);
      const lot = [puce('b.png')];
      magasin.envoyer(A, opts(f.cmd, 'à rendre', { lot }));
      demonter();
      if (deux) magasin.monter(B);
      f.attentes[0].ko('409 pièce inconnue');
      await jusqua(() => magasin.lire(A).erreur !== null);
      const e = magasin.lire(A);
      assert.equal(e.erreur, '409 pièce inconnue', 'le texte du serveur tel quel');
      assert.equal(e.aRendre, null, 'déjà dans le brouillon');
      assert.equal(e.nonRevu, true);
      assert.equal(e.bulles.length, 0);
      assert.equal(stock.get(cleB(A)), 'à rendre');
      assert.deepEqual([...magasin.echecs()], [A]);
      assert.deepEqual(pieces.echecs, [{ lot, message: '409 pièce inconnue' }]);
      if (deux) assert.equal(stock.get(cleB(B)), undefined, 'le brouillon de l’autre maire n’a pas bougé');
      magasin.monter(A);
      assert.equal(magasin.lire(A).nonRevu, false);
      assert.equal(magasin.lire(A).erreur, '409 pièce inconnue', 'l’erreur reste jusqu’au prochain résultat');
      assert.equal(magasin.echecs().size, 0);
    });

    it('la clé du brouillon : la base pour le maire d’origine, jamais `<base>:`', async () => {
      const { magasin, stock } = monde();
      const f = faux();
      magasin.envoyer(UN, opts(f.cmd, 'x'));
      f.attentes[0].ko('boum');
      await jusqua(() => magasin.lire(UN).erreur === 'boum');
      assert.equal(stock.get(CLE_BROUILLON_BASE), 'x');
      assert.equal(stock.has(`${CLE_BROUILLON_BASE}:`), false);
    });
  });
}

describe('(c) échec avec un brouillon commencé', () => {
  it('conversation non montée : le texte s’ajoute après le brouillon du user', async () => {
    const { magasin, stock } = monde({ [cleB(M1)]: 'bonjour' });
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'texte revenu'));
    f.attentes[0].ko('500');
    await jusqua(() => magasin.lire(M1).erreur !== null);
    assert.equal(stock.get(cleB(M1)), 'bonjour\n\ntexte revenu');
    assert.equal(magasin.lire(M1).aRendre, null);
  });

  it('conversation montée : le magasin n’écrit pas le stockage, `prendre` rend le texte une fois', async () => {
    const { magasin, stock } = monde({ [cleB(M1)]: 'bonjour' });
    const f = faux();
    magasin.monter(M1);
    magasin.envoyer(M1, opts(f.cmd, 'texte revenu'));
    f.attentes[0].ko('500');
    await jusqua(() => magasin.lire(M1).erreur !== null);
    assert.equal(stock.get(cleB(M1)), 'bonjour', 'stockage intact');
    assert.equal(magasin.lire(M1).nonRevu, false, 'l’erreur est déjà sous les yeux');
    assert.equal(magasin.echecs().size, 0);
    const t = magasin.prendre(M1);
    assert.equal(t, 'texte revenu');
    assert.equal(magasin.prendre(M1), null);
    // règle de l'effet de `Chat` (`setMsg((v) => versBrouillon(v, t))`) : la saisie montée est déjà remplie, le texte s'ajoute, le brouillon du user en tête
    assert.equal(versBrouillonDe('bonjour', t as string), 'bonjour\n\ntexte revenu');
  });

  it('stockage refusé : le texte reste en attente, puis `monter` et `prendre` le rendent une fois', async () => {
    const { magasin } = monde({}, true);
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'perdu ?'));
    f.attentes[0].ko('500');
    await jusqua(() => magasin.lire(M1).erreur !== null);
    assert.equal(magasin.lire(M1).aRendre, 'perdu ?');
    assert.equal(magasin.lire(M1).nonRevu, true);
    magasin.monter(M1);
    assert.equal(magasin.prendre(M1), 'perdu ?');
    assert.equal(magasin.prendre(M1), null);
  });

  it('deux échecs de suite avant le retour : les deux textes, dans l’ordre (stockage ou attente)', async () => {
    for (const refuse of [false, true]) {
      const { magasin, stock } = monde({}, refuse);
      const f = faux();
      magasin.envoyer(M1, opts(f.cmd, 'premier'));
      magasin.envoyer(M1, opts(f.cmd, 'second'));
      f.attentes[0].ko('500');
      f.attentes[1].ko('500');
      await jusqua(() => magasin.lire(M1).bulles.length === 0 && magasin.lire(M1).erreur !== null);
      const t = refuse ? magasin.lire(M1).aRendre : stock.get(cleB(M1));
      assert.equal(t, 'premier\n\nsecond');
    }
  });

  it('montée pendant l’envoi : les deux textes s’accumulent pour `prendre`', async () => {
    const { magasin, stock } = monde();
    const f = faux();
    magasin.monter(M1);
    magasin.envoyer(M1, opts(f.cmd, 'un'));
    magasin.envoyer(M1, opts(f.cmd, 'deux'));
    f.attentes[0].ko('x');
    f.attentes[1].ko('x');
    await jusqua(() => magasin.lire(M1).aRendre === 'un\n\ndeux');
    assert.equal(stock.size, 0);
  });
});

describe('(d) l’identité du clic et un seul appel', () => {
  it('seule la commande du maire du clic part, une fois, quoi qu’il arrive ensuite', async () => {
    const { magasin } = monde();
    const f1 = faux();
    const f2 = faux();
    magasin.monter(M1);
    magasin.envoyer(M1, opts(f1.cmd, 'pour maire-1'));
    magasin.monter(M2);
    assert.equal(f1.appels.length, 1);
    assert.deepEqual(f1.appels[0], { nom: 'maire.envoyer', args: { message: 'pour maire-1', suivi: '00000001' } }); // #106 : le clic tire son `suivi`
    assert.equal(f2.appels.length, 0);
    f1.attentes[0].ko('refus');
    await jusqua(() => magasin.lire(M1).erreur === 'refus');
    assert.equal(magasin.lire(M2), ENTREE_VIDE);
    assert.equal(f1.appels.length, 1);
    assert.equal(f2.appels.length, 0);
  });

  it('rien ne repart de soi-même : démontage, remontage, lectures, `prendre`, échec', async () => {
    const { magasin } = monde({}, true);
    const f = faux();
    const d = magasin.monter(M1);
    magasin.envoyer(M1, opts(f.cmd, 'une fois'));
    d();
    magasin.lire(M1);
    magasin.echecs();
    f.attentes[0].ko('x');
    await jusqua(() => magasin.lire(M1).erreur === 'x');
    magasin.monter(M1);
    magasin.prendre(M1);
    magasin.purger(M1, []);
    await tours();
    assert.equal(f.appels.length, 1);
  });

  it('une commande qui lève tout de suite vaut un échec, sans deuxième appel', async () => {
    const { magasin } = monde();
    let n = 0;
    magasin.envoyer(M1, opts(() => {
      n++;
      throw new Error('levée');
    }, 'texte'));
    await jusqua(() => magasin.lire(M1).erreur === 'levée');
    assert.equal(n, 1);
  });

  it('les pièces ne vont qu’à leur maire', async () => {
    const { magasin, pieces } = monde();
    const f = faux();
    const lot1 = [puce('un.png')];
    const lot2 = [puce('deux.png')];
    magasin.envoyer(M1, opts(f.cmd, 'a', { lot: lot1 }));
    magasin.envoyer(M2, opts(f.cmd, 'b', { lot: lot2 }));
    f.attentes[0].ok({});
    f.attentes[1].ko('refus');
    await jusqua(() => magasin.lire(M2).erreur === 'refus' && magasin.lire(M1).bulles[0]?.etat === 'reçu ✓');
    assert.deepEqual(pieces.envoyees, [lot1]);
    assert.deepEqual(pieces.echecs, [{ lot: lot2, message: 'refus' }]);
  });
});

describe('(e) `act` : réponses aux questions et aux approbations', () => {
  const rep = (cmd: Commande) => ({ cmd, nom: 'maire.repondre', args: { reponse: 'oui' } });

  it('en vol retrouvé, une seule réponse à la fois, « ✓ envoyé » puis effacé à 3 s', async () => {
    const { magasin, declencher, rappels } = monde();
    const f = faux();
    const d = magasin.monter(M1);
    magasin.repondre(M1, rep(f.cmd));
    d();
    assert.equal(magasin.lire(M1).reponse, 'envoi…');
    magasin.repondre(M1, rep(f.cmd));
    assert.equal(f.appels.length, 1, 'aucune seconde réponse en vol');
    f.attentes[0].ok();
    await jusqua(() => magasin.lire(M1).reponse === '✓ envoyé');
    assert.deepEqual(rappels.map((r) => r.ms), [3000]);
    declencher(3000);
    assert.equal(magasin.lire(M1).reponse, null);
    assert.equal(magasin.taille(), 0);
  });

  it('la minuterie d’une réponse ancienne n’efface pas une réponse plus récente', async () => {
    const { magasin, rappels } = monde();
    const f = faux();
    magasin.repondre(M1, rep(f.cmd));
    f.attentes[0].ok();
    await jusqua(() => magasin.lire(M1).reponse === '✓ envoyé');
    magasin.repondre(M1, rep(f.cmd));
    assert.equal(magasin.lire(M1).reponse, 'envoi…');
    f.attentes[1].ok();
    await jusqua(() => magasin.lire(M1).reponse === '✓ envoyé' && rappels.length === 2);
    rappels[0].f(); // la première minuterie : sans effet
    assert.equal(magasin.lire(M1).reponse, '✓ envoyé');
    rappels[1].f();
    assert.equal(magasin.lire(M1).reponse, null);
  });

  it('échec : erreur posée, signalée si le maire n’est pas monté, aucun texte rendu', async () => {
    const { magasin, stock } = monde();
    const f = faux();
    magasin.repondre(M1, rep(f.cmd));
    magasin.monter(M2);
    f.attentes[0].ko('403 refusé');
    await jusqua(() => magasin.lire(M1).erreur !== null);
    const e = magasin.lire(M1);
    assert.deepEqual([e.reponse, e.erreur, e.nonRevu, e.aRendre], [null, '403 refusé', true, null]);
    assert.deepEqual([...magasin.echecs()], [M1]);
    assert.equal(stock.size, 0);
    assert.equal(f.appels.length, 1, 'rien n’est renvoyé');
    // un nouveau résultat efface l'erreur
    magasin.repondre(M1, rep(f.cmd));
    f.attentes[1].ok();
    await jusqua(() => magasin.lire(M1).erreur === null);
  });

  it('un succès d’envoi efface l’erreur du maire, pas celle d’un autre', async () => {
    const { magasin } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'un'));
    magasin.envoyer(M2, opts(f.cmd, 'deux'));
    f.attentes[0].ko('e1');
    f.attentes[1].ko('e2');
    await jusqua(() => magasin.lire(M1).erreur === 'e1' && magasin.lire(M2).erreur === 'e2');
    magasin.envoyer(M1, opts(f.cmd, 'trois'));
    f.attentes[2].ok({});
    await jusqua(() => magasin.lire(M1).erreur === null);
    assert.equal(magasin.lire(M2).erreur, 'e2');
  });
});

describe('vues stables et notifications', () => {
  it('deux `lire` successifs rendent le même objet ; `echecs` aussi', async () => {
    const { magasin } = monde();
    assert.equal(magasin.lire(M3), ENTREE_VIDE);
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'x'));
    assert.equal(magasin.lire(M1), magasin.lire(M1));
    assert.equal(magasin.echecs(), magasin.echecs());
    f.attentes[0].ko('e');
    await jusqua(() => magasin.lire(M1).erreur === 'e');
    const e = magasin.lire(M1);
    const ens = magasin.echecs();
    assert.equal(magasin.lire(M1), e);
    assert.equal(magasin.echecs(), ens);
  });

  it('`purger`, `prendre`, `monter` ne notifient que si l’état change', async () => {
    const { magasin } = monde({}, true);
    let n = 0;
    const quitter = magasin.abonner(() => void n++);
    magasin.purger(M1, [tour(9, 'rien')]);
    magasin.prendre(M1);
    const d = magasin.monter(M1);
    d();
    magasin.oublier(M1, 'rien');
    assert.equal(n, 0);
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'x'));
    assert.equal(n, 1);
    magasin.purger(M1, [tour(9, 'sans rapport')]);
    assert.equal(n, 1);
    f.attentes[0].ko('e');
    await jusqua(() => magasin.lire(M1).erreur === 'e');
    const avant = n;
    magasin.monter(M1); // nonRevu passe à faux : une notification
    assert.equal(n, avant + 1);
    magasin.monter(M1); // déjà revu : aucune
    assert.equal(n, avant + 1);
    assert.equal(magasin.prendre(M1), 'x');
    assert.equal(n, avant + 2);
    magasin.prendre(M1);
    assert.equal(n, avant + 2);
    quitter();
    magasin.oublier(M1, 'x');
    assert.equal(n, avant + 2, 'désabonné');
  });

  it('`oublier` retire la bulle du texte annulé', () => {
    const { magasin } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'à  annuler'));
    magasin.envoyer(M1, opts(f.cmd, 'à garder'));
    magasin.oublier(M1, 'à annuler');
    assert.deepEqual(magasin.lire(M1).bulles.map((b) => b.text), ['à garder']);
  });

  it('`démonter` deux fois ne décompte qu’une fois', () => {
    const { magasin } = monde();
    const d1 = magasin.monter(M1);
    const d2 = magasin.monter(M1);
    d1();
    d1();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'x'));
    f.attentes[0].ko('e');
    return jusqua(() => magasin.lire(M1).erreur === 'e').then(() => {
      assert.equal(magasin.lire(M1).nonRevu, false, 'une conversation reste montée');
      d2();
      assert.equal(magasin.lire(M1).aRendre, 'x');
    });
  });
});

describe('bornes', () => {
  it('le magasin revient à zéro après succès purgés, échecs suivis d’un succès, `prendre` et montages', async () => {
    const { magasin, declencher } = monde({}, true);
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'a'));
    magasin.envoyer(M2, opts(f.cmd, 'b'));
    magasin.envoyer(M3, opts(f.cmd, 'c'));
    f.attentes[0].ok({});
    f.attentes[1].ko('e');
    f.attentes[2].ok({ status: 'en_file' });
    await jusqua(() => magasin.lire(M2).erreur !== null && magasin.lire(M1).bulles[0]?.etat === 'reçu ✓' && magasin.lire(M3).bulles.length === 0);
    magasin.purger(M1, [tour(9, 'a')]);
    assert.equal(magasin.taille(), 1, 'ne reste que l’échec de maire-2');
    magasin.envoyer(M2, opts(f.cmd, 'b2'));
    f.attentes[3].ok({});
    await jusqua(() => magasin.lire(M2).erreur === null);
    const d = magasin.monter(M2); // nonRevu faux, aRendre pris
    assert.equal(magasin.prendre(M2), 'b');
    magasin.purger(M2, [tour(12, 'b2')]);
    d();
    declencher(60000);
    assert.equal(magasin.taille(), 0);
    assert.equal(magasin.echecs().size, 0);
    for (const c of [M1, M2, M3, UN]) assert.equal(magasin.lire(c), ENTREE_VIDE);
  });
});

describe('`bulleRevenue`', () => {
  const b = (text: string, plus: Partial<Bulle> = {}): Bulle => ({ id: 1, text, apres: 2, etat: 'reçu ✓', ...plus });
  it('compare le texte écrasé des tours user plus récents', () => {
    assert.equal(bulleRevenue(b('a  b'), [tour(3, 'dit : a\nb !')]), true);
    assert.equal(bulleRevenue(b('a b'), [tour(2, 'a b')]), false);
    assert.equal(bulleRevenue(b('a b'), [tour(3, 'a b', 'assistant')]), false);
    assert.equal(bulleRevenue(b('a b'), [{ ...tour(3, 'a b'), tool: true }]), false);
  });
  it('pièces seules : la ligne de la première pièce', () => {
    const p = b('', { pieces: [{ nom: 'a.png', taille: 1 }] });
    assert.equal(bulleRevenue(p, [tour(3, 'voici\n[Pièce jointe : a.png] (1 o)')]), true);
    assert.equal(bulleRevenue(p, [tour(3, 'sans rapport')]), false);
  });
});

// ── « Remis » et le suivi de la livraison (#106, WI-3 : BR-13, BR-16 à BR-22 ; AC-6 à AC-9 ; C-1 partie 1, C-3) ──
// Le serveur répond `{status: 'remis', id}` à l'accusé, puis publie l'issue dans `maire.etat.livraisons` : la page (`suivi.tsx`) la
// donne à `issues()`. Ici, sous node : la commande est factice, les issues sont écrites par l'essai, les minuteries sont injectées.
describe('« remis » et le suivi de la livraison (#106)', () => {
  const remis = (id: string) => ({ status: 'remis', id });
  const livre = (id: string): Livraison => ({ id, etat: 'livre' });
  const echec = (id: string, erreur: string): Livraison => ({ id, etat: 'echec', erreur });
  const etatBulle = (magasin: ReturnType<typeof monde>['magasin'], cle: string) => magasin.lire(cle).bulles.map((b) => b.etat);

  it('« envoi… » → « remis » → « reçu ✓ » : un `suivi` part, les pièces attendent l’issue, la bulle part à 60 s', async () => {
    const { magasin, pieces, declencher } = monde();
    const f = faux();
    const lot = [puce('a.png')];
    magasin.envoyer(M1, opts(f.cmd, 'bonjour', { lot }));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    assert.match(suivi, MOTIF_SUIVI);
    assert.equal(f.appels[0].nom, 'maire.envoyer');
    assert.deepEqual(etatBulle(magasin, M1), ['envoi…']);
    assert.equal(magasin.enSuivi().size, 0, 'rien n’est suivi avant la réponse « remis »');
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => etatBulle(magasin, M1)[0] === 'remis');
    assert.deepEqual([...magasin.enSuivi()], [M1]);
    assert.equal(pieces.envoyees.length, 0, 'les pièces attendent l’issue');
    assert.equal(magasin.lire(M1).erreur, null);
    magasin.issues(M1, [livre(suivi)]);
    assert.deepEqual(etatBulle(magasin, M1), ['reçu ✓']);
    assert.equal(pieces.envoyees.length, 1);
    assert.equal(pieces.envoyees[0], lot);
    assert.equal(magasin.enSuivi().size, 0);
    assert.equal(f.appels.length, 1, 'un seul appel de maire.envoyer');
    declencher(DELAI_RECU_MS);
    assert.equal(magasin.lire(M1).bulles.length, 0);
    declencher(BORNE_SUIVI_MS); // la minuterie de borne trouve un suivi clos : rien
    assert.equal(magasin.taille(), 0);
  });

  it('« remis » puis échec : le texte revient au brouillon de maire-1 pendant que maire-2 est monté, et le signal part à la colonne', async () => {
    const { magasin, stock, pieces } = monde();
    const f = faux();
    magasin.monter(M2);
    magasin.envoyer(M1, opts(f.cmd, 'pour maire-1', { lot: [puce('b.png')] }));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => etatBulle(magasin, M1)[0] === 'remis');
    magasin.issues(M1, [echec(suivi, 'pending interaction')]);
    assert.equal(magasin.lire(M1).erreur, 'pending interaction');
    assert.equal(magasin.lire(M1).bulles.length, 0);
    assert.equal(stock.get(cleB(M1)), 'pour maire-1', 'le texte est dans le brouillon de maire-1');
    assert.equal(stock.get(cleB(M2)), undefined, 'et pas dans celui de maire-2');
    assert.equal(magasin.echecs().has(M1), true);
    assert.equal(pieces.echecs.length, 1);
    assert.equal(pieces.echecs[0].message, 'pending interaction');
    assert.equal(f.appels.length, 1, 'rien n’est renvoyé');
    assert.equal(magasin.enSuivi().size, 0);
  });

  it('C-3 : un `submit` refusé aussitôt donne « remis » puis un échec après « remis », jamais un rejet de la commande', async () => {
    const { magasin } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'refusé vite'));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi)); // l'accusé précède le refus : la commande n'est pas rejetée
    await jusqua(() => etatBulle(magasin, M1)[0] === 'remis');
    assert.equal(magasin.lire(M1).erreur, null, 'pas d’erreur tant que l’issue n’est pas là');
    magasin.issues(M1, [echec(suivi, 'connexion refusée')]);
    assert.equal(magasin.lire(M1).erreur, 'connexion refusée');
    assert.equal(magasin.lire(M1).bulles.length, 0);
  });

  it('un refus de garde reste un rejet avant « remis » : le chemin d’échec de #105, aucun suivi', async () => {
    const { magasin, stock } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'refusé'));
    f.attentes[0].ko('question ouverte');
    await jusqua(() => magasin.lire(M1).erreur === 'question ouverte');
    assert.equal(stock.get(cleB(M1)), 'refusé');
    assert.equal(magasin.enSuivi().size, 0);
  });

  it('sans issue à BORNE_SUIVI_MS : « issue inconnue », jamais un échec, texte non rendu ; la bulle part 60 s après', async () => {
    const { magasin, stock, declencher } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'lent'));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => etatBulle(magasin, M1)[0] === 'remis');
    declencher(BORNE_SUIVI_MS);
    assert.deepEqual(etatBulle(magasin, M1), ['issue inconnue']);
    assert.equal(magasin.lire(M1).erreur, null, 'pas un échec');
    assert.equal(stock.get(cleB(M1)), undefined, 'texte non rendu : il est peut-être livré');
    assert.equal(magasin.echecs().size, 0);
    assert.deepEqual([...magasin.enSuivi()], [M1], 'une bulle « issue inconnue » reste suivie');
    assert.match(LIBELLE_BULLE['issue inconnue'], /issue inconnue : vérifie le terminal du maire/);
    declencher(DELAI_RECU_MS);
    assert.equal(magasin.lire(M1).bulles.length, 0);
    assert.equal(magasin.enSuivi().size, 0, 'la bulle partie, plus rien n’est suivi');
    assert.equal(magasin.taille(), 0);
  });

  it('C-1 : « issue inconnue » puis échec tardif → le texte est rendu, l’erreur dite, la colonne signalée', async () => {
    const { magasin, stock, pieces, declencher } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'texte à ne pas perdre', { lot: [puce('c.png')] }));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => etatBulle(magasin, M1)[0] === 'remis');
    declencher(BORNE_SUIVI_MS);
    assert.deepEqual(etatBulle(magasin, M1), ['issue inconnue']);
    magasin.issues(M1, [echec(suivi, 'délai dépassé')]);
    assert.equal(magasin.lire(M1).erreur, 'délai dépassé');
    assert.equal(magasin.lire(M1).bulles.length, 0);
    assert.equal(stock.get(cleB(M1)), 'texte à ne pas perdre');
    assert.equal(magasin.echecs().has(M1), true);
    assert.equal(pieces.echecs.length, 1);
    declencher(DELAI_RECU_MS); // la minuterie de retrait trouve la bulle partie : rien
    assert.equal(magasin.enSuivi().size, 0);
  });

  it('C-1 : « issue inconnue » puis livraison tardive → « reçu ✓ » ; la minuterie de retrait de l’ancienne bulle ne la coupe pas trop tôt', async () => {
    const { magasin, rappels, declencher } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'tardif'));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => etatBulle(magasin, M1)[0] === 'remis');
    declencher(BORNE_SUIVI_MS);
    magasin.issues(M1, [livre(suivi)]);
    assert.deepEqual(etatBulle(magasin, M1), ['reçu ✓']);
    assert.equal(rappels.filter((r) => r.ms === DELAI_RECU_MS).length, 2, 'deux minuteries de 60 s : celle de l’inconnue, celle du « reçu ✓ »');
    // la première (posée à « issue inconnue ») se déclenche : la bulle est « reçu ✓ », elle reste
    const [premiere] = rappels.filter((r) => r.ms === DELAI_RECU_MS);
    rappels.splice(rappels.indexOf(premiere), 1);
    premiere.f();
    assert.deepEqual(etatBulle(magasin, M1), ['reçu ✓']);
    declencher(DELAI_RECU_MS);
    assert.equal(magasin.lire(M1).bulles.length, 0);
    assert.equal(magasin.taille(), 0);
  });

  it('purge par le fil : « remis » comme les autres états ; le message est dans le fil, un échec tardif ne rend pas son texte', async () => {
    const { magasin, stock, pieces, declencher } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'revenu par le fil', { apres: 3 }));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => etatBulle(magasin, M1)[0] === 'remis');
    magasin.purger(M1, [tour(4, 'revenu par le fil')]);
    assert.equal(magasin.lire(M1).bulles.length, 0);
    assert.deepEqual([...magasin.enSuivi()], [M1], 'l’issue reste attendue (pièces, erreur)');
    magasin.issues(M1, [echec(suivi, 'activité non observée')]);
    assert.equal(stock.get(cleB(M1)), undefined, 'pas de doublon dans le brouillon : le message est dans le fil');
    assert.equal(magasin.lire(M1).erreur, 'activité non observée');
    assert.equal(pieces.echecs.length, 1);
    declencher(BORNE_SUIVI_MS);
    assert.equal(magasin.taille(), 1 /* l'erreur reste jusqu'au prochain résultat */);
  });

  it('une issue répétée, un id inconnu ou celui d’un autre maire sont ignorés ; rien n’est relancé', async () => {
    const { magasin, pieces } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'un'));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => etatBulle(magasin, M1)[0] === 'remis');
    magasin.issues(M2, [livre(suivi)]); // l'issue d'un autre maire ne s'applique pas à cette bulle
    assert.deepEqual(etatBulle(magasin, M1), ['remis']);
    magasin.issues(M1, [livre('deadbeef'), echec('cafecafe', 'x')]);
    assert.deepEqual(etatBulle(magasin, M1), ['remis']);
    magasin.issues(M1, [livre(suivi), livre(suivi), echec(suivi, 'tard')]);
    assert.deepEqual(etatBulle(magasin, M1), ['reçu ✓']);
    assert.equal(magasin.lire(M1).erreur, null, 'l’échec répété après la livraison est ignoré');
    assert.equal(pieces.envoyees.length, 1, 'les pièces ne sont réglées qu’une fois');
    assert.equal(f.appels.length, 1);
    magasin.issues(M1, undefined); // aucune livraison publiée
    assert.equal(f.appels.length, 1);
  });

  it('démontage simulé puis retour : « remis » est retrouvé, l’issue s’applique à ce maire', async () => {
    const { magasin } = monde();
    const f = faux();
    const demonter = magasin.monter(M1);
    magasin.envoyer(M1, opts(f.cmd, 'je pars'));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => etatBulle(magasin, M1)[0] === 'remis');
    demonter();
    magasin.monter(M2)();
    assert.deepEqual(etatBulle(magasin, M1), ['remis'], 'l’état de l’envoi survit à Chat');
    assert.deepEqual([...magasin.enSuivi()], [M1]);
    magasin.monter(M1);
    assert.deepEqual(etatBulle(magasin, M1), ['remis']);
    assert.equal(f.appels.length, 1);
  });

  it('une bulle sans pièce ni texte rendu (commande sans bulle) reste suivie : son échec rend son texte (OQ-6)', async () => {
    const { magasin, stock } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, '/compact', { bulle: false }));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => magasin.enSuivi().size === 1);
    assert.equal(magasin.lire(M1).bulles.length, 0);
    magasin.issues(M1, [echec(suivi, 'refus')]);
    assert.equal(stock.get(cleB(M1)), '/compact');
    assert.equal(magasin.enSuivi().size, 0);
  });

  it('un serveur d’avant #106 (autre réponse) : « reçu ✓ » comme avant, rien n’est suivi', async () => {
    const { magasin, pieces } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, 'ancien serveur'));
    f.attentes[0].ok({ status: 'accepted' });
    await jusqua(() => etatBulle(magasin, M1)[0] === 'reçu ✓');
    assert.equal(pieces.envoyees.length, 1);
    assert.equal(magasin.enSuivi().size, 0);
  });

  it('`en_file` : pas de bulle, pas de suivi', async () => {
    const { magasin } = monde();
    const f = faux();
    magasin.envoyer(M1, opts(f.cmd, '/compact', { bulle: false }));
    f.attentes[0].ok({ status: 'en_file', id: 'x' });
    await jusqua(() => f.attentes.length === 1);
    await tours();
    assert.equal(magasin.enSuivi().size, 0);
    assert.equal(magasin.lire(M1), ENTREE_VIDE);
  });

  it('le suivi tire un identifiant de 8 caractères hexadécimaux, sans doublon sur plusieurs clics (défaut du navigateur)', async () => {
    const magasin = creerEnvois({ minuterie: () => undefined, stockage: () => undefined, pieces: { envoyees: () => undefined, echec: () => undefined } });
    const f = faux();
    const vus = new Set<string>();
    for (let i = 0; i < 50; i++) {
      magasin.envoyer(M1, opts(f.cmd, `m${i}`));
      const s = (f.appels[i].args as { suivi: string }).suivi;
      assert.match(s, MOTIF_SUIVI);
      vus.add(s);
    }
    assert.equal(vus.size, 50);
  });

  it('nom accessible : « remis, livraison en cours », jamais « remis à Gas City »', () => {
    assert.equal(NOM_REMIS, 'remis, livraison en cours');
    assert.doesNotMatch(NOM_REMIS, /Gas City/);
    assert.equal(LIBELLE_BULLE.remis, 'remis');
  });

  it('vues stables : `enSuivi` rend le même ensemble tant que rien ne change ; `issues` ne notifie que sur changement', async () => {
    const { magasin } = monde();
    const f = faux();
    let notifs = 0;
    magasin.abonner(() => void notifs++);
    const a = magasin.enSuivi();
    assert.equal(magasin.enSuivi(), a);
    magasin.envoyer(M1, opts(f.cmd, 'x'));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => magasin.enSuivi().size === 1);
    const b = magasin.enSuivi();
    assert.notEqual(b, a);
    assert.equal(magasin.enSuivi(), b);
    const avant = notifs;
    const e = magasin.lire(M1);
    magasin.issues(M1, [livre('00000fff')]); // inconnue
    magasin.issues(M1, []);
    assert.equal(notifs, avant, 'aucune notification sans changement');
    assert.equal(magasin.lire(M1), e, 'deux lectures rendent le même objet');
    magasin.issues(M1, [livre(suivi)]);
    assert.ok(notifs > avant);
    assert.notEqual(magasin.enSuivi(), b);
  });

  // F-1 : le texte d'un envoi échoué, rendu au brouillon pendant que la conversation se monte, ne doit pas être réécrasé à la frappe.
  describe('F-1 : un texte rendu entre le rendu et le montage', () => {
    it('rendu (lecture v0), échec (écriture, v1), montage (v1 > v0 : relire), frappe : le texte rendu est gardé', async () => {
      const { magasin, stock } = monde({ [cleB(M1)]: 'brouillon' });
      const f = faux();
      magasin.envoyer(M1, opts(f.cmd, 'rendu'));
      const v0 = magasin.versionBrouillon(M1);
      const lu = stock.get(cleB(M1)) ?? ''; // `Chat` lit son brouillon au rendu
      f.attentes[0].ko('refus');
      await jusqua(() => magasin.lire(M1).erreur === 'refus'); // personne n'est monté : écriture directe
      assert.equal(magasin.versionBrouillon(M1), v0 + 1);
      const relu = stock.get(cleB(M1)) ?? '';
      assert.equal(relu, 'brouillon\n\nrendu');
      magasin.monter(M1); // l'effet de mise en page : compté dans le commit
      assert.notEqual(magasin.versionBrouillon(M1), v0, 'le montage voit qu’une écriture a eu lieu');
      const msg = rattraper(lu, lu, relu); // la saisie de `Chat`, relue
      assert.equal(msg, 'brouillon\n\nrendu');
      // sans relecture, la saisie de `Chat` serait restée `lu` : la frappe suivante écrirait « lu + lettre » et effacerait le texte rendu
      assert.notEqual(lu, relu);
      assert.equal(`${msg}x`, 'brouillon\n\nrendux', 'la frappe suivante garde le texte rendu');
    });

    it('sans écriture entre le rendu et le montage, la version n’a pas bougé et rien n’est relu', async () => {
      const { magasin } = monde({ [cleB(M1)]: 'brouillon' });
      const v0 = magasin.versionBrouillon(M1);
      magasin.monter(M1);
      assert.equal(magasin.versionBrouillon(M1), v0);
    });

    it('un échec pendant que la conversation est montée n’écrit pas le stockage : la version ne bouge pas, `prendre` rend le texte', async () => {
      const { magasin, stock } = monde();
      const f = faux();
      magasin.monter(M1);
      const v0 = magasin.versionBrouillon(M1);
      magasin.envoyer(M1, opts(f.cmd, 'monté'));
      f.attentes[0].ko('refus');
      await jusqua(() => magasin.lire(M1).erreur === 'refus');
      assert.equal(magasin.versionBrouillon(M1), v0);
      assert.equal(stock.get(cleB(M1)), undefined);
      assert.equal(magasin.lire(M1).aRendre, 'monté', 'le texte à rendre n’est vidé qu’une fois pris');
      assert.equal(magasin.prendre(M1), 'monté');
      assert.equal(magasin.lire(M1).aRendre, null);
    });

    it('la version est par maire', async () => {
      const { magasin } = monde();
      const f = faux();
      magasin.envoyer(M1, opts(f.cmd, 'a'));
      f.attentes[0].ko('refus');
      await jusqua(() => magasin.lire(M1).erreur === 'refus');
      assert.equal(magasin.versionBrouillon(M1), 1);
      assert.equal(magasin.versionBrouillon(M2), 0);
    });

    it('`rattraper` : saisie inchangée → le stockage ; saisie déjà tapée → le texte rendu s’ajoute, sans doublon ni perte', () => {
      assert.equal(rattraper('', '', 'rendu'), 'rendu');
      assert.equal(rattraper('abc', 'abc', 'abc\n\nrendu'), 'abc\n\nrendu');
      assert.equal(rattraper('abc def', 'abc', 'abc\n\nrendu'), 'abc def\n\nrendu', 'la frappe ne perd rien');
      assert.equal(rattraper('abc\n\nrendu', 'abc', 'abc\n\nrendu'), 'abc\n\nrendu', 'déjà là');
      assert.equal(rattraper('xyz\n\nrendu', 'abc', 'abc\n\nrendu'), 'xyz\n\nrendu', 'sans doublon');
      assert.equal(rattraper('abc', 'abc', 'abc'), 'abc');
    });
  });

  // F-2 : un échec qui tombe pendant le démontage doit poser le signal « envoi échoué » de la colonne.
  describe('F-2 : un échec pendant le démontage', () => {
    it('montage, démontage (nettoyage du commit), échec : `echecs()` contient la clé', async () => {
      const { magasin } = monde();
      const f = faux();
      const demonter = magasin.monter(M1); // l'effet de mise en page de Chat
      magasin.envoyer(M1, opts(f.cmd, 'part'));
      demonter(); // le nettoyage s'exécute dans le commit qui retire Chat
      f.attentes[0].ko('refus');
      await jusqua(() => magasin.lire(M1).erreur === 'refus');
      assert.equal(magasin.echecs().has(M1), true, 'personne ne regarde : la colonne le dit');
    });

    it('échec pendant le démontage d’un envoi remis : même signal, même texte rendu', async () => {
      const { magasin, stock } = monde();
      const f = faux();
      const demonter = magasin.monter(M1);
      magasin.envoyer(M1, opts(f.cmd, 'remis puis perdu'));
      const suivi = (f.appels[0].args as { suivi: string }).suivi;
      f.attentes[0].ok(remis(suivi));
      await jusqua(() => etatBulle(magasin, M1)[0] === 'remis');
      demonter();
      magasin.issues(M1, [echec(suivi, 'refus tardif')]);
      assert.equal(magasin.echecs().has(M1), true);
      assert.equal(stock.get(cleB(M1)), 'remis puis perdu');
    });
  });

  it('le magasin revient à zéro en fin de série : issues appliquées, bornes passées, montages défaits', async () => {
    const { magasin, declencher } = monde();
    const f = faux();
    const d = magasin.monter(M1);
    for (let i = 0; i < 3; i++) magasin.envoyer(M1, opts(f.cmd, `m${i}`));
    const ids = f.appels.map((a) => (a.args as { suivi: string }).suivi);
    ids.forEach((id, i) => f.attentes[i].ok(remis(id)));
    await jusqua(() => etatBulle(magasin, M1).every((e) => e === 'remis'));
    assert.equal(magasin.taille(), 2 /* l'entrée de M1, le montage */ + 3 /* les suivis */);
    magasin.issues(M1, [livre(ids[0]), echec(ids[1], 'e')]);
    declencher(BORNE_SUIVI_MS);
    declencher(DELAI_RECU_MS);
    declencher(DELAI_RECU_MS);
    magasin.prendre(M1);
    magasin.envoyer(M1, opts(f.cmd, 'dernier'));
    f.attentes[3].ok({ status: 'en_file' });
    await jusqua(() => magasin.lire(M1).erreur === null);
    magasin.purger(M1, [tour(9, 'm0'), tour(10, 'm1'), tour(11, 'm2')]);
    d();
    declencher(DELAI_RECU_MS);
    assert.equal(magasin.enSuivi().size, 0);
    assert.equal(magasin.taille(), 0);
    assert.equal(magasin.lire(M1), ENTREE_VIDE);
  });
});

// Où est le message (#109, WI-2 : plan §2.10, REQ-013, REQ-015 ; US-3). Le serveur publie `positions` ; la page les applique aux bulles par `suivi`.
// Même harnais que « remis » : commande factice, minuteries injectées, issues et positions écrites par l'essai.
describe('les positions du message sur la bulle (#109)', () => {
  const remis = (id: string) => ({ status: 'remis', id });
  const livre = (id: string): Livraison => ({ id, etat: 'livre' });
  const echec = (id: string, erreur: string): Livraison => ({ id, etat: 'echec', erreur });
  const pos = (id: string, ou: PositionPubliee['ou'], element?: string): PositionPubliee => ({ id, ou, ...(element ? { element } : {}) });
  const bulle = (magasin: ReturnType<typeof monde>['magasin'], cle: string): Bulle => magasin.lire(cle).bulles[0];
  const envoyerRemis = async (m: ReturnType<typeof monde>, cle: string, texte: string) => {
    const f = faux();
    m.magasin.envoyer(cle, opts(f.cmd, texte));
    const suivi = (f.appels[0].args as { suivi: string }).suivi;
    f.attentes[0].ok(remis(suivi));
    await jusqua(() => bulle(m.magasin, cle)?.etat === 'remis');
    return { suivi, f };
  };

  it('la bulle porte le `suivi` tiré au clic ; elle n’a ni mot ni bouton tant que le serveur ne dit rien', async () => {
    const m = monde();
    const { suivi } = await envoyerRemis(m, M1, 'bonjour');
    assert.equal(bulle(m.magasin, M1).suivi, suivi);
    assert.equal(bulle(m.magasin, M1).ou, undefined);
    assert.equal(bulle(m.magasin, M1).element, undefined);
    assert.equal(libelleBulle(bulle(m.magasin, M1)), 'remis', 'l’état de #106 reste sans position');
  });

  it('collé → en file chez le maire (avec l’élément) → pris : les mots, jamais plus avancés que le serveur', async () => {
    const m = monde();
    const { suivi } = await envoyerRemis(m, M1, 'bonjour');
    m.magasin.positions(M1, [pos(suivi, 'collé')]);
    assert.equal(libelleBulle(bulle(m.magasin, M1)), 'collé');
    assert.equal(bulle(m.magasin, M1).element, undefined);
    m.magasin.positions(M1, [pos(suivi, 'en file', 'c3-0a1b2c3d')]);
    assert.deepEqual([bulle(m.magasin, M1).ou, bulle(m.magasin, M1).element], ['en file', 'c3-0a1b2c3d']);
    assert.equal(libelleBulle(bulle(m.magasin, M1)), 'en file chez le maire');
    m.magasin.positions(M1, [pos(suivi, 'pris')]);
    assert.deepEqual([bulle(m.magasin, M1).ou, bulle(m.magasin, M1).element], ['pris', undefined], 'pris : plus d’élément, donc plus de Reprendre');
    assert.equal(libelleBulle(bulle(m.magasin, M1)), 'pris');
  });

  it('les libellés et les noms accessibles sont des mots, un par position (jamais la couleur seule)', () => {
    assert.deepEqual(LIBELLE_POSITION, { collé: 'collé', 'en file': 'en file chez le maire', pris: 'pris', 'issue inconnue': LIBELLE_BULLE['issue inconnue'] });
    assert.equal(NOM_POSITION['en file'], 'en file chez le maire : il le prendra au prochain outil');
    assert.equal(NOM_POSITION.collé, 'collé dans la saisie du maire, en attente d’Entrée');
    assert.equal(NOM_POSITION.pris, 'pris par le maire');
    for (const nom of Object.values(NOM_POSITION)) assert.match(nom, /\p{L}{3}/u);
  });

  it('un `element` n’est retenu que pour « en file » ; une position inconnue de la page ou d’un autre maire est ignorée', async () => {
    const m = monde();
    const { suivi } = await envoyerRemis(m, M1, 'bonjour');
    m.magasin.positions(M1, [pos(suivi, 'pris', 'c1-aaaaaaaa')]);
    assert.equal(bulle(m.magasin, M1).element, undefined);
    m.magasin.positions(M1, [pos('deadbeef', 'en file', 'c9-bbbbbbbb')]);
    assert.equal(bulle(m.magasin, M1).ou, undefined, 'un id inconnu est ignoré (et la position précédente n’est plus publiée)');
    m.magasin.positions(M2, [pos(suivi, 'en file', 'c1-cccccccc')]);
    assert.equal(bulle(m.magasin, M1).ou, undefined, 'une position publiée pour maire-2 ne touche pas la bulle de maire-1');
    m.magasin.positions(M1, [{ id: suivi, ou: 'inventé' as never, element: 'c1-dddddddd' }]);
    assert.equal(bulle(m.magasin, M1).ou, undefined, 'un mot qui n’est pas l’un des quatre est refusé');
  });

  it('quand le serveur ne publie plus la position (repris, purgée, deux envois de même texte), la bulle perd son mot et son bouton', async () => {
    const m = monde();
    const { suivi } = await envoyerRemis(m, M1, 'bonjour');
    m.magasin.positions(M1, [pos(suivi, 'en file', 'c3-0a1b2c3d')]);
    m.magasin.positions(M1, undefined);
    assert.deepEqual([bulle(m.magasin, M1).ou, bulle(m.magasin, M1).element], [undefined, undefined]);
    assert.equal(libelleBulle(bulle(m.magasin, M1)), 'remis');
  });

  it('ne notifie que si quelque chose change ; aucune commande n’est lancée par une position', async () => {
    const m = monde();
    const { suivi, f } = await envoyerRemis(m, M1, 'bonjour');
    let n = 0;
    m.magasin.abonner(() => void n++);
    m.magasin.positions(M1, [pos(suivi, 'collé')]);
    assert.equal(n, 1);
    m.magasin.positions(M1, [pos(suivi, 'collé')]);
    m.magasin.positions(M1, [pos('deadbeef', 'collé')].slice(0, 0));
    assert.equal(n, 2, 'la seconde ne change rien ; la troisième retire la position : une seule notification de plus');
    assert.equal(f.appels.length, 1, 'rien n’est renvoyé');
    const seul = monde();
    let k = 0;
    seul.magasin.abonner(() => void k++);
    seul.magasin.positions(M1, [pos('00000001', 'collé')]);
    assert.equal(k, 0, 'aucune bulle : rien ne change, rien ne notifie');
  });

  it('une bulle suivie par position reste suivie après `livre` : « reçu ✓ » cède la place à « en file » puis à « pris », jusqu’à la minuterie des 60 s', async () => {
    const m = monde();
    const { suivi } = await envoyerRemis(m, M1, 'bonjour');
    assert.deepEqual([...m.magasin.observes()], [M1]);
    m.magasin.issues(M1, [livre(suivi)]);
    assert.equal(m.magasin.enSuivi().size, 0, 'l’issue est lue : plus d’envoi remis');
    assert.deepEqual([...m.magasin.observes()], [M1], 'mais la page lit encore les positions de ce maire');
    assert.equal(libelleBulle(bulle(m.magasin, M1)), 'reçu ✓');
    m.magasin.positions(M1, [pos(suivi, 'en file', 'c3-0a1b2c3d')]);
    assert.equal(libelleBulle(bulle(m.magasin, M1)), 'en file chez le maire');
    m.magasin.positions(M1, [pos(suivi, 'pris')]);
    assert.equal(libelleBulle(bulle(m.magasin, M1)), 'pris');
    m.declencher(BORNE_SUIVI_MS);
    m.declencher(DELAI_RECU_MS);
    assert.equal(m.magasin.lire(M1).bulles.length, 0, 'la minuterie de « reçu ✓ » retire la bulle');
    assert.equal(m.magasin.observes().size, 0);
    assert.equal(m.magasin.taille(), 0);
  });

  it('issue inconnue par la position : le mot existant, la bulle reste suivie, le texte n’est pas rendu ; une issue tardive « echec » le rend encore', async () => {
    const m = monde();
    const { suivi } = await envoyerRemis(m, M1, 'peut-être parti');
    m.magasin.positions(M1, [pos(suivi, 'issue inconnue')]);
    assert.equal(libelleBulle(bulle(m.magasin, M1)), LIBELLE_BULLE['issue inconnue']);
    assert.equal(m.magasin.lire(M1).aRendre, null, 'le message est peut-être parti : jamais rendu au brouillon');
    assert.equal(m.magasin.lire(M1).erreur, null);
    assert.deepEqual([...m.magasin.enSuivi()], [M1], 'toujours suivi');
    m.magasin.issues(M1, [echec(suivi, 'refus tardif')]);
    assert.equal(m.magasin.lire(M1).erreur, 'refus tardif');
  });

  it('le texte rendu sur un échec, les pièces, `suivi` et `livraisons` ne changent pas (REQ-013)', async () => {
    const m = monde();
    const { suivi } = await envoyerRemis(m, M1, 'pour le brouillon');
    m.magasin.positions(M1, [pos(suivi, 'collé')]);
    m.magasin.issues(M1, [echec(suivi, 'connexion refusée')]);
    assert.equal(m.magasin.lire(M1).bulles.length, 0);
    assert.equal(m.stock.get(cleB(M1)), 'pour le brouillon');
    assert.equal(m.magasin.lire(M1).erreur, 'connexion refusée');
    assert.equal(m.magasin.observes().size, 0);
  });

  it('« Reprendre » et « Modifier » : `oublier` retire la bulle, qui ne rend rien si l’issue arrive ensuite', async () => {
    const m = monde();
    const { suivi } = await envoyerRemis(m, M1, 'à reprendre');
    m.magasin.positions(M1, [pos(suivi, 'en file', 'c3-0a1b2c3d')]);
    m.magasin.oublier(M1, 'à reprendre');
    assert.equal(m.magasin.lire(M1).bulles.length, 0);
    m.magasin.issues(M1, [livre(suivi)]);
    assert.equal(m.magasin.lire(M1).aRendre, null);
    assert.equal(m.magasin.taille(), 0);
  });

  it('une bulle sans `suivi` (aucune : toutes en portent) ni maire sans bulle : `positions` ne fait rien', () => {
    const m = monde();
    m.magasin.positions(M1, [pos('00000001', 'collé')]);
    assert.equal(m.magasin.taille(), 0);
    assert.equal(m.magasin.observes().size, 0);
  });
});
