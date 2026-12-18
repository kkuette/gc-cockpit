// Le message d'office du maire relancé (#120, `maire` 0.22.0) : E-1 à E-10 de la table du plan (REQ-004 à REQ-012, REQ-014). Le vrai `Maire`, le faux
// superviseur strict de `fixtures-relance.ts` (il note le corps de chaque `submit`), un faux tmux dont les frappes sont comptées, une horloge injectée :
// aucune attente réelle, des états observés avec une borne. Chaque essai finit par `faux.interdits` vide. Noms factices seulement.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ajouter, estCommande, type ElementFile } from '../file.ts';
import {
  FIN_MESSAGE_MS,
  INVITE_MS,
  Maire,
  MESSAGE_RELANCE,
  messageRelance,
  MOTIFS_PREVENIR,
  MOTS_RELANCE,
  PREVENIR_ESSAIS,
  PREVENIR_FENETRE_MS,
  RELANCE_MIN_MS,
  RETOUR_MS,
  REVENUE_MS,
  dialogueEcran,
} from '../maire.ts';
import * as E from './fixtures-ecrans.ts';
import { attendre, preparer, relanceDe, rejet, tousJournaux, type Monde } from './fixtures-relance.ts';

class MaireCompte extends Maire {
  appels: string[][] = [];
  protected override async execTmux(args: string[], stdin?: string): Promise<string> {
    this.appels.push(args);
    return super.execTmux(args, stdin);
  }
}
const { TMP, tmux, monde, tour, retour, session } = preparer('relance-prevenir');
const FRAPPES = new Set(['send-keys', 'load-buffer', 'paste-buffer']);
const frappes = (m: MaireCompte) => m.appels.filter((a) => FRAPPES.has(a[0]));
const monte = (o: Parameters<typeof monde>[0] = {}) => monde<MaireCompte>({ ...o, classe: MaireCompte });

type Interne = {
  state: { sid: string | null; activity: unknown; pending: unknown };
  invite: string | null;
  file: ElementFile[];
  envoisEnVol: number;
  reprise: number;
  prevenir: { etat: string; motif?: string; tentatives: number; fin?: number } | null;
  question: () => unknown;
  expedier: (t: string, o: string, opt: { issue?: (c: string) => void }) => Promise<unknown>;
  pas(): Promise<boolean>;
};
const interne = (m: Maire) => m as unknown as Interne;
const repos = (w: Monde) => void (interne(w.m).state.activity = 'idle'); // le maire est au repos : `libre()` est vrai (rien en file chez Claude Code)
const submits = (w: Monde) => w.faux.envois.filter((e) => e.op === 'submit');
const textes = (w: Monde) => submits(w).map((e) => (JSON.parse(e.corps) as { message: string }).message);
const prevenu = (w: Monde) => w.m.etat().prevenu as { etat: string; motif?: string } | undefined;
const attendu = (w: Monde) => messageRelance(relanceDe(w.m)?.depuis ?? -1) ?? assert.fail('depuis illisible');
// Relance acceptée, le maire au repos, la session part puis revient : le retour est vu, le message est « prêt ». Rien n'est encore envoyé.
async function revenue(w: Monde, auRepos = true): Promise<void> {
  await w.m.relancer();
  if (auRepos) repos(w);
  await retour(w);
}
const envoye = (w: Monde, n = 1) => attendre(() => submits(w).length >= n && prevenu(w)?.etat !== 'envoi en cours', `le message d'office part (${n})`);

