// Lecture pure des tâches de fond (modules/maire/taches.ts) : états, réarmements, garde, ordre, formes inconnues,
// lectures confinées et bornées. Les dates sont en heure locale : les tests ne dépendent pas du fuseau.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import type { Json } from '../maire.ts';
import { BUDGET_COMPTE, compterActions, consigne, derniereAction, finSession, GARDE_MS, lire, lireFinis, lireSortie, MAX_FINIS, MAX_LANCEMENTS, MAX_LIGNE_COMPTEE, MAX_NOTIFICATIONS, MAX_TRANCHE, noter, nouveauCompteur, nouveauReleve, sortieConfinee, taches, tranche } from '../taches.ts';
import * as F from './fixtures-taches.ts';
import * as SA from './fixtures-sous-agent.ts';

const h = (heure: number, min = 0, s = 0) => new Date(2026, 9, 21, heure, min, s).getTime();
const MIN = 60_000;
const A_PART = { finSession: null };
const maintenant = h(15);

// Une commande en fond : lancement, résultat, puis fin facultative.
const commande = (n: string, debut: number, desc = `commande ${n}`, fin?: [number, number]): Json[] => [
  F.lancementBash(`tu-${n}`, desc, `echo ${n}`, debut),
  F.resultatBash(`tu-${n}`, `c${n}`, debut + 1000),
  ...(fin ? [F.finCommande(`c${n}`, desc, fin[1], fin[0])] : []),
];

