// Lignes de la colonne des maires (#101, WI-6) : état en mot et en signe, ligne « en ce moment », durée, pluriels, non lus et leur
// stockage, résumé de la colonne repliée, réducteur du repli, noms accessibles. Pur : aucun DOM. Noms factices seulement.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { activiteDe } from '../identite.ts';
import { CLE_BROUILLON_BASE, cleBrouillon } from '../web/roster.ts';
import {
  CLE_VUS_BASE,
  LIGNE_AUCUN,
  LIGNE_REFLECHIT,
  LIGNE_TERMINAL,
  REPLIE_INITIAL,
  bilanVus,
  cleVus,
  compteurDe,
  description,
  duree,
  ecrireVu,
  etatDe,
  initiale,
  ligneDe,
  lireVu,
  marquerLu,
  nomAccessible,
  nonLus,
  plurielNonLus,
  plurielTaches,
  reduireReplie,
  resume,
  type Compteur,
  type MemoireVus,
} from '../web/lignes.ts';

const stock = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const refuse = {
  getItem: (): string | null => {
    throw new Error('refusé');
  },
  setItem: (): void => {
    throw new Error('refusé');
  },
  removeItem: (): void => {
    throw new Error('refusé');
  },
};
const MAIRE = { attend: false, travaille: false, taches: 0 };
const NOW = 1_700_000_000;

describe('lignes : état en mot et en signe (BR-006, EX-004)', () => {
  it('trois états, chacun avec son mot et son signe', () => {
    assert.deepEqual(etatDe({ attend: true, travaille: false }), { genre: 'attend', signe: '●', mot: 'attend ta réponse' });
    assert.deepEqual(etatDe({ attend: false, travaille: true }), { genre: 'travaille', signe: '⟳', mot: 'travaille' });
    assert.deepEqual(etatDe({ attend: false, travaille: false }), { genre: 'repos', signe: '○', mot: 'au repos' });
  });
  it('EX-004 : l’attente prime sur le travail', () => {
    assert.equal(etatDe({ attend: true, travaille: true }).genre, 'attend');
  });
});

describe('lignes : durée grossière (BR-008, EX-009)', () => {
  it('moins d’une minute, minutes, heures, jours', () => {
    assert.equal(duree(0), "moins d'une minute");
    assert.equal(duree(59), "moins d'une minute");
    assert.equal(duree(60), '1 min');
    assert.equal(duree(3599), '59 min');
    assert.equal(duree(3600), '1 h');
    assert.equal(duree(7200), '2 h');
    assert.equal(duree(86399), '23 h');
    assert.equal(duree(86400), '1 j');
    assert.equal(duree(3 * 86400 + 5000), '3 j');
  });
  it('un instant dans le futur ou une valeur absurde : moins d’une minute', () => {
    for (const v of [-5, Number.NaN, Infinity * -1]) assert.equal(duree(v), "moins d'une minute");
  });
});

