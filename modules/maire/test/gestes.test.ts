// gc-cockpit#110, WI-2 : les gestes de la barre côté serveur. La table fermée `GESTES`, le jugement pur (`refusGeste`, `gestesPossibles`),
// la commande `geste` (`fond`, `retour`) contre un tmux factice qui note chaque appel, la garde d'exécution de `run-shell`, le champ
// `gestes` de l'état et le journal. Un tmux factice par maire ; noms factices seulement (`mayor`, `s1`).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { GESTES, gestesPossibles, LIGNE_RETOUR, Maire, NOMS_GESTES, RE_FOND, refusGeste, TOUCHES, TOUCHES_GESTES, type ConfigMaire, type EtatGeste } from '../maire.ts';
import * as E from './fixtures-ecrans.ts';
import { attendre, MaireMesure, monde, TEXTE } from './fixtures-envoi.ts';
import { idClaude, type EvtFile } from '../file.ts';

const config: ConfigMaire = { api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: '/nulle/part/crochets', transcripts: '/nulle/part/projets' };

// Le vrai `Maire` (donc le vrai `tmux()` et sa garde d'exécution) ; seul le lancement du processus (`execTmux`) est remplacé.
class Gestuel extends Maire {
  ecran = E.SAISIE;
  appels: string[][] = [];
  journal: string[] = [];
  constructor() {
    super(config, { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: (m: string) => void this.journal.push(m) }, '');
    this.reset('s1', 'mayor');
    this.confirmeMs = 5;
    this.ecranMs = 5;
    this.toucheEcranMs = 0;
    this.interruptionMs = 40;
  }
  protected override async execTmux(args: string[]): Promise<string> {
    this.appels.push(args);
    if (args[0] === 'capture-pane') return this.ecran;
    if (args[0] === 'list-sessions') return 'mayor 1\n';
    if (args[0] === 'show-environment') return args[3] === 'GC_TEMPLATE' ? 'GC_TEMPLATE=mayor\n' : 'GC_SESSION_ID=s1\n';
    return '';
  }
  get frappes(): string[][] {
    return this.appels.filter((a) => a[0] === 'send-keys' || a.includes('send-keys'));
  }
  enTour(): void {
    (this as unknown as { live: object }).live = { etat: 'travail' };
  }
  auCalme(): void {
    (this as unknown as { live: object }).live = { etat: 'attente' };
  }
}
const unMaire = (ecran = E.SAISIE, tour = false): Gestuel => {
  const m = new Gestuel();
  m.ecran = ecran;
  if (tour) m.enTour();
  else m.auCalme();
  return m;
};
const dort = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lireSource = (f: string): string => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
// Retire les commentaires (`//` en fin de ligne ou de ligne, `/* */`) : ce qui reste est du code.
const sansCommentaires = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const ETAT: EtatGeste = { tmux: 'mayor', sid: 's1', attente: false, repos: true, fileClaude: 0, occupe: false, echapRecent: false };

