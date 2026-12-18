// Saisie du chat : catalogue des commandes (faux ~/.claude et faux dossier de city), filtre par
// préfixe, clavier de la liste, mode et avertissement sudo (AC-004, EX-008). Données factices.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { ajouter, auRepos, CACHE_MS, catalogue, evtQueue, evtTour, fileClaude, historique, idClaude, lireEnvois, lireFin, MAX_COMMANDES, MAX_DESC, MAX_FILE, MAX_HISTORIQUE, MAX_LU, MAX_MAIRES, MAX_RAPPEL, MAX_RELU, modifier, refuser, REFUSEE, rejouerFile, relire, remettre, retirer, type ElementFile, type EvtFile } from '../file.ts';
import { lireAcces, Maire, toursBruts, type Json } from '../maire.ts';
import * as F from './fixtures-commandes.ts';
import { apercuSaisie, completer, lignesCurseur, libelleElement, naviguer, ouvreDialogue, partiraEnFile, texteInterrompre, toucheListe, versBrouillon, type EntreeCommande, type Rappel } from '../web/fil.ts';

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-saisie-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
let n = 0;
// Un couple (maison, city) neuf par test : le cache du catalogue est par couple.
function arbre() {
  const racine = join(TMP, `t${n++}`);
  const maison = join(racine, 'maison');
  const city = join(racine, 'city');
  for (const b of [maison, city]) for (const d of ['skills', 'commands']) mkdirSync(join(b, '.claude', d), { recursive: true });
  const skill = (base: string, nom: string, texte: string) => {
    mkdirSync(join(base, '.claude', 'skills', nom), { recursive: true });
    writeFileSync(join(base, '.claude', 'skills', nom, 'SKILL.md'), texte);
  };
  const cmd = (base: string, nom: string, texte: string) => writeFileSync(join(base, '.claude', 'commands', `${nom}.md`), texte);
  return { racine, maison, city, skill, cmd };
}
const cat = (a: { maison: string; city: string }, maintenant = 0) => catalogue({ maison: a.maison, racine: a.city, maintenant });
const desc = (l: EntreeCommande[], nom: string) => l.find((c) => c.nom === nom)?.desc;

describe('catalogue des commandes', () => {
  it('un cache par couple (maison, racine) : deux racines ne s’évincent pas et ne se servent jamais l’une l’autre (#93)', () => {
    const a = arbre();
    const b = arbre();
    a.skill(a.city, 'outil-a', '---\ndescription: Racine A\n---\n');
    b.skill(b.city, 'outil-b', '---\ndescription: Racine B\n---\n');
    const la = cat(a, 0);
    const lb = cat(b, 1);
    assert.ok(desc(la, 'outil-a') && !desc(la, 'outil-b'));
    assert.ok(desc(lb, 'outil-b') && !desc(lb, 'outil-a'));
    // Un fichier ajouté ensuite n'est pas vu tant que le cache de SA racine tient : la lecture de B n'a pas évincé A.
    a.skill(a.city, 'tardif', '---\ndescription: Tard\n---\n');
    assert.strictEqual(cat(a, 2), la, 'A reste en cache malgré la lecture de B');
    assert.strictEqual(cat(b, 3), lb, 'B reste en cache malgré la relecture de A');
    assert.ok(!desc(cat(a, 4), 'tardif'));
    assert.ok(desc(cat(a, CACHE_MS + 1), 'tardif'), 'relu une fois le délai écoulé');
  });

  it('le cache est borné à MAX_MAIRES entrées : la plus ancienne repart, les récentes restent (#93)', () => {
    const racines = Array.from({ length: MAX_MAIRES + 1 }, () => arbre());
    const listes = racines.map((r, i) => cat(r, i));
    assert.notStrictEqual(cat(racines[0], MAX_MAIRES + 1), listes[0], 'la plus ancienne a été évincée et relue');
    assert.strictEqual(cat(racines[MAX_MAIRES], MAX_MAIRES + 2), listes[MAX_MAIRES], 'la plus récente est restée en cache');
  });

  it('intégrées sans rien d’autre ; dossiers absents sans erreur', () => {
    const l = catalogue({ maison: join(TMP, 'absent'), racine: '', maintenant: 0 });
    assert.ok(l.length >= 25 && l.some((c) => c.nom === 'context' && c.desc));
    assert.ok(l.every((c) => /^[\w.:-]+$/.test(c.nom)));
  });

  it('skills et commandes de la maison et de la city, description du front matter', () => {
    const a = arbre();
    a.skill(a.maison, 'revue-perso', '---\nname: revue-perso\ndescription: Relire un diff\n---\ncorps');
    a.skill(a.city, 'deploy', '---\ndescription: "Déployer la city"\n---\n');
    a.cmd(a.maison, 'note', '---\ndescription: >\n  Prendre une note\n---\n');
    a.cmd(a.city, 'sans-entete', 'juste du texte\ndescription: ignorée hors front matter');
    const l = cat(a);
    assert.equal(desc(l, 'revue-perso'), 'Relire un diff');
    assert.equal(desc(l, 'deploy'), 'Déployer la city');
    assert.equal(desc(l, 'note'), 'Prendre une note');
    assert.equal(desc(l, 'sans-entete'), '');
  });

  it('la city l’emporte sur la maison, et sur une commande intégrée de même nom', () => {
    const a = arbre();
    a.cmd(a.maison, 'deploy', '---\ndescription: version maison\n---\n');
    a.cmd(a.city, 'deploy', '---\ndescription: version city\n---\n');
    a.cmd(a.city, 'cost', '---\ndescription: coût de la city\n---\n');
    const l = cat(a);
    assert.equal(desc(l, 'deploy'), 'version city');
    assert.equal(desc(l, 'cost'), 'coût de la city');
    assert.equal(l.filter((c) => c.nom === 'cost').length, 1);
  });

  it('bornes : 200 entrées au plus, noms qui ne sont pas un mot écartés', () => {
    const a = arbre();
    a.cmd(a.city, 'mauvais nom', '---\ndescription: espace\n---\n');
    a.cmd(a.city, 'a;b', '---\ndescription: point-virgule\n---\n');
    for (let i = 0; i < 300; i++) a.cmd(a.city, `c${String(i).padStart(3, '0')}`, '');
    const l = cat(a);
    assert.equal(l.length, MAX_COMMANDES);
    assert.ok(!l.some((c) => /[ ;]/.test(c.nom)));
  });

  it('description tronquée à 120 caractères ; la fin d’un gros fichier n’est pas lue', () => {
    const a = arbre();
    a.skill(a.city, 'long', `---\ndescription: ${'x'.repeat(500)}\n---\n`);
    a.skill(a.city, 'tard', `---\n${'#'.repeat(MAX_LU)}\ndescription: hors des 16 Kio\n---\n`);
    const l = cat(a);
    assert.equal(desc(l, 'long')?.length, MAX_DESC);
    assert.equal(desc(l, 'tard'), '');
  });

  it('un lien vers l’extérieur du dossier n’est pas suivi', () => {
    const a = arbre();
    const dehors = join(a.racine, 'dehors');
    mkdirSync(dehors);
    writeFileSync(join(dehors, 'SKILL.md'), '---\ndescription: secret\n---\n');
    writeFileSync(join(dehors, 'x.md'), '---\ndescription: secret\n---\n');
    symlinkSync(dehors, join(a.city, '.claude', 'skills', 'evade'));
    symlinkSync(join(dehors, 'x.md'), join(a.city, '.claude', 'commands', 'evade2.md'));
    const l = cat(a);
    assert.ok(!l.some((c) => c.nom === 'evade' || c.nom === 'evade2'));
  });

  it('relu au plus une fois par minute', () => {
    const a = arbre();
    assert.equal(desc(cat(a, 1000), 'neuve'), undefined);
    a.cmd(a.city, 'neuve', '---\ndescription: arrivée après\n---\n');
    assert.equal(desc(cat(a, 1000 + CACHE_MS - 1), 'neuve'), undefined);
    assert.equal(desc(cat(a, 1000 + CACHE_MS), 'neuve'), 'arrivée après');
  });
});

