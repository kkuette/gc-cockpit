// Relance d'une session (#116, WI-1) : rien n'est écrit pendant la relance, et l'état du module (T-D, T-F, REQ-006, REQ-009, REQ-010).
// Le vrai `Maire` sur le faux superviseur strict ; un faux tmux dont `execTmux` est compté : seuls les appels du geste testé comptent
// (aucune veille ne tourne, `majInvite` n'est joué que là où l'essai le dit). Noms factices seulement.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Maire, RELANCE_EN_COURS_ECRITURE } from '../maire.ts';
import { ajouter, type ElementFile } from '../file.ts';
import { attendre, preparer, relanceDe, rejet, type Monde } from './fixtures-relance.ts';

class MaireCompte extends Maire {
  appels: string[][] = [];
  protected override async execTmux(args: string[], stdin?: string): Promise<string> {
    this.appels.push(args);
    return super.execTmux(args, stdin);
  }
}
const { monde, tour, retour } = preparer('relance-gardes');
const ECRITURES_TMUX = new Set(['send-keys', 'load-buffer', 'paste-buffer']);
const frappes = (m: MaireCompte) => m.appels.filter((a) => ECRITURES_TMUX.has(a[0]));
const REFUS = new RegExp(`^409 ${RELANCE_EN_COURS_ECRITURE.replaceAll(/[()]/g, '\\$&')}$`);
type Interne = { chaineEnvoi: Promise<void>; envoisEnVol: number; file: ElementFile[]; pas(): Promise<boolean>; libre(): boolean; expedier(t: string, o: string): Promise<unknown> };
const interne = (m: Maire) => m as unknown as Interne;
const monte = (o: Parameters<typeof monde>[0] = {}) => monde<MaireCompte>({ ...o, classe: MaireCompte });

describe('relance : rien n’est écrit pendant la relance (T-D1, REQ-006, AC-9)', () => {
  it('les huit écritures sont refusées par un texte fermé : zéro écriture au superviseur, zéro frappe tmux', async () => {
    const w = await monte();
    await w.m.relancer();
    const avantEcritures = w.faux.ecritures().length;
    const ecritures: [string, () => Promise<unknown>][] = [
      ['envoyer', () => w.m.envoyer('bonjour')],
      ['envoyer avec suivi', () => w.m.envoyer('bonjour', [], 'abcd1234')],
      ['repondre', () => w.m.repondre('q1', [])],
      ['approuver', () => w.m.approuver({ action: 'approve' })],
      ['annuler_claude', () => w.m.annulerClaude('c1-aaaaaaaa')],
      ['modifier_claude', () => w.m.modifierClaude('c1-aaaaaaaa')],
      ['interrompre', () => w.m.interrompre()],
      ['touches', () => w.m.touchesEcran({ touche: 'Enter' })],
      ['geste fond', () => w.m.gesteNomme('fond')],
      ['geste retour', () => w.m.gesteNomme('retour')],
    ];
    for (const [nom, f] of ecritures) await rejet(f(), REFUS).catch((e: Error) => assert.fail(`${nom} : ${e.message}`));
    assert.equal(w.faux.envois.length, 0, 'aucun submit ni respond');
    assert.equal(w.faux.ecritures().length, avantEcritures, 'aucune écriture de plus que le kill');
    assert.equal(frappes(w.m).length, 0, 'aucun send-keys, load-buffer ni paste-buffer');
    assert.deepEqual(w.faux.interdits, []);
    await retour(w); // le retour rend les écritures possibles : le refus ne dure pas plus que la relance
    await assert.doesNotReject(w.m.approuver({ action: 'approve' }));
    assert.equal(w.faux.envois.length, 1, 'une écriture normale part de nouveau après le retour');
  });

  it('pendant « incertaine » aussi ; après « pas revenue » et « pas partie », non', async () => {
    const w = await monte();
    w.faux.reglage.kill.code = 500;
    await rejet(w.m.relancer(), /^502 /);
    assert.equal(relanceDe(w.m)?.etat, 'incertaine');
    await rejet(w.m.approuver({ action: 'approve' }), REFUS);
    await tour(w, 200_000);
    assert.equal(relanceDe(w.m)?.etat, 'pas partie');
    await assert.doesNotReject(w.m.approuver({ action: 'approve' }));
  });

  it('T-D2 un envoi accepté qui attend sa place est refusé à son tour, son issue est « echec », il n’est pas renvoyé', async () => {
    const w = await monte();
    const i = interne(w.m);
    let liberer!: () => void;
    i.chaineEnvoi = new Promise<void>((ok) => (liberer = ok)); // l'envoi qui le précède n'est pas fini
    i.envoisEnVol = 1;
    assert.deepEqual(await w.m.envoyer('bonjour', [], 'abcd1234'), { status: 'remis', id: 'abcd1234' });
    await w.m.relancer();
    liberer();
    await attendre(() => (w.m.etat().livraisons as { id: string; etat: string }[] | undefined)?.some((l) => l.id === 'abcd1234' && l.etat === 'echec') === true, 'l’issue « echec » est publiée');
    i.envoisEnVol = 0;
    assert.equal(w.faux.envois.length, 0, 'jamais un submit');
    assert.equal(frappes(w.m).length, 0);
    await retour(w);
    assert.equal(w.faux.envois.length, 0, 'il n’est pas renvoyé au retour');
    assert.equal(frappes(w.m).length, 0);
    assert.deepEqual(w.faux.interdits, []);
  });

  it('T-D3 un `submit` parti, puis la relance : un submit, un kill, aucun collage de plus, même après le retour', async () => {
    const w = await monte({ tmux: false });
    w.faux.reglage.retenirSubmit = true;
    const envoi = w.m.envoyer('bonjour');
    await attendre(() => w.faux.envois.length === 1, 'le submit est parti');
    await w.m.relancer(); // jamais impossible, un envoi en vol ne la refuse pas
    w.faux.relacherEnvois();
    await envoi;
    await retour(w);
    assert.equal(w.faux.envois.filter((e) => e.op === 'submit').length, 1, 'un seul submit, même après le retour');
    assert.equal(w.faux.kills().length, 1);
    assert.equal(w.m.appels.filter((a) => a[0] === 'paste-buffer').length, 0);
    assert.deepEqual(w.faux.interdits, []);
  });

  it('T-D4 un élément de la file du panneau reste en attente, sans erreur, jusqu’au retour ; il part alors par les règles d’aujourd’hui', async () => {
    const w = await monte();
    const i = interne(w.m);
    const envoyes: string[] = [];
    i.expedier = async (texte) => void envoyes.push(texte);
    i.libre = () => true;
    i.file = ajouter([], 'f1', '!echo essai', Date.now());
    await w.m.relancer();
    assert.equal(await i.pas(), false);
    assert.equal(envoyes.length, 0, 'rien ne part pendant la relance');
    assert.deepEqual(w.m.etat().file, { panneau: [{ id: 'f1', texte: '!echo essai', ts: (i.file[0] as ElementFile).ts, etat: 'attente', erreur: null }], claude: [] });
    await retour(w);
    await i.pas();
    assert.deepEqual(envoyes, ['!echo essai'], 'après le retour, la file avance');
  });

  it('T-D5 `gestes` est vide pendant la relance et rendu ensuite', async () => {
    const w = await monte();
    await w.m.majInvite(); // capture du guet : le maire frais n'est pas au repos, l'écran offre « interrompre »
    const offerts = w.m.etat().gestes;
    assert.deepEqual(offerts, ['interrompre']);
    await w.m.relancer();
    await w.m.majInvite();
    assert.equal('gestes' in w.m.etat(), false, 'la barre est inactive pendant la relance, comme le refus');
    await retour(w);
    await tour(w, 0);
    assert.deepEqual(w.m.etat().gestes, offerts);
  });
});

