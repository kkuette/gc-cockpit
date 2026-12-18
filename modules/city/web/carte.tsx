// Carte de la vue Cartes de l'onglet City : titre, bloc de droite, état de la source qui l'alimente, corps.
// Partagée par index.tsx et orders.tsx.
import type { ReactNode } from 'react';
import { Heure, type EtatSource } from '@gc-cockpit/coeur';

export function Carte({ titre, droite, source, children }: { titre: string; droite?: ReactNode; source?: EtatSource; children: ReactNode }) {
  return (
    <section className="carte large">
      <h2>
        {titre}
        <span className="sp">
          {droite}
          {source?.a ? (
            <span className="vide">
              {' '}
              · données <Heure a={source.a} />
              {source.rafraichit ? ' · en rafraîchissement' : ''}
            </span>
          ) : null}
        </span>
      </h2>
      {source && source.etat !== 'ok' && source.erreur ? (
        <p className="down">
          ⚠ source injoignable : {source.erreur}
          {source.a ? ' — dernières données bonnes affichées' : ''}
        </p>
      ) : null}
      <div className="carte-corps">{children}</div>
    </section>
  );
}