describe('lignes : la ligne « en ce moment » (BR-007, EX-004 à EX-006, EX-009, EX-010)', () => {
  it('EX-004 : question ouverte ET travaille : « Question : … »', () => {
    assert.equal(ligneDe({ ...MAIRE, attend: true, travaille: true, activite: { genre: 'question', texte: 'Quel nom ?' } }, NOW), 'Question : Quel nom ?');
  });
  it('EX-005 : approbation en attente : « Approbation : … »', () => {
    assert.equal(ligneDe({ ...MAIRE, attend: true, activite: { genre: 'approbation', texte: 'Bash : ls' } }, NOW), 'Approbation : Bash : ls');
  });
  it('EX-006 : dialogue à l’écran sans texte : libellé fermé', () => {
    assert.equal(ligneDe({ ...MAIRE, attend: true }, NOW), LIGNE_TERMINAL);
    assert.equal(LIGNE_TERMINAL, 'Réponse attendue dans le terminal');
  });
  it('un maire qui attend avec une activité de travail ou sans texte : libellé fermé', () => {
    assert.equal(ligneDe({ ...MAIRE, attend: true, activite: { genre: 'travail', texte: 'Bash' } }, NOW), LIGNE_TERMINAL);
    assert.equal(ligneDe({ ...MAIRE, attend: true, activite: { genre: 'question', texte: '' } }, NOW), LIGNE_TERMINAL);
  });
  it('un maire qui travaille : « En ce moment : <outil> », « réfléchit » sans outil', () => {
    assert.equal(ligneDe({ ...MAIRE, travaille: true, activite: { genre: 'travail', texte: 'Bash' } }, NOW), 'En ce moment : Bash');
    assert.equal(ligneDe({ ...MAIRE, travaille: true, activite: { genre: 'travail', texte: '' } }, NOW), LIGNE_REFLECHIT);
    assert.equal(LIGNE_REFLECHIT, 'En ce moment : réfléchit');
  });
  it('une question publiée pour un maire qui n’attend plus n’est pas montrée', () => {
    assert.equal(ligneDe({ ...MAIRE, activite: { genre: 'question', texte: 'x' }, dernier: NOW - 120 }, NOW), 'Dernier message il y a 2 min');
  });
  it('EX-009 : au repos, dernier message à 7 200 s : « Dernier message il y a 2 h »', () => {
    assert.equal(ligneDe({ ...MAIRE, dernier: NOW - 7200 }, NOW), 'Dernier message il y a 2 h');
    assert.equal(ligneDe({ ...MAIRE, dernier: NOW }, NOW), "Dernier message il y a moins d'une minute");
  });
  it('EX-010 : jamais écrit : « Aucun message pour l’instant »', () => {
    assert.equal(ligneDe(MAIRE, NOW), LIGNE_AUCUN);
    assert.equal(LIGNE_AUCUN, "Aucun message pour l'instant");
  });
  it('un maire qui travaille sans texte publié (champ inconnu) : pas de détail inventé', () => {
    assert.equal(ligneDe({ ...MAIRE, travaille: true }, NOW), LIGNE_AUCUN);
    assert.equal(ligneDe({ ...MAIRE, travaille: true, dernier: NOW - 3600 }, NOW), 'Dernier message il y a 1 h');
  });
  it('le texte que le serveur publie (activiteDe) s’affiche tel quel', () => {
    const a = activiteDe({ live: { etat: 'travail', outil: '[Bash] cat /etc/x' } }, []);
    assert.ok(a);
    assert.equal(ligneDe({ ...MAIRE, travaille: true, activite: a }, NOW), 'En ce moment : Bash');
  });
});

describe('lignes : pluriels et initiale (BR-005, BR-009)', () => {
  it('tâches de fond : rien à zéro, singulier à 1', () => {
    assert.equal(plurielTaches(0), '');
    assert.equal(plurielTaches(1), '1 tâche de fond');
    assert.equal(plurielTaches(3), '3 tâches de fond');
    assert.equal(plurielTaches(-2), '');
    assert.equal(plurielTaches(Number.NaN), '');
  });
  it('non lus : rien à zéro, singulier à 1', () => {
    assert.equal(plurielNonLus(0), '');
    assert.equal(plurielNonLus(1), '1 non lu');
    assert.equal(plurielNonLus(12), '12 non lus');
    assert.equal(plurielNonLus(-1), '');
  });
  it('initiale : première lettre en capitale', () => {
    assert.equal(initiale('maire-1'), 'M');
    assert.equal(initiale('émile'), 'É');
    assert.equal(initiale(''), '?');
  });
});

