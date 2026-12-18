// Filtre de projet commun (#95, WI-1) : logique pure et magasin, sous node, sans DOM. Noms factices seulement.
// Recettes : AC-1 (groupes et comptes), AC-2 (rangée), AC-3 (stockage qui lève), AC-4 (valeur inconnue), AC-6 (même état partagé).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  CLE_PROJET,
  choixEffectif,
  compter,
  creerFiltre,
  ecrireRetenu,
  groupeDe,
  groupes,
  lireRetenu,
  montre,
  rangeeVisible,
  SANS_PROJET,
  TOUS,
  type CibleStorage,
} from '../src/coeur/filtre-projet.ts';
import { PROJETS_PAR_DEFAUT } from '../src/coeur/projets.ts';
import type { Stockage } from '../src/largeur.ts';

const A = { id: 'projet-a', nom: 'Projet A', rigs: ['rig-a'], maires: ['maire-1'] };
const B = { id: 'projet-b', nom: 'Projet B', rigs: [], maires: ['maire-2'] };
const DEUX = [A, B];
const UN = [A];

// Stockage en mémoire, qui peut lever ou rendre n'importe quoi.
function memoire(initial: Record<string, string> = {}): Stockage & { valeurs: Map<string, string> } {
  const valeurs = new Map(Object.entries(initial));
  return {
    valeurs,
    getItem: (k) => valeurs.get(k) ?? null,
    setItem: (k, v) => void valeurs.set(k, v),
    removeItem: (k) => void valeurs.delete(k),
  };
}
const qui_leve: Stockage = {
  getItem() {
    throw new Error('stockage refusé');
  },
  setItem() {
    throw new Error('quota');
  },
  removeItem() {
    throw new Error('refusé');
  },
};

describe('groupeDe / compter', () => {
  it("l'id d'un projet de la config, sinon « sans projet » (absent, nul, non textuel, inconnu)", () => {
    assert.equal(groupeDe('projet-a', DEUX), 'projet-a');
    for (const v of [undefined, null, '', 'projet-z', 3, {}, ['projet-a'], '__proto__', 'constructor']) assert.equal(groupeDe(v, DEUX), SANS_PROJET, JSON.stringify(v));
  });

  it('sur le projet implicite, un élément `principal` est de ce projet', () => {
    assert.equal(groupeDe('principal', PROJETS_PAR_DEFAUT), 'principal');
    assert.equal(groupeDe(undefined, PROJETS_PAR_DEFAUT), SANS_PROJET);
  });

  it('compte par groupe, sans clé pour un groupe vide', () => {
    assert.deepEqual(compter(['projet-a', 'projet-a', 'projet-b', null, 'zzz', undefined], DEUX), { 'projet-a': 2, 'projet-b': 1, [SANS_PROJET]: 3 });
    assert.deepEqual(compter([], DEUX), {});
    assert.deepEqual(compter(new Set(['projet-b']), DEUX), { 'projet-b': 1 });
  });

  it("TOUS et SANS_PROJET ne sont jamais un id de projet : un élément qui s'en réclame est sans projet", () => {
    assert.equal(groupeDe(TOUS, DEUX), SANS_PROJET);
    assert.equal(groupeDe(SANS_PROJET, DEUX), SANS_PROJET);
  });
});

describe('groupes (AC-1)', () => {
  it('tous, les projets dans l’ordre de la config, puis « sans projet » ; comptes exacts', () => {
    const g = groupes(DEUX, [{ 'projet-b': 2, [SANS_PROJET]: 1 }, { 'projet-a': 3, 'projet-b': 1 }]);
    assert.deepEqual(g, [
      { id: TOUS, nom: 'tous', compte: 7 },
      { id: 'projet-a', nom: 'Projet A', compte: 3 },
      { id: 'projet-b', nom: 'Projet B', compte: 3 },
      { id: SANS_PROJET, nom: 'sans projet', compte: 1 },
    ]);
  });

  it('« sans projet » est absent quand aucun élément n’en est ; un projet sans élément reste, à zéro', () => {
    const g = groupes(DEUX, [{ 'projet-a': 2 }]);
    assert.deepEqual(g.map((x) => [x.id, x.compte]), [[TOUS, 2], ['projet-a', 2], ['projet-b', 0]]);
  });

  it('aucun contributeur : aucun groupe (rien à filtrer sur cet onglet)', () => {
    assert.deepEqual(groupes(DEUX, []), []);
  });

  it('un compte mal formé ou une clé inconnue ne compte pas', () => {
    const g = groupes(DEUX, [{ 'projet-a': -2, 'projet-b': Number.NaN, inconnu: 9, [SANS_PROJET]: 1.9 } as Record<string, number>]);
    assert.deepEqual(g.map((x) => [x.id, x.compte]), [[TOUS, 1], ['projet-a', 0], ['projet-b', 0], [SANS_PROJET, 1]]);
  });
});

