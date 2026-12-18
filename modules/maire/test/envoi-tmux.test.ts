// L'envoi par tmux d'abord (gc-cockpit#109, WI-1 : §2.1 à §2.9, §2.12 du plan ; TS-1 à TS-4, TS-6 ; REQ-001 à REQ-012, REQ-016, REQ-018 ; AC-1, AC-3,
// AC-4, AC-5, AC-7, AC-8, AC-9, AC-13). Tout est factice : tmux (`MaireMesure`, qui montre le texte collé dans la saisie et vide la saisie à
// Entrée), Gas City (un `submit` enregistré, jamais une session vivante), noms `projet-a`, `maire-1`. La séquence est jouée avec la clé
// `envoi` par défaut (`tmux`) ; la clé `gascity` revient à l'état d'avant (voir les essais de comptes).
import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { ligneLiaison } from '../liaison.ts';
import { formeAdmise, ISSUE_MS, lireEnvoi, Maire, reconnaitreCollage, SEUIL_COLLAGE, type ConfigMaire } from '../maire.ts';
import * as E from './fixtures-ecrans.ts';
import { attendre, MARQUEUR, MaireMesure, monde, SID, TEXTE } from './fixtures-envoi.ts';
import { RE_LIGNE_MESURE_109 } from './reference-93.ts';

const S1 = 'a1b2c3d4';
const S2 = 'a1b2c3d5';
const S3 = 'a1b2c3d6';
const S4 = 'a1b2c3d7';
const F = '─'.repeat(100);
// Un écran dont la zone de saisie porte `zone` (la forme lue : deux filets, la ligne `❯`).
const ecranAvec = (zone: string): string => `● Voilà.\n\n${F}\n❯ ${zone}\n${F}\n  ⏵⏵ bypass permissions on (shift+tab to cycle)`;

const commandes = (m: MaireMesure): string[] => m.appels.map((a) => a[0]);
const nb = (m: MaireMesure, nom: string): number => m.appels.filter((a) => a[0] === nom).length;
const entrees = (m: MaireMesure): number => m.appels.filter((a) => a[0] === 'send-keys' && a[1] === 'Enter').length;
const livraisons = (m: MaireMesure): { id: string; etat: string; erreur?: string }[] | undefined => m.etat().livraisons as { id: string; etat: string; erreur?: string }[] | undefined;
const tmuxD = { cfg: { envoi: 'tmux' as const } };
const lignesBonnes = (m: MaireMesure): void => {
  for (const l of m.mesures()) assert.match(l, RE_LIGNE_MESURE_109, `la ligne sort de la grammaire : ${l}`);
};

describe('formeAdmise : quels textes peuvent partir par tmux (plan §2.3, OQ-001, OQ-011)', () => {
  const admis: [string, string][] = [
    ['une ligne courte', 'bonjour maire-1'],
    ['caractères larges du plan de base', '你好 maire-1'],
    ['accents', 'événement à vérifier, c’est déjà là'],
    ['exactement le seuil', 'a'.repeat(SEUIL_COLLAGE)],
    ['un `#` au milieu', 'voir le ticket #109'],
  ];
  for (const [nom, t] of admis) it(`admis : ${nom}`, () => assert.equal(formeAdmise(t), true));
  const refuses: [string, string][] = [
    ['vide', ''],
    ['un caractère de plus que le seuil', 'a'.repeat(SEUIL_COLLAGE + 1)],
    ['deux lignes', 'ligne un\nligne deux'],
    ['un retour chariot', 'ligne un\rligne deux'],
    ['une tabulation (quatre espaces à l’écran)', 'a\tb'],
    ['un caractère de contrôle', 'a\x07b'],
    ['un caractère invisible (largeur nulle)', 'a​b'],
    ['un caractère bidirectionnel', 'a‮b'],
    ['un caractère de combinaison', 'é'],
    ['hors du plan de base (émoji)', 'bonjour 😀'],
    ['un séparateur de ligne Unicode', 'a b'],
    ['un `#` en tête (caractère de mode possible)', '#note'],
    ['un `&` en tête', '& lancer'],
    ['une étiquette de collage dans le texte', 'regarde [Pasted text #1 +4 lines] svp'],
    ['une référence d’image dans le texte', 'regarde [Image #2]'],
    ['une référence tronquée dans le texte', '[...Truncated text #3 +9 lines...]'],
  ];
  for (const [nom, t] of refuses) it(`hors forme : ${nom}`, () => assert.equal(formeAdmise(t), false));
});