describe('message d’office : le texte (E-1, REQ-006, REQ-014)', () => {
  it('E-1 texte figé ; seule l’heure change ; une ligne, jamais une commande ; null sur une entrée illisible', () => {
    assert.equal(
      MESSAGE_RELANCE,
      '[cockpit] Ta session a été relancée depuis le cockpit à {heure} UTC. Tout ce qui tournait chez toi est perdu : tâches de fond, guets de workflow, commandes en arrière-plan. Repose tes guets et vérifie l’état de tes workflows en cours. Message automatique, sans réponse attendue.',
    );
    const a = messageRelance(0);
    const b = messageRelance(13 * 3600 + 7 * 60 + 59);
    assert.ok(a !== null && b !== null);
    assert.equal(a, MESSAGE_RELANCE.replace('{heure}', '00:00'));
    assert.equal(b, MESSAGE_RELANCE.replace('{heure}', '13:07'), 'HH:MM UTC, secondes écartées');
    for (const t of [a, b]) {
      assert.ok(!t.includes('\n') && !t.includes('{heure}'));
      assert.ok(t.length < 20_000 && t.startsWith('['));
      assert.equal(estCommande(t), false, 'jamais pris pour une commande (`!`, `/`)');
    }
    for (const mauvais of [NaN, -1, 1.5, Infinity, 1e20, '5' as unknown as number, null as unknown as number, undefined as unknown as number]) {
      assert.equal(messageRelance(mauvais), null, String(mauvais));
    }
    assert.equal(messageRelance.length, 1, 'un seul argument : rien d’autre ne peut y entrer');
  });
});

describe('message d’office : le chemin normal, une fois (E-2, E-3, REQ-004, REQ-005, REQ-007)', () => {
  it('E-2 demandée → départ → retour → un seul submit avec le texte attendu ; ligne de mesure puis « maire prévenu » ; publié « prévenu »', async () => {
    const w = await monte();
    assert.equal(prevenu(w), undefined, 'rien avant la relance');
    await revenue(w);
    assert.deepEqual(prevenu(w), { etat: 'en attente' }, 'le retour est vu : « prêt » se publie « en attente »');
    assert.equal(submits(w).length, 0, 'rien ne part dans le tour qui lit le retour');
    await tour(w, INVITE_MS);
    await envoye(w);
    assert.deepEqual(textes(w), [attendu(w)]);
    assert.deepEqual(prevenu(w), { etat: 'prévenu' });
    const mesure = w.journal.findIndex((l) => /^envoi : relance · .* · livré$/.test(l));
    const fin = w.journal.indexOf('relance : maire prévenu');
    assert.ok(mesure >= 0 && fin > mesure, 'ligne de mesure d’origine « relance », puis la ligne fermée');
    assert.equal(frappes(w.m).length, 0, 'voie Gas City (`submit`) : aucune frappe tmux');
    assert.deepEqual(w.faux.interdits, []);
  });

  it('E-3 une fois : 20 tours, republications et lectures répétées → un seul submit ; une seconde relance (après 180 s) → un second cycle', async () => {
    const w = await monte();
    await revenue(w);
    await tour(w, INVITE_MS);
    await envoye(w);
    for (let n = 0; n < 20; n++) await tour(w, INVITE_MS);
    w.m.etat();
    assert.equal(submits(w).length, 1, 'jamais un second message pour la même relance');
    await tour(w, RELANCE_MIN_MS);
    session(w, 'active', true);
    await w.m.relancer();
    repos(w);
    await retour(w);
    await tour(w, INVITE_MS);
    await envoye(w, 2);
    assert.equal(submits(w).length, 2, 'un nouveau cycle, un nouveau message');
    for (let n = 0; n < 10; n++) await tour(w, INVITE_MS);
    assert.equal(submits(w).length, 2);
    assert.equal(w.journal.filter((l) => l === 'relance : maire prévenu').length, 2);
    assert.deepEqual(w.faux.interdits, []);
  });

  it('E-3 une nouvelle relance remplace le message resté « prêt » : il est dit « non prévenu (nouvelle relance) » et le second cycle part', async () => {
    const w = await monte();
    await revenue(w, false); // le maire n'est pas au repos : le message attend
    await tour(w, INVITE_MS);
    assert.equal(submits(w).length, 0);
    await tour(w, RELANCE_MIN_MS - 10_000 - INVITE_MS);
    session(w, 'active', true);
    await w.m.relancer();
    assert.ok(w.journal.includes('relance : maire non prévenu (nouvelle relance)'));
    repos(w);
    await retour(w);
    await tour(w, INVITE_MS);
    await envoye(w);
    assert.equal(submits(w).length, 1, 'un seul message, celui de la nouvelle relance');
    assert.deepEqual(w.faux.interdits, []);
  });
});

