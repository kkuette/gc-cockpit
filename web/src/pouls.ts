// Pouls des sources (bandeau) : compte, couleur, groupes par module et texte d'état d'une ligne.
// Logique pure, sans React ; le composant est dans app.tsx (#7).
import type { ConfigVue, EtatSource } from '../../serveur/src/protocole.ts';

export const SIGNE: Record<EtatSource['etat'], string> = { ok: '✓', erreur: '!', jamais: '✗' };

export interface Groupe {
  module: string;
  titre: string;
  sources: EtatSource[];
}
export interface Pouls {
  n: number; // sources à jour (une source « en rafraîchissement » n'est pas à jour avant le retour de sa lecture)
  m: number; // sources au total
  etat: EtatSource['etat']; // couleur : jamais > erreur > ok
  groupes: Groupe[];
}

// Le module d'une source est le préfixe de son nom avant le premier point.
const moduleDe = (s: EtatSource): string => s.nom.split('.')[0]!;

// null quand il n'y a aucune source (pas de pouls)
export function pouls(sources: EtatSource[], tous: ConfigVue['onglets'], titres: Record<string, string>): Pouls | null {
  const onglets = tous.filter((o) => !o.cache); // un onglet caché ne change ni le rang ni le titre de son module
  const m = sources.length;
  if (m === 0) return null;
  const n = sources.filter((s) => s.etat === 'ok' && !s.rafraichit).length;
  const etat = sources.some((s) => s.etat === 'jamais') ? 'jamais' : sources.some((s) => s.etat === 'erreur') ? 'erreur' : 'ok';

  // Map garde l'ordre d'insertion : dans un groupe, les sources restent dans l'ordre de `sources`.
  const parModule = new Map<string, EtatSource[]>();
  for (const s of sources) {
    const k = moduleDe(s);
    parModule.set(k, [...(parModule.get(k) ?? []), s]);
  }

  const rang = (module: string): number => {
    const i = onglets.findIndex((o) => o.module === module);
    return i < 0 ? onglets.length : i;
  };
  const titre = (module: string): string => {
    const siens = onglets.filter((o) => o.module === module);
    return titres[module] ?? (siens.length === 1 ? siens[0]!.titre : module);
  };

  // D'abord les modules qui ont un onglet, dans l'ordre des onglets ; ensuite les autres, par nom.
  const groupes = [...parModule]
    .map(([module, srcs]) => ({ module, titre: titre(module), sources: srcs }))
    .sort((a, b) => rang(a.module) - rang(b.module) || a.module.localeCompare(b.module));
  return { n, m, etat, groupes };
}

// L'heure d'une donnée gardée, « HH:MM » (heure locale).
export const heureDe = (a: number): string => new Date(a).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

// Texte d'état d'une ligne ; `age` formate la dernière bonne réponse (depuis() côté page).
export function etatLigne(s: EtatSource, age: (a: number) => string): string {
  // #111 : à la reprise du regard, la donnée gardée n'est pas présentée comme fraîche tant que la lecture n'est pas revenue.
  if (s.rafraichit) return s.a ? `en rafraîchissement (données de ${heureDe(s.a)})` : 'en rafraîchissement';
  const message = s.erreur ? ` — ${s.erreur}` : '';
  if (s.etat === 'ok') return s.a ? age(s.a) : 'à jour';
  if (s.etat === 'jamais') return `jamais répondu${message}`;
  const heure = s.a ? `, données de ${heureDe(s.a)} gardées` : '';
  return `en erreur${heure}${message}`;
}
