// Tests du suivi des agents (gc-cockpit#40, suivi.ts) : lecture d'avancement.md (absent, mal formé, partiel), des lots
// d'un pack, et du journal d'une session sur une transcription d'exemple. Données inventées.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { Lot } from '../chaines.ts';
import { actif, avancementLots, dernierePhrase, lireAvancement, masquerChemins, MAX_FOND, MAX_POINTS, MAX_TEXTE, mouvementDe, nouveauJournal, nourrirJournal, sessionsDeChaine, vueJournal, type BeadLie, type SessionSuivie, type VueJournal } from '../suivi.ts';

describe('avancement.md', () => {
  it('complet : points cochés ou non, point en cours = le premier non coché, dernière ligne « En ce moment »', () => {
    const a = lireAvancement(['- [x] Lire la consigne', '- [X] Le plan', '- [x] La lecture', '- [ ] Le serveur', '- [ ] Les tests', '- [ ] Le rapport', '- [ ] Le wiki', 'En ce moment : j\'écris le serveur.'].join('\n'));
    assert.ok(a);
    assert.equal(a.points.length, 7);
    assert.equal(a.points.filter((p) => p.fait).length, 3);
    assert.equal(a.courant, 3);
    assert.equal(a.points[a.courant!].texte, 'Le serveur');
    assert.equal(a.enCeMoment, "j'écris le serveur.");
  });
  it('tout fait : plus de point en cours ; la dernière occurrence de « En ce moment » l\'emporte, casse et puce admises', () => {
    const a = lireAvancement('* [x] un\n- en ce moment : ancien\n* [x] deux\n**En ce moment :** je rédige\r\n');
    assert.deepEqual([a?.courant, a?.enCeMoment, a?.points.length], [null, 'je rédige', 2]);
  });
  it('absent, vide, mal formé : null (le cockpit retombe sur le reste)', () => {
    for (const t of ['', '   \n\n', 'du texte sans case', '- [?] case illisible\n- [] vide\n-[x] collé', '# Avancement\n\nrien à cocher', undefined as unknown as string, null as unknown as string]) assert.equal(lireAvancement(t), null, String(t));
    assert.equal(lireAvancement('\u0000\u0001 binaire ]['), null);
  });
  it('partiel : des cases sans « En ce moment », ou l\'inverse', () => {
    assert.deepEqual(lireAvancement('- [ ] seul'), { points: [{ fait: false, texte: 'seul' }], enCeMoment: null, courant: 0 });
    assert.deepEqual(lireAvancement('En ce moment : seulement ça'), { points: [], enCeMoment: 'seulement ça', courant: null });
    assert.equal(lireAvancement('En ce moment :')?.enCeMoment ?? null, null); // vide : rien de reconnu
  });
  it('plafonds : 50 points, 200 caractères, 10 000 lignes sans lenteur', () => {
    const t = Array.from({ length: 10_000 }, (_, i) => `- [${i % 2 ? 'x' : ' '}] point ${i} ${'é'.repeat(300)}`).join('\n') + '\nEn ce moment : ' + 'x'.repeat(500);
    const a = lireAvancement(t)!;
    assert.equal(a.points.length, MAX_POINTS);
    assert.ok(a.points.every((p) => [...p.texte].length <= MAX_TEXTE));
    assert.ok([...a.enCeMoment!].length <= MAX_TEXTE && a.enCeMoment!.endsWith('…'));
  });
});

