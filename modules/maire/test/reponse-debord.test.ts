// Réponse à une question dont le dialogue déborde le terminal (gc-cockpit#115, `maire` 0.20.1). Un faux `Maire` dont `tmux()` distingue
// `capture-pane -p -J` (l'écran visible, comme avant), la ligne composée `display-message … ; capture-pane -S -120` (la lecture avec
// historique) et `send-keys`, compte les appels et lit les arguments. Jamais un vrai tmux. Noms et textes factices.
//   R-1 table de `reconnaitreDialogue`, R-2 voie d'aujourd'hui, R-3 débord reconnu, R-4 début visible sans pied, R-5 autre volet,
//   R-6 lecture illisible ou en erreur, R-7 question ou cible changée pendant la lecture, R-8 textes fermés, R-9 gabarit existant,
//   R-D ordre des gardes (400, 503, 409 avant toute lecture de plus), R-A forme de `decouperCapture`.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  dialogueOuvert,
  DIALOGUE_AUTRE_VOLET,
  DIALOGUE_INTROUVABLE,
  Maire,
  reconnaitreDialogue,
  SEUIL_MARQUE,
  type ConfigMaire,
  type Json,
  type Question,
} from '../maire.ts';
import { argsCaptureLarge, decouperCapture, historiqueDe, LIGNES_HISTORIQUE } from '../capture-large.ts';
import { ligneLiaison } from '../liaison.ts';

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-debord-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

const PIED = 'Enter to select · Tab/Arrow keys to navigate';
const ONGLETS = '←  ☐ Jalon  ☐ Décisions  ✔ Submit  →';
const Q0 = 'Quel jalon retient-on pour le prochain lot de livraison, vu les tickets restants ?';
const Q1 = 'Impose-t-on une ligne de clôture normalisée dans chaque note du dépôt ?';
const QUESTIONS: Question['questions'] = [
  {
    question: Q0,
    header: 'Jalon',
    multiSelect: false,
    options: [
      { label: 'Glisser au jalon suivant (Recommandé)', description: 'Les tickets passent au jalon suivant sans changer leur priorité.' },
      { label: 'Garder la date', description: 'Ils apparaîtront en retard dans le tableau des échéances.' },
    ],
  },
  {
    question: Q1,
    header: 'Décisions',
    multiSelect: false,
    options: [
      { label: 'Oui, ligne fixe (Recommandé)', description: 'Chaque note se termine par une ligne de clôture identique.' },
      { label: 'Non, texte libre', description: 'Chaque note garde sa propre forme de clôture.' },
    ],
  },
];
// Le haut du dialogue du premier volet, sorti de l'écran, et son bas, resté visible avec le pied.
const HAUT_0 = [ONGLETS, Q0, '❯ 1. Glisser au jalon suivant (Recommandé)', '     Les tickets passent au jalon suivant sans changer leur priorité.'];
const BAS_0 = ['   2. Garder la date', '     Ils apparaîtront en retard dans le tableau des échéances.', '   3. Type something.', '', PIED];
const ANCIEN = ['● une ancienne sortie', '● une autre', ''];
const joindre = (l: string[]) => l.join('\n') + '\n';
// Sortie de la ligne composée : la hauteur H (les lignes de `visible`), puis la capture avec historique.
const grand = (historique: string[], visible: string[]) => `${visible.length}\n${joindre([...historique, ...visible])}`;
const VISIBLE_DEBORD = joindre(BAS_0);
const HISTORIQUE_DEBORD = joindre([...ANCIEN, ...HAUT_0]);
const LARGE_DEBORD = grand([...ANCIEN, ...HAUT_0], BAS_0);

