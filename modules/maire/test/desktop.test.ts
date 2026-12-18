// Recettes de gc-cockpit#58 (le chat du maire façon Desktop). Fixtures inventées : aucun texte d'un vrai fil.
// Serveur : champs bornés des Edit, Write et questions, différence structurée, modèle et effort.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { Maire, toursBruts, type ConfigMaire, type Json, type Tour } from '../maire.ts';
import { difference, lcs, LCS_MAX } from '../web/difference.ts';
import { citationDepuis, ctrlU, grouper, lienCiter, ligneEtat, ouvrirMenu, rangees, titre, type CarteAsk, type Tour as TourFil } from '../web/fil.ts';
import * as R from '../web/reglages.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-desktop-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

const appel = (nom: string, input: Json, id = 't1'): Json => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: nom, input }] } });
const resultat = (id: string, contenu: unknown, kw: Json = {}, err = false): Json => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: contenu, ...(err ? { is_error: true } : {}) }] },
  ...kw,
});
const hunk = (oldStart: number, newStart: number, lines: string[]) => ({ oldStart, oldLines: 1, newStart, newLines: 1, lines });

describe('maire#58 : champs ajoutés au fil', () => {
  it('Edit : ancien, nouveau, tous ; le texte et la description d’avant ne changent pas ; coupé à 20 000 avec tronque', () => {
    const [a] = toursBruts(appel('Edit', { file_path: '/p/a.ts', old_string: 'x', new_string: 'y', replace_all: true, description: 'd' }));
    assert.deepEqual(a.outil, { id: 't1', nom: 'Edit', desc: 'd', arg: '/p/a.ts', ancien: 'x', nouveau: 'y', tous: true });
    assert.equal(a.text, '[Edit] /p/a.ts');
    const [b] = toursBruts(appel('Edit', { file_path: '/p/a.ts', old_string: 'o'.repeat(20001), new_string: 'n' }));
    assert.equal(b.outil?.ancien?.length, 20000);
    assert.equal(b.outil?.nouveau, 'n');
    assert.equal(b.outil?.tous, undefined);
    assert.equal(b.outil?.tronque, true);
    assert.equal(toursBruts(appel('Edit', { file_path: '/p', old_string: 'x', new_string: 'y' }))[0].outil?.tronque, undefined);
  });

  it('Write : contenu borné ; Bash et Read gardent leur forme d’avant', () => {
    const [w] = toursBruts(appel('Write', { file_path: '/p/n.ts', content: 'a\nb' }));
    assert.deepEqual(w.outil, { id: 't1', nom: 'Write', arg: '/p/n.ts', contenu: 'a\nb' });
    assert.equal(toursBruts(appel('Write', { file_path: '/p', content: 'c'.repeat(20001) }))[0].outil?.tronque, true);
    assert.deepEqual(toursBruts(appel('Bash', { command: 'ls', description: 'liste' }))[0].outil, { id: 't1', nom: 'Bash', desc: 'liste', arg: 'ls' });
    assert.deepEqual(toursBruts(appel('Read', { file_path: '/p' }))[0].outil, { id: 't1', nom: 'Read', arg: '/p' });
  });

  it('Write « create » : patch vide = pas de patch ; cree posé ; originalFile jamais repris', () => {
    const [r] = toursBruts(resultat('t1', 'ok', { toolUseResult: { type: 'create', filePath: '/p/n.ts', content: 'a', structuredPatch: [], originalFile: 'SECRET-ANCIEN' } }));
    assert.deepEqual(r.res, { id: 't1', err: false, cree: true });
    assert.ok(!JSON.stringify(r).includes('SECRET-ANCIEN'));
  });

  it('Edit : différence structurée gardée (ancienne et nouvelle première ligne), hunk sans ligne écarté', () => {
    const [r] = toursBruts(
      resultat('t1', 'ok', { toolUseResult: { structuredPatch: [hunk(10, 12, [' c', '-a', '+b']), hunk(40, 42, []), hunk(50, 52, ['+z'])], originalFile: 'SECRET-ANCIEN' } }),
    );
    assert.deepEqual(r.res?.patch, [
      { a: 10, b: 12, lignes: [' c', '-a', '+b'] },
      { a: 50, b: 52, lignes: ['+z'] },
    ]);
    assert.equal(r.res?.cree, undefined);
    assert.ok(!JSON.stringify(r).includes('SECRET-ANCIEN'));
  });

  it('une différence plus grosse que 20 000 caractères est coupée et signalée', () => {
    const lignes = Array.from({ length: 30 }, () => '+' + 'x'.repeat(999));
    const [r] = toursBruts(resultat('t1', 'ok', { toolUseResult: { structuredPatch: [hunk(1, 1, lignes)] } }));
    const total = r.res!.patch!.flatMap((h) => h.lignes).join('').length;
    assert.ok(total <= 20000 && total >= 19000, String(total));
    assert.equal(r.res?.tronque, true);
  });

  it('une ligne à deux tool_result ne lit pas toolUseResult', () => {
    const l = {
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'a', content: 'x' },
          { type: 'tool_result', tool_use_id: 'b', content: 'y' },
        ],
      },
      toolUseResult: { type: 'create', structuredPatch: [hunk(1, 1, ['+a'])], answers: { q: 'r' } },
    };
    assert.deepEqual(
      toursBruts(l).map((t) => t.res),
      [
        { id: 'a', err: false },
        { id: 'b', err: false },
      ],
    );
  });

  it('un Edit refusé (toolUseResult en chaîne) n’a ni patch ni cree', () => {
    const [r] = toursBruts(resultat('t1', 'refusé', { toolUseResult: 'Error: refusé' }, true));
    assert.deepEqual(r.res, { id: 't1', err: true });
  });

  it('AskUserQuestion : questions bornées sur l’appel, réponses bornées sur le résultat', () => {
    const q = { question: 'Choix ?', header: 'H', multiSelect: false, options: [{ label: 'A', description: 'da' }, { label: 'B', description: 'db' }] };
    const [a] = toursBruts(appel('AskUserQuestion', { questions: [q] }));
    assert.deepEqual(a.outil?.questions, [q]);
    assert.equal(a.outil?.tronque, undefined);
    const long = toursBruts(appel('AskUserQuestion', { questions: [{ ...q, question: 'q'.repeat(900) }] }))[0].outil!;
    assert.equal(long.questions?.[0].question.length, 500);
    assert.equal(long.tronque, true);
    const [r] = toursBruts(resultat('t1', 'ok', { toolUseResult: { answers: { 'Choix ?': 'A', Autre: 'r'.repeat(3000) } } }));
    assert.equal(r.res?.reponses?.length, 2);
    assert.deepEqual(r.res?.reponses?.[0], { question: 'Choix ?', reponse: 'A' });
    assert.equal(r.res?.reponses?.[1].reponse.length, 2000);
    assert.equal(toursBruts(resultat('t1', 'interrompu', { toolUseResult: 'User rejected' }))[0].res?.reponses, undefined);
  });
});