describe('racine de la city', () => {
  const maire = (o: object) => new Maire({ api: 'http://127.0.0.1:9', city: '', modele: 'mayor', tmux: '', crochets: '', transcripts: '', ...o }, {
    publier: () => undefined,
    ajouter: () => undefined,
    vider: () => undefined,
    journal: () => undefined,
  });

  it('la config d’abord ; sinon le path que Gas City donne à la city suivie ; sinon vide', async () => {
    const srv = createServer((req, r) =>
      r.end(JSON.stringify({ items: [{ name: 'autre', path: '/factice/autre', running: false }, { name: 'essai', path: '/factice/essai', running: true }] })),
    );
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    const api = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      assert.equal(await maire({ api, racine: '/factice/config' }).racine(), '/factice/config');
      assert.equal(await maire({ api }).racine(), '/factice/essai');
      assert.equal(await maire({ api, city: 'autre' }).racine(), '/factice/autre');
      assert.equal(await maire({ api, city: 'inconnue' }).racine(), '');
    } finally {
      srv.close();
    }
    assert.equal(await maire({ api }).racine(), ''); // Gas City injoignable : pas d’erreur
  });
});

describe('complétion après /', () => {
  const liste: EntreeCommande[] = ['clear', 'compact', 'Config', 'context', 'cost', 'doctor', 'deploy', 'help', 'init', 'mcp', 'model'].map((nom) => ({ nom, desc: `d ${nom}` }));

  it('préfixe sans tenir compte de la casse, dans l’ordre du catalogue', () => {
    assert.deepEqual(completer(liste, '/co').map((c) => c.nom), ['compact', 'Config', 'context', 'cost']);
    assert.deepEqual(completer(liste, '/CON').map((c) => c.nom), ['Config', 'context']);
    assert.equal(completer(liste, '/').length, 8); // 8 au plus
    assert.equal(completer(liste, '/', 3).length, 3);
  });

  it('rien hors d’une commande ou dès qu’un blanc suit le nom', () => {
    assert.deepEqual(completer(liste, 'bonjour'), []);
    assert.deepEqual(completer(liste, '!/co'), []);
    assert.deepEqual(completer(liste, '/context '), []);
    assert.deepEqual(completer(liste, '/context a'), []);
    assert.deepEqual(completer(liste, '/zzz'), []);
    assert.equal(completer(liste, '  /cost').length, 1); // l’envoi rogne les blancs de tête
  });

  it('clavier : ↑ ↓ tournent, Tab complète, Entrée lance le choix, Échap ferme', () => {
    assert.deepEqual(toucheListe({ nb: 3, choix: -1 }, 'ArrowDown'), { choix: 0 });
    assert.deepEqual(toucheListe({ nb: 3, choix: 2 }, 'ArrowDown'), { choix: 0 });
    assert.deepEqual(toucheListe({ nb: 3, choix: -1 }, 'ArrowUp'), { choix: 2 });
    assert.deepEqual(toucheListe({ nb: 3, choix: 0 }, 'ArrowUp'), { choix: 2 });
    assert.deepEqual(toucheListe({ nb: 3, choix: 2 }, 'ArrowUp'), { choix: 1 });
    assert.deepEqual(toucheListe({ nb: 3, choix: -1 }, 'Tab'), { action: 'completer', choix: 0 });
    assert.deepEqual(toucheListe({ nb: 3, choix: 1 }, 'Tab'), { action: 'completer', choix: 1 });
    assert.deepEqual(toucheListe({ nb: 3, choix: 1 }, 'Enter'), { action: 'lancer', choix: 1 });
    assert.equal(toucheListe({ nb: 3, choix: -1 }, 'Enter'), null); // pas de choix : le texte part tel quel
    assert.deepEqual(toucheListe({ nb: 3, choix: 1 }, 'Escape'), { action: 'fermer', choix: -1 });
    assert.equal(toucheListe({ nb: 3, choix: 1 }, 'a'), null);
    assert.equal(toucheListe({ nb: 0, choix: -1 }, 'Tab'), null); // liste vide : la touche garde son rôle
  });
});

