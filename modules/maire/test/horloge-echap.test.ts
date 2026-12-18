// gc-cockpit#131 : l'option de construction `horlogeEchap` du `Maire` a pour défaut `Date.now`, la valeur d'avant l'option. Un `Maire`
// construit SANS l'option, avec `Date` figée par `mock.timers`, couvre les trois entrées (`touches`, `interrompre`, `retour`) et l'état
// publié (`gestes`, qui lit `echapRecent`) des deux côtés de `interruptionMs`. Faux tmux minimal ; noms factices seulement.
import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { Maire, type ConfigMaire } from '../maire.ts';
import * as E from './fixtures-ecrans.ts';

const config: ConfigMaire = { api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: '/nulle/part/crochets', transcripts: '/nulle/part/projets' };
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Le vrai `Maire`, construit sans option `horlogeEchap` ; seul le lancement du processus tmux (`execTmux`) est remplacé.
class MaireDefaut extends Maire {
  ecran = E.SAISIE;
  appels: string[][] = [];
  constructor() {
    super(config, { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined }, '');
    this.reset('s1', 'mayor');
    this.confirmeMs = 5;
    this.ecranMs = 5;
    this.toucheEcranMs = 0;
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
}

// La vue de l'écran de commande ouverte (le geste `touches` est alors permis), avant de figer `Date`.
async function ouverte(): Promise<MaireDefaut> {
  const m = new MaireDefaut();
  m.ecran = E.MODEL;
  for (let k = 0; k < 400 && !(m as unknown as { vue: { ouvert: boolean } }).vue.ouvert; k++) {
    await m.majInvite(); // l'écran est jugé, puis confirmé `confirmeMs` plus tard : la vue s'ouvre
    await dormir(5);
  }
  assert.ok((m as unknown as { vue: { ouvert: boolean } }).vue.ouvert, 'la vue de l’écran de commande est ouverte');
  return m;
}

describe('maire#131 : défaut de `horlogeEchap` (Date.now), les trois entrées et l’état publié', () => {
  const MS = 3000; // `interruptionMs` par défaut

  it('`touches` Escape : premier à T ; second à T + interruptionMs − 1 refusé (409), à T + interruptionMs accepté', async () => {
    const m = await ouverte();
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    try {
      assert.deepEqual(await m.touchesEcran({ touche: 'Escape' }), { ok: true });
      mock.timers.tick(MS - 1);
      await assert.rejects(m.touchesEcran({ touche: 'Escape' }), /^Error: 409 un Échap vient d’être envoyé/);
      mock.timers.tick(1);
      assert.deepEqual(await m.touchesEcran({ touche: 'Escape' }), { ok: true });
      assert.equal(m.frappes.length, 2, 'deux `send-keys` porteurs d’Échap seulement');
    } finally {
      mock.timers.reset();
      m.fermerVue();
    }
  });

  it('`interrompre` : premier à T ; second à T + interruptionMs − 1 refusé (409), à T + interruptionMs accepté', async () => {
    const m = new MaireDefaut();
    m.live = { etat: 'travail' };
    m.ecran = E.TOUR_EN_COURS;
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    try {
      assert.deepEqual(await m.interrompre(), { ok: true });
      mock.timers.tick(MS - 1);
      await assert.rejects(m.interrompre(), /^Error: 409 interruption déjà envoyée/);
      mock.timers.tick(1);
      assert.deepEqual(await m.interrompre(), { ok: true });
      assert.equal(m.frappes.length, 2);
    } finally {
      mock.timers.reset();
    }
  });

  it('`retour` (marque) : `retour` à T ; `interrompre` à T + interruptionMs − 1 refusé (409), à T + interruptionMs accepté', async () => {
    const m = new MaireDefaut();
    m.live = { etat: 'attente' };
    m.ecran = E.SAISIE;
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    try {
      assert.deepEqual(await m.gesteNomme('retour'), { ok: true });
      m.live = { etat: 'travail' };
      m.ecran = E.TOUR_EN_COURS;
      mock.timers.tick(MS - 1);
      await assert.rejects(m.interrompre(), /^Error: 409 interruption déjà envoyée/);
      mock.timers.tick(1);
      assert.deepEqual(await m.interrompre(), { ok: true });
      await dormir(30); // laisse finir le guet lancé après `retour`
    } finally {
      mock.timers.reset();
    }
  });

  it('état publié : après `retour` à T, `echapRecent` est vrai à T + interruptionMs − 1 (aucun geste possible) et faux à T + interruptionMs (`retour` redevient possible)', async () => {
    const m = new MaireDefaut();
    m.live = { etat: 'attente' };
    m.ecran = E.SAISIE;
    await m.majInvite(); // l'écran vu est posé avant de figer `Date` : les `gestes` publiés se jugent dessus
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    try {
      assert.deepEqual(await m.gesteNomme('retour'), { ok: true });
      mock.timers.tick(MS - 1);
      assert.equal((m.etat() as { gestes?: string[] }).gestes, undefined, 'Échap récent : aucun geste publié');
      mock.timers.tick(1);
      assert.deepEqual((m.etat() as { gestes?: string[] }).gestes, ['retour'], 'délai écoulé : `retour` est publié');
      await dormir(30); // laisse finir le guet lancé après `retour`
    } finally {
      mock.timers.reset();
    }
  });
});