describe('message d’office : jamais, dans le doute (E-4, REQ-004, REQ-015)', () => {
  const aucun = (w: Monde, quoi: string) => {
    assert.equal(submits(w).length, 0, `${quoi} : zéro submit`);
    assert.equal(frappes(w.m as MaireCompte).length, 0, `${quoi} : zéro frappe`);
    assert.deepEqual(w.faux.interdits, []);
  };

  it('relance « incertaine » (5xx) puis retour vu : rien n’est envoyé, le motif est publié', async () => {
    const w = await monte();
    w.faux.reglage.kill.code = 500;
    await rejet(w.m.relancer(), /^502 /);
    assert.equal(relanceDe(w.m)?.etat, 'incertaine');
    assert.deepEqual(prevenu(w), { etat: 'non prévenu', motif: 'relance incertaine' });
    repos(w);
    await retour(w);
    for (let n = 0; n < 5; n++) await tour(w, INVITE_MS);
    assert.deepEqual(prevenu(w), { etat: 'non prévenu', motif: 'relance incertaine' });
    assert.ok(w.journal.includes('relance : maire non prévenu (relance incertaine)'));
    aucun(w, 'incertaine');
    await tour(w, REVENUE_MS + FIN_MESSAGE_MS + 1);
    await tour(w, 0);
    assert.equal(prevenu(w), undefined, 'retiré après FIN_MESSAGE_MS');
  });

  it('réponse perdue (connexion coupée) : « incertaine », rien n’est envoyé', async () => {
    const w = await monte();
    w.faux.reglage.kill.couper = true;
    await rejet(w.m.relancer(), /^504 /);
    repos(w);
    await retour(w);
    await tour(w, INVITE_MS);
    assert.equal(prevenu(w)?.motif, 'relance incertaine');
    aucun(w, 'réponse perdue');
  });

  it('« pas revenue dans le délai » : rien n’est envoyé, motif « retour non vu »', async () => {
    const w = await monte();
    await w.m.relancer();
    repos(w);
    session(w, 'asleep', false);
    await tour(w, 5000, true);
    await tour(w, RETOUR_MS);
    assert.equal(relanceDe(w.m)?.etat, 'pas revenue');
    assert.deepEqual(prevenu(w), { etat: 'non prévenu', motif: 'retour non vu' });
    assert.ok(w.journal.includes('relance : maire non prévenu (retour non vu)'));
    session(w, 'active', true); // la session revient après la borne : trop tard, aucun message
    await tour(w, 10_000);
    await tour(w, INVITE_MS);
    aucun(w, 'pas revenue');
  });

  it('« pas vue repartir » : rien n’est envoyé, motif « retour non vu »', async () => {
    const w = await monte();
    await w.m.relancer();
    repos(w);
    for (let n = 0; n < 6; n++) await tour(w, 25_000, true);
    await tour(w, RETOUR_MS);
    assert.equal(relanceDe(w.m)?.etat, 'pas partie');
    assert.deepEqual(prevenu(w), { etat: 'non prévenu', motif: 'retour non vu' });
    aucun(w, 'pas partie');
  });

  it('refus du superviseur (409, 404) ou « trop proche » : rien n’est armé, rien n’est envoyé', async () => {
    for (const code of [409, 404]) {
      const w = await monte();
      w.faux.reglage.kill.code = code;
      await rejet(w.m.relancer(), /^502 /);
      assert.equal(prevenu(w), undefined, `${code} : rien d'armé`);
      repos(w);
      await tour(w, 10_000);
      await tour(w, INVITE_MS);
      assert.equal(prevenu(w), undefined);
      aucun(w, String(code));
    }
    const w = await monte();
    await revenue(w);
    await tour(w, INVITE_MS);
    await envoye(w);
    await tour(w, REVENUE_MS + 1);
    await rejet(w.m.relancer(), /^409 relance trop proche/);
    await tour(w, INVITE_MS);
    await tour(w, INVITE_MS);
    assert.equal(submits(w).length, 1, 'un refus « trop proche » n’arme rien : toujours le seul message du premier cycle');
    assert.deepEqual(w.faux.interdits, []);
  });

  it('la session suivie change avant l’envoi : « non prévenu (session changée) », zéro submit', async () => {
    const w = await monte();
    await revenue(w, false); // pas au repos : le message attend
    await tour(w, INVITE_MS);
    assert.equal(submits(w).length, 0);
    interne(w.m).state.sid = 's-2';
    repos(w);
    await tour(w, INVITE_MS);
    assert.deepEqual(prevenu(w), { etat: 'non prévenu', motif: 'session changée' });
    assert.ok(w.journal.includes('relance : maire non prévenu (session changée)'));
    aucun(w, 'session changée');
  });

  it('une relance d’un maire ne fait rien envoyer à un autre maire (même faux superviseur)', async () => {
    const a = await monte();
    const b = await monde({ faux: a.faux, cfg: { relance: true } });
    repos(b);
    await revenue(a);
    for (let n = 0; n < 4; n++) {
      await tour(a, INVITE_MS);
      await tour(b, INVITE_MS);
    }
    await envoye(a);
    assert.equal(b.m.etat().prevenu, undefined, 'le second maire n’a rien publié');
    assert.equal(submits(a).length, 1);
    assert.deepEqual(b.journal.filter((l) => l.startsWith('relance :')), []);
  });
});

