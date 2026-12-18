// Recettes de gc-cockpit#74, volet 2 : les commandes interactives (/login, /model, /config…). Détection d'un écran interactif sur la capture
// tmux, vue publiée et refermée, cadence réglable (les tests n'attendent jamais un délai fixe : un état observé, avec une borne).
// Faux tmux sur le modèle de FauxTmux (maire.test.ts) : aucune session réelle.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { liensEcran, signatureEcran, texteATaper, toucheClavier } from '../web/fil.ts';
import { CONFIRME_MS, dialogueEcran, ECRAN_MS, ecranCommande, lignesUtiles, Maire, STABLE_MS, TOUCHES, vueDe, type ConfigMaire, type VueEcran } from '../maire.ts';
import * as E from './fixtures-ecrans.ts';

const config: ConfigMaire = { api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: '/nulle/part/crochets', transcripts: '/nulle/part/projets' };

// Faux tmux : l'écran est celui que le test pose ; chaque capture est comptée, chaque touche notée avec son argv complet.
export class EcranFactice extends Maire {
  ecran = E.SAISIE;
  captures = 0;
  argv: string[][] = [];
  vues: VueEcran[] = [];
  journal: string[] = [];
  constructor(etat = '') {
    super(
      config,
      {
      publier: () => undefined,
      ajouter: () => undefined,
      vider: () => undefined,
      journal: (m: string) => void this.journal.push(m),
      ecran: (v: VueEcran) => void this.vues.push(v),
      },
      etat,
    );
    this.reset('s1', 'mayor');
    this.confirmeMs = 5;
    this.ecranMs = 5;
    this.toucheEcranMs = 0;
  }
  override async tmux(args: string[]): Promise<string> {
    this.argv.push(args);
    if (args[0] === 'capture-pane') {
      this.captures++;
      return this.ecran;
    }
    if (args[0] === 'list-sessions') return 'mayor 1\n';
    if (args[0] === 'show-environment') return args[3] === 'GC_TEMPLATE' ? 'GC_TEMPLATE=mayor\n' : 'GC_SESSION_ID=s1\n';
    return '';
  }
  get derniere(): VueEcran | undefined {
    return this.vues.at(-1);
  }
  get touchesTapees(): string[][] {
    return this.argv.filter((a) => a[0] === 'send-keys');
  }
}

// Attend un état observé, avec une borne (le runner de CI est plus lent que le poste) : jamais un délai fixe.
export async function attendre(ok: () => boolean, quoi: string, ms = 5000): Promise<void> {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}
// Observe que `n()` cesse de croître : stable sur `periodes` périodes courtes d'affilée (borne haute).
export async function stable(n: () => number, periodes: number, periodeMs: number, quoi: string): Promise<void> {
  let vu = n();
  let sans = 0;
  const fin = Date.now() + 10_000;
  while (sans < periodes) {
    if (Date.now() > fin) throw new Error(`jamais stable : ${quoi}`);
    await new Promise((r) => setTimeout(r, periodeMs));
    const x = n();
    sans = x === vu ? sans + 1 : 0;
    vu = x;
  }
}

