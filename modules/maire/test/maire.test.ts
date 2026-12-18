// Tests du module maire : recettes du cockpit d'origine (fil raw fusionné par uuid, messages
// système repliés, pages et historique, questions ouvertes, crochet d'abord, touches vérifiées
// à l'écran, envoi libre refusé pendant une question, ligne d'enquête = frappe tmux sans « 0 »,
// crochets, suite du transcript bornée, flux muet → reconnexion sans doublon). Gas City et tmux
// sont factices : jamais la session vivante du maire. Lignes calquées sur les vrais appels
// AskUserQuestion du fil (forme, réponses, résultat), textes neutralisés.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it, mock } from 'node:test';
import {
  actionApprobation,
  balises,
  cleLigne,
  dialogueEcran,
  dialogueOuvert,
  LecteurSse,
  inviteTerminal,
  ligneEnquete,
  CROCHET_MS,
  Maire,
  OPTIONS_ENQUETE,
  PAGE,
  saisieVide,
  touchesReponse,
  toursBruts,
  vueQuestion,
  zoneSaisie,
  type ConfigMaire,
  type Json,
  type Tour,
} from '../maire.ts';
import {
  ageTache,
  ajouterCitation,
  citationDepuis,
  CLE_BROUILLON,
  duree,
  ecrireBrouillon,
  envoieAuClavier,
  extrait,
  grouper,
  heure,
  lireBrouillon,
  messageArret,
  planchesCitees,
  rangees,
  reperSansSuperviseur,
  resume,
  texteDetail,
  texteEtat,
  type TacheVue as TacheWeb,
  type Tour as TourFil,
} from '../web/fil.ts';
import { S_MAIRE } from '../identite.ts';
import { idClaude } from '../file.ts';
import { Pieces } from '../pieces.ts';
import type { TacheVue } from '../taches.ts';
import * as F from './fixtures-commandes.ts';
import * as SA from './fixtures-sous-agent.ts';
import * as T from './fixtures-taches.ts';

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-maire-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

const ln = (u: string, genre: string, content: unknown, mid?: string, kw: Json = {}): Json => ({
  uuid: u,
  type: genre,
  timestamp: '2026-10-16T17:40:00Z',
  message: { role: genre, content, ...(mid ? { id: mid } : {}) },
  ...kw,
});
const QS = {
  questions: [
    {
      question: 'Le jalon de demain porte 6 tickets ouverts. Que fait-on ?',
      header: 'Jalon',
      multiSelect: false,
      options: [
        { label: 'Glisser au jalon suivant (Recommandé)', description: 'Les tickets passent au jalon suivant.' },
        { label: 'Garder la date', description: 'Ils apparaîtront en retard.' },
        { label: 'Ticket par ticket', description: 'Une date proposée pour chacun.' },
      ],
    },
    {
      question: 'Impose-t-on une ligne de clôture normalisée ?',
      header: 'Décisions',
      multiSelect: false,
      options: [
        { label: 'Oui (Recommandé)', description: '' },
        { label: 'Non', description: '' },
      ],
    },
  ],
};
const ask = ln('u3', 'assistant', [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: QS }], 'msg_b');
const rep = ln(
  'u4',
  'user',
  [{ type: 'tool_result', tool_use_id: 'toolu_q1', content: 'Your questions have been answered: "Le jalon…"="Glisser".' }],
  undefined,
  { toolUseResult: { answers: { 'Le jalon…': 'Glisser' } } },
);
const base = [
  { uuid: 'u0', type: 'system', subtype: 'compact_boundary' },
  ln('u1', 'user', '<pasted_content id="x1">\ncollé\n</pasted_content> bonjour'),
  ln('u1m', 'user', 'caveat', undefined, { isMeta: true }),
  ln(
    'u2',
    'assistant',
    [
      { type: 'thinking', thinking: '…' },
      { type: 'text', text: 'Je regarde.' },
      { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'git status' } },
    ],
    'msg_a',
  ),
  ln('u2r', 'user', [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'propre' }] }]),
];

// Sortie factice : le journal du sujet `fil` tel que le bus le garderait, et le dernier état.
function sortie() {
  const s = { fil: [] as Tour[], vides: 0, etat: undefined as unknown, journal: [] as string[] };
  return {
    s,
    publier: (v: unknown) => void (s.etat = v),
    ajouter: (...t: Tour[]) => void s.fil.push(...t),
    vider: () => void ((s.fil = []), s.vides++),
    journal: (m: string) => void s.journal.push(m),
  };
}
const config = (o: Partial<ConfigMaire> = {}): ConfigMaire => ({
  api: 'http://127.0.0.1:9',
  city: 'essai',
  modele: 'mayor',
  tmux: '/nulle/part',
  crochets: join(TMP, 'crochets'),
  transcripts: join(TMP, 'projects'),
  ...o,
});
const nouveau = (o: Partial<ConfigMaire> = {}) => {
  const x = sortie();
  const m = new Maire(config(o), x);
  m.reset('s1', 'mayor');
  return { m, x: x.s };
};

describe('fil', () => {
  it('lit un flux text/event-stream par morceaux', () => {
    const l = new LecteurSse();
    const evs = [
      ...l.pousser('id: 1\ndata: {"messages": [\n'),
      ...l.pousser('data: ]}\n\n: commentaire\nevent: act'),
      ...l.pousser('ivity\ndata: {"activity":"idle"}\n\n'),
    ];
    assert.deepEqual(evs[0], { id: '1', data: '{"messages": [\n]}' });
    assert.equal(evs[1].event, 'activity');
  });

  it('replie les messages système et tait le reste', () => {
    const boot = ln('b1', 'user', '\n\n<pasted_content id="ff36">\n[essai] mayor • 2026-10-18T22:44:10\n\n# Mayor\n…');
    const resume = ln('b2', 'user', 'This session is being continued…', undefined, { isCompactSummary: true });
    assert.deepEqual(
      [boot, resume, base[1]].flatMap((x) => toursBruts(x).map((t) => t.sys)),
      ['message de démarrage de Gas City', 'résumé de compaction', null],
    );
    assert.equal(toursBruts(ln('b3', 'user', '[essai] note sans date'))[0].sys, null);
    assert.equal(toursBruts(ln('b4', 'user', '<task-notification> <task-id>x</task-id>'))[0].sys, 'notification de tâche');
    assert.equal(toursBruts(ln('b5', 'assistant', [{ type: 'text', text: '<task-notification>' }], 'm'))[0].sys, null);
  });

  it('fusionne par uuid, suit les questions ouvertes et refermées', () => {
    const { m, x } = nouveau();
    const question = () => m.state.question; // lu par une fonction : l'assertion ne le fige pas
    m.apply({ data: JSON.stringify({ messages: [...base, ask] }) });
    assert.deepEqual(
      m.turns.map((t) => [t.role, t.tool]),
      [
        ['user', false],
        ['assistant', false],
        ['assistant', true],
        ['user', true],
        ['assistant', true],
      ],
    );
    assert.equal(m.turns[0].text, '\ncollé\n bonjour');
    assert.equal(m.turns[2].text, '[Bash] git status');
    assert.equal(m.turns[3].text, '[result] propre');
    assert.deepEqual(
      x.fil.map((t) => t.n),
      [1, 2, 3, 4, 5],
      'poussés au journal',
    );
    const q = m.state.question;
    assert.ok(q && q.id === 'toolu_q1' && q.questions.length === 2 && q.questions[0].options[2].label === 'Ticket par ticket');
    m.apply({ data: JSON.stringify({ messages: [...base, ask] }) }); // reconnexion : le segment rejoué
    assert.equal(m.turns.length, 5);
    assert.equal(x.fil.length, 5, 'aucun doublon poussé');
    m.apply({ data: JSON.stringify({ messages: [rep] }) });
    assert.equal(m.state.question, null);
    assert.equal(m.turns.at(-1)?.n, 6);
    m.apply({ data: JSON.stringify({ messages: [ln('u5', 'assistant', [{ type: 'tool_use', id: 'toolu_q2', name: 'AskUserQuestion', input: QS }], 'msg_c')] }) });
    assert.equal(question()?.id, 'toolu_q2');
    m.apply({ data: JSON.stringify({ messages: [ln('u6', 'assistant', [{ type: 'text', text: 'autre' }], 'msg_d')] }) });
    assert.equal(m.state.question, null, 'le maire est passé à autre chose');
    m.apply({
      data: JSON.stringify({
        messages: [
          ln('u7', 'assistant', [{ type: 'tool_use', id: 'toolu_q3', name: 'AskUserQuestion', input: QS }], 'msg_e'),
          ln('u8', 'user', 'je réponds dans le chat'),
        ],
      }),
    });
    assert.equal(m.state.question, null, 'le user a écrit');
  });

  it('pages : la dernière au journal, puis « charger plus », puis le segment plus ancien', async () => {
    const { m, x } = nouveau();
    m.merge([...base, ask]);
    const vides = x.vides;
    m.merge(Array.from({ length: 250 }, (_, i) => ln(`p${i}`, 'user', `m${i}`)));
    assert.equal(x.vides, vides + 1, 'plus d’une page d’un coup : le journal repart');
    assert.equal(x.fil.length, PAGE);
    assert.equal(x.fil.at(-1)?.text, 'm249');
    const etat = m.etat();
    assert.ok((x.fil[0].n as number) > (etat.lo as number), 'plus à charger');
    m.fetchOlder = async () => [ln('old1', 'user', 'ancien'), ln('u1', 'user', 'déjà vu')];
    const v2 = await m.precedents(x.fil[0].n);
    assert.equal(v2.tours.length, PAGE);
    assert.equal(v2.tours.at(-1)?.n, x.fil[0].n - 1);
    assert.ok(v2.plus);
    const v3 = await m.precedents(1);
    assert.deepEqual(
      v3.tours.map((t) => [t.text, t.n]),
      [['ancien', 0]],
    );
    m.fetchOlder = async () => [];
    assert.deepEqual((await m.precedents(0)).tours, []);
    assert.equal(m.older, false);
  });

  it('compteur des messages du maire et instant du dernier, par époque du fil (#101, D-4, EX-016)', async () => {
    const { m } = nouveau();
    const t = (u: string, h: string) => ({ ...ln(u, 'assistant', [{ type: 'text', text: `réponse ${u}` }], `m${u}`), timestamp: `2026-10-16T${h}Z` });
    assert.deepEqual({ ...m.fil(), e: undefined }, { n: 0, e: undefined, dernier: 0 }, 'avant tout message');
    // Tours de l'utilisateur, appel d'outil, résultat, message système et réponse blanche : aucun n'est un message du maire.
    m.merge([
      ln('c1', 'user', 'bonjour'),
      ln('c2', 'assistant', [{ type: 'tool_use', id: 'tc', name: 'Bash', input: { command: 'ls' } }], 'mc2'),
      ln('c3', 'user', [{ type: 'tool_result', tool_use_id: 'tc', content: 'ok' }]),
      ln('c4', 'user', '<task-notification> <task-id>x</task-id>'),
      ln('c5', 'assistant', [{ type: 'text', text: '   ' }], 'mc5'),
    ]);
    assert.equal(m.fil().n, 0);
    assert.equal(m.fil().dernier, 0);
    // Deux réponses du maire : n = 2, dernier = l'instant de la seconde.
    m.merge([t('r1', '17:40:00'), t('r2', '17:41:07.900')]);
    const f = m.fil();
    assert.equal(f.n, 2);
    assert.equal(f.dernier, Math.floor(Date.parse('2026-10-16T17:41:07.900Z') / 1000));
    // Une ligne déjà vue ne recompte pas ; un message neuf = n + 1.
    m.merge([t('r1', '17:40:00')]);
    assert.equal(m.fil().n, 2);
    m.merge([t('r3', '17:42:00')]);
    assert.equal(m.fil().n, 3);
    assert.equal(m.fil().dernier, Math.floor(Date.parse('2026-10-16T17:42:00Z') / 1000));
    assert.equal(m.fil().e, f.e, 'même époque');
    // « Charger plus » (prepend) ne compte rien et ne touche pas à l'instant.
    const avant = m.fil();
    m.fetchOlder = async () => [{ ...t('v1', '08:00:00') }, ln('v2', 'user', 'ancien')];
    await m.precedents(m.turns[0].n);
    assert.ok(m.turns.some((x) => x.text === 'réponse v1'), 'le tour ancien est bien au fil');
    assert.deepEqual(m.fil(), avant, 'EX-016 : le compteur ne bouge pas au « charger plus »');
    // Horodatage illisible ou absent : l'horloge du serveur.
    const t0 = Math.floor(Date.now() / 1000);
    m.merge([{ ...t('r4', '17:43:00'), timestamp: 'pas une date' }]);
    assert.equal(m.fil().n, 4);
    assert.ok(m.fil().dernier >= t0 && m.fil().dernier <= t0 + 5);
    // Nouvelle époque (le fil est rechargé) : autre `e`, n repart de 0, l'instant reste.
    const dernier = m.fil().dernier;
    m.reset('s2', 'mayor');
    const g = m.fil();
    assert.notEqual(g.e, f.e);
    assert.equal(g.n, 0);
    assert.equal(g.dernier, dernier);
    m.merge([t('r5', '18:00:00')]);
    assert.equal(m.fil().n, 1);
    assert.equal(m.fil().e, g.e);
  });

  it('chargement initial du fil puis un message neuf : n + 1 (#101, précision 5)', () => {
    const { m } = nouveau();
    m.merge([...base, ask]);
    const n0 = m.fil().n;
    assert.equal(n0, 1, 'le tour texte de `base` est la seule réponse visible du maire');
    m.merge([ln('z1', 'assistant', [{ type: 'text', text: 'neuf' }], 'mz1')]);
    assert.equal(m.fil().n, n0 + 1);
    const e = m.fil().e;
    // Le rechargement (viderFil) change l'époque et remet n à 0.
    (m as unknown as { recharger(): void }).recharger();
    assert.equal(m.fil().n, 0);
    assert.notEqual(m.fil().e, e);
  });

  it('approbation et activité', () => {
    const { m } = nouveau();
    m.apply({ event: 'pending', data: JSON.stringify({ request_id: 'r1', kind: 'approval', options: ['A'] }) });
    m.apply({ event: 'pending_cleared', data: '{"request_id": "autre"}' });
    assert.equal(m.state.pending?.request_id, 'r1');
    m.apply({ event: 'pending_cleared', data: '{"request_id": "r1"}' });
    assert.equal(m.state.pending, null);
    m.apply({ event: 'activity', data: '{"activity": "in-turn"}' });
    assert.equal(m.state.activity, 'in-turn');
  });
});

describe('réponses tapées dans tmux', () => {
  const qv = vueQuestion('toolu_q1', QS, null)?.questions ?? [];
  const multi = [{ question: 'Langues ?', header: '', multiSelect: true, options: ['A', 'B', 'C'].map((label) => ({ label, description: '' })) }];
  const ecran =
    '←  ☐ Jalon  ☐ Décisions  ✔ Submit  →\nLe jalon de demain porte 6 tickets\nouverts. Que fait-on ?\n❯ 1. Glisser\nEnter to select · Tab/Arrow keys to navigate';

  it('touches du dialogue de Claude Code', () => {
    assert.deepEqual(touchesReponse(qv, [{ option: 1 }, { option: 2 }]), [
      ['-l', '1'],
      ['-l', '2'],
    ]);
    assert.deepEqual(touchesReponse(qv, [{ text: 'Mardi,\nplutôt' }, { option: 1 }]), [['-l', '4'], ['-l', 'Mardi, plutôt'], ['Enter'], ['-l', '1']]);
    assert.deepEqual(touchesReponse(multi, [{ options: [3, 1] }]), [['-l', '1'], ['-l', '3'], ['Down'], ['Down'], ['Down'], ['Down'], ['Enter']]);
    for (const mauvais of [[{ option: 1 }], [{ option: 4 }, { option: 1 }], [{ text: ' ' }, { option: 1 }], [{ options: [1] }, { option: 1 }], 'x']) {
      assert.throws(() => touchesReponse(qv, mauvais), Error, JSON.stringify(mauvais));
    }
    for (const mauvais of [[{ text: 'libre' }], [{ options: [1, 1] }], [{ options: [4] }]]) {
      assert.throws(() => touchesReponse(multi, mauvais), Error, JSON.stringify(mauvais));
    }
    assert.ok(dialogueOuvert(ecran, qv[0].question));
    assert.ok(!dialogueOuvert(ecran.replace('Enter to select', ''), qv[0].question));
    assert.ok(!dialogueOuvert(ecran, 'Une autre question ?'));
  });

  // Écran du maire = ecrans[nombre de touches déjà reçues].
  class FauxTmux extends Maire {
    envoye: string[][] = [];
    ecrans: string[];
    constructor(ecrans: string[]) {
      super(config(), sortie());
      this.ecrans = ecrans;
      this.reset('s1', 'mayor');
      this.merge([...base, ask]);
    }
    override async tmux(args: string[]): Promise<string> {
      if (args[0] === 'send-keys') {
        this.envoye.push(args.slice(1));
        return '';
      }
      return this.ecrans[Math.min(this.envoye.length, this.ecrans.length - 1)];
    }
  }
  const rep2 = [{ option: 1 }, { option: 2 }];

  it('chaque touche après que l’écran a bougé, revue validée, question retirée du panneau', async () => {
    const f = new FauxTmux([
      ecran,
      ecran.replace('Le jalon de demain', 'Impose-t-on'),
      'Review your answers\nReady to submit your answers?\n❯ 1. Submit answers',
      '● User answered',
    ]);
    const t0 = Date.now();
    // Une attente fixe coûterait `attente` (10 s) par touche : la borne de 5 s laisse de la marge à un nœud lent sans la perdre.
    assert.deepEqual(await f.repondre('toolu_q1', rep2, 10_000), { ok: true });
    assert.ok(Date.now() - t0 < 5000, 'l’écran bouge à chaque touche : aucune attente fixe');
    assert.deepEqual(f.envoye, [
      ['-l', '1'],
      ['-l', '2'],
      ['-l', '1'],
    ]);
    assert.equal(f.etat().question, null, 'répondue ici : retirée du panneau sans attendre le fil');
  });

  it('409 si la question a changé ou si son dialogue n’est pas à l’écran ; envoi libre refusé ; rien tapé', async () => {
    const f = new FauxTmux([ecran]);
    await assert.rejects(f.repondre('autre', []), /^Error: 409/);
    await assert.rejects(f.envoyer('test'), /^Error: 409 question ouverte/);
    assert.deepEqual(f.envoye, []);
    const f2 = new FauxTmux(['❯ prompt vide']);
    await assert.rejects(f2.repondre('toolu_q1', rep2), /^Error: 409 dialogue introuvable/);
    assert.deepEqual(f2.envoye, [], 'rien n’est tapé si le dialogue n’est pas à l’écran');
    await assert.rejects(f2.repondre('toolu_q1', [{ option: 9 }, { option: 2 }]), /^Error: 400/);
  });

  it('502 si l’écran reste figé', async () => {
    const f3 = new FauxTmux([ecran]); // dialogue figé : touches perdues
    await assert.rejects(f3.repondre('toolu_q1', rep2, 20), /^Error: 502/);
  });
});

