// Identité d'un maire (#93, WI-1) : grammaire `<projet>/<maire>`, sujets, dossiers d'état, étiquette de tampon, forme de
// `maire.maires`, attente, indicateur additionné. Noms factices seulement (`projet-a`, `maire-1`…).
// Aucun import de valeur du cœur : un test de module tourne dans une copie isolée du module (outils/installation.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  activiteDe,
  attenteDe,
  decouper,
  dossierDe,
  estHistorique,
  etiquetteDe,
  HISTORIQUE,
  identiteDe,
  identitesDe,
  indicateurSomme,
  listeDe,
  MAX_ACTIVITE,
  MIN_MOT_ACCES,
  motsAcces,
  nettoyerTexte,
  RE_IDENTITE,
  RE_SUJET,
  S_MAIRE,
  sujetDe,
  sujetsDe,
  type ProjetLu,
} from '../identite.ts';

const PROJETS: ProjetLu[] = [
  { id: 'projet-a', nom: 'Projet A', maires: [{ id: 'maire-1' }, { id: 'maire-2' }] },
  { id: 'projet-b', maires: [{ id: 'maire-1' }] },
];
const IMPLICITE: ProjetLu[] = [{ id: 'principal', nom: 'cockpit', maires: [{ id: 'maire' }], implicite: true }];

