// En-tête collé d'un document : fil d'Ariane (chaque segment ouvre la vue de son dossier), nom, type, taille, date, et les
// actions en petits boutons à icône (chacun nommé par un `aria-label`) : rendu / source, copier le chemin, copier le lien
// vers la ligne, recharger, fermer. La copie dit « copie impossible » quand le navigateur la refuse (copie.ts).
import { useEffect, useState } from 'react';
import { Heure } from '@gc-cockpit/coeur';
import { ancreDocument, taille } from './ancre.ts';
import { copier } from './copie.ts';
import { typeIcone } from './dossier.ts';
import { Ariane } from './dossier.tsx';
import { Icone, type NomIcone } from './icones.tsx';
import { aSource, type Doc } from './rendus.tsx';

const aller = (ancre: string) => {
  location.hash = ancre;
};

export function Entete({ d, source, basculer, recharger }: { d: Doc; source: boolean; basculer: () => void; recharger: () => void }) {
  const [retour, setRetour] = useState<string | null>(null);
  useEffect(() => {
    if (retour === null) return;
    const t = setTimeout(() => setRetour(null), 2000);
    return () => clearTimeout(t);
  }, [retour]);
  const copierTexte = async (texte: string) => setRetour((await copier(texte)) ? 'copié' : 'copie impossible');
  const lien = () => `${location.origin}${location.pathname}${location.search}${ancreDocument(d.chemin, d.ligne)}`;
  const action = (nom: NomIcone, libelle: string, onClick: () => void, pressed?: boolean) => (
    <button type="button" className="action" aria-label={libelle} title={libelle} aria-pressed={pressed} onClick={onClick}>
      <Icone nom={nom} />
    </button>
  );
  return (
    <header className="doc-entete">
      {d.fil && d.fil.length > 0 && <Ariane fil={d.fil} />}
      <div className="doc-barre">
        <div className="titre-doc">
          <Icone nom={typeIcone(d.nom, false)} /> <strong>{d.nom}</strong>
        </div>
        <div className="actions">
          {aSource(d.type) && action('source', source ? 'afficher le rendu' : 'afficher la source', basculer, source)}
          {action('copier', 'copier le chemin', () => void copierTexte(`${d.dossier}/${d.nom}`))}
          {action('lien', d.ligne ? 'copier le lien vers la ligne' : 'copier le lien', () => void copierTexte(lien()))}
          {action('recharger', 'recharger', recharger)}
          {action('fermer', 'fermer', () => aller('#documents'))}
          <span className="muted pas retour" role="status">
            {retour}
          </span>
        </div>
      </div>
      <p className="meta muted">
        {d.type} · {taille(d.taille)} · <Heure a={d.mtime} />
      </p>
    </header>
  );
}
