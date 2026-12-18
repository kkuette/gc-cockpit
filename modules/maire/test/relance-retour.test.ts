// Relance d'une session (#116, WI-1) : le suivi du retour (T-E1 à T-E4, REQ-007, REQ-009). Le vrai `Maire`, un faux superviseur strict qui
// rend l'état de la session que le test pose, une horloge injectée ; les attentes portent sur une lecture observée, avec une borne. La pause
// se joue comme celle de #111 : un regard qui tombe, des tours du guet comptés, aucune lecture de plus. Noms factices seulement.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FIN_MESSAGE_MS, LECTURE_RETOUR_MS, RELANCE_MIN_MS, RETOUR_MS, REVENUE_MS } from '../maire.ts';
import { preparer, relanceDe } from './fixtures-relance.ts';

const { monde, tour, retour, session } = preparer('relance-retour');

describe('relance : le retour de la session (T-E, REQ-007)', () => {
  it('T-E1 active, puis asleep/killed, creating, active : « demandée » puis « revenue », retirée après REVENUE_MS ; offert_a jusqu’à t0 + 180 s', async () => {
    const w = await monde();
    await w.m.relancer();
    assert.equal(relanceDe(w.m)?.etat, 'demandée');
    session(w, 'active', true); // pas encore partie : rien n'est jugé revenu
    await tour(w, LECTURE_RETOUR_MS, true);
    assert.equal(relanceDe(w.m)?.etat, 'demandée', 'une session restée active n’est pas « revenue »');
    session(w, 'asleep', false, { last_output: 'killed' });
    await tour(w, LECTURE_RETOUR_MS, true);
    session(w, 'creating', false);
    await tour(w, LECTURE_RETOUR_MS, true);
    session(w, 'creating', true);
    await tour(w, LECTURE_RETOUR_MS, true);
    assert.equal(relanceDe(w.m)?.etat, 'demandée', 'creating/running n’est pas encore active');
    session(w, 'active', true);
    await tour(w, LECTURE_RETOUR_MS, true);
    assert.equal(relanceDe(w.m)?.etat, 'revenue');
    assert.ok(w.journal.includes('relance : revenue'));
    assert.ok(relanceDe(w.m)?.offert_a !== undefined, 'le bouton n’est pas offert avant la fin du délai minimal');
    await tour(w, REVENUE_MS + 1);
    assert.equal(relanceDe(w.m)?.etat, 'attente', '« revenue » est retirée après REVENUE_MS');
    await tour(w, RELANCE_MIN_MS);
    assert.equal(relanceDe(w.m), undefined);
    assert.equal(w.faux.kills().length, 1);
    assert.deepEqual(w.faux.interdits, []);
  });

  it('T-E2 session restée active jusqu’à la borne : « pas partie », aucun second `kill` ; le message est retiré ensuite', async () => {
    const w = await monde();
    await w.m.relancer();
    for (let i = 0; i < 6; i++) await tour(w, 25_000, true); // 150 s, la session reste active
    assert.equal(relanceDe(w.m)?.etat, 'demandée');
    await tour(w, RETOUR_MS);
    assert.equal(relanceDe(w.m)?.etat, 'pas partie');
    assert.ok(w.journal.includes('relance : pas vue repartir dans le délai'));
    assert.equal(w.faux.kills().length, 1, 'aucune relance d’office');
    await tour(w, FIN_MESSAGE_MS + 1);
    assert.equal(relanceDe(w.m), undefined, 'le message est retiré ; le délai minimal (180 s depuis la demande) est écoulé depuis longtemps');
    assert.equal(w.faux.kills().length, 1);
    assert.deepEqual(w.faux.interdits, []);
  });

  it('T-E2 départ vu sans retour : « pas revenue » à la borne', async () => {
    const w = await monde();
    await w.m.relancer();
    session(w, 'asleep', false);
    await tour(w, LECTURE_RETOUR_MS, true);
    await tour(w, RETOUR_MS);
    assert.equal(relanceDe(w.m)?.etat, 'pas revenue');
    assert.ok(w.journal.includes('relance : pas revenue dans le délai'));
    assert.equal(w.faux.kills().length, 1);
  });

  it('T-E3 `last_output` varié dans les lectures : aucun effet sur le jugement', async () => {
    const w = await monde();
    await w.m.relancer();
    for (const sortie of ['', 'killed', 'revenue ! tout va bien', 'asleep', 'active running']) {
      session(w, 'active', true, { last_output: sortie });
      await tour(w, LECTURE_RETOUR_MS, true);
      assert.equal(relanceDe(w.m)?.etat, 'demandée', `last_output ${JSON.stringify(sortie)} sur une session restée active`);
    }
    session(w, 'asleep', false, { last_output: 'active running' });
    await tour(w, LECTURE_RETOUR_MS, true);
    session(w, 'active', true, { last_output: '' });
    await tour(w, LECTURE_RETOUR_MS, true);
    assert.equal(relanceDe(w.m)?.etat, 'revenue');
  });

  it('une lecture en échec ne juge rien', async () => {
    const w = await monde();
    await w.m.relancer();
    session(w, 'asleep', false);
    await tour(w, LECTURE_RETOUR_MS, true);
    w.faux.reglage.lectureCode = 500;
    await tour(w, LECTURE_RETOUR_MS, true);
    w.faux.reglage.lectureCode = null;
    session(w, 'active', true);
    await tour(w, LECTURE_RETOUR_MS, true);
    assert.equal(relanceDe(w.m)?.etat, 'revenue');
  });

  it('au plus une lecture du retour par période', async () => {
    const w = await monde();
    await w.m.relancer();
    const avant = w.faux.lectures('s-1').length;
    for (let i = 0; i < 3; i++) await tour(w, 1000); // 3 s : en dessous de LECTURE_RETOUR_MS
    assert.equal(w.faux.lectures('s-1').length, avant, 'aucune lecture avant la période');
    await tour(w, LECTURE_RETOUR_MS, true);
    assert.equal(w.faux.lectures('s-1').length, avant + 1);
  });

  it('T-E4 pause (#111) : aucune lecture du retour sans regard ; à la reprise, la première lecture juge', async () => {
    const regard = { v: true };
    const w = await monde({ regarde: () => regard.v });
    await w.m.relancer();
    session(w, 'asleep', false);
    await tour(w, LECTURE_RETOUR_MS, true);
    regard.v = false;
    w.m.reveiller();
    const avant = w.faux.lectures('s-1').length;
    session(w, 'active', true);
    for (let i = 0; i < 4; i++) await tour(w, LECTURE_RETOUR_MS); // une fenêtre de quatre tours, plus de 3 s chacun
    assert.equal(w.faux.lectures('s-1').length, avant, 'aucune GET /session/<sid> du suivi du retour sans regard');
    assert.equal(relanceDe(w.m)?.etat, 'demandée', 'aucun « revenue » inventé pendant la pause');
    regard.v = true;
    w.m.reveiller();
    await tour(w, LECTURE_RETOUR_MS, true);
    assert.equal(relanceDe(w.m)?.etat, 'revenue', 'la première lecture après la reprise juge');
  });

  it('T-E4 la borne de temps s’applique quand même sans regard : « pas partie », aucune lecture', async () => {
    const regard = { v: false };
    const w = await monde({ regarde: () => regard.v });
    await w.m.relancer();
    const avant = w.faux.lectures('s-1').length;
    await tour(w, RETOUR_MS);
    assert.equal(relanceDe(w.m)?.etat, 'pas partie');
    assert.equal(w.faux.lectures('s-1').length, avant);
  });

  it('la session suivie qui change : les lectures cessent, la borne tranche', async () => {
    const w = await monde();
    await w.m.relancer();
    w.m.state.sid = 's-9';
    const avant = w.faux.lectures('s-1').length;
    await tour(w, LECTURE_RETOUR_MS);
    assert.equal(w.faux.lectures('s-1').length, avant);
    await tour(w, RETOUR_MS);
    assert.equal(relanceDe(w.m)?.etat, 'pas partie');
  });

  it('un retour complet permet la relance suivante après le délai minimal', async () => {
    const w = await monde();
    await w.m.relancer();
    await retour(w);
    w.c.v += RELANCE_MIN_MS;
    await w.m.relancer();
    assert.equal(w.faux.kills().length, 2);
  });
});
