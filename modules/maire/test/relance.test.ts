// Relance d'une session (#116, WI-1) : l'appel, ses gardes et ses issues. Le vrai `Maire`, un faux superviseur STRICT (fixtures-relance.ts :
// toute écriture autre que `POST …/session/<sid>/kill` va dans `interdits`, et chaque essai finit par le vérifier) et un faux tmux en
// script (fixtures-plusieurs.ts). Horloge injectée (`m.horloge`) ; chaque attente porte sur un état observé, avec une borne, jamais sur un
// délai fixe. Noms factices seulement : `projet-a`, `maire-1`, `maire-2`, sessions `s-1` et `s-2`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { BUDGET_RELANCE_MS, KILL_MS, LECTURE_AVANT_MS, Maire, MOTS_RELANCE, RELANCE_MIN_MS, RETOUR_MS, type ConfigMaire } from '../maire.ts';
import { ACTIVE, CORPS_PIEGE, RE_UUID, attendre, creerFauxSuperviseur, preparer, relanceDe, rejet, tousJournaux } from './fixtures-relance.ts';

const { monde, tour, retour, ouverts } = preparer('relance');

describe('relance : l’appel (T-A, REQ-002, REQ-004)', () => {
  it('T-A1 un `kill`, adresse exacte, requête et corps vides, en-têtes, clé différente à la tentative suivante', async () => {
    const w = await monde();
    assert.deepEqual(await w.m.relancer(), { ok: true });
    assert.equal(w.faux.kills().length, 1);
    const k = w.faux.kills()[0];
    assert.equal(k.methode, 'POST');
    assert.equal(k.chemin, '/v0/city/essai/session/s-1/kill');
    assert.equal(k.requete, '');
    assert.equal(k.corps, '');
    assert.equal(k.entetes.xgc, 'cockpit');
    assert.match(k.entetes.cle ?? '', RE_UUID);
    assert.equal(k.entetes.type, undefined, 'aucun corps, donc aucun Content-Type');
    await retour(w);
    w.c.v += RELANCE_MIN_MS + 1;
    await w.m.relancer();
    assert.equal(w.faux.kills().length, 2);
    assert.notEqual(w.faux.kills()[1].entetes.cle, k.entetes.cle, 'une clé par tentative acceptée');
    assert.deepEqual(w.faux.interdits, []);
  });

  it('T-A2 identifiants d’état hostiles : 503 fermé, aucune requête au faux superviseur', async () => {
    const w = await monde();
    for (const mauvais of ['x/../reset', '..', 'x?force=true', 'x#', 'x%2Freset', 'x\u0000', 'x y', '', 'a'.repeat(129), '.cache', 'a:b', 'a=b']) {
      w.m.state.sid = mauvais;
      await rejet(w.m.relancer(), /^503 session du maire inconnue$/);
      assert.equal(relanceDe(w.m), undefined, `rien de publié pour ${JSON.stringify(mauvais)}`);
    }
    assert.equal(w.faux.requetes.length, 0);
    assert.deepEqual(w.faux.interdits, []);
  });

  it('T-A3 une autre session que celle du maire à la lecture d’avant : 503, aucun `kill`, aucun délai posé', async () => {
    const w = await monde({ session: { ...ACTIVE, template: 'autre-modele' } });
    await rejet(w.m.relancer(), /^503 session du maire inconnue$/);
    assert.equal(w.faux.kills().length, 0);
    assert.equal(relanceDe(w.m), undefined);
    w.faux.sessions.set('s-1', ACTIVE);
    await w.m.relancer(); // rien n'a posé de délai
    assert.equal(w.faux.kills().length, 1);
    assert.deepEqual(w.faux.interdits, []);
  });

  it('la session suivie qui change pendant la lecture d’avant : refus, aucun `kill`', async () => {
    const w = await monde();
    w.faux.reglage.lectureMs = 150;
    const p = w.m.relancer();
    await attendre(() => w.faux.lectures('s-1').length === 1, 'la lecture d’avant est partie');
    w.m.state.sid = 's-9';
    await rejet(p, /^503 /);
    assert.equal(w.faux.kills().length, 0);
  });
});