describe('rangeeVisible (AC-2)', () => {
  it('le projet implicite : jamais de rangée, même avec des éléments sans projet', () => {
    assert.equal(rangeeVisible(PROJETS_PAR_DEFAUT, groupes(PROJETS_PAR_DEFAUT, [{ principal: 3 }])), false);
    assert.equal(rangeeVisible(PROJETS_PAR_DEFAUT, groupes(PROJETS_PAR_DEFAUT, [{ principal: 3, [SANS_PROJET]: 1 }])), false);
    assert.equal(rangeeVisible(PROJETS_PAR_DEFAUT, []), false);
  });

  it('un seul projet explicite sans élément orphelin : pas de rangée ; avec un orphelin : la rangée existe', () => {
    assert.equal(rangeeVisible(UN, groupes(UN, [{ 'projet-a': 4 }])), false);
    assert.equal(rangeeVisible(UN, groupes(UN, [{ 'projet-a': 4, [SANS_PROJET]: 1 }])), true);
  });

  it('deux projets : la rangée existe, y compris à zéro élément ; sans contributeur, non', () => {
    assert.equal(rangeeVisible(DEUX, groupes(DEUX, [{}])), true);
    assert.equal(rangeeVisible(DEUX, groupes(DEUX, [])), false);
  });
});

describe('choixEffectif et montre (AC-4)', () => {
  const liste = groupes(DEUX, [{ 'projet-a': 1, 'projet-b': 1 }]);

  it('une valeur retenue présente reste ; inconnue, retirée ou altérée = tous', () => {
    assert.equal(choixEffectif('projet-b', liste), 'projet-b');
    assert.equal(choixEffectif(TOUS, liste), TOUS);
    for (const v of ['projet-z', '', 'PROJET-A', '__proto__']) assert.equal(choixEffectif(v, liste), TOUS, v);
  });

  it('« sans projet » retenue sans élément orphelin = tous ; avec un orphelin, elle reste', () => {
    assert.equal(choixEffectif(SANS_PROJET, liste), TOUS);
    assert.equal(choixEffectif(SANS_PROJET, groupes(DEUX, [{ 'projet-a': 1, [SANS_PROJET]: 2 }])), SANS_PROJET);
  });

  it('un projet retiré de la config à chaud : tous, sans rien effacer du stockage', () => {
    const st = memoire({ [CLE_PROJET]: 'projet-b' });
    const f = creerFiltre(st);
    f.declarer('c', { 'projet-a': 1 });
    assert.equal(choixEffectif(f.instantane().retenu, groupes(UN, f.instantane().declares)), TOUS);
    assert.equal(st.valeurs.get(CLE_PROJET), 'projet-b');
  });

  it('montre : tous montre tout ; un projet ne montre que le sien ; « sans projet » que les orphelins', () => {
    for (const p of ['projet-a', 'projet-b', null, undefined, 'zzz']) assert.equal(montre(TOUS, p, DEUX), true);
    assert.equal(montre('projet-a', 'projet-a', DEUX), true);
    assert.equal(montre('projet-a', 'projet-b', DEUX), false);
    assert.equal(montre('projet-a', undefined, DEUX), false);
    assert.equal(montre(SANS_PROJET, undefined, DEUX), true);
    assert.equal(montre(SANS_PROJET, 'zzz', DEUX), true);
    assert.equal(montre(SANS_PROJET, 'projet-a', DEUX), false);
  });
});