describe('reconnaitreCollage : le collage est-il arrivé ? (plan §2.4, #78) — une fixture par forme, provenance en commentaire', () => {
  const T = 'bonjour maire-1';
  const cas: [string, string, string, string][] = [
    // [forme, écran, verdict, provenance]
    ['texte court, une rangée', ecranAvec(T), 'vu', 'forme de la zone lue (fixtures-ecrans : deux filets, ligne `❯`)'],
    ['texte replié sur trois rangées, un mot coupé au bord', ecranAvec('bonjour\n  ma\n  ire-1'), 'vu', 'déduit, non relevé'],
    ['zone vide après collage (#78)', E.SAISIE, 'absent', 'lu (fixtures-ecrans.SAISIE)'],
    ['indication de file seule', ecranAvec('Press up to edit queued messages'), 'absent', 'lu (INDICATION_FILE)'],
    ['début du texte seulement', ecranAvec('bonjour ma'), 'en cours', 'déduit'],
    ['texte d’un autre émetteur, puis le nôtre', ecranAvec(`relance ${T}`), 'autre', 'déduit'],
    ['le nôtre puis un autre', ecranAvec(`${T} relance`), 'autre', 'déduit'],
    ['étiquette de collage', ecranAvec('[Pasted text #1 +4 lines]'), 'forme inconnue', 'forme du code embarqué ; à l’écran, non relevée'],
    ['écran de commande (aucune zone)', E.MODEL, 'forme inconnue', 'lu (fixtures-ecrans.MODEL)'],
    ['invite apparue', `${E.INVITE}`, 'forme inconnue', 'lu (fixtures-ecrans.INVITE)'],
    ['dialogue apparu au-dessus de la saisie', `Enter to select\n${ecranAvec(T)}`, 'forme inconnue', 'lu (MARQUEURS_DIALOGUE)'],
  ];
  for (const [forme, ecran, attendu, provenance] of cas) {
    it(`${forme} → ${attendu} (${provenance})`, () => assert.equal(reconnaitreCollage(T, ecran), attendu));
  }
  it('caractères larges (plan de base) : la comparaison ne dépend pas de la largeur (déduit, non relevé)', () => {
    assert.equal(reconnaitreCollage('你好 maire-1', ecranAvec('你好 maire-1')), 'vu');
  });
  it('la zone entière doit égaler le texte : un texte mêlé à un autre n’est jamais « vu »', () => {
    assert.equal(reconnaitreCollage(T, ecranAvec(`${T}${T}`)), 'autre');
    assert.equal(reconnaitreCollage(T, `${F}\n❯ ${T}\n   ${T}\n${F}`), 'autre');
  });
  it('pure : même verdict à chaque appel, aucune écriture', () => {
    const e = ecranAvec(T);
    assert.equal(reconnaitreCollage(T, e), reconnaitreCollage(T, e));
  });
});

describe('lireEnvoi : la clé `envoi` (plan §2.8, REQ-011, TS-6)', () => {
  it('absente : « tmux » ; « tmux » et « gascity » admis', () => {
    assert.equal(lireEnvoi(undefined), 'tmux');
    assert.equal(lireEnvoi('tmux'), 'tmux');
    assert.equal(lireEnvoi('gascity'), 'gascity');
  });
  it('toute autre valeur est refusée par un texte qui nomme la clé et les deux valeurs, jamais la valeur reçue (témoin)', () => {
    for (const v of ['TMUX', 'temoin-valeur-secrete', '', 0, 1, true, false, null, ['tmux'], { envoi: 'tmux' }]) {
      assert.throws(
        () => lireEnvoi(v),
        (e: Error) => e.message === '`maire.envoi` doit valoir "tmux" ou "gascity"' && !e.message.includes('temoin'),
        String(v),
      );
    }
  });
  const sortie = { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined };
  const cfg = (envoi: unknown): ConfigMaire => ({ api: 'http://127.0.0.1:1', city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: '/nulle/part', transcripts: '/nulle/part', envoi: envoi as never });
  it('le module ne démarre pas : maire historique (`maire.envoi`) et identité explicite (`envoi` du maire <projet>/<maire>)', () => {
    assert.throws(() => new Maire(cfg('temoin-valeur-secrete'), sortie), /^Error: `maire\.envoi` doit valoir "tmux" ou "gascity"$/);
    assert.throws(() => new Maire(cfg('temoin-valeur-secrete'), sortie, '', undefined, { identite: 'projet-a/maire-1' }), /^Error: `envoi` du maire projet-a\/maire-1 doit valoir "tmux" ou "gascity"$/);
    assert.doesNotThrow(() => new Maire(cfg(undefined), sortie));
    assert.doesNotThrow(() => new Maire(cfg('gascity'), sortie, '', undefined, { identite: 'projet-a/maire-1' }));
  });
});