describe('relance : les gardes du serveur (T-B, REQ-003)', () => {
  it('T-B1 deux commandes simultanées : un `kill`, un 409', async () => {
    const w = await monde();
    const r = await Promise.allSettled([w.m.relancer(), w.m.relancer()]);
    assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
    const refus = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    assert.match((refus.reason as Error).message, /^409 relance déjà en cours/);
    assert.equal(w.faux.kills().length, 1);
    assert.deepEqual(w.faux.interdits, []);
  });

  it('T-B2 retour à t0 + 50 s, nouvelle à t0 + 60 s : « trop proche » ; à t0 + 181 s : acceptée ; deux `kill` en tout', async () => {
    const w = await monde();
    await w.m.relancer();
    assert.equal(relanceDe(w.m)?.etat, 'demandée');
    await retour(w, 45_000);
    w.c.v = 1000 + 60_000;
    await rejet(w.m.relancer(), /^409 relance trop proche/);
    assert.equal(w.faux.kills().length, 1);
    w.c.v = 1000 + 181_000;
    await w.m.relancer();
    assert.equal(w.faux.kills().length, 2);
    assert.deepEqual(w.faux.interdits, []);
  });

  it('T-B3 `kill` sans réponse dans la borne : 504 fermé, « incertaine », un seul `kill`, nouvelle demande refusée', async () => {
    const w = await monde();
    w.faux.reglage.kill.retenir = true;
    w.m.killMs = 150;
    await rejet(w.m.relancer(), /^504 réponse non reçue : la relance est peut-être partie/);
    assert.equal(relanceDe(w.m)?.etat, 'incertaine');
    assert.equal(w.faux.kills().length, 1);
    w.c.v += 100_000;
    await rejet(w.m.relancer(), /^409 /);
    w.c.v += 100_000; // la borne de retour passe : « pas partie », jamais une seconde relance d'office
    await tour(w, 0);
    assert.equal(relanceDe(w.m)?.etat, 'pas partie');
    assert.equal(w.faux.kills().length, 1, 'aucun kill de plus, ni d’office ni rejoué');
    w.faux.relacher();
    assert.deepEqual(w.faux.interdits, []);
  });

  it('T-B3 connexion coupée sans réponse : même issue incertaine', async () => {
    const w = await monde();
    w.faux.reglage.kill.couper = true;
    await rejet(w.m.relancer(), /^504 /);
    assert.equal(relanceDe(w.m)?.etat, 'incertaine');
    assert.equal(w.faux.kills().length, 1);
  });

  it('T-B4 connexion refusée : le délai ne part pas, la demande suivante est tentée', async () => {
    const w = await monde({ ferme: true });
    await rejet(w.m.relancer(), /^502 superviseur injoignable : la relance n’est pas partie$/);
    assert.equal(relanceDe(w.m), undefined);
    await rejet(w.m.relancer(), /^502 superviseur injoignable/); // pas un 409 « trop proche »
    assert.ok(w.journal.includes('relance : échec (injoignable)'));
  });

  it('T-B4 un 4xx : le délai ne part pas, une seconde demande est acceptée', async () => {
    const w = await monde();
    w.faux.reglage.kill.code = 403;
    await rejet(w.m.relancer(), /^502 relance refusée par le superviseur$/);
    assert.equal(relanceDe(w.m), undefined);
    w.faux.reglage.kill.code = 200;
    await w.m.relancer();
    assert.equal(w.faux.kills().length, 2);
  });
});