describe('la table fermée des gestes (#110)', () => {
  it('trois gestes, dans l’ordre de la barre, leurs touches tirées de TOUCHES_GESTES', () => {
    assert.deepEqual(NOMS_GESTES, ['interrompre', 'fond', 'retour']);
    assert.deepEqual(GESTES.interrompre.touches, ['Escape']);
    assert.deepEqual(GESTES.fond.touches, ['C-b']);
    assert.deepEqual(GESTES.retour.touches, ['Escape', 'Escape']);
    for (const n of NOMS_GESTES) for (const t of GESTES[n].touches) assert.ok((TOUCHES_GESTES as readonly string[]).includes(t), `${n} : ${t}`);
    assert.deepEqual([...TOUCHES_GESTES], ['Escape', 'C-b']);
    assert.ok(!(TOUCHES as readonly string[]).includes('C-b'), '`touches` n’accepte jamais C-b');
  });

  it('jamais C-c (R-G3) : aucune touche de aucune liste, ni dans le code hors commentaires', () => {
    const interdit = /^(?:\^c|\\x03|c-c)$/i;
    for (const n of NOMS_GESTES) for (const t of GESTES[n].touches) assert.ok(!interdit.test(t), `${n} : ${t}`);
    for (const t of [...TOUCHES, ...TOUCHES_GESTES]) assert.ok(!interdit.test(t), t);
    for (const t of LIGNE_RETOUR('mayor')) assert.ok(!interdit.test(t), t);
    for (const f of ['maire.ts', 'liaison.ts', 'serveur.ts']) {
      const code = sansCommentaires(lireSource(f));
      assert.ok(!/['"`]C-c['"`]/i.test(code), `${f} ne contient pas la touche d’interruption du programme`);
      assert.ok(!/\\x03|\\u0003/.test(code), `${f} ne contient pas l’octet 3`);
    }
  });

  it('deux Échap : au plus un par geste, sauf `retour` qui en a exactement deux (R-G4, suites de touches)', () => {
    for (const n of NOMS_GESTES) assert.equal(GESTES[n].touches.filter((t) => t === 'Escape').length, n === 'retour' ? 2 : n === 'fond' ? 0 : 1, n);
    const ligne = LIGNE_RETOUR('mayor');
    assert.equal(ligne.filter((x) => x === 'Escape').length, 2);
    assert.equal(ligne.filter((x) => x === 'send-keys').length, 2);
    assert.ok(!ligne.some((x) => /^(?:Enter|C-m|C-j)$/.test(x)), 'jamais Entrée');
  });

  it('`run-shell` n’existe qu’une fois dans le code, dans LIGNE_RETOUR ; ESPACE_RETOUR est un littéral numérique (R-G10 c)', () => {
    for (const f of ['maire.ts', 'liaison.ts', 'serveur.ts']) {
      const code = sansCommentaires(lireSource(f));
      assert.equal(code.split('run-shell').length - 1, f === 'maire.ts' ? 1 : 0, `${f} : occurrences de run-shell`);
    }
    const m = /const ESPACE_RETOUR = '([^']*)';/.exec(sansCommentaires(lireSource('maire.ts')));
    assert.ok(m && /^\d+(\.\d+)?$/.test(m[1]), 'ESPACE_RETOUR littéral numérique');
    assert.deepEqual(LIGNE_RETOUR('mayor'), ['send-keys', 'Escape', ';', 'run-shell', `sleep ${m?.[1]}`, ';', 'send-keys', '-t', 'mayor', 'Escape']);
  });

  it('RE_FOND reconnaît l’indication déduite, et rien d’autre', () => {
    for (const ok of ['ctrl+b ctrl+b to run in background', 'ctrl+b to background', 'ctrl+b ctrl+b (twice) to run in background', 'Running… (12s · ctrl+b ctrl+b to run in background)']) assert.ok(RE_FOND.test(ok), ok);
    for (const non of ['ctrl+c to run in background', 'esc to interrupt', 'ctrl+b to cycle', 'ctrl+bb to background', '']) assert.ok(!RE_FOND.test(non), non);
  });
});

describe('le jugement des gestes sur une capture (`refusGeste`, `gestesPossibles`)', () => {
  it('tour sans commande au premier plan : interrompre seul', () => {
    const tour = { ...ETAT, repos: false };
    assert.deepEqual(gestesPossibles(E.TOUR_EN_COURS, tour), ['interrompre']);
    assert.equal(refusGeste('fond', E.TOUR_EN_COURS, tour), 'etat');
    assert.equal(refusGeste('retour', E.TOUR_EN_COURS, tour), 'etat');
  });

  it('commande au premier plan : interrompre et fond', () => {
    assert.deepEqual(gestesPossibles(E.PREMIER_PLAN, { ...ETAT, repos: false }), ['interrompre', 'fond']);
  });

  it('au repos, saisie vide, rien en file : retour seul ; avec une file chez le programme : aucun', () => {
    assert.deepEqual(gestesPossibles(E.SAISIE, ETAT), ['retour']);
    assert.deepEqual(gestesPossibles(E.SAISIE, { ...ETAT, fileClaude: 1 }), []);
    assert.equal(refusGeste('retour', E.SAISIE, { ...ETAT, fileClaude: 1 }), 'etat');
  });

  it('chaque condition commune, une à une', () => {
    const tour = { ...ETAT, repos: false };
    const sur = (ecran: string, e: EtatGeste) => gestesPossibles(ecran, e);
    assert.deepEqual(sur(E.PREMIER_PLAN, { ...tour, tmux: null }), [], 'terminal inconnu');
    assert.deepEqual(sur(E.PREMIER_PLAN, { ...tour, sid: null }), [], 'session inconnue');
    assert.deepEqual(sur(E.PREMIER_PLAN, { ...tour, attente: true }), [], 'question, approbation ou invite');
    assert.deepEqual(sur(E.PREMIER_PLAN, { ...tour, occupe: true }), [], 'envoi en vol ou reprise');
    assert.deepEqual(sur(E.PREMIER_PLAN, { ...tour, echapRecent: true }), ['fond'], 'un Échap récent retire interrompre, pas fond');
    assert.deepEqual(sur(E.SAISIE, { ...ETAT, echapRecent: true }), [], 'un Échap récent retire retour');
    assert.equal(refusGeste('retour', E.SAISIE, { ...ETAT, echapRecent: true }), 'echap');
    assert.deepEqual(sur(E.SAISIE_TEXTE, ETAT), [], 'saisie non vide');
    assert.equal(refusGeste('retour', E.SAISIE_TEXTE, ETAT), 'saisie');
    assert.deepEqual(sur(E.RETOUR_ARRIERE, ETAT), [], 'dialogue à l’écran (sélecteur de retour)');
    assert.deepEqual(sur(E.MODEL, ETAT), [], 'écran de commande : saisie inconnue, dialogue');
    assert.deepEqual(sur(E.INVITE, ETAT), [], 'invite d’autorisation');
    assert.deepEqual(sur('', ETAT), [], 'écran vide');
  });
});