describe('la séquence nominale : collé, vérifié, Entrée (plan §2.2, AC-1)', () => {
  it('« remis » sans attendre Gas City : aucun submit (même retenu), un load-buffer, un paste-buffer, une Entrée, le tampon supprimé, issue « livre »', async () => {
    const { gc, m } = await monde({ latence: 100, ...tmuxD });
    gc.retenir(); // un submit serait retenu : la voie nouvelle n'en lance aucun
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), { status: 'remis', id: S1 });
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    assert.deepEqual(gc.recu, [], 'Gas City n’est pas appelé');
    assert.equal(nb(m, 'load-buffer'), 1);
    assert.equal(nb(m, 'paste-buffer'), 1);
    assert.equal(entrees(m), 1);
    assert.equal(m.tampons.size, 0, 'aucun tampon ne reste');
    assert.equal(m.zone, '', 'la saisie est vide : le message est parti');
    // ni dans l'ordre : le collage précède la vérification, qui précède Entrée
    const c = commandes(m);
    const iPaste = c.indexOf('paste-buffer');
    assert.ok(c.slice(iPaste + 1).indexOf('capture-pane') < c.slice(iPaste + 1).indexOf('send-keys'), 'une capture de vérification avant Entrée');
    assert.deepEqual(m.mesures(), ['envoi : envoi · capture 100 ms · tmux 700 ms · collage 300 ms · vu · total 800 ms · livré']);
    lignesBonnes(m);
  });

  it('le tampon est nommé par identité, le texte entre par l’entrée standard de load-buffer', async () => {
    const { m } = await monde({ ...tmuxD });
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    const l = m.appels.find((a) => a[0] === 'load-buffer')!;
    assert.deepEqual(l.slice(0, 2), ['load-buffer', '-b']);
    assert.match(l[2], /^cockpit-\d+-[^-]+-\d+$/);
    assert.equal(l[3], '-', 'le texte n’est jamais dans les arguments');
    assert.ok(!m.appels.some((a) => a.some((x) => x.includes(TEXTE))), 'aucun argument ne porte le texte');
    assert.deepEqual(m.appels.find((a) => a[0] === 'paste-buffer')!.slice(0, 5), ['paste-buffer', '-p', '-d', '-b', l[2]]);
  });

  it('Entrée perdue : UNE seule relance, jamais un nouveau collage', async () => {
    const { m } = await monde({ ...tmuxD });
    m.entreesPerdues = 1;
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    assert.equal(entrees(m), 2, 'Entrée et sa relance');
    assert.equal(nb(m, 'paste-buffer'), 1);
    assert.equal(nb(m, 'load-buffer'), 1);
  });

  it('Entrée perdue deux fois : à l’échéance, 502 « resté dans la saisie », exactement deux Entrées, jamais un renvoi', async () => {
    const { gc, m } = await monde({ ...tmuxD });
    m.entreesPerdues = 9;
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(m)?.[0]?.etat === 'echec', 'issue echec');
    assert.equal(livraisons(m)![0].erreur, '502 message resté dans la saisie du maire : vérifie dans le terminal');
    assert.equal(entrees(m), 2);
    assert.equal(nb(m, 'paste-buffer'), 1);
    assert.deepEqual(gc.recu, []);
    assert.match(m.derniere(), /· échec : resté dans la saisie$/);
    lignesBonnes(m);
  });

  it('issue inconnue (capture illisible après Entrée) : ni « livre » ni « echec », texte non rendu, noté, un seul paste-buffer, aucun submit', async () => {
    const { gc, m } = await monde({ ...tmuxD });
    m.muetApresEntree = true;
    assert.deepEqual(await m.envoyer(TEXTE, [], S1), { status: 'remis', id: S1 });
    await attendre(() => m.derniere().endsWith('issue inconnue'), 'issue inconnue');
    assert.equal(livraisons(m), undefined, 'rien dans livraisons : le message est peut-être parti');
    assert.equal((m as unknown as { envoisPanneau: { texte: string }[] }).envoisPanneau.at(-1)?.texte, TEXTE, 'noté : si le message arrive chez le maire, l’origine « panneau » se reconnaît');
    assert.equal(nb(m, 'paste-buffer'), 1);
    assert.deepEqual(gc.recu, []);
    await assert.rejects(m.envoyer(TEXTE, [], S1), /^Error: 409 cet envoi est déjà parti/);
    lignesBonnes(m);
  });

  it('un message qui n’est pas à tmux d’abord : la ligne de mesure ne porte ni texte, ni écran, ni longueur', async () => {
    const { m } = await monde({ ecran: `${E.SAISIE}\n${MARQUEUR}`, ...tmuxD });
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    const tout = JSON.stringify([m.journal, m.etat()]);
    for (const interdit of [TEXTE, MARQUEUR, String(TEXTE.length)]) assert.ok(!tout.includes(`${interdit} `) && !m.journal.some((l) => l.includes(interdit)), `jamais « ${interdit} » au journal`);
  });
});

