// Aperçu réduit d'une planche : le même rendu que la vignette du fil du maire (modules/maire/web,
// `Vignette`), repris ici parce qu'un module n'importe rien d'un autre. Cadre isolé comme celui de
// l'onglet (sandbox sans allow-same-origin, adresse signée `planches.adresse`) ; l'adresse n'est
// demandée que quand la carte paraît à l'écran ; le cadre est inerte (ni clic, ni focus) et ses
// messages ne sont écoutés par personne. 768 × 480 px réduits au quart (planches.css).
import { useEffect, useRef, useState } from 'react';
import { commande } from '@gc-cockpit/coeur';
import { useThemeCoque } from './planche.tsx';

export function Apercu({ id, rev, titre }: { id: string; rev: number; titre: string }) {
  const boite = useRef<HTMLDivElement>(null);
  const [vue, setVue] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const th = useThemeCoque();
  useEffect(() => {
    const el = boite.current;
    if (!el || vue) return;
    const o = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) setVue(true);
    });
    o.observe(el);
    return () => o.disconnect();
  }, [vue]);
  useEffect(() => {
    if (!vue) return;
    let vivant = true;
    commande<{ adresse: string }>('planches.adresse', { id }).then(
      (r) => vivant && setSrc(`${r.adresse}&rev=${rev}${th}`),
      () => vivant && setSrc(null),
    );
    return () => {
      vivant = false;
    };
  }, [vue, id, rev, th]);
  return (
    <div className="galerie-apercu" ref={boite} aria-hidden="true">
      {src ? <iframe src={src} sandbox="allow-scripts" referrerPolicy="no-referrer" tabIndex={-1} title={`aperçu : ${titre}`} /> : null}
    </div>
  );
}