describe('mode de la saisie et sudo (EX-008)', () => {
  it('!sudo systemctl restart x : badge shell, avertissement sudo', () => {
    assert.deepEqual(apercuSaisie('!sudo systemctl restart x'), { mode: 'shell', sudo: true });
  });
  it('mode selon le premier caractère', () => {
    assert.deepEqual(apercuSaisie('!ls -la'), { mode: 'shell', sudo: false });
    assert.deepEqual(apercuSaisie('/context'), { mode: 'commande', sudo: false });
    assert.deepEqual(apercuSaisie('  !ls'), { mode: 'shell', sudo: false });
    assert.deepEqual(apercuSaisie('bonjour'), { mode: null, sudo: false });
    assert.deepEqual(apercuSaisie(''), { mode: null, sudo: false });
  });
  it('sudo : le mot, en tête ou après un séparateur, en mode shell seulement', () => {
    for (const t of ['!echo a && sudo rm x', '!ls;sudo id', '!echo a | sudo tee f', '!(sudo id)', '!  sudo id']) assert.equal(apercuSaisie(t).sudo, true, t);
    for (const t of ['!pseudo', '!sudoku', '!echo sudoers', '!ls /usr/bin/sudo-x', 'sudo id', '/sudo']) assert.equal(apercuSaisie(t).sudo, false, t);
  });
});

// ── File du panneau et file de Claude Code (BR-005 à BR-007, EX-004) ───────────────────────────────

describe('auRepos (OQ-002)', () => {
  const r = (o: Partial<Parameters<typeof auRepos>[0]>) => auRepos({ live: null, activity: null, question: null, pending: null, ...o });
  it('toutes les combinaisons', () => {
    for (const [etat, outil, attendu] of [
      ['attente', null, true],
      ['notification', '', true],
      ['attente', 'Bash', false],
      ['travail', null, false],
      ['travail', 'Bash', false],
    ] as const) assert.equal(r({ live: { etat, outil } }), attendu, `${etat}/${outil}`);
    assert.equal(r({ live: { etat: 'attente' }, question: { id: 'q' } }), false, 'question ouverte');
    assert.equal(r({ live: { etat: 'attente' }, pending: { request_id: 'r' } }), false, 'approbation ouverte');
    assert.equal(r({ activity: 'idle' }), true, 'sans crochet : activité');
    assert.equal(r({ activity: 'in-turn' }), false);
    assert.equal(r({ activity: 'idle', pending: {} }), false);
    assert.equal(r({ live: { etat: 'travail' }, activity: 'idle' }), false, 'les crochets l’emportent');
    assert.equal(r({}), false, 'rien de connu : pas au repos');
  });
});