const AUTRE_SELECTEUR = ['● Je propose', '', 'Quelle couleur pour le bouton ?', '❯ 1. Bleu', '   2. Vert', '', PIED];
const INVITE = ['● Je lance une commande.', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel'];
const VOLET_2 = [ONGLETS, Q1, '❯ 1. Oui, ligne fixe (Recommandé)', '     Chaque note se termine par une ligne de clôture identique.', '   2. Non, texte libre', '', PIED];
const REVUE = ['Review your answers', '', 'Ready to submit your answers?', '❯ 1. Submit answers', '   2. Cancel', '', PIED];

describe('R-1 reconnaitreDialogue : la table', () => {
  const verdict = (visible: string[], historique: string[], q = QUESTIONS) => reconnaitreDialogue(joindre(visible), joindre(historique), q);

  it('débord : le début dans l’historique, le pied et une marque de la première question visibles → reconnu', () => {
    assert.equal(verdict(BAS_0, [...ANCIEN, ...HAUT_0]), 'reconnu');
    assert.equal(reconnaitreDialogue(VISIBLE_DEBORD, HISTORIQUE_DEBORD, QUESTIONS), 'reconnu');
  });
  it('début visible : même résultat que `dialogueOuvert`', () => {
    const entier = [...HAUT_0, ...BAS_0];
    assert.equal(verdict(entier, ANCIEN), 'reconnu');
    assert.ok(dialogueOuvert(joindre(entier), Q0));
    const sansPied = entier.filter((l) => l !== PIED);
    assert.equal(verdict(sansPied, ANCIEN), 'introuvable');
    assert.ok(!dialogueOuvert(joindre(sansPied), Q0));
  });
  it('pied absent de la partie visible, ou présent seulement dans l’historique → introuvable', () => {
    assert.equal(verdict(BAS_0.filter((l) => l !== PIED), [...ANCIEN, ...HAUT_0]), 'introuvable');
    assert.equal(verdict(BAS_0.filter((l) => l !== PIED), [...ANCIEN, PIED, ...HAUT_0]), 'introuvable', 'un pied dans l’historique ne compte jamais');
  });
  it('début absent de la lecture entière (le texte d’une réponse déjà donnée est parti) → introuvable', () => {
    assert.equal(verdict(BAS_0, ANCIEN), 'introuvable');
  });
  it('autre sélecteur visible, la question restée dans l’historique → introuvable', () => {
    assert.equal(verdict(AUTRE_SELECTEUR, [...ANCIEN, ...HAUT_0]), 'introuvable');
  });
  it('invite d’autorisation visible → introuvable, même avec une marque et un pied', () => {
    assert.equal(verdict([...BAS_0.slice(0, 2), ...INVITE, PIED], [...ANCIEN, ...HAUT_0]), 'introuvable');
  });
  it('libellés et descriptions trop courts : aucune marque, introuvable', () => {
    const courtes: Question['questions'] = [
      { question: Q0, header: '', multiSelect: false, options: [{ label: 'Oui', description: '' }, { label: 'Non', description: 'Peut-être' }] },
    ];
    assert.ok('Garder la date'.length >= SEUIL_MARQUE && 'Peut-être'.length < SEUIL_MARQUE);
    assert.equal(verdict(['   1. Oui', '   2. Non', '', PIED], [...ANCIEN, Q0], courtes), 'introuvable');
  });
  it('deux volets aux mêmes options : les marques ne distinguent rien → introuvable', () => {
    const memes: Question['questions'] = [
      { question: Q0, header: '', multiSelect: false, options: QUESTIONS[0].options },
      { question: Q1, header: '', multiSelect: false, options: QUESTIONS[0].options },
    ];
    assert.equal(verdict(BAS_0, [...ANCIEN, ...HAUT_0], memes), 'introuvable');
  });
  it('le second volet est à l’écran → autre volet', () => {
    assert.equal(verdict(VOLET_2, [...ANCIEN, ...HAUT_0]), 'autre volet');
  });
  it('des marques des deux volets à la fois → introuvable', () => {
    assert.equal(verdict([...BAS_0.slice(0, 2), ...VOLET_2.slice(2)], [...ANCIEN, ...HAUT_0]), 'introuvable');
  });
  it('écran de revue visible → autre volet ; sans pied → introuvable (toujours un refus)', () => {
    assert.equal(verdict(REVUE, [...ANCIEN, ...HAUT_0]), 'autre volet');
    assert.equal(verdict(REVUE.filter((l) => l !== PIED), [...ANCIEN, ...HAUT_0]), 'introuvable');
  });
  it('sans question : introuvable', () => {
    assert.equal(reconnaitreDialogue(VISIBLE_DEBORD, HISTORIQUE_DEBORD, []), 'introuvable');
  });
  it('une marque qui n’est que dans un autre volet ne reconnaît pas le premier', () => {
    // le début de la première question est dans l'historique, mais l'écran porte les options du second volet seulement
    assert.equal(verdict(['   1. Non, texte libre', '', PIED], [...ANCIEN, ...HAUT_0]), 'autre volet');
  });
});

describe('R-A forme de decouperCapture, historique', () => {
  it('decouperCapture ne rend toujours que { visible, large } ; l’historique est large moins l’écran', () => {
    const c = decouperCapture(LARGE_DEBORD);
    assert.ok(c);
    assert.deepEqual(Object.keys(c).sort(), ['large', 'visible']);
    assert.equal(c.visible, VISIBLE_DEBORD);
    assert.equal(historiqueDe(c), HISTORIQUE_DEBORD);
  });
});

// ── Un faux Maire : chaque commande tmux est notée, l'écran `-J` suit le nombre de touches reçues, la ligne composée rend `large`. ──
const sortie = () => ({ publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined });
const config = (): ConfigMaire => ({
  api: 'http://127.0.0.1:9',
  city: 'essai',
  modele: 'mayor',
  tmux: '/nulle/part',
  crochets: join(TMP, 'crochets'),
  transcripts: join(TMP, 'projects'),
});
const msg = (u: string, content: unknown, extra: Json = {}): Json => ({ uuid: u, type: u.startsWith('r') ? 'user' : 'assistant', timestamp: '2026-10-16T17:40:00Z', message: { role: u.startsWith('r') ? 'user' : 'assistant', id: `msg_${u}`, content }, ...extra });
const ask = (id: string, questions: Question['questions']) => msg(`a-${id}`, [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions } }]);
const repondue = (id: string) => msg(`r-${id}`, [{ type: 'tool_result', tool_use_id: id, content: 'Your questions have been answered.' }], { toolUseResult: { answers: {} } });