const lot = (n: number, etat: Lot['etat'], titre = `WI-${n} : lot numéro ${n}`): Lot => ({ id: `ab-lot${n}`, membre: `ab-wi${n}`, titre, etat, agent: null, debut: null, fin: null });
describe('avancement des lots d\'un pack', () => {
  it('2 lots fermés sur 5 : « 2 sur 5 », lot en cours nommé, préfixe WI-n retiré', () => {
    const a = avancementLots({ lots: [lot(1, 'faite'), lot(2, 'faite'), lot(3, 'en_cours'), lot(4, 'a_venir')], total: 5 })!;
    assert.equal(a.points.length, 5);
    assert.equal(a.points.filter((p) => p.fait).length, 2);
    assert.equal(a.points[a.courant!].texte, 'lot numéro 3');
    assert.equal(a.points[4].texte, 'lot 5'); // annoncé par le manifeste, pas encore connu
    assert.equal(a.enCeMoment, null);
  });
  it('sans lot en cours, le prochain ; tout fermé : aucun point en cours ; sans lots : null', () => {
    assert.equal(avancementLots({ lots: [lot(1, 'faite'), lot(2, 'a_venir')], total: 2 })!.courant, 1);
    assert.equal(avancementLots({ lots: [lot(1, 'faite'), lot(2, 'faite', '')], total: 2 })!.courant, null);
    assert.equal(avancementLots({ lots: [lot(1, 'faite'), lot(2, 'echec')], total: 2 })!.courant, 1); // un lot en échec n'est pas fait
    assert.equal(avancementLots({ lots: [], total: 0 }), null);
    assert.equal(avancementLots(undefined), null);
  });
});

const fixtureJournal = readFileSync(join(import.meta.dirname, 'fixtures', 'journal.jsonl'), 'utf8').split('\n');
const nourri = (lignes: string[], j = nouveauJournal()) => {
  nourrirJournal(j, lignes);
  return j;
};
const ligne = (o: Record<string, unknown>) => JSON.stringify({ timestamp: '2026-10-24T08:00:00.000Z', ...o });
const assistant = (...blocs: unknown[]) => ligne({ type: 'assistant', message: { content: blocs } });

describe('journal d\'une session, sur une transcription d\'exemple', () => {
  const v = vueJournal(nourri(fixtureJournal), 42);
  it('dernière phrase de l\'agent : la dernière phrase de son dernier texte', () => {
    assert.equal(v.phrase?.texte, 'Je vérifie la CI avant de conclure.');
    assert.equal(v.phrase?.a, Date.parse('2026-10-24T08:06:00.000Z'));
  });
  it('commande en cours = sa description et l\'heure de son tool_use ; une commande finie n\'y est plus', () => {
    assert.deepEqual(v.commande, { texte: 'Vérifier la CI', depuis: Date.parse('2026-10-24T08:06:20.000Z') });
  });
  it('arrière-plan : deux lancés, un notifié « completed » → un seul ouvert (la notification d\'une requête ne compte pas)', () => {
    assert.deepEqual(v.fond.map((f) => f.texte), ['Simulation longue']);
  });
  it('un outil sans description est nommé par son nom ; les descriptions récentes sont plafonnées à 5', () => {
    assert.deepEqual(v.recentes, ['Construire le paquet', 'Simulation longue', 'Edit', 'Write', 'Vérifier la CI']);
    assert.equal(v.ecrit, 42);
  });
  it('jamais la ligne brute, ni un secret, ni un chemin (la description citait un chemin, la ligne un jeton)', () => {
    const json = JSON.stringify(v);
    for (const jamais of ['SECRET', 'echo ', 'sleep', 'simulation.py', '/home/', '/tmp/', 'gh run', '--token']) assert.ok(!json.includes(jamais), jamais);
    assert.ok(nourri(fixtureJournal).recentes.every((r) => !r.includes('/')));
    assert.ok(!JSON.stringify(vueJournal(nourri(fixtureJournal))).includes('exemple'), 'ni le dossier de travail');
  });
  it('un sous-agent (isSidechain) et une ligne illisible n\'écrasent rien', () => {
    assert.notEqual(v.phrase?.texte, 'Phrase d’un sous-agent, à ignorer.');
  });
  it('incrémental : coupé entre deux lignes, même vue que d\'un bloc ; un arrière-plan lancé dans le 1er morceau et fini dans le 2e est fermé', () => {
    const i = fixtureJournal.findIndex((l) => l.includes('<task-id>bg1</task-id>'));
    const j = nourri(fixtureJournal.slice(0, i));
    assert.deepEqual(vueJournal(j).fond.map((f) => f.texte), ['Simulation longue', 'Construire le paquet']);
    nourrirJournal(j, fixtureJournal.slice(i));
    assert.deepEqual(vueJournal(j, 42), v);
  });
  it('tout est à l\'épreuve du n\'importe quoi : lignes vides, JSON de travers, formes inattendues', () => {
    const j = nourri(['', '{', 'null', '[]', '"x"', ligne({ type: 'assistant', message: 'oups' }), ligne({ type: 'user', message: { content: [null, 3, { type: 'tool_result' }] } }), assistant({ type: 'tool_use' }, { type: 'text', text: 3 }, null)]);
    assert.deepEqual(vueJournal(j), { phrase: null, commande: null, fond: [], recentes: [], ecrit: null });
  });
  it('AskUserQuestion et ExitPlanMode sans résultat ne sont pas une commande en cours', () => {
    const j = nourri([assistant({ type: 'tool_use', id: 'a', name: 'AskUserQuestion', input: { questions: [] } }), assistant({ type: 'tool_use', id: 'b', name: 'ExitPlanMode', input: {} })]);
    assert.equal(vueJournal(j).commande, null);
  });
  it('plusieurs commandes au premier plan : la plus récente ; l\'arrière-plan est plafonné', () => {
    const lignes = [
      assistant({ type: 'tool_use', id: 'a', name: 'Bash', input: { description: 'ancienne' } }),
      ligne({ timestamp: '2026-10-24T08:10:00.000Z', type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b', name: 'Agent', input: { description: 'récente' } }] } }),
    ];
    assert.equal(vueJournal(nourri(lignes)).commande?.texte, 'récente');
    const fond = Array.from({ length: 15 }, (_, k) => [
      assistant({ type: 'tool_use', id: `f${k}`, name: 'Bash', input: { description: `fond ${k}`, run_in_background: true } }),
      ligne({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `f${k}`, content: `Command running in background with ID: bg${k}x. Output` }] } }),
    ]).flat();
    assert.equal(vueJournal(nourri(fond)).fond.length, MAX_FOND);
  });
});