describe('la commande `geste` : fond', () => {
  it('une seule frappe, `send-keys C-b`, sur la cible jugée ; jamais Entrée ; une ligne de journal', async () => {
    const m = unMaire(E.PREMIER_PLAN, true);
    assert.deepEqual(await m.gesteNomme('fond'), { ok: true });
    assert.deepEqual(m.frappes, [['send-keys', 'C-b']]);
    assert.ok(m.journal.includes('geste : fond'));
    assert.ok(!m.journal.some((l) => l.includes('Réflexion') || l.includes('sleep')), 'le journal ne porte ni l’écran ni la tâche');
    await dort(30); // la veille d'écran du geste finit avant la fin du test
  });

  it('sans indication de premier plan, au repos, saisie non vide, devant un dialogue : 409, rien tapé (R-G1)', async () => {
    const cas: [string, Gestuel][] = [
      ['tour sans commande', unMaire(E.TOUR_EN_COURS, true)],
      ['au repos', unMaire(E.SAISIE, false)],
    ];
    const a = unMaire(E.PREMIER_PLAN, true);
    a.ecran = E.PREMIER_PLAN.replace('❯ ', '❯ un message à moitié tapé');
    cas.push(['saisie non vide', a]);
    const b = unMaire(E.PREMIER_PLAN, true);
    (b as unknown as { invite: string }).invite = 'invite';
    cas.push(['invite', b]);
    const c = unMaire(E.PREMIER_PLAN, true);
    (c as unknown as { envoisEnVol: number }).envoisEnVol = 1;
    cas.push(['envoi en vol', c]);
    const d = unMaire(E.PREMIER_PLAN, true);
    (d as unknown as { state: { pending: unknown } }).state.pending = { id: 'a1' };
    cas.push(['approbation', d]);
    for (const [nom, m] of cas) {
      await assert.rejects(m.gesteNomme('fond'), /^Error: 409 /, nom);
      assert.deepEqual(m.frappes, [], `${nom} : rien n’est tapé`);
      assert.ok(!m.journal.some((l) => l.startsWith('geste :')), `${nom} : aucune ligne de journal`);
    }
  });

  it('le refus est un texte fermé : ni l’écran, ni une valeur reçue', async () => {
    const m = unMaire(E.TOUR_EN_COURS, true);
    const e = await m.gesteNomme('fond').then(() => null, (x: Error) => x);
    assert.equal(e?.message, '409 le maire n’est pas en train d’exécuter une commande au premier plan (rien n’est tapé)');
  });
});