describe('lignes : clé et stockage du dernier vu (D-5, BR-017, EX-014)', () => {
  it('la clé suit la grammaire de celle du brouillon : <base>:<projet>/<maire>', () => {
    assert.equal(CLE_VUS_BASE, 'gc-cockpit.maire.vus');
    assert.equal(cleVus('projet-a/maire-1'), 'gc-cockpit.maire.vus:projet-a/maire-1');
    const suffixe = (cle: string, base: string) => cle.slice(base.length);
    assert.equal(suffixe(cleVus('projet-a/maire-1'), CLE_VUS_BASE), suffixe(cleBrouillon('projet-a/maire-1'), CLE_BROUILLON_BASE));
  });
  it('écriture puis lecture : même compteur, JSON {e, n}', () => {
    const s = stock();
    ecrireVu(s, 'projet-a/maire-1', { e: 'e1', n: 12 });
    assert.equal(s.m.get(cleVus('projet-a/maire-1')), '{"e":"e1","n":12}');
    assert.deepEqual(lireVu(s, 'projet-a/maire-1'), { e: 'e1', n: 12 });
  });
  it('absent : aucune', () => {
    assert.equal(lireVu(stock(), 'projet-a/maire-1'), null);
    assert.equal(lireVu(undefined, 'projet-a/maire-1'), null);
  });
  it('une valeur illisible, négative ou non entière se lit comme aucune', () => {
    const mauvais = ['', 'abc', '{', 'null', '12', '[]', '{"e":"e1"}', '{"n":3}', '{"e":"","n":3}', '{"e":"e1","n":-1}', '{"e":"e1","n":1.5}', '{"e":"e1","n":"3"}', '{"e":7,"n":3}', `{"e":"${'x'.repeat(65)}","n":3}`, '{"e":"e1","n":1e400}'];
    for (const v of mauvais) assert.equal(lireVu(stock({ [cleVus('projet-a/maire-1')]: v }), 'projet-a/maire-1'), null, v);
  });
  it('compteurDe : forme exacte', () => {
    assert.deepEqual(compteurDe({ e: 'e1', n: 0, autre: 1 }), { e: 'e1', n: 0 });
    for (const v of [undefined, null, 3, 'x', [], {}, { e: 'e', n: Number.NaN }]) assert.equal(compteurDe(v), null);
  });
  it('un compteur mal formé n’est pas écrit', () => {
    const s = stock();
    ecrireVu(s, 'projet-a/maire-1', { e: 'e1', n: -3 });
    ecrireVu(s, 'projet-a/maire-1', { e: '', n: 3 });
    assert.equal(s.m.size, 0);
  });
  it('EX-014 : stockage qui lève : aucune exception, la mémoire de repli tient le compteur', () => {
    const memoire: MemoireVus = new Map();
    assert.equal(lireVu(refuse, 'projet-a/maire-1', memoire), null);
    assert.doesNotThrow(() => ecrireVu(refuse, 'projet-a/maire-1', { e: 'e1', n: 5 }, memoire));
    assert.deepEqual(lireVu(refuse, 'projet-a/maire-1', memoire), { e: 'e1', n: 5 });
    assert.equal(lireVu(refuse, 'projet-a/maire-2', memoire), null, 'par maire');
  });
  it('sans stockage du tout : la mémoire de repli seule', () => {
    const memoire: MemoireVus = new Map();
    ecrireVu(undefined, 'projet-a/maire-1', { e: 'e1', n: 2 }, memoire);
    assert.deepEqual(lireVu(undefined, 'projet-a/maire-1', memoire), { e: 'e1', n: 2 });
  });
  it('une valeur illisible du stockage laisse la mémoire de repli parler', () => {
    const memoire: MemoireVus = new Map([[cleVus('projet-a/maire-1'), { e: 'e1', n: 4 }]]);
    assert.deepEqual(lireVu(stock({ [cleVus('projet-a/maire-1')]: 'illisible' }), 'projet-a/maire-1', memoire), { e: 'e1', n: 4 });
  });
});

describe('lignes : non lus (BR-018, BR-020, EX-011 à EX-013)', () => {
  const pub = (n: number, e = 'e1'): Compteur => ({ e, n });
  it('EX-011 : publié 12, vu 9 : 3 non lus, sans écriture', () => {
    assert.deepEqual(nonLus(pub(12), pub(9)), { n: 3, resync: null });
  });
  it('rien de nouveau : 0, sans écriture', () => {
    assert.deepEqual(nonLus(pub(9), pub(9)), { n: 0, resync: null });
  });
  it('EX-012 : publié 2, vu 9 (module redémarré) : 0 et resynchronisation sur 2', () => {
    assert.deepEqual(nonLus(pub(2), pub(9)), { n: 0, resync: pub(2) });
  });
  it('autre époque : 0 et resynchronisation, même si le compteur publié est plus grand', () => {
    assert.deepEqual(nonLus(pub(50, 'e2'), pub(9, 'e1')), { n: 0, resync: pub(50, 'e2') });
  });
  it('EX-013 : première visite, publié 40 : 0 et le vu devient 40', () => {
    assert.deepEqual(nonLus(pub(40), null), { n: 0, resync: pub(40) });
  });
  it('compteur publié inconnu : 0, rien à écrire', () => {
    assert.deepEqual(nonLus(undefined, pub(3)), { n: 0, resync: null });
    assert.deepEqual(nonLus(undefined, null), { n: 0, resync: null });
  });
});

