// Banc partagé des essais du module maire qui chargent plusieurs maires factices
// (serveur/test/maire-schemas.test.ts, serveur/test/deploiement-plusieurs-maires.test.ts). Noms factices seulement.
//
// Arrêt (`arreter`) : le suivi de chaque maire relance un tmux (`list-sessions`) qui écrit au journal du faux APRÈS son démarrage,
// et `run` en relance un toutes les secondes tant qu'il est actif : un délai fixe, ou l'attente du seul premier suivi, laisse cette
// ligne tomber, selon la charge, de l'un ou de l'autre côté d'un `tmux.vider()`. On retire donc le regard (`ctx.regarde` faux) et
// on réveille les abonnés de `ctx.surRegard` : chaque maire finit son suivi en cours puis écrit la ligne `suivi en pause` que `run`
// n'émet qu'avec plus rien en vol. On attend cette ligne pour chaque préfixe, puis le regard revient et l'`abort` est levé, dans un
// `try/finally` pour que les minuteurs du module s'arrêtent même si l'attente expire. Le regard revient avant l'abandon : les essais
// jouent ensuite les commandes d'un maire regardé.
//
// Ce que la ligne `suivi en pause` couvre, et ce qu'elle ne couvre pas : elle constate la fin du suivi (`follow`) en cours, pas celle
// des autres appels du maire. Dans un banc qui déclare une session au faux tmux, une capture d'invite (`majInvite`, toutes les 2 s)
// ou une réévaluation de cible peut être déjà en vol au moment de l'`abort`. Ce qui est établi : `modules/maire/serveur.ts` efface
// de façon synchrone les intervalles du module à l'`abort` (veille, `majInvite`, tâches, ménage) et ferme vue et liaison. Une
// invocation déjà en vol n'est pas attendue par un état observable du code présent : que l'arrêt l'attende n'est pas établi. Un essai
// qui juge le journal tmux filtre donc ce qu'il juge (les lignes d'effet de la commande) au lieu de supposer qu'aucune ligne tardive
// n'arrive.
import assert from 'node:assert/strict';
import { estHistorique } from '../../modules/maire/identite.ts';
import maire from '../../modules/maire/serveur.ts';
import type { Contexte, Projet } from '../src/contrat.ts';

export interface Banc {
  ctx: Contexte;
  publie: Map<string, unknown>;
  journal: string[];
  arreter(): Promise<void>;
}

// Un contexte factice : ce que le module publie, ce qu'il journalise, le regard et son signal d'arrêt. Les préfixes de journal
// viennent de `projets` : `''` pour le maire historique (`principal/maire`) et pour un projet implicite (absent ou vide),
// `<projet>/<maire> : ` sinon, dans l'ordre de la config (BR-016).
export function creerBanc(opts: { projets?: readonly Projet[]; etat: string; config?: Record<string, unknown> }): Banc {
  const projets = opts.projets && opts.projets.length > 0 ? opts.projets : undefined;
  const publie = new Map<string, unknown>();
  const journal: string[] = [];
  const ac = new AbortController();
  // Le regard (#111) : vrai tant que le banc tourne, faux le temps d'arrêter les maires (voir `arreter`).
  let regarde = true;
  const abonnes = new Set<() => void>();
  const ctx = {
    nom: 'maire',
    config: { ...maire.defauts, ...(opts.config ?? {}) },
    ...(projets ? { projets } : {}),
    instance: { nom: 'essai', port: 0, etat: opts.etat, theme: '' },
    publier: (s: string, v: unknown) => void publie.set(s, v),
    ajouter: () => undefined,
    vider: () => undefined,
    lire: (s: string) => publie.get(s),
    commande: async () => undefined,
    adresse: (c: string) => `/document/signee/${c}`,
    journal: (m: string) => void journal.push(m),
    signal: ac.signal,
    regarde: () => regarde,
    surRegard: (f: () => void) => {
      abonnes.add(f);
      return () => void abonnes.delete(f);
    },
  } as unknown as Contexte;
  const prefixes = projets
    ? projets.flatMap((p) => p.maires.map((m) => (estHistorique(`${p.id}/${m.id}`) ? '' : `${p.id}/${m.id} : `)))
    : [''];
  return {
    ctx,
    publie,
    journal,
    arreter: async () => {
      if (ac.signal.aborted) return;
      regarde = false;
      for (const f of [...abonnes]) f();
      try {
        await attendre(() => prefixes.every((p) => journal.some((l) => l.startsWith(`${p}suivi en pause`))), 'chaque maire en pause, plus de tmux en vol');
      } finally {
        regarde = true;
        ac.abort();
      }
    },
  };
}

// Attente bornée d'un état observé, jamais un délai fixe à battre. Deux formes de message, gardées de leurs essais d'origine :
// une chaîne, jugée par `assert.ok` (pas de 25 ms) ; une fonction, évaluée au moment de l'échec pour un texte qui liste l'état
// observé, et levée en `Error` (pas de 5 ms).
export async function attendre(ok: () => boolean, quoi: string | (() => string), ms = 8000): Promise<void> {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (typeof quoi === 'function') {
      if (Date.now() > fin) throw new Error(`attente vaine : ${quoi()}`);
      await new Promise((r) => setTimeout(r, 5));
    } else {
      assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  }
}