describe('message d’office : clé éteinte, rien ne bouge (E-11, REQ-013)', () => {
  it('E-11 clé éteinte : `relancer` 403 sans requête, ni état ni message, et un maire relancé n’en prévient pas un autre (clé éteinte)', async () => {
    const a = await monde(); // clé allumée : relancé, revenu, prévenu
    const eteint = await monde({ faux: a.faux, cfg: { relance: false } });
    repos(eteint);
    const avant = a.faux.requetes.length;
    await rejet(eteint.m.relancer(), /^403 la relance n’est pas offerte/);
    assert.equal(a.faux.requetes.length, avant, 'zéro requête vers la ville');
    await revenue(a);
    for (let n = 0; n < 6; n++) {
      await tour(a, INVITE_MS);
      await tour(eteint, INVITE_MS);
    }
    await envoye(a);
    assert.equal(submits(a).length, 1, 'le maire relancé est prévenu, une fois');
    assert.ok(!('prevenu' in eteint.m.etat()) && !('relance' in eteint.m.etat()) && !('relance_permise' in eteint.m.etat()), 'clé éteinte : rien de la relance dans l’état');
    assert.deepEqual(eteint.journal.filter((l) => l.startsWith('envoi : relance') || l.startsWith('relance : maire')), [], 'clé éteinte : ni message ni ligne de journal du message');
    assert.deepEqual(a.faux.interdits, []);
  });
});

describe('message d’office : un redémarrage du module n’envoie rien (E-5, REQ-010)', () => {
  const contenus = (dossier: string, vus: string[] = []): string[] => {
    for (const nom of readdirSync(dossier)) {
      const f = join(dossier, nom);
      if (statSync(f).isDirectory()) contenus(f, vus);
      else if (statSync(f).size < 1_000_000) vus.push(readFileSync(f, 'utf8'));
    }
    return vus;
  };

  it('un Maire neuf entre l’acceptation et le retour : zéro submit ; après la livraison : zéro second ; rien n’est écrit sur disque', async () => {
    const w = await monde();
    await w.m.relancer();
    repos(w);
    const neuf = await monde({ faux: w.faux });
    repos(neuf);
    await retour(w); // la session part et revient
    for (let n = 0; n < 6; n++) await tour(neuf, INVITE_MS); // le module redémarré ne connaît aucune relance : il ne lit rien et n'envoie rien
    assert.equal(neuf.m.etat().prevenu, undefined);
    assert.equal(submits(w).length, 0, 'le module redémarré n’envoie rien dans le doute');
    await tour(w, INVITE_MS);
    await envoye(w);
    const apres = await monde({ faux: w.faux });
    repos(apres);
    for (let n = 0; n < 6; n++) await tour(apres, INVITE_MS);
    assert.equal(submits(w).length, 1, 'après la livraison, un redémarrage ne renvoie rien');
    const ecrit = contenus(TMP).join('\n');
    assert.ok(!ecrit.includes('relancée depuis le cockpit') && !ecrit.includes('maire prévenu'), 'ni le texte ni l’état n’ont touché le disque');
    assert.deepEqual(w.faux.interdits, []);
  });
});