describe('lignes : bilan des non lus de la liste et partage de l’état vu (BR-019, précision 2 de la revue)', () => {
  const maires = [
    { id: 'projet-a/maire-1', messages: { n: 12, e: 'e1' } },
    { id: 'projet-a/maire-2', messages: { n: 7, e: 'e1' } },
    { id: 'projet-b/maire-3', messages: { n: 4, e: 'e1' } },
    { id: 'projet-b/maire-4' },
  ];
  const vus: Record<string, Compteur> = { 'projet-a/maire-1': { e: 'e1', n: 9 }, 'projet-a/maire-2': { e: 'e1', n: 7 } };
  const lire = (id: string) => vus[id] ?? null;
  it('page visible : le choisi vaut 0 et son vu est remis au publié ; les autres comptent', () => {
    const b = bilanVus(maires, lire, 'projet-a/maire-1', true);
    assert.deepEqual([...b.nonLus], [['projet-a/maire-1', 0], ['projet-a/maire-2', 0], ['projet-b/maire-3', 0], ['projet-b/maire-4', 0]]);
    assert.deepEqual(b.ecritures, [
      { id: 'projet-a/maire-1', vu: { e: 'e1', n: 12 } },
      { id: 'projet-b/maire-3', vu: { e: 'e1', n: 4 } }, // premier vu : le publié (BR-020)
    ]);
  });
  it('page masquée : rien n’est marqué lu, le choisi compte ses non lus', () => {
    const b = bilanVus(maires, lire, 'projet-a/maire-1', false);
    assert.equal(b.nonLus.get('projet-a/maire-1'), 3);
    assert.deepEqual(b.ecritures, [{ id: 'projet-b/maire-3', vu: { e: 'e1', n: 4 } }]);
  });
  it('page visible, choisi sur un autre maire : le non lu de maire-1 reste, pas d’écriture pour lui', () => {
    const b = bilanVus(maires, lire, 'projet-a/maire-2', true);
    assert.equal(b.nonLus.get('projet-a/maire-1'), 3);
    assert.equal(b.nonLus.get('projet-a/maire-2'), 0);
    assert.ok(!b.ecritures.some((e) => e.id === 'projet-a/maire-1'));
    assert.ok(!b.ecritures.some((e) => e.id === 'projet-a/maire-2'), 'déjà à jour : pas de réécriture');
  });
  it('EX-012 dans le bilan : compteur publié plus petit : 0 et resynchronisation', () => {
    const b = bilanVus([{ id: 'projet-a/maire-1', messages: { n: 2, e: 'e1' } }], lire, null, true);
    assert.equal(b.nonLus.get('projet-a/maire-1'), 0);
    assert.deepEqual(b.ecritures, [{ id: 'projet-a/maire-1', vu: { e: 'e1', n: 2 } }]);
  });
  it('un maire sans compteur publié : 0 non lu, aucune écriture', () => {
    const b = bilanVus(maires, lire, 'projet-b/maire-4', true);
    assert.equal(b.nonLus.get('projet-b/maire-4'), 0);
    assert.ok(!b.ecritures.some((e) => e.id === 'projet-b/maire-4'));
  });
  it('EX-014 de bout en bout : stockage refusé, les non lus se comptent en mémoire depuis le chargement', () => {
    const memoire: MemoireVus = new Map();
    const lireM = (id: string) => lireVu(refuse, id, memoire);
    let b = bilanVus([{ id: 'projet-a/maire-1', messages: { n: 40, e: 'e1' } }], lireM, null, true);
    assert.equal(b.nonLus.get('projet-a/maire-1'), 0);
    for (const e of b.ecritures) ecrireVu(refuse, e.id, e.vu, memoire);
    b = bilanVus([{ id: 'projet-a/maire-1', messages: { n: 43, e: 'e1' } }], lireM, null, true);
    assert.equal(b.nonLus.get('projet-a/maire-1'), 3);
  });
});