describe('file du panneau (fonctions pures)', () => {
  const vide: ElementFile[] = [];
  it('ajouter, modifier, retirer ; verrou pendant l’envoi ; 429 ; 404 ; 400', () => {
    let f = ajouter(ajouter(vide, 'a', '!ls', 1), 'b', '/cost', 2);
    assert.deepEqual(f.map((e) => [e.id, e.etat]), [['a', 'attente'], ['b', 'attente']]);
    assert.deepEqual(vide, [], 'pur : l’entrée n’est pas modifiée');
    f = modifier(f, 'b', '  /context  ');
    assert.equal(f[1].texte, '/context');
    f = f.map((e) => (e.id === 'a' ? { ...e, etat: 'envoi' as const } : e));
    assert.throws(() => modifier(f, 'a', '!pwd'), /^Error: 409/);
    assert.throws(() => retirer(f, 'a'), /^Error: 409/);
    assert.throws(() => modifier(f, 'zzz', 'x'), /^Error: 404/);
    assert.throws(() => modifier(f, 'b', '   '), /^Error: 400/);
    assert.deepEqual(retirer(f, 'b').map((e) => e.id), ['a']);
    let pleine: ElementFile[] = vide;
    for (let i = 0; i < MAX_FILE; i++) pleine = ajouter(pleine, `i${i}`, '!x', i);
    assert.throws(() => ajouter(pleine, 'de-trop', '!x', 0), /^Error: 429/);
  });

  it('modifier efface l’erreur ; relire : envoi → attente avec erreur, formes illisibles écartées', () => {
    const f: ElementFile[] = [{ id: 'a', texte: '!ls', ts: 1, etat: 'attente', erreur: 'raté' }];
    assert.equal(modifier(f, 'a', '!ls -l')[0].erreur, undefined);
    const lu = relire({ v: 1, file: [{ id: 'a', texte: '!x', ts: 5, etat: 'envoi', apres: 3 }, { id: 'b', texte: '/y', ts: 6, etat: 'attente' }, { id: 7, texte: 'z' }, null, { id: 'c', texte: ' ' }] });
    assert.deepEqual(lu.map((e) => [e.id, e.etat, !!e.erreur]), [['a', 'attente', true], ['b', 'attente', false]]);
    assert.equal(lu[0].apres, undefined);
    for (const mauvais of [null, 'x', [], {}, { file: 3 }]) assert.deepEqual(relire(mauvais), []);
  });

  it('partiraEnFile : la règle du serveur, côté navigateur (pas de bulle pour ce qui part plus tard)', () => {
    assert.equal(partiraEnFile('!ls', false, 0), true, 'pendant un tour');
    assert.equal(partiraEnFile('/context', true, 2), true, 'derrière d’autres');
    assert.equal(partiraEnFile('!ls', true, 0), false, 'au repos : part tout de suite');
    assert.equal(partiraEnFile('un message', false, 3), false, 'un message normal part toujours tout de suite');
  });

  it('/cost : refusée (boîte de dialogue), proposée nulle part', () => {
    assert.ok(REFUSEE.test('/cost') && REFUSEE.test(' /cost  ') && !REFUSEE.test('/costly') && !REFUSEE.test('!/cost'));
    assert.ok(ouvreDialogue('/cost') && ouvreDialogue('  /cost x') && !ouvreDialogue('/costly') && !ouvreDialogue('!/cost'));
    assert.throws(() => refuser(' /cost'), /^Error: 400 /);
    assert.doesNotThrow(() => refuser('/context'));
  });
});