describe('lireRetenu / ecrireRetenu (AC-3)', () => {
  it('relit ce qui a été écrit', () => {
    const st = memoire();
    ecrireRetenu(st, 'projet-b');
    assert.equal(st.valeurs.get(CLE_PROJET), 'projet-b');
    assert.equal(lireRetenu(st), 'projet-b');
    for (const v of [TOUS, SANS_PROJET]) {
      ecrireRetenu(st, v);
      assert.equal(lireRetenu(st), v);
    }
  });

  it('stockage absent, qui lève, ou contenu illisible : tous, aucune exception', () => {
    assert.equal(lireRetenu(undefined), TOUS);
    assert.equal(lireRetenu(qui_leve), TOUS);
    assert.doesNotThrow(() => ecrireRetenu(qui_leve, 'projet-a'));
    assert.doesNotThrow(() => ecrireRetenu(undefined, 'projet-a'));
    for (const brut of ['', '{"x":1}', '[', 'Projet A', '<b>', 'a'.repeat(33), 'a'.repeat(25), '0a', ' projet-a', 'projet-a\n']) {
      assert.equal(lireRetenu(memoire({ [CLE_PROJET]: brut })), TOUS, JSON.stringify(brut));
    }
    const nonTexte = { getItem: () => ({ id: 'projet-a' }) as unknown as string, setItem() {}, removeItem() {} };
    assert.equal(lireRetenu(nonTexte), TOUS);
  });
});

describe('magasin : choisir, déclarer, retirer (AC-3, AC-6)', () => {
  it('sans stockage ou avec un stockage qui lève : le choix tient en mémoire, aucune exception', () => {
    for (const st of [undefined, qui_leve]) {
      const f = creerFiltre(st);
      assert.equal(f.instantane().retenu, TOUS);
      assert.doesNotThrow(() => f.choisir('projet-b'));
      assert.equal(f.instantane().retenu, 'projet-b');
    }
  });

  it('un choix est écrit sous la clé du cœur ; un nouveau magasin le relit', () => {
    const st = memoire();
    creerFiltre(st).choisir('projet-a');
    assert.equal(st.valeurs.get('gc-cockpit.projet'), 'projet-a');
    assert.equal(creerFiltre(st).instantane().retenu, 'projet-a');
  });

  it('un choix hors grammaire devient tous (jamais écrit tel quel)', () => {
    const st = memoire();
    const f = creerFiltre(st);
    f.choisir('<b>x</b>');
    assert.equal(f.instantane().retenu, TOUS);
    assert.equal(st.valeurs.has(CLE_PROJET), false);
  });

  it('deux lectures sans changement rendent la même référence ; un changement en rend une autre (remarque de revue 3)', () => {
    const f = creerFiltre(memoire());
    const a = f.instantane();
    assert.equal(f.instantane(), a);
    f.declarer('c1', { 'projet-a': 1 });
    const b = f.instantane();
    assert.notEqual(b, a);
    assert.equal(f.instantane(), b);
    // sans effet : aucune nouvelle référence
    f.declarer('c1', { 'projet-a': 1 });
    f.retirer('inconnu');
    f.choisir(TOUS);
    assert.equal(f.instantane(), b);
    f.choisir('projet-b');
    const c = f.instantane();
    assert.notEqual(c, b);
    assert.equal(f.instantane(), c);
    f.retirer('c1');
    assert.notEqual(f.instantane(), c);
    assert.deepEqual(f.instantane().declares, []);
  });

  it('déclarer remplace les comptes du même contributeur, retirer les ôte ; les écouteurs sont prévenus', () => {
    const f = creerFiltre(memoire());
    let n = 0;
    const fin = f.suivre(() => void (n += 1));
    f.declarer('c1', { 'projet-a': 1 });
    f.declarer('c2', { 'projet-b': 2 });
    f.declarer('c1', { 'projet-a': 5 });
    assert.deepEqual(f.instantane().declares, [{ 'projet-a': 5 }, { 'projet-b': 2 }]);
    f.retirer('c2');
    assert.deepEqual(f.instantane().declares, [{ 'projet-a': 5 }]);
    assert.equal(n, 4);
    fin();
    f.declarer('c3', {});
    assert.equal(n, 4, 'un écouteur retiré n’est plus appelé');
  });

  it('les comptes déclarés sont copiés : modifier l’objet d’origine ne change rien', () => {
    const f = creerFiltre(memoire());
    const c = { 'projet-a': 1 };
    f.declarer('c1', c);
    c['projet-a'] = 99;
    assert.deepEqual(f.instantane().declares, [{ 'projet-a': 1 }]);
  });

  it('deux onglets de la page lisent le même état : un choix fait dans l’un est vu dans l’autre (AC-6)', () => {
    const f = creerFiltre(memoire());
    // « City » et « Tickets » sont deux contributeurs du même magasin, lu par deux crochets
    f.declarer('city.agents', { 'projet-a': 2 });
    f.declarer('tickets.revue', { 'projet-b': 1 });
    f.choisir('projet-b');
    assert.equal(choixEffectif(f.instantane().retenu, groupes(DEUX, f.instantane().declares)), 'projet-b');
    f.retirer('city.agents'); // on quitte City : le choix vaut toujours pour Tickets
    assert.equal(choixEffectif(f.instantane().retenu, groupes(DEUX, f.instantane().declares)), 'projet-b');
  });

  it('quitter un onglet retire ses comptes : plus de « sans projet » résiduelle (remarque de revue 4)', () => {
    const f = creerFiltre(memoire());
    f.declarer('city.agents', { 'projet-a': 1, [SANS_PROJET]: 2 });
    assert.equal(groupes(DEUX, f.instantane().declares).some((g) => g.id === SANS_PROJET), true);
    f.retirer('city.agents');
    f.declarer('tickets.revue', { 'projet-a': 1 });
    assert.equal(groupes(DEUX, f.instantane().declares).some((g) => g.id === SANS_PROJET), false);
  });
});