describe('message d’office : l’ordre et les gardes (E-6, E-7, REQ-008)', () => {
  it('E-6 un élément de la file du panneau part avant le message d’office', async () => {
    const w = await monte();
    const i = interne(w.m);
    i.file = ajouter([], 'f1', '!echo essai', Date.now());
    await revenue(w); // le retour fait avancer la file (`bump` → `vider`) : l'élément part le premier
    await attendre(() => submits(w).length === 1, 'l’élément de la file est parti dès le retour');
    for (let n = 0; n < 3; n++) await tour(w, INVITE_MS);
    assert.equal(submits(w).length, 1, 'tant que la file n’est pas vide, le message d’office n’est pas devant elle');
    i.file = []; // l'élément est exécuté et retiré
    await tour(w, INVITE_MS);
    await envoye(w, 2);
    assert.deepEqual(textes(w), ['!echo essai', attendu(w)], 'ordre lu sur le faux superviseur');
    assert.deepEqual(w.faux.interdits, []);
  });

  it('E-6 un envoi du user en vol au retour part avant ; un envoi cliqué pendant que le message part attend derrière lui', async () => {
    const w = await monte();
    await revenue(w);
    w.faux.reglage.retenirSubmit = true;
    const envoi = w.m.envoyer('bonjour');
    await attendre(() => w.faux.envois.length === 1, 'l’envoi du user est parti, retenu');
    await tour(w, INVITE_MS);
    assert.equal(w.faux.envois.length, 1, 'le message d’office attend la fin de l’envoi du user');
    w.faux.relacherEnvois();
    await envoi;
    await tour(w, INVITE_MS);
    await attendre(() => w.faux.envois.length === 2, 'le message part ensuite');
    assert.deepEqual(textes(w), ['bonjour', attendu(w)]);
    await envoye(w, 2);
    // second cas : un envoi du user (avec suivi) cliqué pendant que le message d'office est en vol attend derrière lui
    const v = await monde();
    await revenue(v);
    v.faux.reglage.retenirSubmit = true;
    await tour(v, INVITE_MS);
    await attendre(() => v.faux.envois.length === 1, 'le message d’office est parti, retenu');
    const clic = v.m.envoyer('après', [], 'abcd1234');
    await tour(v, INVITE_MS);
    assert.equal(v.faux.envois.length, 1, 'l’envoi du user attend derrière le message d’office');
    v.faux.relacherEnvois();
    await clic;
    // l'envoi du user (avec suivi) part par tmux d'abord (#109), donc pas par un `submit` : l'ordre se lit sur les lignes de mesure
    await attendre(() => v.journal.some((l) => /^envoi : envoi · .* · livré$/.test(l)), 'le second part ensuite');
    const premier = v.journal.findIndex((l) => /^envoi : relance · .* · livré$/.test(l));
    const second = v.journal.findIndex((l) => /^envoi : envoi · .* · livré$/.test(l));
    assert.ok(premier >= 0 && second > premier, 'le message d’office est livré avant celui du user');
    assert.deepEqual(textes(v), [attendu(v)], 'un seul `submit` : celui du message d’office');
    assert.deepEqual(w.faux.interdits, []);
    assert.deepEqual(v.faux.interdits, []);
  });

  // Chaque garde est posée AVANT le retour (le guet qui l'établit tourne pendant l'attente du retour) : au moment où le message devient « prêt », elle est vue.
  const GARDES: [string, (w: Monde) => void, (w: Monde) => Promise<void> | void][] = [
    ['une question ouverte', (w) => void (interne(w.m).question = () => ({ id: 'q1' })), (w) => void delete (interne(w.m) as Partial<Interne>).question],
    [
      'une approbation en attente',
      (w) => {
        (w.m as unknown as { relirePending: () => Promise<void> }).relirePending = async () => undefined; // le faux superviseur rendrait `pending: null`
        interne(w.m).state.pending = { id: 'p1' };
      },
      (w) => void (interne(w.m).state.pending = null),
    ],
    ['une invite à l’écran', () => tmux.ecran(E.INVITE), () => tmux.ecran(E.SAISIE)],
    ['un dialogue à l’écran', () => tmux.ecran(E.QUESTION), () => tmux.ecran(E.SAISIE)],
    ['une annulation en cours (reprise)', (w) => void (interne(w.m).reprise = 1), (w) => void (interne(w.m).reprise = 0)],
  ];
  for (const [nom, pose, leve] of GARDES) {
    it(`E-7 ${nom} : aucun appel, aucune frappe ; levée, le message part`, async () => {
      const w = await monte();
      assert.equal(dialogueEcran(E.QUESTION), true);
      pose(w);
      await revenue(w);
      for (let n = 0; n < 4; n++) await tour(w, INVITE_MS);
      assert.equal(w.faux.envois.length, 0, 'aucun appel au superviseur');
      assert.equal(frappes(w.m).length, 0, 'aucune frappe');
      assert.equal(w.journal.filter((l) => l.startsWith('envoi : relance')).length, 0, 'expedier n’a pas été appelé');
      assert.equal(interne(w.m).prevenir?.tentatives, 0, 'aucune tentative consommée par une attente');
      await leve(w);
      for (let n = 0; n < 6 && submits(w).length === 0; n++) await tour(w, INVITE_MS);
      await envoye(w);
      assert.deepEqual(textes(w), [attendu(w)]);
      assert.deepEqual(w.faux.interdits, []);
    });
  }

  it('E-7 un refus « refusé : invite » forcé à `expedierSous` : « prévenir reporté », puis le message part une fois l’invite levée', async () => {
    const w = await monte();
    await revenue(w);
    tmux.ecran(E.INVITE); // l'invite paraît entre deux relectures du guet : seule la capture de l'envoi la voit
    await tour(w, INVITE_MS);
    await attendre(() => w.journal.includes('relance : prévenir reporté'), 'le refus est reporté');
    assert.equal(w.faux.envois.length, 0, 'rien n’est parti devant l’invite');
    assert.equal(frappes(w.m).length, 0);
    tmux.ecran(E.SAISIE);
    for (let n = 0; n < 6 && submits(w).length === 0; n++) await tour(w, INVITE_MS);
    await envoye(w);
    assert.deepEqual(textes(w), [attendu(w)]);
    assert.equal(w.journal.filter((l) => l === 'relance : maire prévenu').length, 1);
    assert.deepEqual(w.faux.interdits, []);
  });
});

