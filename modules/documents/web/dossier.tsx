// Vue de dossier au centre : fil d'Ariane cliquable, nombre d'entrées, filtre par nom, tableau Nom / Taille / Modifié
// (dossiers d'abord, tri d'un clic par colonne, `aria-sort`), puis le README du dossier rendu sous la liste. Tri et
// filtre se font ici, sur les entrées déjà reçues (500 au plus). Tout est rendu en nœuds React.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { commande, Markdown } from '@gc-cockpit/coeur';
import { ancreDocument, taille } from './ancre.ts';
import { chercherReadme, type Cle, dateCourte, type Entree, filtrer, type Sens, trier, typeIcone } from './dossier.ts';
import { Icone } from './icones.tsx';

export interface Donnees {
  chemin: string;
  nom: string;
  racine: number;
  fil: { nom: string; chemin: string }[];
  entrees: Entree[];
  total: number;
  coupe: boolean;
}

// Racine › … › dossier. Chaque segment ouvre la vue de son dossier ; `courant` : le dernier est l'endroit où l'on est.
export function Ariane({ fil, courant }: { fil: readonly { nom: string; chemin: string }[]; courant?: boolean }) {
  return (
    <nav className="ariane" aria-label="chemin">
      {fil.map((x, i) => (
        <Fragment key={x.chemin}>
          {i > 0 && (
            <span className="sep" aria-hidden="true">
              ›
            </span>
          )}
          {courant && i === fil.length - 1 ? (
            <span aria-current="page">{x.nom}</span>
          ) : (
            <a href={ancreDocument(x.chemin)}>{x.nom}</a>
          )}
        </Fragment>
      ))}
    </nav>
  );
}

const COLONNES: { cle: Cle; titre: string; classe: string }[] = [
  { cle: 'nom', titre: 'Nom', classe: 'nom' },
  { cle: 'taille', titre: 'Taille', classe: 'num' },
  { cle: 'mtime', titre: 'Modifié', classe: 'date' },
];

export function VueDossier({ d, readme }: { d: Donnees; readme?: { nom: string; texte: string } | null | undefined }) {
  const [cle, setCle] = useState<Cle>('nom');
  const [sens, setSens] = useState<Sens>('asc');
  const [q, setQ] = useState('');
  const lignes = useMemo(() => trier(filtrer(d.entrees, q), cle, sens), [d.entrees, q, cle, sens]);
  const trierPar = (c: Cle) => {
    if (c === cle) setSens(sens === 'asc' ? 'desc' : 'asc');
    else {
      setCle(c);
      setSens(c === 'mtime' ? 'desc' : 'asc'); // une date : la plus récente d'abord
    }
  };
  return (
    <section className="doc-dossier" aria-label={`dossier ${d.nom}`}>
      <header className="doc-dossier-tete">
        <Ariane fil={d.fil} courant />
        <div className="barre">
          <span className="muted">{d.coupe ? `${d.entrees.length} premières entrées sur ${d.total}` : `${d.total} ${d.total > 1 ? 'entrées' : 'entrée'}`}</span>
          <input type="search" className="filtre" aria-label="filtrer par nom" placeholder="filtrer par nom" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </header>
      <div className="defile-liste">
        <table className="liste">
          <thead>
            <tr>
              {COLONNES.map((c) => (
                <th key={c.cle} scope="col" className={c.classe} aria-sort={c.cle === cle ? (sens === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" className="tri" onClick={() => trierPar(c.cle)}>
                    {c.titre}
                    <span aria-hidden="true">{c.cle === cle ? (sens === 'asc' ? ' ▴' : ' ▾') : ''}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lignes.map((e) => (
              <tr key={e.nom} className={e.dossier ? 'dos' : undefined}>
                <td className="nom">
                  {e.chemin ? (
                    <a href={ancreDocument(e.chemin)}>
                      <Icone nom={typeIcone(e.nom, e.dossier)} /> {e.nom}
                    </a>
                  ) : (
                    <span>
                      <Icone nom={typeIcone(e.nom, e.dossier)} /> {e.nom}
                    </span>
                  )}
                </td>
                <td className="num">{e.dossier ? '—' : taille(e.taille ?? 0)}</td>
                <td className="date">{dateCourte(e.mtime)}</td>
              </tr>
            ))}
            {lignes.length === 0 && (
              <tr>
                <td colSpan={3} className="muted aucune">
                  {d.entrees.length === 0 ? 'dossier vide' : 'aucune entrée ne correspond au filtre'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {readme && (
        <section className="readme" aria-label={`lisez-moi : ${readme.nom}`}>
          <div className="tete">{readme.nom}</div>
          <div className="corps">
            <Markdown texte={readme.texte} />
          </div>
        </section>
      )}
    </section>
  );
}

// Le dossier et son README (`README.md`, sinon `home.md`, sinon `index.md`), lu par `ouvrir` : mêmes refus, mêmes bornes.
export function DossierPage({ d }: { d: Donnees }) {
  const r = chercherReadme(d.entrees);
  const chemin = r?.chemin;
  const [lu, setLu] = useState<{ chemin: string; texte: string | null } | null>(null);
  useEffect(() => {
    if (!chemin) return;
    let vivant = true;
    commande<{ texte?: string } | null>('documents.ouvrir', { chemin }).then(
      (x) => vivant && setLu({ chemin, texte: typeof x?.texte === 'string' ? x.texte : null }),
      () => vivant && setLu({ chemin, texte: null }),
    );
    return () => {
      vivant = false;
    };
  }, [chemin]);
  const texte = lu !== null && lu.chemin === chemin ? lu.texte : null;
  return <VueDossier d={d} readme={r && texte !== null ? { nom: r.nom, texte } : null} />;
}