describe('maire#58 : modèle et effort de la session', () => {
  const config: ConfigMaire = {
    api: 'http://127.0.0.1:9',
    city: 'essai',
    modele: 'mayor',
    tmux: '/nulle/part',
    crochets: join(TMP, 'crochets'),
    transcripts: join(TMP, 'projects'),
  };
  const nouveau = () => {
    const m = new Maire(config, { publier() {}, ajouter(..._t: Tour[]) {}, vider() {}, journal() {} });
    m.reset('s1', 'mayor');
    return m;
  };
  const rep = (uuid: string, model: string, kw: Json = {}): Json => ({ uuid, type: 'assistant', message: { id: `m${uuid}`, model, content: [{ type: 'text', text: 'ok' }] }, ...kw });

  it('après une réponse du maire, etat() donne modèle et effort ; <synthetic> et sous-agents sont ignorés ; reset() efface', () => {
    const m = nouveau();
    assert.equal(m.etat().modele, undefined);
    m.merge([rep('1', 'modele-a', { effort: 'high' })]);
    assert.equal(m.etat().modele, 'modele-a');
    assert.equal(m.etat().effort, 'high');
    m.merge([rep('2', '<synthetic>')]);
    m.merge([rep('3', 'modele-b', { isSidechain: true, effort: 'low' })]);
    m.merge([rep('4', 'modele-c', { isMeta: true })]);
    assert.equal(m.etat().modele, 'modele-a');
    assert.equal(m.etat().effort, 'high');
    m.merge([rep('5', 'modele-d')]); // pas d'effort sur cette ligne : le précédent ne reste pas affiché
    assert.equal(m.etat().modele, 'modele-d');
    assert.equal(m.etat().effort, undefined);
    m.reset('s2', 'mayor');
    assert.equal(m.etat().modele, undefined);
  });

  it('modèle et effort sont bornés à 80 caractères', () => {
    const m = nouveau();
    m.merge([rep('1', 'm'.repeat(200), { effort: 'e'.repeat(200) })]);
    assert.equal((m.etat().modele as string).length, 80);
    assert.equal((m.etat().effort as string).length, 80);
  });
});