describe('file de Claude Code (fileClaude)', () => {
  // Événements d'une suite de lignes du transcript, comme les range le module.
  function evts(lignes: Json[]): EvtFile[] {
    const r: EvtFile[] = [];
    const ajoute = (e: Omit<EvtFile, 'i'> | null) => e && r.push({ i: r.length + 1, ...e });
    for (const l of lignes) {
      ajoute(evtQueue(l));
      for (const t of toursBruts(l)) ajoute(evtTour({ ...t, role: t.role }));
    }
    return r;
  }
  const textes = (l: Json[], envois: { texte: string; ts: number }[] = []) => fileClaude(evts(l), envois).map((e) => e.texte);
  const T = F.FILE_PENDANT_TOUR;

  it('EX-004 : enqueue → en file, terminal ; dequeue puis <bash-input> → sorti', () => {
    const enq: Json = { type: 'queue-operation', operation: 'enqueue', timestamp: '2026-10-21T05:40:00.000Z', content: 'df -h /mnt/c' };
    const deq: Json = { type: 'queue-operation', operation: 'dequeue', timestamp: '2026-10-21T05:41:00.000Z' };
    const exec: Json = { type: 'user', uuid: 'x1', timestamp: '2026-10-21T05:41:00.000Z', message: { role: 'user', content: '<bash-input>df -h /mnt/c</bash-input>' } };
    assert.deepEqual(fileClaude(evts([enq]), []), [{ id: idClaude(1, 'df -h /mnt/c'), texte: 'df -h /mnt/c', origine: 'terminal', ts: Date.parse('2026-10-21T05:40:00.000Z'), envoi: 'df -h /mnt/c', shell: false }]);
    assert.deepEqual(textes([enq, deq]), []);
    assert.deepEqual(textes([enq, deq, exec]), []);
    assert.deepEqual(textes([enq, exec]), [], 'sans dequeue vu : l’exécution du même texte sort l’élément');
  });

  it('fixture d’un tour : les trois éléments, puis chacun sort à son tour, jamais « en file » après son exécution', () => {
    assert.deepEqual(textes(T.slice(0, 4)), ['echo pendant-le-tour', '/context', 'message normal en file']);
    assert.deepEqual(textes(T.slice(0, 5)), ['echo pendant-le-tour', '/context'], 'remove du message absorbé (contenu)');
    assert.deepEqual(textes(T.slice(0, 7)), ['echo pendant-le-tour', '/context'], 'attachment : la bulle ne touche pas la file');
    assert.deepEqual(textes(T.slice(0, 9)), ['/context'], 'dequeue : le premier');
    assert.deepEqual(textes(T), []);
    assert.deepEqual(textes(F.FILE_COMMANDE_PROMPT), []);
    assert.deepEqual(textes(F.FILE_COMMANDE_PROMPT.slice(0, 1)), ['/salut pendant']);
  });

  it('deux messages identiques en file : l’exécution du premier ne vide pas le second', () => {
    const q = (op: string, s: number, content?: string): Json => ({ type: 'queue-operation', operation: op, timestamp: `2026-10-21T05:50:0${s}.000Z`, ...(content ? { content } : {}) });
    const u = (id: string, texte: string): Json => ({ type: 'user', uuid: id, timestamp: '2026-10-21T05:50:09.000Z', message: { role: 'user', content: texte } });
    assert.deepEqual(textes([q('enqueue', 1, 'ok'), q('enqueue', 2, 'ok'), q('dequeue', 3), u('a', 'ok')]), ['ok']);
    assert.deepEqual(textes([q('enqueue', 1, 'ok'), q('enqueue', 2, 'ok'), q('dequeue', 3), u('a', 'ok'), q('dequeue', 4), u('b', 'ok')]), []);
  });

  it('origine : panneau si le texte égale un envoi des 10 dernières minutes (le « ! » ne compte pas), sinon terminal', () => {
    const e = (c: string): Json => ({ type: 'queue-operation', operation: 'enqueue', timestamp: '2026-10-21T05:40:00.000Z', content: c });
    const t0 = Date.parse('2026-10-21T05:40:00.000Z');
    const envois = [{ texte: 'oui', ts: t0 - 60_000 }, { texte: '!df -h', ts: t0 - 1000 }, { texte: 'ancien', ts: t0 - 11 * 60_000 }];
    const o = (c: string) => fileClaude(evts([e(c)]), envois)[0].origine;
    assert.deepEqual([o('oui'), o('df -h'), o('ancien'), o('inconnu')], ['panneau', 'panneau', 'terminal', 'terminal']);
  });

  // Forme lue sur Claude Code 2.1.322 : ↑ sur une saisie vide reprend toute la file, un `popAll` (avec son contenu) par élément.
  const q = (op: string, s: number, content?: string): Json => ({ type: 'queue-operation', operation: op, timestamp: `2026-11-11T01:00:0${s}.000Z`, ...(content ? { content } : {}) });
  const u = (id: string, texte: string): Json => ({ type: 'user', uuid: id, timestamp: '2026-11-11T01:00:09.000Z', message: { role: 'user', content: texte } });

  it('popAll : un message repris par ↑ n’est plus « en file », sans jeton (un message de même texte arrivé après reste)', () => {
    assert.deepEqual(evtQueue(q('popAll', 3, 'a')), { ts: Date.parse('2026-11-11T01:00:03.000Z'), op: 'popAll', texte: 'a' });
    assert.deepEqual(textes([q('enqueue', 1, 'a'), q('enqueue', 2, 'b'), q('popAll', 3, 'a'), q('popAll', 4, 'b')]), []);
    assert.deepEqual(textes([q('enqueue', 1, 'a'), q('enqueue', 2, 'b'), q('popAll', 3, 'a')]), ['b'], 'ne reprend que ce que dit la ligne');
    assert.deepEqual(textes([q('enqueue', 1, 'a'), q('popAll', 2, 'a'), q('enqueue', 3, 'a')]), ['a'], 'le nouvel « a » reste en file');
    assert.deepEqual(textes([q('enqueue', 1, 'a'), q('popAll', 2, 'a'), q('enqueue', 3, 'a'), u('x', 'a')]), [], 'pas de jeton de sortie : l’exécution du nouveau le sort');
    assert.deepEqual(textes([q('popAll', 1, 'inconnu')]), [], 'popAll sans enqueue connu : ignoré');
  });

  it('id : c<rang>-<empreinte du texte normé>, stable d’un rejeu à l’autre ; sorties dit comment chaque élément est parti', () => {
    const e = evts([q('enqueue', 1, 'a'), q('enqueue', 2, '!ls  -l'), q('enqueue', 3, 'c'), q('enqueue', 4, 'd'), q('popAll', 5, 'a'), q('dequeue', 6), q('remove', 7, 'd')]);
    const r = rejouerFile(e, []);
    assert.deepEqual(r.file.map((x) => x.id), [idClaude(3, 'c')]);
    assert.deepEqual([...r.sorties], [[idClaude(1, 'a'), 'popAll'], [idClaude(2, '!ls -l'), 'dequeue'], [idClaude(4, 'd'), 'remove']]);
    assert.match(idClaude(12, 'x'), /^c12-[0-9a-f]{8}$/);
    assert.equal(idClaude(1, '!ls  -l'), idClaude(1, 'ls -l'), 'normé comme la file : « ! » et blancs ne comptent pas');
    assert.notEqual(idClaude(1, 'a'), idClaude(1, 'b'), 'même rang, autre texte : autre id');
    assert.equal(rejouerFile(e, []).file[0].id, r.file[0].id);
    assert.equal(rejouerFile(evts([q('enqueue', 1, 'a'), u('x', 'a')]), []).sorties.get(idClaude(1, 'a')), 'texte');
  });

  it('envoi : le texte d’origine de l’envoi du panneau (avec son « ! »), pas celui du transcript', () => {
    const t0 = Date.parse('2026-11-11T01:00:01.000Z');
    const r = rejouerFile(evts([q('enqueue', 1, 'echo a'), q('enqueue', 2, 'libre')]), [{ texte: '!echo a ', ts: t0 - 500 }]).file;
    assert.deepEqual(r.map((x) => [x.texte, x.origine, x.envoi, x.shell]), [['echo a', 'panneau', '!echo a', true], ['libre', 'terminal', 'libre', false]]);
  });

  it('remettre : en tête, dans l’ordre, en attente, au-delà de MAX_FILE', () => {
    const base = Array.from({ length: MAX_FILE }, (_, k) => ({ id: `p${k}`, texte: `p${k}`, ts: 1, etat: 'attente' as const }));
    const r = remettre(base, [{ id: 'x', texte: '!echo a' }, { id: 'y', texte: 'b' }], 9);
    assert.deepEqual(r.slice(0, 3).map((e) => [e.id, e.texte, e.etat, e.ts]), [['x', '!echo a', 'attente', 9], ['y', 'b', 'attente', 9], ['p0', 'p0', 'attente', 1]]);
    assert.equal(r.length, MAX_FILE + 2);
    assert.throws(() => ajouter(r, 'z', 'z', 1), /^Error: 429 /, 'ajouter reste borné');
  });

  it('relire : une file plus longue que MAX_FILE (messages remis) survit à un redémarrage, jusqu’à MAX_RELU', () => {
    const l = Array.from({ length: MAX_FILE + 5 }, (_, k) => ({ id: `e${k}`, texte: `t${k}`, ts: k, etat: 'attente' }));
    assert.equal(relire({ v: 1, file: l }).length, MAX_FILE + 5);
    assert.equal(relire({ v: 1, file: Array.from({ length: MAX_RELU + 3 }, (_, k) => ({ id: `e${k}`, texte: `t${k}` })) }).length, MAX_RELU);
  });

  it('evtTour : texte de la file pour une commande ; les sorties et les résultats d’outils ne comptent pas', () => {
    const t = (cmd: Json | undefined, texte = ''): Parameters<typeof evtTour>[0] => ({ role: 'user', text: texte, tool: false, cmd: cmd as never });
    assert.equal(evtTour(t({ genre: 'shell', ligne: 'ls' }))?.texte, 'ls');
    assert.equal(evtTour(t({ genre: 'commande', ligne: '/salut', args: 'ça va' }))?.texte, '/salut ça va');
    assert.equal(evtTour(t({ genre: 'commande', ligne: '/context', args: '' }))?.texte, '/context');
    assert.equal(evtTour(t({ genre: 'sortie', sortie: 'x' })), null);
    assert.equal(evtTour({ role: 'assistant', text: 'x', tool: false }), null);
    assert.equal(evtTour({ role: 'user', text: '[result] x', tool: true }), null);
    assert.equal(evtQueue({ type: 'queue-operation', operation: 'inconnue' }), null);
  });
});

