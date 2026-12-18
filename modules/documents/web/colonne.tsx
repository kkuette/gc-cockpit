// Colonne de gauche : les documents cités récemment (icône, dossier parent, heure relative) et l'arbre des dossiers
// déclarés (chargé dossier par dossier). Le document ou le dossier ouvert est surligné et l'arbre se déplie jusqu'à lui.
// Un bouton replie la colonne (choix gardé par navigateur : repli.ts).
import { Fragment, useEffect, useMemo, useState } from 'react';
import { commande, Heure, TOUS, useComptesProjet, useFiltreProjet, useProjets } from '@gc-cockpit/coeur';
import { ancreDocument, taille } from './ancre.ts';
import { dossierParent, type Entree, typeIcone } from './dossier.ts';
import { Icone } from './icones.tsx';
import { grouperRacines, type RacineVue } from './racines.ts';

export interface Recent {
  chemin: string;
  nom: string;
  type: string;
  taille: number;
  ts: number;
}
interface Liste {
  entrees: Entree[];
  total: number;
  coupe: boolean;
}
// Ce que la colonne sait de ce qui est ouvert au centre : le chemin réel (surligné) et le fil de la racine au dossier.
export interface Ouvert {
  chemin: string;
  dossier: boolean;
  racine: number;
  fil: { nom: string; chemin: string }[];
}

function Dossier({ racine, chemin, profondeur, ouvert }: { racine: number; chemin: string[]; profondeur: number; ouvert: Ouvert | null }) {
  const [l, setL] = useState<Liste | 'refus' | null>(null);
  const rel = chemin.join('/');
  useEffect(() => {
    let vivant = true;
    commande<Liste | null>('documents.arbre', { racine, chemin: rel }).then(
      (r) => vivant && setL(r ?? 'refus'),
      () => vivant && setL('refus'),
    );
    return () => {
      vivant = false;
    };
  }, [racine, rel]);
  if (l === null) return <p className="muted pas">…</p>;
  if (l === 'refus') return <p className="muted pas">dossier non ouvrable</p>;
  return (
    <ul className="arbre-dossier" style={{ paddingLeft: profondeur ? 14 : 0 }}>
      {l.entrees.map((e) => (
        <Ligne key={e.nom} racine={racine} chemin={[...chemin, e.nom]} e={e} profondeur={profondeur + 1} ouvert={ouvert} />
      ))}
      {l.coupe && <li className="muted pas">… et {l.total - l.entrees.length} autres</li>}
    </ul>
  );
}

// Un dossier de l'arbre : le triangle déplie, le nom ouvre sa vue au centre (et, par le fil, le déplie). Se déplie aussi de
// lui-même s'il est sur le chemin du document ouvert, tant que le lecteur n'a pas choisi. Le choix (un clic) vaut pour le
// document ouvert à ce moment-là : quand un autre s'ouvre, le chemin reprend la main.
export function Ligne({ racine, chemin, e, profondeur, ouvert }: { racine: number; chemin: string[]; e: Entree; profondeur: number; ouvert: Ouvert | null }) {
  const [choix, setChoix] = useState<{ pour: string | undefined; deplie: boolean } | null>(null);
  const ici = e.chemin !== undefined && ouvert?.chemin === e.chemin;
  if (e.dossier) {
    const surLeChemin = e.chemin !== undefined && (ouvert?.fil.some((x) => x.chemin === e.chemin) ?? false);
    const deplie = choix !== null && choix.pour === ouvert?.chemin ? choix.deplie : surLeChemin;
    return (
      <li>
        <div className={ici ? 'rang ici' : 'rang'}>
          <button type="button" className="ghost triangle" aria-expanded={deplie} aria-label={`${deplie ? 'replier' : 'déplier'} ${e.nom}`} onClick={() => setChoix({ pour: ouvert?.chemin, deplie: !deplie })}>
            {deplie ? '▾' : '▸'}
          </button>
          {e.chemin ? (
            <a className="dossier" href={ancreDocument(e.chemin)} aria-current={ici ? 'page' : undefined}>
              <Icone nom="dossier" /> {e.nom}
            </a>
          ) : (
            <span className="dossier">
              <Icone nom="dossier" /> {e.nom}
            </span>
          )}
        </div>
        {deplie && <Dossier racine={racine} chemin={chemin} profondeur={profondeur} ouvert={ouvert} />}
      </li>
    );
  }
  return (
    <li>
      <div className={ici ? 'rang ici' : 'rang'}>
        <a className="fichier" href={e.chemin ? ancreDocument(e.chemin) : '#documents'} aria-current={ici ? 'page' : undefined}>
          <Icone nom={typeIcone(e.nom, false)} /> {e.nom}
        </a>
        <span className="muted pas"> {taille(e.taille ?? 0)}</span>
      </div>
    </li>
  );
}

