// Documents servis par /cadre/ : HTML, PDF et Word, images. L'adresse est signée, de courte
// durée, et le cadre est sans `allow-same-origin` : le lecteur n'écoute AUCUN message de ses cadres. `sandbox=""` coupe
// les scripts (HTML par défaut, Word) ; `allow-scripts` seulement pour la visionneuse PDF (script de ce
// module, le PDF n'est que des données) et pour un HTML dont le user a explicitement allumé les scripts.
import { useEffect, useState } from 'react';
import { commande } from '@gc-cockpit/coeur';

import { sandbox, type Variante } from './sandbox.ts';

// L'adresse du document, redemandée quand l'id, la variante ou `rev` (recharger) change.
function useAdresse(id: string, variante: Variante, rev: number): string | null | undefined {
  const [r, setR] = useState<{ cle: string; a: string | null } | null>(null);
  const cle = `${id}/${variante}/${rev}`;
  useEffect(() => {
    let vivant = true;
    const theme = document.documentElement.dataset['theme'];
    const palette = document.documentElement.dataset['palette'];
    commande<{ adresse: string }>('documents.adresse', { id, variante, ...(theme ? { theme } : {}), ...(palette ? { palette } : {}) }).then(
      (x) => vivant && setR({ cle, a: x.adresse }),
      () => vivant && setR({ cle, a: null }),
    );
    return () => {
      vivant = false;
    };
  }, [id, variante, cle]);
  return r?.cle === cle ? r.a : undefined;
}

// `fragment` : `t<n>`, l'ancre d'un titre du Word (le sommaire de la page). Il change l'adresse du cadre, jamais son contenu ;
// valeur refusée si elle n'a pas cette forme.
export function CadreDocument({ id, variante, titre, rev, fragment }: { id: string; variante: Variante; titre: string; rev: number; fragment?: string | undefined }) {
  const src = useAdresse(id, variante, rev);
  if (src === undefined) return <p className="muted">ouverture…</p>;
  if (src === null) return <p className="doc-refus">Ce document n’est plus disponible : recharge-le.</p>;
  const ancre = fragment !== undefined && /^t\d{1,6}$/.test(fragment) ? `#${fragment}` : '';
  return <iframe className="doc-cadre" title={titre} src={`${src}${ancre}`} sandbox={sandbox(variante)} referrerPolicy="no-referrer" />;
}

export function ImageDocument({ id, nom, rev }: { id: string; nom: string; rev: number }) {
  const src = useAdresse(id, 'brut', rev);
  if (src === undefined) return <p className="muted">ouverture…</p>;
  if (src === null) return <p className="doc-refus">Cette image n’est plus disponible : recharge-la.</p>;
  return (
    <div className="doc-image">
      <img src={src} alt={nom} referrerPolicy="no-referrer" />
    </div>
  );
}