describe('message d’office : des reprises bornées (E-8, REQ-009)', () => {
  it('E-8 cinq refus avant départ, espacés d’au moins un tour, puis « non prévenu » (jamais une boucle)', async () => {
    const w = await monte();
    const i = interne(w.m);
    let appels = 0;
    i.expedier = async (_t, _o, opt) => {
      appels++;
      opt.issue?.('refusé : file pleine');
      throw new Error('409 file pleine');
    };
    await revenue(w);
    const par: number[] = [];
    for (let n = 0; n < PREVENIR_ESSAIS + 3; n++) {
      const avant = appels;
      await tour(w, INVITE_MS);
      await new Promise((r) => setImmediate(r));
      par.push(appels - avant);
    }
    assert.equal(appels, PREVENIR_ESSAIS, 'exactement cinq tentatives');
    assert.ok(par.every((n) => n <= 1), `au plus un appel par tour : ${par.join(',')}`);
    assert.deepEqual(prevenu(w), { etat: 'non prévenu', motif: 'message du user d’abord' });
    assert.equal(w.journal.filter((l) => l === 'relance : prévenir reporté').length, PREVENIR_ESSAIS);
    assert.ok(w.journal.includes('relance : maire non prévenu (message du user d’abord)'));
    assert.equal(submits(w).length, 0);
  });

  it('E-8 cinq refus « invite » : le motif d’abandon est « attente d’une réponse »', async () => {
    const w = await monte();
    interne(w.m).expedier = async (_t, _o, opt) => {
      opt.issue?.('refusé : invite');
      throw new Error('409 invite');
    };
    await revenue(w);
    for (let n = 0; n < PREVENIR_ESSAIS + 1; n++) {
      await tour(w, INVITE_MS);
      await new Promise((r) => setImmediate(r));
    }
    assert.deepEqual(prevenu(w), { etat: 'non prévenu', motif: 'attente d’une réponse' });
  });

  it('E-8 une attente de plus de 300 s : « non prévenu » avec le dernier motif d’attente, sans appel', async () => {
    const w = await monte();
    await revenue(w);
    interne(w.m).envoisEnVol = 1; // un envoi du user qui ne finit pas
    for (let t = 0; t < PREVENIR_FENETRE_MS; t += 30_000) await tour(w, 30_000);
    await tour(w, INVITE_MS);
    assert.deepEqual(prevenu(w), { etat: 'non prévenu', motif: 'message du user d’abord' });
    interne(w.m).envoisEnVol = 0;
    assert.equal(w.faux.envois.length, 0);

    const v = await monte(); // le maire n'est jamais au repos
    await revenue(v, false);
    for (let t = 0; t < PREVENIR_FENETRE_MS; t += 30_000) await tour(v, 30_000);
    await tour(v, INVITE_MS);
    assert.deepEqual(prevenu(v), { etat: 'non prévenu', motif: 'délai dépassé' });
    assert.ok(v.journal.includes('relance : maire non prévenu (délai dépassé)'));
    assert.equal(v.faux.envois.length, 0);
  });

  it('E-8 un `submit` en échec (500) : jamais de second `submit`, « échec d’envoi, vérifie le terminal »', async () => {
    const w = await monte();
    await revenue(w);
    w.faux.reglage.submitCode = 500;
    await tour(w, INVITE_MS);
    await attendre(() => prevenu(w)?.etat === 'non prévenu', 'l’échec est publié');
    assert.deepEqual(prevenu(w), { etat: 'non prévenu', motif: 'échec d’envoi, vérifie le terminal' });
    assert.ok(w.journal.includes('relance : maire non prévenu (échec d’envoi)'));
    for (let n = 0; n < 10; n++) await tour(w, INVITE_MS);
    w.faux.reglage.submitCode = 200;
    for (let n = 0; n < 10; n++) await tour(w, INVITE_MS);
    assert.equal(submits(w).length, 1, 'la livraison a pu partir : jamais rejouée');
    assert.deepEqual(w.faux.interdits, []);
  });
});

