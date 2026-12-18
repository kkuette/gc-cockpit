// Le maire choisi, côté page (#93) : la liste publiée (`maire.maires`), le choix retenu par le navigateur, le contexte React qui dit
// à chaque composant de quel maire il parle (noms de sujets, champ `maire` des commandes), l'adresse `#maire/<projet>/<maire>` et le
// sélecteur. Les règles pures (adresses, validation, groupes, pastilles) sont dans roster.ts, testées sous node.
//
// Le contexte porte `null` pour le maire d'origine (config d'avant #93) : aucun nom de sujet, aucune trame, aucune clé de stockage
// n'y change. Hors de tout fournisseur (tests de rendu, autres modules), la valeur par défaut est ce même `null`.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { commande, useProjets, useSujet } from '@gc-cockpit/coeur';
import {
  adresseMaire,
  analyser,
  avecMaire,
  avecSelecteur,
  choixInitial,
  ecrireChoisi,
  explicite,
  groupes,
  lireChoisi,
  lireListe,
  pastilles,
  pretAMonter,
  sujetPage,
  tachesCible,
  type ListeMaires,
} from './roster.ts';

export const ContexteMaire = createContext<string | null>(null);
export const useIdentite = (): string | null => useContext(ContexteMaire);

// Un sujet du maire de ce contexte : `useSujetMaire('maire.etat')`.
export function useSujetMaire<T = unknown>(base: string): T | undefined {
  return useSujet<T>(sujetPage(base, useContext(ContexteMaire)));
}

// `commande` vers le maire de ce contexte : le champ `maire` y est posé pour une identité explicite, rien de plus pour l'historique.
export function useCommandeMaire(): <R = unknown>(nom: string, args?: unknown) => Promise<R> {
  const identite = useContext(ContexteMaire);
  return useCallback(<R,>(nom: string, args?: unknown) => commande<R>(nom, avecMaire(identite, args)), [identite]);
}

// ── Le choix, partagé par le panneau et la page ─────────────────────────────────────────────────────
const stockage = () => {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
};
let choisi: string | null | undefined; // `undefined` : pas encore lu dans le stockage
const abonnes = new Set<() => void>();
const lireChoix = (): string | null => (choisi === undefined ? (choisi = lireChoisi(stockage())) : choisi);
const abonnerChoix = (f: () => void) => {
  abonnes.add(f);
  return () => void abonnes.delete(f);
};
const nul = () => null;
export function choisir(identite: string): void {
  if (lireChoix() === identite) return;
  choisi = identite;
  for (const f of [...abonnes]) f();
}

// La liste publiée, jugée (roster.ts) : `pret` dit qu'une valeur est arrivée (sans elle, ni une identité d'adresse ni le choix retenu
// ne se jugent : une config d'avant #93 ne publie jamais `maire.maires`).
export function useListe(): { liste: ListeMaires | null; pret: boolean } {
  const brut = useSujet<unknown>('maire.maires');
  return { liste: useMemo(() => lireListe(brut), [brut]), pret: brut !== undefined };
}
export function useChoisi(liste: ListeMaires | null): string | null {
  const retenu = useSyncExternalStore(abonnerChoix, lireChoix, nul);
  return choixInitial(null, retenu, liste);
}

// Le maire de la page, et le travail de l'adresse : l'adresse qui nomme un maire le choisit ; `#maire/taches` choisit la cible des
// tâches (D-6) ; une identité inconnue ramène à `#maire`. Le choix est retenu (dernier consulté) tant que le sélecteur existe.
export function useMaires(): { liste: ListeMaires | null; id: string | null; monter: boolean } {
  const { liste, pret } = useListe();
  const projets = useProjets();
  const monter = pretAMonter(!(projets.length === 1 && projets[0]?.implicite === true), liste);
  const id = useChoisi(liste);
  const selecteur = avecSelecteur(liste);
  useEffect(() => {
    if (selecteur && id) ecrireChoisi(stockage(), id);
  }, [selecteur, id]);
  useEffect(() => {
    if (!pret) return;
    const lire = () => {
      const a = analyser(location.hash, liste);
      if (!a) return;
      if (a.inconnue && a.genre === 'maire') return history.replaceState(null, '', '#maire');
      const cible = a.identite ?? (a.genre === 'taches' ? tachesCible(choixInitial(null, lireChoix(), liste), liste) : null);
      if (cible) choisir(cible);
    };
    lire();
    addEventListener('hashchange', lire);
    return () => removeEventListener('hashchange', lire);
  }, [pret, liste]);
  return { liste, id, monter };
}