describe('l’issue après Entrée : lecture de la saisie jusqu’à l’échéance (#131)', () => {
  // #131 (F-D) : une pause de la boucle d'événements qui saute à la fois la mi-délai et l'échéance de `lireIssue` ne supprime pas la relance d'Entrée,
  // et la relance est suivie d'une capture. `Date.now` est décalé (le temps continue de couler, un échec reste un rouge et non une attente sans fin) :
  // la première capture de l'issue le fait passer au-delà de `ISSUE_MS`.
  it('Entrée perdue : la relance se prend même quand mi-délai et échéance passent dans le même tour (horloge injectée)', async () => {
    const reel = Date.now;
    let decalage = 0;
    class PauseApresEntree extends MaireMesure {
      passee = false;
      protected override async execTmux(args: string[], stdin?: string): Promise<string> {
        if (args[0] === 'capture-pane' && !args.includes('-S') && entrees(this) > 0 && !this.passee) {
          this.passee = true;
          decalage += ISSUE_MS + 1;
        }
        return super.execTmux(args, stdin);
      }
    }
    const horloge = mock.method(Date, 'now', () => reel() + decalage);
    try {
      const { gc } = await monde({ ...tmuxD });
      const prise = new PauseApresEntree(gc.api, tmuxD.cfg);
      prise.entreesPerdues = 1;
      await prise.envoyer(TEXTE, [], S1);
      await attendre(() => livraisons(prise)?.[0]?.etat === 'livre', 'relance prise : livré, jamais un faux 502 qui pousserait à renvoyer');
      assert.equal(entrees(prise), 2, 'Entrée et sa relance');
      const perdue = new PauseApresEntree(gc.api, tmuxD.cfg);
      perdue.entreesPerdues = 9;
      await perdue.envoyer(TEXTE, [], S2);
      await attendre(() => livraisons(perdue)?.[0]?.etat === 'echec', 'Entrée toujours perdue : échec, pas de perte muette');
      assert.equal(livraisons(perdue)![0].erreur, '502 message resté dans la saisie du maire : vérifie dans le terminal');
      assert.equal(entrees(perdue), 2, 'la relance a eu lieu malgré le tour qui saute mi-délai et échéance');
      assert.equal(nb(perdue, 'paste-buffer'), 1);
    } finally {
      horloge.mock.restore();
    }
  });
});

describe('le repli sur Gas City : seulement quand rien n’a été tapé (plan §2.2 étape 2, REQ-002)', () => {
  type Preparation = (m: MaireMesure) => void;
  const cas: [string, string, Preparation, string][] = [
    ['forme hors liste', 'forme hors liste', () => undefined, 'deux lignes\nsuite'],
    ['terminal injoignable', 'terminal injoignable', (m) => void (m.state.tmux = null), TEXTE],
    ['écran inconnu', 'écran inconnu', (m) => void (m.brut = 'écran sans zone de saisie\nni filets'), TEXTE],
    ['saisie occupée', 'saisie occupée', (m) => void (m.zone = 'quelqu’un tape ici'), TEXTE],
    ['load-buffer en échec', 'terminal injoignable', (m) => m.echecs.add('load-buffer'), TEXTE],
  ];
  for (const [nom, raison, preparer, texte] of cas) {
    it(`${nom} : un submit, aucun paste-buffer ni Entrée, la ligne dit « repli gc (${raison}) »`, async () => {
      const { gc, m } = await monde({ ...tmuxD });
      preparer(m);
      await m.envoyer(texte, [], S2);
      await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
      assert.deepEqual(gc.soumis(), [texte]);
      assert.equal(nb(m, 'paste-buffer'), 0);
      assert.equal(entrees(m), 0);
      assert.equal(m.tampons.size, 0);
      assert.match(m.derniere(), new RegExp(`repli gc \\(${raison}\\) · gc \\d+ ms · total \\d+ ms · livré$`));
      lignesBonnes(m);
    });
  }
  it('sans cible tmux : aucune capture, le segment dit « sans terminal » et la raison « terminal injoignable »', async () => {
    const { m } = await monde({ ...tmuxD });
    m.state.tmux = null;
    await m.envoyer(TEXTE, [], S2);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    assert.match(m.derniere(), /^envoi : envoi · sans terminal · repli gc \(terminal injoignable\) · gc \d+ ms · total \d+ ms · livré$/);
  });
});

