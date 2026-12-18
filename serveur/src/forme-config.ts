// Forme de config.json : un JSON valide mais mal typé (`"modules": "city"`, racine `null`…) ne doit ni tuer le
// cœur ni l'empêcher de redémarrer. Seules les clés que le cœur lit lui-même sont jugées ; les sections des
// modules restent libres (chacune se valide chez son module). Les messages nomment la clé, jamais la valeur.
import { normaliserProjets } from './projets.ts';
import type { ConfigInstance } from './serveur.ts';

const objet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const listeDeChaines = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

// #111 : la clé `regard` du cœur règle la pause des lectures quand aucun onglet n'est ouvert. Pause active par défaut ;
// grâce de 30 s par défaut, de 5 à 3 600 s (le plancher couvre la reconnexion de la page, une seconde, et un rechargement
// ordinaire ; le plafond dit qu'au-delà il faut éteindre la pause).
export const GRACE_DEFAUT_S = 30;
export const GRACE_MIN_S = 5;
export const GRACE_MAX_S = 3600;
const CLES_REGARD = ['pause', 'grace_s'];

const graceValide = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= GRACE_MIN_S && (v as number) <= GRACE_MAX_S;

// Les écarts de `regard`, textes fermés : ils nomment la clé, jamais la valeur (ni le nom d'une clé inconnue).
function ecartsRegard(r: unknown): string[] {
  if (!objet(r)) return ['`regard` doit être un objet'];
  const e: string[] = [];
  if (r.pause !== undefined && typeof r.pause !== 'boolean') e.push('`regard.pause` doit être un booléen');
  if (r.grace_s !== undefined && !graceValide(r.grace_s)) e.push(`\`regard.grace_s\` doit être un entier de ${GRACE_MIN_S} à ${GRACE_MAX_S}`);
  if (Object.keys(r).some((k) => !CLES_REGARD.includes(k))) e.push(`\`regard\` : clé inconnue (admises : ${CLES_REGARD.join(', ')})`);
  return e;
}

// Le réglage du regard d'une config, défauts compris : une config sans la clé se lit « pause active, grâce de 30 s ».
// Une sous-clé fautive (config jamais jugée par `ecartsConfig`) retombe sur son défaut.
export function reglageRegard(config: { regard?: unknown } | undefined): { pause: boolean; graceMs: number } {
  const r = config?.regard;
  const brut = objet(r) ? r : {};
  return {
    pause: typeof brut.pause === 'boolean' ? brut.pause : true,
    graceMs: (graceValide(brut.grace_s) ? brut.grace_s : GRACE_DEFAUT_S) * 1000,
  };
}

// Les écarts de forme, un texte par clé fautive ; vide = config admise telle quelle.
export function ecartsConfig(brut: unknown): string[] {
  if (!objet(brut)) return ['la racine doit être un objet JSON'];
  const e: string[] = [];
  if (brut.modules !== undefined && !listeDeChaines(brut.modules)) e.push('`modules` doit être une liste de noms de module (chaînes)');
  if (brut.onglets !== undefined && !listeDeChaines(brut.onglets)) e.push('`onglets` doit être une liste d\'identifiants (chaînes)');
  if (brut.titre !== undefined && typeof brut.titre !== 'string') e.push('`titre` doit être une chaîne');
  if (brut.accueil !== undefined && typeof brut.accueil !== 'string') e.push('`accueil` doit être une chaîne');
  // `projets` (#96) : forme, bornes, unicités et exclusions avec `maire`, `tickets.sources` et `documents.racines`.
  if (brut.projets !== undefined) e.push(...normaliserProjets(brut).erreurs);
  if (brut.regard !== undefined) e.push(...ecartsRegard(brut.regard));
  return e;
}

// Au démarrage, il n'y a pas d'ancienne config à garder : la clé fautive est ignorée, et `modules` fautif ne
// charge aucun module (mieux que tous ceux du dossier, que l'opérateur a voulu restreindre). `projets` fautif (ou en
// conflit avec `maire`, `tickets.sources`, `documents.racines`) est ignoré en entier : l'instance se lit alors comme
// une instance sans `projets`, l'erreur reste affichée dans `coeur.config`.
export function nettoyerConfig(brut: unknown): { config: ConfigInstance; ecarts: string[] } {
  const ecarts = ecartsConfig(brut);
  if (!objet(brut)) return { config: {}, ecarts };
  if (!ecarts.length) return { config: brut as ConfigInstance, ecarts };
  const config: ConfigInstance = { ...brut };
  if (config.modules !== undefined && !listeDeChaines(config.modules)) config.modules = [];
  if (config.onglets !== undefined && !listeDeChaines(config.onglets)) delete config.onglets;
  if (config.titre !== undefined && typeof config.titre !== 'string') delete config.titre;
  if (config.accueil !== undefined && typeof config.accueil !== 'string') delete config.accueil;
  if (config.projets !== undefined && normaliserProjets(config).erreurs.length) delete config.projets;
  // `regard` fautif : si ce n'est pas un objet, il est retiré en entier ; sinon seule la sous-clé fautive (défaut appliqué).
  if (config.regard !== undefined && ecartsRegard(config.regard).length) {
    const r = config.regard;
    if (!objet(r)) delete config.regard;
    else {
      const propre: Record<string, unknown> = {};
      if (typeof r.pause === 'boolean') propre.pause = r.pause;
      if (graceValide(r.grace_s)) propre.grace_s = r.grace_s;
      config.regard = propre;
    }
  }
  return { config, ecarts };
}