// Ce que montrent la page, le panneau et un sous-agent tant que `monter` est faux (voir pretAMonter).
export const ATTENTE_MAIRES = <p className="vide">chargement des maires…</p>;

// Sous ce seuil (celui de web/src/coque.css), la page est toujours empilée ; le choix enregistré n'est pas touché. Ici, et non dans
// index.tsx, pour que la colonne (colonne.tsx) l'importe sans cycle (PRÉCISION 4 de la revue du plan).
export const ETROIT = '(max-width: 900px)';
export const useEtroit = () =>
  useSyncExternalStore(
    (suivre) => {
      const m = matchMedia(ETROIT);
      m.addEventListener('change', suivre);
      return () => m.removeEventListener('change', suivre);
    },
    () => matchMedia(ETROIT).matches,
    () => false,
  );

// ── Le sélecteur (BR-020, BR-021) ───────────────────────────────────────────────────────────────────
// Un titre par projet, ses maires dessous en boutons radio nommés `<maire> · <projet>`, utilisables au clavier (flèches : le
// navigateur déplace la coche d'un groupe de radios de même nom). Une attente se dit par une pastille ●, par un mot (« attend une
// réponse ») et par le compte sur le titre du projet : jamais par la couleur seule. Changer de maire remonte la conversation : le
// focus est rendu au radio coché par le sélecteur qui monte ensuite.
let rendreFocus = false;

export function Selecteur({ liste, id, choisir: surChoix }: { liste: ListeMaires | null; id: string | null; choisir: (identite: string) => void }) {
  const racine = useRef<HTMLElement>(null);
  const { projet: parProjet } = pastilles(liste);
  useEffect(() => {
    if (!rendreFocus) return;
    rendreFocus = false;
    racine.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
  }, []);
  if (!avecSelecteur(liste)) return null;
  return (
    <nav className="maires" aria-label="maires" ref={racine}>
      {groupes(liste).map((p) => {
        const n = parProjet.get(p.id) ?? 0;
        return (
          <div className="projet" key={p.id} role="group" aria-labelledby={`maires-${p.id}`}>
            <h3 id={`maires-${p.id}`}>
              {p.nom}
              {n > 0 ? (
                <>
                  <span className="pastille" aria-hidden="true">
                    {' '}
                    ●{n > 1 ? ` ${n}` : ''}
                  </span>
                  <span className="sr"> {n > 1 ? `${n} maires attendent une réponse` : 'un maire attend une réponse'}</span>
                </>
              ) : null}
            </h3>
            <ul>
              {p.maires.map((m) => (
                <li key={m.id} className={m.id === id ? 'choisi' : undefined}>
                  <label>
                    <input
                      type="radio"
                      name="maire-choisi"
                      value={m.id}
                      checked={m.id === id}
                      aria-label={`${m.maire} · ${p.nom}${m.attend ? ' — attend une réponse' : ''}`}
                      onChange={() => {
                        rendreFocus = true;
                        surChoix(m.id);
                      }}
                    />
                    <span className="nom">{m.maire}</span>
                    {m.attend ? (
                      <span className="pastille" aria-hidden="true">
                        {' '}
                        ●
                      </span>
                    ) : null}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

// Choix par le sélecteur. Sur la page (adresse `#maire…`), l'adresse suit le choix sans empiler d'historique ; sur un sous-agent, le
// choisir ramène à la page du maire (l'identifiant d'un sous-agent ne vaut que pour son maire) ; ailleurs (panneau sur un autre
// onglet), seul le choix change : le panneau ne change jamais d'onglet.
export function choisirDepuisSelecteur(identite: string): void {
  choisir(identite);
  const h = location.hash;
  if (h.startsWith('#maire-agent')) location.hash = adresseMaire(explicite(identite));
  else if (h === '#maire' || h.startsWith('#maire/')) history.replaceState(null, '', adresseMaire(explicite(identite)));
}