describe('les refus devant un écran gardé : aucun collage, aucun repli (plan §2.2 étape 1, réserve 3 de la revue)', () => {
  const ecrans: [string, string][] = [
    ['un dialogue (« Enter to select »)', 'Enter to select\nune question'],
    ['un écran de commande reconnu (/model)', E.MODEL.split('\n').slice(0, 2).join('\n') + '\n Esc to cancel'],
  ];
  for (const [nom, ecran] of ecrans) {
    for (const texte of [TEXTE, 'deux lignes\nsuite']) {
      it(`${nom}, texte ${texte === TEXTE ? 'd’une ligne' : 'hors forme'} : 409 « un dialogue est ouvert », rien de collé, aucun submit`, async () => {
        const { gc, m } = await monde({ ecran, ...tmuxD });
        await assert.rejects(m.envoyer(texte, [], S3), /^Error: 409 un dialogue est ouvert à l’écran du maire/);
        assert.deepEqual(gc.recu, []);
        assert.equal(nb(m, 'load-buffer'), 0);
        assert.equal(nb(m, 'paste-buffer'), 0);
        assert.match(m.derniere(), /· refusé : dialogue$/);
        lignesBonnes(m);
      });
    }
  }
  // F-1 (revue #109) : les gardes se jugent sur l'écran VISIBLE. Un marqueur cité plus haut dans l'historique n'est pas un dialogue ouvert.
  it('un marqueur de dialogue seulement dans l’historique (hors écran visible) : l’envoi par défaut colle et livre, aucun 409', async () => {
    const { gc, m } = await monde({ ...tmuxD });
    m.histo = ['> grep -n "Esc to cancel" maire.ts', 'Esc to cancel', 'Enter to select', 'Enter to continue'];
    await m.envoyer(TEXTE, [], S3);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    assert.equal(nb(m, 'load-buffer'), 1);
    assert.equal(nb(m, 'paste-buffer'), 1);
    assert.deepEqual(gc.recu, []);
    assert.match(m.derniere(), /· livré$/);
  });
  it('le même marqueur dans la partie visible : 409 « dialogue », aucun load-buffer', async () => {
    const { gc, m } = await monde({ ecran: 'Esc to cancel', ...tmuxD });
    m.histo = ['Esc to cancel'];
    await assert.rejects(m.envoyer(TEXTE, [], S3), /^Error: 409 un dialogue est ouvert à l’écran du maire/);
    assert.deepEqual(gc.recu, []);
    assert.equal(nb(m, 'load-buffer'), 0);
  });
  // F-2 (revue #109) : l'écran est jugé sous le verrou des frappes, pas sur la capture d'avant l'attente du verrou.
  it('un geste ouvre un dialogue entre la capture d’envoi et le tour de l’envoi : 409, ni load-buffer, ni paste-buffer, ni submit, ni Entrée', async () => {
    const { gc, m } = await monde({ ...tmuxD });
    m.apresCaptureLarge = () => {
      m.apresCaptureLarge = null;
      m.brut = 'Rewind\n  Restore code and conversation\n  Restore conversation\nEsc to cancel'; // le sélecteur de retour, ouvert par un geste
    };
    await assert.rejects(m.envoyer(TEXTE, [], S3), /^Error: 409 un dialogue est ouvert à l’écran du maire/);
    assert.deepEqual(gc.recu, []);
    assert.equal(nb(m, 'load-buffer'), 0);
    assert.equal(nb(m, 'paste-buffer'), 0);
    assert.equal(entrees(m), 0);
    assert.match(m.derniere(), /· refusé : dialogue$/);
    lignesBonnes(m);
  });
  it('une invite d’autorisation apparue pendant l’attente du verrou : refusée par le texte fermé de l’invite, rien de collé', async () => {
    const { gc, m } = await monde({ ...tmuxD });
    m.apresCaptureLarge = () => {
      m.apresCaptureLarge = null;
      m.brut = 'Bash command\n  ls\nDo you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel';
    };
    await assert.rejects(m.envoyer(TEXTE, [], S3), /^Error: 409 /);
    assert.deepEqual(gc.recu, []);
    assert.equal(nb(m, 'load-buffer'), 0);
    assert.equal(nb(m, 'paste-buffer'), 0);
  });
  it('capture visible illisible sous le verrou : repli « écran inconnu », rien n’est tapé', async () => {
    const { gc, m } = await monde({ ...tmuxD });
    m.apresCaptureLarge = () => {
      m.apresCaptureLarge = null;
      m.echecs.add('capture-pane');
    };
    await m.envoyer(TEXTE, [], S3);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    assert.deepEqual(gc.soumis(), [TEXTE]);
    assert.equal(nb(m, 'paste-buffer'), 0);
    assert.match(m.derniere(), /repli gc \(écran inconnu\)/);
  });
  it('sous la clé « gascity » le même texte part chez Gas City (ce qui change sous le défaut, dit dans « ce qui change »)', async () => {
    const { gc, m } = await monde({ ecran: 'Enter to select\nune question', cfg: { envoi: 'gascity' } });
    await m.envoyer('deux lignes\nsuite', [], S3);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    assert.deepEqual(gc.soumis(), ['deux lignes\nsuite']);
  });
});