describe('maire#74 et #110 : reconnaître un écran de commande', () => {
  // prouvait (#74) : `ecranInteractif` vrai sur ces huit écrans / prouve (#110) : `ecranCommande` les juge « reconnue » (pied d'aide), comme avant.
  const VRAIS = { 'écran de /model': E.MODEL, '… ↓ a déplacé le curseur': E.MODEL_APRES_FLECHE, '/config (filtre)': E.CONFIG, '/config (liste)': E.CONFIG_LISTE, '/login (choix)': E.LOGIN_CHOIX, '/login (lien)': E.LOGIN_LIEN, 'accueil': E.ACCUEIL, 'retour arrière': E.RETOUR_ARRIERE };
  for (const [nom, ecran] of Object.entries(VRAIS)) it(`${nom} : reconnue`, () => assert.equal(ecranCommande(ecran), 'reconnue'));

  // prouvait : ces écrans, sans pied ou avec saisie, n'étaient pas interactifs / prouve : ceux qui sont la saisie normale, un tour, une invite ou l'enquête restent `null`.
  const FAUX = { 'saisie normale': E.SAISIE, 'saisie avec du texte': E.SAISIE_TEXTE, 'tour en cours': E.TOUR_EN_COURS, 'un filet et « esc to interrupt »': E.FILET_SEUL, 'invite d’autorisation': E.INVITE, 'enquête': E.ENQUETE, 'écran vide': '', 'compaction (prompt tracé)': E.COMPACTION, 'compaction sans filets': E.COMPACTION_SANS_FILETS, 'autocomplétion au-dessus du prompt': E.AUTOCOMPLETE };
  for (const [nom, ecran] of Object.entries(FAUX)) it(`${nom} : pas un écran de commande`, () => assert.equal(ecranCommande(ecran), null));

  // prouvait : `SANS_PIED` n'était pas interactif / prouve : sans pied d'aide ni saisie, c'est un écran de commande de forme `inconnue`.
  const INCONNUS = { 'sans pied d’aide': E.SANS_PIED, 'redessin transitoire': E.TRANSITOIRE, 'démarrage du programme': E.DEMARRAGE, 'shell': E.SHELL };
  for (const [nom, ecran] of Object.entries(INCONNUS)) it(`${nom} : inconnue`, () => assert.equal(ecranCommande(ecran), 'inconnue'));

  // prouvait : une aide plus haut que les 4 dernières lignes ne suffisait pas à rendre l'écran interactif / prouve : elle ne suffit pas à une forme `reconnue`
  // (le texte reste refusé) ; l'écran est de forme `inconnue`.
  it('le pied doit être dans les 4 dernières lignes : une aide plus haut ne suffit pas à une forme reconnue', () => {
    assert.equal(ecranCommande([E.MODEL, '', 'a', 'b', 'c', 'd'].join('\n')), 'inconnue');
  });

  it('lignesUtiles : bords │ et blancs retirés de chaque ligne, lignes vides ôtées', () => {
    assert.deepEqual(lignesUtiles('  un  \n\n │ deux │ \n   \n│\ntrois'), ['un', 'deux', 'trois']);
    assert.deepEqual(lignesUtiles(''), []);
    assert.deepEqual(lignesUtiles(E.SAISIE).slice(-1), ['⏵⏵ bypass permissions on (shift+tab to cycle)']);
  });

  it('le retour arrière reste un dialogue pour annuler, modifier et interrompre (#72)', () => {
    assert.equal(dialogueEcran(E.RETOUR_ARRIERE), true);
    assert.equal(dialogueEcran(E.MODEL), true, 'Esc to cancel');
  });

  it('la vue : lignes sans fin de ligne ni lignes vides finales, 200 lignes et 500 caractères au plus, largeur = la plus longue', () => {
    const v = vueDe('un   \ndeux deux  \n\n\n');
    assert.deepEqual(v, { ouvert: true, lignes: ['un', 'deux deux', ''].slice(0, 2), largeur: 9 });
    assert.equal(vueDe(Array.from({ length: 300 }, (_, i) => `l${i}`).join('\n')).lignes.length, 200);
    assert.equal(vueDe(Array.from({ length: 300 }, (_, i) => `l${i}`).join('\n')).lignes[199], 'l299', 'les 200 dernières lignes');
    assert.equal(vueDe('é'.repeat(900)).lignes[0].length, 500);
    assert.equal(vueDe(E.LOGIN_LIEN).largeur, E.LARGEUR);
  });

  it('cadence par défaut : 1 s la vue ouverte, deux captures à 500 ms d’écart', () => {
    assert.equal(ECRAN_MS, 1000);
    assert.equal(CONFIRME_MS, 500);
    assert.equal(STABLE_MS, 2000);
    const m = new Maire(config, { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined });
    assert.deepEqual([m.ecranMs, m.confirmeMs, m.stableMs], [1000, 500, 2000]);
  });
});