describe('états', () => {
  test('EX-001 : commande finie, code 0 en 35 s', () => {
    const desc = 'Wait for the reconciler and report which probe survived';
    const l = [F.lancementBash('tu1', desc, 'sleep 30 && echo ok', h(11, 38, 1)), F.resultatBash('tu1', 'cmd1', h(11, 38, 2)), F.finCommande('cmd1', desc, 0, h(11, 38, 36))];
    const [t, ...reste] = lire(l, { maintenant: h(12), ...A_PART });
    assert.equal(reste.length, 0);
    assert.deepEqual(t, { id: 'cmd1', sorte: 'commande', description: desc, etat: 'finie', debut: h(11, 38, 1), fin: h(11, 38, 36), code: 0, sortieFichier: F.sortieDe('cmd1') });
    assert.equal(t.fin! - t.debut, 35_000);
  });

  test('EX-002 : cinq armements d’une surveillance sur une seule ligne', () => {
    const desc = 'veille des livraisons';
    const l: Json[] = [];
    [9, 9, 11, 11, 5].forEach((n, k) => {
      const debut = h(11, 46) + k * 30 * MIN;
      l.push(F.lancementMonitor(`tu${k}`, desc, 'tail -f suivi.log', debut), F.resultatMonitor(`tu${k}`, `mon${k}`, debut + 1000));
      for (let i = 1; i <= n; i++) l.push(F.evenement(`mon${k}`, desc, `evt ${k + 1}-${i}\nsuite ignorée`, debut + i * 2 * MIN));
      l.push(F.expiration(`mon${k}`, desc, n, debut + 30 * MIN));
    });
    const [t, ...reste] = lire(l, { maintenant, ...A_PART });
    assert.equal(reste.length, 0);
    assert.equal(t.sorte, 'surveillance');
    assert.equal(t.etat, 'expiree');
    assert.equal(t.id, 'mon4');
    assert.equal(t.debut, h(11, 46));
    assert.equal(t.fin, h(14, 16));
    assert.equal(t.armements, 5);
    assert.equal(t.evenements, 45);
    assert.deepEqual(t.dernier, { texte: 'evt 5-5', a: h(13, 46) + 10 * MIN });
  });

  test('EX-002 : une surveillance relancée 3 min après l’expiration forme une ligne à part', () => {
    const desc = 'veille des livraisons';
    const l = [
      F.lancementMonitor('tu0', desc, 'tail -f suivi.log', h(11, 46)),
      F.resultatMonitor('tu0', 'mon0', h(11, 46, 1)),
      F.expiration('mon0', desc, 0, h(12, 16)),
      F.lancementMonitor('tu1', desc, 'tail -f suivi.log', h(12, 19)),
      F.resultatMonitor('tu1', 'mon1', h(12, 19, 1)),
    ];
    const ts = lire(l, { maintenant: h(13), ...A_PART });
    assert.deepEqual(ts.map((t) => [t.id, t.etat, t.armements]), [['mon1', 'en_cours', 1], ['mon0', 'expiree', 1]]);
  });

  test('BR-004 : même description mais autre commande, ou chevauchement : la clé et la fenêtre comptent', () => {
    const l = [
      F.lancementMonitor('a', 'veille', 'cmd un', h(10)),
      F.resultatMonitor('a', 'm1', h(10)),
      F.lancementMonitor('b', 'veille', 'cmd deux', h(10, 1)),
      F.resultatMonitor('b', 'm2', h(10, 1)),
      // lancée alors que m1 tourne encore : réarmement de m1
      F.lancementMonitor('c', 'veille', 'cmd un', h(10, 5)),
      F.resultatMonitor('c', 'm3', h(10, 5)),
    ];
    const ts = lire(l, { maintenant: h(10, 10), ...A_PART });
    assert.deepEqual(ts.map((t) => [t.id, t.armements]).sort(), [['m2', 1], ['m3', 2]]);
  });

  test('EX-003 : TaskStop gagne sur la notification qui le suit', () => {
    const l = [
      F.lancementMonitor('tu1', 'veille des jobs du graphe', 'tail -f graphe.log', h(13, 40)),
      F.resultatMonitor('tu1', 'mon1', h(13, 40, 1)),
      F.taskStop('tu2', 'mon1', h(14, 53)),
      F.resultatTaskStop('tu2', 'mon1', h(14, 53, 1), 'tail -f graphe.log'),
      F.notification({ ms: h(14, 53, 2), tache: 'mon1', status: 'killed', summary: 'Monitor stopped' }),
      F.expiration('mon1', 'veille des jobs du graphe', 3, h(14, 54)),
    ];
    const [t] = lire(l, { maintenant, ...A_PART });
    assert.equal(t.etat, 'arretee');
    assert.equal(t.fin, h(14, 53, 1));
  });

  test('un TaskStop dont le résultat n’annonce pas l’arrêt, ou en erreur, ne change rien', () => {
    const l = [...commande('1', h(9)), F.taskStop('s1', 'c1', h(9, 5)), F.resultatTaskStopRefuse('s1', h(9, 6)), F.taskStop('s2', 'c1', h(9, 7)), F.resultatTaskStopRefuse('s2', h(9, 8), false)];
    assert.equal(lire(l, { maintenant: h(9, 10), ...A_PART })[0].etat, 'en_cours');
  });

  test('EX-004 : six sous-agents sans fin sont tous en cours', () => {
    const l: Json[] = [];
    for (let i = 1; i <= 6; i++) l.push(F.lancementAgent(`tu${i}`, `sous-agent ${i}`, h(3, 23, i)), F.resultatAgent(`tu${i}`, `ag${i}`, h(3, 23, i + 10)));
    const ts = lire(l, { maintenant: h(3, 30), ...A_PART });
    assert.equal(ts.length, 6);
    assert.ok(ts.every((t) => t.etat === 'en_cours' && t.sorte === 'sous-agent' && t.fin === undefined && t.code === undefined));
    assert.equal(ts[0].sortieFichier, F.sortieDe('ag6'));
  });

  test('EX-005 : sous-agent fini, sans code', () => {
    const desc = 'Essai skill planches : révision (sans)';
    const l = [F.lancementAgent('tu1', desc, h(10)), F.resultatAgent('tu1', 'ag1', h(10, 0, 5)), F.finAgent('ag1', desc, h(10, 4))];
    assert.deepEqual(lire(l, { maintenant: h(10, 30), ...A_PART }), [], 'un sous-agent fini n’est plus dans les tâches : il est dans les finis');
    const [t] = lireFinis(l, A_PART).finis;
    assert.equal(t.etat, 'finie');
    assert.equal(t.code, undefined);
    assert.equal(t.fin! - t.debut, 4 * MIN);
  });

  test('2.1.321 : un sous-agent lancé sans run_in_background apparaît, puis passe à finie (gc-cockpit#64)', () => {
    const desc = 'Relire le module';
    const l = [F.lancementAgent321('tu1', desc, h(10)), F.resultatAgent321('tu1', 'ag1', desc, h(10, 0, 2))];
    assert.deepEqual(lire(l, { maintenant: h(10, 1), ...A_PART }), [
      { id: 'ag1', sorte: 'sous-agent', description: desc, etat: 'en_cours', debut: h(10), sortieFichier: F.sortieDe('ag1'), agent: 'general-purpose', modele: 'opus' },
    ]);
    const [t] = lireFinis([...l, F.finAgent321('ag1', 'tu1', desc, h(10, 6))], A_PART).finis;
    assert.deepEqual([t.etat, t.fin, t.code], ['finie', h(10, 6), undefined]);
  });

  test('sous-agent : sans fichier de sortie dans le résultat (rendu dans le tour), aucune tâche, même avec run_in_background', () => {
    const l = [F.lancementAgent('tu1', 'd', h(10)), F.resultatAgentPremierPlan('tu1', 'ag1', h(10, 1)), F.lancementAgent321('tu2', 'd', h(10, 2)), F.resultatAgentPremierPlan('tu2', 'ag2', h(10, 3))];
    assert.deepEqual(lire(l, { maintenant: h(10, 5), ...A_PART }), []);
  });

  test('EX-006 : sans fin, après la fin de la session, la commande est perdue', () => {
    const l = commande('1', h(9));
    const [t] = lire(l, { maintenant: h(9, 30), finSession: h(9, 20) });
    assert.equal(t.etat, 'perdue');
    assert.equal(t.fin, h(9, 20));
    // lancée après le début de la session courante : toujours en cours
    assert.equal(lire(l, { maintenant: h(9, 30), finSession: h(8) })[0].etat, 'en_cours');
  });

  test('une fin déjà notée n’est jamais réécrite, même par une session qui suit', () => {
    const l = commande('1', h(9), 'x', [h(9, 5), 0]);
    const [t] = lire(l, { maintenant: h(9, 30), finSession: h(9, 20) });
    assert.equal(t.etat, 'finie');
    assert.equal(t.fin, h(9, 5));
  });

  test('échecs et arrêts : code non nul, statut failed, statut killed', () => {
    const l = [
      ...commande('1', h(9), 'un', [h(9, 1), 1]),
      ...commande('2', h(9, 2), 'deux'),
      F.notification({ ms: h(9, 3), tache: 'c2', status: 'failed', summary: 'Background command "deux" failed' }),
      ...commande('3', h(9, 4), 'trois'),
      F.notification({ ms: h(9, 5), tache: 'c3', status: 'killed', summary: 'Background command "trois" was stopped (exit code 143)' }),
    ];
    const par = Object.fromEntries(lire(l, { maintenant: h(10), ...A_PART }).map((t) => [t.id, t]));
    assert.deepEqual([par.c1.etat, par.c1.code], ['echouee', 1]);
    assert.deepEqual([par.c2.etat, par.c2.code], ['echouee', undefined]);
    assert.deepEqual([par.c3.etat, par.c3.code], ['arretee', 143]);
  });

  test('la notification retrouve la tâche par tool-use-id quand task-id manque', () => {
    const l = [...commande('1', h(9)), F.notification({ ms: h(9, 2), lancement: 'tu-1', summary: 'Background command "x" completed (exit code 0)' })];
    assert.equal(lire(l, { maintenant: h(10), ...A_PART })[0].etat, 'finie');
  });

  test('workflow : identifiant du résultat, sinon ignoré', () => {
    const l = [F.lancementWorkflow('w1', 'chaîne', h(9)), F.resultatWorkflow('w1', 'wf1', h(9, 0, 1)), F.lancementWorkflow('w2', 'sans id', h(9, 1)), F.resultatWorkflow('w2', null, h(9, 1, 1))];
    const ts = lire(l, { maintenant: h(10), ...A_PART });
    assert.deepEqual(ts.map((t) => [t.id, t.sorte]), [['wf1', 'workflow']]);
  });

  test('description : à défaut, les 80 premiers caractères de la commande, sinon l’id', () => {
    const longue = 'é'.repeat(50) + ' ' + 'x'.repeat(100);
    const l = [F.lancementBash('a', '', longue, h(9)), F.resultatBash('a', 'ca', h(9)), F.lancementBash('b', '', '', h(9, 1)), F.resultatBash('b', 'cb', h(9, 1))];
    const par = Object.fromEntries(lire(l, { maintenant: h(10), ...A_PART }).map((t) => [t.id, t.description]));
    assert.equal(par.ca, longue.slice(0, 80));
    assert.equal(par.cb, 'cb');
  });
});