describe('magasin : autre onglet du navigateur (événement storage)', () => {
  function cible() {
    const ecouteurs = new Set<(e: { key: string | null }) => void>();
    const c: CibleStorage & { emettre(key: string | null): void; nb(): number } = {
      addEventListener: (_t, f) => void ecouteurs.add(f),
      removeEventListener: (_t, f) => void ecouteurs.delete(f),
      emettre: (key) => ecouteurs.forEach((f) => f({ key })),
      nb: () => ecouteurs.size,
    };
    return c;
  }

  it('suit le choix fait ailleurs ; ignore une autre clé ; n’écoute que tant qu’on le suit', () => {
    const st = memoire();
    const c = cible();
    const f = creerFiltre(st, c);
    assert.equal(c.nb(), 0, 'rien n’est écouté sans abonné');
    let n = 0;
    const fin = f.suivre(() => void (n += 1));
    assert.equal(c.nb(), 1);
    st.valeurs.set(CLE_PROJET, 'projet-b');
    c.emettre('autre.cle');
    assert.equal(f.instantane().retenu, TOUS);
    c.emettre(CLE_PROJET);
    assert.equal(f.instantane().retenu, 'projet-b');
    assert.equal(n, 1);
    c.emettre(CLE_PROJET); // même valeur : aucune notification
    assert.equal(n, 1);
    st.valeurs.delete(CLE_PROJET);
    c.emettre(null); // stockage vidé
    assert.equal(f.instantane().retenu, TOUS);
    fin();
    assert.equal(c.nb(), 0);
  });

  it('une cible qui refuse l’écoute ne fait lever personne', () => {
    const f = creerFiltre(memoire(), {
      addEventListener() {
        throw new Error('refusé');
      },
      removeEventListener() {
        throw new Error('refusé');
      },
    });
    assert.doesNotThrow(() => f.suivre(() => {})());
  });
});

describe('un seul magasin par page, une seule rangée par onglet (TS-6)', () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

  it('la coque emprunte PucesProjet à `@gc-cockpit/coeur` (l’import map, une seule instance du magasin), jamais au fichier', () => {
    const app = src('../src/app.tsx');
    const importe = /import\s*\{([^}]*)\}\s*from\s*'@gc-cockpit\/coeur'/.exec(app);
    assert.ok(importe?.[1]?.split(',').map((x) => x.trim()).includes('PucesProjet'), 'PucesProjet vient de @gc-cockpit/coeur');
    assert.doesNotMatch(app, /from '\.\/coeur\/puces-projet/, 'une copie de plus du magasin dans app.js séparerait la rangée de l’état des modules');
  });

  it('la coque rend la rangée une seule fois, avant les sections de tête', () => {
    const app = src('../src/app.tsx');
    assert.equal((app.match(/<PucesProjet \/>/g) ?? []).length, 1);
    assert.ok(app.indexOf('<PucesProjet />') < app.indexOf("sectionsDe(config.sections, courant.id, 'tete')"));
  });

  it('le cœur exporte les crochets et le composant que les modules emploient', () => {
    const index = src('../src/coeur/index.ts');
    for (const nom of ['PucesProjet', 'useComptesProjet', 'useFiltreProjet']) assert.match(index, new RegExp(`\\b${nom}\\b`), nom);
  });
});