// Gas City factice : sessions, approbations, flux raw (segments rejoués), submit enregistré.
// `sessions` est relu à chaque requête ; `/sessions` sans filtre répond après `lentMs` (sessions en pods sondées une à une),
// `/sessions?template=…` et `/session/<id>` aussitôt, comme Gas City qui filtre avant de sonder.
async function fauxGasCity(segment: () => Json[], sessions: () => Json[] = () => [{ id: 's1', template: 'mayor', running: true, session_name: 'maire-essai' }], lentMs = 0) {
  const recu: { chemin: string; corps: Json }[] = [];
  const flux: ServerResponse[] = [];
  let connexions = 0;
  let listes = 0;
  const reglage: { pending: Json | null; refus: { code: number; corps: string } | null } = { pending: null, refus: null };
  const srv = createServer((req, r) => {
    const u = req.url ?? '';
    const [chemin, requete = ''] = u.split('?');
    if (chemin.endsWith('/sessions')) {
      listes++;
      const modele = new URLSearchParams(requete).get('template');
      if (modele !== null) return r.end(JSON.stringify({ items: sessions().filter((x) => x.template === modele) }));
      setTimeout(() => r.end(JSON.stringify({ items: sessions() })), lentMs).unref();
      return;
    }
    const une = /\/session\/([^/?]+)$/.exec(u);
    if (une && req.method === 'GET') {
      const s = sessions().find((x) => x.id === decodeURIComponent(une[1]));
      return s ? r.end(JSON.stringify(s)) : r.writeHead(404).end('{}');
    }
    if (u.endsWith('/pending')) return r.end(JSON.stringify({ pending: reglage.pending }));
    if (u.includes('/stream?format=raw')) {
      connexions++;
      r.writeHead(200, { 'content-type': 'text/event-stream' });
      r.write(`event: message\ndata: ${JSON.stringify({ messages: segment() })}\n\n`);
      flux.push(r);
      return;
    }
    if (req.method === 'POST') {
      let b = '';
      req.on('data', (d) => (b += d));
      req.on('end', () => {
        recu.push({ chemin: u, corps: JSON.parse(b) as Json });
        if (reglage.refus) return r.writeHead(reglage.refus.code).end(reglage.refus.corps);
        r.writeHead(202).end('{"status":"accepted"}');
      });
      return;
    }
    r.writeHead(404).end('{}');
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return {
    api: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`,
    recu,
    reglage,
    connexions: () => connexions,
    listes: () => listes,
    pousser: (m: Json) => flux.at(-1)?.write(`data: ${JSON.stringify({ messages: [m] })}\n\n`),
    fermer: () => {
      for (const f of flux) f.destroy();
      srv.close();
    },
  };
}

describe('envoi et enquête de Claude Code', () => {
  // Terminal du maire : la saisie porte le collage jusqu'à Entrée (sauf `perd`).
  class FauxSaisie extends Maire {
    envoye: string[][] = [];
    zone = '';
    tampon = '';
    ecran: string | null;
    perd: boolean;
    constructor(ecran: string | null, api: string, perd = false) {
      super(config({ api }), sortie());
      this.ecran = ecran;
      this.perd = perd;
      this.reset('s1', 'mayor');
    }
    override async tmux(args: string[], stdin?: string): Promise<string> {
      if (args[0] === 'capture-pane') {
        if (this.ecran === null) throw new Error('tmux capture-pane : no server');
        return `${this.ecran}\n───\n❯ ${this.zone}\n───\n  ⏵⏵ bypass permissions on`;
      }
      this.envoye.push([...args, ...(stdin ? [stdin] : [])]);
      if (args[0] === 'paste-buffer') this.zone = this.tampon;
      else if (args[0] === 'load-buffer') this.tampon = stdin ?? '';
      else if (args[0] === 'send-keys' && args[1] === 'Enter' && !this.perd) this.zone = '';
      return '';
    }
  }
  const msg = '[Planche demo « Démo » · point « barre B »] la barre';
  const ligne = '● ' + OPTIONS_ENQUETE.join('    ');

  const DIALOGUE = 'Bash command\n  rm -rf $X\nDangerous rm operation on possibly-empty variable path\nDo you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel';

  it('autorisation vue par Gas City : 409 expliqué, pending relu, le texte ne vaut pas réponse', async () => {
    const gc = await fauxGasCity(() => []);
    try {
      const s = new FauxSaisie('', gc.api);
      gc.reglage.refus = { code: 409, corps: JSON.stringify({ title: 'Conflict', detail: 'session has a pending interaction' }) };
      gc.reglage.pending = { request_id: 'r1', options: ['approve', 'deny'] };
      await assert.rejects(s.envoyer('oui'), /^Error: 409 une autorisation attend ta réponse : réponds avec les boutons/);
      assert.equal(s.state.pending?.request_id, 'r1', 'le panneau reçoit les boutons');
      assert.equal(gc.recu.filter((r) => r.chemin.endsWith('/respond')).length, 0, 'jamais d’approbation par le texte');
      gc.reglage.pending = null;
      await s.majInvite();
      assert.equal(s.state.pending, null, 'une approbation close sans événement du flux ne reste pas affichée');
      gc.reglage.pending = { request_id: 'r2', options: [] };
      await assert.rejects(s.envoyer('oui'), /^Error: 409 une autorisation attend ta réponse : réponds dans le terminal/);
    } finally {
      gc.fermer();
    }
  });


  it('approbation : le libellé du bouton part en action de Gas City ; libellé inconnu refusé sans envoi (#82)', async () => {
    for (const [libelle, action] of [
      ['Yes', 'approve'],
      ['Yes, and don’t ask again for: npm test', 'approve_always'],
      ['Yes, and always allow access to /tmp/demo  from this project', 'approve_always'],
      ['Yes, and don\'t ask again for edits this session', 'approve_accept_edits'],
      ['No', 'deny'],
      ['No, and tell Claude what to do differently (esc)', 'deny'],
      ['deny', 'deny'],
      ['Not sure', null],
      ['Yes please', null],
    ] as const)
      assert.equal(actionApprobation(libelle), action, libelle);
    const gc = await fauxGasCity(() => []);
    try {
      const s = new FauxSaisie('', gc.api);
      await s.approuver({ action: 'Yes', text: 'Yes', request_id: 'r1' });
      assert.deepEqual(gc.recu.pop(), { chemin: '/v0/city/essai/session/s1/respond', corps: { action: 'approve', text: 'Yes', request_id: 'r1' } });
      await assert.rejects(s.approuver({ action: 'Peut-être', request_id: 'r1' }), /^Error: 400 réponse non reconnue/);
      assert.deepEqual(gc.recu, [], 'rien ne part pour un libellé inconnu');
    } finally {
      gc.fermer();
    }
  });
  it('invite à l’écran inconnue de pending : rien n’est tapé ni soumis, le panneau l’annonce', async () => {
    const gc = await fauxGasCity(() => []);
    try {
      assert.equal(inviteTerminal(`│ Do you want to proceed? │\n│ ❯ 1. Yes │\n│   2. No │`), 'Do you want to proceed?');
      assert.equal(inviteTerminal(`Do you want to proceed?\n❯ 1. Yes\n${'suite du fil\n'.repeat(12)}`), null, 'dans le fil, plus au bas de l’écran');
      assert.equal(inviteTerminal('Do you want to proceed?\n❯ réponse'), null);
      const s = new FauxSaisie(DIALOGUE, gc.api);
      await assert.rejects(s.envoyer('oui'), /^Error: 409 le terminal du maire attend une réponse \(« Do you want to proceed\? »\)/);
      assert.deepEqual(gc.recu, []);
      assert.deepEqual(s.envoye, [], 'Entrée y choisirait « 1. Yes »');
      await s.majInvite();
      assert.equal(s.etat().invite, 'Do you want to proceed?');
      s.ecran = '✻ fini';
      await s.majInvite();
      assert.equal(s.etat().invite, null);
    } finally {
      gc.fermer();
    }
  });

  it('message livré mais activité non observée : pas d’échec ; une autre erreur reste une erreur', async () => {
    const gc = await fauxGasCity(() => []);
    try {
      const s = new FauxSaisie('', gc.api);
      gc.reglage.refus = { code: 500, corps: JSON.stringify({ detail: 'sending message to session: nudge: submit Enter delivered and composer drained but busy state was never observed: session "mayor"' }) };
      assert.deepEqual(await s.envoyer('bonjour'), { status: 'accepted', via: 'nudge' });
      gc.reglage.refus = { code: 500, corps: 'submit_failed: autre chose' };
      await assert.rejects(s.envoyer('bonjour'), /^Error: 500 submit_failed/);
    } finally {
      gc.fermer();
    }
  });

  it('ligne d’enquête à l’écran : collée dans tmux, jamais de « 0 », rien par Gas City ; sinon Gas City', async () => {
    const gc = await fauxGasCity(() => []);
    try {
      for (const ecran of [`✻ Brewed for 9s\n${ligne}`, `❯ réponds par cette ligne\n${ligne}\n✻ done`]) {
        assert.ok(ligneEnquete(ecran));
        const s = new FauxSaisie(ecran, gc.api);
        assert.deepEqual(await s.envoyer(msg), { status: 'accepted', via: 'tmux' });
        assert.deepEqual(gc.recu, [], 'ligne d’enquête : rien par Gas City');
        assert.deepEqual(
          s.envoye.map((k) => k[0]),
          ['load-buffer', 'paste-buffer', 'send-keys'],
        );
        assert.equal(s.envoye[0].at(-1), msg);
        assert.ok(s.envoye[1].includes('-p'));
        assert.deepEqual(s.envoye[2], ['send-keys', 'Enter']);
        assert.ok(!s.envoye.some((k) => k.slice(1).includes('0')), 'jamais de « 0 » tapé');
      }
      const perdu = new FauxSaisie(ligne, gc.api, true);
      const t0 = Date.now();
      await assert.rejects(perdu.taper(msg, 200), /^Error: 502/, 'texte resté dans la saisie : erreur, pas de perte muette');
      assert.deepEqual(
        perdu.envoye.filter((k) => k[0] === 'send-keys'),
        [
          ['send-keys', 'Enter'],
          ['send-keys', 'Enter'],
        ],
        'une seule relance d’Entrée',
      );
      assert.ok(Date.now() - t0 < 10_000, 'garde-fou : la relance est unique, aucune boucle'); // ~400 ms attendues (200 ms par Entrée)
      for (const ecran of ['✻ Brewed for 9s\n● Fait.', '● 1: Bad seulement', null]) {
        const s = new FauxSaisie(ecran, gc.api); // sans la ligne, ou tmux muet
        assert.deepEqual(await s.envoyer(msg), { status: 'accepted' });
        assert.deepEqual(gc.recu.pop(), { chemin: '/v0/city/essai/session/s1/submit', corps: { message: msg } });
        assert.deepEqual(s.envoye, [], 'voie Gas City : rien tapé par le cockpit');
      }
      const s = new FauxSaisie(null, gc.api);
      await assert.rejects(s.envoyer(' '), /^Error: 400/);
      await assert.rejects(s.approuver({ action: '' }), /^Error: 400/);
      assert.deepEqual(await s.approuver({ action: 'approve', request_id: 'r1' }), { status: 'accepted' });
      assert.deepEqual(gc.recu.pop(), { chemin: '/v0/city/essai/session/s1/respond', corps: { action: 'approve', request_id: 'r1' } });
    } finally {
      gc.fermer();
    }
  });

  // #127 : une pause de la boucle d'événements qui saute à la fois la mi-délai et l'échéance ne supprime pas la relance d'Entrée.
  // L'horloge (`Date`) est injectée : la première capture qui suit l'Entrée la fait passer au-delà de l'échéance, sans attente réelle.
  it('relance d’Entrée jamais sautée quand mi-délai et échéance passent dans le même tour (horloge injectée)', async () => {
    const ATTENTE = 200;
    class PauseApresEntree extends FauxSaisie {
      prise: boolean; // la relance d'Entrée vide la saisie
      passee = false;
      constructor(prise: boolean) {
        super(ligne, 'http://127.0.0.1:9', true);
        this.prise = prise;
      }
      entrees = () => this.envoye.filter((k) => k[0] === 'send-keys' && k[1] === 'Enter').length;
      override async tmux(args: string[], stdin?: string): Promise<string> {
        if (args[0] === 'capture-pane' && this.entrees() > 0 && !this.passee) {
          this.passee = true;
          mock.timers.tick(ATTENTE + 1);
        }
        const rendu = await super.tmux(args, stdin);
        if (this.prise && this.entrees() === 2) this.zone = '';
        return rendu;
      }
    }
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    try {
      const perdue = new PauseApresEntree(false);
      await assert.rejects(perdue.taper(msg, ATTENTE), /^Error: 502/, 'Entrée toujours perdue : erreur, pas de perte muette');
      assert.equal(perdue.entrees(), 2, 'la relance a eu lieu malgré le tour qui saute mi-délai et échéance');
      const prise = new PauseApresEntree(true);
      assert.deepEqual(await prise.taper(msg, ATTENTE), { status: 'accepted', via: 'tmux' }, 'relance prise : accepté, jamais un faux 502 qui pousserait à renvoyer');
      assert.equal(prise.entrees(), 2);
    } finally {
      mock.timers.reset();
    }
  });
});

const textes = (m: Maire) => m.turns.map((t) => t.text);

describe('crochets et veille', () => {
  const home = join(TMP, 'home');
  const crochets = join(home, '.cache', 'gc-cockpit', 'crochets');
  mkdirSync(home, { recursive: true });
  const lancerCrochet = (fichier: string, entree: string, gabarit = 'mayor') => {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'crochets', fichier)], {
      input: entree,
      env: { HOME: home, PATH: process.env['PATH'] ?? '', GC_TEMPLATE: gabarit, GC_SESSION_ID: 's9' },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, '');
    return Date.now() - t0;
  };
  const question = (evenement: string, id: string, gabarit?: string, brut?: string) =>
    lancerCrochet(
      'question.mjs',
      brut ?? JSON.stringify({ hook_event_name: evenement, tool_name: 'AskUserQuestion', tool_use_id: id, tool_input: QS, session_id: 'c1' }),
      gabarit,
    );
  const etat = (evenement: string, kw: Json = {}, gabarit?: string, brut?: string) =>
    lancerCrochet('etat.mjs', brut ?? JSON.stringify({ hook_event_name: evenement, session_id: 'c1', transcript_path: '/x/t.jsonl', ...kw }), gabarit);

  it('crochet de question : posé au PreToolUse (600), retiré au PostToolUse, muet hors session et sur entrée illisible', () => {
    const fq = join(crochets, 'question-s9.json');
    const x = sortie();
    const h = new Maire(config({ crochets }), x);
    h.reset('s9', 'mayor');
    question('PreToolUse', 'toolu_h1', 'autre/claude');
    assert.ok(!existsSync(fq), 'hors session du maire : rien');
    question('PreToolUse', 'toolu_h1');
    assert.equal(statSync(fq).mode & 0o777, 0o600);
    const q = h.question();
    assert.ok(q && q.id === 'toolu_h1' && q.questions[0].options[2].label === 'Ticket par ticket');
    question('PostToolUse', 'toolu_autre');
    assert.ok(existsSync(fq), 'autre appel : fichier gardé');
    h.merge([
      ln('h1', 'assistant', [{ type: 'tool_use', id: 'toolu_h1', name: 'AskUserQuestion', input: QS }], 'm1'),
      ln('h2', 'user', [{ type: 'tool_result', tool_use_id: 'toolu_h1', content: 'ok' }]),
    ]);
    assert.equal(h.question(), null, 'refermée dans le fil : le fichier resté n’y fait rien');
    question('PostToolUse', 'toolu_h1');
    assert.ok(!existsSync(fq));
    for (const mauvais of ['', 'pas du json', '[1]']) question('PreToolUse', 'x', undefined, mauvais);
    assert.deepEqual(readdirSync(crochets), []);
  });

  it('question du crochet jamais vue au fil : ouverte le temps du délai, puis ignorée (journalisée une fois) et l’envoi repasse', async () => {
    const d = join(TMP, 'crochets-orphelins');
    mkdirSync(d, { recursive: true });
    const poser = (id: string, age: number) =>
      writeFileSync(join(d, 'question-s9.json'), JSON.stringify({ sid: 's9', id, input: QS, ts: new Date(Date.now() - age).toISOString() }));
    const x = sortie();
    const h = new Maire(config({ crochets: d }), x);
    h.reset('s9', 'mayor');
    poser('toolu_o1', CROCHET_MS + 1000);
    assert.equal(h.question()?.id, 'toolu_o1', 'fil pas encore lu : le fichier fait foi');
    h.merge([ln('o0', 'assistant', [{ type: 'text', text: 'bonjour' }], 'm0')]);
    assert.equal(h.question(), null, 'fil lu, id jamais vu, délai passé : ignorée');
    assert.equal(h.question(), null);
    assert.deepEqual(
      x.s.journal.filter((l) => l.includes('toolu_o1')),
      ['question du crochet toolu_o1 jamais vue au fil : ignorée'],
    );
    await assert.rejects(h.envoyer(''), /^Error: 400/, 'plus de 409 : l’envoi passe la garde de la question');
    poser('toolu_o2', 0);
    assert.equal(h.question()?.id, 'toolu_o2', 'fichier frais : dialogue en cours d’affichage');
    await assert.rejects(h.envoyer(''), /^Error: 409 question ouverte/);
    poser('toolu_o3', CROCHET_MS + 1000);
    h.merge([ln('o3', 'assistant', [{ type: 'tool_use', id: 'toolu_o3', name: 'AskUserQuestion', input: QS }], 'm3')]);
    assert.equal(h.question()?.id, 'toolu_o3', 'vue au fil et toujours ouverte : gardée passé le délai');
    h.merge([ln('o4', 'user', [{ type: 'tool_result', tool_use_id: 'toolu_o3', content: 'ok' }])]);
    assert.equal(h.question(), null, 'vue puis refermée : reste fermée');
  });

  it('crochet d’état : un fichier par session, mis à jour à chaque événement', () => {
    const fe = join(crochets, 'etat-s9.json');
    const lis = () => JSON.parse(readFileSync(fe, 'utf8')) as Json;
    etat('UserPromptSubmit', {}, 'autre/claude');
    assert.ok(!existsSync(fe), 'hors session du maire : rien');
    // Garde-fou de blocage seulement (ce n'est plus une mesure de performance) : l'état est jugé par les assertions ci-dessous ;
    // un crochet bloqué est tué par le `timeout` de 10 s de `spawnSync`, laissant l'état non écrit.
    const duree = etat('UserPromptSubmit');
    const e1 = lis();
    assert.ok(e1.etat === 'travail' && e1.depuis && e1.transcript === '/x/t.jsonl');
    assert.equal(statSync(fe).mode & 0o777, 0o600);
    etat('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'git   status\n -sb' } });
    const e2 = lis();
    assert.equal(e2.outil, '[Bash] git status -sb');
    assert.ok(e2.outil_ts && e2.depuis === e1.depuis);
    etat('PostToolUse', { tool_name: 'Bash' });
    assert.ok(lis().outil === null && lis().etat === 'travail');
    etat('Notification', { message: 'Claude needs your permission' });
    assert.ok(lis().etat === 'notification' && String(lis().message).startsWith('Claude needs'));
    etat('Stop');
    assert.ok(lis().etat === 'attente' && lis().depuis === null && lis().evenement === 'Stop');
    for (const mauvais of ['', 'pas du json', '[1]']) etat('PreToolUse', {}, undefined, mauvais);
    assert.equal(lis().etat, 'attente', 'entrée illisible : état intact');
    assert.ok(duree < 10_000, `crochet bloqué (${duree} ms)`);
  });

  it('veille : l’état du crochet, puis la suite du transcript qu’il désigne, bornée au dossier des transcripts', () => {
    const transcripts = join(home, '.claude', 'projects');
    mkdirSync(join(transcripts, 'p'), { recursive: true });
    const tp = join(transcripts, 'p', 't.jsonl');
    writeFileSync(tp, JSON.stringify(ln('t0', 'user', 'avant')) + '\n');
    const x = sortie();
    const w = new Maire(config({ crochets, transcripts }), x);
    w.reset('s9', 'mayor');
    const fe = join(crochets, 'etat-s9.json');
    const st0 = JSON.parse(readFileSync(fe, 'utf8')) as Json;
    writeFileSync(fe, JSON.stringify({ ...st0, transcript: tp }));
    w.pollFiles();
    const lv = w.etat().live as Json;
    assert.ok(lv.etat === 'attente' && !('transcript' in lv));
    assert.deepEqual(textes(w), ['avant'], 'premier passage : la fin du fichier est chargée (plus besoin du flux de Gas City)');
    assert.equal(w.source, 'fichier');
    const coupee = JSON.stringify(ln('t2', 'user', 'coupée'));
    appendFileSync(tp, JSON.stringify(ln('t1', 'assistant', [{ type: 'text', text: 'suite' }], 'mt')) + '\n' + coupee.slice(0, 20));
    w.pollFiles();
    assert.deepEqual(
      textes(w),
      ['avant', 'suite'],
    );
    appendFileSync(tp, coupee.slice(20) + '\n');
    w.pollFiles();
    assert.deepEqual(
      textes(w),
      ['avant', 'suite', 'coupée'],
    );
    w.merge([ln('t1', 'assistant', [{ type: 'text', text: 'suite' }], 'mt')]);
    assert.equal(w.turns.length, 3, 'le flux de Gas City rejoue : doublon absorbé');
    const ailleurs = join(home, 'ailleurs.jsonl');
    writeFileSync(ailleurs, '');
    writeFileSync(fe, JSON.stringify({ ...st0, transcript: ailleurs }));
    w.pollFiles();
    appendFileSync(ailleurs, JSON.stringify(ln('t3', 'user', 'hors du dossier')) + '\n');
    w.pollFiles();
    assert.equal(w.turns.length, 3, 'transcript hors du dossier des transcripts : jamais lu');
  });

  it('gros retard du transcript : le fil est rechargé depuis la fin du fichier', () => {
    const transcripts = join(home, '.claude', 'projects');
    const tp = join(transcripts, 'p', 'gros.jsonl');
    writeFileSync(tp, '');
    const w = new Maire(config({ crochets, transcripts }), sortie());
    w.reset('s9', 'mayor');
    const fe = join(crochets, 'etat-s9.json');
    writeFileSync(fe, JSON.stringify({ etat: 'travail', transcript: tp }));
    w.pollFiles();
    appendFileSync(tp, JSON.stringify(ln('g0', 'user', 'avant')) + '\n');
    w.pollFiles();
    assert.deepEqual(textes(w), ['avant']);
    const e0 = w.cle;
    const gros = Array.from({ length: 8500 }, (_, i) => JSON.stringify(ln(`g${i}`, 'user', 'x'.repeat(1000))) + '\n').join('');
    assert.ok(gros.length > 8 << 20);
    appendFileSync(tp, gros);
    w.pollFiles();
    assert.notEqual(w.cle, e0, 'plus de 8 Mo de retard : nouvelle époque, fil rechargé depuis la fin');
    assert.ok(w.turns.length > 100 && w.turns.length < 400 && !textes(w).includes('avant'), `${w.turns.length} tours`);
    assert.equal(w.etat().live && (w.etat().live as Json).etat, 'travail', 'le crochet reste lu pendant le rechargement');
    appendFileSync(tp, JSON.stringify(ln('g2', 'user', 'après')) + '\n');
    w.pollFiles();
    assert.equal(w.turns.at(-1)?.text, 'après');
  });
});

describe('flux de Gas City', () => {
  it('silence plus long que le délai : reconnexion journalisée, segment rejoué sans doublon', async () => {
    let segment = [ln('f1', 'user', 'un'), ln('f2', 'assistant', [{ type: 'text', text: 'deux' }], 'm')];
    const gc = await fauxGasCity(() => segment);
    const x = sortie();
    const m = new Maire(config({ api: gc.api }), x);
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    try {
      const attendre = async (ok: () => boolean, ms = 5000) => {
        const t = Date.now() + ms;
        while (!ok()) {
          if (Date.now() > t) throw new Error(`attente vaine ; journal : ${x.s.journal.join(' | ')}`);
          await new Promise((r) => setTimeout(r, 20));
        }
      };
      await attendre(() => m.turns.length === 2);
      segment = [...segment, ln('f3', 'user', 'trois'), ln('f4', 'user', 'quatre')]; // lu à la prochaine connexion seulement
      m.fluxMs = 300; // 40 s en service : deux battements de Gas City manqués ; posé après le premier flux, le silence ne court qu'à partir de f3
      gc.pousser(ln('f3', 'user', 'trois'));
      await attendre(() => m.turns.length === 3);
      await attendre(() => gc.connexions() >= 2 && m.turns.length === 4);
      assert.ok(x.s.journal.some((j) => j.startsWith('reconnexion (flux muet')), x.s.journal.join(' | '));
      assert.deepEqual(
        m.turns.map((t) => t.text),
        ['un', 'deux', 'trois', 'quatre'],
        'aucun doublon',
      );
      assert.deepEqual(
        x.s.fil.map((t) => t.text),
        ['un', 'deux', 'trois', 'quatre'],
      );
      assert.equal(m.state.sid, 's1');
    } finally {
      arret.abort();
      gc.fermer();
      await marche;
    }
  });

  // Attente d'un état observé, bornée (jamais un délai fixe).
  const attendre = async (ok: () => boolean, journal: string[], ms = 5000) => {
    const t = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > t) throw new Error(`attente vaine ; journal : ${journal.join(' | ')}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };

  it('reconnexion : la session suivie relue seule, sans attendre la liste lente des sessions', async () => {
    const gc = await fauxGasCity(() => [], undefined, 8000); // liste lente : lue deux fois en plus, la borne de 6 s serait dépassée
    const x = sortie();
    const m = new Maire(config({ api: gc.api }), x);
    m.fluxMs = 200;
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    try {
      await attendre(() => gc.connexions() >= 1, x.s.journal);
      const t0 = Date.now();
      await attendre(() => gc.connexions() >= 3, x.s.journal);
      assert.equal(gc.listes(), 1, 'la liste n’est lue qu’au premier branchement');
      assert.ok(Date.now() - t0 < 6000, `deux reconnexions en ${Date.now() - t0} ms`);
      assert.equal(m.state.sid, 's1');
    } finally {
      arret.abort();
      gc.fermer();
      await marche;
    }
  });

  it('premier branchement : la liste filtrée par modèle, sans attendre la liste complète qui ne répond plus', async () => {
    const gc = await fauxGasCity(() => [], () => [{ id: 'w1', template: 'worker', running: true }, { id: 's1', template: 'mayor', running: true, session_name: 'maire-essai' }], 60_000);
    const x = sortie();
    const m = new Maire(config({ api: gc.api }), x);
    m.fluxMs = 200;
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    try {
      await attendre(() => gc.connexions() >= 1, x.s.journal, 10_000); // sous les 60 s de la liste complète, qui ne doit pas être attendue
      assert.equal(m.state.sid, 's1');
    } finally {
      arret.abort();
      gc.fermer();
      await marche;
    }
  });

  it('session suivie arrêtée puis disparue : la liste relue, le module suit la nouvelle session du maire', async () => {
    const maire = (id: string, running = true) => ({ id, template: 'mayor', running, session_name: `maire-${id}` });
    let sessions: Json[] = [maire('s1')];
    const gc = await fauxGasCity(() => [], () => sessions);
    const x = sortie();
    const m = new Maire(config({ api: gc.api }), x);
    m.fluxMs = 200;
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    try {
      await attendre(() => gc.connexions() >= 1 && m.state.sid === 's1', x.s.journal);
      sessions = [maire('s1', false), maire('s2')]; // redémarrage : l'ancienne ne tourne plus
      await attendre(() => m.state.sid === 's2', x.s.journal);
      // #113 — prouvait : l'API prend le relais et donne la cible (`maire-s2`), sans serveur tmux. Prouve : l'API donne la session (`sid`),
      // jamais une cible que tmux ne connaît pas (ici aucun serveur tmux : pas de cible, l'état « terminal » le dit).
      assert.equal(m.state.tmux, null);
      assert.equal(m.state.terminal, 'aucune-session');
      sessions = [maire('s3')]; // l'ancienne a disparu (404)
      await attendre(() => m.state.sid === 's3', x.s.journal);
      assert.equal(m.state.tmux, null);
      assert.equal(gc.listes(), 3);
    } finally {
      arret.abort();
      gc.fermer();
      await marche;
    }
  });
});

describe('fil du navigateur (web/fil.ts)', () => {
  const at = (s: number) => new Date(Date.UTC(2026, 9, 21, 3, 0, 0) + s * 1000).toISOString();
  // Tours tels que maire.ts les produit : appel (outil) puis résultat (res), horodatés.
  const appel = (n: number, nom: string, input: Json, s: number): TourFil => ({
    n,
    ...(toursBruts({ type: 'assistant', timestamp: at(s), message: { content: [{ type: 'tool_use', id: `t${n}`, name: nom, input }] } })[0] as Omit<TourFil, 'n'>),
  });
  const resultat = (n: number, de: number, texte: string, s: number, err = false): TourFil => ({
    n,
    ...(toursBruts({
      type: 'user',
      timestamp: at(s),
      message: { content: [{ type: 'tool_result', tool_use_id: `t${de}`, content: texte, ...(err ? { is_error: true } : {}) }] },
    })[0] as Omit<TourFil, 'n'>),
  });
  const serie = (): TourFil[] => [
    appel(2, 'Bash', { command: 'ss -ltn | grep 8790\nps aux', description: 'vérifie le port' }, 0),
    appel(3, 'Read', { file_path: '/x/prompt.md' }, 0.1),
    resultat(4, 2, 'LISTEN 127.0.0.1:8790', 0.5),
    resultat(5, 3, Array.from({ length: 30 }, (_, i) => `ligne ${i}`).join('\n'), 0.6),
    appel(6, 'Edit', { file_path: '/x/prompt.md' }, 1),
    resultat(7, 6, '<tool_use_error>String to replace not found</tool_use_error>', 1.2, true),
    appel(8, 'Agent', { description: 'cherche', prompt: '…' }, 2),
    appel(9, 'mcp__gmail__search', { query: 'x' }, 2.1),
    resultat(10, 9, 'rien', 2.5),
  ];

  it('maire.ts marque appels et résultats : id, nom, description, erreur ; commande longue gardée', () => {
    const [a] = toursBruts({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x1', name: 'Bash', input: { command: 'c'.repeat(1500), description: 'd' } }] } });
    assert.deepEqual(a.outil, { id: 'x1', nom: 'Bash', desc: 'd', arg: 'c'.repeat(200) + '…' }, 'l’argument principal est borné à 200 caractères, la ligne [Bash] garde tout');
    assert.equal(a.text, `[Bash] ${'c'.repeat(1500)}`);
    const [r] = toursBruts({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x1', content: 'non', is_error: true }] } });
    assert.deepEqual(r.res, { id: 'x1', err: true });
    assert.equal(r.text, '[result] non');
    assert.equal(toursBruts({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x2', name: 'Read', input: { file_path: '/a' } }] } })[0].outil?.desc, undefined);
  });

  it('pliage : une série d’outils = un seul groupe, entre les bulles', () => {
    const t: TourFil[] = [{ n: 1, role: 'assistant', text: 'Je regarde.', tool: false }, ...serie(), { n: 11, role: 'assistant', text: 'Fait.', tool: false }];
    const g = grouper(t);
    assert.equal(g.length, 3);
    assert.ok('items' in g[1] && g[1].items.length === 9 && g[1].n === 2);
  });

  it('ligne repliée : nombre d’appels, compte par famille dans l’ordre fixe, durée de la série, erreurs', () => {
    const r = resume(serie());
    assert.equal(r.n, 5);
    assert.deepEqual(r.familles, [
      ['bash', 1],
      ['lecture', 1],
      ['edition', 1],
      ['agent', 1],
      ['autres', 1],
    ]);
    assert.equal(r.duree, 2.5);
    assert.equal(r.erreurs, 1);
    assert.equal(duree(r.duree), '2,5 s');
    assert.equal(duree(42), '42 s');
    assert.equal(duree(600), '10 min');
    assert.equal(duree(null), '');
  });

  it('rangées : une par appel, résultat rejoint par l’id, durée, état, description', () => {
    const rs = rangees(serie());
    assert.deepEqual(
      rs.map((x) => [x.nom, x.famille, x.desc, x.duree, x.etat]),
      [
        ['Bash', 'bash', 'vérifie le port', 0.5, 'ok'],
        ['Read', 'lecture', '/x/prompt.md', 0.5, 'ok'],
        ['Edit', 'edition', '/x/prompt.md', 0.2, 'erreur'],
        ['Agent', 'agent', 'cherche', null, 'attente'],
        ['mcp__gmail__search', 'autres', 'x', 0.4, 'ok'],
      ],
    );
    assert.equal(rs[0].cmd, 'ss -ltn | grep 8790\nps aux', 'commande complète');
    assert.equal(rs[0].resultat, 'LISTEN 127.0.0.1:8790');
    assert.ok(Object.keys(rs[0]).every((k) => ['cle', 'nom', 'nomCourt', 'famille', 'desc', 'arg', 'cmd', 'duree', 'etat', 'resultat', 'resume', 'outil', 'res'].includes(k)), 'schéma des rangées');
    const ex = extrait(rs[1].resultat ?? '');
    assert.equal(ex.texte.split('\n').length, 12);
    assert.ok(ex.coupe);
    assert.deepEqual(extrait('a\nb'), { texte: 'a\nb', coupe: false });
  });

  it('rangées : tours sans id (avant la mise à jour) appariés dans l’ordre ; résultat orphelin tu', () => {
    const vieux: TourFil[] = [
      { n: 1, role: 'user', text: '[result] orphelin', tool: true },
      { n: 2, role: 'assistant', text: '[Bash] git status', tool: true },
      { n: 3, role: 'user', text: '[result] propre', tool: true },
    ];
    assert.deepEqual(
      rangees(vieux).map((x) => [x.nom, x.desc, x.etat, x.resultat]),
      [['Bash', 'git status', 'ok', 'propre']],
    );
  });

  it('clavier : Entrée envoie ; Maj+Entrée et la composition n’envoient pas', () => {
    assert.equal(envoieAuClavier({ key: 'Enter', shiftKey: false }), true);
    assert.equal(envoieAuClavier({ key: 'Enter', shiftKey: true }), false);
    assert.equal(envoieAuClavier({ key: 'Enter', shiftKey: false, isComposing: true }), false);
    assert.equal(envoieAuClavier({ key: 'a', shiftKey: false }), false);
  });

  it('brouillon : gardé, effacé quand vide, sans faute si le stockage manque ou refuse', () => {
    const m = new Map<string, string>();
    const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    ecrireBrouillon(st, 'en cours\nligne 2');
    assert.equal(m.get(CLE_BROUILLON), 'en cours\nligne 2');
    assert.equal(lireBrouillon(st), 'en cours\nligne 2');
    ecrireBrouillon(st, '');
    assert.equal(m.size, 0);
    assert.equal(lireBrouillon(undefined), '');
    const refus = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceeded');
      },
      removeItem: () => {},
    };
    assert.equal(lireBrouillon(refus), '');
    assert.doesNotThrow(() => ecrireBrouillon(refus, 'x'));
  });

  it('vignette : planches citées par #planches/<id>, dans l’ordre, sans doublon, 3 au plus, id valide seulement', () => {
    assert.deepEqual(planchesCitees('Voir [la planche](#planches/sante-b) et #planches/autre, puis #planches/sante-b.'), ['sante-b', 'autre']);
    assert.deepEqual(planchesCitees('#planches/a #planches/b #planches/c #planches/d'), ['a', 'b', 'c']);
    assert.deepEqual(planchesCitees('#planches/Maj #planches/-x #planches/ #planches/../x'), []);
    assert.deepEqual(planchesCitees('#planches/ok_x'), [], 'id suivi d’un caractère hors id : refusé plutôt que tronqué');
  });
});

describe('commandes ! et / (BR-001 à BR-004, BR-010)', () => {
  const tours = (lignes: Json[]): TourFil[] => lignes.flatMap((l) => toursBruts(l)).map((t, i) => ({ n: i + 1, ...(t as Omit<TourFil, 'n'>) }));
  const carte = (lignes: Json[]) => grouper(tours(lignes)).filter((g) => 'carte' in g);

  it('EX-001 : `!ls /nulle/part` = une carte shell, sortie d’erreur rattachée, aucune balise', () => {
    const [c, ...autres] = carte(F.SHELL_ERREUR);
    assert.equal(autres.length, 0);
    assert.ok('carte' in c);
    assert.deepEqual(
      [c.genre, c.ligne, c.sortie, c.erreur, c.recue],
      ['shell', 'ls /nulle/part', '', "ls: cannot access '/nulle/part': No such file or directory", true],
    );
    assert.doesNotMatch(JSON.stringify(grouper(tours(F.SHELL_ERREUR))), /<bash-|<\/bash-/);
    assert.deepEqual(
      grouper(tours(F.SHELL_OK)).map((g) => ('carte' in g ? [g.genre, g.ligne, g.sortie, g.erreur] : (g as TourFil).role)),
      [['shell', 'echo bonjour', 'bonjour', ''], 'assistant'],
    );
  });

  it('EX-002 : commande locale `/context` = carte commande, sortie sans séquence ANSI ni reste « [2m »', () => {
    const [c] = carte(F.COMMANDE_LOCALE);
    assert.ok('carte' in c && c.genre === 'commande' && c.ligne === '/context' && c.args === '');
    assert.match(c.sortie, /^Context Usage\n/);
    assert.doesNotMatch(c.sortie, /\u001b|\[\d+(;\d+)*m/);
    const compact = [
      { uuid: 'x1', type: 'user', message: { content: '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>' } },
      { uuid: 'x2', type: 'user', message: { content: '<local-command-stdout>\u001b[2mCompacted (ctrl+o to see full summary)\u001b[22m</local-command-stdout>' } },
      { uuid: 'x3', type: 'user', message: { content: '<local-command-stdout>[2mrestes sans ESC[22m</local-command-stdout>' } },
    ];
    const [k, k2] = carte(compact);
    assert.ok('carte' in k && k.ligne === '/compact' && k.sortie === 'Compacted (ctrl+o to see full summary)');
    assert.equal(carte(compact).length, 1, 'une seule carte : la 2e sortie est orpheline');
    assert.equal(k2, undefined);
    assert.equal(tours(compact)[2].cmd?.sortie, 'restes sans ESC');
  });

  it('commande de type prompt : balises dans l’ordre message, name, args ; le prompt développé (isMeta) est tu', () => {
    const [c] = carte(F.COMMANDE_PROMPT);
    assert.ok('carte' in c && c.genre === 'commande' && c.ligne === '/salut' && c.args === 'ça va' && !c.sortie && !c.erreur);
    assert.equal(tours(F.COMMANDE_PROMPT).length, 2);
  });

  it('`(no content)` et commande sans sortie : carte sans sortie ; commande inconnue : rien à typer', () => {
    const [c] = carte(F.COMMANDE_SANS_SORTIE);
    assert.ok('carte' in c && c.ligne === '/clear' && c.sortie === '' && c.erreur === '');
    assert.deepEqual(tours(F.COMMANDE_INCONNUE), []);
  });

  it('entrée mal formée ou avec du texte hors balises : bulle texte, sans perte', () => {
    const [t] = tours(F.BALISE_MAL_FORMEE);
    assert.equal(t.text, '<bash-input>echo sans fermeture');
    assert.equal(t.cmd, undefined);
    for (const texte of ['<bash-input>ls</bash-input> et du texte', '<bash-input>ls</bash-input><bash-input>pwd</bash-input>', '<inconnue>x</inconnue>', 'sans balise']) {
      assert.equal(balises(texte), null, texte);
      assert.equal(tours([{ uuid: 'z', type: 'user', message: { content: texte } }])[0].cmd, undefined);
    }
    assert.deepEqual([...(balises('<bash-input>ls</bash-input>\n<bash-stdout>a</bash-stdout>') ?? [])], [['bash-input', 'ls'], ['bash-stdout', 'a']]);
  });

  it('plafond de 20 000 caractères par sortie', () => {
    const [t] = tours([{ uuid: 'g', type: 'user', message: { content: `<bash-stdout>${'x'.repeat(30000)}</bash-stdout><bash-stderr></bash-stderr>` } }]);
    assert.equal(t.cmd?.sortie?.length, 20000);
  });

  it('grouper : la sortie rejoint la dernière carte sans sortie ; orpheline ou en trop, elle est tue', () => {
    const t = (n: number, cmd: TourFil['cmd']): TourFil => ({ n, role: 'user', text: '', tool: false, cmd });
    const g = grouper([
      t(1, { genre: 'sortie', sortie: 'orpheline' }),
      t(2, { genre: 'shell', ligne: 'a' }),
      t(3, { genre: 'sortie', sortie: 'sa' }),
      t(4, { genre: 'sortie', sortie: 'en trop' }),
      t(5, { genre: 'commande', ligne: '/b', args: 'x' }),
      { n: 6, role: 'assistant', text: 'ok', tool: false },
      t(7, { genre: 'sortie', erreur: 'eb' }),
    ]);
    assert.deepEqual(
      g.map((x) => ('carte' in x ? [x.n, x.genre, x.ligne, x.args, x.sortie, x.erreur] : [x.n, (x as TourFil).role])),
      [
        [2, 'shell', 'a', '', 'sa', ''],
        [5, 'commande', '/b', 'x', '', 'eb'],
        [6, 'assistant'],
      ],
    );
  });

  it('EX-005 / BR-010 : `attachment` queued_command = une bulle du user à l’horodatage de la ligne, même rejoué', () => {
    const { m, x } = nouveau();
    m.merge(F.FILE_PENDANT_TOUR);
    const bulles = () => m.turns.filter((t) => t.text === 'message normal en file');
    assert.equal(bulles().length, 1);
    assert.deepEqual([bulles()[0].role, bulles()[0].tool, bulles()[0].ts], ['user', false, '2026-10-21T05:30:24.000Z']);
    const n = m.turns.length;
    m.merge(F.FILE_PENDANT_TOUR); // reconnexion : le segment rejoué
    assert.equal(m.turns.length, n);
    assert.equal(x.fil.length, n);
    const sansUuid = { type: 'attachment', timestamp: '2026-10-21T05:31:00.000Z', attachment: { type: 'queued_command', prompt: 'fait btw…', delivery_id: 'liv-9', commandMode: 'prompt' } };
    m.merge([sansUuid, sansUuid]);
    assert.equal(m.turns.filter((t) => t.text === 'fait btw…').length, 1, 'sans uuid : clé de livraison');
    // les autres attachments et les lignes de file restent tus
    assert.deepEqual(toursBruts({ type: 'attachment', uuid: 'a', attachment: { type: 'todo_reminder', prompt: 'non' } }), []);
    assert.deepEqual(toursBruts({ type: 'attachment', uuid: 'b', attachment: { type: 'queued_command', prompt: 'non', commandMode: 'bash' } }), []);
    assert.deepEqual(toursBruts(F.FILE_PENDANT_TOUR[1]), []);
  });

  it('fil complet d’une file pendant un tour : cartes et bulles dans l’ordre, aucun doublon au rejeu', () => {
    const { m } = nouveau();
    m.merge(F.FILE_PENDANT_TOUR);
    m.merge(F.FILE_PENDANT_TOUR);
    assert.deepEqual(
      grouper(m.turns as TourFil[]).map((g) => ('carte' in g ? `${g.genre}:${g.ligne}` : (g as TourFil).text)),
      ["Compte jusqu'à 3.", 'message normal en file', '3', 'shell:echo pendant-le-tour', 'Fait.', 'commande:/context'],
    );
  });

  it('cleLigne : uuid, sinon livraison, sinon type:horodatage:opération:contenu ; sans clé = ignorée', () => {
    assert.equal(cleLigne({ uuid: 'u', type: 'user' }), 'u');
    assert.equal(cleLigne({ type: 'queue-operation', operation: 'remove', commandUuid: 'c', deliveryId: 'd' }), 'id:d');
    assert.equal(cleLigne({ type: 'queue-operation', timestamp: 't', operation: 'enqueue', content: 'x' }), 'queue-operation:t:enqueue:x');
    assert.equal(cleLigne({ type: 'queue-operation', timestamp: 't', operation: 'dequeue' }), 'queue-operation:t:dequeue:');
    assert.equal(cleLigne({ type: 'summary' }), null);
  });
});

describe('file du panneau et file de Claude Code (BR-005 à BR-007, AC-002)', () => {
  const soumis = (gc: { recu: { chemin: string; corps: Json }[] }) => gc.recu.filter((r) => r.chemin.endsWith('/submit')).map((r) => r.corps.message);
  const instant = () => new Date().toISOString();
  let k = 0;
  const shell = (cmd: string): Json[] => [ln(`sh${++k}`, 'user', `<bash-input>${cmd}</bash-input>`), ln(`sh${++k}`, 'user', '<bash-stdout>ok</bash-stdout><bash-stderr></bash-stderr>')];
  const locale = (nom: string): Json[] => [
    { uuid: `lc${++k}`, type: 'system', subtype: 'local_command', timestamp: instant(), content: `<command-name>${nom}</command-name><command-message>x</command-message><command-args></command-args>` },
    { uuid: `lc${++k}`, type: 'system', subtype: 'local_command', timestamp: instant(), content: '<local-command-stdout>ok</local-command-stdout>' },
  ];
  const file = (m: Maire) => (m.etat().file as { panneau: { id: string; texte: string; etat: string; erreur: string | null }[]; claude: { id: string; texte: string; origine: string }[] }).panneau;
  const claude = (m: Maire) => (m.etat().file as { claude: { id: string; texte: string; origine: string; ts: number }[] }).claude;
  const queue = (op: string, content?: string): Json => ({ type: 'queue-operation', operation: op, timestamp: instant(), sessionId: 's', ...(content ? { content } : {}) });
  // Maire au travail, calme nul (les tests ne veulent pas attendre), Gas City factice.
  async function monde(o: Partial<ConfigMaire> = {}, etat = '') {
    const gc = await fauxGasCity(() => []);
    const x = sortie();
    const m = new Maire(config({ api: gc.api, ...o }), x, etat);
    m.reset('s1', 'mayor');
    m.calmeMs = 0;
    m.live = { etat: 'travail' };
    return { m, gc, x: x.s };
  }

  it('EX-003 : pendant un tour, deux commandes en file ; la seconde modifiée ; envois ordonnés, chacun après l’exécution du précédent et le repos', async () => {
    const { m, gc } = await monde();
    try {
      m.merge([ln('t0', 'user', 'Travaille.')]);
      const a = await m.envoyer('!git log --oneline -3');
      const b = await m.envoyer('/context');
      assert.equal(a.status, 'en_file');
      assert.equal(b.status, 'en_file');
      assert.deepEqual(gc.recu, [], 'rien ne part pendant le tour');
      assert.deepEqual(file(m).map((e) => [e.texte, e.etat]), [['!git log --oneline -3', 'attente'], ['/context', 'attente']]);
      assert.deepEqual(await m.modifier(b.id as string, '/compact'), { ok: true });
      assert.equal(m.etat().repos, false);

      m.live = { etat: 'attente' }; // fin du tour
      await m.vider();
      assert.deepEqual(soumis(gc), ['!git log --oneline -3'], 'un seul envoi : le second attend');
      assert.deepEqual(file(m).map((e) => e.etat), ['envoi', 'attente']);
      await m.vider();
      assert.deepEqual(soumis(gc), ['!git log --oneline -3'], 'tant que son <bash-input> n’est pas vu');

      m.merge(shell('git log --oneline -3'));
      m.live = { etat: 'travail' }; // le modèle commente la sortie
      await m.vider();
      assert.deepEqual(soumis(gc), ['!git log --oneline -3'], 'exécuté mais le maire travaille encore');
      assert.equal(file(m).length, 2);
      m.live = { etat: 'attente' };
      await m.vider();
      assert.deepEqual(soumis(gc), ['!git log --oneline -3', '/compact']);
      m.merge(locale('/compact'));
      await m.vider();
      assert.deepEqual(file(m), []);
      assert.equal(m.turns.filter((t) => t.cmd?.genre === 'shell').length, 1);
    } finally {
      gc.fermer();
    }
  });

  it('/cost (boîte de dialogue) : refusée à l’envoi comme à la modification, rien envoyé, jamais en file', async () => {
    const { m, gc } = await monde();
    try {
      m.merge([ln('t0', 'user', 'Travaille.')]);
      await assert.rejects(m.envoyer('/cost'), /^Error: 400 /, 'pendant un tour : pas de mise en file');
      m.live = { etat: 'attente' };
      await assert.rejects(m.envoyer(' /cost x'), /^Error: 400 /, 'au repos : pas d’envoi');
      m.live = { etat: 'travail' };
      const a = await m.envoyer('/context');
      await assert.rejects(m.modifier(a.id as string, '/cost'), /^Error: 400 /);
      assert.deepEqual(file(m).map((e) => e.texte), ['/context'], 'l’élément garde son texte');
      assert.deepEqual(gc.recu, [], 'rien n’est parti vers Gas City');
    } finally {
      gc.fermer();
    }
  });

  it('une commande locale en file : sortie de file à l’apparition de sa carte, puis la suivante', async () => {
    const { m, gc } = await monde();
    try {
      await m.envoyer('/context');
      await m.envoyer('!uname');
      m.live = { etat: 'attente' };
      await m.vider();
      assert.deepEqual(soumis(gc), ['/context']);
      m.merge(locale('/context'));
      await m.vider();
      assert.deepEqual(soumis(gc), ['/context', '!uname']);
      m.merge(shell('uname'));
      await m.vider();
      assert.deepEqual(file(m), []);
      assert.deepEqual(grouper(m.turns as TourFil[]).filter((g) => 'carte' in g).map((g) => (g as { ligne: string }).ligne), ['/context', 'uname']);
    } finally {
      gc.fermer();
    }
  });

  it('au repos une commande part tout de suite ; un message normal toujours ; la file d’attente fait attendre la commande suivante', async () => {
    const { m, gc } = await monde();
    try {
      assert.deepEqual(await m.envoyer('un message en plein tour'), { status: 'accepted' });
      m.live = { etat: 'attente' };
      assert.deepEqual(await m.envoyer('!date'), { status: 'accepted' });
      assert.deepEqual(soumis(gc), ['un message en plein tour', '!date']);
      m.live = { etat: 'travail' };
      const a = await m.envoyer('!pwd');
      assert.equal(a.status, 'en_file');
      m.live = { etat: 'attente' };
      assert.equal((await m.envoyer('!ls')).status, 'en_file', 'la file n’est pas vide : l’ordre est gardé');
      assert.deepEqual(await m.envoyer('autre message'), { status: 'accepted' }, 'un message normal ne passe jamais par la file');
      assert.ok(!soumis(gc).includes('!ls'));
    } finally {
      gc.fermer();
    }
  });

  it('modifier et retirer : refusés pendant l’envoi, introuvable, file pleine ; une modification sans « ! » reste en file', async () => {
    const { m, gc } = await monde();
    try {
      m.merge([ln('t0', 'user', 'go')]);
      const a = (await m.envoyer('!un')).id as string;
      const b = (await m.envoyer('/deux')).id as string;
      await m.modifier(b, 'texte sans commande');
      assert.deepEqual(file(m).map((e) => e.texte), ['!un', 'texte sans commande']);
      assert.equal(m.etat().repos, false);
      await assert.rejects(m.modifier('inconnu', 'x'), /^Error: 404/);
      await assert.rejects(m.retirer('inconnu'), /^Error: 404/);
      await assert.rejects(m.modifier(a, '  '), /^Error: 400/);
      m.live = { etat: 'attente' };
      await m.vider();
      assert.equal(file(m)[0].etat, 'envoi');
      await assert.rejects(m.modifier(a, '!autre'), /^Error: 409/);
      await assert.rejects(m.retirer(a), /^Error: 409/);
      assert.deepEqual(await m.retirer(b), { ok: true });
      assert.deepEqual(file(m).map((e) => e.id), [a]);
      m.live = { etat: 'travail' };
      for (let i = 0; i < 19; i++) await m.envoyer(`!c${i}`); // 1 + 19 = 20
      await assert.rejects(m.envoyer('!de trop'), /^Error: 429/);
    } finally {
      gc.fermer();
    }
  });

  it('question ouverte ou approbation : le vidage attend ; envoi refusé (409) pendant la question', async () => {
    const { m, gc } = await monde();
    try {
      await m.envoyer('!date');
      m.live = { etat: 'attente' };
      m.state.question = vueQuestion('q1', QS, '2026-10-21T00:00:00Z');
      await m.vider();
      assert.deepEqual(gc.recu, [], 'question ouverte');
      await assert.rejects(m.envoyer('!autre'), /^Error: 409/);
      m.state.question = null;
      m.state.pending = { request_id: 'r1' };
      await m.vider();
      assert.deepEqual(gc.recu, [], 'approbation ouverte');
      m.state.pending = null;
      await m.vider();
      assert.deepEqual(soumis(gc), ['!date']);
    } finally {
      gc.fermer();
    }
  });

  it('sans crochet : le repos vient de l’activité de Gas City', async () => {
    const { m, gc } = await monde();
    try {
      m.live = null;
      m.state.activity = 'in-turn';
      assert.equal((await m.envoyer('!date')).status, 'en_file');
      await m.vider();
      assert.deepEqual(gc.recu, []);
      m.state.activity = 'idle';
      await m.vider();
      assert.deepEqual(soumis(gc), ['!date']);
    } finally {
      gc.fermer();
    }
  });

  it('envoi raté : élément remis en attente avec son erreur, vidage suspendu, modifier le relance', async () => {
    const { m, gc } = await monde({ api: 'http://127.0.0.1:9' }); // Gas City injoignable
    gc.fermer();
    await m.envoyer('!date');
    await m.envoyer('!suite');
    m.live = { etat: 'attente' };
    await m.vider();
    const [t, s] = file(m);
    assert.equal(t.etat, 'attente');
    assert.match(t.erreur ?? '', /injoignable/);
    assert.equal(s.erreur, null);
    await m.vider();
    assert.match(file(m)[0].erreur ?? '', /injoignable/, 'suspendu : pas de nouvel essai tout seul');
    await m.modifier(t.id, '!date -u'); // efface l’erreur et relance : le nouvel essai échoue de même
    await m.vider();
    assert.equal(file(m)[0].texte, '!date -u');
    assert.match(file(m)[0].erreur ?? '', /injoignable/);
    await m.retirer(t.id);
    assert.deepEqual(file(m).map((e) => e.texte), ['!suite']);
  });

  it('jamais vu exécuté : remis en attente avec une erreur au bout du délai', async () => {
    const { m, gc } = await monde();
    try {
      await m.envoyer('!date');
      m.live = { etat: 'attente' };
      await m.vider();
      assert.equal(file(m)[0].etat, 'envoi');
      m.delaiMs = -1;
      await m.vider();
      assert.equal(file(m)[0].etat, 'attente');
      assert.match(file(m)[0].erreur ?? '', /pas vu exécuté/);
      assert.deepEqual(soumis(gc), ['!date'], 'pas de second envoi tout seul');
    } finally {
      gc.fermer();
    }
  });

  it('la file de Claude Code retient le vidage tant que le repos n’est pas tenu', async () => {
    const { m, gc } = await monde();
    try {
      m.calmeMs = 60_000;
      m.merge([queue('enqueue', 'df -h /mnt/c')]);
      await m.envoyer('!date');
      m.live = { etat: 'attente' };
      await m.vider();
      assert.deepEqual(gc.recu, [], 'Claude Code a encore un élément en file');
      assert.deepEqual(claude(m).map((e) => e.texte), ['df -h /mnt/c']);
      m.merge([queue('dequeue'), ...shell('df -h /mnt/c')]);
      assert.deepEqual(claude(m), []);
      await m.vider();
      assert.deepEqual(soumis(gc), ['!date']);
    } finally {
      gc.fermer();
    }
  });

  it('persistance : la file survit à un nouveau Maire ; un élément en envoi revient en attente avec une erreur ; fichier en 600', async () => {
    const dossier = join(TMP, 'etat-file');
    const { m, gc } = await monde({}, dossier);
    try {
      await m.envoyer('!premier');
      await m.envoyer('/second');
      const f = join(dossier, 'file.json');
      assert.equal(statSync(f).mode & 0o777, 0o600);
      assert.deepEqual(file(m).map((e) => e.texte), ['!premier', '/second']);
      m.live = { etat: 'attente' };
      await m.vider();
      assert.equal(file(m)[0].etat, 'envoi');
      const apres = new Maire(config({ api: gc.api }), sortie(), dossier); // redémarrage du module
      apres.reset('s1', 'mayor');
      const [a, b] = file(apres);
      assert.deepEqual([a.texte, a.etat, b.texte, b.etat], ['!premier', 'attente', '/second', 'attente']);
      assert.match(a.erreur ?? '', /redémarrage/);
      assert.equal(b.erreur, null);
      writeFileSync(f, '{"file": "n’importe quoi"}');
      assert.deepEqual(file(new Maire(config(), sortie(), dossier)), [], 'fichier illisible : file vide, sans erreur');
      const sans = new Maire(config(), sortie()); // sans dossier d’état : en mémoire
      sans.reset('s1', 'mayor');
      sans.live = { etat: 'travail' };
      assert.equal((await sans.envoyer('!x')).status, 'en_file');
    } finally {
      gc.fermer();
    }
  });

  it('EX-004 : élément tapé dans le terminal, en lecture seule, jusqu’à son dequeue ; le message du panneau jusqu’à son absorption', async () => {
    const { m, gc } = await monde();
    try {
      m.merge([ln('t0', 'user', 'go'), queue('enqueue', 'df -h /mnt/c')]);
      assert.deepEqual(claude(m), [{ id: claude(m)[0].id, texte: 'df -h /mnt/c', origine: 'terminal', ts: claude(m)[0].ts, shell: false }]);
      assert.match(claude(m)[0].id, /^c\d+-[0-9a-f]{8}$/);
      assert.ok(!('envoi' in claude(m)[0]), 'le texte d’origine ne part pas à la page');
      await assert.rejects(m.modifier('df', 'x'), /^Error: 404/, 'pas de modification de la file de Claude Code');
      m.merge([queue('dequeue'), ...shell('df -h /mnt/c')]);
      assert.deepEqual(claude(m), []);
      assert.equal(m.turns.filter((t) => t.cmd?.genre === 'shell').length, 1, 'sa carte est dans le fil');

      await m.envoyer('message du panneau'); // un message normal part tout de suite
      m.merge([queue('enqueue', 'message du panneau')]);
      assert.deepEqual(claude(m).map((e) => [e.texte, e.origine]), [['message du panneau', 'panneau']]);
      m.merge([
        { ...queue('remove', 'message du panneau'), reason: 'absorbed_mid_turn', commandUuid: 'c1', deliveryId: 'l1' },
        { type: 'attachment', uuid: 'a1', timestamp: instant(), attachment: { type: 'queued_command', prompt: 'message du panneau', commandMode: 'prompt', delivery_id: 'l1' } },
      ]);
      assert.deepEqual(claude(m), [], 'absorbé : sorti de la file');
      assert.equal(m.turns.filter((t) => t.text === 'message du panneau').length, 1);
    } finally {
      gc.fermer();
    }
  });

  it('la file de Claude Code d’un fil rejoué ou d’une reconnexion : aucun doublon, jamais « en file » après le tour qui l’exécute', async () => {
    const { m, gc } = await monde();
    try {
      m.merge(F.FILE_PENDANT_TOUR.slice(0, 4)); // deux éléments en file, un message normal
      assert.deepEqual(claude(m).map((e) => e.texte), ['echo pendant-le-tour', '/context', 'message normal en file']);
      m.merge(F.FILE_PENDANT_TOUR.slice(0, 4));
      assert.equal(claude(m).length, 3, 'rejeu : rien de plus');
      m.merge(F.FILE_PENDANT_TOUR);
      assert.deepEqual(claude(m), []);
      m.merge(F.FILE_PENDANT_TOUR);
      assert.deepEqual(claude(m), []);
    } finally {
      gc.fermer();
    }
  });

  it('un élément resté sans suite (ligne perdue) disparaît quand le maire a tenu le repos', async () => {
    const { m, gc } = await monde();
    try {
      m.merge([queue('enqueue', 'resté là')]);
      assert.equal(claude(m).length, 1);
      m.live = { etat: 'attente' };
      assert.equal(m.etat().repos, true);
      assert.deepEqual(claude(m), [], 'repos tenu : plus rien n’est en file');
      m.live = { etat: 'travail' };
      m.merge([queue('enqueue', 'nouveau')]);
      assert.deepEqual(claude(m).map((e) => e.texte), ['nouveau']);
    } finally {
      gc.fermer();
    }
  });
});

describe('historique ↑ : journal des envois et commande (BR-011 à BR-013, TS-003, AC-003)', () => {
  const RACINE = '/factice/city';
  let k = 0;
  const dossier = () => join(TMP, `histo${k++}`);
  const lignesJournal = (d: string) => readFileSync(join(d, 'envois.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { ts: number; texte: string });
  async function monde(etat: string, o: Partial<ConfigMaire> = {}) {
    const gc = await fauxGasCity(() => []);
    const x = sortie();
    const m = new Maire(config({ api: gc.api, racine: RACINE, ...o }), x, etat);
    m.reset('s1', 'mayor');
    m.calmeMs = 0;
    m.live = { etat: 'attente' };
    return { m, gc, x: x.s };
  }

  it('chaque envoi accepté — message comme commande — est journalisé en mode 600 ; une commande en file l’est à son envoi', async () => {
    const d = dossier();
    const { m, gc } = await monde(d);
    try {
      await m.envoyer('  Bonjour maire  ');
      await m.envoyer('!date');
      assert.deepEqual(lignesJournal(d).map((x) => x.texte), ['Bonjour maire', '!date']);
      assert.equal(statSync(join(d, 'envois.jsonl')).mode & 0o777, 0o600);
      m.live = { etat: 'travail' };
      const a = await m.envoyer('/context');
      assert.equal(a.status, 'en_file');
      assert.equal(lignesJournal(d).length, 2, 'en file : pas encore envoyé');
      m.live = { etat: 'attente' };
      await m.vider();
      assert.deepEqual(lignesJournal(d).map((x) => x.texte), ['Bonjour maire', '!date', '/context']);
    } finally {
      gc.fermer();
    }
  });

  it('un envoi refusé n’entre pas au journal ; sans dossier d’état, rien n’est écrit et le rappel reste vide', async () => {
    const d = dossier();
    const { m, gc } = await monde(d);
    try {
      m.live = { etat: 'attente' };
      await assert.rejects(m.envoyer('   '), /^Error: 400/);
      assert.equal(existsSync(join(d, 'envois.jsonl')), false);
      const { m: sans, gc: gc2 } = await monde('', { historique: join(d, 'absent.jsonl') });
      try {
        await sans.envoyer('hors dossier');
        assert.deepEqual(await sans.historique(), []);
      } finally {
        gc2.fermer();
      }
    } finally {
      gc.fermer();
    }
  });

  it('persistance : après un redémarrage du module, le rappel retrouve les envois', async () => {
    const d = dossier();
    const { m, gc } = await monde(d, { historique: join(d, 'absent.jsonl') });
    try {
      await m.envoyer('premier');
      await m.envoyer('second');
      const apres = new Maire(config({ api: gc.api, racine: RACINE, historique: join(d, 'absent.jsonl') }), sortie(), d);
      assert.deepEqual(await apres.historique(), ['second', 'premier']);
      assert.deepEqual(apres['envoisPanneau'].map((x) => x.texte), ['premier', 'second'], 'l’origine « panneau » de la file de Claude Code est retrouvée');
      await apres.envoyer('sans session').catch(() => undefined); // session inconnue avant reset : 503, rien de journalisé
      assert.equal(lignesJournal(d).length, 2);
    } finally {
      gc.fermer();
    }
  });

  it('EX-006 par la commande : panneau + terminal de la city, sans invite de démarrage ni autre projet ; rien de l’autre projet dans la valeur, le journal du module ni le dossier d’état', async () => {
    const d = dossier();
    const histoire = join(`${d}-claude`, 'history.jsonl'); // hors du dossier d’état : c'est le fichier de Claude Code
    mkdirSync(dirname(histoire), { recursive: true });
    const e = (display: string, hh: string, project = RACINE) => JSON.stringify({ display, pastedContents: {}, timestamp: Date.parse(`2026-10-21T${hh}:00Z`), project, sessionId: 's' }) + '\n';
    writeFileSync(
      histoire,
      e('[ville-a] mayor • 2026-10-21T05:32:10 invite', '05:32') + e('! sudo apt install -y python3-yaml', '05:33') + e('SECRET-AUTRE-PROJET', '05:40', '/factice/autre') + 'ligne coupée {"display":"SECRET-COUPE',
    );
    const { m, gc, x } = await monde(d, { historique: histoire });
    try {
      await m.envoyer('A');
      const l = await m.historique();
      assert.deepEqual(l, ['A', '! sudo apt install -y python3-yaml']);
      const tout = JSON.stringify([l, x.journal, readdirSync(d).map((f) => readFileSync(join(d, f), 'utf8'))]);
      assert.ok(!tout.includes('SECRET'), 'aucune entrée d’un autre projet, nulle part');
    } finally {
      gc.fermer();
    }
  });

  it('historique introuvable ou racine inconnue : le panneau seul, sans erreur', async () => {
    const d = dossier();
    const { m, gc } = await monde(d, { historique: join(d, 'absent.jsonl') });
    try {
      await m.envoyer('seul');
      assert.deepEqual(await m.historique(), ['seul']);
    } finally {
      gc.fermer();
    }
    const histoire = join(d, 'h.jsonl');
    writeFileSync(histoire, JSON.stringify({ display: 'terminal', timestamp: 1, project: RACINE }) + '\n');
    const { m: sansRacine, gc: gc2 } = await monde(d, { historique: histoire, racine: '', city: 'inconnue', api: 'http://127.0.0.1:9' });
    try {
      assert.deepEqual(await sansRacine.historique(), ['seul'], 'racine inconnue : le terminal est sauté');
    } finally {
      gc2.fermer();
    }
  });

  it('le journal est réécrit avec les 200 derniers au-delà de 400 lignes, toujours en 600', async () => {
    const d = dossier();
    const { m, gc } = await monde(d);
    try {
      const journaliser = (i: number) => m['journaliser'](i, `m${i}`);
      for (let i = 1; i <= 400; i++) journaliser(i);
      assert.equal(lignesJournal(d).length, 400);
      journaliser(401);
      const l = lignesJournal(d);
      assert.equal(l.length, 200);
      assert.deepEqual([l[0].texte, l[199].texte], ['m202', 'm401']);
      assert.equal(statSync(join(d, 'envois.jsonl')).mode & 0o777, 0o600);
      journaliser(402);
      assert.equal(lignesJournal(d).length, 201);
      assert.equal(existsSync(join(d, 'envois.jsonl.tmp')), false);
      assert.equal(new Maire(config(), sortie(), d)['nEnvois'], 201, 'le compte est relu au démarrage');
    } finally {
      gc.fermer();
    }
  });

  it('la commande maire.historique ne prend aucun argument : le chemin ne vient que de la config', async () => {
    const mod = (await import('../serveur.ts')).default;
    const schema = mod.commandes.historique.schema;
    // #93 : le seul argument est `maire` (une identité au motif strict, jamais un chemin) ; tout autre champ reste refusé
    assert.deepEqual(schema, { type: 'object', properties: { maire: S_MAIRE }, additionalProperties: false });
    assert.equal(mod.defauts.historique, '~/.claude/history.jsonl');
  });
});

describe('tmux sans serveur', () => {
  // Constat de la vérification navigateur (WI-7) : un tmux qui sort avant que son entrée soit fermée levait EPIPE
  // sur le flux, non gardé, et faisait tomber tout le processus du module (redémarré 5 s plus tard).
  it('tmux() rejette, sans faire tomber le processus', async () => {
    const { m } = nouveau({ tmux: join(TMP, 'sans-serveur.sock') });
    for (let i = 0; i < 10; i++) {
      // des entrées volumineuses (un collage) et des appels en parallèle : la fenêtre de la course reste ouverte
      const r = await Promise.allSettled(Array.from({ length: 15 }, () => m.tmux(['load-buffer', '-'], 'x'.repeat(200_000))));
      assert.ok(r.every((x) => x.status === 'rejected'));
    }
  });
});

describe('tâches de fond du maire', () => {
  const racine = join(TMP, 'taches');
  const crochets = join(racine, 'crochets');
  const transcripts = join(racine, 'projects');
  const tasks = join(racine, 'tmp', T.SESSION, 'tasks');
  const subagents = join(transcripts, 'p', T.SESSION, 'subagents');
  const tp = join(transcripts, 'p', `${T.SESSION}.jsonl`);
  for (const d of [crochets, tasks, subagents]) mkdirSync(d, { recursive: true });
  mkdirSync(dirname(tp), { recursive: true });

  // Les lignes des fixtures portent un dossier `tasks` factice : on le remplace par celui du test.
  const reel = (l: Json): Json => JSON.parse(JSON.stringify(l).replaceAll(T.DOSSIER_TASKS, tasks)) as Json;
  const ajoute = (...l: Json[]) => appendFileSync(tp, l.map((x) => JSON.stringify(reel(x)) + '\n').join(''));

  // Un maire sur un transcript vide, suivi par le crochet d'état ; les publications sont gardées.
  function maire(nom: string, sessions = '') {
    const c = join(crochets, nom);
    mkdirSync(c, { recursive: true });
    writeFileSync(tp, '');
    writeFileSync(join(c, 'etat-s1.json'), JSON.stringify({ etat: 'attente', transcript: tp }));
    const pub: { vue?: { now: number; taches: Json[]; finis: Json[]; nFinis: number }; indicateur?: Json }[] = [];
    const x = sortie();
    const m = new Maire(config({ crochets: c, transcripts, sessions }), {
      ...x,
      taches: (vue, indicateur) => void pub.push({ vue: vue as never, indicateur: indicateur as Json }),
    });
    m.reset('s1', 'mayor');
    m.pollFiles(); // fichier pris à sa fin
    const dernier = () => {
      const v = pub.findLast((p) => p.vue)?.vue;
      const i = pub.findLast((p) => p.indicateur)?.indicateur;
      return { taches: v?.taches, finis: v?.finis, nFinis: v?.nFinis, indicateur: i };
    };
    return { m, pub, dernier, journal: x.s.journal };
  }
  const maintenant = Date.now();
  const il_y_a = (min: number) => maintenant - min * 60_000;

  it('une commande en fond : en cours avec sa sortie, puis finie par la suite du transcript ; aucun chemin ne part', () => {
    const { m, pub, dernier } = maire('cmd');
    writeFileSync(join(tasks, 'c1.output'), '\x1b[32mligne 1\x1b[0m\nligne 2\n');
    m.merge([T.lancementBash('tu1', 'Attendre le rapprochement', 'sleep 30', il_y_a(5)), T.resultatBash('tu1', 'c1', il_y_a(5)) ].map(reel));
    m.majTaches(maintenant);
    assert.deepEqual(dernier().indicateur, { compte: 1, texte: '⚙ 1 en fond', titre: '1 tâche de fond en cours : ouvrir l’onglet Maire' });
    assert.deepEqual(dernier().taches, [{ id: 'c1', sorte: 'commande', description: 'Attendre le rapprochement', etat: 'en_cours', debut: il_y_a(5), sortie: ['ligne 1', 'ligne 2'] }]);
    const json = JSON.stringify(pub);
    for (const interdit of [racine, '.output', '.jsonl', T.SESSION]) assert.ok(!json.includes(interdit), `« ${interdit} » ne part pas vers la page`);

    ajoute(T.finCommande('c1', 'Attendre le rapprochement', 0, il_y_a(1)));
    m.pollFiles();
    m.majTaches(maintenant);
    assert.equal(dernier().indicateur?.compte, 0, 'l’indicateur est republié à 0');
    assert.deepEqual(
      dernier().taches?.map((t) => [t.etat, t.code]),
      [['finie', 0]],
    );

    const n = pub.length;
    m.majTaches(maintenant + 2000);
    assert.equal(pub.length, n, 'rien n’a changé : rien n’est republié');
    m.reset('s1', 'mayor');
    m.majTaches(maintenant);
    assert.deepEqual(dernier().taches, [], 'reset vide la liste');
  });

  it('redémarrage (gc-cockpit#14) : l’instantané raw, sans queue-operation, suffit ; la suite du transcript ne compte pas deux fois', () => {
    const { m, dernier } = maire('redemarrage');
    const desc = 'veille des chaînes';
    const evt = (id: string, texte: string, min: number) => T.evenement(id, desc, texte, il_y_a(min));
    const avant = [evt('m1', 'lot 1', 50), evt('m1', 'lot 2', 40), T.expiration('m1', desc, 2, il_y_a(30))];
    m.merge([
      T.lancementMonitor('tu1', desc, 'tail -f suivi.log', il_y_a(60)),
      T.resultatMonitor('tu1', 'm1', il_y_a(60)),
      ...avant.map((n, k) => (k % 2 ? T.remisePiece : T.remiseUser)(n, Date.parse(String(n.timestamp)) + 2000)),
      T.lancementMonitor('tu2', desc, 'tail -f suivi.log', il_y_a(29)),
      T.resultatMonitor('tu2', 'm2', il_y_a(29)),
    ].map(reel));
    const suite = evt('m2', 'lot 3', 5);
    ajoute(suite, T.remiseUser(suite, il_y_a(5) + 3000));
    m.pollFiles();
    m.majTaches(maintenant);
    assert.equal(dernier().indicateur?.compte, 1);
    assert.deepEqual(
      dernier().taches?.map((t) => [t.id, t.etat, t.armements, t.evenements, (t.dernier as Json | undefined)?.texte]),
      [['m2', 'en_cours', 2, 3, 'lot 3']],
    );
    ajoute(T.expiration('m2', desc, 1, il_y_a(1)));
    m.pollFiles();
    m.majTaches(maintenant);
    assert.deepEqual(
      [dernier().indicateur?.compte, dernier().taches?.map((t) => [t.etat, t.evenements])],
      [0, [['expiree', 3]]],
    );
  });

  it('un seul sujet republié quand l’autre n’a pas changé ; la sortie n’est relue que si le fichier change', () => {
    const { m, pub, dernier } = maire('republie');
    writeFileSync(join(tasks, 'c2.output'), 'un\n');
    m.merge([T.lancementBash('tu2', 'Suivre', 'tail -f x', il_y_a(3)), T.resultatBash('tu2', 'c2', il_y_a(3))].map(reel));
    m.majTaches(maintenant);
    appendFileSync(join(tasks, 'c2.output'), 'deux\n');
    m.majTaches(maintenant);
    assert.deepEqual(dernier().taches?.[0].sortie, ['un', 'deux']);
    const dernierePub = pub.at(-1);
    assert.ok(dernierePub?.vue && dernierePub.indicateur === undefined, 'indicateur inchangé : non republié');
  });

  it('une surveillance : sa sortie se déduit du dossier tasks annoncé par une autre tâche', () => {
    const { m, dernier } = maire('surveillance');
    writeFileSync(join(tasks, 'c3.output'), '');
    writeFileSync(join(tasks, 'mon1.output'), 'evt a\nevt b\n');
    m.merge(
      [T.lancementBash('tu3', 'Commande', 'true', il_y_a(9)), T.resultatBash('tu3', 'c3', il_y_a(9)), T.lancementMonitor('tum', 'Veille', 'tail -f s.log', il_y_a(8)), T.resultatMonitor('tum', 'mon1', il_y_a(8))].map(reel),
    );
    m.majTaches(maintenant);
    const veille = dernier().taches?.find((t) => t.sorte === 'surveillance');
    assert.deepEqual(veille?.sortie, ['evt a', 'evt b']);
  });

  it('un sous-agent : sa dernière action, mise en forme, jamais l’entrée brute ni le chemin du lien', () => {
    const { m, pub, dernier } = maire('agent');
    const sous = join(subagents, 'agent-ag1.jsonl');
    writeFileSync(
      sous,
      [ln('a1', 'assistant', [{ type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'ls dossier-essai', secret: 'jamais-publie' } }])].map((x) => JSON.stringify(x)).join('\n') + '\n',
    );
    symlinkSync(sous, join(tasks, 'ag1.output'));
    m.merge([T.lancementAgent('tua', 'Explorer', il_y_a(4)), T.resultatAgent('tua', 'ag1', il_y_a(4))].map(reel));
    m.majTaches(maintenant);
    const t = dernier().taches?.[0];
    assert.deepEqual(t?.action, { nom: 'Bash', desc: '[Bash] ls dossier-essai' });
    assert.ok(!('sortie' in (t ?? {})));
    const json = JSON.stringify(pub);
    for (const interdit of ['jamais-publie', 'agent-ag1', '.jsonl', '.output']) assert.ok(!json.includes(interdit), `« ${interdit} » ne part pas vers la page`);
  });

  it('les actions d’un sous-agent sont comptées dans son transcript, en cours comme fini, et grandissent avec lui', () => {
    const { m, dernier } = maire('actions');
    const sous = (n: string) => join(subagents, `agent-${n}.jsonl`);
    writeFileSync(sous('ac1'), SA.jsonl(SA.conversation()));
    writeFileSync(sous('ac2'), SA.jsonl(SA.conversation().slice(0, 7)));
    symlinkSync(sous('ac1'), join(tasks, 'ac1.output'));
    symlinkSync(sous('ac2'), join(tasks, 'ac2.output'));
    m.merge(
      [
        T.lancementAgent321('tua', 'Premier', il_y_a(9)),
        T.resultatAgent321('tua', 'ac1', 'Premier', il_y_a(9) + 2000),
        T.lancementAgent321('tub', 'Second', il_y_a(8)),
        T.resultatAgent321('tub', 'ac2', 'Second', il_y_a(8) + 2000),
        T.finAgent321('ac1', 'tua', 'Premier', il_y_a(2)),
      ].map(reel),
    );
    m.majTaches(maintenant);
    assert.deepEqual(
      [dernier().taches?.map((t) => [t.id, t.actions]), dernier().finis?.map((t) => [t.id, t.actions])],
      [[['ac2', 1]], [['ac1', 3]]],
    );
    appendFileSync(sous('ac2'), SA.jsonl([SA.outil(1, 'tu-q', 'Read', { file_path: '/tmp/essai/x' })]));
    m.majTaches(maintenant);
    assert.equal(dernier().taches?.[0].actions, 2);
  });

  // La conversation d'un sous-agent (gc-cockpit#66) : un maire qui connaît `id`, dont le transcript est `lignes`.
  function avecAgent(nom: string, id: string, contenu: string) {
    const x = maire(nom);
    const sous = join(subagents, `agent-${id}.jsonl`);
    writeFileSync(sous, contenu);
    symlinkSync(sous, join(tasks, `${id}.output`));
    x.m.merge([T.lancementAgent321(`tu-${id}`, 'Relire', il_y_a(9)), T.resultatAgent321(`tu-${id}`, id, 'Relire', il_y_a(9) + 2000)].map(reel));
    x.m.majTaches(maintenant);
    return { ...x, sous };
  }

  it('sousAgent : la consigne à part, les tours de la conversation, la ligne 0 jamais dans les tours', () => {
    const { m } = avecAgent('sa-conv', 'sa1', SA.jsonl(SA.conversation()));
    const r = m.sousAgent('sa1');
    assert.equal(r.consigne, 'Relire le module et dire ce qui manque.');
    assert.deepEqual([r.debut, r.plus], [0, false]);
    assert.deepEqual(
      r.tours.map((t) => [t.role, t.tool ? (t.outil ? `outil:${t.outil.nom}` : 'résultat') : 'texte']),
      [['assistant', 'texte'], ['assistant', 'outil:Read'], ['user', 'résultat'], ['assistant', 'outil:Grep'], ['user', 'résultat'], ['assistant', 'outil:Bash'], ['user', 'résultat'], ['assistant', 'texte']],
    );
    assert.ok(r.tours.every((t) => !t.text.includes('Relire le module')), 'la consigne n’est pas un tour');
    assert.equal(r.tours.at(-1)?.text, 'Il manque un test pour le cas vide.');
    assert.equal(r.fin, statSync(join(subagents, 'agent-sa1.jsonl')).size);
    // sans option, le fil du maire jette toujours les lignes d'un sous-agent
    assert.deepEqual(toursBruts(SA.texte(1, 'x')), []);
    assert.equal(toursBruts(SA.texte(1, 'x'), { laterale: true }).length, 1);
  });

  it('sousAgent : suivi par décalage, « voir plus haut » jusqu’au début, une ligne n’est rendue qu’une fois', () => {
    const lignes: Json[] = [SA.consigne(1, 'Consigne')];
    for (let i = 0; i < 3000; i++) lignes.push(SA.texte(2 + i, `message numéro ${i} ${'x'.repeat(200)}`));
    const { m, sous } = avecAgent('sa-tranches', 'sa2', SA.jsonl(lignes));
    const ouverture = m.sousAgent('sa2');
    assert.ok(ouverture.plus && ouverture.debut > 0);
    assert.equal(ouverture.tours.at(-1)?.text.slice(0, 22), 'message numéro 2999 xx');
    const vus: string[] = ouverture.tours.map((t) => t.text.slice(0, 20));
    let debut = ouverture.debut;
    for (let i = 0; debut > 0; i++) {
      assert.ok(i < 100, 'la remontée boucle');
      const haut = m.sousAgent('sa2', { avant: debut });
      assert.ok(haut.debut < debut, 'chaque tranche remonte');
      vus.unshift(...haut.tours.map((t) => t.text.slice(0, 20)));
      debut = haut.debut;
    }
    assert.equal(vus.length, 3000, 'toutes les lignes, la consigne exceptée');
    assert.equal(new Set(vus).size, 3000, 'chacune une fois seulement');
    // suivi : seules les lignes nouvelles ; une ligne pas terminée attend
    const fin = ouverture.fin;
    assert.deepEqual(m.sousAgent('sa2', { apres: fin }).tours, []);
    appendFileSync(sous, SA.jsonl([SA.texte(5000, 'nouvelle')]) + JSON.stringify(SA.texte(5001, 'en cours d’écriture')));
    const suite = m.sousAgent('sa2', { apres: fin });
    assert.deepEqual(suite.tours.map((t) => t.text), ['nouvelle']);
    appendFileSync(sous, '\n');
    assert.deepEqual(m.sousAgent('sa2', { apres: suite.fin }).tours.map((t) => t.text), ['en cours d’écriture']);
    // un décalage au-delà de la taille (fichier réécrit) : rien, et la fin est la taille
    const apres = m.sousAgent('sa2', { apres: 1e12 });
    assert.deepEqual([apres.tours.length, apres.fin], [0, statSync(sous).size]);
  });

  it('sousAgent : une ligne géante au milieu — la remontée atteint le début, sans boucle, chaque côté une fois', () => {
    const lignes: (Json | string)[] = [SA.consigne(1, 'Consigne')];
    for (let i = 0; i < 40; i++) lignes.push(SA.texte(2 + i, `avant ${i}`));
    lignes.push(SA.geante(100, 700 * 1024));
    for (let i = 0; i < 40; i++) lignes.push(SA.texte(200 + i, `apres ${i}`));
    const { m } = avecAgent('sa-geante', 'sa3', SA.jsonl(lignes));
    const vus: string[] = [];
    let r = m.sousAgent('sa3');
    vus.unshift(...r.tours.map((t) => t.text));
    for (let i = 0; r.debut > 0; i++) {
      assert.ok(i < 50, 'la remontée boucle');
      const d = r.debut;
      r = m.sousAgent('sa3', { avant: d });
      assert.ok(r.debut < d);
      vus.unshift(...r.tours.map((t) => t.text));
    }
    assert.deepEqual(vus, [...Array.from({ length: 40 }, (_, i) => `avant ${i}`), ...Array.from({ length: 40 }, (_, i) => `apres ${i}`)]);
  });

  it('sousAgent : identifiant inconnu, lien hors de subagents, avant et apres ensemble — refusés, sans aucun chemin', () => {
    const { m, journal, sous } = avecAgent('sa-refus', 'sa4', SA.jsonl(SA.conversation()));
    // un lien .output qui pointe hors du dossier subagents
    const dehors = join(racine, 'dehors-sa');
    mkdirSync(dehors, { recursive: true });
    writeFileSync(join(dehors, 'secret.jsonl'), SA.jsonl([SA.consigne(1, 'secret-du-dehors')]));
    symlinkSync(join(dehors, 'secret.jsonl'), join(tasks, 'sa5.output'));
    writeFileSync(join(tasks, 'cb9.output'), 'sortie');
    m.merge([T.lancementAgent321('tu-sa5', 'Hors', il_y_a(8)), T.resultatAgent321('tu-sa5', 'sa5', 'Hors', il_y_a(8) + 2000), T.lancementBash('tu-cb9', 'Commande', 'true', il_y_a(7)), T.resultatBash('tu-cb9', 'cb9', il_y_a(7))].map(reel));
    m.majTaches(maintenant);
    const refus = (f: () => unknown): string => {
      try {
        f();
      } catch (e) {
        return (e as Error).message;
      }
      throw new Error('aurait dû refuser');
    };
    const messages = [refus(() => m.sousAgent('inconnu')), refus(() => m.sousAgent('sa5')), refus(() => m.sousAgent('sa4', { avant: 10, apres: 10 })), refus(() => m.sousAgent('cb9'))];
    assert.deepEqual(messages.slice(0, 2), ['404 sous-agent introuvable', '404 sous-agent introuvable']);
    assert.match(messages[2], /^400 /);
    assert.equal(messages[3], '404 sous-agent introuvable', 'une tâche qui n’est pas un sous-agent');
    const tout = JSON.stringify([messages, journal, m.sousAgent('sa4')]);
    for (const interdit of [racine, tasks, subagents, TMP, sous, '.jsonl', '.output', 'secret-du-dehors']) assert.ok(!tout.includes(interdit), `« ${interdit} » ne part pas vers la page`);
  });

  it('sousAgent : une forme inconnue ne lève rien et ne donne aucun tour ; une ligne illisible est sautée', () => {
    const { m } = avecAgent('sa-inconnue', 'sa6', SA.jsonl([SA.consigne(1, 'c'), SA.inconnue(2), SA.apiRequest(3), SA.apiBlob(), { type: 'nouveau-genre', x: 1 }, '{pas du json', SA.texte(4, 'ok')]));
    assert.deepEqual(m.sousAgent('sa6').tours.map((t) => t.text), ['ok']);
  });

  it('un sous-agent lancé par un sous-agent : trouvé dans le transcript du parent, listé avec son parent, lisible', () => {
    const { m, dernier } = avecAgent('sa-enfant', SA.AGENT, SA.jsonl([...SA.conversation(), SA.lancerEnfant(1, 'tu-e', 'Enfant'), SA.resultatEnfant(2, 'tu-e', 'enf1')].map(reel))); // le fichier annoncé est celui du test
    const sousEnfant = join(subagents, 'agent-enf1.jsonl');
    writeFileSync(sousEnfant, SA.jsonl([SA.consigne(1, 'Consigne de l’enfant'), SA.texte(2, 'Réponse de l’enfant')]));
    symlinkSync(sousEnfant, join(tasks, 'enf1.output'));
    m.majTaches(maintenant); // le passage de comptage lit le transcript du parent : l'enfant entre au relevé
    m.majTaches(maintenant + 1); // et paraît au tic suivant
    const enfant = dernier().taches?.find((t) => t.id === 'enf1');
    assert.deepEqual([enfant?.parent, enfant?.agent, enfant?.etat], [SA.AGENT, 'general-purpose', 'en_cours']);
    assert.ok(!('parent' in (dernier().taches?.find((t) => t.id === SA.AGENT) ?? {})));
    const r = m.sousAgent('enf1');
    assert.deepEqual([r.consigne, r.tours.map((t) => t.text)], ['Consigne de l’enfant', ['Réponse de l’enfant']]);
    // sa fin, dans le transcript du maire, le range dans les finis, toujours sous son parent
    ajoute(T.finAgent321('enf1', 'tu-e', 'Enfant', il_y_a(1)));
    m.pollFiles();
    m.majTaches(maintenant + 2);
    assert.deepEqual(dernier().finis?.map((t) => [t.id, t.etat, t.parent]), [['enf1', 'finie', SA.AGENT]]);
  });

  it('un sous-agent fini quitte les tâches pour les finis de la session : type et modèle, jamais le chemin', () => {
    const { m, pub, dernier } = maire('finis');
    const desc = 'Relire le module';
    m.merge(
      [T.lancementAgent321('tua', desc, il_y_a(5)), T.resultatAgent321('tua', 'ag1', desc, il_y_a(5) + 2000, 'claude-haiku-5-5'), T.lancementBash('tub', 'Commande', 'true', il_y_a(4)), T.resultatBash('tub', 'c1', il_y_a(4))].map(reel),
    );
    m.majTaches(maintenant);
    assert.deepEqual([dernier().taches?.map((t) => t.id), dernier().finis, dernier().nFinis], [['c1', 'ag1'], [], 0]);
    ajoute(T.finAgent321('ag1', 'tua', desc, il_y_a(1)));
    m.pollFiles();
    m.majTaches(maintenant + 3 * 3_600_000); // 3 h plus tard : la commande en cours reste (rien ne la finit), l'agent fini aussi
    assert.deepEqual(dernier().taches?.map((t) => t.id), ['c1']);
    assert.deepEqual(
      dernier().finis?.map((t) => [t.id, t.etat, t.agent, t.modele]),
      [['ag1', 'finie', 'general-purpose', 'claude-haiku-5-5']],
    );
    assert.equal(dernier().nFinis, 1);
    const json = JSON.stringify(pub);
    for (const interdit of ['sortieFichier', '.output', tasks]) assert.ok(!json.includes(interdit), `« ${interdit} » ne part pas vers la page`);
  });

  it('un chemin annoncé hors du dossier tasks : ligne sans sortie, rien n’est lu', () => {
    const { m, dernier } = maire('hors');
    const dehors = join(racine, 'dehors');
    mkdirSync(dehors, { recursive: true });
    writeFileSync(join(tasks, 'ok.output'), 'visible\n');
    writeFileSync(join(dehors, 'c4.output'), 'secret\n');
    const hors = reel(T.resultatBash('tu4', 'c4', il_y_a(6)));
    hors.message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu4', content: `Command running in background with ID: c4. Output is being written to: ${dehors}/c4.output` }] };
    m.merge([T.lancementBash('tu0', 'Premier', 'true', il_y_a(7)), T.resultatBash('tu0', 'ok', il_y_a(7)), T.lancementBash('tu4', 'Hors', 'true', il_y_a(6))].map(reel).concat(hors));
    m.majTaches(maintenant);
    const par = Object.fromEntries((dernier().taches ?? []).map((t) => [t.id, t]));
    assert.deepEqual(par['ok'].sortie, ['visible']);
    assert.ok(par['c4'] && !('sortie' in par['c4']), 'chemin hors de tasks : rien de lu');
    assert.ok(!JSON.stringify(dernier()).includes('secret'));
  });

  it('une tâche d’un processus disparu est perdue ; le registre des sessions est un dossier explicite', () => {
    const reg = join(racine, 'sessions-perdue');
    mkdirSync(reg, { recursive: true });
    writeFileSync(join(reg, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: T.SESSION, startedAt: il_y_a(1) }));
    writeFileSync(join(reg, `${process.pid}.cle.key`), 'pas du json'); // jamais ouvert
    const { m, dernier } = maire('perdue', reg);
    m.merge([T.lancementBash('tu5', 'Orpheline', 'sleep 900', il_y_a(20)), T.resultatBash('tu5', 'c5', il_y_a(20))].map(reel));
    m.majTaches(maintenant);
    assert.deepEqual(
      dernier().taches?.map((t) => [t.id, t.etat, t.fin]),
      [['c5', 'perdue', il_y_a(1)]],
    );
    assert.equal(dernier().indicateur?.compte, 0);
    const sans = maire('sans-registre'); // pas de registre configuré : aucune détection de perte
    sans.m.merge([T.lancementBash('tu5', 'Orpheline', 'sleep 900', il_y_a(20)), T.resultatBash('tu5', 'c5', il_y_a(20))].map(reel));
    sans.m.majTaches(maintenant);
    assert.deepEqual(
      sans.dernier().taches?.map((t) => t.etat),
      ['en_cours'],
    );
    const morte = join(racine, 'sessions-morte'); // registre sans entrée vivante : la session est finie, sa dernière écriture date la perte
    mkdirSync(morte, { recursive: true });
    const finie = maire('morte', morte);
    finie.m.merge([T.lancementBash('tu5', 'Orpheline', 'sleep 900', il_y_a(20)), T.resultatBash('tu5', 'c5', il_y_a(20))].map(reel));
    finie.m.majTaches(maintenant);
    assert.deepEqual(
      finie.dernier().taches?.map((t) => [t.etat, t.fin]),
      [['perdue', statSync(tp).mtimeMs]],
    );
  });

  it('serveur et manifeste : sujets taches et indicateur, registre par défaut', async () => {
    const mod = (await import('../serveur.ts')).default;
    const sujets = mod.sujets({}, undefined); // sans projets : les cinq sujets d'avant #93 (le projet implicite)
    assert.deepEqual(Object.keys(sujets), ['etat', 'fil', 'taches', 'ecran', 'indicateur']);
    assert.deepEqual(sujets.taches, { genre: 'etat' });
    assert.deepEqual(sujets.indicateur, { genre: 'etat' });
    assert.equal(mod.defauts.sessions, '~/.claude/sessions');
    const manifeste = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'module.json'), 'utf8')) as Json;
    assert.deepEqual(manifeste.indicateur, { sujet: 'indicateur', ancre: 'maire/taches' });
    assert.equal(manifeste.version, '0.24.1'); // #131 : horloge injectable (option de construction, délai d'Échap) ; #135 : mode appel, étape 2 (le micro) ; #131 : relance d'Entrée de l'issue jamais sautée ; #127 : relance d'Entrée jamais sautée ; #126 : voix distantes par maire ; #121 : mode appel (étape 1) ; #120 : message d'office de la relance
    assert.equal(manifeste.projets, true);
    assert.deepEqual((manifeste.onglets as Json[]).map((o) => [o.id, o.panneau, o.cache]), [['maire', 'aucun', undefined], ['maire-agent', 'fixe', true]]);
    assert.ok(String(manifeste.description).length < 300);
  });
});

describe('tâches de fond (web/fil.ts)', () => {
  // Heures locales : les chaînes attendues ne dépendent pas du fuseau de la machine de test.
  const a = (h: number, min: number, s = 0) => new Date(2026, 9, 21, h, min, s).getTime();
  const tache = (t: Partial<TacheWeb>): TacheWeb => ({ id: 'b1', sorte: 'commande', description: 'Attendre le rapprochement', etat: 'en_cours', debut: a(11, 38, 1), ...t });
  // Ce que le serveur publie doit rester assignable au type de la page (vérifié à la compilation).
  const _vue: TacheWeb = {} as TacheVue;
  void _vue;

  it('EX-001 : commande finie, code et durée', () => {
    assert.equal(texteEtat(tache({ etat: 'finie', code: 0, fin: a(11, 38, 36) })), '✓ code 0 en 35 s');
  });
  it('EX-002 : surveillance expirée, armements et événements', () => {
    const t = tache({ sorte: 'surveillance', etat: 'expiree', debut: a(11, 46), fin: a(14, 16), armements: 5, evenements: 45, dernier: { texte: 'rien de neuf', a: a(14, 15) } });
    assert.equal(texteEtat(t), '⏱ expirée à 14 h 16');
    assert.equal(texteDetail(t), '5 armements · 45 événements · dernier à 14 h 15 : rien de neuf');
    assert.equal(texteDetail({ ...t, armements: 1, evenements: 1, dernier: undefined }), '1 armement · 1 événement');
  });
  it('EX-003 : surveillance arrêtée', () => {
    assert.equal(texteEtat(tache({ sorte: 'surveillance', etat: 'arretee', fin: a(14, 53) })), '■ arrêtée à 14 h 53');
  });
  it('EX-004 : sous-agent en cours, depuis quand, et son âge', () => {
    const t = tache({ sorte: 'sous-agent', debut: a(3, 23) });
    assert.equal(texteEtat(t), '● depuis 03 h 23');
    assert.equal(ageTache(t, a(3, 27)), '4 min');
    assert.equal(ageTache({ ...t, etat: 'finie' }, a(3, 27)), '');
  });
  it('EX-005 : sous-agent fini, sans code', () => {
    assert.equal(texteEtat(tache({ sorte: 'sous-agent', etat: 'finie' })), '✓ finie');
    assert.equal(texteEtat(tache({ sorte: 'sous-agent', etat: 'finie', fin: a(11, 42, 1) })), '✓ finie en 4 min');
  });
  it('EX-006 : tâche perdue', () => {
    assert.equal(texteEtat(tache({ etat: 'perdue' })), '? perdue');
  });
  it('échec : avec ou sans code', () => {
    assert.equal(texteEtat(tache({ etat: 'echouee', code: 1, fin: a(11, 38, 13) })), '✗ code 1 en 12 s');
    assert.equal(texteEtat(tache({ etat: 'echouee' })), '✗ échouée');
  });
  it('EX-008 : message d’arrêt', () => {
    assert.equal(messageArret(tache({ sorte: 'surveillance', description: 'veille des chaînes', id: 'bx9' })), 'Arrête la tâche de fond « veille des chaînes » (bx9).');
  });
  it('détail d’un sous-agent : dernière action coupée à l’affichage', () => {
    const t = tache({ sorte: 'sous-agent', action: { nom: 'Bash', desc: 'x'.repeat(2000) } });
    assert.equal(texteDetail(t), `dernière action : Bash ${'x'.repeat(200)}`);
    assert.equal(texteDetail(tache({ sorte: 'sous-agent', action: null })), '');
    assert.equal(texteDetail(tache({})), '');
  });
  it('heure : deux chiffres, heure locale', () => {
    assert.equal(heure(a(3, 5)), '03 h 05');
  });
  it('un état inconnu d’un serveur plus récent ne casse rien', () => {
    assert.equal(texteEtat(tache({ etat: 'inconnu' as never })), '');
  });
});

describe('citation dans la saisie (web/fil.ts, BR-008, OQ-004)', () => {
  const lien = (t: string) => `#maire/citer/${encodeURIComponent(t)}`;
  it('texte simple : une ligne citée, puis une ligne vide', () => {
    assert.equal(citationDepuis(lien('Le défaut est la recommandation A')), '> Le défaut est la recommandation A\n\n');
  });
  it('texte multiligne : chaque ligne citée, les lignes vides comprises', () => {
    assert.equal(citationDepuis(lien('un\n\ndeux')), '> un\n>\n> deux\n\n');
  });
  it('un « / » dans le texte encodé ne coupe pas la citation', () => {
    assert.equal(citationDepuis(lien('groupe/outil#80')), '> groupe/outil#80\n\n');
  });
  it('% invalide : null', () => {
    assert.equal(citationDepuis('#maire/citer/100%'), null);
  });
  it('autre détail, autre onglet ou texte vide : null', () => {
    assert.equal(citationDepuis('#maire/taches'), null);
    assert.equal(citationDepuis('#maire'), null); // l’adresse remise à `#maire` : une seconde lecture n’ajoute rien
    assert.equal(citationDepuis('#tickets/citer/x'), null);
    assert.equal(citationDepuis('#maire/citer/'), null);
    assert.equal(citationDepuis(lien('  \n ')), null);
  });
  it('texte de 5 000 caractères : coupé à 1 000', () => {
    assert.equal(citationDepuis(lien('x'.repeat(5000))), `> ${'x'.repeat(1000)}\n\n`);
  });
  it('ajout au brouillon : séparé par une ligne vide, brouillon vide laissé tel quel', () => {
    assert.equal(ajouterCitation('', '> a\n\n'), '> a\n\n');
    assert.equal(ajouterCitation('début', '> a\n\n'), 'début\n\n> a\n\n');
  });
});

describe('city suivie sans `city` dans la config (#49)', () => {
  it('0 city : erreur ; 1 : celle-là ; 2 : erreur lisible, aucun choix au hasard ; city nommée : sans lecture', async () => {
    let cities: Json[] = [];
    const vus: string[] = [];
    const srv = createServer((req, rep) => {
      vus.push(req.url ?? '');
      rep.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ items: cities }));
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    const api = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const m = new Maire(config({ api, city: '' }), sortie());
    try {
      cities = [{ name: 'arrêtée', running: false }];
      await assert.rejects(m.nomCity(), /aucune city ne tourne/);
      cities = [{ name: 'arrêtée', running: false }, { name: 'a', running: true }];
      assert.equal(await m.nomCity(), 'a');
      cities = [{ name: 'a', running: true }, { name: 'b', running: true }];
      await assert.rejects(m.nomCity(), /plusieurs cities tournent \(a, b\) : fixe `city` dans la config/);
      const n = vus.length;
      assert.equal(await new Maire(config({ api, city: 'b' }), sortie()).nomCity(), 'b');
      assert.equal(vus.length, n, 'city nommée : pas de /v0/cities');
    } finally {
      srv.close();
    }
  });
});

describe('pièces jointes dans le message (gc-cockpit#54)', () => {
  let k = 0;
  const lignesPiece = /^\[Pièce jointe : .+ · .+ · .+ · \/.+\/pieces\/\d{4}-\d\d-\d\d\/[0-9a-f]{16}-.+\]$/;
  const soumis = (gc: { recu: { chemin: string; corps: Json }[] }) => gc.recu.filter((r) => r.chemin.endsWith('/submit')).map((r) => r.corps.message as string);
  async function monde(api?: string) {
    const gc = await fauxGasCity(() => []);
    const d = join(TMP, `pj${k++}`);
    const pieces = new Pieces(join(d, 'pieces'));
    const m = new Maire(config({ api: api ?? gc.api }), sortie(), d, pieces);
    m.reset('s1', 'mayor');
    m.calmeMs = 0;
    m.live = { etat: 'attente' };
    const recevoir = (nom: string, contenu = 'bonjour') => {
      const { id } = pieces.debut({ nom, type: 'text/plain', taille: contenu.length });
      pieces.morceau({ id, rang: 0, donnees: Buffer.from(contenu).toString('base64') });
      return pieces.fin({ id, sha256: createHash('sha256').update(contenu).digest('hex') }).id;
    };
    return { gc, m, pieces, recevoir, d };
  }

  it('le texte part suivi d’une ligne par pièce, composées par le serveur ; la pièce est ensuite envoyée', async () => {
    const { gc, m, pieces, recevoir, d } = await monde();
    try {
      const a = recevoir('notes.txt');
      const b = recevoir('log.log', 'x');
      assert.deepEqual(await m.envoyer('regarde ça', [a, b]), { status: 'accepted' });
      const [texte] = soumis(gc);
      const l = texte.split('\n');
      assert.equal(l[0], 'regarde ça');
      assert.equal(l[1], '');
      assert.match(l[2], lignesPiece);
      assert.match(l[2], /notes\.txt · text\/plain · 7 o · /);
      assert.match(l[3], /log\.log · text\/plain · 1 o · /);
      assert.ok(l[2].includes(join(d, 'pieces')), 'le chemin absolu est celui du dossier d’état');
      assert.equal(l.length, 4);
      await assert.rejects(m.envoyer('encore', [a]), /^Error: 409 pièce déjà envoyée/);
      assert.equal(soumis(gc).length, 1);
      assert.deepEqual(pieces.annuler(a), { ok: true }, 'une pièce envoyée reste sur le disque');
      assert.equal(readdirSync(join(d, 'pieces', readdirSync(join(d, 'pieces'))[0])).length, 2);
    } finally {
      gc.fermer();
    }
  });

  it('une pièce seule, sans texte, part ; un message sans texte ni pièce, ou une pièce inconnue ou inachevée, rien ne part', async () => {
    const { gc, m, pieces, recevoir } = await monde();
    try {
      const a = recevoir('a.txt');
      await m.envoyer('', [a]);
      assert.match(soumis(gc)[0], /^\[Pièce jointe : a\.txt/);
      await assert.rejects(m.envoyer('  ', []), /^Error: 400/);
      await assert.rejects(m.envoyer('texte', ['0123456789abcdef']), /^Error: 404 pièce inconnue ou inachevée/);
      const { id: cours } = pieces.debut({ nom: 'b.txt', type: 'text/plain', taille: 5 });
      await assert.rejects(m.envoyer('texte', [cours]), /^Error: 404 /);
      assert.equal(soumis(gc).length, 1);
    } finally {
      gc.fermer();
    }
  });

  it('une commande ! ou / portant des pièces est refusée ; la borne de 20 000 caractères est celle du texte seul', async () => {
    const { gc, m, recevoir } = await monde();
    try {
      const a = recevoir('a.txt');
      for (const c of ['/context', ' !ls']) await assert.rejects(m.envoyer(c, [a]), /^Error: 400 une commande/);
      assert.equal(soumis(gc).length, 0);
      await m.envoyer('x'.repeat(20000), [a]); // le texte seul est à la borne : les lignes s'ajoutent
      assert.ok(soumis(gc)[0].length > 20000);
      await assert.rejects(m.envoyer('x'.repeat(20001), [recevoir('b.txt')]), /^Error: 400/);
    } finally {
      gc.fermer();
    }
  });

  it('envoi refusé après coup : la pièce est libérée et part au deuxième essai, avec les mêmes lignes', async () => {
    const mort = await fauxGasCity(() => []);
    mort.fermer(); // Gas City injoignable : l'envoi échoue après la réservation
    const { gc, m, recevoir } = await monde(mort.api);
    try {
      const a = recevoir('a.txt');
      await assert.rejects(m.envoyer('texte', [a]));
      assert.equal(soumis(gc).length, 0);
      m.cfg.api = gc.api; // Gas City revient
      assert.deepEqual(await m.envoyer('texte', [a]), { status: 'accepted' });
      assert.equal(soumis(gc).length, 1);
      // question ouverte : refus avant toute réservation
      const b = recevoir('b.txt');
      const ouverte = m.question;
      m.question = () => ({ id: 'q', questions: [] });
      await assert.rejects(m.envoyer('texte', [b]), /^Error: 409 question ouverte/);
      m.question = ouverte;
      assert.deepEqual(await m.envoyer('texte', [b]), { status: 'accepted' });
    } finally {
      gc.fermer();
    }
  });

  it('deux envois simultanés de la même pièce : un seul part', async () => {
    const { gc, m, recevoir } = await monde();
    try {
      const a = recevoir('a.txt');
      const r = await Promise.allSettled([m.envoyer('un', [a]), m.envoyer('deux', [a])]);
      assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
      const refus = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
      assert.match(String(refus.reason), /^Error: 409 pièce déjà envoyée/);
      assert.equal(soumis(gc).length, 1);
    } finally {
      gc.fermer();
    }
  });

  it('sans module de pièces : 503 ; le journal des envois garde le message complet (mode 600)', async () => {
    const gc = await fauxGasCity(() => []);
    const d = join(TMP, `pj${k++}`);
    const sans = new Maire(config({ api: gc.api }), sortie(), d);
    sans.reset('s1', 'mayor');
    try {
      await assert.rejects(sans.envoyer('texte', ['0123456789abcdef']), /^Error: 503 pièces jointes indisponibles/);
    } finally {
      gc.fermer();
    }
    const { gc: gc2, m, recevoir, d: d2 } = await monde();
    try {
      await m.envoyer('avec pièce', [recevoir('a.txt')]);
      const ligneJournal = JSON.parse(readFileSync(join(d2, 'envois.jsonl'), 'utf8').trim()) as { texte: string };
      assert.match(ligneJournal.texte, /^avec pièce\n\n\[Pièce jointe : a\.txt/);
      assert.equal(statSync(join(d2, 'envois.jsonl')).mode & 0o777, 0o600);
    } finally {
      gc2.fermer();
    }
  });
});

describe('sans le superviseur (#69)', () => {
  interface SessionTmux {
    nom: string;
    gabarit: string;
    sid: string;
    cree?: number;
  }
  // tmux factice : `list-sessions` et `show-environment` d'une liste de sessions ; les appels sont gardés.
  class TmuxFactice extends Maire {
    appels: string[][] = [];
    sessions: SessionTmux[];
    ecran = '';
    zone = '';
    tampon = '';
    constructor(sessions: SessionTmux[], o: Partial<ConfigMaire> = {}, x = sortie()) {
      super(config(o), x);
      this.sessions = sessions;
    }
    override async tmux(args: string[], stdin?: string): Promise<string> {
      this.appels.push(args);
      if (args[0] === 'list-sessions') return this.sessions.map((s) => `${s.nom} ${s.cree ?? 1}`).join('\n') + '\n';
      if (args[0] === 'show-environment') {
        const v = args[3];
        const s = this.sessions.find((x) => `=${x.nom}` === args[2]);
        assert.equal(args.length, 4, 'toujours un nom de variable, jamais `-g` ni toute la liste');
        assert.ok(args[1] === '-t' && (v === 'GC_TEMPLATE' || v === 'GC_SESSION_ID'));
        if (!s) throw new Error('tmux show-environment : can\'t find session');
        return v === 'GC_TEMPLATE' ? `GC_TEMPLATE=${s.gabarit}\n` : `GC_SESSION_ID=${s.sid}\n`;
      }
      if (args[0] === 'capture-pane') return `${this.ecran}\n───\n❯ ${this.zone}\n───\n  ⏵⏵ bypass permissions on`;
      if (args[0] === 'load-buffer') this.tampon = stdin ?? '';
      else if (args[0] === 'paste-buffer') this.zone = this.tampon;
      else if (args[0] === 'send-keys' && args[1] === 'Enter') this.zone = '';
      return '';
    }
  }
  const maireA = { nom: 'maire-a', gabarit: 'mayor', sid: 's-a' };

  it('découverte par tmux : le gabarit voulu, sans aucune requête à l’API ; noms et identifiants douteux ignorés', async () => {
    const m = new TmuxFactice([
      { nom: 'worker-1', gabarit: 'worker', sid: 'w1' },
      { nom: 'a:b', gabarit: 'mayor', sid: 'x1' }, // `:` dans le nom
      { nom: 'n'.repeat(200), gabarit: 'mayor', sid: 'x2' },
      { nom: 'maire-z', gabarit: 'mayor', sid: '../../etc/passwd' }, // identifiant qui serait un chemin
      maireA,
    ]);
    assert.deepEqual(await m.sessionTmux(), { sid: 's-a', tmux: 'maire-a' });
    assert.ok(!m.appels.some((a) => a[0] === 'show-environment' && /[:/]/.test(a[2].slice(1))), 'un nom douteux n’arrive jamais à tmux');
    // la session suivie est revérifiée d'un seul appel
    m.reset('s-a', 'maire-a');
    m.appels = [];
    assert.deepEqual(await m.sessionTmux(), { sid: 's-a', tmux: 'maire-a' });
    assert.equal(m.appels.length, 1);
    // elle a disparu : balayage, et la nouvelle est trouvée
    m.sessions = [{ nom: 'maire-b', gabarit: 'mayor', sid: 's-b' }];
    assert.deepEqual(await m.sessionTmux(), { sid: 's-b', tmux: 'maire-b' });
    m.sessions = [];
    assert.equal(await m.sessionTmux(), null);
  });

  it('plusieurs sessions du gabarit : le crochet d’état le plus récent, sinon la plus récemment créée', async () => {
    const crochets = join(TMP, 'crochets-decouverte');
    mkdirSync(crochets, { recursive: true });
    const deux = [
      { nom: 'ancienne', gabarit: 'mayor', sid: 's-old', cree: 100 },
      { nom: 'recente', gabarit: 'mayor', sid: 's-new', cree: 200 },
    ];
    const m = new TmuxFactice(deux, { crochets });
    assert.equal((await m.sessionTmux())?.sid, 's-new', 'sans crochet : la plus récemment créée');
    writeFileSync(join(crochets, 'etat-s-old.json'), '{}');
    assert.equal((await m.sessionTmux())?.sid, 's-old', 'le crochet d’état le plus récent l’emporte');
  });

  it('tmux muet (socket absent) : null, sans texte ; l’API prend le relais et la session est trouvée', async () => {
    const m = new Maire(config({ tmux: join(TMP, 'absent.sock') }), sortie());
    assert.equal(await m.sessionTmux(), null);
    const gc = await fauxGasCity(() => []);
    const x = sortie();
    const n = new Maire(config({ api: gc.api, tmux: join(TMP, 'absent.sock') }), x);
    n.fluxMs = 200;
    const arret = new AbortController();
    const marche = n.run(arret.signal);
    try {
      const t = Date.now() + 5000;
      while (n.state.sid !== 's1' && Date.now() < t) await new Promise((r) => setTimeout(r, 20));
      assert.equal(n.state.sid, 's1');
      // #113 — prouvait : l'API prend le relais et donne la cible (`maire-essai`) alors que tmux est muet. Prouve : l'API donne la session
      // (`sid`), jamais une cible que tmux ne connaît pas ; le terminal est dit injoignable, sans nom de session.
      assert.equal(n.state.tmux, null);
      assert.equal(n.state.terminal, 'aucune-session');
    } finally {
      arret.abort();
      gc.fermer();
      await marche;
    }
  });

  it('la city lue par l’API est gardée : le socket tmux se trouve encore quand l’API ne répond plus', async () => {
    const cities: Json[] = [{ name: 'a', running: true }];
    const srv = createServer((_req, rep) => rep.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ items: cities })));
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    const api = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const m = new Maire(config({ api, city: '' }), sortie());
    assert.equal(await m.nomCity(), 'a');
    srv.close();
    srv.closeAllConnections();
    assert.equal(await m.nomCity(), 'a', 'API arrêtée : la city connue');
    const jamais = new Maire(config({ api, city: '' }), sortie());
    await assert.rejects(jamais.nomCity(), 'jamais lue : l’erreur de l’API');
  });

  // ── Le fil lu dans le fichier de conversation ──
  // Un monde de fichiers : dossier des crochets et des transcripts propres au test, crochet d'état posé à la demande.
  let nMonde = 0;
  function fichiers() {
    const racine = join(TMP, `sans-superviseur-${++nMonde}`);
    const crochets = join(racine, 'crochets');
    const transcripts = join(racine, 'projects');
    mkdirSync(crochets, { recursive: true });
    mkdirSync(join(transcripts, 'p'), { recursive: true });
    const tp = join(transcripts, 'p', 'conv.jsonl');
    return {
      crochets,
      transcripts,
      tp,
      etat: (sid: string, kw: Json = {}) => writeFileSync(join(crochets, `etat-${sid}.json`), JSON.stringify({ etat: 'attente', transcript: tp, ...kw })),
    };
  }
  const tourLigne = (i: number) => JSON.stringify(ln(`u${i}`, 'user', `t${i}:` + 'x'.repeat(900))) + '\n';
  const toursFichier = (de: number, n: number) => Array.from({ length: n }, (_, i) => tourLigne(de + i)).join('');
  const bruitFichier = (de: number, n: number) =>
    Array.from({ length: n }, (_, i) => JSON.stringify({ uuid: `q${de + i}`, type: 'queue-operation', operation: 'enqueue', content: 'y'.repeat(1000) }) + '\n').join('');
  const attendreEtat = async (ok: () => boolean, journal: string[] = [], ms = 5000) => {
    const t = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > t) throw new Error(`attente vaine ; journal : ${journal.join(' | ')}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };

  it('chargement : seule la fin du fichier est au fil (première ligne coupée jetée), « charger plus » remonte tranche par tranche, chaque tour une fois', async () => {
    const f = fichiers();
    writeFileSync(f.tp, toursFichier(0, 700)); // ≈ 650 Kio : trois tranches de 256 Kio
    f.etat('s-a');
    const m = new TmuxFactice([maireA], { crochets: f.crochets, transcripts: f.transcripts });
    m.reset('s-a', 'maire-a');
    m.pollFiles();
    assert.equal(m.source, 'fichier');
    assert.ok(m.turns.length > 200 && m.turns.length < 300, `${m.turns.length} tours dans la fenêtre`);
    assert.ok(m.turns.every((t) => /^t\d+:x{900}$/.test(t.text)), 'aucune ligne coupée au fil');
    assert.equal(m.turns.at(-1)?.text.split(':')[0], 't699');
    assert.equal(m.etat().older, true);
    const vus: string[] = m.turns.map((t) => t.text.split(':')[0]);
    let avant = m.turns[0].n;
    for (let plus = true, i = 0; plus; i++) {
      assert.ok(i < 20, 'la remontée doit finir');
      const r = await m.precedents(avant);
      assert.ok(r.tours.length <= PAGE);
      vus.unshift(...r.tours.map((t) => t.text.split(':')[0]));
      avant = r.tours[0]?.n ?? avant;
      plus = r.plus;
    }
    assert.deepEqual(vus, Array.from({ length: 700 }, (_, i) => `t${i}`), 'tout le fichier, une fois, dans l’ordre');
    assert.equal(m.etat().older, false, 'older tombe à l’octet 0');
    assert.deepEqual((await m.precedents(avant)).tours, []);
  });

  it('remontée : une tranche entière sans aucun tour est franchie ; older ne tombe qu’à l’octet 0', async () => {
    const f = fichiers();
    writeFileSync(f.tp, toursFichier(0, 300) + bruitFichier(0, 700) + toursFichier(300, 300)); // tours, ≈ 700 Kio sans tour, tours
    f.etat('s-a');
    const m = new TmuxFactice([maireA], { crochets: f.crochets, transcripts: f.transcripts });
    m.reset('s-a', 'maire-a');
    m.pollFiles();
    const vus: string[] = m.turns.map((t) => t.text.split(':')[0]);
    const depart = vus.length;
    let avant = m.turns[0].n;
    let pages = 0;
    for (let plus = true; plus; pages++) {
      assert.ok(pages < 20);
      const r = await m.precedents(avant);
      vus.unshift(...r.tours.map((t) => t.text.split(':')[0]));
      avant = r.tours[0]?.n ?? avant;
      plus = r.plus;
    }
    assert.equal(vus.length, 600, `${depart} dans la fenêtre, le reste par la remontée`);
    assert.deepEqual(vus, Array.from({ length: 600 }, (_, i) => `t${i}`));
    assert.equal(m.etat().older, false);
  });

  it('fichier de la session : une ligne ajoutée arrive en direct ; un résumé de compaction est un seul tour', async () => {
    const f = fichiers();
    writeFileSync(f.tp, toursFichier(0, 3));
    f.etat('s-a');
    const m = new TmuxFactice([maireA], { crochets: f.crochets, transcripts: f.transcripts });
    m.reset('s-a', 'maire-a');
    m.pollFiles();
    assert.equal(m.turns.length, 3);
    appendFileSync(f.tp, JSON.stringify(ln('u9', 'user', 'résumé de la conversation', undefined, { isCompactSummary: true })) + '\n' + JSON.stringify(ln('u10', 'user', 'suite')) + '\n');
    m.pollFiles();
    assert.equal(m.turns.length, 5);
    assert.equal(m.turns.filter((t) => t.text.includes('résumé')).length, 1);
    assert.equal(m.turns.at(-1)?.text, 'suite');
  });

  it('/clear : un fichier neuf dans la même session est lu depuis son début, l’ancien reste atteignable', async () => {
    const f = fichiers();
    writeFileSync(f.tp, toursFichier(0, 600)); // fenêtre : la fin ; le début reste à remonter
    f.etat('s-a');
    const m = new TmuxFactice([maireA], { crochets: f.crochets, transcripts: f.transcripts });
    m.reset('s-a', 'maire-a');
    m.pollFiles();
    const e0 = m.cle;
    const nouveauChemin = join(f.transcripts, 'p', 'apres-clear.jsonl');
    writeFileSync(nouveauChemin, JSON.stringify(ln('c0', 'user', 'après le clear')) + '\n');
    f.etat('s-a', { transcript: nouveauChemin });
    m.pollFiles();
    assert.equal(m.cle, e0, 'même fil : pas de nouvelle époque');
    assert.equal(m.turns.at(-1)?.text, 'après le clear');
    // le début de l'ancien fichier se remonte toujours, avant les tours déjà au fil
    const r = await m.precedents(m.turns[0].n);
    assert.ok(r.tours.length > 0 && r.tours.every((t) => t.text.startsWith('t')));
    assert.ok(Number(r.tours[0].text.split(':')[0].slice(1)) < Number(m.turns.find((t) => t.n > r.tours.at(-1)!.n)!.text.split(':')[0].slice(1)));
  });

  it('tâches de fond : une commande lancée avant la fenêtre, finie dedans, est relevée (sans tour)', () => {
    const f = fichiers();
    const reel = (l: Json): Json => l;
    const lignes = [T.lancementBash('tu9', 'Attendre le rapprochement', 'sleep 30', Date.now() - 600_000), T.resultatBash('tu9', 'c9', Date.now() - 600_000)].map(reel);
    writeFileSync(f.tp, lignes.map((l) => JSON.stringify(l) + '\n').join('') + toursFichier(0, 600) + JSON.stringify(T.finCommande('c9', 'Attendre le rapprochement', 0, Date.now() - 1000)) + '\n');
    f.etat('s-a');
    const pub: { taches: Json[] }[] = [];
    const m = new TmuxFactice([maireA], { crochets: f.crochets, transcripts: f.transcripts }, { ...sortie(), taches: (vue: unknown) => void (vue && pub.push(vue as never)) } as never);
    m.reset('s-a', 'maire-a');
    m.pollFiles();
    assert.ok(!m.turns.some((t) => t.text.includes('sleep 30')), 'le lancement n’est pas dans la fenêtre');
    m.majTaches();
    assert.deepEqual(
      pub.at(-1)?.taches.map((t) => [t.id, t.description, t.etat, t.code]),
      [['c9', 'Attendre le rapprochement', 'finie', 0]],
    );
  });

  it('superviseur arrêté : le fil se charge, suit en direct, remonte l’historique', async () => {
    const f = fichiers();
    writeFileSync(f.tp, toursFichier(0, 600));
    f.etat('s-a');
    const mort = await fauxGasCity(() => []);
    mort.fermer();
    const x = sortie();
    const m = new TmuxFactice([maireA], { api: mort.api, crochets: f.crochets, transcripts: f.transcripts }, x);
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    try {
      await attendreEtat(() => m.state.sid === 's-a' && m.turns.length > 0, x.s.journal);
      assert.equal(m.state.tmux, 'maire-a');
      assert.equal(m.source, 'fichier');
      appendFileSync(f.tp, JSON.stringify(ln('u900', 'user', 'en direct')) + '\n');
      m.pollFiles();
      assert.equal(m.turns.at(-1)?.text, 'en direct');
      const r = await m.precedents(m.turns[0].n);
      assert.equal(r.tours.length, PAGE);
    } finally {
      arret.abort();
      await marche;
    }
  });

  it('superviseur relancé : son flux rejoue tout le segment, rien ne se dédouble ni ne s’ajoute en fin de fil', async () => {
    const f = fichiers();
    writeFileSync(f.tp, toursFichier(0, 600));
    f.etat('s-a');
    const segment = toursFichier(0, 600)
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Json);
    const mort = await fauxGasCity(() => []);
    mort.fermer();
    const x = sortie();
    const m = new TmuxFactice([maireA], { api: mort.api, crochets: f.crochets, transcripts: f.transcripts }, x);
    m.fluxMs = 300;
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    const vivant = await fauxGasCity(() => segment, () => [{ id: 's-a', template: 'mayor', running: true, session_name: 'maire-a' }]);
    try {
      await attendreEtat(() => m.turns.length > 0, x.s.journal);
      const avant = m.turns.map((t) => t.text);
      (m.cfg as { api: string }).api = vivant.api; // le superviseur revient
      await attendreEtat(() => vivant.connexions() >= 2, x.s.journal); // flux ouvert, puis rouvert au silence : deux rejeux
      assert.deepEqual(
        m.turns.map((t) => t.text),
        avant,
        'le fil est celui du fichier, intact',
      );
      assert.equal(m.source, 'fichier');
    } finally {
      arret.abort();
      vivant.fermer();
      await marche;
    }
  });

  it('bascule flux → fichier : fil rechargé depuis le fichier, sans doublon ; l’état du crochet décide, pas l’activité périmée du flux', async () => {
    const f = fichiers();
    const lignes = [ln('a1', 'user', 'un'), ln('a2', 'assistant', [{ type: 'text', text: 'deux' }], 'ma')];
    writeFileSync(f.tp, [...lignes, ln('a3', 'user', 'trois')].map((l) => JSON.stringify(l) + '\n').join(''));
    const gc = await fauxGasCity(() => lignes);
    const x = sortie();
    const m = new Maire(config({ api: gc.api, crochets: f.crochets, transcripts: f.transcripts }), x);
    m.fluxMs = 5000;
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    try {
      await attendreEtat(() => m.turns.length === 2, x.s.journal);
      assert.equal(m.source, 'api');
      m.state.activity = 'idle'; // valeur du flux de Gas City, périmée
      const e0 = m.cle;
      f.etat('s1', { etat: 'travail' }); // le crochet donne son transcript : le maire travaille
      m.pollFiles();
      assert.equal(m.source, 'fichier');
      assert.notEqual(m.cle, e0, 'nouvelle époque : la page repart de la clé');
      assert.deepEqual(textes(m), ['un', 'deux', 'trois'], 'rechargé depuis le fichier, sans doublon');
      assert.equal((m.etat().live as Json).etat, 'travail', 'l’état du crochet n’est pas effacé par le rechargement');
      assert.equal(m.auRepos(), false);
      assert.deepEqual(await m.envoyer('!ls'), { status: 'en_file', id: (m.etat().file as { panneau: { id: string }[] }).panneau[0].id }, 'commande mise en file pendant le tour');
      await m.vider();
      assert.deepEqual(gc.recu, [], 'rien n’est envoyé pendant que le maire travaille');
      m.merge(lignes);
      assert.equal(m.turns.length, 3, 'le flux rejoue : doublons absorbés');
    } finally {
      arret.abort();
      gc.fermer();
      await marche;
    }
  });

  it('bascule fichier → flux : transcript perdu, le flux est raccroché et son segment remplace le fil, sans doublon', async () => {
    const f = fichiers();
    const segment = [ln('a1', 'user', 'un'), ln('a2', 'assistant', [{ type: 'text', text: 'deux' }], 'ma'), ln('a0', 'user', 'zéro, plus ancien que le fichier')];
    writeFileSync(f.tp, [segment[0], segment[1]].map((l) => JSON.stringify(l) + '\n').join(''));
    f.etat('s1');
    const gc = await fauxGasCity(() => segment);
    const x = sortie();
    const m = new Maire(config({ api: gc.api, crochets: f.crochets, transcripts: f.transcripts }), x);
    m.fluxMs = 5000;
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    try {
      await attendreEtat(() => gc.connexions() >= 1 && m.state.sid === 's1', x.s.journal);
      assert.equal(m.source, 'fichier');
      assert.deepEqual(textes(m), ['un', 'deux'], 'le flux n’a rien ajouté : le fichier est la source');
      f.etat('s1', { transcript: join(TMP, 'ailleurs-introuvable.jsonl') });
      m.pollFiles();
      await attendreEtat(() => gc.connexions() >= 2 && m.source === 'api' && m.turns.length === 3, x.s.journal);
      assert.deepEqual(textes(m), ['un', 'deux', 'zéro, plus ancien que le fichier'], 'segment du flux, une fois, dans son ordre');
    } finally {
      arret.abort();
      gc.fermer();
      await marche;
    }
  });

  // ── L'envoi quand le superviseur ne répond plus ──
  const DIALOGUE_AUTO = 'Bash command\n  rm -rf $X\nDo you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel';
  const typeFrappe = (m: TmuxFactice) => m.appels.filter((a) => ['load-buffer', 'paste-buffer', 'send-keys'].includes(a[0]));
  async function apiMorte() {
    const g = await fauxGasCity(() => []);
    g.fermer();
    return g.api;
  }

  it('envoi, connexion refusée : le message est collé dans tmux (aucun POST) ; une autre panne reste une erreur, rien de tapé', async () => {
    const m = new TmuxFactice([maireA], { api: await apiMorte() });
    m.reset('s-a', 'maire-a');
    assert.deepEqual(await m.envoyer('bonjour'), { status: 'accepted', via: 'tmux' });
    assert.deepEqual(
      typeFrappe(m).map((a) => a[0]),
      ['load-buffer', 'paste-buffer', 'send-keys'],
    );
    assert.deepEqual(typeFrappe(m)[2], ['send-keys', 'Enter']);
    // HTTP 500 : le superviseur a répondu, rien n'est tapé
    const gc = await fauxGasCity(() => []);
    const reponse = new TmuxFactice([maireA], { api: gc.api });
    reponse.reset('s-a', 'maire-a');
    gc.reglage.refus = { code: 500, corps: 'submit_failed: autre chose' };
    await assert.rejects(reponse.envoyer('bonjour'), /^Error: 500 submit_failed/);
    assert.deepEqual(typeFrappe(reponse), [], 'jamais de double envoi après une réponse du superviseur');
    gc.fermer();
    // connexion coupée en cours de requête (ECONNRESET) : la requête a pu arriver, rien n'est tapé
    const coupe = createServer((req) => req.socket.destroy());
    await new Promise<void>((ok) => coupe.listen(0, '127.0.0.1', ok));
    try {
      const c = new TmuxFactice([maireA], { api: `http://127.0.0.1:${(coupe.address() as AddressInfo).port}` });
      c.reset('s-a', 'maire-a');
      await assert.rejects(c.envoyer('bonjour'), /^Error: 502 Gas City injoignable/);
      assert.deepEqual(typeFrappe(c), []);
    } finally {
      coupe.closeAllConnections();
      coupe.close();
    }
  });

  it('envoi sans superviseur, city absente de la config et jamais lue : le repli tmux joue aussi', async () => {
    const m = new TmuxFactice([maireA], { api: await apiMorte(), city: '', tmux: join(TMP, 'factice.sock') });
    m.reset('s-a', 'maire-a');
    assert.deepEqual(await m.envoyer('bonjour'), { status: 'accepted', via: 'tmux' });
  });

  it('envoi sans superviseur : la question ouverte, l’invite à l’écran ou un pending périmé empêchent toute frappe', async () => {
    const m = new TmuxFactice([maireA], { api: await apiMorte() });
    m.reset('s-a', 'maire-a');
    m.ecran = DIALOGUE_AUTO;
    await assert.rejects(m.envoyer('oui'), /^Error: 409 le terminal du maire attend une réponse/);
    m.state.pending = { request_id: 'r1', options: ['approve'] }; // périmé : le superviseur est parti sans le dire
    await assert.rejects(m.envoyer('oui'), /^Error: 409 le terminal du maire attend une réponse/, 'l’écran est relu même avec un pending');
    assert.deepEqual(typeFrappe(m), [], 'Entrée y choisirait « Yes »');
    m.state.pending = null;
    m.ecran = '';
    m.merge([...base, ask]);
    await assert.rejects(m.envoyer('test'), /^Error: 409 question ouverte/);
    assert.deepEqual(typeFrappe(m), []);
  });

  it('réponse à une approbation sans superviseur : 502 qui renvoie au terminal ; pending remis à zéro, sans erreur', async () => {
    const m = new TmuxFactice([maireA], { api: await apiMorte() });
    m.reset('s-a', 'maire-a');
    await assert.rejects(m.approuver({ action: 'approve', request_id: 'r1' }), /^Error: 502 superviseur injoignable : réponds dans le terminal du maire/);
    m.state.pending = { request_id: 'r1', options: ['approve'] };
    await m.majInvite();
    assert.equal(m.state.pending, null, 'un pending figé bloquerait la file et afficherait des boutons morts');
    assert.equal(m.state.error, 'pas encore lu', 'la relecture du pending ne pose pas d’erreur');
  });

  it('invite à l’écran et crochet « notification » : la file attend la fin de l’invite au lieu d’échouer', async () => {
    const f = fichiers();
    writeFileSync(f.tp, toursFichier(0, 2));
    f.etat('s-a', { etat: 'notification', message: 'Claude needs your permission' });
    const m = new TmuxFactice([maireA], { api: await apiMorte(), crochets: f.crochets, transcripts: f.transcripts });
    m.calmeMs = 0;
    m.reset('s-a', 'maire-a');
    m.pollFiles();
    assert.equal(m.auRepos(), true, 'sans invite, une notification sans outil est un repos');
    m.ecran = DIALOGUE_AUTO;
    await m.majInvite();
    assert.equal(m.auRepos(), false, 'invite à l’écran : pas de repos');
    assert.equal((await m.envoyer('!ls') as Json).status, 'en_file');
    await m.vider();
    const el = (m.etat().file as { panneau: { etat: string; erreur: string | null }[] }).panneau[0];
    assert.deepEqual([el.etat, el.erreur], ['attente', null], 'ni envoi ni erreur');
    assert.deepEqual(typeFrappe(m), []);
    m.ecran = '✻ fini';
    await m.majInvite();
    await m.vider();
    assert.deepEqual(typeFrappe(m).map((a) => a[0]), ['load-buffer', 'paste-buffer', 'send-keys'], 'l’invite a disparu : la commande part');
    assert.equal((m.etat().file as { panneau: { etat: string }[] }).panneau[0].etat, 'envoi');
  });

  // ── Le panneau sans erreur de connexion ──
  it('superviseur arrêté : aucune erreur de connexion tant que le fil se lit, une ligne de journal par raison, aucun chemin publié', async () => {
    const f = fichiers();
    writeFileSync(f.tp, toursFichier(0, 5));
    f.etat('s-a');
    const x = sortie();
    const m = new TmuxFactice([maireA], { api: await apiMorte(), crochets: f.crochets, transcripts: f.transcripts }, x);
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    try {
      await attendreEtat(() => m.turns.length === 5 && m.state.api !== null, x.s.journal);
      await attendreEtat(() => m.appels.filter((a) => a[0] === 'show-environment').length >= 6, x.s.journal, 8000); // au moins quatre tours de boucle
      assert.equal(m.state.error, null, 'aucune erreur de connexion');
      assert.equal(m.state.api, 'injoignable');
      const pub = m.etat();
      assert.equal(pub.source, 'fichier');
      assert.equal(pub.api, 'injoignable');
      assert.equal(pub.error, null);
      assert.equal(x.s.journal.filter((j) => j.startsWith('reconnexion (')).length, 1, `une ligne pour des pannes identiques : ${x.s.journal.join(' | ')}`);
      for (const interdit of [TMP, '/tmp/', f.tp, '.jsonl']) assert.ok(!JSON.stringify(pub).includes(interdit) && !x.s.journal.join('\n').includes(interdit), `« ${interdit} » ne sort pas`);
    } finally {
      arret.abort();
      await marche;
    }
  });

  it('superviseur relancé puis arrêté de nouveau : rien ne se dédouble, pending repris puis remis à zéro, repère retiré puis remis', async () => {
    const f = fichiers();
    writeFileSync(f.tp, toursFichier(0, 600));
    f.etat('s-a');
    const segment = toursFichier(0, 600)
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Json);
    const x = sortie();
    const m = new TmuxFactice([maireA], { api: await apiMorte(), crochets: f.crochets, transcripts: f.transcripts }, x);
    m.fluxMs = 300;
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    const vivant = await fauxGasCity(() => segment, () => [{ id: 's-a', template: 'mayor', running: true, session_name: 'maire-a' }]);
    try {
      await attendreEtat(() => m.turns.length > 0 && m.state.api === 'injoignable', x.s.journal);
      const avant = m.turns.map((t) => t.text);
      const epoque = m.cle;
      vivant.reglage.pending = { request_id: 'r1', options: ['approve', 'deny'] };
      (m.cfg as { api: string }).api = vivant.api; // le superviseur revient
      await attendreEtat(() => m.state.api === null && m.state.pending?.request_id === 'r1', x.s.journal);
      assert.ok(x.s.journal.includes('Gas City de nouveau joignable'));
      await attendreEtat(() => vivant.connexions() >= 2, x.s.journal); // son flux a rejoué tout le segment, deux fois
      assert.deepEqual(
        m.turns.map((t) => t.text),
        avant,
        'aucun tour en double, aucun ancien tour en fin de fil',
      );
      assert.equal(m.cle, epoque, 'même époque : le fil n’a pas bougé');
      assert.equal(m.etat().api, null);
      vivant.fermer(); // le superviseur s'arrête de nouveau
      await attendreEtat(() => m.state.api !== null, x.s.journal);
      assert.equal(m.state.pending, null, 'une approbation du superviseur disparu ne reste pas affichée');
      assert.equal(m.state.error, null);
      assert.equal(m.turns.length, avant.length);
    } finally {
      arret.abort();
      vivant.fermer();
      await marche;
    }
  });

  it('fil illisible ET superviseur absent : une erreur claire, sans chemin ; aucune session nulle part : « aucune session »', async () => {
    const f = fichiers(); // aucun crochet d'état : pas de transcript annoncé
    const x = sortie();
    const m = new TmuxFactice([maireA], { api: await apiMorte(), crochets: f.crochets, transcripts: f.transcripts }, x);
    const arret = new AbortController();
    const marche = m.run(arret.signal);
    try {
      await attendreEtat(() => m.state.error !== 'pas encore lu', x.s.journal);
      assert.equal(m.state.error, 'superviseur injoignable et fichier de conversation introuvable');
      assert.equal(m.source, null);
    } finally {
      arret.abort();
      await marche;
    }
    // tmux sans session du maire, API absente : le socket tmux est absent aussi, aucun chemin ne remonte
    const y = sortie();
    const n = new Maire(config({ api: await apiMorte(), tmux: join(TMP, 'absent-69.sock') }), y);
    const arret2 = new AbortController();
    const marche2 = n.run(arret2.signal);
    try {
      await attendreEtat(() => n.state.error !== 'pas encore lu', y.s.journal);
      assert.equal(n.state.error, 'superviseur injoignable et aucune session mayor dans tmux');
      for (const interdit of [TMP, 'absent-69', '/tmp/']) assert.ok(!JSON.stringify(n.etat()).includes(interdit) && !y.s.journal.join('\n').includes(interdit), `« ${interdit} » ne sort pas`);
    } finally {
      arret2.abort();
      await marche2;
    }
    // API vivante, aucune session mayor : message clair
    const gc = await fauxGasCity(() => [], () => []);
    const z = new Maire(config({ api: gc.api, tmux: join(TMP, 'absent-69.sock') }), sortie());
    const arret3 = new AbortController();
    const marche3 = z.run(arret3.signal);
    try {
      await attendreEtat(() => z.state.error !== 'pas encore lu');
      assert.equal(z.state.error, 'aucune session mayor (tmux ni Gas City)');
    } finally {
      arret3.abort();
      gc.fermer();
      await marche3;
    }
  });

  it('mode fichier, puis la session du maire disparaît : l’erreur « aucune session » est publiée, superviseur vivant ou arrêté', async () => {
    for (const vivant of [true, false]) {
      const f = fichiers();
      writeFileSync(f.tp, toursFichier(0, 5));
      f.etat('s-a');
      const sessionsGc: Json[] = [{ id: 's-a', template: 'mayor', running: true, session_name: 'maire-a' }];
      const gc = vivant ? await fauxGasCity(() => [], () => sessionsGc) : null;
      const x = sortie();
      const m = new TmuxFactice([maireA], { api: gc?.api ?? (await apiMorte()), crochets: f.crochets, transcripts: f.transcripts }, x);
      m.fluxMs = 300;
      const arret = new AbortController();
      const marche = m.run(arret.signal);
      try {
        await attendreEtat(() => m.source === 'fichier' && m.turns.length === 5, x.s.journal);
        m.sessions.length = 0; // le maire n'est plus dans tmux…
        sessionsGc.length = 0; // …ni dans Gas City
        await attendreEtat(() => m.state.error?.startsWith('superviseur injoignable et aucune session') === true || m.state.error?.startsWith('aucune session') === true, x.s.journal);
        assert.equal(m.state.error, vivant ? 'aucune session mayor (tmux ni Gas City)' : 'superviseur injoignable et aucune session mayor dans tmux');
        assert.equal(m.state.api, vivant ? null : 'injoignable', 'le repère « sans superviseur » ne dit pas que le superviseur manque quand il répond');
        assert.equal(m.etat().error, m.state.error);
      } finally {
        arret.abort();
        gc?.fermer();
        await marche;
      }
    }
  });

  it('repère « sans superviseur » (web/fil.ts) : seulement quand le fil vient du fichier et que le superviseur ne répond pas', () => {
    assert.deepEqual(reperSansSuperviseur('fichier', 'injoignable')?.texte, 'sans superviseur');
    assert.match(reperSansSuperviseur('fichier', 'injoignable')?.titre ?? '', /terminal du maire/);
    for (const [source, api] of [['fichier', null], ['fichier', ''], ['fichier', 'flux muet depuis 30 s'], ['fichier', 'HTTP 500 sur le flux'], ['api', 'injoignable'], [null, 'injoignable'], [undefined, undefined]]) assert.equal(reperSansSuperviseur(source, api), null);
  });
});