describe('garde et ordre', () => {
  test('EX-007 : finie il y a plus de 2 h, absente ; à 2 h pile ou moins, présente', () => {
    const l = [...commande('1', h(0, 50), 'ancienne', [h(1, 0), 0]), ...commande('2', h(0, 55), 'limite', [h(1, 2), 0]), ...commande('3', h(0, 56), 'pile', [h(1, 1), 0])];
    const ids = lire(l, { maintenant: h(3, 1), ...A_PART }).map((t) => t.id);
    assert.deepEqual(ids.sort(), ['c2', 'c3']);
    assert.equal(GARDE_MS, 2 * 60 * MIN);
  });

  test('une tâche en cours reste, si ancienne soit-elle', () => {
    assert.equal(lire(commande('1', h(1)), { maintenant: h(23), ...A_PART }).length, 1);
  });

  test('ordre : en cours par début décroissant, puis finies par fin décroissante', () => {
    const l = [
      ...commande('1', h(9), 'finie tôt', [h(9, 10), 0]),
      ...commande('2', h(9, 1), 'en cours tôt'),
      ...commande('3', h(9, 2), 'finie tard', [h(9, 30), 0]),
      ...commande('4', h(9, 3), 'en cours tard'),
    ];
    assert.deepEqual(lire(l, { maintenant: h(10), ...A_PART }).map((t) => t.id), ['c4', 'c2', 'c3', 'c1']);
  });
});

describe('formes inconnues', () => {
  test('aucune exception, aucune tâche', () => {
    const r = nouveauReleve();
    const inconnues: unknown[] = [
      {},
      { type: 'summary' },
      { type: 'assistant', message: 'texte' },
      { type: 'assistant', timestamp: 'pas une date', message: { content: [] } },
      { type: 'user', timestamp: F.SESSION, message: { content: 'x' } },
      { type: 'assistant', timestamp: new Date(h(9)).toISOString(), message: { content: [{ type: 'tool_use', id: 'z', name: 'Read', input: { file_path: '/x' } }] } },
      { type: 'user', timestamp: new Date(h(9)).toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: 'z', content: [{ type: 'image' }, 42, null] }] } },
      { type: 'queue-operation', operation: 'enqueue', timestamp: new Date(h(9)).toISOString(), content: ['<task-notification>'] },
      F.notification({ ms: h(9), tache: 'inconnue', summary: 'Agent "x" finished' }),
    ];
    for (const l of inconnues) assert.equal(noter(r, l as Json), false);
    assert.deepEqual(taches(r, { maintenant: h(10), finSession: null }), []);
  });

  test('un résultat en erreur, un Bash ou un sous-agent au premier plan ne crée pas de tâche', () => {
    const erreur = F.resultatBash('tu1', 'c1', h(9));
    (((erreur.message as Json).content as Json[])[0]).is_error = true;
    const l = [F.lancementBash('tu1', 'd', 'c', h(9)), erreur, F.lancementBash('tu2', 'd', 'ls', h(9, 1), false), F.resultatBashPremierPlan('tu2', h(9, 1, 1)), F.lancementAgent321('tu3', 'd', h(9, 2)), F.resultatAgentPremierPlan('tu3', 'ag', h(9, 2, 1))];
    assert.deepEqual(lire(l, { maintenant: h(10), ...A_PART }), []);
  });

  test('noter rend vrai seulement quand le relevé change', () => {
    const r = nouveauReleve();
    assert.equal(noter(r, F.lancementBash('tu1', 'd', 'c', h(9))), true);
    assert.equal(noter(r, F.resultatBash('tu1', 'c1', h(9, 0, 1))), true);
    assert.equal(noter(r, F.resultatBash('tu1', 'c1', h(9, 0, 1))), false); // rejeu
    assert.equal(noter(r, F.finCommande('c1', 'd', 0, h(9, 1))), true);
    assert.equal(noter(r, F.finCommande('c1', 'd', 0, h(9, 1))), false); // la première fin gagne
    assert.equal(noter(r, { type: 'user', timestamp: new Date(h(9)).toISOString(), message: { content: 'bonjour' } }), false);
  });

  test('le relevé ne garde pas les lancements résolus, et plafonne ceux qui restent sans résultat', () => {
    const r = nouveauReleve();
    for (let i = 0; i < 1000; i++) {
      noter(r, F.lancementBash(`p${i}`, 'd', 'ls', h(9), false));
      noter(r, F.resultatBashPremierPlan(`p${i}`, h(9, 0, 1)));
    }
    assert.equal(r.lancements.size, 0);
    for (let i = 0; i < MAX_LANCEMENTS * 3; i++) noter(r, F.lancementMonitor(`m${i}`, 'd', 'c', h(9)));
    assert.equal(r.lancements.size, MAX_LANCEMENTS);
    assert.ok(r.lancements.has(`m${MAX_LANCEMENTS * 3 - 1}`) && !r.lancements.has('m0'));
  });
});