// ── Navigateur : fonctions pures ─────────────────────────────────────────────────────────────────────────────────
// Des lignes du transcript au fil tel que le navigateur le reçoit (les tours du serveur doivent être assignables à ceux du web).
const fil = (lignes: Json[]): TourFil[] => lignes.flatMap((l) => toursBruts(l)).map((t, i): TourFil => ({ n: i + 1, ...t }));
const edit = (id: string, chemin: string, ancien: string, nouveau: string, patch?: ReturnType<typeof hunk>[]): Json[] => [
  appel('Edit', { file_path: chemin, old_string: ancien, new_string: nouveau }, id),
  resultat(id, 'ok', { toolUseResult: { structuredPatch: patch ?? [] } }),
];
const ecrit = (id: string, chemin: string, contenu: string, type = 'create', patch: ReturnType<typeof hunk>[] = []): Json[] => [
  appel('Write', { file_path: chemin, content: contenu }, id),
  resultat(id, 'ok', { toolUseResult: { type, structuredPatch: patch } }),
];
const bash = (id: string, cmd: string, desc?: string): Json[] => [appel('Bash', { command: cmd, ...(desc ? { description: desc } : {}) }, id), resultat(id, 'sortie')];

describe('maire#58 : différence', () => {
  const une = (lignes: Json[]) => rangees(fil(lignes))[0];

  it('un Edit avec différence structurée garde les vrais numéros de ligne', () => {
    const d = difference(une(edit('e', '/p/a.ts', 'a', 'b', [{ oldStart: 40, oldLines: 3, newStart: 42, newLines: 3, lines: [' avant', '-a', '+b', ' après'] }])))!;
    assert.deepEqual(d.lignes, [
      { genre: ' ', a: 40, b: 42, texte: 'avant' },
      { genre: '-', a: 41, texte: 'a' },
      { genre: '+', b: 43, texte: 'b' },
      { genre: ' ', a: 42, b: 44, texte: 'après' },
    ]);
    assert.equal(d.plus, 1);
    assert.equal(d.moins, 1);
    assert.equal(d.tronque, false);
  });

  it('un Edit sans différence structurée passe par le LCS : numéros à partir de 1, comptes exacts', () => {
    const d = difference(une(edit('e', '/p/a.ts', 'un\ndeux\ntrois', 'un\n2\ntrois\nquatre')))!;
    assert.deepEqual(
      d.lignes.map((l) => `${l.genre}${l.a ?? ''}/${l.b ?? ''}:${l.texte}`),
      [' 1/1:un', '-2/:deux', '+/2:2', ' 3/3:trois', '+/4:quatre'],
    );
    assert.equal(d.plus, 2);
    assert.equal(d.moins, 1);
  });

  it('un Write d’un fichier neuf avec patch vide = tout en ajout, +n −0 exact', () => {
    const d = difference(une(ecrit('w', '/p/n.ts', 'a\nb\nc')))!;
    assert.deepEqual(d.lignes.map((l) => `${l.genre}${l.b}:${l.texte}`), ['+1:a', '+2:b', '+3:c']);
    assert.equal(d.plus, 3);
    assert.equal(d.moins, 0);
  });

  it('un saut de ligne final n’ajoute pas de ligne vide', () => {
    const d = difference(rangees(fil(ecrit('w', '/p/n.ts', 'a\nb\n')))[0])!;
    assert.deepEqual(d.lignes.map((l) => l.texte), ['a', 'b']);
    assert.equal(d.plus, 2);
  });

  it('un Write « update » prend le patch ; sans patch il n’y a rien à montrer', () => {
    const d = difference(une(ecrit('w', '/p/n.ts', 'x', 'update', [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+x'] }])))!;
    assert.equal(d.plus + d.moins, 2);
    assert.equal(difference(une(ecrit('w', '/p/n.ts', 'x', 'update'))), null);
  });

  it('un champ tronqué est signalé', () => {
    const r = une([appel('Edit', { file_path: '/p', old_string: 'o'.repeat(20001), new_string: 'n' }, 'e'), resultat('e', 'ok')]);
    assert.equal(difference(r)!.tronque, true);
  });

  it('Edit refusé, sans résultat, ou autre outil : pas de différence', () => {
    assert.equal(difference(une([appel('Edit', { file_path: '/p', old_string: 'a', new_string: 'b' }, 'e'), resultat('e', 'refusé', {}, true)])), null);
    assert.equal(difference(une([appel('Edit', { file_path: '/p', old_string: 'a', new_string: 'b' }, 'e')])), null);
    assert.equal(difference(une(bash('b', 'ls'))), null);
  });

  it('lcs : sans rien de commun, tout retiré puis tout ajouté ; au-delà de la borne aussi', () => {
    assert.deepEqual(lcs(['a', 'b'], ['c']).map((l) => l.genre), ['-', '-', '+']);
    const grand = Array.from({ length: LCS_MAX + 1 }, (_, i) => `l${i}`);
    const l = lcs(['début', ...grand, 'fin'], ['début', 'neuf', 'fin']);
    assert.equal(l.filter((x) => x.genre === '-').length, LCS_MAX + 1);
    assert.deepEqual([l[0].genre, l[0].texte, l.at(-1)!.genre, l.at(-1)!.texte, l.at(-1)!.a, l.at(-1)!.b], [' ', 'début', ' ', 'fin', LCS_MAX + 3, 3]);
  });
});

describe('maire#58 : titre de la ligne repliée', () => {
  it('Write, Edit et deux Bash : « Créé a.ts, modifié b.ts, 2 commandes +n −m »', () => {
    const t = titre(fil([...ecrit('w', '/p/src/a.ts', 'x\ny'), ...edit('e', '/p/src/b.ts', 'a', 'b', [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b', '+c'] }]), ...bash('b1', 'ls'), ...bash('b2', 'pwd')]));
    assert.equal(t.texte, 'Créé a.ts, modifié b.ts, 2 commandes +4 −1');
    assert.equal(t.erreurs, 0);
  });

  it('un fichier créé puis modifié : « Créé et modifié a.ts » ; deux fichiers du même verbe', () => {
    assert.equal(titre(fil([...ecrit('w', '/p/a.ts', 'x'), ...edit('e', '/p/a.ts', 'x', 'y', [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-x', '+y'] }])])).texte, 'Créé et modifié a.ts +2 −1');
    assert.equal(titre(fil([...edit('e1', '/p/a.ts', 'x', 'y'), ...edit('e2', '/p/b.ts', 'x', 'y')])).texte, 'Modifié a.ts et b.ts +2 −2');
  });

  it('plus de deux fichiers : comptés, jamais nommés', () => {
    const t = titre(fil([...ecrit('w', '/p/n.ts', 'x'), ...edit('e1', '/p/a.ts', 'x', 'y'), ...edit('e2', '/p/b.ts', 'x', 'y'), ...edit('e3', '/p/c.ts', 'x', 'y')]));
    assert.equal(t.texte, '1 fichier créé, 3 fichiers modifiés +4 −3');
  });

  it('un seul Bash avec description = cette description ; sans description, « 1 commande »', () => {
    assert.equal(titre(fil(bash('b', 'git status', 'Voir l’état du dépôt'))).texte, 'Voir l’état du dépôt');
    assert.equal(titre(fil(bash('b', 'git status'))).texte, '1 commande');
  });

  it('les autres outils sont comptés par famille', () => {
    const lire = (id: string): Json[] => [appel('Read', { file_path: '/p' }, id), resultat(id, 'x')];
    assert.equal(titre(fil([...lire('a'), ...lire('b'), ...lire('c')])).texte, '3 lectures');
    assert.equal(titre(fil([...lire('a'), appel('Grep', { pattern: 'x' }, 'g'), appel('Agent', { description: 'd' }, 'ag')])).texte, '1 lecture, 1 recherche, 1 agent');
  });

  it('un Edit refusé ou sans résultat ne compte ni comme modifié ni dans +n −m ; l’erreur est signalée', () => {
    const t = titre(fil([...edit('e1', '/p/a.ts', 'x', 'y'), appel('Edit', { file_path: '/p/b.ts', old_string: 'x', new_string: 'y' }, 'e2'), appel('Edit', { file_path: '/p/c.ts', old_string: 'x', new_string: 'y' }, 'e3'), resultat('e3', 'refusé', {}, true)]));
    assert.equal(t.texte, 'Modifié a.ts, 2 éditions +1 −1');
    assert.equal(t.erreurs, 1);
  });

  it('au-delà de 120 caractères, le titre est coupé et finit par « … » ; basenames seulement', () => {
    const t = titre(fil(bash('b', 'x', 'd'.repeat(300)))).texte;
    assert.equal(Array.from(t).length, 120);
    assert.ok(t.endsWith('…'));
    assert.ok(!titre(fil(edit('e', '/très/long/chemin/a.ts', 'x', 'y'))).texte.includes('chemin'));
  });
});

describe('maire#58 : réglages de lecture', () => {
  const stock = (init: Record<string, string> = {}) => {
    const m = new Map(Object.entries(init));
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
  };

  it('absent, non numérique, vide ou hors bornes : le défaut, pas la borne', () => {
    for (const v of [undefined, 'abc', '', '  ', '639', '1201']) assert.equal(R.lire(stock(v == null ? {} : { [R.CLE_LARGEUR]: v })).largeur, 820, String(v));
    for (const v of [undefined, 'abc', '', '13', '21']) assert.equal(R.lire(stock(v == null ? {} : { [R.CLE_TEXTE]: v })).texte, 17, String(v));
    assert.equal(R.lire(undefined).largeur, 820);
  });

  it('une valeur dans les bornes (bornes comprises) est relue telle quelle', () => {
    assert.deepEqual(R.lire(stock({ [R.CLE_LARGEUR]: '640', [R.CLE_TEXTE]: '20' })), { largeur: 640, texte: 20 });
    assert.deepEqual(R.lire(stock({ [R.CLE_LARGEUR]: '1200', [R.CLE_TEXTE]: '14' })), { largeur: 1200, texte: 14 });
  });

  it('écrire puis relire ; effacer retire les deux clés', () => {
    const s = stock();
    R.ecrire(s, 'largeur', 900);
    R.ecrire(s, 'texte', 15);
    assert.deepEqual(R.lire(s), { largeur: 900, texte: 15 });
    R.effacer(s);
    assert.equal(s.m.size, 0);
    assert.deepEqual(R.lire(s), { largeur: 820, texte: 17 });
  });

  it('un stockage qui lève une exception donne le défaut sans erreur', () => {
    const casse = {
      getItem: () => {
        throw new Error('refusé');
      },
      setItem: () => {
        throw new Error('refusé');
      },
      removeItem: () => {
        throw new Error('refusé');
      },
    };
    assert.deepEqual(R.lire(casse), { largeur: 820, texte: 17 });
    R.ecrire(casse, 'largeur', 900);
    R.effacer(casse);
  });
});

describe('maire#58 : citation, ligne d’état, menu +, Ctrl+U', () => {
  it('lienCiter : citationDepuis rend le texte cité ; coupé à 1 000 ; spéciaux et retours à la ligne passent', () => {
    assert.equal(citationDepuis(lienCiter('Bonjour\n\nça va ? 100 % #x')), '> Bonjour\n>\n> ça va ? 100 % #x\n\n');
    assert.equal(citationDepuis(lienCiter('é'.repeat(1500)))?.length, 1000 + 2 + 2);
    assert.ok(lienCiter('a b').startsWith('#maire/citer/a%20b'));
  });

  it('ligneEtat : travaille depuis / au repos, champs absents omis, jamais « undefined » ni séparateur orphelin', () => {
    assert.equal(ligneEtat(true, 180, 'modele-a', 'high'), 'travaille depuis 3 min · modele-a · high');
    assert.equal(ligneEtat(true, null), 'travaille');
    assert.equal(ligneEtat(false, 5, 'modele-a'), 'au repos · modele-a');
    assert.equal(ligneEtat(false, null, undefined, 'high'), 'au repos · high');
    assert.equal(ligneEtat(false, null, '', null), 'au repos');
    assert.equal(ligneEtat(true, -3), 'travaille depuis 0,0 s');
  });

  it('ouvrirMenu : « / » seulement dans une saisie vide, « ! » sans doubler un préfixe, « joindre » ne touche pas au texte', () => {
    assert.deepEqual(ouvrirMenu('slash', ''), { texte: '/', joindre: false });
    assert.deepEqual(ouvrirMenu('slash', '  '), { texte: '/', joindre: false });
    assert.equal(ouvrirMenu('slash', 'bonjour').texte, 'bonjour');
    assert.equal(ouvrirMenu('bang', '').texte, '!');
    assert.equal(ouvrirMenu('bang', 'ls').texte, '!ls');
    assert.equal(ouvrirMenu('bang', '!ls').texte, '!ls');
    assert.equal(ouvrirMenu('bang', '/cost').texte, '/cost');
    assert.deepEqual(ouvrirMenu('joindre', 'texte'), { texte: 'texte', joindre: true });
  });

  it('ctrlU : Ctrl+U seul', () => {
    const e = { key: 'u', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false };
    assert.equal(ctrlU(e), true);
    assert.equal(ctrlU({ ...e, key: 'U' }), true);
    for (const k of ['shiftKey', 'altKey', 'metaKey'] as const) assert.equal(ctrlU({ ...e, [k]: true }), false, k);
    assert.equal(ctrlU({ ...e, ctrlKey: false }), false);
    assert.equal(ctrlU({ ...e, key: 'v' }), false);
  });
});

describe('maire#58 : carte de question dans le fil', () => {
  const Q = { question: 'Choix ?', header: 'H', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: 'db' }] };
  const askAppel = appel('AskUserQuestion', { questions: [Q] }, 'q1');
  const msg = (genre: 'user' | 'assistant', texte: string): Json => ({ type: genre, message: { content: [{ type: 'text', text: texte }] } });
  const cartes = (l: Json[]) => grouper(fil(l)).filter((g): g is CarteAsk => 'ask' in g);

  it('appel et résultat séparés par un autre groupe d’outils : une carte, le résultat n’entre pas dans la suite', () => {
    const g = grouper(fil([askAppel, ...bash('b1', 'ls'), resultat('q1', 'répondu', { toolUseResult: { answers: { 'Choix ?': 'B' } } }), ...bash('b2', 'pwd')]));
    const carte = g.find((x): x is CarteAsk => 'ask' in x)!;
    assert.equal(carte.recue, true);
    assert.deepEqual(carte.reponses, [{ question: 'Choix ?', reponse: 'B' }]);
    assert.equal(carte.texte, 'répondu');
    const suites = g.filter((x): x is Extract<typeof x, { items: TourFil[] }> => 'items' in x);
    assert.deepEqual(suites.map((x) => x.items.length), [4], 'les deux Bash restent une seule suite');
    assert.ok(!suites.some((x) => x.items.some((t) => t.res?.id === 'q1')), 'le résultat de la question n’est pas dans la suite');
    // une carte entre deux suites les sépare
    const entre = grouper(fil([...bash('b1', 'ls'), askAppel, ...bash('b2', 'pwd')]));
    assert.deepEqual(entre.map((x) => ('ask' in x ? 'ask' : 'items' in x ? 'suite' : '?')), ['suite', 'ask', 'suite']);
  });

  it('résultat sans answers (refus, interruption) : la carte garde le texte du résultat', () => {
    const [c] = cartes([askAppel, resultat('q1', 'interrompu par le user', { toolUseResult: 'User rejected' }, true)]);
    assert.equal(c.reponses, undefined);
    assert.equal(c.recue, true);
    assert.equal(c.texte, 'interrompu par le user');
  });

  it('question encore ouverte : carte sans résultat (recue faux) ; un résultat sans appel (page coupée) est tu', () => {
    assert.equal(cartes([askAppel])[0].recue, false);
    const g = grouper(fil([msg('user', 'salut'), resultat('inconnu', 'x')]));
    assert.equal(g.filter((x) => 'ask' in x).length, 0);
    assert.equal(rangees((g[1] as { items: TourFil[] }).items).length, 0, 'rien à montrer');
  });

  it('un AskUserQuestion sans question lisible reste un appel d’outil ordinaire', () => {
    assert.equal(cartes([appel('AskUserQuestion', { questions: [] }, 'q9')]).length, 0);
  });
});