describe('lignes : ce qui marque lu, page ou panneau (D-6, précision 1 de la revue du plan, BR-003, BR-019)', () => {
  const maires = [
    { id: 'projet-a/maire-1', messages: { n: 12, e: 'e1' } },
    { id: 'projet-a/maire-2', messages: { n: 7, e: 'e1' } },
    { id: 'projet-b/maire-3' },
  ];
  it('le panneau (aucune colonne) écrit la clé vus du maire dont il monte le fil, page visible', () => {
    const s = stock();
    const c = marquerLu(s, maires, 'projet-a/maire-1', true);
    assert.deepEqual(c, { e: 'e1', n: 12 });
    assert.equal(s.m.get('gc-cockpit.maire.vus:projet-a/maire-1'), '{"e":"e1","n":12}');
    assert.equal(s.m.size, 1, 'seule la clé de ce maire est écrite');
  });
  it('page masquée : rien n’est marqué lu', () => {
    const s = stock();
    assert.equal(marquerLu(s, maires, 'projet-a/maire-1', false), null);
    assert.equal(s.m.size, 0);
  });
  it('un seul maire (ou la liste d’avant) : aucune clé nouvelle écrite (BR-003)', () => {
    const s = stock();
    assert.equal(marquerLu(s, maires.slice(0, 1), 'projet-a/maire-1', true), null);
    assert.equal(marquerLu(s, [], null, true), null);
    assert.equal(s.m.size, 0);
  });
  it('maire sans compteur publié, identité inconnue ou nulle : rien d’écrit', () => {
    const s = stock();
    assert.equal(marquerLu(s, maires, 'projet-b/maire-3', true), null);
    assert.equal(marquerLu(s, maires, 'projet-z/maire-9', true), null);
    assert.equal(marquerLu(s, maires, null, true), null);
    assert.equal(s.m.size, 0);
  });
  it('déjà à jour : pas de réécriture ; une nouvelle publication réécrit', () => {
    const s = stock({ [cleVus('projet-a/maire-1')]: '{"e":"e1","n":12}' });
    assert.equal(marquerLu(s, maires, 'projet-a/maire-1', true), null);
    const apres = [{ id: 'projet-a/maire-1', messages: { n: 13, e: 'e1' } }, maires[1]!];
    assert.deepEqual(marquerLu(s, apres, 'projet-a/maire-1', true), { e: 'e1', n: 13 });
    assert.equal(s.m.get(cleVus('projet-a/maire-1')), '{"e":"e1","n":13}');
  });
  it('stockage refusé : la mémoire de repli tient le vu', () => {
    const memoire: MemoireVus = new Map();
    assert.deepEqual(marquerLu(refuse, maires, 'projet-a/maire-1', true, memoire), { e: 'e1', n: 12 });
    assert.deepEqual(lireVu(refuse, 'projet-a/maire-1', memoire), { e: 'e1', n: 12 });
  });
});

