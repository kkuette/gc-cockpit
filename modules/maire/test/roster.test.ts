// Liste des maires côté page (#93, WI-7) : validation de `maire.maires`, groupes par projet, pastilles d'attente et leur remontée,
// adresses (`#maire/<projet>/<maire>`…), maire choisi, brouillon et stockage par maire, champ `maire` des commandes. Pur : aucun DOM.
// Noms factices seulement (`projet-a`, `maire-1`…). Les copies de grammaire de `web/roster.ts` sont comparées à celles de
// `identite.ts` (qui l'est au cœur) : seul import de valeur hors du module côté test, comme `identite.test.ts`.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';
import { HISTORIQUE, MAX_ACTIVITE, RE_ID, listeDe, sujetDe } from '../identite.ts';
import { CLE_BROUILLON, citationDepuis, ecrireBrouillon, lienCiter, lireBrouillon } from '../web/fil.ts';
import {
  CLE_BROUILLON_BASE,
  CLE_CHOISI,
  HISTO,
  RE_ID_LOCAL,
  adresseAgent,
  adresseMaire,
  adresseTaches,
  analyser,
  avecMaire,
  avecSelecteur,
  choixInitial,
  cleBrouillon,
  connue,
  ecrireChoisi,
  estHisto,
  explicite,
  groupes,
  lireChoisi,
  lireListe,
  pastilles,
  pretAMonter,
  sujetPage,
  tachesCible,
  tous,
  visee,
  type ListeMaires,
} from '../web/roster.ts';

