// Le suivi de Gas City du maire en pause (#111, WI-2). Le vrai `Maire` (run, follow, flux), un faux Gas City `node:http` qui compte chaque
// requête par chemin et un faux tmux en script (fixtures-plusieurs.ts) ; le regard est un interrupteur du test (`regarde`) et `reveiller()`
// joue le rôle du signal du cœur. Chaque attente porte sur un état observé, avec une borne, jamais sur un délai fixe ; la fenêtre
// « plus de trois secondes » se compte en tours de `majInvite` (le test les joue lui-même). Noms factices seulement.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { Maire, type ConfigMaire, type Json } from '../maire.ts';
import * as E from './fixtures-ecrans.ts';
import { reperRafraichit } from '../web/fil.ts';
import { creerFauxGasCity, creerFauxTmux, delaisArmes, type FauxGasCity } from './fixtures-plusieurs.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-pause-'));
const tmux = creerFauxTmux(TMP);
const SOCK = tmux.socket('pause');
const SESSION = 'projet-a.maire-1';
const ancien: Record<string, string | undefined> = {};
before(() => {
  for (const [k, v] of Object.entries(tmux.env())) {
    ancien[k] = process.env[k];
    process.env[k] = v;
  }
});
after(() => {
  for (const [k, v] of Object.entries(ancien)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(TMP, { recursive: true, force: true });
});
beforeEach(() => {
  tmux.vider();
  tmux.lenteur(0);
  process.env.FAUX_LOAD_BUFFER_S = '0';
  tmux.ecran(E.SAISIE);
});

const attendre = async (ok: () => boolean, quoi: string, ms = 10_000): Promise<void> => {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

const locale = (nom: string, k: number): Json[] => [
  { uuid: `lc${k}a`, type: 'system', subtype: 'local_command', timestamp: new Date().toISOString(), content: `<command-name>${nom}</command-name><command-message>x</command-message><command-args></command-args>` },
  { uuid: `lc${k}b`, type: 'system', subtype: 'local_command', timestamp: new Date().toISOString(), content: '<local-command-stdout>ok</local-command-stdout>' },
];

interface Monde {
  gc: FauxGasCity;
  m: Maire;
  journal: string[];
  regard: { v: boolean };
  arreter(): Promise<void>;
  demarrer(): void;
}
const ouverts: FauxGasCity[] = [];
afterEach(async () => {
  await Promise.all(ouverts.splice(0).map((g) => g.ferme()));
});

// Un maire (modèle `mayor`, session `s-1` connue de Gas City), le regard à `regard.v`.
async function monde(o: { regard?: boolean; connu?: boolean; modele?: string; sid?: string; sessions?: Record<string, { id: string }>; gc?: FauxGasCity } = {}): Promise<Monde> {
  const sid = o.sid ?? 's-1';
  const modele = o.modele ?? 'mayor';
  const gc = o.gc ?? (await creerFauxGasCity({ sessions: o.sessions ?? { [modele]: { id: sid } } }));
  if (!o.gc) ouverts.push(gc);
  const regard = { v: o.regard ?? true };
  const journal: string[] = [];
  const cfg: ConfigMaire = { api: gc.api, city: 'essai', modele, tmux: SOCK, crochets: join(TMP, `crochets-${sid}`), transcripts: join(TMP, 'projets') };
  const m = new Maire(cfg, { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: (s) => void journal.push(s) }, '', undefined, { regarde: () => regard.v });
  m.calmeMs = 0;
  if (o.connu !== false) m.reset(sid, SESSION);
  const ac = new AbortController();
  let fini: Promise<void> = Promise.resolve();
  return {
    gc,
    m,
    journal,
    regard,
    demarrer: () => void (fini = m.run(ac.signal)),
    arreter: async () => {
      ac.abort();
      m.reveiller();
      await fini;
    },
  };
}
const pauses = (j: string[]) => j.filter((l) => l.startsWith('suivi en pause')).length;
const reprises = (j: string[]) => j.filter((l) => l.startsWith('suivi repris')).length;
const GET = (gc: FauxGasCity, re: RegExp) => gc.vus.filter((v) => v.startsWith('GET ') && re.test(v)).length;
// Le regard tombe : le cœur le dit au module (`surRegard`), ici `reveiller()`.
const tomber = (w: Monde) => {
  w.regard.v = false;
  w.m.reveiller();
};
const revenir = (w: Monde) => {
  w.regard.v = true;
  w.m.reveiller();
};

describe('suivi en pause (#111, BR-6, BR-10, AC-4)', () => {
  it('1. non regardé, file vide, rien en vol : flux fermé, une ligne « suivi en pause », aucune « reconnexion », aucune requête de plus', async () => {
    const w = await monde();
    try {
      w.demarrer();
      await attendre(() => w.gc.ouverts() === 1, 'le flux est ouvert');
      assert.equal(w.m.state.error, null);
      const avant = { error: w.m.state.error, api: w.m.state.api };
      tomber(w);
      await attendre(() => pauses(w.journal) === 1 && w.gc.ouverts() === 0, 'le suivi est en pause, le flux fermé');
      assert.deepEqual({ error: w.m.state.error, api: w.m.state.api }, avant, 'ni erreur ni panne du superviseur');
      assert.equal(w.journal.filter((l) => l.startsWith('reconnexion')).length, 0, 'aucune ligne « reconnexion »');
      const n = w.gc.vus.length;
      for (let i = 0; i < 3; i++) await w.m.majInvite(); // trois tours du guet : 6 s de minuterie
      assert.equal(w.gc.vus.length, n, 'plus aucune requête vers Gas City pendant la pause');
      assert.equal(pauses(w.journal), 1, 'une seule ligne de pause');
      assert.equal(w.m.state.rafraichit, true);
    } finally {
      await w.arreter();
    }
  });

  it('2. non regardé, une commande mise en file : le suivi reprend, le submit part, la file se vide, puis la pause revient', async () => {
    const w = await monde();
    try {
      w.demarrer();
      await attendre(() => w.gc.ouverts() === 1, 'le flux est ouvert');
      tomber(w);
      await attendre(() => w.gc.ouverts() === 0 && pauses(w.journal) === 1, 'pause');
      w.m.live = { etat: 'travail' };
      const r = await w.m.tenir(() => w.m.envoyer('/context'));
      assert.equal(r.status, 'en_file');
      await attendre(() => w.gc.ouverts() === 1 && reprises(w.journal) === 1, 'le suivi reprend pour la file');
      w.m.live = { etat: 'attente' };
      await w.m.vider();
      assert.equal(w.gc.soumis.length, 1, 'le message part sans onglet ouvert');
      assert.equal((w.gc.soumis[0].corps as Json).message, '/context');
      w.m.merge(locale('/context', 1));
      await w.m.vider();
      assert.deepEqual((w.m.etat().file as { panneau: unknown[] }).panneau, [], 'la file est vide');
      await w.m.majInvite();
      await attendre(() => pauses(w.journal) === 2 && w.gc.ouverts() === 0, 'la pause revient une fois la file vidée');
      assert.ok(w.gc.vus.every((v) => v.startsWith('GET ') || v.endsWith('/submit')), 'GET seulement, sauf le submit attendu');
    } finally {
      await w.arreter();
    }
  });

  it('3. un envoi « remis » en vol quand le regard tombe : le suivi reste, la livraison finit, l’issue « livre » est publiée', async () => {
    const w = await monde();
    try {
      w.demarrer();
      await attendre(() => w.gc.ouverts() === 1, 'le flux est ouvert');
      w.gc.reglage.retenirSubmit = true;
      const r = await w.m.tenir(() => w.m.envoyer('bonjour de projet-a', [], 'abcd1234'));
      assert.deepEqual(r, { status: 'remis', id: 'abcd1234' });
      tomber(w);
      await w.m.majInvite();
      assert.equal(w.gc.ouverts(), 1, 'le flux reste ouvert tant que la livraison court');
      assert.equal(pauses(w.journal), 0);
      w.gc.relacher();
      await attendre(() => ((w.m.etat().livraisons as { id: string; etat: string }[] | undefined) ?? []).some((l) => l.id === 'abcd1234' && l.etat === 'livre'), 'issue livre publiée');
      await w.m.majInvite();
      await attendre(() => pauses(w.journal) === 1 && w.gc.ouverts() === 0, 'la pause s’installe une fois livré');
    } finally {
      w.gc.relacher();
      await w.arreter();
    }
  });

  it('4. une approbation ouverte pendant la pause est restituée à la reprise ; un pending périmé n’est jamais offert', async () => {
    const w = await monde();
    try {
      const P = { request_id: 'r1', kind: 'approval', prompt: 'Lancer ?', options: ['Yes', 'No'] };
      w.gc.reglage.pending = P;
      w.demarrer();
      await attendre(() => w.gc.ouverts() === 1 && w.m.state.pending !== null, 'approbation lue');
      tomber(w);
      await attendre(() => pauses(w.journal) === 1 && w.gc.ouverts() === 0, 'pause');
      w.gc.reglage.pending = null; // le user a répondu dans le terminal pendant la pause
      revenir(w);
      assert.equal(w.m.etat().pending ?? null, null, 'à la reprise, aucune approbation périmée n’est offerte');
      assert.equal(w.m.etat().rafraichit, true, 'le panneau dit que le fil se rafraîchit');
      await attendre(() => w.gc.ouverts() === 1, 'reprise');
      assert.equal(w.m.state.pending, null, 'relue : plus d’approbation');
      // approbation ouverte pendant la pause suivante : restituée
      tomber(w);
      await attendre(() => pauses(w.journal) === 2 && w.gc.ouverts() === 0, 'seconde pause');
      w.gc.reglage.pending = { ...P, request_id: 'r2' };
      revenir(w);
      await attendre(() => (w.m.state.pending as Json | null)?.request_id === 'r2', 'approbation restituée par la relecture');
      assert.equal(w.gc.soumis.length, 0, 'rien n’a été répondu');
      assert.ok(w.gc.vus.every((v) => v.startsWith('GET ')), 'GET seulement');
    } finally {
      await w.arreter();
    }
  });

  it('5. démarrage sans regard et sans session : la commande attend la première relecture et part ; session introuvable : 503 ; borne tenue', async (t) => {
    tmux.session(SESSION, { id: 's-1' });
    const w = await monde({ regard: false, connu: false });
    try {
      w.demarrer();
      await attendre(() => pauses(w.journal) === 1, 'le maire démarre en pause');
      assert.equal(w.gc.vus.length, 0, 'aucune lecture sans regard');
      const r = await w.m.tenir(async () => {
        await w.m.attendreSession();
        return w.m.envoyer('bonjour de projet-a');
      });
      assert.ok(r, 'l’envoi aboutit');
      assert.equal(w.gc.soumis.length, 1, 'le message est parti');
      assert.equal(w.m.state.sid, 's-1');
    } finally {
      await w.arreter();
    }
    // Gas City ne connaît aucune session et tmux non plus : la relecture échoue, la commande juge ses gardes (503)
    tmux.vider();
    const v = await monde({ regard: false, connu: false, sessions: {} });
    try {
      v.demarrer();
      await attendre(() => pauses(v.journal) === 1, 'pause');
      await assert.rejects(
        v.m.tenir(async () => {
          await v.m.attendreSession();
          return v.m.envoyer('bonjour');
        }),
        /^Error: 503 /,
      );
    } finally {
      await v.arreter();
    }
    // Sans suivi qui tourne, l'attente est bornée
    const x = await monde({ regard: false, connu: false });
    x.m.sessionMs = 150;
    const t0 = Date.now();
    await x.m.attendreSession();
    assert.ok(Date.now() - t0 >= 140, 'l’attente va jusqu’à sa borne');
    await assert.rejects(x.m.envoyer('bonjour'), /^Error: 503 /);
    // Quelqu'un regarde : le suivi tourne, pas d'attente
    const y = await monde({ regard: true, connu: false });
    y.m.sessionMs = 7_777; // un délai à part : sa minuterie, armée, se reconnaît
    const delais = delaisArmes(t);
    await y.m.attendreSession();
    assert.ok(!delais.includes(7_777), 'aucune attente de session armée');
  });

  it('6. deux maires, l’un retenu par sa file, l’autre libre : le second se met en pause, le premier reste actif', async () => {
    const gc = await creerFauxGasCity({ sessions: { mayor: { id: 's-1' }, 'maire-deux': { id: 's-2' } } });
    ouverts.push(gc);
    const a = await monde({ gc, sid: 's-1' });
    const b = await monde({ gc, sid: 's-2', modele: 'maire-deux' });
    try {
      a.demarrer();
      b.demarrer();
      await attendre(() => gc.ouverts() === 2, 'deux flux ouverts');
      a.m.live = { etat: 'travail' };
      assert.equal((await a.m.envoyer('/context')).status, 'en_file');
      a.regard.v = false;
      b.regard.v = false;
      a.m.reveiller();
      b.m.reveiller();
      await attendre(() => pauses(b.journal) === 1 && gc.ouverts() === 1, 'seul le second se met en pause');
      await a.m.majInvite();
      assert.equal(pauses(a.journal), 0, 'le premier reste actif : sa file attend le repos');
      assert.equal(gc.ouverts(), 1);
    } finally {
      await a.arreter();
      await b.arreter();
    }
  });

  it('7. regard revenu : la reprise relit sans attendre le sommeil d’une seconde, « rafraîchit » est présent puis retiré au premier événement', async (t) => {
    const w = await monde();
    try {
      w.demarrer();
      await attendre(() => w.gc.ouverts() === 1, 'le flux est ouvert');
      w.gc.evenement('activity', { activity: 'idle' });
      await attendre(() => w.m.state.activity === 'idle', 'événement reçu');
      assert.equal(w.m.state.rafraichit, undefined, 'regardé en continu : rien de nouveau dans l’état');
      tomber(w);
      await attendre(() => pauses(w.journal) === 1 && w.gc.ouverts() === 0, 'pause');
      const pending = GET(w.gc, /\/pending$/);
      const delais = delaisArmes(t);
      revenir(w);
      await attendre(() => w.gc.ouverts() === 1, 'flux rouvert');
      assert.ok(!delais.includes(1000), 'la reprise n’arme pas le sommeil d’une seconde');
      assert.equal(GET(w.gc, /\/pending$/), pending + 1, '/pending relu à la reprise');
      assert.equal(w.m.state.rafraichit, true, 'présent tant que le flux n’a rien donné');
      assert.equal('rafraichit' in w.m.etat(), true);
      w.gc.evenement('activity', { activity: 'working' });
      await attendre(() => w.m.state.rafraichit === undefined, 'retiré au premier événement');
      assert.equal('rafraichit' in w.m.etat(), false, 'champ omis une fois retiré');
    } finally {
      await w.arreter();
    }
  });

  it('8. session suivie connue, sans tmux : zéro GET /sessions au premier suivi, après une coupure du flux et après une pause', async () => {
    const w = await monde(); // `reset` a posé le sid ; aucune session tmux déclarée : seule la voie de l'API reste
    try {
      w.demarrer();
      await attendre(() => w.gc.ouverts() === 1, 'premier suivi');
      assert.equal(GET(w.gc, /\/sessions/), 0, 'premier suivi');
      w.gc.coupeFlux(); // Gas City ferme le flux : reprise après coupure
      await attendre(() => w.gc.ouverts() === 0, 'flux coupé');
      w.m.reveiller(); // sans attendre le sommeil d'une seconde
      await attendre(() => w.gc.ouverts() === 1, 'flux rouvert');
      assert.equal(GET(w.gc, /\/sessions/), 0, 'reprise après coupure');
      tomber(w);
      await attendre(() => pauses(w.journal) === 1 && w.gc.ouverts() === 0, 'pause');
      revenir(w);
      await attendre(() => w.gc.ouverts() === 1, 'reprise après pause');
      assert.equal(GET(w.gc, /\/sessions/), 0, 'reprise après pause');
      assert.ok(GET(w.gc, /\/session\/s-1$/) >= 3, 'la session suivie est relue seule');
    } finally {
      await w.arreter();
    }
  });
});

describe('ligne d’état du panneau (#111, BR-11)', () => {
  it('« fil en rafraîchissement » seulement quand le champ est vrai ; le mot est dans le texte', () => {
    assert.equal(reperRafraichit(true)?.texte, 'fil en rafraîchissement');
    assert.match(reperRafraichit(true)?.titre ?? '', /suivi de Gas City reprend/);
    for (const x of [undefined, null, false, 'oui', 1]) assert.equal(reperRafraichit(x), null);
  });
});