class Faux extends Maire {
  appels: string[][] = [];
  ecrans: string[];
  large: string | Error;
  pendantLecture: (() => void) | null = null;
  constructor(ecrans: string[], large: string | Error, questions = QUESTIONS) {
    super(config(), sortie());
    this.ecrans = ecrans;
    this.large = large;
    this.reset('s1', 'mayor');
    this.merge([ask('toolu_q1', questions)]);
  }
  get frappes() {
    return this.appels.filter((a) => a[0] === 'send-keys').map((a) => a.slice(1));
  }
  get larges() {
    return this.appels.filter((a) => a[0] === 'display-message');
  }
  override async tmux(args: string[]): Promise<string> {
    this.appels.push(args);
    if (args[0] === 'send-keys') return '';
    if (args[0] === 'display-message') {
      this.pendantLecture?.();
      if (this.large instanceof Error) throw this.large;
      return this.large;
    }
    return this.ecrans[Math.min(this.frappes.length, this.ecrans.length - 1)];
  }
}
const REPONSES = [{ option: 1 }, { option: 2 }];
// La suite d'écrans d'une réponse aux deux volets : le dialogue, un écran changé par touche, l'écran de revue, la fermeture.
const suite = (premier: string) => [premier, premier + '\n(volet 2)', 'Review your answers\nReady to submit your answers?\n❯ 1. Submit answers', '● User answered'];
const refus: string[] = []; // tous les messages de refus des essais R-3 à R-7, balayés par R-8
const refuse = async (f: Faux, attendu: RegExp | string, reponses: unknown = REPONSES) => {
  try {
    await f.repondre('toolu_q1', reponses, 50);
  } catch (e) {
    const m = (e as Error).message;
    refus.push(m);
    if (typeof attendu === 'string') assert.equal(m, `409 ${attendu}`);
    else assert.match(m, attendu);
    return;
  }
  assert.fail('la réponse aurait dû être refusée');
};