const maire = (projet: string, nom: string, o: { attend?: boolean; travaille?: boolean; taches?: number } = {}) => ({ id: `${projet}/${nom}`, maire: nom, attend: o.attend ?? false, travaille: o.travaille ?? false, taches: o.taches ?? 0 });
// Deux projets, trois maires : maire-1 et maire-2 dans projet-a, maire-3 dans projet-b.
const liste = (o: { a1?: object; a2?: object; b3?: object } = {}): ListeMaires => ({
  projets: [
    { id: 'projet-a', nom: 'Projet A', maires: [maire('projet-a', 'maire-1', o.a1), maire('projet-a', 'maire-2', o.a2)] },
    { id: 'projet-b', nom: 'Projet B', maires: [maire('projet-b', 'maire-3', o.b3)] },
  ],
});
const stock = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const casse = {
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

describe('roster : copies de grammaire gardées égales (D-5)', () => {
  it('RE_ID_LOCAL = RE_ID de identite.ts, HISTO = HISTORIQUE, clé de brouillon = celle de fil.ts', () => {
    assert.equal(RE_ID_LOCAL.source, RE_ID.source);
    assert.equal(RE_ID_LOCAL.flags, RE_ID.flags);
    assert.equal(HISTO, HISTORIQUE);
    assert.equal(CLE_BROUILLON_BASE, CLE_BROUILLON);
  });
  it('sujetPage = sujetDe de identite.ts pour chaque base et chaque identité', () => {
    for (const id of [HISTORIQUE, 'projet-a/maire-1', 'projet-b/maire-3', 'principal/maire-2']) {
      for (const base of ['maire.etat', 'maire.fil', 'maire.taches', 'maire.ecran']) assert.equal(sujetPage(base, id), sujetDe(base, id), `${base} ${id}`);
    }
  });
});

describe('roster : lireListe (validation défensive de maire.maires)', () => {
  it('rend la liste publiée par identite.ts, dans l’ordre', () => {
    const projets = [
      { id: 'projet-a', nom: 'Projet A', maires: [{ id: 'maire-1' }, { id: 'maire-2' }] },
      { id: 'projet-b', maires: [{ id: 'maire-3' }] },
    ];
    const publiee = listeDe(projets, { 'projet-a/maire-2': { question: { id: 'q' } } }, { 'projet-b/maire-3': 2 });
    const lue = lireListe(JSON.parse(JSON.stringify(publiee)));
    assert.deepEqual(lue, publiee);
    assert.deepEqual(
      tous(lue).map((m) => m.id),
      ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3'],
    );
  });
  it('une valeur absente, mal formée ou vide : mode « un maire » (null)', () => {
    for (const v of [undefined, null, 3, 'x', [], {}, { projets: 'x' }, { projets: [] }, { projets: [{ id: 'projet-a', nom: 'A', maires: [] }] }]) assert.equal(lireListe(v), null, JSON.stringify(v));
  });
  it('tout est refusé si une seule entrée est mauvaise : identité qui ne suit pas l’id, id hors grammaire, doublon, projet réservé', () => {
    const base = JSON.parse(JSON.stringify(liste()));
    assert.ok(lireListe(base));
    const faux = (f: (l: ListeMaires) => void) => {
      const l = JSON.parse(JSON.stringify(base)) as ListeMaires;
      f(l);
      return lireListe(l);
    };
    assert.equal(faux((l) => (l.projets[0].maires[0].id = 'projet-a/maire-9')), null);
    assert.equal(faux((l) => (l.projets[0].id = 'Projet_A')), null);
    assert.equal(faux((l) => (l.projets[0].maires[0].maire = '../x')), null);
    assert.equal(faux((l) => l.projets[0].maires.push({ ...l.projets[0].maires[0] })), null);
    assert.equal(faux((l) => ((l.projets[0].id = 'citer'), (l.projets[0].maires[0].id = 'citer/maire-1'), (l.projets[0].maires[1].id = 'citer/maire-2'))), null);
    assert.equal(faux((l) => ((l.projets[1].maires[0] as unknown) = 'maire-3')), null);
  });
  it('les champs sont ramenés à leur type : booléens stricts, nombre de tâches entier positif, nom borné ou repris de l’id', () => {
    const v = { projets: [{ id: 'projet-a', nom: '  ', maires: [{ id: 'projet-a/maire-1', maire: 'maire-1', attend: 'oui', travaille: 1, taches: -2 }, { id: 'projet-a/maire-2', maire: 'maire-2', attend: true, taches: 2.9 }] }] };
    const l = lireListe(v) as ListeMaires;
    assert.equal(l.projets[0].nom, 'projet-a');
    assert.deepEqual(l.projets[0].maires[0], { id: 'projet-a/maire-1', maire: 'maire-1', attend: false, travaille: false, taches: 0 });
    assert.deepEqual(l.projets[0].maires[1], { id: 'projet-a/maire-2', maire: 'maire-2', attend: true, travaille: false, taches: 2 });
    const long = lireListe({ projets: [{ id: 'projet-a', nom: 'x'.repeat(500), maires: [{ id: 'projet-a/maire-1', maire: 'maire-1' }] }] }) as ListeMaires;
    assert.equal(long.projets[0].nom.length, 80);
  });
  it('plus de 64 maires : refusé (le cœur en admet 32)', () => {
    const maires = Array.from({ length: 65 }, (_, i) => ({ id: `projet-a/maire-${i}`, maire: `maire-${i}` }));
    assert.equal(lireListe({ projets: [{ id: 'projet-a', nom: 'A', maires }] }), null);
    assert.ok(lireListe({ projets: [{ id: 'projet-a', nom: 'A', maires: maires.slice(0, 64) }] }));
  });
  it('une clé en trop dans l’entrée (chemin, socket) n’est jamais recopiée', () => {
    const l = lireListe({ projets: [{ id: 'projet-a', nom: 'A', socket: '/tmp/x', maires: [{ id: 'projet-a/maire-1', maire: 'maire-1', chemin: '/etc', acces: ['ssh'] }] }] }) as ListeMaires;
    assert.deepEqual(Object.keys(l.projets[0]).sort(), ['id', 'maires', 'nom']);
    assert.deepEqual(Object.keys(l.projets[0].maires[0]).sort(), ['attend', 'id', 'maire', 'taches', 'travaille']);
  });
});

describe('roster : champs nouveaux de maire.maires (#101, AC-001, EX-021)', () => {
  const un = (extra: object) => ({ projets: [{ id: 'projet-a', nom: 'A', maires: [{ id: 'projet-a/maire-1', maire: 'maire-1', ...extra }] }] });
  const vue = (extra: object) => (lireListe(un(extra)) as ListeMaires).projets[0].maires[0];
  it('la copie de la borne du texte est égale à celle de identite.ts', () => {
    assert.equal(vue({ activite: { genre: 'travail', texte: 'x'.repeat(MAX_ACTIVITE + 30) } }).activite?.texte.length, MAX_ACTIVITE);
  });
  it('lit activite, dernier et messages bien formés', () => {
    const m = vue({ activite: { genre: 'question', texte: 'Quel nom ?' }, dernier: 1700000000, messages: { n: 12, e: 'e1' } });
    assert.deepEqual(m.activite, { genre: 'question', texte: 'Quel nom ?' });
    assert.equal(m.dernier, 1700000000);
    assert.deepEqual(m.messages, { n: 12, e: 'e1' });
  });
  it('un champ absent se lit comme inconnu : aucune clé nouvelle', () => {
    assert.deepEqual(Object.keys(vue({})).sort(), ['attend', 'id', 'maire', 'taches', 'travaille']);
  });
  it('travail admet un texte vide ; question et approbation sans texte sont ignorées', () => {
    assert.deepEqual(vue({ activite: { genre: 'travail', texte: '' } }).activite, { genre: 'travail', texte: '' });
    assert.equal(vue({ activite: { genre: 'question', texte: '  ' } }).activite, undefined);
    assert.equal(vue({ activite: { genre: 'approbation', texte: '' } }).activite, undefined);
  });
  it('le texte : contrôles en espaces, espaces réduits, recoupé', () => {
    assert.equal(vue({ activite: { genre: 'travail', texte: 'a\n\tb\u0007  c' } }).activite?.texte, 'a b c');
  });
  it('EX-021 : un champ nouveau mal formé est ignoré, la liste reste crue et les champs d’aujourd’hui aussi', () => {
    const mauvais: Record<string, unknown[]> = {
      activite: [null, 3, 'x', [], {}, { genre: 'inconnu', texte: 'x' }, { genre: 'travail' }, { genre: 'travail', texte: 5 }, { genre: ['travail'], texte: 'x' }],
      dernier: ['12', -1, 1.5, Number.NaN, Infinity, null, {}, Number.MAX_SAFE_INTEGER + 2],
      messages: [null, 3, 'x', [], {}, { n: -1, e: 'e' }, { n: 1.5, e: 'e' }, { n: '3', e: 'e' }, { n: 3 }, { n: 3, e: '' }, { n: 3, e: 7 }, { n: 3, e: 'x'.repeat(65) }],
    };
    for (const [champ, valeurs] of Object.entries(mauvais)) {
      for (const v of valeurs) {
        const l = lireListe(un({ attend: true, taches: 2, [champ]: v }));
        assert.ok(l, `${champ} = ${JSON.stringify(v)} ne refuse pas la liste`);
        const m = l.projets[0].maires[0];
        assert.equal((m as unknown as Record<string, unknown>)[champ], undefined, `${champ} = ${JSON.stringify(v)} ignoré`);
        assert.equal(m.attend, true);
        assert.equal(m.taches, 2);
      }
    }
  });
  it('un champ mal formé n’efface pas les deux autres', () => {
    const m = vue({ activite: 'x', dernier: 5, messages: { n: 1, e: 'e' } });
    assert.equal(m.activite, undefined);
    assert.equal(m.dernier, 5);
    assert.deepEqual(m.messages, { n: 1, e: 'e' });
  });
  it('ce que listeDe publie avec des détails est relu à l’identique', () => {
    const projets = [{ id: 'projet-a', nom: 'A', rigs: [], maires: [{ id: 'maire-1' }] }];
    const pub = listeDe(projets as never, { 'projet-a/maire-1': { live: { etat: 'travail', outil: '[Bash] ls' } } }, {}, { fils: { 'projet-a/maire-1': { n: 4, e: 'e1', dernier: 1700000000 } }, interdits: {} });
    const lue = lireListe(JSON.parse(JSON.stringify(pub))) as ListeMaires;
    assert.deepEqual(lue, pub);
    assert.deepEqual(lue.projets[0].maires[0].activite, { genre: 'travail', texte: 'Bash' });
  });
});

describe('roster : groupes, sélecteur (D-9) et pastilles (BR-021, EX-010)', () => {
  it('groupes : un groupe par projet, dans l’ordre de la config, sans projet vide ; sans liste, aucun', () => {
    assert.deepEqual(
      groupes(liste()).map((p) => [p.id, p.maires.map((m) => m.maire)]),
      [
        ['projet-a', ['maire-1', 'maire-2']],
        ['projet-b', ['maire-3']],
      ],
    );
    assert.deepEqual(groupes({ projets: [{ id: 'projet-c', nom: 'C', maires: [] }, ...liste().projets] }).map((p) => p.id), ['projet-a', 'projet-b']);
    assert.deepEqual(groupes(null), []);
  });
  it('le sélecteur n’existe qu’avec au moins deux maires ; un seul maire explicite : page sans sélecteur', () => {
    assert.equal(avecSelecteur(null), false);
    assert.equal(avecSelecteur({ projets: [{ id: 'projet-a', nom: 'A', maires: [maire('projet-a', 'maire-1')] }] }), false);
    assert.equal(avecSelecteur({ projets: [{ id: 'projet-a', nom: 'A', maires: [maire('projet-a', 'maire-1')] }, { id: 'projet-b', nom: 'B', maires: [maire('projet-b', 'maire-3')] }] }), true);
    assert.equal(avecSelecteur(liste()), true);
  });
  it('EX-010 : maire-2 attend pendant que maire-3 est choisi : pastille sur maire-2 et compte 1 sur projet-a', () => {
    const p = pastilles(liste({ a2: { attend: true } }));
    assert.deepEqual([...p.maire], ['projet-a/maire-2']);
    assert.deepEqual([...p.projet], [['projet-a', 1]]);
  });
  it('plusieurs maires qui attendent dans un projet : le compte remonte ; un projet sans attente n’a pas d’entrée', () => {
    const p = pastilles(liste({ a1: { attend: true }, a2: { attend: true }, b3: { attend: true, travaille: true } }));
    assert.deepEqual([...p.maire].sort(), ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3']);
    assert.equal(p.projet.get('projet-a'), 2);
    assert.equal(p.projet.get('projet-b'), 1);
    assert.equal(pastilles(liste({ a1: { travaille: true, taches: 3 } })).projet.size, 0, 'travailler ou avoir des tâches n’est pas attendre');
    assert.equal(pastilles(null).maire.size, 0);
  });
});

describe('roster : maire choisi et tâches visées (BR-022, D-6)', () => {
  const l = liste();
  it('choixInitial : l’adresse, sinon le dernier consulté, sinon le premier ; jamais une identité inconnue', () => {
    assert.equal(choixInitial('projet-b/maire-3', 'projet-a/maire-2', l), 'projet-b/maire-3');
    assert.equal(choixInitial(null, 'projet-a/maire-2', l), 'projet-a/maire-2');
    assert.equal(choixInitial(null, null, l), 'projet-a/maire-1');
    assert.equal(choixInitial('projet-z/maire-9', 'projet-y/maire-8', l), 'projet-a/maire-1');
    assert.equal(choixInitial(undefined, undefined, l), 'projet-a/maire-1');
    assert.equal(choixInitial('projet-a/maire-2', 'projet-a/maire-1', null), null, 'sans liste : le maire d’origine');
    assert.equal(connue(l, 'projet-b/maire-3'), true);
    assert.equal(connue(l, 'projet-b/maire-1'), false);
    assert.equal(connue(l, null), false);
  });
  it('tachesCible : le choisi s’il a des tâches, sinon le premier maire qui en a, sinon le choisi', () => {
    assert.equal(tachesCible('projet-b/maire-3', liste({ a1: { taches: 1 }, b3: { taches: 2 } })), 'projet-b/maire-3');
    assert.equal(tachesCible('projet-b/maire-3', liste({ a2: { taches: 1 }, a1: { taches: 4 } })), 'projet-a/maire-1', 'premier dans l’ordre de la config');
    assert.equal(tachesCible('projet-b/maire-3', liste({ a2: { taches: 1 } })), 'projet-a/maire-2');
    assert.equal(tachesCible('projet-b/maire-3', l), 'projet-b/maire-3');
    assert.equal(tachesCible(null, null), null);
  });
  it('EX-014 : maire-1 et maire-3 ont des tâches ; le lien du bandeau mène aux tâches de maire-1 quand rien n’est choisi de mieux', () => {
    const t = liste({ a1: { taches: 1 }, b3: { taches: 1 } });
    assert.equal(adresseTaches(tachesCible('projet-a/maire-2', t)), '#maire/projet-a/maire-1/taches');
  });
});

describe('roster : rien ne se monte avant la liste sur une config à projets explicites (revue de #93, F-1)', () => {
  it("config d'origine : montage immédiat, avec ou sans liste", () => {
    assert.equal(pretAMonter(false, null), true);
    assert.equal(pretAMonter(false, lireListe({ projets: [] })), true);
  });
  it("projets explicites : attente tant que maire.maires n'est pas arrivé ou est illisible, montage ensuite", () => {
    assert.equal(pretAMonter(true, null), false);
    assert.equal(pretAMonter(true, lireListe({ projets: 'faux' })), false);
    assert.equal(pretAMonter(true, lireListe({ projets: [{ id: 'projet-a', maires: [{ id: 'projet-a/maire-1', maire: 'maire-1' }] }] })), true);
  });
});

describe('roster : adresses (BR-022, EX-011)', () => {
  const l = liste();
  it('les adresses d’un maire explicite ; celles de l’historique sont celles d’origine', () => {
    assert.equal(adresseMaire('projet-a/maire-1'), '#maire/projet-a/maire-1');
    assert.equal(adresseTaches('projet-a/maire-1'), '#maire/projet-a/maire-1/taches');
    assert.equal(adresseAgent('projet-a/maire-1', 'ag_1'), '#maire-agent/projet-a/maire-1/ag_1');
    for (const h of [null, undefined, HISTORIQUE]) {
      assert.equal(adresseMaire(h), '#maire');
      assert.equal(adresseTaches(h), '#maire/taches');
      assert.equal(adresseAgent(h, 'ag_1'), '#maire-agent/ag_1');
    }
  });
  it('analyser : chaque adresse construite se relit (aller-retour)', () => {
    for (const m of tous(l)) {
      assert.deepEqual(analyser(adresseMaire(m.id), l), { genre: 'maire', identite: m.id });
      assert.deepEqual(analyser(adresseTaches(m.id), l), { genre: 'taches', identite: m.id });
      assert.deepEqual(analyser(adresseAgent(m.id, 'ag-1'), l), { genre: 'agent', identite: m.id, agent: 'ag-1' });
    }
    assert.deepEqual(analyser('#maire', l), { genre: 'maire', identite: null });
    assert.deepEqual(analyser('#maire/taches', l), { genre: 'taches', identite: null });
    assert.deepEqual(analyser('#maire-agent/ag-1', l), { genre: 'agent', identite: null, agent: 'ag-1' });
    assert.deepEqual(analyser('#maire', null), { genre: 'maire', identite: null });
    assert.deepEqual(analyser('#maire-agent/ag-1', null), { genre: 'agent', identite: null, agent: 'ag-1' });
  });
  it('EX-011 : `#maire/citer/<texte>` cite pour le maire choisi quel que soit le texte, même un texte qui ressemble à une identité', () => {
    for (const texte of ['maire-1', 'projet-a/maire-1', 'taches', 'projet-b/maire-3/taches', 'a/b/c']) {
      const a = analyser(lienCiter(texte), l);
      assert.deepEqual(a, { genre: 'citer', identite: null, texte: citationDepuis(lienCiter(texte)) as string }, texte);
      assert.equal(a?.identite, null);
    }
    assert.deepEqual(analyser('#maire/citer/%E0%A4%A', l), { genre: 'citer', identite: null }, 'mal encodé : rien à citer');
    assert.deepEqual(analyser('#maire/citer/%20', l), { genre: 'citer', identite: null }, 'texte vide : rien à citer');
    assert.equal(analyser(lienCiter('x'), null)?.genre, 'citer');
  });
  it('EX-011 : une identité inconnue ouvre `#maire` ; un projet nommé citer ou taches n’est jamais une identité', () => {
    for (const h of ['#maire/projet-z/maire-9', '#maire/projet-a/maire-9', '#maire/projet-a', '#maire/', '#maire/projet-a/maire-1/autre', '#maire/projet-a/maire-1/taches/x', '#maire/taches/maire-1', '#maire/Projet-A/maire-1', '#maire/projet-a/maire-1?x']) {
      assert.deepEqual(analyser(h, l), { genre: 'maire', identite: null, inconnue: true }, h);
    }
    assert.deepEqual(analyser('#maire/projet-a/maire-1', null), { genre: 'maire', identite: null, inconnue: true }, 'sans liste, aucune identité n’est connue');
  });
  it('un sous-agent d’un maire inconnu n’est pas ouvert ; un identifiant hors forme non plus', () => {
    assert.deepEqual(analyser('#maire-agent/projet-z/maire-9/ag-1', l), { genre: 'agent', identite: null, inconnue: true });
    assert.deepEqual(analyser('#maire-agent/projet-a/maire-1/a b', l), { genre: 'agent', identite: null, inconnue: true });
    assert.deepEqual(analyser('#maire-agent/', l), { genre: 'agent', identite: null, inconnue: true });
    assert.deepEqual(analyser(`#maire-agent/${'a'.repeat(65)}`, l), { genre: 'agent', identite: null, inconnue: true });
  });
  it('une adresse qui n’est pas celle du maire : null', () => {
    for (const h of ['', '#', '#planches/x', '#maires', '#maire-x', '#documents/a', 'maire']) assert.equal(analyser(h, l), null, h);
  });
  it('visee : l’identité nommée, sinon (`#maire/taches`) la cible des tâches, sinon le choisi', () => {
    const t = liste({ a1: { taches: 1 } });
    assert.equal(visee({ genre: 'taches', identite: 'projet-b/maire-3' }, 'projet-a/maire-1', t), 'projet-b/maire-3');
    assert.equal(visee({ genre: 'taches', identite: null }, 'projet-b/maire-3', t), 'projet-a/maire-1');
    assert.equal(visee({ genre: 'taches', identite: null }, 'projet-a/maire-1', t), 'projet-a/maire-1');
    assert.equal(visee({ genre: 'maire', identite: null }, 'projet-b/maire-3', t), 'projet-b/maire-3');
    assert.equal(visee({ genre: 'taches', identite: null }, null, null), null, 'maire d’origine');
  });
});

describe('roster : brouillon, stockage, commandes (BR-023, EX-012, D-8)', () => {
  it('le maire d’origine garde sa clé de stockage ; un maire explicite a la sienne, sans collision avec une autre identité', () => {
    assert.equal(cleBrouillon(null), CLE_BROUILLON);
    assert.equal(cleBrouillon(HISTORIQUE), CLE_BROUILLON);
    assert.equal(cleBrouillon('projet-a/maire-1'), `${CLE_BROUILLON}:projet-a/maire-1`);
    const cles = tous(liste()).map((m) => cleBrouillon(m.id));
    assert.equal(new Set([...cles, CLE_BROUILLON]).size, cles.length + 1);
  });
  it('EX-012 : le brouillon de maire-1 se retrouve après un passage par maire-2, celui de maire-2 est vide (aucune fuite)', () => {
    const s = stock();
    const [c1, c2] = [cleBrouillon('projet-a/maire-1'), cleBrouillon('projet-a/maire-2')];
    ecrireBrouillon(s, 'texte pour le maire 1', c1);
    assert.equal(lireBrouillon(s, c2), '');
    ecrireBrouillon(s, 'autre texte', c2);
    assert.equal(lireBrouillon(s, c1), 'texte pour le maire 1');
    assert.equal(lireBrouillon(s, c2), 'autre texte');
    assert.equal(lireBrouillon(s), '', 'celui du maire d’origine n’est pas touché');
    ecrireBrouillon(s, '', c1);
    assert.deepEqual([...s.m.keys()], [c2]);
    assert.doesNotThrow(() => ecrireBrouillon(casse, 'x', c1));
    assert.equal(lireBrouillon(casse, c1), '');
  });
  it('le dernier maire consulté : lu et écrit sous try/catch ; absent, vide ou refusé = aucun', () => {
    const s = stock();
    assert.equal(lireChoisi(s), null);
    ecrireChoisi(s, 'projet-b/maire-3');
    assert.equal(s.m.get(CLE_CHOISI), 'projet-b/maire-3');
    assert.equal(lireChoisi(s), 'projet-b/maire-3');
    ecrireChoisi(s, null);
    assert.equal(s.m.size, 0);
    assert.equal(lireChoisi(undefined), null);
    assert.equal(lireChoisi(casse), null);
    assert.doesNotThrow(() => ecrireChoisi(casse, 'projet-a/maire-1'));
    assert.doesNotThrow(() => ecrireChoisi(undefined, 'projet-a/maire-1'));
    assert.equal(lireChoisi(stock({ [CLE_CHOISI]: '' })), null);
  });
  it('une identité enregistrée qui n’existe plus n’est pas retenue (premier maire)', () => {
    assert.equal(choixInitial(null, lireChoisi(stock({ [CLE_CHOISI]: 'projet-z/maire-9' })), liste()), 'projet-a/maire-1');
  });
  it('BR-023 : le maire visé est posé sur les arguments d’une identité explicite, rien de plus pour l’historique', () => {
    assert.deepEqual(avecMaire('projet-a/maire-2', { message: 'x' }), { message: 'x', maire: 'projet-a/maire-2' });
    assert.deepEqual(avecMaire('projet-a/maire-2', {}), { maire: 'projet-a/maire-2' });
    assert.deepEqual(avecMaire('projet-a/maire-2', undefined), { maire: 'projet-a/maire-2' });
    const args = { message: 'x' };
    assert.equal(avecMaire(null, args), args, 'historique : les mêmes arguments, la même trame');
    assert.equal(avecMaire(null, undefined), undefined);
    assert.deepEqual(avecMaire('projet-a/maire-2', { maire: 'projet-b/maire-3', message: 'x' }), { maire: 'projet-a/maire-2', message: 'x' }, 'un argument ne choisit pas un autre maire');
    assert.deepEqual(args, { message: 'x' }, 'les arguments reçus ne sont pas modifiés');
  });
  it('estHisto / explicite : l’historique (ou rien) vaut null', () => {
    assert.equal(estHisto(null), true);
    assert.equal(estHisto(HISTORIQUE), true);
    assert.equal(estHisto('principal/maire-2'), false);
    assert.equal(explicite(HISTORIQUE), null);
    assert.equal(explicite(undefined), null);
    assert.equal(explicite('projet-a/maire-1'), 'projet-a/maire-1');
  });
});

// ── La page rendue (rendu statique, comme disposition.test.ts : Vite réunit les composants, le cœur est factice) ─────────────────────
// Ce qui se voit sans navigateur : le sélecteur groupé, ses pastilles, le maire dont le fil est lu, l'absence de sélecteur avec un seul
// maire. Le changement de maire (abonnements, remontage), l'adresse et le clavier se constatent sur l'instance d'essai (WI-9).
const build = await import('vite').then((m) => m.build).catch(() => null);
type Rendu = {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  onglets: { maire: unknown };
  panneau: unknown;
};
const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));
let dossier = '';
let page: Rendu;
before(async () => {
  if (!build) return;
  const sortie = await build({
    configFile: false,
    logLevel: 'silent',
    root: ici('../../..'),
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: { alias: { '@gc-cockpit/coeur': ici('./fixtures/coeur-factice.tsx') } },
    build: { write: false, minify: false, lib: { entry: ici('./fixtures/entree-page.tsx'), formats: ['es'], fileName: () => 'rendu.js' } },
  });
  const res = Array.isArray(sortie) ? sortie[0] : sortie;
  assert.ok('output' in res, 'bundle de rendu');
  dossier = mkdtempSync(join(tmpdir(), 'maire-roster-'));
  for (const o of res.output) if (o.type === 'chunk') writeFileSync(join(dossier, o.fileName), o.code);
  const vrai = globalThis.MessageChannel; // le build navigateur de react-dom/server ouvre un MessageChannel à l'import
  globalThis.MessageChannel = class {
    port1 = {};
    port2 = {};
  } as unknown as typeof MessageChannel;
  try {
    page = (await import(pathToFileURL(join(dossier, 'rendu.js')).href)) as Rendu;
  } finally {
    globalThis.MessageChannel = vrai;
  }
});
after(() => dossier && rmSync(dossier, { recursive: true, force: true }));