describe('voies des notifications (gc-cockpit#14)', () => {
  const desc = 'veille des livraisons';
  const ici = h(13); // dans la garde de 2 h
  const armement = (debut: number): Json[] => [F.lancementMonitor('tu0', desc, 'tail -f suivi.log', debut), F.resultatMonitor('tu0', 'mon0', debut + 1000)];
  const evts = [F.evenement('mon0', desc, 'evt 1', h(11, 50)), F.evenement('mon0', desc, 'evt 1', h(11, 55)), F.evenement('mon0', desc, 'evt 3', h(12))];
  const fin = F.expiration('mon0', desc, 3, h(12, 16));
  const attendu = { etat: 'expiree', fin: h(12, 16), evenements: 3, dernier: { texte: 'evt 3', a: h(12) } };
  const vu = (l: Json[]) => {
    const [t, ...reste] = lire(l, { maintenant: ici, ...A_PART });
    assert.equal(reste.length, 0);
    return { etat: t.etat, fin: t.fin, evenements: t.evenements, dernier: t.dernier };
  };

  test('portée seulement par queue-operation', () => {
    assert.deepEqual(vu([...armement(h(11, 46)), ...evts, fin]), attendu);
  });

  test('portée seulement par la remise : message user, ou pièce queued_command', () => {
    const remises = [...evts, fin].map((n, k) => (k % 2 ? F.remisePiece : F.remiseUser)(n, Date.parse(String(n.timestamp))));
    assert.deepEqual(vu([...armement(h(11, 46)), ...remises]), attendu);
  });

  test('portée par les deux, dans un ordre ou dans l’autre : comptée une fois, deux événements identiques restent deux', () => {
    const l = [...evts, fin].flatMap((n, k) => {
      const remise = F.remiseUser(n, Date.parse(String(n.timestamp)) + 17_000);
      return k % 2 ? [remise, n] : [n, remise];
    });
    assert.deepEqual(vu([...armement(h(11, 46)), ...l]), { ...attendu, fin: h(12, 16) + 17_000 });
    const premiere = [...armement(h(11, 46)), ...[...evts, fin].flatMap((n) => [n, F.remisePiece(n, Date.parse(String(n.timestamp)) + 17_000)])];
    assert.deepEqual(vu(premiere), attendu, 'la première trace date la fin');
  });

  test('redémarrage simulé : relecture partielle (remises du segment rejoué, puis suite du transcript) ; aucune tâche finie en cours', () => {
    // Avant le redémarrage, le cockpit lisait les deux voies ; après, Gas City ne rejoue que les remises, puis la
    // suite du transcript arrive avec ses deux voies.
    const commandeFinie = commande('1', h(11, 40), 'attendre la CI', [h(11, 45), 0]);
    const rejoue = [...armement(h(11, 46)), ...commandeFinie.slice(0, 2), F.remiseUser(commandeFinie[2], h(11, 45, 5)), ...[...evts, fin].map((n) => F.remiseUser(n, Date.parse(String(n.timestamp)) + 2000))];
    const relance = [F.lancementMonitor('tu1', desc, 'tail -f suivi.log', h(12, 17)), F.resultatMonitor('tu1', 'mon1', h(12, 17, 1))];
    const suite = [F.evenement('mon1', desc, 'evt 4', h(12, 20)), F.remisePiece(F.evenement('mon1', desc, 'evt 4', h(12, 20)), h(12, 20, 3))];
    const vue = lire([...rejoue, ...relance, ...suite], { maintenant: ici, ...A_PART });
    assert.deepEqual(
      vue.map((t) => [t.id, t.etat, t.evenements ?? null, t.armements ?? null]),
      [
        ['mon1', 'en_cours', 4, 2],
        ['c1', 'finie', null, null],
      ],
    );
    assert.equal(vue.filter((t) => t.etat === 'en_cours').length, 1, 'le compte du bandeau égale les tâches qui tournent');
  });

  test('ni une ligne user ordinaire, ni une pièce d’autre sorte, ni un tool_result qui cite la balise ne sont des notifications', () => {
    const n = F.finCommande('c1', 'd', 0, h(9, 1));
    const autres: Json[] = [
      { type: 'user', timestamp: n.timestamp, message: { content: `voir ${String(n.content)}` } },
      { type: 'attachment', timestamp: n.timestamp, attachment: { type: 'queued_command', prompt: 'bonjour', commandMode: 'prompt' } },
      { type: 'user', timestamp: n.timestamp, message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: String(n.content) }] } },
      { type: 'queue-operation', operation: 'remove', timestamp: n.timestamp, content: n.content },
    ];
    assert.deepEqual(lire([...commande('1', h(9)).slice(0, 2), ...autres], { maintenant: ici, ...A_PART }).map((t) => t.etat), ['en_cours']);
  });

  test('les contenus gardés pour l’appariement sont plafonnés', () => {
    const r = nouveauReleve();
    for (let i = 0; i < MAX_NOTIFICATIONS * 2; i++) noter(r, F.evenement('x', 'd', `e${i}`, h(9)));
    assert.equal(r.notifications.size, MAX_NOTIFICATIONS);
  });
});