describe('Entrée seulement sur « vu » : le collage non validé est laissé, jamais renvoyé (plan §2.2 étape 5, §2.6)', () => {
  const refus: [string, (t: string) => string, RegExp, string][] = [
    ['collage vide (non vu)', () => '', /collage non vu à l’écran du maire/, 'refusé : collage non vu'],
    ['un autre texte devant le nôtre', (t) => `relance ${t}`, /porte un autre texte que le message/, 'refusé : collage autre'],
    ['le nôtre puis un autre', (t) => `${t} relance`, /porte un autre texte que le message/, 'refusé : collage autre'],
    ['une étiquette de collage', () => '[Pasted text #1 +4 lines]', /forme de la saisie du maire non reconnue/, 'refusé : forme inconnue'],
  ];
  for (const [nom, coller, texteRefus, issue] of refus) {
    it(`${nom} : rejet avant « remis », aucune Entrée, aucun submit, le texte collé est laissé, le tampon supprimé`, async () => {
      const { gc, m } = await monde({ ...tmuxD });
      m.coller = coller;
      await assert.rejects(m.envoyer(TEXTE, [], S4), texteRefus); // un refus avant « remis » : le rejet de la commande, la page rend le texte au brouillon
      assert.equal(entrees(m), 0, 'aucune Entrée');
      assert.deepEqual(gc.recu, [], 'aucun submit : rien n’est renvoyé');
      assert.equal(nb(m, 'paste-buffer'), 1);
      assert.equal(m.tampons.size, 0);
      assert.equal(m.zone, coller(TEXTE), 'le texte collé est laissé dans la saisie (jamais retiré par des touches)');
      assert.equal(m.appels.filter((a) => a[0] === 'send-keys').length, 0, 'aucune touche du tout');
      assert.match(m.derniere(), new RegExp(`· ${issue}$`));
      lignesBonnes(m);
    });
  }
  it('le refus est un rejet de la commande (avant « remis ») : « remis » n’est donné qu’une fois le collage vu', async () => {
    const { m } = await monde({ ...tmuxD });
    m.coller = () => '';
    await assert.rejects(m.envoyer(TEXTE, [], S4), /^Error: 502 collage non vu à l’écran du maire : Entrée n’est pas tapée, le message n’est pas parti/);
    assert.equal(livraisons(m), undefined);
  });
  it('un autre texte : refus tout de suite (pas d’attente de l’échéance)', async () => {
    const { m } = await monde({ ...tmuxD });
    m.coller = (t) => `relance ${t}`;
    await assert.rejects(m.envoyer(TEXTE, [], S4), /^Error: 409 la saisie du maire porte un autre texte/);
    const c = commandes(m);
    assert.equal(c.slice(c.indexOf('paste-buffer') + 1).filter((x) => x === 'capture-pane').length, 1, 'une seule capture de vérification : verdict final tout de suite');
  });
});