describe('maire#74 et #110 : la vue de l’écran de commande', () => {
  it('écran interactif : la vue s’ouvre après la seconde capture d’accord, avec les lignes de l’écran', async () => {
    const m = new EcranFactice();
    m.ecran = E.MODEL;
    await m.majInvite();
    await attendre(() => m.derniere?.ouvert === true, 'vue ouverte');
    assert.equal(m.derniere?.lignes.some((l) => l.includes('Select model')), true);
    assert.ok(m.captures >= 2, 'une capture de veille, une de confirmation');
  });

  it('une seule capture positive ne suffit pas : l’écran redevenu saisie avant la confirmation, rien ne s’ouvre', async () => {
    const m = new EcranFactice();
    m.confirmeMs = 30;
    m.ecran = E.MODEL;
    await m.majInvite();
    m.ecran = E.SAISIE;
    await attendre(() => m.captures >= 2, 'seconde capture');
    await stable(() => m.captures + m.vues.length, 3, 20, 'plus rien ne se passe');
    assert.deepEqual(m.vues, [], 'jamais ouverte, jamais publiée');
  });

  // prouvait (#74) : aucune vue pour la saisie, un tour, une invite, l'enquête, ni un écran sans pied (`SANS_PIED`) /
  // prouve (#110) : `SANS_PIED` en sort (ci-dessous : vue après `stableMs`) ; restent sans vue la saisie, un tour, une invite, l'enquête,
  // la compaction et l'autocomplétion (deux filets).
  for (const [nom, ecran] of Object.entries({ 'saisie normale': E.SAISIE, 'tour en cours': E.TOUR_EN_COURS, 'invite d’autorisation': E.INVITE, 'enquête': E.ENQUETE, 'compaction': E.COMPACTION, 'autocomplétion': E.AUTOCOMPLETE })) {
    it(`${nom} : pas de vue`, async () => {
      const m = new EcranFactice();
      m.stableMs = 40;
      m.ecran = ecran;
      await m.majInvite();
      await m.majInvite();
      await stable(() => m.captures, 3, 20, 'aucune confirmation en route');
      assert.deepEqual(m.vues, []);
    });
  }

  // prouvait : un écran sans pied n'ouvrait jamais de vue / prouve : il en ouvre une, de forme `inconnue`, mais seulement après `stableMs`
  // de captures qui le jugent encore un écran de commande ; une seule capture ne l'ouvre pas, la saisie revenue la referme.
  it('forme inconnue : pas de vue avant stableMs, vue ouverte après (forme « inconnue »), refermée quand la saisie revient', async () => {
    const m = new EcranFactice();
    m.stableMs = 120;
    m.ecran = E.SANS_PIED;
    const t0 = Date.now();
    await m.majInvite();
    await attendre(() => m.derniere?.ouvert === true, 'vue ouverte après stableMs');
    assert.ok(Date.now() - t0 >= 100, 'pas avant la stabilité');
    assert.equal(m.derniere?.forme, 'inconnue');
    assert.ok(m.captures >= 3, 'plusieurs captures d’accord, pas deux');
    m.ecran = E.SAISIE;
    await attendre(() => m.derniere?.ouvert === false, 'refermée');
    assert.deepEqual(m.derniere, { ouvert: false, lignes: [], largeur: 0 }, 'la vue fermée reste identique à l’octet');
  });

  it('forme reconnue : ouverte après deux captures, sans attendre stableMs, avec la forme « reconnue »', async () => {
    const m = new EcranFactice();
    m.stableMs = 60_000;
    m.ecran = E.MODEL;
    await m.majInvite();
    await attendre(() => m.derniere?.ouvert === true, 'vue ouverte');
    assert.equal(m.derniere?.forme, 'reconnue');
  });

  for (const [nom, transitoire] of Object.entries({ 'redessin transitoire': E.TRANSITOIRE, 'démarrage du programme': E.DEMARRAGE, 'shell': E.SHELL })) {
    it(`${nom} : l'écran qui redevient la saisie avant stableMs n'ouvre jamais la vue`, async (t) => {
      const m = new EcranFactice();
      m.stableMs = 100;
      m.ecran = transitoire;
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); // stableMs jugé sur une date figée : aucun retard de l'essai ne l'écoule
      await m.majInvite();
      await attendre(() => m.captures >= 2, 'captures de confirmation');
      m.ecran = E.SAISIE;
      await stable(() => m.captures, 3, 40, 'plus de confirmation en route');
      assert.deepEqual(m.vues, [], 'jamais ouverte, jamais publiée');
    });
  }

  it('une capture de la veille qui n’est plus un écran de commande abandonne une confirmation en cours, même si la suivante en est un', async () => {
    const m = new EcranFactice();
    m.stableMs = 150;
    m.ecran = E.SANS_PIED;
    await m.majInvite();
    await attendre(() => m.captures >= 1, 'confirmation commencée');
    m.ecran = E.SAISIE;
    await m.majInvite(); // la veille voit la saisie : rupture
    m.ecran = E.SANS_PIED;
    await stable(() => m.captures, 3, 40, 'confirmation arrêtée');
    assert.deepEqual(m.vues.filter((v) => v.ouvert), [], 'aucune vue');
  });

  it('une question ouverte, une approbation en attente : pas de vue sur un dialogue que le module sait traiter', async () => {
    const q = { type: 'assistant', uuid: 'q1', message: { content: [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Laquelle ?', header: 'h', multiSelect: false, options: [{ label: 'A', description: 'a' }] }] } }] } };
    const m = new EcranFactice();
    m.merge([q]);
    assert.ok(m.question());
    m.ecran = E.QUESTION;
    await m.majInvite();
    await stable(() => m.captures, 3, 20, 'aucune confirmation');
    assert.deepEqual(m.vues, [], 'question ouverte');
    const p = new EcranFactice();
    p.state.pending = { request_id: 'r1' };
    Object.assign(p, { relirePending: async () => undefined }); // pas de superviseur ici : l'approbation reste ouverte
    p.ecran = E.MODEL;
    await p.majInvite();
    await stable(() => p.captures, 3, 20, 'aucune confirmation');
    assert.deepEqual(p.vues, [], 'approbation en attente');
  });

  it('vue ouverte : la capture continue, l’écran qui change est republié, un écran identique ne l’est pas', async () => {
    const m = new EcranFactice();
    m.ecran = E.MODEL;
    await m.majInvite();
    await attendre(() => m.derniere?.ouvert === true, 'ouverte');
    const avant = m.captures;
    await attendre(() => m.captures >= avant + 3, 'captures à la cadence de la vue');
    assert.equal(m.vues.length, 1, 'rien de nouveau à publier');
    m.ecran = E.MODEL_APRES_FLECHE;
    await attendre(() => m.vues.length === 2, 'écran republié');
    assert.ok(m.derniere?.lignes.some((l) => l.startsWith('❯ 3.') || l.includes('❯ 3. Modèle trois')));
  });

  it('la saisie revient : la vue publie {ouvert: false, lignes: [], largeur: 0} et les captures de la vue s’arrêtent', async () => {
    const m = new EcranFactice();
    m.ecran = E.LOGIN_LIEN;
    await m.majInvite();
    await attendre(() => m.derniere?.ouvert === true, 'ouverte');
    assert.ok(m.derniere?.lignes.some((l) => l.includes('Paste code here')));
    m.ecran = E.SAISIE;
    await attendre(() => m.derniere?.ouvert === false, 'refermée');
    assert.deepEqual(m.derniere, { ouvert: false, lignes: [], largeur: 0 }, 'le lien et le code ne restent pas dans le dernier état rejoué');
    await stable(() => m.captures, 6, m.ecranMs, 'les captures de la vue sont arrêtées');
  });

  it('à l’arrêt du module (fermerVue) : la vue se referme et les captures cessent, écran toujours interactif', async () => {
    const m = new EcranFactice();
    m.ecran = E.MODEL;
    await m.majInvite();
    await attendre(() => m.derniere?.ouvert === true, 'ouverte');
    m.fermerVue();
    assert.equal(m.derniere?.ouvert, false);
    await stable(() => m.captures, 6, m.ecranMs, 'les captures de la vue sont arrêtées');
  });

  it('une capture qui échoue garde la dernière image ; la suivante réessaie', async () => {
    const m = new EcranFactice();
    m.ecran = E.CONFIG;
    await m.majInvite();
    await attendre(() => m.derniere?.ouvert === true, 'ouverte');
    const tmux = m.tmux.bind(m);
    let casse = true;
    m.tmux = async (a: string[]) => {
      if (casse && a[0] === 'capture-pane') throw new Error('tmux muet');
      return tmux(a);
    };
    const avant = m.vues.length;
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(m.vues.length, avant, 'rien de publié sur une capture en échec');
    assert.equal(m.derniere?.ouvert, true);
    casse = false;
    m.ecran = E.CONFIG_LISTE;
    await attendre(() => m.vues.length > avant, 'la capture suivante est repartie');
  });

  it('une commande / envoyée par le panneau déclenche des captures rapprochées, sans attendre la veille', async () => {
    const m = new EcranFactice();
    Object.assign(m, { poster: async () => ({ status: 'accepted' }) });
    m.ecran = E.SAISIE;
    await (m as unknown as { expedier(t: string): Promise<unknown> }).expedier('/model');
    m.ecran = E.MODEL; // le menu se dessine un instant après l'envoi
    await attendre(() => m.derniere?.ouvert === true, 'vue ouverte par la capture suivant la commande');
    const autre = new EcranFactice();
    Object.assign(autre, { poster: async () => ({ status: 'accepted' }) });
    await (autre as unknown as { expedier(t: string): Promise<unknown> }).expedier('bonjour');
    await stable(() => autre.captures, 3, 20, 'un message ordinaire ne déclenche aucune capture de plus');
    assert.equal(autre.captures, 1, 'celle de l’envoi, rien de plus');
  });

  it('la vue n’est jamais écrite dans les journaux : ni l’écran capturé, ni son contenu', async () => {
    const m = new EcranFactice();
    m.ecran = E.LOGIN_LIEN;
    await m.majInvite();
    await attendre(() => m.derniere?.ouvert === true, 'ouverte');
    assert.deepEqual(m.journal, []);
  });

});

// ── touches ────────────────────────────────────────────────────────────────────────────────────────────────────
const TMP = mkdtempSync(join(tmpdir(), 'maire-ecran-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

async function ouverte(ecran = E.MODEL, etat = ''): Promise<EcranFactice> {
  const m = new EcranFactice(etat);
  m.ecran = ecran;
  await m.majInvite();
  await attendre(() => m.derniere?.ouvert === true, 'vue ouverte');
  return m;
}
const sans = async (p: Promise<unknown>, statut: number, m: EcranFactice) => {
  await assert.rejects(p, new RegExp(`^Error: ${statut}\\b`));
  assert.deepEqual(m.touchesTapees, [], 'rien n’est tapé');
};

describe('maire#74 : touches transmises à l’écran interactif', () => {
  it('hors vue : 409 et aucun send-keys, même si l’écran du terminal est interactif entre-temps', async () => {
    const m = new EcranFactice();
    await sans(m.touchesEcran({ touche: 'Down' }), 409, m);
    m.ecran = E.MODEL; // interactif, mais la vue n'a jamais été ouverte côté serveur
    await sans(m.touchesEcran({ texte: 'x' }), 409, m);
  });

  it('chaque touche de la liste : send-keys <touche>, rien d’autre', async () => {
    const m = await ouverte();
    for (const t of TOUCHES) await m.touchesEcran({ touche: t });
    assert.deepEqual(m.touchesTapees, TOUCHES.map((t) => ['send-keys', t]));
  });

  it('texte : send-keys -l -- <texte>, y compris un texte qui ressemble à une option de tmux', async () => {
    const m = await ouverte(E.LOGIN_LIEN);
    for (const t of ['abc-123', '-X cancel', '-t %0', '--', 'é 日本 😀']) await m.touchesEcran({ texte: t });
    assert.deepEqual(m.touchesTapees, ['abc-123', '-X cancel', '-t %0', '--', 'é 日本 😀'].map((t) => ['send-keys', '-l', '--', t]));
  });

  it('texte qui finit par `;` : deux `\\` insérés avant le dernier `;` (tmux lit `;` et `\\;` en fin d’argument comme une fin de commande)', async () => {
    const m = await ouverte(E.LOGIN_LIEN);
    const cas: [string, string][] = [['abc;', 'abc\\\\;'], ['de\\;', 'de\\\\\\;'], [';', '\\\\;'], [';;', ';\\\\;'], ['a;b', 'a;b'], ['a\\', 'a\\']];
    for (const [texte] of cas) await m.touchesEcran({ texte });
    assert.deepEqual(m.touchesTapees, cas.map(([, argv]) => ['send-keys', '-l', '--', argv]));
  });

  it('refus d’une touche hors liste, d’un texte à caractère de contrôle, trop long, vide, ou des deux ensemble : 400, rien de tapé', async () => {
    const m = await ouverte();
    const mauvais: object[] = [
      { touche: 'C-c' }, { touche: 'Enter Enter' }, { touche: 'F1' }, { touche: 'enter' }, { touche: '' }, { touche: 'Down; kill-server' },
      { texte: 'a\nb' }, { texte: 'a\rb' }, { texte: 'a\tb' }, { texte: '\x1b[A' }, { texte: 'x\x7f' }, { texte: '\x9b' }, { texte: '\0' },
      { texte: '' }, { texte: 'é'.repeat(4097) }, { touche: 'Down', texte: 'a' }, {},
    ];
    for (const a of mauvais) await sans(m.touchesEcran(a as never), 400, m);
    await m.touchesEcran({ texte: 'é'.repeat(4096) });
    assert.equal(m.touchesTapees.length, 1, 'la borne de 4 096 caractères passe');
  });

  it('vue ouverte mais la capture faite juste avant de taper montre la saisie : 409, rien de tapé, la vue se referme', async () => {
    const m = await ouverte();
    m.ecran = E.SAISIE; // la commande s'est terminée entre la dernière capture et le geste
    await sans(m.touchesEcran({ touche: 'Enter' }), 409, m);
    assert.equal(m.derniere?.ouvert, false);
  });

  it('pendant un tour normal : jamais, même avec un pied « esc to interrupt »', async () => {
    const m = await ouverte();
    m.ecran = E.TOUR_EN_COURS;
    await sans(m.touchesEcran({ texte: 'rm -rf' }), 409, m);
  });

  it('un envoi ou une reprise en vol (#72) : 409', async () => {
    const m = await ouverte();
    (m as unknown as { envoisEnVol: number }).envoisEnVol = 1;
    await sans(m.touchesEcran({ touche: 'Down' }), 409, m);
    (m as unknown as { envoisEnVol: number }).envoisEnVol = 0;
    (m as unknown as { reprise: number }).reprise = 1;
    await sans(m.touchesEcran({ touche: 'Down' }), 409, m);
  });

  it('une question ouverte pendant que la vue est ouverte : 409 (le dialogue de la question n’est pas pour cette vue)', async () => {
    const m = await ouverte();
    const q = { type: 'assistant', uuid: 'q1', message: { content: [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Laquelle ?', header: 'h', multiSelect: false, options: [{ label: 'A', description: 'a' }] }] } }] } };
    m.merge([q]);
    await sans(m.touchesEcran({ touche: 'Enter' }), 409, m);
  });

  it('la session tmux qui n’est plus celle du maire : 409', async () => {
    const m = await ouverte();
    const tmux = m.tmux.bind(m);
    m.tmux = async (a: string[]) => (a[0] === 'show-environment' && a[3] === 'GC_SESSION_ID' ? 'GC_SESSION_ID=autre\n' : a[0] === 'list-sessions' ? 'autre 1\n' : tmux(a));
    await sans(m.touchesEcran({ touche: 'Down' }), 409, m);
  });

  // prouvait (#74) : `touches` refusée sur un écran sans pied reconnu / prouve (#110) : une touche nommée part sur une forme inconnue ouverte,
  // un texte reste refusé (409, rien de tapé : la condition d'avant, une forme inconnue peut être une invite nouvelle ou un shell).
  async function inconnue(): Promise<EcranFactice> {
    const m = new EcranFactice();
    m.stableMs = 30;
    m.ecran = E.SANS_PIED;
    await m.majInvite();
    await attendre(() => m.derniere?.ouvert === true, 'vue ouverte (forme inconnue)');
    return m;
  }
  it('forme inconnue ouverte : une touche nommée part, un texte est refusé (409), aucune frappe libre', async () => {
    const m = await inconnue();
    await m.touchesEcran({ touche: 'Down' });
    assert.deepEqual(m.touchesTapees, [['send-keys', 'Down']]);
    await assert.rejects(m.touchesEcran({ texte: 'ls' }), /^Error: 409 le texte ne se tape que sur un écran de commande reconnu/);
    assert.deepEqual(m.touchesTapees, [['send-keys', 'Down']], 'le texte n’est pas parti');
    assert.deepEqual(m.journal, ['touches : touche Down']);
  });

  it('forme inconnue ouverte mais la capture de contrôle montre la saisie : 409, rien tapé, la vue se referme', async () => {
    const m = await inconnue();
    m.ecran = E.SAISIE;
    await sans(m.touchesEcran({ touche: 'Enter' }), 409, m);
    assert.equal(m.derniere?.ouvert, false);
  });

  it('la vue ouverte sur une forme inconnue, la capture de contrôle montre un tour ou une invite : 409, rien tapé', async () => {
    for (const ecran of [E.TOUR_EN_COURS, E.INVITE, E.ENQUETE, E.COMPACTION, E.AUTOCOMPLETE]) {
      const m = await inconnue();
      m.ecran = ecran;
      await sans(m.touchesEcran({ touche: 'Enter' }), 409, m);
    }
  });

  // prouve (#110, BR-21) : jamais deux Échap rapprochés, de quelque origine ; le refus tombe avant la capture de contrôle (l'écran peut ne pas
  // s'être redessiné) et la règle ne touche que Escape.
  it('deux `touches` Escape rapprochés : le second est refusé (409), un seul send-keys, même sur un écran non redessiné', async (t) => {
    const m = await ouverte();
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); // la fenêtre de `interruptionMs` se juge sur une date figée
    await m.touchesEcran({ touche: 'Escape' });
    const captures = m.captures;
    await assert.rejects(m.touchesEcran({ touche: 'Escape' }), /^Error: 409 un Échap vient d’être envoyé/);
    assert.deepEqual(m.touchesTapees, [['send-keys', 'Escape']], 'un seul send-keys');
    assert.equal(m.captures, captures, 'refusé avant toute capture de contrôle');
    await m.touchesEcran({ touche: 'Down' }); // une autre touche n'est pas concernée
    assert.equal(m.touchesTapees.length, 2);
  });

  it('un Échap refusé (saisie normale à l’écran) ne marque pas la garde ; passé `interruptionMs`, le suivant part', async (t) => {
    const m = await ouverte();
    m.ecran = E.SAISIE;
    await sans(m.touchesEcran({ touche: 'Escape' }), 409, m);
    m.ecran = E.MODEL;
    await m.majInvite();
    await attendre(() => m.derniere?.ouvert === true, 'vue rouverte');
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); // après la dernière attente : elle a besoin de l'horloge réelle pour sa borne
    await m.touchesEcran({ touche: 'Escape' }); // le refus de la saisie n'a rien marqué
    await assert.rejects(m.touchesEcran({ touche: 'Escape' }), /^Error: 409 un Échap/);
    t.mock.timers.tick(m.interruptionMs);
    await m.touchesEcran({ touche: 'Escape' });
    assert.equal(m.touchesTapees.length, 2);
  });

  it('`touches` Escape puis `interrompre` : le second est refusé (409), un seul Échap parti ; et dans l’autre sens', async (t) => {
    const m = await ouverte();
    const n = await ouverte();
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); // les deux gestes se jugent sur une date figée
    await m.touchesEcran({ touche: 'Escape' });
    (m as unknown as { live: object }).live = { etat: 'travail' };
    m.ecran = E.TOUR_EN_COURS;
    await assert.rejects(m.interrompre(), /^Error: 409 interruption déjà envoyée/);
    assert.deepEqual(m.touchesTapees, [['send-keys', 'Escape']]);
    (n as unknown as { live: object }).live = { etat: 'travail' };
    n.ecran = E.TOUR_EN_COURS;
    await n.interrompre();
    n.ecran = E.MODEL;
    await assert.rejects(n.touchesEcran({ touche: 'Escape' }), /^Error: 409 un Échap/);
    assert.deepEqual(n.touchesTapees, [['send-keys', 'Escape']]);
  });

  it('après une touche, l’écran est republié sans attendre la veille', async () => {
    const m = await ouverte();
    const n = m.vues.length;
    m.ecran = E.MODEL_APRES_FLECHE;
    await m.touchesEcran({ touche: 'Down' });
    assert.ok(m.vues.length > n && m.derniere?.lignes.some((l) => l.includes('❯ 3.')));
  });

  it('le journal ne note que « touche <nom> » ou « texte (N caractères) »', async () => {
    const m = await ouverte(E.LOGIN_LIEN);
    await m.touchesEcran({ touche: 'Escape' });
    await m.touchesEcran({ texte: 'é日😀' });
    assert.deepEqual(m.journal, ['touches : touche Escape', 'touches : texte (3 caractères)']);
  });

  it('texte témoin : absent du journal, de tous les fichiers du dossier d’état, et de ce que le module publie', async () => {
    const etat = join(TMP, 'etat-temoin');
    mkdirSync(etat, { recursive: true });
    const temoin = 'témoin-7f3a9c-ne-doit-nulle-part-apparaître';
    const m = await ouverte(E.LOGIN_LIEN, etat);
    await m.touchesEcran({ texte: temoin });
    await m.touchesEcran({ texte: `code-${temoin}` });
    m.bump(); // publie l'état une fois de plus : l'état du panneau ne le porte pas non plus
    assert.equal(m.touchesTapees.length, 2, 'le texte est bien parti vers tmux');
    const tous = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? tous(join(d, f)) : [join(d, f)]));
    for (const f of tous(etat)) assert.ok(!readFileSync(f, 'utf8').includes(temoin), `témoin dans ${f}`);
    assert.ok(!m.journal.join('\n').includes(temoin), 'journal du cockpit');
    assert.ok(!JSON.stringify(m.vues).includes(temoin), 'vues publiées (l’écran du faux tmux ne l’a pas affiché)');
    assert.ok(!JSON.stringify(m.etat()).includes(temoin), 'état du panneau');
  });

  it('un texte refusé ne se retrouve ni dans le message d’erreur ni au journal', async () => {
    const m = await ouverte();
    const temoin = 'témoin-refusé-5b2e';
    await assert.rejects(m.touchesEcran({ texte: `${temoin}\n` }), (e: Error) => !e.message.includes(temoin));
    await assert.rejects(m.touchesEcran({ touche: temoin }), (e: Error) => !e.message.includes(temoin));
    assert.ok(!m.journal.join('\n').includes(temoin));
  });
});

// ── Page : liens, touches du clavier, texte à taper ─────────────────────────────────────────────────────────────
const liens = (lignes: string[], largeur: number) => liensEcran(lignes, largeur).flatMap((l) => l.filter((x) => x.lien));

describe('maire#74 : liens de l’écran (fil.ts)', () => {
  it('le lien du /login relevé, coupé par la CLI à la largeur exacte : reconstitué à l’identique, chaque morceau cliquable', () => {
    const { lignes, largeur } = vueDe(E.LOGIN_LIEN);
    assert.equal(largeur, E.LARGEUR);
    assert.ok(E.lienCoupe().length >= 3);
    const l = liens(lignes, largeur);
    assert.equal(l.length, E.lienCoupe().length, 'un lien par morceau');
    assert.ok(l.every((x) => x.lien === E.LIEN_LONG), 'tous vers l’adresse entière');
    assert.deepEqual(l.map((x) => x.texte), E.lienCoupe(), 'les morceaux mis bout à bout redonnent le lien');
  });

  it('lien coupé sur 2 et sur 5 lignes', () => {
    for (const n of [2, 5]) {
      const lien = 'https://exemple.invalid/' + 'a1b2c3'.repeat(Math.ceil((n * 100 - 30) / 6)).slice(0, n * 100 - 24 - 40);
      const morceaux = E.lienCoupe(lien);
      assert.equal(morceaux.length, n, `${n} morceaux`);
      const r = liens(['avant', ...morceaux, 'après'], 100);
      assert.ok(r.length === n && r.every((x) => x.lien === lien), `${n} lignes`);
    }
  });

  it('ligne plus courte que la largeur : pas de jointure ; ligne suivante qui commence par un espace : pas de jointure', () => {
    const court = liens(['voir https://exemple.invalid/a', 'suite-sans-espace'], 100);
    assert.deepEqual(court.map((x) => x.lien), ['https://exemple.invalid/a']);
    const pleine = 'https://exemple.invalid/' + 'x'.repeat(76);
    assert.equal(pleine.length, 100);
    assert.deepEqual(liens([pleine, ' indentée'], 100).map((x) => x.lien), [pleine]);
    assert.deepEqual(liens([pleine, ''], 100).map((x) => x.lien), [pleine]);
  });

  it('un texte après l’URL n’est pas collé ; la ponctuation finale n’en fait pas partie', () => {
    const r = liensEcran(['Ouvre https://exemple.invalid/p?a=1&b=2, puis (https://exemple.invalid/q).'], 100)[0];
    assert.deepEqual(r.filter((x) => x.lien).map((x) => x.lien), ['https://exemple.invalid/p?a=1&b=2', 'https://exemple.invalid/q']);
    assert.equal(r.map((x) => x.texte).join(''), 'Ouvre https://exemple.invalid/p?a=1&b=2, puis (https://exemple.invalid/q).', 'le texte de la ligne est intact');
  });

  it('jamais un autre schéma que http et https ; une adresse illisible n’est pas un lien', () => {
    assert.deepEqual(liens(['javascript:alert(1) data:text/html,x file:///etc/passwd ftp://exemple.invalid/ https://'], 100), []);
    assert.equal(liens(['http://exemple.invalid/'], 100).length, 1);
  });

  it('le texte d’une ligne sans lien est rendu tel quel, une ligne vide donne un segment vide', () => {
    assert.deepEqual(liensEcran(['', 'un texte'], 10), [[{ texte: '' }], [{ texte: 'un texte' }]]);
  });
});

describe('maire#74 : touches du clavier, texte à taper, signature de l’écran (fil.ts)', () => {
  it('flèches, Entrée, Échap, Tab, Maj+Tab, Retour arrière, Espace → noms de touches tmux ; le reste → null', () => {
    const k = (key: string, o: object = {}) => toucheClavier({ key, ...o });
    assert.deepEqual(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape', 'Tab', 'Backspace', ' '].map((x) => k(x)), ['Up', 'Down', 'Left', 'Right', 'Enter', 'Escape', 'Tab', 'BSpace', 'Space']);
    assert.equal(k('Tab', { shiftKey: true }), 'BTab');
    for (const x of ['a', 'F1', 'Delete', 'Home', 'Control', 'Shift']) assert.equal(k(x), null, x);
    for (const m of ['ctrlKey', 'altKey', 'metaKey']) assert.equal(k('Enter', { [m]: true }), null, `${m} : jamais une combinaison`);
    for (const nom of toucheNomsDeLaListe()) assert.ok((TOUCHES as readonly string[]).includes(nom), 'chaque nom est dans la liste fermée du serveur');
  });

  it('texte à taper : un collage multiligne devient une ligne, aucun caractère de contrôle, 4 096 caractères au plus', () => {
    assert.equal(texteATaper('ab\ncd\r\nef\tgh'), 'ab cd ef gh');
    assert.equal(texteATaper('\x1b[Ax\x9b'), ' [Ax ');
    assert.equal(Array.from(texteATaper('é'.repeat(5000))).length, 4096);
    assert.equal(texteATaper('code-é日😀'), 'code-é日😀');
  });

  it('signature : titre et pied ; la même pour un écran dont seul le curseur a bougé, autre pour un autre écran', () => {
    assert.equal(signatureEcran(vueDe(E.MODEL).lignes), signatureEcran(vueDe(E.MODEL_APRES_FLECHE).lignes));
    assert.notEqual(signatureEcran(vueDe(E.MODEL).lignes), signatureEcran(vueDe(E.LOGIN_CHOIX).lignes));
    assert.notEqual(signatureEcran(vueDe(E.CONFIG).lignes), signatureEcran(vueDe(E.CONFIG_LISTE).lignes), 'le pied change : un autre écran');
    assert.equal(signatureEcran([]), '\n');
  });
});

function toucheNomsDeLaListe(): string[] {
  return ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape', 'Tab', 'Backspace', ' '].map((key) => toucheClavier({ key }) ?? '');
}
