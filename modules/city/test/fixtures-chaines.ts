// Constructeurs de beads, de graphes et d'événements factices pour les tests de chaines.ts. Forme relevée sur
// Gas City 1.5.0 ; ids, titres et textes sont inventés (aucun nom de projet, aucun chemin, aucun id réel).
import type { Bead, Graphe } from '../chaines.ts';

export const t0 = Date.UTC(2026, 9, 21, 8, 0, 0);
export const MIN = 60_000;
export const iso = (ms: number) => new Date(ms).toISOString();
export const FORMULE = 'build-from-requirements';

export interface Etape {
  id: string;
  step: string; // `gc.step_id` tel que l'API le rend (court ou complet)
  statut?: string;
  kind?: string;
  assignee?: string;
  extra?: Record<string, unknown>;
}

export const racine = (id: string, meta: Record<string, unknown> = {}, o: { statut?: string; titre?: string; formule?: string } = {}): Bead => ({
  id,
  title: o.titre ?? 'groupe/depot#1 : chaîne factice',
  status: o.statut ?? 'closed',
  created_at: iso(t0),
  metadata: { 'gc.kind': 'workflow', 'gc.formula_name': o.formule ?? FORMULE, 'gc.root_store_ref': 'rig:atelier', ...meta },
});

export const bead = (e: Etape, racineId: string): Bead => ({
  id: e.id,
  title: `Étape ${e.step}`,
  status: e.statut ?? 'closed',
  ...(e.assignee ? { assignee: e.assignee } : {}),
  metadata: {
    'gc.step_id': e.step,
    'gc.root_bead_id': racineId,
    ...(e.kind ? { 'gc.kind': e.kind } : {}),
    ...((e.statut ?? 'closed') === 'closed' ? { 'gc.outcome': 'pass' } : {}),
    'gc.routed_to': e.assignee ? `atelier/${e.assignee}` : 'atelier/ouvrier',
    ...e.extra,
  },
});

// Étapes en file (chaque étape bloque la suivante), enveloppes comprises.
export function graphe(racineId: string, etapes: Etape[]): Graphe {
  return {
    beads: etapes.map((e) => bead(e, racineId)),
    deps: etapes.slice(1).map((e, i) => ({ from: etapes[i].id, to: e.id, kind: 'blocks' })),
  };
}

// Les étapes d'une chaîne complète, dans l'ordre relevé ; `n` = numéro de la dernière étape fermée (0 = aucune).
const NOMS = [
  'prepare-requirements', 'requirements', 'prepare-plan', 'plan', 'plan-review', 'prepare-decompose', 'decompose', 'prepare-convoy',
  'implement', 'prepare-review', 'review.setup-revue', 'review.simplicity-review', 'review.test-evidence-review', 'review.acceptance-review',
  'review.synthesize-review', 'review.apply-review-findings', 'review', 'repair-review', 'finalize', 'publish', 'workflow-finalize',
];
export const pas = (statuts: (i: number) => string, drain?: Record<string, unknown>): Etape[] =>
  NOMS.map((nom, i) => {
    const complet = i % 2 ? `${FORMULE}.${nom}` : nom; // l'API mêle les deux formes
    const e: Etape = { id: `ab-s${String(i + 1).padStart(2, '0')}`, step: nom.startsWith('review') ? nom : complet, statut: statuts(i), assignee: i % 3 ? 'ouvrier-1' : 'maitre' };
    if (nom === 'implement') Object.assign(e, { kind: 'drain', extra: drain });
    if (nom === 'workflow-finalize') e.kind = 'workflow-finalize';
    return e;
  });

export const manifeste = (lignes: [string, string][]) =>
  JSON.stringify({ version: 1, context: 'separate', formula: 'do-work', rows: lignes.map(([membre, statut], i) => ({ index: i, member_id: membre, item_root_id: `ab-lot${i + 1}`, status: statut, outcome_kind: statut === 'succeeded' ? 'pass' : '' })) });

export const evenement = (seq: number, type: 'started' | 'completed', ts: number, subject: string, run: string) => ({
  seq,
  type: `execution.step_${type}`,
  ts: new Date(ts).toISOString().replace('Z', '+00:00'),
  subject,
  run_id: run,
  step_id: 'x',
});