describe('lectures confinées et bornées', () => {
  const racine = mkdtempSync(join(tmpdir(), 'taches-'));
  after(() => rmSync(racine, { recursive: true, force: true }));
  const tasks = join(racine, 'sess', 'tasks');
  const sub = join(racine, 'proj', 'sess', 'subagents');
  mkdirSync(tasks, { recursive: true });
  mkdirSync(sub, { recursive: true });
  mkdirSync(join(racine, 'autre'));
  writeFileSync(join(tasks, 'cmd1.output'), 'sortie\n');
  writeFileSync(join(sub, 'agent-ag1.jsonl'), '{}\n');
  symlinkSync(join(sub, 'agent-ag1.jsonl'), join(tasks, 'ag1.output'));
  writeFileSync(join(racine, 'autre', 'cmd2.output'), 'hors dossier\n');
  writeFileSync(join(racine, 'secret.txt'), 'secret\n');
  symlinkSync(join(racine, 'secret.txt'), join(tasks, 'lien.output'));
  symlinkSync(join(racine, 'autre', 'cmd2.output'), join(tasks, 'cmd2.output'));
  mkdirSync(join(tasks, 'dossier.output'));
  const confine = (annonce: string, id: string) => sortieConfinee(annonce, tasks, sub, id);

  test('accepte le fichier ordinaire et le lien vers le transcript du sous-agent', () => {
    assert.equal(confine(join(tasks, 'cmd1.output'), 'cmd1'), join(tasks, 'cmd1.output'));
    assert.equal(confine(join(tasks, 'ag1.output'), 'ag1'), join(sub, 'agent-ag1.jsonl'));
  });

  test('refuse un chemin hors de tasks, un .. qui en sort, un id qui ne correspond pas, un lien ailleurs', () => {
    assert.equal(confine(join(racine, 'autre', 'cmd2.output'), 'cmd2'), null);
    assert.equal(confine(`${tasks}/../autre/cmd2.output`, 'cmd2'), null);
    assert.equal(confine(join(tasks, 'cmd1.output'), 'ag1'), null);
    assert.equal(confine(join(tasks, 'cmd1.output'), '../cmd1'), null);
    assert.equal(confine(join(tasks, 'lien.output'), 'lien'), null);
    assert.equal(confine(join(tasks, 'cmd2.output'), 'cmd2'), null); // le lien sort de tasks sans viser un transcript
    assert.equal(confine('cmd1.output', 'cmd1'), null); // chemin relatif
    assert.equal(confine(join(tasks, 'absent.output'), 'absent'), null);
    assert.equal(confine(join(tasks, 'dossier.output'), 'dossier'), null); // pas un fichier ordinaire
  });

  test('lireSortie : la fin du fichier seulement, 20 lignes au plus, sans la ligne finale, lignes coupées à 300', () => {
    const lignes = Array.from({ length: 3000 }, (_, i) => `ligne ${String(i).padStart(5, '0')} ${'.'.repeat(30)}`);
    lignes[2995] = 'x'.repeat(1000);
    writeFileSync(join(racine, 'gros.output'), `${lignes.join('\n')}\n[exited with code 0]\n`);
    const v = lireSortie(join(racine, 'gros.output'));
    assert.ok(lignes.join('\n').length > 90_000);
    assert.equal(v.length, 20);
    assert.equal(v.at(-1), lignes.at(-1));
    assert.equal(v[0], lignes[2980]);
    assert.equal(v[15], 'x'.repeat(300));
    writeFileSync(join(racine, 'tue.output'), 'a\nb\n[killed]\n');
    assert.deepEqual(lireSortie(join(racine, 'tue.output')), ['a', 'b']);
    assert.deepEqual(lireSortie(join(racine, 'absent.output')), []);
  });

  test('lireSortie : séquences ANSI et caractères de contrôle retirés', () => {
    writeFileSync(join(racine, 'ansi.output'), '\u001b[31mrouge\u001b[0m et \u001b]0;titre\u0007texte\u0000\u0008\n\r\nfin\r\n');
    assert.deepEqual(lireSortie(join(racine, 'ansi.output')), ['rouge et texte', 'fin']);
  });

  test('derniereAction : le dernier outil appelé par le sous-agent, rien d’autre', () => {
    const ligne = (c: unknown[]) => JSON.stringify({ type: 'assistant', message: { content: c } });
    writeFileSync(
      join(racine, 'sous.jsonl'),
      [
        ligne([{ type: 'tool_use', id: 'a', name: 'Read', input: { file_path: '/tmp/essai/a' } }]),
        JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x' }] } }),
        ligne([{ type: 'text', text: 'je cherche' }, { type: 'tool_use', id: 'b', name: 'Grep', input: { pattern: 'x' } }]),
        JSON.stringify({ type: 'user', message: { content: 'suite' } }),
        'pas du json',
        ligne([{ type: 'text', text: 'rien' }]),
      ].join('\n'),
    );
    assert.deepEqual(derniereAction(join(racine, 'sous.jsonl')), { nom: 'Grep', entree: { pattern: 'x' } });
    writeFileSync(join(racine, 'vide.jsonl'), ligne([{ type: 'text', text: 'rien' }]));
    assert.equal(derniereAction(join(racine, 'vide.jsonl')), null);
    assert.equal(derniereAction(join(racine, 'absent.jsonl')), null);
  });

  test('finSession : entrée vivante, entrée morte, dossier absent, fichiers .key jamais lus', () => {
    const reg = join(racine, 'sessions');
    mkdirSync(reg);
    const MORT = 2_147_483_646; // au-delà de pid_max : aucun processus
    writeFileSync(join(reg, `${MORT}.json`), JSON.stringify({ pid: MORT, sessionId: 'ma-session', startedAt: 9000 }));
    assert.equal(finSession(reg, 'ma-session', 4242), 4242); // seulement une entrée morte : la fin est le mtime
    assert.equal(finSession(reg, 'autre-session', 4242), 4242);
    writeFileSync(join(reg, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'ma-session', startedAt: 5000 }));
    writeFileSync(join(reg, `${process.pid}.abcdef.key`), '{ pas du json');
    writeFileSync(join(reg, '123.json'), '{ pas du json');
    writeFileSync(join(reg, '124.json'), JSON.stringify({ pid: 'x', sessionId: 'ma-session', startedAt: 1 }));
    assert.equal(finSession(reg, 'ma-session', 4242), 5000); // l'entrée vivante, pas la morte (9000)
    assert.equal(finSession(join(racine, 'absent'), 'ma-session', 4242), null);
  });
});

describe('sous-agents : type, modèle, finis gardés (gc-cockpit#66)', () => {
  const agent = (n: number, debut: number, fin?: number, plus: Json = {}, modele?: string): Json[] => [
    F.lancementAgent321(`tu${n}`, `agent ${n}`, debut, plus),
    F.resultatAgent321(`tu${n}`, `ag${n}`, `agent ${n}`, debut + 2000, modele),
    ...(fin ? [F.finAgent321(`ag${n}`, `tu${n}`, `agent ${n}`, fin)] : []),
  ];

  test('type et modèle : subagent_type du lancement, resolvedModel du résultat, sinon model du lancement', () => {
    const [a] = lire(agent(1, h(10), undefined, {}, 'claude-haiku-5-5'), { maintenant: h(11), ...A_PART });
    assert.deepEqual([a.agent, a.modele], ['general-purpose', 'claude-haiku-5-5']);
    const [b] = lire(agent(2, h(10), undefined, { model: 'sonnet' }, ''), { maintenant: h(11), ...A_PART });
    assert.deepEqual([b.agent, b.modele], ['general-purpose', 'sonnet'], 'sans resolvedModel : le model demandé');
  });

  test('aucune valeur inventée : sans subagent_type ni modèle, pas de champ', () => {
    const [t] = lire(agent(1, h(10), undefined, { subagent_type: undefined, model: undefined }, ''), { maintenant: h(11), ...A_PART });
    assert.ok(!('agent' in t) && !('modele' in t), JSON.stringify(t));
    const [u] = lire([F.lancementAgent('tu1', 'ancienne forme', h(10)), F.resultatAgent('tu1', 'ag1', h(10, 0, 1))], { maintenant: h(11), ...A_PART });
    assert.ok(!('agent' in u) && !('modele' in u));
  });

  test('un sous-agent fini depuis 3 h est encore dans les finis ; une commande finie depuis 3 h a quitté les tâches', () => {
    const l = [...agent(1, h(8), h(8, 5)), ...commande('1', h(8), 'commande 1', [h(8, 5), 0])];
    const o = { maintenant: h(11, 30), ...A_PART };
    assert.ok(GARDE_MS < h(11, 30) - h(8, 5));
    assert.deepEqual(lire(l, o), [], 'les 2 h des autres sortes sont inchangées');
    const r = lireFinis(l, A_PART);
    assert.deepEqual([r.finis.map((t) => t.id), r.nFinis], [['ag1'], 1]);
    assert.equal(r.finis[0].sortieFichier, F.sortieDe('ag1'), 'le chemin annoncé reste côté serveur : c’est la vue qui le retire');
  });

  test('un sous-agent en cours reste dans les tâches, pas dans les finis ; un arrêté ou perdu est fini', () => {
    const l = [...agent(1, h(8)), ...agent(2, h(8, 1), h(8, 9)), ...agent(3, h(8, 2))];
    assert.deepEqual(lire(l, { maintenant: h(9), ...A_PART }).map((t) => t.id), ['ag3', 'ag1']);
    assert.deepEqual(lireFinis(l, A_PART).finis.map((t) => t.id), ['ag2']);
    // la session est finie : les deux en cours sont perdus, donc finis
    const perdus = lireFinis(l, { finSession: h(8, 30) });
    assert.equal(perdus.nFinis, 3);
    assert.deepEqual(perdus.finis.map((t) => t.etat).sort(), ['finie', 'perdue', 'perdue']);
    assert.deepEqual(lire(l, { maintenant: h(9), finSession: h(8, 30) }), []);
  });

  test('borne : sur 130 finis, les 100 plus récents ; le total dit 130', () => {
    const l: Json[] = [];
    for (let i = 1; i <= 130; i++) l.push(...agent(i, h(1) + i * MIN, h(1) + i * MIN + 30_000));
    const r = lireFinis(l, A_PART);
    assert.equal(MAX_FINIS, 100);
    assert.equal(r.finis.length, 100);
    assert.equal(r.nFinis, 130);
    assert.equal(r.finis[0].id, 'ag130', 'le plus récent d’abord');
    assert.equal(r.finis.at(-1)!.id, 'ag31');
  });
});