// ── Historique ↑ ↓ (BR-011 à BR-013, AC-003, EX-006) ────────────────────────────────────────────────

const RACINE = '/factice/city';
const AUTRE = '/factice/autre-projet';
const h = (heure: string) => Date.parse(`2026-10-21T${heure}:00Z`);
const claude = (display: string, heure: string, o: Record<string, unknown> = {}) => JSON.stringify({ display, pastedContents: {}, timestamp: h(heure), project: RACINE, sessionId: 's', ...o });
const hist = (lignesClaude: string[], envois: { ts: number; texte: string }[] = [], o: { racine?: string; max?: number } = {}) => historique({ envois, lignesClaude, racine: RACINE, ...o });

describe('historique : fusion et filtres (EX-006)', () => {
  it('EX-006 : le message du panneau puis la commande du terminal ; ni invite de démarrage ni autre projet', () => {
    const lignes = [
      claude('[ville-a] mayor • 2026-10-21T05:32:10 démarrage', '05:32'),
      claude('! sudo apt install -y python3-yaml', '05:33'),
      claude('un secret d’un autre projet', '05:40', { project: AUTRE }),
    ];
    const l = hist(lignes, [{ ts: h('05:48'), texte: 'A' }]);
    assert.deepEqual(l, ['A', '! sudo apt install -y python3-yaml']);
    assert.ok(!JSON.stringify(l).includes('secret'));
  });

  it('les lignes de pièce jointe (#54) ne sont pas rappelées, ni du journal des envois ni de l’historique de Claude Code ; une entrée réduite à des pièces disparaît', () => {
    const piece = (nom: string) => `[Pièce jointe : ${nom} · image/png · 1,5 Kio · /factice/etat/pieces/2026-11-05/0123456789abcdef-${nom}]`;
    const avecPiece = `regarde ça\n\n${piece('a.png')}\n${piece('b.png')}`;
    const l = hist([claude(avecPiece, '05:10'), claude(piece('seule.png'), '05:11')], [{ ts: h('05:20'), texte: avecPiece }, { ts: h('05:30'), texte: piece('seule.png') }]);
    assert.deepEqual(l, ['regarde ça']); // doublon fusionné ; les entrées de pièces seules ont disparu
    assert.ok(!JSON.stringify(l).includes('Pièce jointe'));
    assert.deepEqual(hist([], [{ ts: h('05:20'), texte: `${piece('a.png')}\n${piece('b.png')}` }]), []);
  });

  it('écarte les injections connues, y compris dans les envois du panneau (relais de planche)', () => {
    const l = hist(
      [
        claude('<system-reminder>rappel</system-reminder>', '01:00'),
        claude('<task-notification>fini</task-notification>', '01:01'),
        claude('[Planche abc] un commentaire', '01:02'),
        claude('vrai message', '01:03'),
      ],
      [{ ts: h('01:04'), texte: '[Planche xyz] relayé' }, { ts: h('01:05'), texte: '  autre vrai  ' }],
    );
    assert.deepEqual(l, ['autre vrai', 'vrai message']);
  });

  it('projet : égalité à la racine près d’un « / » final ; racine vide = terminal sauté, panneau gardé', () => {
    const l = [claude('dans la city', '02:00'), claude('ailleurs', '02:01', { project: `${RACINE}-bis` }), claude('slash', '02:02', { project: `${RACINE}/` })];
    assert.deepEqual(hist(l), ['slash', 'dans la city']);
    assert.deepEqual(hist(l, [{ ts: 1, texte: 'panneau' }], { racine: '' }), ['panneau']);
  });

  it('[Pasted text #n] remplacé par son contenu ; contenu introuvable : entrée écartée', () => {
    const l = hist([
      claude('avant [Pasted text #1 +3 lines] après', '03:00', { pastedContents: { 1: { id: 1, type: 'text', content: 'L1\nL2' } } }),
      claude('perdu [Pasted text #2 +9 lines]', '03:01', { pastedContents: { 1: { content: 'x' } } }),
      claude('sans contenu [Pasted text #1]', '03:02', { pastedContents: { 1: { contentHash: 'abc' } } }),
    ]);
    assert.deepEqual(l, ['avant L1\nL2 après']);
  });

  it('doublons consécutifs réduits (texte écrasé), pas les doublons séparés ; un message du panneau vu aussi dans Claude Code', () => {
    const l = hist([claude('relance  le  build', '04:00'), claude('autre', '04:02'), claude('relance le build', '04:03')], [{ ts: h('04:03') + 900, texte: 'relance le build' }, { ts: h('04:00') - 500, texte: 'relance le build' }]);
    assert.deepEqual(l, ['relance le build', 'autre', 'relance  le  build'], 'le plus récent de chaque série est gardé');
  });

  it('plafond de 200 : les plus récents ; lignes illisibles, vides ou trop longues écartées sans erreur', () => {
    const lignes = Array.from({ length: 250 }, (_, i) => claude(`m${i}`, '05:00', { timestamp: 1000 + i }));
    lignes.push('pas du json', '[]', 'null', claude('', '05:01'), claude('x'.repeat(MAX_RAPPEL + 1), '05:02'), JSON.stringify({ display: 12, project: RACINE }));
    const l = hist(lignes);
    assert.equal(l.length, MAX_HISTORIQUE);
    assert.equal(l[0], 'm249');
    assert.equal(l[l.length - 1], 'm50');
  });

  it('lireEnvois : une ligne annule retire le dernier envoi de même texte, et seulement lui ; sans envoi à retirer, elle est ignorée', () => {
    const l = (o: object) => JSON.stringify(o);
    assert.deepEqual(lireEnvois([l({ ts: 1, texte: 'a' }), l({ ts: 2, texte: 'b' }), l({ ts: 3, texte: 'a' }), l({ ts: 4, texte: 'a', annule: true })]), [{ ts: 1, texte: 'a' }, { ts: 2, texte: 'b' }]);
    assert.deepEqual(lireEnvois([l({ ts: 4, texte: 'a', annule: true }), l({ ts: 5, texte: 'a' })]), [{ ts: 5, texte: 'a' }], 'journal coupé : annulation sans envoi');
    assert.deepEqual(lireEnvois([l({ ts: 1, texte: 'a' }), l({ ts: 2, texte: 'autre', annule: true })]), [{ ts: 1, texte: 'a' }]);
  });

  it('lireEnvois : ne garde que les lignes {ts, texte}', () => {
    assert.deepEqual(lireEnvois(['{"ts":1,"texte":"a"}', '{"ts":"x","texte":"b"}', 'coupé {"ts', '{"texte":"c"}']), [{ ts: 1, texte: 'a' }]);
  });
});