describe('la commande `geste` : retour', () => {
  it('une seule invocation, exactement LIGNE_RETOUR(cible), après une capture ; deux Échap, aucune capture entre eux, aucun Entrée', async () => {
    const m = unMaire(E.SAISIE, false);
    assert.deepEqual(await m.gesteNomme('retour'), { ok: true });
    const retour = m.appels.filter((a) => a.includes('run-shell'));
    assert.equal(retour.length, 1, 'une invocation');
    assert.deepEqual(retour[0], [...LIGNE_RETOUR('mayor')]);
    assert.deepEqual(m.frappes, [[...LIGNE_RETOUR('mayor')]], 'la seule frappe du geste');
    const i = m.appels.indexOf(retour[0]);
    assert.equal(m.appels[i - 1]?.[0], 'capture-pane', 'la capture de contrôle juste avant');
    assert.ok(!m.appels.some((a) => a.includes('Enter')), 'jamais Entrée');
    assert.ok(m.journal.includes('geste : retour'));
    await dort(30);
  });

  it('au tour, saisie non vide, dialogue, écran de commande, Échap récent (la file chez le programme est jugée plus haut) : 409 sans frappe (R-G1, une condition à la fois)', async () => {
    const cas: [string, Gestuel][] = [['en tour', unMaire(E.TOUR_EN_COURS, true)], ['saisie non vide', unMaire(E.SAISIE_TEXTE, false)], ['dialogue', unMaire(E.RETOUR_ARRIERE, false)], ['écran de commande', unMaire(E.MODEL, false)]];
    const recent = unMaire(E.SAISIE, false);
    (recent as unknown as { dernierEchap: number }).dernierEchap = Date.now();
    recent.interruptionMs = 60_000;
    cas.push(['Échap récent', recent]);
    for (const [nom, m] of cas) {
      await assert.rejects(m.gesteNomme('retour'), /^Error: 409 /, nom);
      assert.deepEqual(m.frappes, [], `${nom} : rien n’est tapé`);
      assert.ok(!m.appels.some((a) => a.includes('run-shell')), `${nom} : aucun run-shell`);
    }
  });

  it('jamais deux Échap rapprochés, pour chaque paire de {touches Escape, interrompre, retour} (R-G4)', async () => {
    // Chaque geste : l'état et l'écran qui le laissent partir, et le refus attendu quand il vient en second.
    const mise: Record<string, { prepare(m: Gestuel): Promise<void> | void; part(m: Gestuel): Promise<unknown>; refus: RegExp }> = {
      touches: {
        async prepare(m) {
          m.ecran = E.MODEL;
          for (let k = 0; k < 400 && !(m as unknown as { vue: { ouvert: boolean } }).vue.ouvert; k++) {
            await m.majInvite(); // l'écran de commande est jugé, puis confirmé (`confirmeMs` plus tard) : la vue s'ouvre
            await dort(5);
          }
          assert.ok((m as unknown as { vue: { ouvert: boolean } }).vue.ouvert, 'vue ouverte');
        },
        part: (m) => m.touchesEcran({ touche: 'Escape' }),
        refus: /^Error: 409 un Échap vient d’être envoyé/,
      },
      interrompre: {
        prepare(m) {
          m.enTour();
          m.ecran = E.TOUR_EN_COURS;
        },
        part: (m) => m.interrompre(),
        refus: /^Error: 409 interruption déjà envoyée/,
      },
      retour: {
        prepare(m) {
          m.auCalme();
          m.ecran = E.SAISIE;
        },
        part: (m) => m.gesteNomme('retour'),
        refus: /^Error: 409 un Échap vient d’être envoyé/,
      },
    };
    for (const [n1, g1] of Object.entries(mise)) {
      for (const [n2, g2] of Object.entries(mise)) {
        const m = new Gestuel();
        m.interruptionMs = 60_000;
        await g1.prepare(m);
        await g1.part(m);
        const avant = m.frappes.filter((f) => f.includes('Escape')).length;
        assert.equal(avant, 1, `${n1} : un seul send-keys porteur d’Échap`);
        // Le second juge sur ce que l'écran montrait pour lui (pour `touches` après `touches`, le même écran non redessiné : la garde n'en dépend pas).
        if (!(n1 === 'touches' && n2 === 'touches')) await g2.prepare(m);
        await assert.rejects(g2.part(m), g2.refus, `${n1} puis ${n2}`);
        assert.equal(m.frappes.filter((f) => f.includes('Escape')).length, avant, `${n1} puis ${n2} : aucun second Échap`);
        await dort(10);
      }
    }
  });

  it('après `interruptionMs`, le second part ; `retour` n’est jamais exempté (aucune exception après `retour`)', async () => {
    const m = unMaire(E.SAISIE, false);
    await m.gesteNomme('retour');
    m.ecran = E.MODEL;
    await assert.rejects(m.touchesEcran({ touche: 'Escape' }), /^Error: 409 /);
    await dort(m.interruptionMs + 20);
    m.ecran = E.SAISIE;
    await m.gesteNomme('retour');
    assert.equal(m.appels.filter((a) => a.includes('run-shell')).length, 2);
  });
});

