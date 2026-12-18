// Pied de la coque : la version du cœur installé, en texte. Logique pure, sans React ; le composant est dans app.tsx (#62).
// Les valeurs viennent du cœur (schéma de serveur/src/version.ts) : elles ne portent ni chemin ni adresse.
import type { MiseAJour, VersionCockpit } from '../../serveur/src/protocole.ts';

export const INCONNUE = 'version inconnue';

// `2026-11-08T14:48:00-05:30` → `2026-11-08 14:48 -05:30` (heure du committer, avec son décalage) ; `Z` → UTC
const minute = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)}${/Z$/i.test(iso) ? ' UTC' : ` ${iso.slice(-6)}`}`;

// Le résumé, toujours visible : « c130a0d · 2026-11-08 », « c130a0d+modifié · 2026-11-08 » si la source avait des changements.
// `null` (fichier absent ou hors schéma) et `undefined` (serveur d'avant ce champ) : « version inconnue », jamais une valeur inventée.
export function texteVersion(v: VersionCockpit | null | undefined): string {
  return v ? `${v.commit}${v.modifie ? '+modifié' : ''} · ${v.date.slice(0, 10)}` : INCONNUE;
}

export interface LigneVersion {
  etiquette: string;
  valeur: string;
}

// Le détail ouvert au clic : branche, heure de l'installation, versions des modules (celles des manifestes, déjà connues du cœur).
export function detailVersion(v: VersionCockpit | null | undefined, modules: { nom: string; version: string }[] = []): LigneVersion[] {
  const lignes: LigneVersion[] = v
    ? [
        { etiquette: 'commit', valeur: v.commit + (v.modifie ? ' (source modifiée à l’installation)' : '') },
        { etiquette: 'date du commit', valeur: minute(v.date) },
        { etiquette: 'branche', valeur: v.branche ?? 'aucune (HEAD détachée)' },
        { etiquette: 'installé le', valeur: minute(v.installe) },
      ]
    : [{ etiquette: 'version', valeur: 'inconnue : installée avant l’affichage de la version, ou depuis une source sans git. La prochaine mise à jour l’indiquera.' }];
  for (const m of modules) lignes.push({ etiquette: `module ${m.nom}`, valeur: m.version });
  return lignes;
}

// ---- Comparaison à la forge (#73) : `mise_a_jour` de coeur.config. `null` : non configurée ; `undefined` : serveur d'avant ce champ. ----

const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;

// Le mot ajouté au résumé : « à jour », « 3 commits de retard », « hors branche », « inconnu » ; rien si la comparaison n'existe pas.
export function motMiseAJour(m: MiseAJour | null | undefined): string {
  if (!m) return '';
  if (m.etat === 'a_jour') return 'à jour';
  if (m.etat === 'diverge') return 'hors branche';
  if (m.etat === 'retard') return `${m.retard_plus ? 'plus de ' : ''}${pluriel(m.retard ?? 0, 'commit')} de retard`;
  return 'inconnu';
}

// Texte accessible de la pastille, ou null : seulement quand une mise à jour existe.
export const pastille = (m: MiseAJour | null | undefined): string | null => (m?.etat === 'retard' ? `mise à jour disponible : ${motMiseAJour(m)}` : null);

// Heure d'un relevé, en UTC (le serveur écrit des ISO en UTC) : « 09/11 14:48 UTC ». Une valeur mal formée donne ''.
const heure = (iso: string | undefined): string => (iso && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)} UTC` : '');

// Un lien n'est cliquable que s'il est en http(s) : le serveur le garde déjà sur l'origine de la forge, la page ne s'y fie pas seule.
export const lienSur = (l: string | undefined): string | undefined => (l && /^https?:\/\//i.test(l) ? l : undefined);

export interface DetailMiseAJour {
  lignes: LigneVersion[]; // texte seul : aucun lien, aucune adresse
  mrs: { iid: number; texte: string; lien?: string }[]; // `!12 titre`, lien à part (lienSur)
  autres: string; // « et 3 autres », ou ''
}

// Ce que le détail ajoute : l'état, le relevé, la branche, les changements locaux de la copie installée, les MR fusionnées depuis.
export function detailMiseAJour(m: MiseAJour | null | undefined, modifie = false): DetailMiseAJour {
  if (m === undefined) return { lignes: [], mrs: [], autres: '' };
  if (m === null) return { lignes: [{ etiquette: 'mise à jour', valeur: 'comparaison non configurée' }], mrs: [], autres: '' };
  const mot = m.etat === 'diverge' ? 'pas sur la branche suivie' : m.etat === 'inconnu' ? `inconnu${m.raison ? ` : ${m.raison}` : ''}` : motMiseAJour(m);
  // résultat périmé : le dernier relevé a échoué, ce qui s'affiche vient d'un relevé plus ancien
  const perime = m.etat !== 'inconnu' && m.raison ? ` (résultat du ${heure(m.a)}, dernier relevé en échec : ${m.raison})` : '';
  const lignes: LigneVersion[] = [{ etiquette: 'état', valeur: mot + perime }];
  if (m.branche) lignes.push({ etiquette: 'branche suivie', valeur: m.branche });
  const quand = heure(m.a ?? m.essai);
  if (quand) lignes.push({ etiquette: 'relevé le', valeur: quand });
  if (modifie) lignes.push({ etiquette: 'changements locaux', valeur: 'la copie installée en porte ; c’est son commit qui est comparé' });
  const mrs = (m.mrs ?? []).map((x) => ({ iid: x.iid, texte: `!${x.iid} ${x.titre}`, ...(lienSur(x.lien) ? { lien: lienSur(x.lien) } : {}) }));
  return { lignes, mrs, autres: m.autres ? `et ${m.autres} autre${m.autres > 1 ? 's' : ''}` : '' };
}