describe('relance : les issues, en textes fermés (T-C, REQ-005)', () => {
  const CAS: { nom: string; code: number; refus: RegExp | null; mot: string; etat?: string }[] = [
    { nom: '200', code: 200, refus: null, mot: 'relance : demandée', etat: 'demandée' },
    { nom: '404', code: 404, refus: /^502 session inconnue du superviseur : rien n’est relancé$/, mot: 'relance : refusée par le superviseur (404)' },
    { nom: '403', code: 403, refus: /^502 relance refusée par le superviseur$/, mot: 'relance : refusée par le superviseur (403)' },
    // #120 : le texte remplace « le superviseur refuse la relance pour l’instant » (même cas, même statut, même ligne de journal)
    { nom: '409', code: 409, refus: /^502 une relance est déjà en cours côté ville : rien de plus n’est relancé$/, mot: 'relance : refusée par le superviseur (409)' },
    { nom: '422', code: 422, refus: /^502 relance refusée par le superviseur$/, mot: 'relance : refusée par le superviseur (422)' },
    { nom: '418', code: 418, refus: /^502 relance refusée par le superviseur$/, mot: 'relance : refusée par le superviseur (4xx)' },
    { nom: '500', code: 500, refus: /^502 erreur du superviseur : la relance est peut-être partie/, mot: 'relance : incertaine (5xx)', etat: 'incertaine' },
    { nom: '503', code: 503, refus: /^502 erreur du superviseur : la relance est peut-être partie/, mot: 'relance : incertaine (5xx)', etat: 'incertaine' },
  ];
  for (const cas of CAS) {
    it(`T-C1 ${cas.nom} : réponse, état et journal fermés ; le corps piégé ne ressort nulle part`, async () => {
      const w = await monde();
      w.faux.reglage.kill.code = cas.code;
      w.faux.reglage.kill.corps = CORPS_PIEGE;
      if (cas.refus === null) await w.m.relancer();
      else await rejet(w.m.relancer(), cas.refus);
      assert.equal(w.faux.kills().length, 1);
      assert.equal(relanceDe(w.m)?.etat, cas.etat);
      assert.ok(w.journal.includes(cas.mot), `${cas.mot} dans ${JSON.stringify(w.journal)}`);
      const tout = JSON.stringify([w.journal, w.m.etat()]);
      assert.ok(!/pod-secret|nom-de-pod/.test(tout), 'le corps du superviseur n’est ni journalisé ni publié');
      assert.ok(!tout.includes('s-1/kill') && !tout.includes(w.faux.api), 'ni adresse');
      assert.deepEqual(w.faux.interdits, []);
    });
  }

  it('T-C1 un 200 sans corps lisible est « demandée »', async () => {
    const w = await monde();
    w.faux.reglage.kill.corps = 'pas du json';
    await w.m.relancer();
    assert.equal(relanceDe(w.m)?.etat, 'demandée');
  });

  it('T-C2 lecture d’avant `suspended` ou `creating` : 409, aucun `kill` ; `asleep` accepté ; lecture en échec acceptée', async () => {
    for (const etat of ['suspended', 'creating']) {
      const w = await monde({ session: { ...ACTIVE, state: etat, running: false } });
      await rejet(w.m.relancer(), /^409 la session n’est pas dans un état où la relancer est sûr/);
      assert.equal(w.faux.kills().length, 0, etat);
      assert.equal(relanceDe(w.m), undefined, 'aucun délai posé');
      assert.ok(w.journal.includes('relance : refusée (état de la session)'));
    }
    const a = await monde({ session: { ...ACTIVE, state: 'asleep', running: false } });
    await a.m.relancer();
    assert.equal(a.faux.kills().length, 1, 'asleep : le superviseur la relance de toute façon');
    const e = await monde();
    e.faux.reglage.lectureCode = 404;
    await e.m.relancer();
    assert.equal(e.faux.kills().length, 1, 'lecture en échec : pas de refus pour ce motif');
  });

  it('T-C3 question ouverte, approbation, invite, envoi en vol, reprise : la relance est acceptée', async () => {
    const w = await monde();
    w.m.state.pending = { request_id: 'r1', options: ['Yes', 'No'] };
    w.m.invite = 'Do you want to proceed?';
    const i = w.m as unknown as { envoisEnVol: number; reprise: number };
    i.envoisEnVol = 1;
    i.reprise = 1;
    await w.m.relancer();
    assert.equal(w.faux.kills().length, 1);
    assert.deepEqual(w.faux.interdits, []);
  });
});

describe('relance : un maire, pas l’autre (T-G1, REQ-001)', () => {
  it('relancer `maire-1` n’appelle rien pour `maire-2`, dont la relance reste possible aussitôt', async () => {
    const faux = await creerFauxSuperviseur({ sessions: { 's-1': ACTIVE, 's-2': { ...ACTIVE, id: 's-2', template: 'mayor-2' } } });
    ouverts.push(faux);
    const w1 = await monde({ faux });
    const w2 = await monde({ faux, sid: 's-2', modele: 'mayor-2' });
    await w1.m.relancer();
    assert.equal(faux.requetes.filter((r) => r.chemin.includes('/s-2')).length, 0, 'aucune requête vers la session de maire-2');
    assert.equal(relanceDe(w2.m), undefined);
    assert.equal(w2.m.etat().relance, undefined);
    await w2.m.relancer(); // délai par maire
    assert.equal(faux.kills('s-1').length, 1);
    assert.equal(faux.kills('s-2').length, 1);
    assert.deepEqual(faux.interdits, []);
  });
});