describe('la commande `geste` : schéma et cible', () => {
  it('un nom hors de {fond, retour} est refusé (400), rien tapé (R-G2)', async () => {
    const m = unMaire(E.PREMIER_PLAN, true);
    for (const nom of ['interrompre', 'C-c', 'x', '', 'Escape', 'C-b', 7, null, undefined, ['fond'], { a: 1 }]) {
      await assert.rejects(m.gesteNomme(nom), /^Error: 400 geste hors de la liste$/, String(nom));
    }
    assert.deepEqual(m.appels, [], 'aucun appel tmux');
  });

  it('cible changée entre le jugement et la frappe : 409, rien tapé (R-G6)', async () => {
    const m = unMaire(E.PREMIER_PLAN, true);
    const execAvant = (m as unknown as { execTmux(a: string[]): Promise<string> }).execTmux.bind(m);
    (m as unknown as { execTmux(a: string[]): Promise<string> }).execTmux = async (args) => {
      const r = await execAvant(args);
      if (args[0] === 'capture-pane') (m as unknown as { state: { tmux: string } }).state.tmux = 'autre'; // la cible change après la capture de contrôle
      return r;
    };
    await assert.rejects(m.gesteNomme('fond'), /^Error: 409 la session tmux du maire a changé/);
    assert.deepEqual(m.frappes, []);
  });
});

describe('la garde d’exécution de `run-shell` (R-G10 b)', () => {
  it('toute liste qui contient run-shell et n’est pas LIGNE_RETOUR de la cible du moment est refusée, aucun processus', async () => {
    const m = unMaire(E.SAISIE, false);
    const ok = [...LIGNE_RETOUR('mayor')];
    const refusees: string[][] = [
      ['run-shell'],
      ['run-shell', 'sleep 0.2'],
      ['run-shell', '-b', 'sleep 0.2'],
      ['run-shell', 'rm -rf /tmp/x'],
      ok.map((x) => (x === 'sleep 0.2' ? 'sleep 9' : x)),
      ok.map((x) => (x === 'sleep 0.2' ? 'sleep 0.2; id' : x)),
      ok.map((x) => (x === 'Escape' ? 'Enter' : x)),
      [...ok, ';', 'send-keys', 'Enter'],
      ok.slice(0, -1),
      [...LIGNE_RETOUR('maire-2')], // la cible d'un autre maire, ou une cible qui n'est plus celle du moment
      [...LIGNE_RETOUR('')],
      ['send-keys', '-l', '--', 'run-shell'],
    ];
    for (const a of refusees) {
      await assert.rejects(m.tmux(a), /^Error: 500 commande tmux refusée/, JSON.stringify(a));
    }
    assert.deepEqual(m.appels, [], 'le faux execTmux n’a rien vu');
    await m.tmux(ok); // la forme constante, sur la cible du moment, passe
    assert.deepEqual(m.appels, [ok]);
  });

  it('une cible qui n’est plus la cible du moment : refusée', async () => {
    const m = unMaire(E.SAISIE, false);
    (m as unknown as { state: { tmux: string } }).state.tmux = 'mayor-2';
    await assert.rejects(m.tmux([...LIGNE_RETOUR('mayor')]), /^Error: 500 commande tmux refusée/);
    assert.deepEqual(m.appels, []);
  });
});

describe('le champ `gestes` de l’état (OQ-7)', () => {
  const gestesDe = (m: Gestuel): unknown => (m.etat() as { gestes?: string[] }).gestes;

  it('publié d’après la capture du guet, dans l’ordre de la barre ; omis quand la liste est vide', async () => {
    const m = unMaire(E.PREMIER_PLAN, true);
    assert.equal('gestes' in m.etat(), false, 'aucune capture : aucun geste, champ omis');
    await m.majInvite();
    assert.deepEqual(gestesDe(m), ['interrompre', 'fond']);
    m.ecran = E.TOUR_EN_COURS;
    await m.majInvite();
    assert.deepEqual(gestesDe(m), ['interrompre']);
    m.auCalme();
    m.ecran = E.SAISIE;
    await m.majInvite();
    assert.deepEqual(gestesDe(m), ['retour']);
    m.ecran = E.SAISIE_TEXTE;
    await m.majInvite();
    assert.equal('gestes' in m.etat(), false, 'liste vide : champ omis');
  });

  it('la veille republie l’état quand la liste change, et seulement alors', async () => {
    const m = unMaire(E.TOUR_EN_COURS, true);
    let publications = 0;
    (m as unknown as { sortie: { publier: () => void } }).sortie.publier = () => void publications++;
    await m.majInvite();
    await dort(10);
    const n = publications;
    assert.ok(n >= 1, 'la première liste non vide est publiée');
    await m.majInvite();
    await dort(10);
    assert.equal(publications, n, 'même liste : rien de plus');
    m.ecran = E.PREMIER_PLAN;
    await m.majInvite();
    await dort(10);
    assert.ok(publications > n, 'un geste de plus : republié');
  });

  it('une capture trop vieille ne dit rien ; un `reset` oublie la capture', async () => {
    const m = unMaire(E.TOUR_EN_COURS, true);
    let t = 0;
    m.horloge = () => t;
    await m.majInvite();
    assert.deepEqual(gestesDe(m), ['interrompre']);
    t = 10_000;
    assert.equal(gestesDe(m), undefined, 'capture de plus de trois veilles');
    t = 0;
    m.reset('s1', 'mayor');
    assert.equal(gestesDe(m), undefined, 'reset : la capture de l’ancienne session est oubliée');
  });
});