describe('la cible et la frontière avant / après frappe (plan §2.2 étape 4, T-B3, T-B4)', () => {
  it('cible changée entre load-buffer et paste-buffer : 409, ni paste-buffer ni submit, le tampon est supprimé', async () => {
    const { gc, m } = await monde({ ...tmuxD });
    const execute = m['execTmux'].bind(m);
    m['execTmux'] = async (a: string[], s?: string) => {
      const r = await execute(a, s);
      if (a[0] === 'load-buffer') m.state.tmux = 'autre-session-tmux';
      return r;
    };
    await assert.rejects(m.envoyer(TEXTE, [], S1), /^Error: 409 la session tmux du maire a changé pendant le geste \(rien n’est tapé\)$/);
    assert.deepEqual(gc.recu, []);
    assert.equal(nb(m, 'paste-buffer'), 0);
    assert.equal(m.tampons.size, 0);
    assert.match(m.derniere(), /· refusé : cible changée$/);
  });

  it('la région : « avant frappe » jusqu’au lancement de paste-buffer, « après frappe » au lancement ; un paste-buffer en erreur ne se replie pas', async () => {
    const { gc, m } = await monde({ ...tmuxD });
    const vues: Record<string, string | null> = {};
    const execute = m['execTmux'].bind(m);
    m['execTmux'] = async (a: string[], s?: string) => {
      if (a[0] === 'load-buffer' || a[0] === 'paste-buffer') vues[a[0]] = m.regionEnvoiPourEssai();
      return execute(a, s);
    };
    m.echecs.add('paste-buffer');
    await assert.rejects(m.envoyer(TEXTE, [], S1), /^Error: 502 collage incertain : le message est peut-être dans la saisie du maire, Entrée n’est pas tapée/);
    assert.deepEqual(vues, { 'load-buffer': 'avant frappe', 'paste-buffer': 'après frappe' });
    assert.equal(m.regionEnvoiPourEssai(), null, 'la région est close en sortie');
    assert.deepEqual(gc.recu, [], 'aucun repli après frappe : zéro submit');
    assert.equal(nb(m, 'paste-buffer'), 1, 'exactement un paste-buffer');
    assert.equal(m.tampons.size, 0, 'le tampon est supprimé quand paste-buffer a refusé');
    assert.equal(entrees(m), 0);
    assert.match(m.derniere(), /· échec : collage incertain$/);
    lignesBonnes(m);
  });
});

describe('taper vérifié (#78, plan §2.4) : la voie de secours ne valide plus un collage qu’elle n’a pas vu', () => {
  it('texte de forme admise, vu : accepté ; Entrée tapée après la vérification', async () => {
    const { m } = await monde({ ...tmuxD });
    assert.deepEqual(await m.taper('bonjour maire-1'), { status: 'accepted', via: 'tmux' });
    const c = commandes(m);
    assert.ok(c.indexOf('capture-pane', c.indexOf('paste-buffer')) < c.indexOf('send-keys'), 'une capture entre le collage et Entrée');
  });
  it('collage vide : 502 sans Entrée, tampon supprimé (sous les deux clés)', async () => {
    for (const envoi of ['tmux', 'gascity'] as const) {
      const { m } = await monde({ cfg: { envoi } });
      m.coller = () => '';
      await assert.rejects(m.taper('bonjour maire-1'), /^Error: 502 collage non vu à l’écran du maire/);
      assert.equal(entrees(m), 0);
      assert.equal(m.tampons.size, 0);
    }
  });
  it('texte hors forme (deux lignes) : la saisie doit être non vide ET différente de celle d’avant ; un collage vide est refusé', async () => {
    const { m } = await monde({ ...tmuxD });
    assert.deepEqual(await m.taper('ligne un\nligne deux'), { status: 'accepted', via: 'tmux' });
    const v = await monde({ ...tmuxD });
    v.m.coller = () => '';
    await assert.rejects(v.m.taper('ligne un\nligne deux'), /^Error: 502 collage non vu/);
    assert.equal(entrees(v.m), 0);
  });
  it('texte hors forme, zone différente mais étrangère (réserve 4) : le comportement est connu — validé, le risque résiduel est écrit', async () => {
    const { m } = await monde({ ...tmuxD });
    m.coller = () => 'un texte étranger apparu pendant le collage';
    assert.deepEqual(await m.taper('ligne un\nligne deux'), { status: 'accepted', via: 'tmux' });
    assert.equal(entrees(m), 1);
  });
  it('texte hors forme devant un dialogue : forme inconnue, aucune Entrée', async () => {
    const { m } = await monde({ ...tmuxD });
    m.coller = () => 'Enter to select';
    await assert.rejects(m.taper('ligne un\nligne deux'), /^Error: 409 forme de la saisie du maire non reconnue/);
    assert.equal(entrees(m), 0);
  });
  it('load-buffer en échec puis cible changée : le tampon est supprimé (F-3 de #113)', async () => {
    const { m } = await monde({ ...tmuxD });
    const execute = m['execTmux'].bind(m);
    m['execTmux'] = async (a: string[], s?: string) => {
      const r = await execute(a, s);
      if (a[0] === 'load-buffer') m.state.tmux = 'autre-session-tmux';
      return r;
    };
    await assert.rejects(m.taper('bonjour maire-1'), /^Error: 409 la session tmux du maire a changé/);
    assert.equal(m.tampons.size, 0);
  });
});