describe('relance : ce que devient l’état du module (T-F, REQ-009, AC-12)', () => {
  it('T-F1 l’identifiant et le fil sont gardés (aucun `reset`), la vue et les captures sont vidées, la cible est à réévaluer', async () => {
    const w = await monte();
    await w.m.majInvite(); // une capture du guet et un écran vu
    const i = w.m as unknown as {
      ecranGuet: unknown;
      ecranVu: unknown;
      cibleDouteuse: boolean;
      epoqueEcran: number;
      generation: number;
      issues: Map<string, { etat: string; t: number }>;
      position: Map<string, unknown>;
      suivis: Set<string>;
    };
    i.issues.set('abcd1234', { etat: 'livre', t: w.c.v });
    i.suivis.add('11112222');
    const avant = { cle: w.m.cle, generation: i.generation, epoque: i.epoqueEcran, sid: w.m.state.sid, tmux: w.m.state.tmux };
    assert.ok(i.ecranVu !== null);
    await w.m.relancer();
    assert.equal(w.m.cle, avant.cle, 'le fil et son époque ne sont pas vidés');
    assert.equal(i.generation, avant.generation, 'aucun reset : un envoi qui attend sa place est refusé par la relance, pas par la session changée');
    assert.equal(w.m.state.sid, avant.sid, 'l’identifiant de session est gardé');
    assert.equal(w.m.state.tmux, avant.tmux);
    assert.equal(i.ecranGuet, null);
    assert.equal(i.ecranVu, null);
    assert.equal(i.cibleDouteuse, true, 'la cible tmux est à réévaluer');
    assert.ok(i.epoqueEcran > avant.epoque, 'aucune capture d’avant n’est réutilisée');
    assert.ok(i.suivis.has('11112222'), 'un suivi en cours est gardé, jamais renvoyé');
    assert.deepEqual(w.m.etat().livraisons, [{ id: 'abcd1234', etat: 'livre' }], 'les issues publiées sont gardées');
  });

  it('T-F2 la relance n’appelle aucune commande tmux, liaison éteinte comme allumée', async () => {
    for (const liaison of [false, true]) {
      const w = await monte({ cfg: { liaison } });
      await w.m.relancer();
      assert.equal(w.m.appels.length, 0, `liaison ${String(liaison)} : zéro appel tmux du geste`);
      assert.ok(!w.journal.some((l) => l.startsWith('geste :')), 'la relance ne passe pas par geste() : aucune ligne « geste : »');
      assert.equal(w.faux.kills().length, 1);
      w.m.fermerLiaison();
    }
  });
});

// Pour la lisibilité des essais : le type du monde, réexporté ici.
export type { Monde };