describe('compte des actions d’un sous-agent (gc-cockpit#66)', () => {
  const racine = mkdtempSync(join(tmpdir(), 'taches-actions-'));
  after(() => rmSync(racine, { recursive: true, force: true }));
  let k = 0;
  const fichier = (contenu = ''): string => {
    const f = join(racine, `agent-${++k}.jsonl`);
    writeFileSync(f, contenu);
    return f;
  };
  const MIO = 1 << 20;

  test('seuls comptent les blocs tool_use des lignes assistant (ni api-request, ni attachment, ni résultats)', () => {
    const f = fichier(SA.jsonl(SA.conversation()));
    const c = nouveauCompteur();
    compterActions(c, f, BUDGET_COMPTE);
    assert.deepEqual([c.n, c.atteint], [3, true]);
    // un message assistant à deux appels d'outil compte pour deux
    const deux = fichier(SA.jsonl([{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Read', input: {} }, { type: 'tool_use', id: 'b', name: 'Grep', input: {} }] } }]));
    const d = nouveauCompteur();
    compterActions(d, deux, BUDGET_COMPTE);
    assert.equal(d.n, 2);
    // un tool_use cité dans un texte, ou dans une ligne de forme inconnue, n'est pas un appel
    const cite = fichier(SA.jsonl([SA.texte(1, 'le bloc "tool_use" est un appel'), { type: 'user', message: { content: [{ type: 'tool_use' }] } }, SA.inconnue(2)]));
    const e = nouveauCompteur();
    compterActions(e, cite, BUDGET_COMPTE);
    assert.equal(e.n, 0);
  });

  test('incrémental : l’ajout de lignes ne relit pas le début ; une ligne pas terminée attend son \\n', () => {
    const f = fichier(SA.jsonl(SA.conversation()));
    const c = nouveauCompteur();
    const lu1 = compterActions(c, f, BUDGET_COMPTE);
    assert.equal(c.n, 3);
    const nouvelle = SA.jsonl([SA.outil(1, 'tu-x', 'Read', { file_path: 'a' }), SA.outil(2, 'tu-y', 'Read', { file_path: 'b' })]);
    appendFileSync(f, nouvelle);
    assert.equal(compterActions(c, f, BUDGET_COMPTE), Buffer.byteLength(nouvelle), 'seul l’ajout est lu');
    assert.equal(c.n, 5);
    const partielle = JSON.stringify(SA.outil(3, 'tu-z', 'Bash', { command: 'ls' }));
    appendFileSync(f, partielle);
    compterActions(c, f, BUDGET_COMPTE);
    assert.equal(c.n, 5, 'ligne en cours d’écriture : pas comptée');
    appendFileSync(f, '\n');
    compterActions(c, f, BUDGET_COMPTE);
    assert.equal(c.n, 6);
    assert.ok(lu1 > 0);
  });

  test('un fichier réécrit plus court repart de zéro', () => {
    const f = fichier(SA.jsonl([SA.outil(1, 'a', 'Read', {}), SA.outil(2, 'b', 'Read', {}), SA.outil(3, 'c', 'Read', {})]));
    const c = nouveauCompteur();
    compterActions(c, f, BUDGET_COMPTE);
    assert.equal(c.n, 3);
    truncateSync(f, 0);
    appendFileSync(f, SA.jsonl([SA.outil(1, 'a', 'Read', {})]));
    compterActions(c, f, BUDGET_COMPTE);
    assert.equal(c.n, 1);
  });

  test('une ligne de plus de 1 Mio est sautée sans être analysée, celles d’autour sont comptées', () => {
    const f = fichier(SA.jsonl([SA.outil(1, 'a', 'Read', {}), SA.geanteAvecOutils(2, MAX_LIGNE_COMPTEE + 10), SA.outil(3, 'b', 'Read', {}), SA.geanteAvecOutils(4, 3 * MIO), SA.outil(5, 'c', 'Read', {})]));
    const c = nouveauCompteur();
    compterActions(c, f, BUDGET_COMPTE);
    assert.deepEqual([c.n, c.atteint, c.saute], [3, true, false]);
    // la ligne géante est en cours d'écriture au moment de la lecture : sautée aussi, puis les lignes qui suivent comptent
    const g = fichier(SA.jsonl([SA.outil(1, 'a', 'Read', {})]) + SA.geanteAvecOutils(2, 2 * MIO).slice(0, 1_500_000));
    const d = nouveauCompteur();
    compterActions(d, g, BUDGET_COMPTE);
    assert.deepEqual([d.n, d.saute], [1, true]);
    appendFileSync(g, SA.geanteAvecOutils(2, 2 * MIO).slice(1_500_000) + '\n' + SA.jsonl([SA.outil(3, 'b', 'Read', {})]));
    compterActions(d, g, BUDGET_COMPTE);
    assert.deepEqual([d.n, d.saute], [2, false]);
  });

  test('borne globale du tic : trois agents de 5 Mio sous 8 Mio ne sont pas tous comptés au premier tic, tous après quelques-uns', () => {
    const ligne = SA.jsonl([SA.outil(1, 'a', 'Read', { file_path: 'x'.repeat(200) })]);
    const plein = ligne.repeat(Math.ceil((5 * MIO) / ligne.length));
    const fichiers = [fichier(plein), fichier(plein), fichier(plein)];
    const attendu = Math.ceil((5 * MIO) / ligne.length);
    const cs = fichiers.map(nouveauCompteur);
    const tic = (): number => {
      let budget = 8 * MIO;
      let lu = 0;
      fichiers.forEach((f, i) => {
        const n = compterActions(cs[i], f, budget);
        budget -= n;
        lu += n;
      });
      return lu;
    };
    const premier = tic();
    assert.ok(premier <= 8 * MIO, `${premier} octets lus au premier tic`);
    assert.ok(cs.some((c) => !c.atteint), 'tout n’est pas compté au premier tic');
    assert.ok(cs[0].atteint && cs[0].n === attendu, 'le premier servi est complet');
    let tics = 1;
    while (cs.some((c) => !c.atteint) && tics < 10) {
      assert.ok(tic() <= 8 * MIO);
      tics++;
    }
    assert.ok(tics >= 2 && tics <= 4, `${tics} tics`);
    assert.deepEqual(cs.map((c) => c.n), [attendu, attendu, attendu]);
  });

  test('un fichier absent ne lève rien et laisse le compte tel quel', () => {
    const c = nouveauCompteur();
    assert.equal(compterActions(c, join(racine, 'absent.jsonl'), BUDGET_COMPTE), 0);
    assert.deepEqual([c.n, c.atteint], [0, false]);
  });
});

describe('lecture par tranches du transcript d’un sous-agent (gc-cockpit#66)', () => {
  const racine = mkdtempSync(join(tmpdir(), 'taches-tranches-'));
  after(() => rmSync(racine, { recursive: true, force: true }));
  let k = 0;
  const fichier = (contenu: string): string => {
    const f = join(racine, `agent-${++k}.jsonl`);
    writeFileSync(f, contenu);
    return f;
  };
  // Des lignes `L<n>` de 99 octets chacune (100 avec le \n) : on sait où tombe chaque coupure.
  const ligne = (n: number): string => `L${String(n).padStart(6, '0')}${'.'.repeat(92)}`;
  const nombre = (l: string): number => Number(l.slice(1, 7));

  test('ouverture : au plus 256 Kio de la fin, la tête coupée est jetée, debut est un début de ligne', () => {
    const f = fichier(Array.from({ length: 5000 }, (_, n) => ligne(n)).join('\n') + '\n'); // 500 000 octets
    const t = tranche(f)!;
    assert.equal(t.taille, 500_000);
    assert.equal(t.fin, 500_000);
    assert.ok(t.fin - t.debut <= MAX_TRANCHE);
    assert.equal(t.debut % 100, 0, 'début de ligne');
    assert.equal(nombre(t.lignes[0]), t.debut / 100);
    assert.equal(nombre(t.lignes.at(-1)!), 4999);
    assert.ok(t.lignes.every((l) => l.length === 99), 'aucune ligne coupée');
    // la tête est jetée quand l'octet d'avant n'est pas un \n : 262 144 n'est pas un multiple de 100, donc 262 144 - 1 non plus
    assert.ok(t.debut > 500_000 - MAX_TRANCHE, 'la ligne coupée en tête est jetée');
  });

  test('la tête n’est jetée que si l’octet d’avant n’est pas un \\n : sur un début de ligne, la première ligne est gardée entière', () => {
    const f = fichier(Array.from({ length: 50 }, (_, n) => ligne(n)).join('\n') + '\n');
    assert.equal(nombre(tranche(f, { apres: 1000 })!.lignes[0]), 10, 'début de ligne : gardée');
    assert.equal(nombre(tranche(f, { apres: 1050 })!.lignes[0]), 11, 'au milieu d’une ligne : jetée jusqu’au \\n');
    assert.equal(nombre(tranche(f, { apres: 1099 })!.lignes[0]), 11, 'sur le \\n lui-même : le reste de la ligne 10 est vide, jeté');
    const t = tranche(f, { avant: 2000 })!; // finit sur un début de ligne : rien de coupé en queue
    assert.deepEqual([nombre(t.lignes[0]), nombre(t.lignes.at(-1)!), t.debut], [0, 19, 0]);
  });

  test('en remontant par debut, chaque ligne est rendue une fois et une seule, jusqu’à 0', () => {
    const f = fichier(Array.from({ length: 6000 }, (_, n) => ligne(n)).join('\n') + '\n'); // 600 000 octets
    const vues: number[] = [];
    let t = tranche(f)!;
    vues.unshift(...t.lignes.map(nombre));
    for (let i = 0; t.debut > 0; i++) {
      assert.ok(i < 20, 'boucle');
      const d = t.debut;
      t = tranche(f, { avant: d })!;
      assert.ok(t.debut < d);
      vues.unshift(...t.lignes.map(nombre));
    }
    assert.deepEqual(vues, Array.from({ length: 6000 }, (_, n) => n));
  });

  test('une ligne géante au milieu : la remontée progresse toujours, atteint 0, les lignes de part et d’autre une fois chacune', () => {
    const geante = 'G'.repeat(900 * 1024);
    const f = fichier([...Array.from({ length: 30 }, (_, n) => ligne(n)), geante, ...Array.from({ length: 30 }, (_, n) => ligne(100 + n))].join('\n') + '\n');
    const vues: number[] = [];
    let t = tranche(f)!;
    vues.unshift(...t.lignes.filter((l) => l[0] === 'L').map(nombre));
    for (let i = 0; t.debut > 0; i++) {
      assert.ok(i < 20, 'boucle');
      const d = t.debut;
      t = tranche(f, { avant: d })!;
      assert.ok(t.debut < d, `la tranche ${i} ne remonte pas`);
      assert.ok(t.lignes.every((l) => l[0] === 'L'), 'la ligne géante n’est jamais rendue, même en morceaux');
      vues.unshift(...t.lignes.map(nombre));
    }
    assert.deepEqual(vues, [...Array.from({ length: 30 }, (_, n) => n), ...Array.from({ length: 30 }, (_, n) => 100 + n)]);
  });

  test('suivi : apres = fin rend les seules lignes nouvelles ; une ligne pas terminée attend ; un décalage trop grand rend la taille', () => {
    const f = fichier(ligne(1) + '\n' + ligne(2) + '\n');
    const t = tranche(f)!;
    assert.deepEqual(t.lignes.map(nombre), [1, 2]);
    assert.deepEqual(tranche(f, { apres: t.fin })!.lignes, []);
    appendFileSync(f, ligne(3) + '\n' + ligne(4)); // la 4 n'est pas terminée
    const s = tranche(f, { apres: t.fin })!;
    assert.deepEqual(s.lignes.map(nombre), [3]);
    assert.equal(s.fin, t.fin + 100);
    appendFileSync(f, '\n');
    assert.deepEqual(tranche(f, { apres: s.fin })!.lignes.map(nombre), [4]);
    const loin = tranche(f, { apres: 10_000_000 })!;
    assert.deepEqual([loin.lignes, loin.fin], [[], loin.taille]);
    // une ligne en cours d'écriture qui dépasse une tranche : sautée, la lecture avance
    const g = fichier(ligne(1) + '\n' + 'x'.repeat(MAX_TRANCHE + 50));
    const a = tranche(g, { apres: 0 })!;
    assert.deepEqual(a.lignes.map(nombre), [1]);
    const b = tranche(g, { apres: a.fin })!;
    assert.deepEqual([b.lignes, b.fin > a.fin], [[], true]);
  });

  test('fichier vide, fichier absent, avant au début', () => {
    const vide = fichier('');
    assert.deepEqual(tranche(vide), { lignes: [], debut: 0, fin: 0, taille: 0 });
    assert.equal(tranche(join(racine, 'absent.jsonl')), null);
    assert.deepEqual(tranche(fichier(ligne(1) + '\n'), { avant: 100 })!.lignes.map(nombre), [1]);
  });

  test('consigne : la ligne 0 si c’est un message user à contenu texte, sinon rien', () => {
    assert.equal(consigne(fichier(SA.jsonl(SA.conversation()))), 'Relire le module et dire ce qui manque.');
    assert.equal(consigne(fichier(SA.jsonl([SA.texte(1, 'pas une consigne')]))), null);
    assert.equal(consigne(fichier(SA.jsonl([SA.inconnue(1)]))), null);
    assert.equal(consigne(fichier(JSON.stringify(SA.consigne(1, 'sans fin de ligne')))), null);
    assert.equal(consigne(fichier('{pas du json\n')), null);
    assert.equal(consigne(join(racine, 'absent.jsonl')), null);
  });
});

describe('sous-agent lancé par un sous-agent (gc-cockpit#66)', () => {
  // Le parent est lancé par le maire ; son transcript lance l'enfant ; la fin de l'enfant arrive dans le transcript du maire.
  const lignes = (fin = false): Json[] => [
    F.lancementAgent321('tu1', 'Parent', h(10)),
    F.resultatAgent321('tu1', SA.AGENT, 'Parent', h(10, 0, 2)),
    SA.lancerEnfant(h(10, 1), 'tu-e', 'Enfant', { model: 'haiku' }),
    SA.resultatEnfant(h(10, 1, 5), 'tu-e', 'enf1'),
    ...(fin ? [F.finAgent321('enf1', 'tu-e', 'Enfant', h(10, 5))] : []),
  ];

  test('l’enfant paraît, avec son parent, son type et son modèle ; le parent n’a pas de parent', () => {
    const ts = lire(lignes(), { maintenant: h(10, 10), ...A_PART });
    const par = Object.fromEntries(ts.map((t) => [t.id, t]));
    assert.deepEqual([par[SA.AGENT].parent, par['enf1'].parent], [undefined, SA.AGENT]);
    assert.deepEqual([par['enf1'].agent, par['enf1'].modele, par['enf1'].etat, par['enf1'].sortieFichier], ['general-purpose', 'haiku', 'en_cours', F.sortieDe('enf1')]);
  });

  test('la fin de l’enfant, notifiée au maire, le range dans les finis ; un enfant à trois étages garde son parent direct', () => {
    const r = lireFinis(lignes(true), A_PART);
    assert.deepEqual(r.finis.map((t) => [t.id, t.etat, t.parent]), [['enf1', 'finie', SA.AGENT]]);
    const petit = [...lignes(), { ...SA.lancerEnfant(h(10, 2), 'tu-p', 'Petit-enfant'), agentId: 'enf1' }, { ...SA.resultatEnfant(h(10, 2, 5), 'tu-p', 'pe1'), agentId: 'enf1' }];
    assert.equal(lire(petit, { maintenant: h(10, 10), ...A_PART }).find((t) => t.id === 'pe1')?.parent, 'enf1');
  });

  test('la fin de l’enfant lue AVANT son lancement (relevé reconstruit) lui est appliquée à son lancement ; sans parent, elle n’est pas gardée', () => {
    const fin = F.finAgent321('enf1', 'tu-e', 'Enfant', h(10, 5));
    const [lanceParent, resParent, lanceEnfant, resEnfant] = lignes();
    // le maire d'abord (fin de l'enfant incluse), puis le transcript du parent qui lance l'enfant
    const r = lireFinis([lanceParent, resParent, fin, lanceEnfant, resEnfant], A_PART);
    assert.deepEqual(r.finis.map((t) => [t.id, t.etat, t.parent]), [['enf1', 'finie', SA.AGENT]]);
    // une fin inconnue puis une tâche du maire de même identifiant : pas d'effet rétroactif hors des enfants
    const seul = lire([F.finCommande('c1', 'Commande', 0, h(10, 1)), F.lancementBash('b1', 'Commande', 'ls', h(10)), F.resultatBash('b1', 'c1', h(10, 0, 2))], { maintenant: h(10, 10), ...A_PART });
    assert.equal(seul[0].etat, 'en_cours', 'comportement d’avant : seuls les enfants de sous-agent reprennent une fin en attente');
  });

  test('une ligne du maire (sans isSidechain ni agentId) ne donne pas de parent ; un agentId mal formé non plus', () => {
    const l = [F.lancementAgent321('tu1', 'Direct', h(10)), F.resultatAgent321('tu1', 'ag9', 'Direct', h(10, 0, 2))];
    assert.ok(!('parent' in lire(l, { maintenant: h(10, 10), ...A_PART })[0]));
    const mal = [{ ...SA.lancerEnfant(h(10, 1), 'tu-e', 'E'), agentId: '../x' }, SA.resultatEnfant(h(10, 1, 5), 'tu-e', 'enf2')];
    assert.ok(!('parent' in lire(mal, { maintenant: h(10, 10), ...A_PART })[0]));
  });

  test('compterActions verse au relevé les lignes d’Agent du transcript, et seulement celles-là', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'taches-enfant-')), 'agent-x.jsonl');
    writeFileSync(f, SA.jsonl([...SA.conversation(), SA.lancerEnfant(1, 'tu-e', 'Enfant'), SA.resultatEnfant(2, 'tu-e', 'enf1')]));
    const vues: string[] = [];
    const c = nouveauCompteur();
    compterActions(c, f, BUDGET_COMPTE, (l) => vues.push(l));
    assert.equal(vues.length, 2, 'le lancement et son résultat');
    assert.equal(c.n, 4, 'les quatre appels, l’Agent compris');
    rmSync(join(f, '..'), { recursive: true, force: true });
  });
});