describe('annuler, modifier un message en file chez Claude Code, interrompre le tour (#72)', () => {
  // Faux tmux qui imite la CLI sur les formes lues sur 2.1.322 : ↑ sur une saisie vide reprend TOUTE la file dans la saisie
  // (un `popAll` au transcript par élément, sauf `sansPopAll`), `C-u` efface la ligne du curseur, `BSpace` rejoint la
  // ligne précédente, Échap interrompt. Jamais une session réelle.
  class ClaudeFactice extends Maire {
    appels: string[][] = [];
    touches: string[] = []; // `send-keys`, dans l'ordre
    enFile: string[] = []; // la file de la CLI, affichée sous la saisie
    zone: string[] = ['']; // lignes de la saisie
    extra = ''; // le haut de l'écran (dialogue)
    sansPopAll = new Set<string>();
    shell = new Set<string>(); // commandes `!` en file : ↑ ne les reprend pas (relevé sur 2.1.322)
    rappel = ''; // ↑ sur une file vide rappelle ce message de l'historique
    muet = false; // ↑ sans effet
    surUp: (() => void) | null = null;
    retard: Promise<void> | null = null; // la capture d'écran de `expedier` attend : l'envoi reste « en vol »
    sid = 's1';
    lignes: Json[] = []; // le transcript, pour rejouer un redémarrage
    private k = 0;
    constructor(o: Partial<ConfigMaire> = {}, etat = '') {
      super(config(o), sortie(), etat);
      this.reset('s1', 'maire');
      this.calmeMs = 0;
      this.preuveMs = 400;
      this.graceMs = 60;
      this.toucheMs = 30;
      this.interruptionMs = 300;
      this.live = { etat: 'travail' };
    }
    ligne(op: string, content?: string): Json {
      return { type: 'queue-operation', operation: op, timestamp: new Date(Date.now() + ++this.k).toISOString(), sessionId: 's', ...(content ? { content } : {}) };
    }
    pousser(...l: Json[]): void {
      this.lignes.push(...l);
      this.merge(l);
    }
    // Message mis en file chez la CLI ; `!` retiré, comme elle le fait.
    enfiler(texte: string): void {
      this.enFile.push(texte);
      this.pousser(this.ligne('enqueue', texte));
    }
    estShell = (texte: string) => this.shell.has(texte);
    // Message du panneau : accepté et journalisé par `envoyer`, puis mis en file par la CLI.
    async depuisLePanneau(texte: string): Promise<void> {
      // Une commande `!` ou `/` pendant un tour attendrait dans la file du panneau : on la fait partir « au repos ».
      const tour = this.live;
      this.live = { etat: 'attente' };
      try {
        await this.envoyer(texte);
      } finally {
        this.live = tour;
      }
      const brut = texte.replace(/^!\s*/, '');
      if (brut !== texte) this.shell.add(brut);
      this.enfiler(brut);
    }
    ecranTexte(): string {
      const vide = this.zone.every((l) => l === '');
      const saisie = vide ? (this.enFile.length ? '❯ Press up to edit queued messages' : '❯') : this.zone.map((l, i) => (i ? '  ' : '❯ ') + l).join('\n');
      return [this.extra, ...this.enFile.map((t) => `❯ ${t}`), '──────────', saisie, '──────────', '  ⏵⏵ bypass permissions on'].join('\n');
    }
    override async tmux(args: string[]): Promise<string> {
      this.appels.push(args);
      if (args[0] === 'show-environment') return `GC_SESSION_ID=${this.sid}\n`;
      if (args[0] === 'capture-pane') {
        if (this.retard) await this.retard;
        return this.ecranTexte();
      }
      if (args[0] === 'send-keys') {
        this.touches.push(args.slice(1).join(' '));
        this.touche(args[1]);
      }
      return '';
    }
    private touche(t: string): void {
      const dernier = this.zone.length - 1;
      if (t === 'Up') {
        if (this.muet || !this.zone.every((l) => l === '')) return;
        if (this.surUp) return this.surUp();
        const pris = this.enFile.filter((x) => !this.estShell(x));
        if (pris.length) {
          this.zone = [...pris];
          this.enFile = this.enFile.filter((x) => this.estShell(x));
          this.pousser(...pris.filter((x) => !this.sansPopAll.has(x)).map((x) => this.ligne('popAll', x)));
        } else if (!this.enFile.length && this.rappel) this.zone = [this.rappel];
      } else if (t === 'C-u') this.zone[dernier] = '';
      else if (t === 'BSpace') {
        if (this.zone[dernier] === '' && dernier > 0) this.zone.pop();
        else this.zone[dernier] = this.zone[dernier].slice(0, -1);
      }
    }
  }

  const soumis = (gc: { recu: { chemin: string; corps: Json }[] }) => gc.recu.filter((r) => r.chemin.endsWith('/submit')).map((r) => r.corps.message);
  const claudeEtat = (m: Maire) => (m.etat().file as { claude: { id: string; texte: string; origine: string; shell: boolean }[] }).claude;
  const panneau = (m: Maire) => (m.etat().file as { panneau: { id: string; texte: string; etat: string }[] }).panneau;
  const journal = (d: string) => readFileSync(join(d, 'envois.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { ts: number; texte: string; annule?: boolean });
  let n = 0;
  async function monde(etat = '') {
    const gc = await fauxGasCity(() => []);
    const m = new ClaudeFactice({ api: gc.api }, etat);
    return { m, gc };
  }
  const user = (u: string, texte: string): Json => ln(u, 'user', texte);

  it('deux popAll de même contenu et de même horodatage (↑ sur deux messages identiques) : tous deux comptés quand le fil vient du fichier, dédupliqués quand il vient du flux', () => {
    const q = (op: string, ts: string, c: string): Json => ({ type: 'queue-operation', operation: op, timestamp: ts, ...(c ? { content: c } : {}) });
    const lignes = [q('enqueue', '2026-11-11T01:00:01.000Z', 'mc'), q('enqueue', '2026-11-11T01:00:02.000Z', 'mc'), q('popAll', '2026-11-11T01:00:03.000Z', 'mc'), q('popAll', '2026-11-11T01:00:03.000Z', 'mc')];
    const fichier = nouveau().m;
    fichier.source = 'fichier';
    fichier.merge(lignes);
    assert.deepEqual(claudeEtat(fichier), [], 'les deux messages sont repris');
    const flux = nouveau().m;
    flux.source = 'api';
    flux.merge(lignes);
    assert.equal(claudeEtat(flux).length, 1, 'le flux rejoue son segment : la ligne identique est écartée');
  });

  it('écran : zone de saisie entre les deux derniers filets (toutes ses lignes), saisie vide ou indication de la file, dialogues', () => {
    const e = (zone: string) => ['du texte', '──────', zone, '──────', '  ⏵⏵ bypass'].join('\n');
    assert.equal(zoneSaisie(e('❯ a\n  b')), '❯ a\n  b');
    assert.equal(zoneSaisie('pas de filet\n❯ a'), null);
    assert.equal(zoneSaisie('──────\n❯ a'), null, 'un seul filet : zone inconnue');
    assert.equal(saisieVide(e('❯')), true);
    assert.equal(saisieVide(e('❯ Press up to edit queued messages')), true);
    assert.equal(saisieVide(e('❯ Press up to edit queued messages, Enter to send them immediately')), true);
    assert.equal(saisieVide(e('❯ brouillon')), false);
    assert.equal(saisieVide(e('❯\n  deuxième ligne')), false, 'une saisie sur plusieurs lignes, vide à la première');
    assert.equal(saisieVide('pas de filet\n❯'), false, 'zone inconnue : par prudence, non vide');
    assert.equal(dialogueEcran(e('❯')), false);
    for (const d of ['Enter to select', 'Enter to confirm', 'Esc to cancel', 'Restore conversation', 'Rewind\n  Restore the code and/or conversation to the point before…\n  Enter to continue · Esc to cancel']) assert.equal(dialogueEcran(`${d}\n${e('❯')}`), true, d);
    assert.equal(dialogueEcran('Bash command\n  rm -rf $X\nDo you want to proceed?\n❯ 1. Yes\n  2. No'), true, 'invite d’autorisation');
  });

  it('annuler avant absorption : ↑ puis effacement, le popAll est vu, le message n’arrive ni au fil ni à la file, ni au journal', async () => {
    const d = join(TMP, `annule${n++}`);
    const { m, gc } = await monde(d);
    try {
      await m.depuisLePanneau('à annuler');
      assert.deepEqual(soumis(gc), ['à annuler']);
      const [e] = claudeEtat(m);
      assert.deepEqual([e.texte, e.origine], ['à annuler', 'panneau']);
      assert.deepEqual(await m.annulerClaude(e.id), { ok: true });
      assert.deepEqual(m.touches, ['Up', 'C-u'], 'Up, puis l’effacement d’une ligne : jamais d’autre touche');
      assert.ok(m.appels.every((a) => !['load-buffer', 'paste-buffer'].includes(a[0])), 'aucun texte tapé');
      assert.deepEqual(m.zone, ['']);
      assert.deepEqual(claudeEtat(m), []);
      assert.deepEqual(panneau(m), []);
      assert.ok(!m.turns.some((t) => t.text === 'à annuler'), 'jamais dans le fil');
      assert.deepEqual(journal(d), [{ ts: journal(d)[0].ts, texte: 'à annuler' }, { ts: journal(d)[1].ts, texte: 'à annuler', annule: true }]);
      assert.deepEqual(await m.historique(), [], 'l’envoi annulé n’est plus dans l’historique ↑');
      assert.equal(m['envoisPanneau'].length, 0);
      await m.vider();
      assert.deepEqual(soumis(gc), ['à annuler'], 'et rien n’est renvoyé');
    } finally {
      gc.fermer();
    }
  });

  it('après absorption : élément déjà sorti → refus dit, aucune touche ; absorbé juste après ↑ → refus dit, la saisie rappelée est effacée', async () => {
    const { m, gc } = await monde();
    try {
      await m.depuisLePanneau('déjà là');
      const id = claudeEtat(m)[0].id;
      m.pousser(m.ligne('dequeue'), user('u1', 'déjà là'));
      await assert.rejects(m.annulerClaude(id), /^Error: 409 déjà remis au maire/);
      assert.deepEqual(m.touches, [], 'rien n’est tapé');
      assert.ok(m.turns.some((t) => t.text === 'déjà là'), 'le message reste dans le fil');

      await m.depuisLePanneau('course');
      const id2 = claudeEtat(m)[0].id;
      m.rappel = 'un ancien message';
      m.surUp = () => {
        m.enFile = [];
        m.pousser(m.ligne('dequeue'), user('u2', 'course'));
        m.zone = ['un ancien message']; // ↑ sur une file vide : rappel de l’historique
      };
      await assert.rejects(m.annulerClaude(id2), /^Error: 409 déjà remis au maire/);
      assert.deepEqual(m.touches, ['Up', 'C-u']);
      assert.deepEqual(m.zone, ['']);
      assert.ok(m.turns.some((t) => t.text === 'course'));
      assert.deepEqual(panneau(m), []);
    } finally {
      gc.fermer();
    }
  });

  it('refus sans aucune touche : saisie non vide (une ou plusieurs lignes), dialogue, invite, approbation, autre source en file, session qui n’est plus celle du maire', async () => {
    const { m, gc } = await monde();
    try {
      await m.depuisLePanneau('cible');
      const id = claudeEtat(m)[0].id;
      const refus = async (motif: RegExp) => {
        await assert.rejects(m.annulerClaude(id), motif);
        await assert.rejects(m.interrompre(), motif);
        assert.deepEqual(m.touches, [], 'rien n’est tapé');
      };
      m.zone = ['brouillon'];
      await refus(/^Error: 409 la saisie/);
      m.zone = ['', 'deuxième ligne'];
      await refus(/^Error: 409 la saisie/);
      m.zone = [''];
      for (const extra of ['Enter to select', 'Enter to confirm', 'Esc to cancel', 'Restore conversation', 'Rewind\n  Restore the code and/or conversation to the point before…', 'Do you want to proceed?\n❯ 1. Yes\n  2. No']) {
        m.extra = extra;
        await refus(/^Error: 409 un dialogue/);
      }
      m.extra = '';
      m.invite = 'Do you want to proceed?';
      await refus(/^Error: 409 une question, une autorisation ou une invite/);
      m.invite = null;
      m.state.pending = { request_id: 'r1' };
      await refus(/^Error: 409 une question, une autorisation ou une invite/);
      m.state.pending = null;
      m.sid = 'autre-session';
      // #113 — prouvait : une session qui n'est plus celle du maire est refusée en 409 « recharge le panneau ». Prouve : le faux ne liste
      // plus rien qui porte l'identifiant suivi, donc rien n'est reconnu dans tmux : le geste dit « terminal du maire injoignable » (BR-10, BR-29).
      await refus(/^Error: 503 terminal du maire injoignable \(rien n’est tapé\)$/);
      m.sid = 's1';
      m.enfiler('tapé au terminal');
      await assert.rejects(m.annulerClaude(id), /^Error: 409 un message d’une autre source/);
      assert.deepEqual(m.touches, []);
      await assert.rejects(m.annulerClaude(claudeEtat(m)[1].id), /^Error: 409 ce message a été tapé dans le terminal/);
      assert.deepEqual(m.touches, []);
    } finally {
      gc.fermer();
    }
  });

  it('plusieurs éléments en file : on annule le 2e de 3 ; le 1er et le 3e reviennent en tête de la file du panneau, dans l’ordre, avec leur « / », et repartent une seule fois', async () => {
    const d = join(TMP, `plusieurs${n++}`);
    const { m, gc } = await monde(d);
    try {
      await m.depuisLePanneau('/compact un');
      await m.depuisLePanneau('deux');
      await m.depuisLePanneau('trois');
      const deja = soumis(gc).length;
      const [a, b, c] = claudeEtat(m);
      assert.deepEqual([a.texte, b.texte, c.texte], ['/compact un', 'deux', 'trois']);
      assert.deepEqual(await m.annulerClaude(b.id), { ok: true });
      assert.deepEqual(m.touches, ['Up', 'C-u', 'BSpace', 'C-u', 'BSpace', 'C-u'], 'trois lignes effacées à l’alternance');
      assert.deepEqual(m.zone, ['']);
      assert.deepEqual(claudeEtat(m), []);
      assert.deepEqual(panneau(m).map((e) => [e.texte, e.etat]), [['/compact un', 'attente'], ['trois', 'attente']]);
      assert.deepEqual(m['envoisPanneau'], [], 'aucun des trois n’est « parti »');
      m.live = { etat: 'attente' };
      await m.vider();
      assert.deepEqual(soumis(gc).slice(deja), ['/compact un'], 'un seul à la fois, avec son « / »');
      m.pousser(...[{ uuid: 'lc1', type: 'system', subtype: 'local_command', timestamp: new Date().toISOString(), content: '<command-name>/compact</command-name><command-message>x</command-message><command-args>un</command-args>' }, { uuid: 'lc2', type: 'system', subtype: 'local_command', timestamp: new Date().toISOString(), content: '<local-command-stdout>ok</local-command-stdout>' }]);
      await m.vider();
      m.pousser(m.ligne('dequeue'), user('u3', 'trois'));
      await m.vider();
      await m.vider();
      assert.deepEqual(soumis(gc).slice(deja), ['/compact un', 'trois'], 'chacun une seule fois');
      assert.ok(journal(d).filter((x) => x.annule).length === 3);
    } finally {
      gc.fermer();
    }
  });

  it('commande ! en file chez Claude Code : ↑ ne la reprend pas (relevé sur 2.1.322) ; elle reste en file, ni annulable ni remise ; les autres éléments se reprennent', async () => {
    const { m, gc } = await monde();
    try {
      await m.depuisLePanneau('!echo un');
      await m.depuisLePanneau('deux');
      const [sh, deux] = claudeEtat(m) as { id: string; texte: string; shell: boolean }[];
      assert.deepEqual([sh.shell, deux.shell], [true, false]);
      await assert.rejects(m.annulerClaude(sh.id), /^Error: 409 une commande !/);
      assert.deepEqual(m.touches, [], 'rien n’est tapé pour une commande shell');
      assert.deepEqual(await m.annulerClaude(deux.id), { ok: true });
      assert.deepEqual(m.touches, ['Up', 'C-u'], 'une seule ligne dans la saisie : la commande ! n’y est pas');
      assert.deepEqual(claudeEtat(m).map((e) => e.texte), ['echo un'], 'la commande reste en file, affichée');
      assert.deepEqual(panneau(m), [], 'et n’est pas remise dans la file du panneau (elle partirait deux fois)');
      assert.deepEqual(m['envoisPanneau'].map((x) => x.texte), ['!echo un'], 'elle reste « partie »');
    } finally {
      gc.fermer();
    }
  });

  it('modifier rend le texte d’origine (avec son « / ») ; ↑ sans popAll : état inconnu, rien n’est retapé ni effacé', async () => {
    const { m, gc } = await monde();
    try {
      await m.depuisLePanneau('/compact  a');
      assert.deepEqual(await m.modifierClaude(claudeEtat(m)[0].id), { ok: true, texte: '/compact  a' });
      assert.deepEqual(claudeEtat(m), []);

      await m.depuisLePanneau('muet');
      m.muet = true;
      m.touches.length = 0;
      await assert.rejects(m.modifierClaude(claudeEtat(m)[0].id), /^Error: 502 état inconnu/);
      assert.deepEqual(m.touches, ['Up'], 'ni C-u ni BSpace : la saisie est restée vide');
      assert.equal(claudeEtat(m).length, 1, 'l’élément reste affiché en file');
    } finally {
      gc.fermer();
    }
  });

  it('élément repris sans ligne popAll (unlogged) : cible vue → les deux sont repris, l’autre remis une fois ; cible sans popAll mais saisie remplie → effacée, état inconnu, l’autre remis', async () => {
    const { m, gc } = await monde();
    try {
      await m.depuisLePanneau('cible');
      await m.depuisLePanneau('autre');
      m.sansPopAll.add('autre');
      assert.deepEqual(await m.annulerClaude(claudeEtat(m)[0].id), { ok: true });
      assert.deepEqual(m.zone, ['']);
      assert.deepEqual(claudeEtat(m), [], 'l’élément sans ligne est sorti de la file affichée');
      assert.deepEqual(panneau(m).map((e) => e.texte), ['autre']);

      const { m: m2, gc: gc2 } = await monde();
      try {
        await m2.depuisLePanneau('cible');
        await m2.depuisLePanneau('autre');
        m2.sansPopAll.add('cible');
        await assert.rejects(m2.annulerClaude(claudeEtat(m2)[0].id), /^Error: 502 état inconnu.*la saisie a été vidée/);
        assert.deepEqual(m2.zone, [''], 'jamais de texte laissé dans la saisie');
        assert.deepEqual(panneau(m2).map((e) => e.texte), ['autre']);
        assert.deepEqual(claudeEtat(m2), []);
      } finally {
        gc2.fermer();
      }
    } finally {
      gc.fermer();
    }
  });

  it('id lié au contenu : même rang mais autre texte, ou id inconnu → 404, rien de tapé', async () => {
    const { m, gc } = await monde();
    try {
      await m.depuisLePanneau('vrai');
      const [e] = claudeEtat(m);
      const rang = Number(/^c(\d+)-/.exec(e.id)?.[1]);
      for (const faux of [idClaude(rang, 'autre texte'), e.id.replace(/-.*/, '-00000000'), idClaude(rang + 40, 'vrai')]) {
        await assert.rejects(m.annulerClaude(faux), /^Error: 404/, faux);
      }
      assert.deepEqual(m.touches, []);
      assert.equal(claudeEtat(m).length, 1);
    } finally {
      gc.fermer();
    }
  });

  it('une file de panneau plus longue que 20 après remise survit au redémarrage, sans rien perdre', async () => {
    const d = join(TMP, `longue${n++}`);
    const { m, gc } = await monde(d);
    try {
      for (let k = 0; k < 20; k++) await m.envoyer(`/c${k}`); // pendant un tour : 20 commandes dans la file du panneau
      assert.equal(panneau(m).length, 20);
      const m2 = new ClaudeFactice({ api: gc.api }, d);
      assert.equal(m2['file'].length, 20);
      // trois messages remis par une annulation : 23 éléments, relus intégralement
      m['file'] = [...[1, 2, 3].map((k) => ({ id: `r${k}`, texte: `remis ${k}`, ts: 1, etat: 'attente' as const })), ...m['file']];
      m['garder']();
      const m3 = new ClaudeFactice({ api: gc.api }, d);
      assert.equal(m3['file'].length, 23);
      assert.deepEqual(m3['file'].slice(0, 3).map((e) => e.texte), ['remis 1', 'remis 2', 'remis 3']);
    } finally {
      gc.fermer();
    }
  });

  it('aucun double envoi après un redémarrage du module : file de Claude Code vide, éléments remis une fois, envoi annulé absent de l’origine', async () => {
    const d = join(TMP, `redemarrage${n++}`);
    const { m, gc } = await monde(d);
    try {
      await m.depuisLePanneau('premier');
      await m.depuisLePanneau('second');
      await m.annulerClaude(claudeEtat(m)[0].id);
      assert.deepEqual(panneau(m).map((e) => e.texte), ['second']);
      const m2 = new ClaudeFactice({ api: gc.api }, d);
      m2.merge(m.lignes); // même transcript, lignes popAll comprises
      assert.deepEqual(claudeEtat(m2), []);
      assert.deepEqual(m2['file'].map((e) => e.texte), ['second'], 'dans la file du panneau, une seule fois');
      assert.deepEqual(m2['envoisPanneau'], [], 'ni l’annulé ni le remis ne comptent comme partis');
      const deja = soumis(gc).length;
      m2.live = { etat: 'attente' };
      await m2.vider();
      await m2.vider();
      assert.deepEqual(soumis(gc).slice(deja), ['second'], 'et il part une seule fois');
    } finally {
      gc.fermer();
    }
  });

  it('un envoi en vol exclut annuler, modifier et interrompre (409, aucune touche) ; l’envoi arrive normalement', async () => {
    const { m, gc } = await monde();
    // Si une assertion échoue, l'envoi ne reste pas en vol retenu par `retard` (#112) : le `finally` le lâche et l'attend.
    let lache = () => {};
    let envoi: Promise<unknown> | undefined;
    try {
      await m.depuisLePanneau('déjà en file');
      const [e] = claudeEtat(m);
      m.live = { etat: 'attente' };
      m.retard = new Promise<void>((ok) => (lache = ok));
      envoi = m.envoyer('nouveau');
      for (const fin = Date.now() + 30_000; !m['envoisEnVol'] && Date.now() < fin; ) await new Promise((ok) => setTimeout(ok, 5));
      assert.equal(m['envoisEnVol'], 1, 'l’envoi est en vol');
      await assert.rejects(m.annulerClaude(e.id), /^Error: 409 un envoi est en cours/);
      await assert.rejects(m.modifierClaude(e.id), /^Error: 409 un envoi est en cours/);
      m.live = { etat: 'travail' };
      await assert.rejects(m.interrompre(), /^Error: 409 un envoi est en cours/);
      assert.deepEqual(m.touches, [], 'aucune touche');
      assert.equal(m['reprise'], 0, 'le verrou de reprise est rendu');
      lache();
      await envoi;
      assert.deepEqual(soumis(gc), ['déjà en file', 'nouveau']);
      assert.equal(m['envoisEnVol'], 0);
      assert.deepEqual(await m.annulerClaude(e.id), { ok: true }, 'l’envoi fini, la reprise passe');
    } finally {
      lache();
      await envoi?.catch(() => undefined);
      gc.fermer();
    }
  });

  it('interrompre : Échap seul pendant un tour ; refusé au repos, et un second Échap rapproché ne part pas', async () => {
    const { m, gc } = await monde();
    try {
      // #112 : pas de course contre la fenêtre de 300 ms. Les assertions « dans la fenêtre » se jouent sous une fenêtre large
      // (un runner qui cale ne la fait pas expirer) ; la fenêtre revient à 300 ms avant l'attente qui doit la dépasser, et
      // attendre plus longtemps que la fenêtre ne peut que l'aider.
      const fenetre = m.interruptionMs;
      m.interruptionMs = 30_000;
      assert.deepEqual(await m.interrompre(), { ok: true });
      assert.deepEqual(m.touches, ['Escape']);
      assert.ok(m.appels.every((a) => !['load-buffer', 'paste-buffer'].includes(a[0])), 'aucun texte');
      await assert.rejects(m.interrompre(), /^Error: 409 interruption déjà envoyée/);
      const doubles = await Promise.allSettled([m.interrompre(), m.interrompre()]);
      assert.deepEqual(doubles.map((r) => r.status), ['rejected', 'rejected']);
      assert.deepEqual(m.touches, ['Escape'], 'un seul Échap malgré le double clic');
      m.interruptionMs = fenetre;
      await new Promise((ok) => setTimeout(ok, fenetre + 50));
      assert.deepEqual(await m.interrompre(), { ok: true });
      assert.deepEqual(m.touches, ['Escape', 'Escape']);
      m.live = { etat: 'attente' };
      await new Promise((ok) => setTimeout(ok, fenetre + 50));
      await assert.rejects(m.interrompre(), /^Error: 409 le maire n’est pas en plein tour/);
      assert.deepEqual(m.touches, ['Escape', 'Escape']);
    } finally {
      gc.fermer();
    }
  });

  it('un message normal n’est pas collé pendant une reprise : la saisie porte les messages repris', async () => {
    const { m, gc } = await monde();
    try {
      await m.depuisLePanneau('un');
      m['reprise']++;
      await assert.rejects(m.envoyer('pendant'), /^Error: 409 annulation en cours/);
      m['reprise']--;
      assert.deepEqual(soumis(gc), ['un']);
    } finally {
      gc.fermer();
    }
  });
});