describe('les voies qui ne changent pas (plan §2.1, REQ-001, OOS-001)', () => {
  it('sans `suivi` (planches, questions, chaînes), commande « ! », file : Gas City comme avant, ni load-buffer ni paste-buffer', async () => {
    const { gc, m } = await monde({ ...tmuxD });
    m.calmeMs = 0;
    await m.envoyer(TEXTE); // sans suivi
    m.live = { etat: 'travail' };
    assert.equal((await m.envoyer('!git log --oneline -3', [], S1)).status, 'en_file', 'une commande « ! » avec suivi, maire occupé : la file du panneau, comme avant');
    m.live = { etat: 'attente' };
    await m.vider(); // la file du panneau l'envoie : origine « file », jamais tmux d'abord
    assert.deepEqual(gc.soumis(), [TEXTE, '!git log --oneline -3']);
    assert.equal(nb(m, 'load-buffer'), 0);
    assert.equal(nb(m, 'paste-buffer'), 0);
    for (const l of m.mesures()) assert.match(l, /^envoi : (?:envoi|file) · capture \d+ ms · gc \d+ ms · total \d+ ms · livré$/);
  });
  it('sous la clé « gascity » : même appels que sous un maire d’avant — un submit, aucune frappe, la ligne sans mot nouveau', async () => {
    const { gc, m } = await monde({ cfg: { envoi: 'gascity' } });
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    assert.deepEqual(gc.soumis(), [TEXTE]);
    assert.deepEqual(commandes(m).filter((c) => c !== 'display-message'), ['capture-pane']);
    assert.match(m.derniere(), /^envoi : envoi · capture \d+ ms · gc \d+ ms · total \d+ ms · livré$/);
  });
});

describe('les comptes de lancements par envoi (plan §2.9, REQ-012, AC-13)', () => {
  it('tmux d’abord, cas nominal : au moins huit appels tmux (capture, capture visible sous le verrou, show-environment, load-buffer, paste-buffer, capture, Entrée, capture) ; Gas City d’abord : un seul', async () => {
    const t = await monde({ ...tmuxD });
    await t.m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(t.m)?.[0]?.etat === 'livre', 'issue livre');
    const tmux = t.m.appels.filter((a) => a[0] !== 'display-message');
    assert.ok(tmux.length >= 8, `appels : ${tmux.map((a) => a[0]).join(',')}`);
    assert.deepEqual(
      ['capture-pane', 'show-environment', 'load-buffer', 'paste-buffer', 'send-keys'].map((c) => tmux.some((a) => a[0] === c)),
      [true, true, true, true, true],
    );
    assert.equal(nb(t.m, 'show-environment'), 1, 'verifierSession : un seul appel');
    const g = await monde({ cfg: { envoi: 'gascity' } });
    await g.m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(g.m)?.[0]?.etat === 'livre', 'issue livre');
    assert.equal(g.m.appels.filter((a) => a[0] !== 'display-message').length, 1, 'Gas City d’abord : une capture, rien d’autre côté cockpit');
  });
  it('l’identifiant de session du maire est jugé : une autre session que celle du panneau = repli, rien de collé', async () => {
    const { gc, m } = await monde({ ...tmuxD });
    m.session = `${SID}-autre`;
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    assert.deepEqual(gc.soumis(), [TEXTE]);
    assert.equal(nb(m, 'paste-buffer'), 0);
    assert.match(m.derniere(), /repli gc \((?:terminal injoignable|session autre)\)/);
  });
});

describe('aucun gabarit de liaison pour les commandes de tampon (plan §2.5, §2.12, REQ-009, OQ-006)', () => {
  it('`load-buffer`, `paste-buffer` et `delete-buffer` ne se rangent dans aucun gabarit, nom de tampon piégé compris : voie processus', () => {
    const pieges = ['cockpit-1-projet-a.maire-1-1', 'x; kill-server', 'a\nb', 'cockpit-1-projet-b.maire-2-3', '', "x' ; run-shell 'x"];
    for (const nom of pieges) {
      assert.equal(ligneLiaison(['load-buffer', '-b', nom, '-'], 'session-a'), null);
      assert.equal(ligneLiaison(['paste-buffer', '-p', '-d', '-b', nom], 'session-a'), null);
      assert.equal(ligneLiaison(['delete-buffer', '-b', nom], 'session-a'), null);
      assert.equal(ligneLiaison(['delete-buffer', '-b', nom], null), null);
    }
  });
});