describe('lireFin : lecture bornée', () => {
  it('fin du fichier sans la première ligne coupée ; fichier absent ou vide : aucune ligne', () => {
    const f = join(TMP, 'fin.jsonl');
    writeFileSync(f, Array.from({ length: 1000 }, (_, i) => `ligne-${String(i).padStart(4, '0')}`).join('\n') + '\n');
    assert.equal(lireFin(f).length, 1000);
    const fin = lireFin(f, 100);
    assert.ok(fin.length > 0 && fin.length < 11, `${fin.length} lignes`);
    assert.equal(fin[fin.length - 1], 'ligne-0999');
    assert.ok(fin.every((l) => /^ligne-\d{4}$/.test(l)), 'aucune ligne coupée');
    assert.deepEqual(lireFin(join(TMP, 'absent.jsonl')), []);
    writeFileSync(join(TMP, 'vide.jsonl'), '');
    assert.deepEqual(lireFin(join(TMP, 'vide.jsonl')), []);
  });
});

describe('navigation ↑ ↓ (BR-011)', () => {
  const liste = ['A', '! sudo apt install -y python3-yaml', 'C'];
  const pre = { premiereLigne: true, listeOuverte: false };
  const suivre = (e: { rappel: Rappel | null; texte: string }, touche: string, c = pre) => {
    const n = naviguer({ ...e, liste }, touche, c);
    return n ? { rappel: n.rappel, texte: n.texte } : e;
  };

  it('EX-006 : ↑ donne « A », ↑ encore la commande, ↓ ↓ rend le brouillon', () => {
    let e: { rappel: Rappel | null; texte: string } = { rappel: null, texte: 'brouillon en cours' };
    e = suivre(e, 'ArrowUp');
    assert.deepEqual(e, { rappel: { pos: 0, brouillon: 'brouillon en cours' }, texte: 'A' });
    e = suivre(e, 'ArrowUp');
    assert.equal(e.texte, '! sudo apt install -y python3-yaml');
    e = suivre(e, 'ArrowDown');
    assert.equal(e.texte, 'A');
    e = suivre(e, 'ArrowDown');
    assert.deepEqual(e, { rappel: null, texte: 'brouillon en cours' });
  });

  it('brouillon vide rendu comme tel ; au plus ancien, ↑ ne bouge plus mais reste prise', () => {
    let e: { rappel: Rappel | null; texte: string } = { rappel: null, texte: '' };
    for (let i = 0; i < 6; i++) e = suivre(e, 'ArrowUp');
    assert.equal(e.texte, 'C');
    assert.notEqual(naviguer({ ...e, liste }, 'ArrowUp', pre), null);
    for (let i = 0; i < 3; i++) e = suivre(e, 'ArrowDown');
    assert.deepEqual(e, { rappel: null, texte: '' });
  });

  it('le curseur : début après ↑, fin après ↓', () => {
    const a = naviguer({ rappel: null, texte: '', liste }, 'ArrowUp', pre);
    assert.equal(a?.curseur, 'debut');
    assert.equal(naviguer({ rappel: a?.rappel ?? null, texte: 'A', liste }, 'ArrowDown', pre)?.curseur, 'fin');
  });

  it('pas de rappel hors première ligne, liste de complétion ouverte, historique vide ; ↓ hors rappel ou hors dernière ligne', () => {
    assert.equal(naviguer({ rappel: null, texte: 'a\nb', liste }, 'ArrowUp', { premiereLigne: false, listeOuverte: false }), null);
    assert.equal(naviguer({ rappel: null, texte: '/co', liste }, 'ArrowUp', { premiereLigne: true, listeOuverte: true }), null);
    assert.equal(naviguer({ rappel: null, texte: '', liste: [] }, 'ArrowUp', pre), null);
    assert.equal(naviguer({ rappel: null, texte: 'x', liste }, 'ArrowDown', pre), null, '↓ hors rappel : le navigateur');
    assert.equal(naviguer({ rappel: { pos: 0, brouillon: '' }, texte: 'a\nb', liste }, 'ArrowDown', { ...pre, derniereLigne: false }), null);
    assert.equal(naviguer({ rappel: null, texte: '', liste }, 'Enter', pre), null);
  });

  it('lignesCurseur : première et dernière ligne ; une sélection compte comme ailleurs', () => {
    assert.deepEqual(lignesCurseur('ab\ncd', 1, 1), { premiere: true, derniere: false });
    assert.deepEqual(lignesCurseur('ab\ncd', 4, 4), { premiere: false, derniere: true });
    assert.deepEqual(lignesCurseur('', 0, 0), { premiere: true, derniere: true });
    assert.deepEqual(lignesCurseur('abc', 0, 2), { premiere: false, derniere: false });
  });
});