// L'égalité des copies avec le cœur (D-5) est vérifiée par `serveur/test/maire-identite.test.ts` : ce fichier tourne aussi dans la
// copie isolée du module (installation), où le cœur n'est pas là.
describe('identite.ts, module isolé (D-5)', () => {
  it('identite.ts ne dépend de rien (ni import, ni node:)', () => {
    // Le code seul : les commentaires de tête disent justement « ni node: ».
    const src = readFileSync(new URL('../identite.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /^\s*import\s/m);
    assert.doesNotMatch(src, /node:|process\.|Date\.|require\(/);
  });
});

describe('grammaire', () => {
  it('RE_IDENTITE : deux ids de la grammaire des ids, séparés par `/`', () => {
    for (const bon of ['projet-a/maire-1', 'principal/maire', 'a/b', `${'a'.repeat(24)}/${'b'.repeat(24)}`]) assert.match(bon, RE_IDENTITE, bon);
    for (const mauvais of ['', 'maire', 'projet-a', 'a/', '/b', 'a/b/c', 'A/b', 'a/B', '1a/b', 'a/1b', 'a_b/c', 'a.b/c', 'a/b.c', 'a /b', 'a/b\n', '../x', `${'a'.repeat(25)}/b`, `a/${'b'.repeat(25)}`, 'a\\b']) {
      assert.doesNotMatch(mauvais, RE_IDENTITE, JSON.stringify(mauvais));
    }
    assert.equal(`${'a'.repeat(24)}/${'b'.repeat(24)}`.length, 49);
  });

  it('S_MAIRE est fermé et borné, et son motif est RE_IDENTITE', () => {
    assert.deepEqual(S_MAIRE, { type: 'string', maxLength: 49, pattern: RE_IDENTITE.source });
  });

  it('identiteDe construit, et lève hors grammaire ou sur un id de projet réservé', () => {
    assert.equal(identiteDe('projet-a', 'maire-1'), 'projet-a/maire-1');
    for (const [p, m] of [['Projet', 'm'], ['p', 'm/x'], ['p', ''], ['', 'm'], ['p.q', 'm'], ['citer', 'maire-1'], ['taches', 'maire-1']] as const) {
      assert.throws(() => identiteDe(p, m), /identité de maire invalide/, `${p}/${m}`);
    }
  });

  it('decouper sépare, et rend null hors grammaire, réservé ou non-chaîne', () => {
    assert.deepEqual(decouper('projet-a/maire-2'), { projet: 'projet-a', maire: 'maire-2' });
    for (const v of ['', 'projet-a', 'citer/maire-1', 'taches/maire-1', 'a/b/c', null, undefined, 3, {}, ['a/b']]) assert.equal(decouper(v), null, JSON.stringify(v));
  });

  it("estHistorique : le seul principal/maire", () => {
    assert.equal(estHistorique('principal/maire'), true);
    for (const v of ['principal/maire-2', 'projet-a/maire', 'maire/principal', '']) assert.equal(estHistorique(v), false, v);
  });
});

describe('sujets (BR-006)', () => {
  it("sujetDe : nu pour l'historique, suffixé sinon", () => {
    for (const k of ['etat', 'fil', 'taches', 'ecran']) {
      assert.equal(sujetDe(`maire.${k}`, 'principal/maire'), `maire.${k}`);
      assert.equal(sujetDe(`maire.${k}`, 'projet-a/maire-1'), `maire.${k}.projet-a.maire-1`);
    }
  });

  it('sujetDe lève sur une identité invalide', () => {
    for (const v of ['', 'maire', 'citer/x', 'a/b/c']) assert.throws(() => sujetDe('maire.etat', v), /identité de maire invalide/, v);
  });

  it('sujetDe revérifie le nom rendu contre RE_SUJET en entier', () => {
    assert.throws(() => sujetDe('Maire.etat', 'projet-a/maire-1'), /nom de sujet invalide/);
    assert.throws(() => sujetDe(`maire.${'x'.repeat(60)}`, 'projet-a/maire-1'), /nom de sujet invalide/);
  });

  it('la plus longue identité tient dans RE_SUJET pour chaque sujet', () => {
    const id = `${'a'.repeat(24)}/${'b'.repeat(24)}`;
    const re = new RegExp(RE_SUJET);
    for (const k of ['etat', 'fil', 'taches', 'ecran']) assert.match(sujetDe(`maire.${k}`, id), re);
  });

  it("sujetsDe : projets explicites → quatre sujets par maire, l'indicateur et maire.maires", () => {
    const c = sujetsDe(PROJETS);
    assert.deepEqual(Object.keys(c.parMaire), ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-1']);
    assert.deepEqual(c.parMaire['projet-a/maire-2'], { etat: 'maire.etat.projet-a.maire-2', fil: 'maire.fil.projet-a.maire-2', taches: 'maire.taches.projet-a.maire-2', ecran: 'maire.ecran.projet-a.maire-2' });
    assert.equal(c.indicateur, 'maire.indicateur');
    assert.equal(c.maires, 'maire.maires');
    assert.equal(c.tous.length, 3 * 4 + 2);
    assert.equal(new Set(c.tous).size, c.tous.length);
    const re = new RegExp(RE_SUJET);
    for (const s of c.tous) assert.match(s, re, s);
  });

  it("sujetsDe : projet implicite → noms nus d'avant, ni sujet ni liste nouvelle", () => {
    const c = sujetsDe(IMPLICITE);
    assert.deepEqual(c.tous, ['maire.etat', 'maire.fil', 'maire.taches', 'maire.ecran', 'maire.indicateur']);
    assert.equal(c.maires, null);
  });

  it("sujetsDe : un seul maire explicite garde des sujets suffixés et publie maire.maires", () => {
    const c = sujetsDe([{ id: 'projet-a', maires: [{ id: 'maire-1' }] }]);
    assert.equal(c.parMaire['projet-a/maire-1']?.etat, 'maire.etat.projet-a.maire-1');
    assert.equal(c.maires, 'maire.maires');
  });

  it('sujetsDe : deux maires ne partagent jamais un sujet, et un doublon lève', () => {
    assert.throws(() => sujetsDe([{ id: 'projet-a', maires: [{ id: 'maire-1' }, { id: 'maire-1' }] }]), /en double/);
    assert.throws(() => sujetsDe([{ id: 'projet-a', maires: [{ id: 'maire-1' }] }, { id: 'projet-a', maires: [{ id: 'maire-1' }] }]), /en double/);
  });

  it("sujetsDe : un explicite nommé principal/maire garde les noms nus et ne les partage avec personne", () => {
    const c = sujetsDe([{ id: 'principal', maires: [{ id: 'maire' }, { id: 'maire-2' }] }]);
    assert.equal(c.parMaire[HISTORIQUE]?.etat, 'maire.etat');
    assert.equal(c.parMaire['principal/maire-2']?.etat, 'maire.etat.principal.maire-2');
    assert.equal(c.maires, 'maire.maires');
  });

  it('sujetsDe : un id de projet réservé lève', () => {
    assert.throws(() => sujetsDe([{ id: 'citer', maires: [{ id: 'maire-1' }] }]), /identité de maire invalide/);
  });
});

describe("dossiers d'état (BR-018)", () => {
  it("historique : <état>/maire ; explicite : <état>/maire/<projet>/<maire>", () => {
    assert.equal(dossierDe('/var/etat', 'principal/maire'), '/var/etat/maire');
    assert.equal(dossierDe('/var/etat', 'projet-a/maire-1'), '/var/etat/maire/projet-a/maire-1');
  });

  it("un slash final de l'état n'en double pas", () => {
    assert.equal(dossierDe('/var/etat/', 'principal/maire'), '/var/etat/maire');
    assert.equal(dossierDe('/var/etat///', 'projet-a/maire-1'), '/var/etat/maire/projet-a/maire-1');
    assert.equal(dossierDe('/', 'principal/maire'), '/maire');
  });

  it("hors instance (état vide) : chaîne vide ; une identité invalide lève quand même", () => {
    assert.equal(dossierDe('', 'projet-a/maire-1'), '');
    assert.equal(dossierDe('', 'principal/maire'), '');
    assert.throws(() => dossierDe('', '../x'), /identité de maire invalide/);
    assert.throws(() => dossierDe('/var/etat', '../../etc'), /identité de maire invalide/);
  });

  it('deux identités distinctes donnent deux dossiers distincts, aucun hors de <état>/maire', () => {
    const ids = identitesDe([...PROJETS, { id: 'principal', maires: [{ id: 'maire' }, { id: 'maire-2' }] }, { id: 'p', maires: [{ id: 'a-b' }, { id: 'a' }] }, { id: 'p-a', maires: [{ id: 'b' }] }]);
    const dossiers = ids.map((i) => dossierDe('/var/etat', i));
    assert.equal(new Set(dossiers).size, ids.length);
    for (const d of dossiers) assert.ok(d === '/var/etat/maire' || d.startsWith('/var/etat/maire/'), d);
    for (const d of dossiers) assert.doesNotMatch(d, /\.\./);
  });
});

describe('étiquette de tampon', () => {
  it('<projet>.<maire>', () => {
    assert.equal(etiquetteDe('projet-a/maire-1'), 'projet-a.maire-1');
    assert.equal(etiquetteDe('principal/maire'), 'principal.maire');
  });

  it('deux identités distinctes, deux étiquettes distinctes (le point n’est dans aucun id)', () => {
    assert.notEqual(etiquetteDe('a-b/c'), etiquetteDe('a/b-c'));
    assert.notEqual(etiquetteDe('projet-a/maire-1'), etiquetteDe('projet-a/maire-2'));
    assert.throws(() => etiquetteDe('a.b/c'), /identité de maire invalide/);
  });
});

describe('attenteDe', () => {
  it('rien : ni attend ni travaille', () => {
    for (const v of [undefined, null, 'x', 3, [], {}, { activity: 'idle' }, { question: null, pending: null, invite: null, live: null }, { invite: '' }]) {
      assert.deepEqual(attenteDe(v), { attend: false, travaille: false }, JSON.stringify(v));
    }
  });

  it('attend : question, approbation, invite, notification en direct', () => {
    assert.equal(attenteDe({ question: { id: 'q1', questions: [] } }).attend, true);
    assert.equal(attenteDe({ pending: { id: 'p1' } }).attend, true);
    assert.equal(attenteDe({ invite: 'Autoriser ?' }).attend, true);
    assert.equal(attenteDe({ live: { etat: 'notification', message: 'x' } }).attend, true);
  });

  it("travaille : l'état en direct prime, sinon activity", () => {
    assert.equal(attenteDe({ live: { etat: 'travail' } }).travaille, true);
    assert.equal(attenteDe({ live: { etat: 'attente' }, activity: 'in-turn' }).travaille, false);
    assert.equal(attenteDe({ activity: 'in-turn' }).travaille, true);
    assert.equal(attenteDe({ activity: 'idle' }).travaille, false);
  });

  it('un maire qui attend peut aussi travailler', () => {
    assert.deepEqual(attenteDe({ pending: { id: 'p' }, activity: 'in-turn' }), { attend: true, travaille: true });
  });

  it('valeurs mal formées (question en chaîne, pending en tableau) : ignorées', () => {
    assert.deepEqual(attenteDe({ question: 'oui', pending: [1], invite: 3, live: 'x', activity: 3 }), { attend: false, travaille: false });
  });
});

describe('listeDe (forme figée de maire.maires, BR-007)', () => {
  it("projets et maires dans l'ordre de la config, attente et tâches par maire", () => {
    const etats = { 'projet-a/maire-2': { question: { id: 'q' } }, 'projet-b/maire-1': { activity: 'in-turn' } };
    const comptes = { 'projet-a/maire-1': 2, 'projet-b/maire-1': 1 };
    assert.deepEqual(listeDe(PROJETS, etats, comptes), {
      projets: [
        {
          id: 'projet-a',
          nom: 'Projet A',
          maires: [
            { id: 'projet-a/maire-1', maire: 'maire-1', attend: false, travaille: false, taches: 2 },
            { id: 'projet-a/maire-2', maire: 'maire-2', attend: true, travaille: false, taches: 0 },
          ],
        },
        { id: 'projet-b', nom: 'projet-b', maires: [{ id: 'projet-b/maire-1', maire: 'maire-1', attend: false, travaille: true, taches: 1 }] },
      ],
    });
  });

  it('sans état ni compte : tout à faux et à zéro', () => {
    const l = listeDe(PROJETS, {}, {});
    assert.equal(l.projets.length, 2);
    for (const m of l.projets.flatMap((p) => p.maires)) assert.deepEqual([m.attend, m.travaille, m.taches], [false, false, 0]);
  });

  it('comptes mal formés : 0 ; décimal : tronqué', () => {
    const l = listeDe([{ id: 'projet-a', maires: [{ id: 'maire-1' }, { id: 'maire-2' }, { id: 'maire-3' }] }], {}, { 'projet-a/maire-1': -3, 'projet-a/maire-2': Number.NaN, 'projet-a/maire-3': 2.9 });
    assert.deepEqual(l.projets[0]?.maires.map((m) => m.taches), [0, 0, 2]);
  });

  it('ne porte que les clés figées : ni chemin, ni socket, ni accès, ni clé de config, ni nom de session', () => {
    const projets: ProjetLu[] = [{ id: 'projet-a', nom: 'Projet A', maires: [{ id: 'maire-1', socket: '/run/tmux.sock', acces: ['x'], tmux: 't', session: 's', chemin: '/etc' } as { id: string }] }];
    const etats = { 'projet-a/maire-1': { question: { id: 'q' }, tmux: '/run/tmux.sock', sid: 'abc', cwd: '/home/x', source: 's' } };
    const l = listeDe(projets, etats, {});
    const m = l.projets[0]?.maires[0];
    assert.deepEqual(Object.keys(m ?? {}).sort(), ['attend', 'id', 'maire', 'taches', 'travaille']);
    assert.deepEqual(Object.keys(l.projets[0] ?? {}).sort(), ['id', 'maires', 'nom']);
    assert.doesNotMatch(JSON.stringify(l), /sock|acces|tmux|abc|\/home|\/etc|"s"/);
  });

  it("une clé héritée de Object.prototype n'est pas lue comme un état", () => {
    const l = listeDe([{ id: 'projet-a', maires: [{ id: 'maire-1' }] }], Object.create({ 'projet-a/maire-1': { question: { id: 'q' } } }) as Record<string, unknown>, Object.create({ 'projet-a/maire-1': 9 }) as Record<string, number>);
    assert.deepEqual(l.projets[0]?.maires[0], { id: 'projet-a/maire-1', maire: 'maire-1', attend: false, travaille: false, taches: 0 });
  });

  it('une valeur identique donne un JSON identique (dédoublonnage par le module)', () => {
    const a = JSON.stringify(listeDe(PROJETS, { 'projet-a/maire-1': { invite: 'x' } }, { 'projet-b/maire-1': 3 }));
    const b = JSON.stringify(listeDe(PROJETS, { 'projet-a/maire-1': { invite: 'y' } }, { 'projet-b/maire-1': 3 }));
    assert.equal(a, b);
  });
});

describe('nettoyerTexte (#101, D-3, EX-007, EX-008)', () => {
  it('une ligne : contrôles et retours → espace, espaces réduits', () => {
    assert.equal(nettoyerTexte('  a\nb\r\n\tc\u0007  d\u2028e ', []), 'a b c d e');
    assert.equal(nettoyerTexte('', []), '');
  });

  it('EX-007 : un chemin est retiré du texte', () => {
    const t = nettoyerTexte('Lire /home/user/projet-a/secret.txt puis ~/x et ./y et ../z ?', []);
    assert.equal(t, 'Lire … puis … et … et … ?');
    for (const v of ['file:///etc/passwd', 'C:\\Users\\x\\f.txt', 'https://exemple.test/a/b', 'run/tmux.sock', '/run/tmux.sock']) {
      assert.doesNotMatch(nettoyerTexte(`avant ${v} après`, []), /\/|\\|sock|passwd|Users/, v);
      assert.match(nettoyerTexte(`avant ${v} après`, []), /^avant … après$/, v);
    }
    assert.equal(nettoyerTexte('un mot.sock ici', []), 'un … ici');
  });

  it('le texte ordinaire reste tel quel (un point, une apostrophe, un tiret, un accent)', () => {
    assert.equal(nettoyerTexte("Faut-il lancer l'étape suivante ? Oui. Version 1.2.", []), "Faut-il lancer l'étape suivante ? Oui. Version 1.2.");
  });

  it('les chaînes interdites sont retirées telles quelles, la plus longue d’abord', () => {
    const interdits = ['abc123', 'cockpit-9-projet-a.maire-1', 'cockpit-9', ''];
    const t = nettoyerTexte('session abc123 sur cockpit-9-projet-a.maire-1 et cockpit-9', interdits);
    assert.doesNotMatch(t, /abc123|cockpit-9/);
    assert.equal(t, 'session … sur … et …');
    assert.equal(nettoyerTexte('rien à retirer', ['']), 'rien à retirer');
  });

  it('EX-008 : 500 caractères avec retours et contrôle → 120 code points au plus, sur une ligne', () => {
    const brut = Array.from({ length: 50 }, (_, i) => `mot${i}\n\u0000\tx`).join(' ') + 'é'.repeat(300);
    const t = nettoyerTexte(brut, []);
    assert.ok(brut.length >= 500);
    assert.ok(Array.from(t).length <= MAX_ACTIVITE, String(Array.from(t).length));
    assert.equal(MAX_ACTIVITE, 120);
    assert.doesNotMatch(t, /[\u0000-\u001f]/);
    assert.ok(t.endsWith('…'));
  });

  it('la coupure compte des code points, jamais une moitié de paire de substitution', () => {
    const t = nettoyerTexte('😀'.repeat(200), []);
    assert.equal(Array.from(t).length, MAX_ACTIVITE);
    assert.equal(Array.from(t).at(-1), '…');
    assert.doesNotMatch(t, /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
    assert.equal(nettoyerTexte('x'.repeat(MAX_ACTIVITE), []), 'x'.repeat(MAX_ACTIVITE));
  });
});

describe('activiteDe (#101, D-2, EX-004 à EX-006)', () => {
  const Q = { id: 'q1', questions: [{ question: 'Quel nom pour le module ?', header: 'Nom', multiSelect: false, options: [] }, { question: 'Seconde' }] };

  it('EX-004 : une question ouverte → genre question, texte de la première question', () => {
    assert.deepEqual(activiteDe({ question: Q }, []), { genre: 'question', texte: 'Quel nom pour le module ?' });
  });

  it('EX-004 : une approbation → genre approbation (prompt, sinon kind) ; une invite aussi', () => {
    assert.deepEqual(activiteDe({ pending: { prompt: 'Autoriser Bash ?', kind: 'tool' } }, []), { genre: 'approbation', texte: 'Autoriser Bash ?' });
    assert.deepEqual(activiteDe({ pending: { kind: 'tool' } }, []), { genre: 'approbation', texte: 'tool' });
    assert.deepEqual(activiteDe({ invite: 'Autoriser ?' }, []), { genre: 'approbation', texte: 'Autoriser ?' });
  });

  it('EX-004 : le travail → genre travail, nom de l’outil seul ; texte vide sans outil', () => {
    assert.deepEqual(activiteDe({ live: { etat: 'travail', outil: '[Bash] git status' } }, []), { genre: 'travail', texte: 'Bash' });
    assert.deepEqual(activiteDe({ live: { etat: 'travail', outil: '[mcp__x.y:z-1] {"a":"/etc/passwd"}' } }, []), { genre: 'travail', texte: 'mcp__x.y:z-1' });
    assert.deepEqual(activiteDe({ live: { etat: 'travail' } }, []), { genre: 'travail', texte: '' });
    assert.deepEqual(activiteDe({ live: { etat: 'travail', outil: 'sans crochets /etc' } }, []), { genre: 'travail', texte: '' });
    assert.deepEqual(activiteDe({ live: { etat: 'travail', outil: '[1x] a' } }, []), { genre: 'travail', texte: '' });
    assert.deepEqual(activiteDe({ activity: 'in-turn' }, []), { genre: 'travail', texte: '' });
  });

  it('EX-005 : l’attente prime sur le travail', () => {
    assert.equal(activiteDe({ question: Q, activity: 'in-turn', live: { etat: 'travail', outil: '[Bash] x' } }, [])?.genre, 'question');
    assert.equal(activiteDe({ pending: { prompt: 'p' }, activity: 'in-turn' }, [])?.genre, 'approbation');
    assert.equal(activiteDe({ question: Q, pending: { prompt: 'p' }, invite: 'i' }, [])?.genre, 'question');
    assert.equal(activiteDe({ pending: { prompt: 'p' }, invite: 'i' }, [])?.texte, 'p');
  });

  it('EX-006 : une notification en direct → aucune activité, même avec un message libre ou un tour en cours', () => {
    assert.equal(activiteDe({ live: { etat: 'notification', message: 'Voir /home/x/secret' } }, []), null);
    assert.equal(activiteDe({ live: { etat: 'notification', message: 'x', outil: '[Bash] y' }, activity: 'in-turn' }, []), null);
  });

  it('rien à dire : null (au repos, valeur mal formée, attente sans texte exploitable)', () => {
    for (const v of [undefined, null, 'x', 3, [], {}, { activity: 'idle' }, { live: { etat: 'attente' } }, { question: 'oui', pending: [1], invite: 3 }, { question: { id: 'q', questions: [] } }, { pending: {} }]) {
      assert.equal(activiteDe(v, []), null, JSON.stringify(v));
    }
  });

  it('le texte passe par le nettoyage : chemin, interdit, longueur', () => {
    const a = activiteDe({ question: { id: 'q', questions: [{ question: `Ouvrir /var/etat/maire/a.json (session sess-42) ?\n${'x'.repeat(400)}` }] } }, ['sess-42']);
    assert.equal(a?.genre, 'question');
    assert.doesNotMatch(a?.texte ?? '', /\/|sess-42|\n/);
    assert.ok(Array.from(a?.texte ?? '').length <= MAX_ACTIVITE);
  });
});

describe('listeDe avec details (#101, D-1, EX-004 à EX-008)', () => {
  const etats = {
    'projet-a/maire-1': { question: { id: 'q', questions: [{ question: 'Et /home/x/f ?' }] } },
    'projet-a/maire-2': { live: { etat: 'travail', outil: '[Edit] /home/x/f' } },
  };
  const projets: ProjetLu[] = [{ id: 'projet-a', nom: 'Projet A', maires: [{ id: 'maire-1' }, { id: 'maire-2' }, { id: 'maire-3' }] }];
  const maires = (l: ReturnType<typeof listeDe>) => l.projets[0]?.maires ?? [];

  it('à trois arguments, ou avec details vides : la forme d’avant, sans champ nouveau', () => {
    const sans = listeDe(projets, etats, {});
    const vide = listeDe(projets, {}, {}, { fils: {}, interdits: {} });
    for (const m of [...maires(sans), ...maires(vide)]) assert.deepEqual(Object.keys(m).sort(), ['attend', 'id', 'maire', 'taches', 'travaille']);
    assert.equal(JSON.stringify(listeDe(projets, etats, {}, undefined)), JSON.stringify(sans));
  });

  it('ajoute activité, dernier et messages connus, omet les autres (jamais null)', () => {
    const l = listeDe(projets, etats, {}, {
      fils: { 'projet-a/maire-1': { n: 4, e: 'e1', dernier: 1_700_000_000.9 }, 'projet-a/maire-2': { n: 0, e: 'e2', dernier: null } },
      interdits: {},
    });
    const [m1, m2, m3] = maires(l);
    assert.deepEqual(m1, { id: 'projet-a/maire-1', maire: 'maire-1', attend: true, travaille: false, taches: 0, activite: { genre: 'question', texte: 'Et … ?' }, dernier: 1_700_000_000, messages: { n: 4, e: 'e1' } });
    assert.deepEqual(m2, { id: 'projet-a/maire-2', maire: 'maire-2', attend: false, travaille: true, taches: 0, activite: { genre: 'travail', texte: 'Edit' }, messages: { n: 0, e: 'e2' } });
    assert.deepEqual(m3, { id: 'projet-a/maire-3', maire: 'maire-3', attend: false, travaille: false, taches: 0 });
    assert.ok(!('dernier' in (m2 ?? {})) && !('activite' in (m3 ?? {})) && !('messages' in (m3 ?? {})));
    assert.doesNotMatch(JSON.stringify(l), /null|\/home/);
  });

  it('les interdits du maire sont retirés du texte publié, ceux d’un autre maire ne le sont pas', () => {
    const e = { 'projet-a/maire-1': { invite: 'Autoriser sess-1 et sess-2 ?' } };
    const l = listeDe(projets, e, {}, { fils: {}, interdits: { 'projet-a/maire-1': ['sess-1'], 'projet-a/maire-2': ['sess-2'] } });
    assert.equal(maires(l)[0]?.activite?.texte, 'Autoriser … et sess-2 ?');
  });

  it('compteur ou époque mal formés : messages omis ; instant négatif ou non fini : dernier omis', () => {
    const mal = (fil: unknown) => maires(listeDe(projets, {}, {}, { fils: { 'projet-a/maire-1': fil as { n: number; e: string; dernier: number | null } }, interdits: {} }))[0] as unknown as Record<string, unknown>;
    for (const f of [{ n: -1, e: 'e', dernier: null }, { n: 1.5, e: 'e', dernier: null }, { n: Number.NaN, e: 'e', dernier: null }, { n: 1, e: '', dernier: null }, { n: 1, e: 3, dernier: null }]) assert.ok(!('messages' in mal(f)), JSON.stringify(f));
    for (const d of [-1, Number.NaN, Infinity, '5', null]) assert.ok(!('dernier' in mal({ n: 1, e: 'e', dernier: d })), String(d));
  });

  it('une clé héritée de Object.prototype n’est lue ni comme fil ni comme interdits', () => {
    const l = listeDe([{ id: 'projet-a', maires: [{ id: 'maire-1' }] }], { 'projet-a/maire-1': { invite: 'Autoriser sess-1 ?' } }, {}, {
      fils: Object.create({ 'projet-a/maire-1': { n: 9, e: 'e', dernier: 5 } }) as Record<string, { n: number; e: string; dernier: number | null }>,
      interdits: Object.create({ 'projet-a/maire-1': ['sess-1'] }) as Record<string, string[]>,
    });
    assert.deepEqual(maires(l)[0], { id: 'projet-a/maire-1', maire: 'maire-1', attend: true, travaille: false, taches: 0, activite: { genre: 'approbation', texte: 'Autoriser sess-1 ?' } });
  });

  it('une valeur identique donne un JSON identique', () => {
    const d = { fils: { 'projet-a/maire-1': { n: 1, e: 'e', dernier: 3 } }, interdits: {} };
    assert.equal(JSON.stringify(listeDe(projets, etats, {}, d)), JSON.stringify(listeDe(projets, etats, {}, d)));
  });
});

describe('indicateurSomme (D-6)', () => {
  const un = (n: number, ton?: 'attention' | 'alerte') => ({ compte: n, texte: `⚙ ${n} en fond`, titre: `${n} tâche${n > 1 ? 's' : ''} de fond en cours : ouvrir l’onglet Maire`, ...(ton ? { ton } : {}) });

  it('un seul maire : sa valeur, telle quelle (même objet, même JSON)', () => {
    const v = { compte: 2, texte: 'autre texte', titre: 'autre titre', ton: 'attention' as const };
    assert.equal(indicateurSomme([v]), v);
    assert.equal(JSON.stringify(indicateurSomme([un(1)])), JSON.stringify(un(1)));
  });

  it('plusieurs : somme des comptes, texte et titre refaits, ton le plus fort', () => {
    assert.deepEqual(indicateurSomme([un(1), un(2)]), un(3));
    assert.deepEqual(indicateurSomme([un(1, 'attention'), un(1), un(1, 'alerte'), un(1, 'attention')]), un(4, 'alerte'));
    assert.equal(indicateurSomme([un(1, 'attention'), un(1, 'attention')]).ton, 'attention');
    assert.equal('ton' in indicateurSomme([un(1), un(1)]), false);
  });

  it('singulier à 1, pluriel au-delà', () => {
    assert.equal(indicateurSomme([un(1), un(0)]).titre, '1 tâche de fond en cours : ouvrir l’onglet Maire');
    assert.equal(indicateurSomme([un(1), un(1)]).titre, '2 tâches de fond en cours : ouvrir l’onglet Maire');
  });

  it('aucune valeur, ou des valeurs mal formées : compte 0', () => {
    assert.equal(indicateurSomme([]).compte, 0);
    const v = indicateurSomme([un(2), null, 'x', { compte: -4 }, { compte: Number.NaN }, { compte: '3' }, { compte: 1, ton: 'rouge' }]);
    assert.equal(v.compte, 3);
    assert.equal('ton' in v, false);
  });
});

describe('interdits tirés de l’acces (#103)', () => {
  const Q = (texte: string) => ({ question: { id: 'q', questions: [{ question: texte }] } });

  it('motsAcces : une option n’est jamais retenue ; `--opt=valeur` ne compte que par sa valeur', () => {
    assert.deepEqual(motsAcces(['-n', '-c', '--', '-it', '--namespace']), []);
    assert.deepEqual(motsAcces(['--namespace=espace-projet-a']), ['espace-projet-a']);
    assert.deepEqual(motsAcces(['-n=espace-projet-a']), ['espace-projet-a']);
    assert.deepEqual(motsAcces(['--x=-y']), []);
    assert.deepEqual(motsAcces(['--x=-yyyyyyyy']), []);
    assert.deepEqual(motsAcces(['--x=']), []);
  });

  it('motsAcces : la longueur minimale se juge aux deux bords, en code points', () => {
    assert.equal(MIN_MOT_ACCES, 4);
    assert.deepEqual(motsAcces(['ns1']), []);
    assert.deepEqual(motsAcces(['ns-a']), ['ns-a']);
    assert.deepEqual(motsAcces(['été']), []);
    assert.deepEqual(motsAcces(['étés']), ['étés']);
  });

  it('motsAcces : un mot banal de commande est écarté, sans égard à la casse', () => {
    assert.deepEqual(motsAcces(['exec', 'kubectl', 'nsenter', 'default', 'Exec', 'KUBECTL', 'localhost', 'systemd-run']), []);
  });

  it('motsAcces : un chemin, un nombre et une ponctuation sont écartés', () => {
    assert.deepEqual(motsAcces(['/usr/local/bin/aller', 'a/bcde', '8080', '1000', '....', '12-34']), []);
  });

  it('motsAcces : pas de liste → rien ; éléments non chaînes ignorés sans lever', () => {
    for (const v of [undefined, null, 'espace-projet-a', 12, {}, { length: 2, 0: 'espace-projet-a' }]) assert.deepEqual(motsAcces(v), [], String(v));
    assert.deepEqual(motsAcces([1, null, undefined, {}, ['espace-projet-a'], 'espace-projet-a']), ['espace-projet-a']);
  });

  it('motsAcces : doublons fusionnés, du plus long au plus court, copie sans alias', () => {
    const entree = Object.freeze(['/chemin/absolu', 'hote-maire-2', 'pod-maire-1', 'hote-maire-2', 'espace-projet-a']);
    const sortie = motsAcces(entree);
    assert.deepEqual(sortie, ['espace-projet-a', 'hote-maire-2', 'pod-maire-1']);
    assert.notEqual(sortie, entree as unknown);
    sortie.push('autre');
    assert.deepEqual([...entree], ['/chemin/absolu', 'hote-maire-2', 'pod-maire-1', 'hote-maire-2', 'espace-projet-a']);
    assert.notEqual(motsAcces([]), motsAcces([]));
  });

  it('nettoyerTexte avec mots : mot entier, aux deux bords', () => {
    const m = ['espace-projet-a'];
    assert.equal(nettoyerTexte('espace-projet-a est plein', [], m), '… est plein');
    assert.equal(nettoyerTexte('le espace-projet-a', [], m), 'le …');
    for (const intact of ['espace-projet-abc', 'mon-espace-projet-a2', 'x_espace-projet-a', 'xespace-projet-a', 'espace-projet-a-bis', 'espace-projet-a_', 'espace-projet-é', '1espace-projet-a', 'espace-projet-a9']) {
      assert.equal(nettoyerTexte(intact, [], m), intact, intact);
    }
    assert.equal(nettoyerTexte('(espace-projet-a).', [], m), '(…).');
    assert.equal(nettoyerTexte('espace-projet-a:8080', [], m), '…:8080');
    assert.equal(nettoyerTexte('sur espace-projet-a, puis espace-projet-a ;', [], m), 'sur …, puis … ;');
    assert.equal(nettoyerTexte('hote-maire-2.domaine.lan', [], ['hote-maire-2']), '….domaine.lan');
    assert.equal(nettoyerTexte('sur pod-maire-1.', [], ['pod-maire-1']), 'sur ….');
  });

  it('nettoyerTexte avec mots : sans casse, et les caractères de regex ne cassent rien', () => {
    assert.equal(nettoyerTexte('Espace-Projet-A et ESPACE-PROJET-A', [], ['espace-projet-a']), '… et …');
    assert.equal(nettoyerTexte('pod.maire+1 et podXmaire+1 et pod.maire1', [], ['pod.maire+1']), '… et podXmaire+1 et pod.maire1');
    // métacaractères seuls : traités à la lettre, jamais comme un motif (et sans lever)
    assert.equal(nettoyerTexte('a (bc) d [ef] g (b) h', [], ['(bc)', '[ef]']), 'a … d … g (b) h');
    assert.equal(nettoyerTexte('abc a.c', [], ['a.c']), 'abc …');
  });

  it('nettoyerTexte avec mots : les plus longs partent d’abord, avant les sous-chaînes interdites', () => {
    assert.equal(nettoyerTexte('sur hote-maire-2 et maire-2', ['maire-2'], ['hote-maire-2']), 'sur … et …');
    assert.equal(nettoyerTexte('sur hote-maire-2', ['maire-2'], []), 'sur hote-…');
    assert.equal(nettoyerTexte('x espace-projet-a x', [], ['espace-projet-a', '', '  ']), 'x … x');
  });

  it('non-mutilation (BR-9) : aucun mot retenu parmi les options et mots de commande ordinaires', () => {
    const mots = motsAcces(['/usr/local/bin/aller', '-n', '-c', 'exec', 'ns', '--']);
    assert.deepEqual(mots, []);
    const t = 'exécution de la commande exec sur 3 fichiers, option -c';
    assert.equal(nettoyerTexte(t, [], mots), t);
  });

  it('rétro-compatibilité (BR-7) : mêmes sorties avec ou sans `[]` ; un interdit reste retiré comme sous-chaîne', () => {
    const interdits = ['sess-42', 'cockpit-9'];
    for (const t of ['session abc123 sur cockpit-9-projet-a.maire-1 et cockpit-9', 'Lire /home/user/x puis ~/y', '  a\nb\tc  ', 'sess-42 sess-42x', '😀'.repeat(200), '']) {
      assert.equal(nettoyerTexte(t, interdits, []), nettoyerTexte(t, interdits), JSON.stringify(t));
    }
    assert.equal(nettoyerTexte('sur cockpit-9-projet-a.maire-1', ['cockpit-9'], ['espace-projet-a']), 'sur …-projet-a.maire-1');
  });

  it('activiteDe avec mots : question ouverte et approbation en attente', () => {
    assert.deepEqual(activiteDe(Q('Je suis sur pod-maire-1, ok ?'), [], ['pod-maire-1']), { genre: 'question', texte: 'Je suis sur …, ok ?' });
    assert.deepEqual(activiteDe({ pending: { prompt: 'Autoriser pod-maire-1 ?' } }, [], ['pod-maire-1']), { genre: 'approbation', texte: 'Autoriser … ?' });
    assert.deepEqual(activiteDe({ invite: 'Autoriser pod-maire-1 ?' }, [], ['pod-maire-1']), { genre: 'approbation', texte: 'Autoriser … ?' });
    assert.deepEqual(activiteDe(Q('Je suis sur pod-maire-1, ok ?'), []), { genre: 'question', texte: 'Je suis sur pod-maire-1, ok ?' });
  });

  it('listeDe avec details.mots : chaque maire n’efface que ses propres mots (BR-8)', () => {
    const q = 'Entre espace-projet-a et espace-projet-b ?';
    const etats = { 'projet-a/maire-1': Q(q), 'projet-a/maire-2': Q(q), 'projet-a/maire-3': Q(q) };
    const projets: ProjetLu[] = [{ id: 'projet-a', maires: [{ id: 'maire-1' }, { id: 'maire-2' }, { id: 'maire-3' }] }];
    const l = listeDe(projets, etats, {}, { fils: {}, interdits: {}, mots: { 'projet-a/maire-1': ['espace-projet-a'], 'projet-a/maire-2': ['espace-projet-b'] } });
    const t = (i: number) => l.projets[0]?.maires[i]?.activite?.texte;
    assert.equal(t(0), 'Entre … et espace-projet-b ?');
    assert.equal(t(1), 'Entre espace-projet-a et … ?');
    assert.equal(t(2), q);
  });

  it('listeDe : `details` sans `mots` donne la sortie d’avant ; un id hérité (`constructor`) n’ouvre rien', () => {
    const etats = { 'projet-a/maire-1': Q('Sur espace-projet-a ?') };
    const projets: ProjetLu[] = [{ id: 'projet-a', maires: [{ id: 'maire-1' }] }];
    const sans = listeDe(projets, etats, {}, { fils: {}, interdits: {} });
    assert.deepEqual(listeDe(projets, etats, {}, { fils: {}, interdits: {}, mots: {} }), sans);
    assert.equal(sans.projets[0]?.maires[0]?.activite?.texte, 'Sur espace-projet-a ?');
    const herite: ProjetLu[] = [{ id: 'projet-a', maires: [{ id: 'maire-1' }] }];
    assert.deepEqual(listeDe(herite, etats, {}, { fils: {}, interdits: {}, mots: Object.create({ 'projet-a/maire-1': ['espace-projet-a'] }) as Record<string, string[]> }), sans);
  });
});
