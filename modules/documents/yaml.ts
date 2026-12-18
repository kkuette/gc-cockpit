// YAML → valeur JSON, bornée : un document de plus de MAX_TEXTE n'est jamais analysé (le serveur ne le passe pas),
// alias plafonnés (une cascade d'alias qui gonfle est refusée vite), clés dupliquées refusées. Toute erreur de
// l'analyseur est avalée : son message cite un fragment du fichier, et rien du fichier ne doit sortir en erreur.
import { parseDocument } from 'yaml';
import { MAX_ALIAS_YAML } from './bornes.ts';

export function lireYaml(texte: string): unknown {
  try {
    // `parse` avec logLevel `silent` AVALE les erreurs et rend une valeur partielle : on lit les erreurs du document
    const doc = parseDocument(texte, { uniqueKeys: true, logLevel: 'silent' });
    if (doc.errors.length > 0) return undefined;
    const v = doc.toJS({ maxAliasCount: MAX_ALIAS_YAML });
    // aller-retour JSON : valeur sûre (Map, Date, BigInt, `__proto__` : propres ou refusés), indéfinie si pas sérialisable
    const s = JSON.stringify(v);
    return s === undefined ? undefined : JSON.parse(s);
  } catch {
    return undefined;
  }
}