// « Reprendre » et « Modifier » sur la bulle (gc-cockpit#109, WI-2 : plan §2.11, REQ-014, OQ-010) : aucune commande nouvelle, les mêmes `annuler_claude` et
// `modifier_claude`, visant l'identifiant d'élément que `positions` publie. Les gardes et les touches sont celles de #105 : `Up`, `C-u`, `BSpace`.
describe('Reprendre et Modifier sur un élément de position (#109)', () => {
  const S1 = 'a1b2c3d4';
  const interne = (m: MaireMesure) => m as unknown as { noterEvt: (e: Omit<EvtFile, 'i'>) => void; nEvt: number };
  // Les touches tapées depuis le `depuis`-ième appel de tmux.
  const touches = (m: MaireMesure, depuis = 0): string[] => m.appels.slice(depuis).filter((a) => a[0] === 'send-keys').map((a) => a[a.length - 1]);
  const enFile = async () => {
    const { m } = await monde({ cfg: { envoi: 'tmux' } });
    m.calmeMs = 1e9;
    m.preuveMs = 40;
    m.graceMs = 5;
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => (m.etat().livraisons as { etat: string }[] | undefined)?.[0]?.etat === 'livre', 'issue livre');
    interne(m).noterEvt({ ts: Date.now(), op: 'enqueue', texte: TEXTE });
    const p = (m.etat().positions as { id: string; ou: string; element?: string }[] | undefined)?.[0];
    assert.deepEqual([p?.id, p?.ou, p?.element], [S1, 'en file', idClaude(interne(m).nEvt, TEXTE)]);
    return { m, element: p!.element!, avant: m.appels.length };
  };

  it('l’élément publié est reconnu par `annuler_claude` et `modifier_claude` : jamais 404, et seules `Up`, `C-u` et `BSpace` sont tapées (jamais un texte, jamais `C-c`)', async () => {
    for (const geste of ['annulerClaude', 'modifierClaude'] as const) {
      const { m, element, avant } = await enFile();
      // Le transcript ne montre aucune reprise : l'issue est « état inconnu » (502), preuve que la garde « élément connu » est passée.
      await assert.rejects(m[geste](element), /^Error: 502 état inconnu/, geste);
      const frappees = touches(m, avant);
      assert.ok(frappees.includes('Up'), geste);
      for (const t of frappees) assert.ok(['Up', 'C-u', 'BSpace', 'Enter'].includes(t), `${geste} : ${t}`);
      assert.ok(!frappees.includes('C-c') && !m.appels.slice(avant).some((a) => a[0] === 'paste-buffer' || a[0] === 'load-buffer'), `${geste} : aucun texte, aucun C-c`);
    }
  });

  it('un message pris entre l’affichage et le clic : 409 « déjà remis au maire », rien n’est tapé, et la position dit « pris »', async () => {
    for (const geste of ['annulerClaude', 'modifierClaude'] as const) {
      const { m, element, avant } = await enFile();
      interne(m).noterEvt({ ts: Date.now(), op: 'dequeue', texte: '' }); // le maire l'a pris
      await assert.rejects(m[geste](element), /^Error: 409 déjà remis au maire/, geste);
      assert.deepEqual(touches(m, avant), [], `${geste} : aucune touche`);
      assert.deepEqual(m.etat().positions, [{ id: S1, ou: 'pris' }]);
    }
  });

  it('un élément que la file ne connaît plus ni n’a jamais connu : 404, rien n’est tapé', async () => {
    const { m, avant } = await enFile();
    await assert.rejects(m.annulerClaude('c99-deadbeef'), /^Error: 404/);
    assert.deepEqual(touches(m, avant), []);
  });
});