describe('relance : les bornes de la commande restent sous celles du cœur (précision 1 de la revue)', () => {
  // Lu dans l'`it`, jamais au chargement ; sauté, motif écrit, dans la copie du module seul que fait l'installeur (#118).
  const REGISTRE = join(import.meta.dirname, '../../../serveur/src/registre.ts');
  const SANS_COEUR = !existsSync(REGISTRE) && 'sources du cœur absentes : essai joué par `npm test` du dépôt';
  it('la somme (attente de la pause + base, lecture d’avant et `kill`) est sous DELAI_COMMANDE_MS avec de la marge', { skip: SANS_COEUR }, () => {
    const registre = readFileSync(REGISTRE, 'utf8');
    const delai = Number(/const DELAI_COMMANDE_MS = ([\d_]+);/.exec(registre)?.[1].replaceAll('_', ''));
    assert.ok(delai >= 30_000, 'le délai du cœur est lu dans registre.ts');
    const m = new Maire({ api: 'http://127.0.0.1:1', modele: 'mayor' } as ConfigMaire, { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined });
    assert.ok(LECTURE_AVANT_MS + KILL_MS <= BUDGET_RELANCE_MS, 'le budget commun couvre la lecture d’avant et le kill');
    assert.ok(m.sessionMs + BUDGET_RELANCE_MS + 2000 <= delai, `${m.sessionMs} + ${BUDGET_RELANCE_MS} + marge ≤ ${delai}`);
  });

  it('lecture lente puis `kill` muet : la réponse est le 504 fermé du module, dans le budget commun', async () => {
    const w = await monde();
    w.faux.reglage.lectureMs = 400;
    w.faux.reglage.kill.retenir = true;
    w.m.lectureAvantMs = 100; // la lecture d'avant est abandonnée à 100 ms
    w.m.killMs = 600_000; // la borne propre du kill n'est jamais atteinte : seul le budget commun peut rendre la main (sinon l'essai ne finit pas)
    w.m.budgetRelanceMs = 700;
    await rejet(w.m.relancer(), /^504 réponse non reçue : la relance est peut-être partie/); // rendu à la borne du budget
    assert.equal(relanceDe(w.m)?.etat, 'incertaine');
    assert.equal(w.faux.kills().length, 1);
    w.faux.relacher();
  });
});

describe('relance : l’état publié, omis quand il est vide (T-K1, REQ-008)', () => {
  it('au repos : pas de clé `relance` ; après la relance, le retour et le délai : de nouveau absente', async () => {
    const w = await monde();
    assert.equal('relance' in w.m.etat(), false);
    await w.m.relancer();
    const r = relanceDe(w.m);
    assert.equal(r?.etat, 'demandée');
    assert.ok(typeof r?.offert_a === 'number' && typeof r?.depuis === 'number');
    await retour(w);
    await tour(w, 11_000); // la durée de « revenue » est passée
    assert.equal(relanceDe(w.m)?.etat, 'attente', 'le délai minimal court encore : offert_a est publié');
    assert.ok(relanceDe(w.m)?.offert_a !== undefined);
    await tour(w, RELANCE_MIN_MS);
    assert.equal('relance' in w.m.etat(), false, 'le champ disparaît');
    assert.deepEqual(w.faux.interdits, []);
  });
});

describe('relance : le journal est fermé (T-J1, REQ-015)', () => {
  it('chaque ligne `relance :` est dans la liste, aucune ne porte session, clé, adresse ni corps', async () => {
    const w = await monde();
    await w.m.relancer();
    assert.ok(tousJournaux.some((l) => l.startsWith('relance : ')));
    for (const l of tousJournaux.filter((x) => x.startsWith('relance :'))) {
      assert.ok(MOTS_RELANCE.includes(l), `ligne hors liste : ${l}`);
    }
    const relance = tousJournaux.filter((l) => l.startsWith('relance'));
    for (const l of relance) assert.ok(!/s-[12]|pod-secret|nom-de-pod|127\.0\.0\.1|session\/|[0-9a-f]{8}-[0-9a-f]{4}-/.test(l), `ligne indiscrète : ${l}`);
  });
});

describe('relance : constantes (REQ-003)', () => {
  it('le délai minimal et la borne de retour valent 180 s, au-dessus de ce que le relevé a tenu', () => {
    assert.equal(RELANCE_MIN_MS, 180_000);
    assert.equal(RETOUR_MS, 180_000);
    assert.ok(RELANCE_MIN_MS >= 120_000, 'au moins les deux minutes tenues entre deux remplacements');
    assert.ok(RETOUR_MS > 68_000, 'au-dessus du plus long retour relevé');
  });
});