const g = globalThis as { __sujets?: Record<string, unknown> };
const etat = (erreur: string) => ({ sid: null, question: null, live: null, error: erreur, lo: 0, older: false, e: 'e', now: 1 });
const rendre = (sujets: Record<string, unknown>) => {
  g.__sujets = sujets;
  try {
    return page.renderToStaticMarkup(page.createElement(page.onglets.maire));
  } finally {
    delete g.__sujets;
  }
};
// Le panneau garde le sélecteur à pastilles (#101, OQ-001, BR-028) : c'est lui qui montre la place et le balisage du sélecteur d'avant.
const rendrePanneau = (sujets: Record<string, unknown>) => {
  g.__sujets = sujets;
  try {
    return page.renderToStaticMarkup(page.createElement(page.panneau, {}));
  } finally {
    delete g.__sujets;
  }
};

// #101 : avec deux maires ou plus, la page de l'onglet a la colonne et plus de sélecteur dans le chat ; les trois premiers cas jugent
// donc le sélecteur à pastilles dans le panneau, qui le garde.
describe('roster : la page rendue', { skip: !build }, () => {
  const sujets = (l: ListeMaires) => ({
    'maire.maires': l,
    'maire.etat.projet-a.maire-1': etat('fil de maire-1'),
    'maire.etat.projet-a.maire-2': etat('fil de maire-2'),
    'maire.etat.projet-b.maire-3': etat('fil de maire-3'),
    'maire.etat': etat('fil d’origine'),
  });
  it('deux projets, trois maires : un titre par projet, un radio par maire nommé « maire · projet », le premier lu', () => {
    const h = rendrePanneau(sujets(liste()));
    assert.match(h, /<nav class="maires" aria-label="maires">/);
    assert.deepEqual([...h.matchAll(/<h3 id="maires-[a-z-]+">([^<]*)/g)].map((x) => x[1]), ['Projet A', 'Projet B']);
    assert.deepEqual([...h.matchAll(/aria-label="(maire-\d · Projet [AB])"/g)].map((x) => x[1]), ['maire-1 · Projet A', 'maire-2 · Projet A', 'maire-3 · Projet B']);
    assert.equal((h.match(/name="maire-choisi"/g) ?? []).length, 3);
    assert.match(h, /<input type="radio" aria-label="maire-1 · Projet A" name="maire-choisi" checked="" value="projet-a\/maire-1"\/>/);
    assert.equal((h.match(/name="maire-choisi"[^>]* checked=""/g) ?? []).length, 1, 'un seul maire ouvert');
    assert.match(h, /fil de maire-1/);
    assert.doesNotMatch(h, /fil de maire-2|fil de maire-3|fil d’origine/, 'seul le fil du maire choisi est lu');
    assert.doesNotMatch(h, /attend une réponse/, 'aucune pastille sans attente');
  });
  it('EX-010 : maire-2 attend : pastille ● doublée d’un mot sur lui et sur son projet (compte 1), pas sur projet-b', () => {
    const h = rendrePanneau(sujets(liste({ a2: { attend: true } })));
    assert.match(h, /aria-label="maire-2 · Projet A — attend une réponse"/);
    assert.match(h, /<h3 id="maires-projet-a">Projet A<span class="pastille" aria-hidden="true"> ●<\/span><span class="sr"> un maire attend une réponse<\/span><\/h3>/);
    assert.match(h, /<h3 id="maires-projet-b">Projet B<\/h3>/);
    assert.equal((h.match(/class="pastille"/g) ?? []).length, 2, 'sur le maire et sur son projet');
  });
  it('deux maires d’un projet attendent : le compte est sur le titre du projet', () => {
    const h = rendrePanneau(sujets(liste({ a1: { attend: true }, a2: { attend: true } })));
    assert.match(h, /Projet A<span class="pastille" aria-hidden="true"> ●  ?2<\/span><span class="sr"> 2 maires attendent une réponse<\/span>/);
  });
  it('#101 : l’onglet à trois maires rend la colonne et plus de sélecteur dans le chat ; un seul maire : pas d’enveloppe', () => {
    const h = rendre(sujets(liste()));
    assert.match(h, /<div class="maires-page"><nav class="col-maires"/);
    assert.doesNotMatch(h, /<nav class="maires"|name="maire-choisi"/);
    assert.equal((h.match(/name="maire-colonne"/g) ?? []).length, 3);
    assert.match(h, /fil de maire-1/);
    const un: ListeMaires = { projets: [{ id: 'projet-a', nom: 'Projet A', maires: [maire('projet-a', 'maire-1')] }] };
    assert.doesNotMatch(rendre(sujets(un)), /maires-page|col-maires/);
  });
  it('D-9 : un seul maire explicite : pas de sélecteur, mais ses sujets suffixés (le sujet d’origine n’est pas lu)', () => {
    const un: ListeMaires = { projets: [{ id: 'projet-a', nom: 'Projet A', maires: [maire('projet-a', 'maire-1')] }] };
    const h = rendre(sujets(un));
    assert.doesNotMatch(h, /class="maires"|name="maire-choisi"/);
    assert.match(h, /fil de maire-1/);
    assert.doesNotMatch(h, /fil d’origine/);
  });
  it('BR-019 : sans maire.maires (config d’avant #93) : aucun sélecteur, les sujets d’origine', () => {
    const h = rendre({ 'maire.etat': etat('fil d’origine'), 'maire.etat.projet-a.maire-1': etat('fil de maire-1') });
    assert.doesNotMatch(h, /class="maires"|name="maire-choisi"/);
    assert.match(h, /fil d’origine/);
    assert.doesNotMatch(h, /fil de maire-1/);
  });
  it('revue de #93 (F-1) : projets explicites, maire.maires pas encore arrivé : rien n’est monté comme le maire d’origine', () => {
    const config = { projets: [{ id: 'projet-a', nom: 'Projet A', rigs: [], maires: ['maire-1', 'maire-2'] }] };
    const h = rendre({ 'coeur.config': config, 'maire.etat': etat('fil d’origine') });
    assert.match(h, /chargement des maires…/);
    assert.doesNotMatch(h, /fil d’origine|<textarea/, 'ni fil ni saisie du maire d’origine');
    const apres = rendre({ 'coeur.config': config, ...sujets(liste()) });
    assert.match(apres, /fil de maire-1/);
    assert.doesNotMatch(apres, /chargement des maires…/);
  });
  it('une valeur illisible de maire.maires : retour au maire d’origine, sans sélecteur', () => {
    const h = rendre({ 'maire.maires': { projets: 'x' }, 'maire.etat': etat('fil d’origine') });
    assert.doesNotMatch(h, /class="maires"/);
    assert.match(h, /fil d’origine/);
  });
});
