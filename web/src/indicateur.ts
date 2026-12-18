// Indicateur du bandeau : garde de confiance sur la valeur d'un sujet de module, sans React ;
// le composant est dans app.tsx. Rend null (aucun bouton) si la valeur est absente ou mal formée.
import type { Indicateur } from '../../serveur/src/protocole.ts';

export function lireIndicateur(v: unknown): Indicateur | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const { compte, texte, titre, ton } = v as Record<string, unknown>;
  if (typeof compte !== 'number' || !Number.isInteger(compte) || compte < 1) return null;
  if (typeof texte !== 'string' || texte.length < 1 || texte.length > 40) return null;
  if (typeof titre !== 'string' || titre.length < 1 || titre.length > 200) return null;
  // pas de clé `ton` si elle est absente ou invalide : le résultat reste profondément égal à la valeur d'un module qui n'en publie pas
  return { compte, texte, titre, ...(ton === 'attention' || ton === 'alerte' ? { ton } : {}) };
}

export function classeIndicateur(v: Indicateur): string {
  return v.ton ? `indicateur ${v.ton}` : 'indicateur';
}