describe('masquer les chemins, dernière phrase', () => {
  it('un chemin absolu ou ~ devient …/dernier-segment ; adresses, mots et fractions restent', () => {
    assert.equal(masquerChemins('voir /home/a/b/c.ts et ~/.config/x/jeton, pas https://h.test/a/b ni and/or ni 1/2 ni /tmp'), 'voir …/c.ts et …/jeton, pas https://h.test/a/b ni and/or ni 1/2 ni /tmp');
    assert.equal(masquerChemins('(/etc/passwd) "/var/log/x.log":'), '(…/passwd) "…/x.log":');
  });
  it('la dernière ligne qui porte des lettres, sans marque de liste ; sa dernière phrase ; 200 caractères', () => {
    assert.equal(dernierePhrase('Un. Deux.\n\n- Trois points. Quatre !\n```\n'), 'Quatre !');
    assert.equal(dernierePhrase('**Fait** : `tests` verts'), 'Fait : tests verts');
    assert.equal(dernierePhrase('   \n```\n'), null);
    assert.ok([...dernierePhrase('x'.repeat(900))!].length <= MAX_TEXTE);
    assert.equal(dernierePhrase('Je lis /home/u/p/consigne.md maintenant.'), 'Je lis …/consigne.md maintenant.');
  });
});

const MIN = 60_000;
const NOW = Date.UTC(2026, 9, 24, 10, 0, 0);
const vide = (o: Partial<VueJournal> = {}): VueJournal => ({ phrase: null, commande: null, fond: [], recentes: [], ecrit: null, ...o });

