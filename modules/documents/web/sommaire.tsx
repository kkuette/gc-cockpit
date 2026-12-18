// Sommaire des titres (niveaux 1 à 3) d'un Markdown ou d'un Word : affiché s'il y en a au moins deux, titre courant
// surligné par un IntersectionObserver (absent : pas de surlignage, sans erreur). Il disparaît quand la zone du document
// fait moins de 900 px de large (container query de documents.css, sans JS). Un clic mène au titre.
import { type RefObject, useEffect, useState } from 'react';
import type { TitreSommaire } from './titres.ts';

export function Sommaire({ titres, courant, choisir }: { titres: readonly TitreSommaire[]; courant?: string | undefined; choisir: (cle: string) => void }) {
  if (titres.length < 2) return null;
  return (
    <nav className="doc-sommaire" aria-label="sommaire">
      <p className="t">Sommaire</p>
      <ul>
        {titres.map((t) => (
          <li key={t.cle} className={`n${t.niveau}`}>
            <button type="button" className={t.cle === courant ? 'ici' : undefined} aria-current={t.cle === courant ? 'location' : undefined} onClick={() => choisir(t.cle)}>
              {t.texte}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// L'indice du titre courant : le dernier titre dont le haut est passé au-dessus du bord bas de l'en-tête collé (`--haut` de la
// zone du document, posée par index.tsx), le premier tant qu'aucun n'y est passé. L'observateur ne sert qu'à être prévenu du
// franchissement de cette ligne (même après un saut de défilement) ; la position se relit alors dans le DOM. Sans
// IntersectionObserver : null, aucun surlignage, sans erreur.
export function useTitreCourant(elements: readonly Element[], zone: RefObject<Element | null>): number | null {
  const [courant, setCourant] = useState<number | null>(null);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || elements.length < 2) return;
    const haut = zone.current && typeof getComputedStyle === 'function' ? parseFloat(getComputedStyle(zone.current).getPropertyValue('--haut')) || 0 : 0;
    const io = new IntersectionObserver(
      () => {
        let i = 0;
        elements.forEach((el, k) => {
          if (el.getBoundingClientRect().top <= haut + 8) i = k;
        });
        setCourant(i);
      },
      { rootMargin: `-${Math.round(haut)}px 0px 0px 0px` },
    );
    for (const el of elements) io.observe(el);
    return () => io.disconnect();
  }, [elements, zone]);
  return courant;
}