describe('message d’office : l’état publié et le journal (E-9, E-10, REQ-011, REQ-012)', () => {
  it('E-9 `prevenu` reste publié après la fin du champ `relance`, au moins FIN_MESSAGE_MS, puis disparaît ; « prêt » se publie « en attente »', async () => {
    const w = await monte();
    await revenue(w, false);
    assert.deepEqual(prevenu(w), { etat: 'en attente' });
    assert.ok(!JSON.stringify(w.m.etat()).includes('"prêt"'), 'le mot « prêt » n’est jamais publié');
    repos(w);
    await tour(w, INVITE_MS);
    await envoye(w);
    assert.deepEqual(prevenu(w), { etat: 'prévenu' });
    await tour(w, REVENUE_MS + 1);
    assert.equal(relanceDe(w.m)?.etat, 'attente', 'le champ `relance` est tombé à « attente » (délai minimal)');
    assert.deepEqual(prevenu(w), { etat: 'prévenu' }, '`prevenu` reste');
    await tour(w, FIN_MESSAGE_MS - REVENUE_MS - 5000);
    assert.deepEqual(prevenu(w), { etat: 'prévenu' }, 'jamais retiré avant FIN_MESSAGE_MS');
    await tour(w, 10_000);
    assert.equal(prevenu(w), undefined, 'retiré ensuite');
    assert.ok(!('prevenu' in w.m.etat()));
  });

  it('E-9 chaque changement d’état est publié (republication) et les valeurs hors liste ne sortent jamais', async () => {
    const w = await monte();
    let publies = 0;
    const m = w.m as unknown as { bump: () => void };
    const bump = m.bump.bind(w.m);
    m.bump = () => (publies++, bump());
    await revenue(w);
    const avant = publies;
    await tour(w, INVITE_MS);
    await envoye(w);
    assert.ok(publies > avant, 'le départ et la livraison republient');
    const p = prevenu(w) as Record<string, unknown>;
    assert.deepEqual(Object.keys(p), ['etat'], 'ni texte, ni heure, ni identifiant');
    for (const motif of MOTIFS_PREVENIR) assert.ok(typeof motif === 'string');
  });

  const LISTE = [
    'relance : demandée',
    'relance : incertaine',
    'relance : incertaine (5xx)',
    'relance : échec (injoignable)',
    'relance : refusée (non offerte)',
    'relance : refusée (en cours)',
    'relance : refusée (trop proche)',
    'relance : refusée (session inconnue)',
    'relance : refusée (état de la session)',
    'relance : refusée par le superviseur (404)',
    'relance : refusée par le superviseur (403)',
    'relance : refusée par le superviseur (409)',
    'relance : refusée par le superviseur (422)',
    'relance : refusée par le superviseur (4xx)',
    'relance : revenue',
    'relance : pas revenue dans le délai',
    'relance : pas vue repartir dans le délai',
    'relance : maire prévenu',
    'relance : prévenir reporté',
    'relance : maire non prévenu (attente d’une réponse)',
    'relance : maire non prévenu (message du user d’abord)',
    'relance : maire non prévenu (session changée)',
    'relance : maire non prévenu (délai dépassé)',
    'relance : maire non prévenu (échec d’envoi)',
    'relance : maire non prévenu (relance incertaine)',
    'relance : maire non prévenu (retour non vu)',
    'relance : maire non prévenu (nouvelle relance)',
  ];
  it('E-10 `MOTS_RELANCE` est la liste attendue (jamais raccourcie) ; chaque motif a sa ligne', () => {
    assert.deepEqual([...MOTS_RELANCE], LISTE);
    for (const motif of MOTIFS_PREVENIR) {
      const mot = `relance : maire non prévenu (${motif === 'échec d’envoi, vérifie le terminal' ? 'échec d’envoi' : motif})`;
      assert.ok(MOTS_RELANCE.includes(mot), mot);
    }
  });

  it('E-10 sur un cycle complet, toute ligne `relance :` est de la liste ; ni le texte, ni l’heure, ni un identifiant dans les journaux', async () => {
    const w = await monte();
    await revenue(w);
    await tour(w, INVITE_MS);
    await envoye(w);
    await tour(w, INVITE_MS);
    const lignes = w.journal.filter((l) => l.startsWith('relance :'));
    assert.ok(lignes.length >= 3);
    for (const l of lignes) assert.ok(MOTS_RELANCE.includes(l), `ligne hors liste : ${l}`);
    const texte = attendu(w);
    for (const l of [...w.journal, ...tousJournaux]) {
      assert.ok(!l.includes('Ta session') && !l.includes(texte.slice(0, 40)), `le texte du message n’entre pas au journal : ${l}`);
      assert.ok(!/\b\d{2}:\d{2}\b/.test(l), `aucune heure au journal : ${l}`);
      if (l.startsWith('relance :') || l.startsWith('envoi : relance')) assert.ok(!l.includes('s-1') && !l.includes('projet-a'), `aucun identifiant : ${l}`);
    }
  });
});