// Déclare au filtre commun le projet de chaque racine (le compte de chaque puce). Monté quand la liste est connue : avant,
// le contributeur n'existe pas (une liste vide ferait paraître des puces à zéro).
function ComptesRacines({ racines }: { racines: readonly RacineVue[] }) {
  const projets = useMemo(() => racines.map((r) => r.projet), [racines]);
  useComptesProjet('documents.racines', projets);
  return null;
}

export function Colonne({ recents, ouvert, replie, basculer }: { recents: Recent[]; ouvert: Ouvert | null; replie: boolean; basculer: () => void }) {
  const [racines, setRacines] = useState<RacineVue[] | null>(null);
  useEffect(() => {
    commande<RacineVue[]>('documents.racines').then(setRacines, () => setRacines([]));
  }, []);
  const projets = useProjets();
  const { actif, choix } = useFiltreProjet();
  const arbre = racines && grouperRacines(racines, projets, actif ? choix : TOUS);
  const comptes = racines && <ComptesRacines racines={racines} />;
  const bouton = (
    <button type="button" className="replier" aria-expanded={!replie} aria-label={replie ? 'déplier la colonne des documents' : 'replier la colonne des documents'} title={replie ? 'déplier la colonne' : 'replier la colonne'} onClick={basculer}>
      <Icone nom={replie ? 'deplier' : 'replier'} />
    </button>
  );
  if (replie) {
    return (
      <nav className="doc-colonne replie" aria-label="documents">
        {comptes}
        {bouton}
      </nav>
    );
  }
  return (
    <nav className="doc-colonne" aria-label="documents">
      {comptes}
      <div className="entete-colonne">{bouton}</div>
      {recents.length > 0 && (
        <section>
          <h3>Cités récemment</h3>
          <ul className="recents">
            {recents.map((r) => {
              const ici = ouvert?.chemin === r.chemin;
              return (
                <li key={r.chemin} className={ici ? 'ici' : undefined}>
                  <a href={ancreDocument(r.chemin)} title={r.chemin} aria-current={ici ? 'page' : undefined}>
                    <Icone nom={typeIcone(r.nom, false)} /> {r.nom}
                  </a>
                  <span className="muted pas">
                    {' '}
                    {dossierParent(r.chemin) && `${dossierParent(r.chemin)} · `}
                    <Heure a={r.ts} />
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section>
        <h3>Dossiers déclarés</h3>
        {racines === null || arbre === null ? (
          <p className="muted pas">…</p>
        ) : arbre.vide ? (
          <p className="muted pas">aucune racine pour ce projet</p>
        ) : (
          arbre.groupes.map((g) => (
            <Fragment key={g.id}>
              {actif && <h4>{g.nom}</h4>}
              {g.racines.map((r) => (
                <details key={r.indice} open={racines.length === 1 || ouvert?.racine === r.indice}>
                  <summary>
                    <a className="dossier" href={ancreDocument(r.chemin)}>
                      <Icone nom="dossier" /> {r.nom}
                    </a>
                  </summary>
                  <Dossier racine={r.indice} chemin={[]} profondeur={0} ouvert={ouvert} />
                </details>
              ))}
            </Fragment>
          ))
        )}
      </section>
    </nav>
  );
}