describe('file : reprise d’un message (boutons annuler, modifier, interrompre)', () => {
  it('versBrouillon : texte seul si le brouillon est vide, sinon à la suite après une ligne vide', () => {
    assert.equal(versBrouillon('', 'a'), 'a');
    assert.equal(versBrouillon('  \n', 'a'), 'a', 'un brouillon de blancs est vide');
    assert.equal(versBrouillon('b', 'a'), 'b\n\na');
    assert.equal(versBrouillon('b\n\n', 'a'), 'b\n\na', 'pas de ligne vide en trop');
  });

  it('libelleElement : le nom accessible cite l’élément visé, tronqué', () => {
    assert.equal(libelleElement('annuler', 'deux   mots'), 'annuler « deux mots »');
    assert.equal(libelleElement('modifier', 'x'.repeat(100)), `modifier « ${'x'.repeat(57)}… »`);
    assert.equal(libelleElement('reprendre', 'deux   mots'), 'reprendre « deux mots »');
  });

  it('texteInterrompre : dit que la file de Claude Code partira aussitôt', () => {
    assert.equal(texteInterrompre(0), 'Interrompre le tour ?');
    assert.match(texteInterrompre(1), /Le message en file partira aussitôt/);
    assert.match(texteInterrompre(3), /Les 3 messages en file partiront aussitôt/);
  });
});

describe('garde-fous par identité (#93)', () => {
  it('le refus d’accès nomme le maire sans citer la valeur ; texte d’origine pour l’historique', () => {
    const secret = ['relatif', 'pod-secret'];
    const nomme = (nom?: string) => {
      try {
        lireAcces(secret, nom);
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    };
    const historique = nomme();
    assert.match(historique, /^`maire\.acces` \[0\] : chemin absolu attendu/);
    const explicite = nomme('`acces` du maire projet-b/maire-3');
    assert.match(explicite, /^`acces` du maire projet-b\/maire-3 \[0\] : chemin absolu attendu/);
    assert.ok(!explicite.includes('pod-secret') && !historique.includes('pod-secret'));
    const maire = () => new Maire({ cfg: 1 } as never, {} as never, '', undefined, { identite: 'projet-b/maire-3' });
    assert.throws(() => new Maire({ acces: secret } as never, {} as never, '', undefined, { identite: 'projet-b/maire-3' }), /^Error: `acces` du maire projet-b\/maire-3 /);
    assert.throws(() => new Maire({ acces: secret } as never, {} as never), /^Error: `maire\.acces` /);
    assert.throws(() => new Maire({} as never, {} as never, '', undefined, { identite: '../x' }), /identité de maire invalide/);
    assert.doesNotThrow(maire);
  });
});