describe('lignes : colonne repliée (D-10, BR-026, BR-027)', () => {
  const projets = [
    { maires: [{ id: 'projet-a/maire-1', attend: true }, { id: 'projet-a/maire-2', attend: true }] },
    { maires: [{ id: 'projet-b/maire-3', attend: false }] },
  ] as never;
  const nl = (t: Record<string, number>) => (id: string) => t[id] ?? 0;
  it('rien si ni attente ailleurs ni non lu ailleurs', () => {
    assert.equal(resume(projets, 'projet-a/maire-1', nl({ 'projet-a/maire-1': 9 })).includes('non lu'), false);
    assert.equal(resume([{ maires: [{ id: 'projet-a/maire-1', attend: true }] }] as never, 'projet-a/maire-1', nl({})), '');
  });
  it('« 1 autre maire attend ta réponse » : le choisi ne compte pas', () => {
    assert.equal(resume(projets, 'projet-a/maire-1', nl({})), '1 autre maire attend ta réponse');
  });
  it('plusieurs attentes et des non lus ailleurs', () => {
    assert.equal(resume(projets, 'projet-b/maire-3', nl({ 'projet-a/maire-1': 2, 'projet-a/maire-2': 1 })), '2 autres maires attendent ta réponse · 3 non lus ailleurs');
  });
  it('non lus seuls, singulier', () => {
    assert.equal(resume(projets, 'projet-a/maire-1', nl({ 'projet-b/maire-3': 1, 'projet-a/maire-1': 5 })), '1 autre maire attend ta réponse · 1 non lu ailleurs');
    assert.equal(resume([{ maires: [{ id: 'projet-a/maire-1', attend: false }, { id: 'projet-a/maire-2', attend: false }] }] as never, 'projet-a/maire-1', nl({ 'projet-a/maire-2': 1 })), '1 non lu ailleurs');
  });
  it('« envoi échoué » (#105) : après les attentes, avant les non lus, le choisi ne compte pas', () => {
    const echoue = (...ids: string[]) => (id: string) => ids.includes(id);
    assert.equal(resume(projets, 'projet-a/maire-1', nl({}), echoue('projet-b/maire-3')), '1 autre maire attend ta réponse · 1 autre maire : envoi échoué');
    assert.equal(resume(projets, 'projet-b/maire-3', nl({ 'projet-a/maire-1': 2 }), echoue('projet-a/maire-1', 'projet-a/maire-2')), '2 autres maires attendent ta réponse · 2 autres maires : envoi échoué · 2 non lus ailleurs');
    assert.equal(resume(projets, 'projet-a/maire-1', nl({}), echoue('projet-a/maire-1')), '1 autre maire attend ta réponse', 'le choisi est sous les yeux');
    const calme = [{ maires: [{ id: 'projet-a/maire-1', attend: false }, { id: 'projet-a/maire-2', attend: false }] }] as never;
    assert.equal(resume(calme, 'projet-a/maire-1', nl({}), echoue('projet-a/maire-2')), '1 autre maire : envoi échoué');
  });
  it('sans le quatrième paramètre, ou sans échec, les phrases sont celles d’avant #105', () => {
    assert.equal(resume(projets, 'projet-b/maire-3', nl({ 'projet-a/maire-1': 2, 'projet-a/maire-2': 1 }), () => false), resume(projets, 'projet-b/maire-3', nl({ 'projet-a/maire-1': 2, 'projet-a/maire-2': 1 })));
    assert.equal(resume(projets, 'projet-a/maire-1', nl({}), () => false), '1 autre maire attend ta réponse');
  });
  it('réducteur : ouvrir, choisir, Échap', () => {
    assert.deepEqual(REPLIE_INITIAL, { ouvert: false, focus: null });
    const ouvert = reduireReplie(REPLIE_INITIAL, 'ouvrir');
    assert.deepEqual(ouvert, { ouvert: true, focus: null });
    assert.deepEqual(reduireReplie(ouvert, 'choisir'), { ouvert: false, focus: 'bouton' });
    assert.deepEqual(reduireReplie(ouvert, 'echap'), { ouvert: false, focus: 'bouton' });
  });
  it('Échap sur une liste repliée ne déplace pas le focus ; ouvrir deux fois reste ouvert', () => {
    assert.deepEqual(reduireReplie(REPLIE_INITIAL, 'echap'), { ouvert: false, focus: null });
    assert.deepEqual(reduireReplie(reduireReplie(REPLIE_INITIAL, 'ouvrir'), 'ouvrir'), { ouvert: true, focus: null });
  });
});

describe('lignes : accessibilité (D-9, BR-024)', () => {
  it('nom accessible : maire · projet — état en mots', () => {
    assert.equal(nomAccessible({ maire: 'maire-1', attend: true, travaille: true }, 'Projet A'), 'maire-1 · Projet A — attend ta réponse');
    assert.equal(nomAccessible({ maire: 'maire-2', attend: false, travaille: true }, 'Projet A'), 'maire-2 · Projet A — travaille');
    assert.equal(nomAccessible({ maire: 'maire-3', attend: false, travaille: false }, 'Projet B'), 'maire-3 · Projet B — au repos');
  });
  it('nom accessible avec « envoi échoué » (#105) : le mot en dernier, jamais la couleur seule ; sans lui, inchangé', () => {
    assert.equal(nomAccessible({ maire: 'maire-2', attend: true, travaille: false }, 'Projet A', true), 'maire-2 · Projet A — attend ta réponse — envoi échoué');
    assert.equal(nomAccessible({ maire: 'maire-3', attend: false, travaille: false }, 'Projet B', true), 'maire-3 · Projet B — au repos — envoi échoué');
    assert.equal(nomAccessible({ maire: 'maire-3', attend: false, travaille: false }, 'Projet B', false), 'maire-3 · Projet B — au repos');
  });
  it('description : ligne, tâches, non lus, sans vide', () => {
    assert.equal(description({ ...MAIRE, taches: 2, dernier: NOW - 7200 }, NOW, 3), 'Dernier message il y a 2 h. 2 tâches de fond. 3 non lus');
    assert.equal(description(MAIRE, NOW, 0), LIGNE_AUCUN);
  });
});