describe('règle de l\'alerte : ce qui est du mouvement', () => {
  it('une commande de premier plan sans résultat tourne 60 min au plus : 5 min oui, 90 min non', () => {
    assert.equal(actif(vide({ commande: { texte: 'Lancer les tests', depuis: NOW - 5 * MIN } }), NOW), true);
    assert.equal(actif(vide({ commande: { texte: 'Lancer les tests', depuis: NOW - 90 * MIN } }), NOW), false);
  });
  it('une commande d\'arrière-plan tourne jusqu\'à 12 h : 2 h oui, 13 h non', () => {
    assert.equal(actif(vide({ fond: [{ texte: 'Simulation', depuis: NOW - 2 * 60 * MIN }] }), NOW), true);
    assert.equal(actif(vide({ fond: [{ texte: 'Simulation', depuis: NOW - 13 * 60 * MIN }] }), NOW), false);
  });
  it('un AskUserQuestion sans résultat (la session attend le user) n\'est pas du mouvement', () => {
    const j = nouveauJournal();
    nourrirJournal(j, [JSON.stringify({ type: 'assistant', timestamp: new Date(NOW - MIN).toISOString(), message: { content: [{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: {} }] } })]);
    assert.equal(actif(vueJournal(j), NOW), false);
  });
  it('sans journal : pas actif', () => {
    assert.equal(actif(null, NOW), false);
    assert.equal(actif(undefined, NOW), false);
  });
  it('mouvement = le plus récent de l\'actuel, du journal, de la tête de branche et des fichiers ; actif = l\'une des sessions', () => {
    const r = mouvementDe(NOW - 40 * MIN, { journaux: [vide({ ecrit: NOW - 10 * MIN }), null, vide({ commande: { texte: 'x', depuis: NOW - MIN } })], tete: NOW - 5 * MIN, fichier: NOW - 30 * MIN, maintenant: NOW });
    assert.deepEqual(r, { mouvement: NOW - 5 * MIN, actif: true });
    assert.deepEqual(mouvementDe(null, { journaux: [], maintenant: NOW }), { mouvement: null, actif: false });
    assert.deepEqual(mouvementDe(NOW - 40 * MIN, { journaux: [vide({ ecrit: NOW - 20 * MIN })], maintenant: NOW }), { mouvement: NOW - 20 * MIN, actif: false });
  });
});

describe('sessions d\'une chaîne', () => {
  const s = (id: string, o: Partial<SessionSuivie> = {}): SessionSuivie => ({ id, alias: `rig/${id}`, session_name: `${id}-s`, active_bead: '', journal: null, ...o });
  const b = (id: string, o: Partial<BeadLie> = {}): BeadLie => ({ id, status: 'in_progress', metadata: { 'gc.root_bead_id': 'racine' }, ...o });
  const ids = new Set(['racine', 'e1']);
  const sessions = [s('A'), s('B'), s('C'), s('D')];
  const qui = (bs: BeadLie[]) => sessionsDeChaine(ids, bs, sessions).map((x) => x.id);
  it('gc.session_id, assignee (id, nom de session ou alias), bead actif de la session : chacun suffit', () => {
    assert.deepEqual(qui([b('e1', { metadata: { 'gc.root_bead_id': 'racine', 'gc.session_id': 'A' }, assignee: 'rig/nomme' })]), ['A']);
    assert.deepEqual(qui([b('e1', { assignee: 'B' })]), ['B']);
    assert.deepEqual(qui([b('e1', { assignee: 'rig/C' })]), ['C']);
    assert.deepEqual(qui([b('e1', { assignee: 'D-s' })]), ['D']);
    assert.deepEqual(sessionsDeChaine(ids, [], [s('E', { active_bead: 'e1' }), s('F', { active_bead: 'autre' })]).map((x) => x.id), ['E']);
  });
  it('plusieurs sessions (voies de revue) ; un bead d\'une autre chaîne, fermé ou en attente ne compte pas', () => {
    assert.deepEqual(qui([b('e1', { assignee: 'A' }), b('e2', { assignee: 'B' })]), ['A', 'B']);
    assert.deepEqual(qui([b('x', { assignee: 'A', metadata: { 'gc.root_bead_id': 'autre' } }), b('e1', { assignee: 'B', status: 'closed' }), b('e1', { assignee: 'C', status: 'open' })]), []);
  });
  it('un bead de lot (racine do-work) se relie par la racine de la chaîne citée parmi ses ids', () => {
    assert.deepEqual(sessionsDeChaine(new Set(['racine', 'lot1']), [b('step-du-lot', { assignee: 'A', metadata: { 'gc.root_bead_id': 'lot1' } })], sessions).map((x) => x.id), ['A']);
  });
});