describe('R-2 la voie d’aujourd’hui : une capture, aucune lecture de plus', () => {
  it('un dialogue dont le début est visible est reconnu par la capture -J seule, mêmes touches', async () => {
    const f = new Faux(suite(joindre([...HAUT_0, ...BAS_0])), 'inutilisé');
    assert.deepEqual(await f.repondre('toolu_q1', REPONSES, 10_000), { ok: true });
    assert.deepEqual(f.larges, [], 'aucune ligne composée');
    assert.ok(f.appels.every((a) => a[0] === 'capture-pane' || a[0] === 'send-keys'));
    assert.deepEqual(f.frappes, [['-l', '1'], ['-l', '2'], ['-l', '1']]);
  });
});

describe('R-3 un dialogue qui déborde est reconnu', () => {
  it('une lecture avec historique, les mêmes touches, revue validée, fermeture vérifiée, question retirée', async () => {
    const f = new Faux(suite(VISIBLE_DEBORD), LARGE_DEBORD);
    assert.deepEqual(await f.repondre('toolu_q1', REPONSES, 10_000), { ok: true });
    assert.equal(f.larges.length, 1, 'une seule lecture avec historique');
    assert.deepEqual(f.larges[0], argsCaptureLarge('mayor'));
    assert.equal(f.larges[0].at(-1), `-${LIGNES_HISTORIQUE}`);
    assert.equal(f.larges[0].at(-1), '-120');
    assert.deepEqual(f.frappes, [['-l', '1'], ['-l', '2'], ['-l', '1']], 'les touches de touchesReponse, rien d’autre');
    assert.equal(f.etat().question, null, 'répondue ici : retirée du panneau');
    // la lecture avec historique vient avant toute frappe
    assert.ok(f.appels.findIndex((a) => a[0] === 'display-message') < f.appels.findIndex((a) => a[0] === 'send-keys'));
  });
});

describe('R-4 début visible mais pas de pied : refus tout de suite', () => {
  it('aucune lecture de plus, aucune frappe', async () => {
    const f = new Faux([joindre([...HAUT_0, ...BAS_0.filter((l) => l !== PIED)])], LARGE_DEBORD);
    await refuse(f, DIALOGUE_INTROUVABLE);
    assert.deepEqual(f.larges, []);
    assert.deepEqual(f.frappes, []);
  });
});

describe('R-5 dialogue resté sur un autre volet', () => {
  it('refus par le texte fermé, aucune frappe, aucune reprise', async () => {
    const f = new Faux([joindre(VOLET_2)], grand([...ANCIEN, ...HAUT_0], VOLET_2));
    await refuse(f, DIALOGUE_AUTRE_VOLET);
    assert.equal(f.larges.length, 1);
    assert.deepEqual(f.frappes, []);
    const g = new Faux([joindre(REVUE)], grand([...ANCIEN, ...HAUT_0], REVUE));
    await refuse(g, DIALOGUE_AUTRE_VOLET);
    assert.deepEqual(g.frappes, [], 'l’écran de revue : rien tapé, pas même « 1 »');
  });
});

describe('R-6 lecture illisible ou en erreur', () => {
  it('hauteur illisible, capture plus courte que l’écran, sortie vide → introuvable, rien tapé', async () => {
    for (const large of [`x\n${HISTORIQUE_DEBORD}`, `24\n${joindre(BAS_0)}`, '', '0\n\n', `24\n${joindre(BAS_0).trimEnd()}`]) {
      const f = new Faux([VISIBLE_DEBORD], large);
      await refuse(f, DIALOGUE_INTROUVABLE);
      assert.deepEqual(f.frappes, [], JSON.stringify(large.slice(0, 20)));
    }
  });
  it('une erreur de tmux remonte, rien tapé, jamais une reconnaissance', async () => {
    const f = new Faux([VISIBLE_DEBORD], new Error('tmux display-message : erreur'));
    await refuse(f, /tmux display-message : erreur/);
    assert.deepEqual(f.frappes, []);
  });
});

describe('R-7 la question ou la cible change pendant la lecture', () => {
  it('question close pendant la lecture → 409 « question close ou changée », rien tapé', async () => {
    const f = new Faux([VISIBLE_DEBORD], LARGE_DEBORD);
    f.pendantLecture = () => f.merge([repondue('toolu_q1')]);
    await refuse(f, /^409 question close ou changée/);
    assert.deepEqual(f.frappes, []);
  });
  it('cible changée pendant la lecture → 409 cible changée, rien tapé', async () => {
    const f = new Faux([VISIBLE_DEBORD], LARGE_DEBORD);
    f.pendantLecture = () => void (f.state.tmux = 'autre-session');
    await refuse(f, /^409 la session tmux du maire a changé pendant le geste \(rien n’est tapé\)$/);
    assert.deepEqual(f.frappes, []);
  });
});

describe('R-D ordre des gardes : la lecture de plus vient après 409, 400 et 503', () => {
  it('question changée, réponses refusées (400), pas de cible (503) : aucun appel à tmux', async () => {
    const f = new Faux([VISIBLE_DEBORD], LARGE_DEBORD);
    await assert.rejects(f.repondre('autre', REPONSES), /^Error: 409 question close ou changée/);
    await assert.rejects(f.repondre('toolu_q1', [{ option: 9 }, { option: 2 }]), /^Error: 400/);
    assert.deepEqual(f.appels, [], '409 et 400 avant toute capture');
    f.state.tmux = null;
    await assert.rejects(f.repondre('toolu_q1', REPONSES), /^Error: 503 terminal du maire injoignable \(rien n’est tapé\)$/);
    assert.deepEqual(f.appels, [], '503 avant toute capture');
  });
});

describe('R-8 les textes de refus sont fermés', () => {
  it('aucun texte d’écran, de question, d’option ni de session dans les deux constantes ni dans les refus des essais', () => {
    assert.match(DIALOGUE_INTROUVABLE, /^dialogue introuvable à l’écran du maire \(rien n’est tapé\) : réponds dans le terminal$/);
    assert.match(DIALOGUE_AUTRE_VOLET, /^le dialogue du maire n’est plus sur sa première question \(rien n’est tapé\) : finis d’y répondre dans le terminal$/);
    const interdits = [
      ...QUESTIONS.flatMap((q) => [q.question, q.header, ...q.options.flatMap((o) => [o.label, o.description])]),
      ...ANCIEN,
      ...HAUT_0,
      ...BAS_0,
      'mayor',
      'nulle',
      'autre-session',
    ].filter((t) => t.trim().length >= 4);
    assert.ok(refus.length >= 8, `les refus des essais précédents sont balayés (${refus.length})`);
    for (const m of [DIALOGUE_INTROUVABLE, DIALOGUE_AUTRE_VOLET, ...refus]) {
      for (const t of interdits) assert.ok(!m.includes(t), `« ${t} » dans le refus « ${m} »`);
    }
  });
});

describe('R-9 la lecture passe par un gabarit qui existe déjà', () => {
  it('argsCaptureLarge est la ligne composée du guet ; la liaison la connaît ; la lecture n’est pas un geste d’écran', async () => {
    assert.deepEqual(argsCaptureLarge('s1'), ['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', 's1', '-p', '-S', '-120']);
    assert.notEqual(ligneLiaison(argsCaptureLarge('s1'), 's1'), null);
    assert.equal(ligneLiaison(argsCaptureLarge('s1; x'), 's1; x'), null, 'une cible hors RE_ID ne fait aucune ligne');
    // refus après lecture : l'époque d'écran ne bouge pas (seule une frappe la fait bouger)
    const f = new Faux([joindre(VOLET_2)], grand([...ANCIEN, ...HAUT_0], VOLET_2));
    const epoque = () => (f as unknown as { epoqueEcran: number }).epoqueEcran;
    const avant = epoque();
    await refuse(f, DIALOGUE_AUTRE_VOLET);
    assert.equal(epoque(), avant, 'display-message n’est pas dans GESTES_ECRAN');
  });
});
