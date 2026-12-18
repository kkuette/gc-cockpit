// Onglet Documents : le lecteur à côté de la conversation du maire (onglet `fixe`). À gauche une colonne dépliée (documents
// cités récemment, arbre des dossiers), repliable ; au centre, selon l'ancre `#documents/<chemin>[:ligne]`, un document
// (en-tête collé, rendu) ou la vue d'un dossier. Lecture seule. La page n'ouvre rien d'elle-même : le serveur du module juge
// chaque chemin (`ouvrir`, puis `dossier`), sans jamais dire pourquoi il refuse.
import { useCallback, useEffect, useRef, useState } from 'react';
import { commande, useSujet, type OngletsModule } from '@gc-cockpit/coeur';
import { lireAncre } from './ancre.ts';
import { Colonne, type Ouvert, type Recent } from './colonne.tsx';
import { type Donnees, DossierPage } from './dossier.tsx';
import { Entete } from './entete.tsx';
import { ecrireRepli, lireRepli } from './repli.ts';
import { type Doc, ouvreEnSource, Rendre } from './rendus.tsx';
import './documents.css';

function useAncreDoc() {
  const [a, setA] = useState(() => lireAncre(location.hash));
  useEffect(() => {
    const f = () => setA(lireAncre(location.hash));
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return a;
}

type Cible = { genre: 'fichier'; doc: Doc } | { genre: 'dossier'; d: Donnees };
type Charge = { etat: 'attente' } | { etat: 'ok'; cible: Cible } | { etat: 'refus' } | { etat: 'erreur' };

// `ouvrir` d'abord (un fichier ne coûte qu'un appel), puis `dossier` s'il rend null ; « attente » tant que les deux n'ont pas
// répondu (jamais « pas ouvrable » un instant sur un dossier). Le résultat porte la clé de la demande : une réponse qui n'est
// plus celle du chemin affiché compte pour « attente ».
function useCible(chemin: string | undefined, rev: number): Charge {
  const cle = `${rev}\0${chemin ?? ''}`;
  const [r, setR] = useState<{ cle: string; c: Charge } | null>(null);
  useEffect(() => {
    if (!chemin) return;
    let vivant = true;
    commande<Doc | null>('documents.ouvrir', { chemin })
      .then(async (doc): Promise<Charge> => {
        if (doc) return { etat: 'ok', cible: { genre: 'fichier', doc } };
        const d = await commande<Donnees | null>('documents.dossier', { chemin });
        return d ? { etat: 'ok', cible: { genre: 'dossier', d } } : { etat: 'refus' };
      })
      .then(
        (c) => vivant && setR({ cle, c }),
        () => vivant && setR({ cle, c: { etat: 'erreur' } }),
      );
    return () => {
      vivant = false;
    };
  }, [chemin, rev, cle]);
  return r?.cle === cle ? r.c : { etat: 'attente' };
}

// `--haut` de la zone du document : le bord bas de la partie collée (barre de la coque + en-tête). Les titres, le sommaire
// et l'observateur de titre courant s'y calent ; sous 600 px l'en-tête n'a plus de boîte (`display: contents`) et seule la barre
// « nom et actions » est collée.
function useHaut(zone: React.RefObject<HTMLDivElement | null>, etat: string) {
  useEffect(() => {
    const z = zone.current;
    if (!z || typeof ResizeObserver === 'undefined') return;
    const mesurer = () => {
      const entete = z.querySelector<HTMLElement>('.doc-entete');
      const colle = entete && entete.offsetHeight > 0 && getComputedStyle(entete).position === 'sticky' ? entete : z.querySelector<HTMLElement>('.doc-barre');
      const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-h')) || 56;
      z.style.setProperty('--haut', `${bar + (colle?.offsetHeight ?? 0)}px`);
    };
    mesurer();
    const o = new ResizeObserver(mesurer);
    o.observe(z);
    o.observe(document.documentElement);
    return () => o.disconnect();
  }, [zone, etat]);
}

function Documents() {
  const a = useAncreDoc();
  const recents = useSujet<{ recents: Recent[] }>('documents.recents')?.recents ?? [];
  const [racines, setRacines] = useState<{ indice: number }[] | null>(null);
  const [rev, setRev] = useState(0);
  const [choix, setChoix] = useState<{ cle: string; source: boolean } | null>(null);
  const [replie, setReplie] = useState(() => lireRepli());
  const centre = useRef<HTMLDivElement>(null);
  useEffect(() => {
    commande<{ indice: number }[]>('documents.racines').then(setRacines, () => setRacines([]));
  }, []);
  const c = useCible(a?.chemin, rev);
  useHaut(centre, c.etat);
  const doc = c.etat === 'ok' && c.cible.genre === 'fichier' ? c.cible.doc : null;
  // Un document ouvert à une ligne s'ouvre en source, à cette ligne (tout type qui a la bascule « source ») ; sinon le rendu. Le choix du user prime, pour ce lien.
  const cleLien = `${a?.chemin}\0${a?.ligne}`;
  const parDefaut = doc !== null && ouvreEnSource(doc, a?.ligne);
  const source = choix?.cle === cleLien ? choix.source : parDefaut;
  const recharger = useCallback(() => setRev((r) => r + 1), []);
  const basculerRepli = () => {
    setReplie(!replie);
    ecrireRepli(!replie);
  };
  if (racines !== null && racines.length === 0) {
    return (
      <section className="documents inactif">
        <p>
          Lecteur inactif : aucun dossier déclaré. Déclare des dossiers dans la clé <code>documents.racines</code> de la config de l’instance.
        </p>
      </section>
    );
  }
  const ouvert: Ouvert | null =
    c.etat !== 'ok' ? null : c.cible.genre === 'fichier' ? { chemin: c.cible.doc.chemin, dossier: false, racine: c.cible.doc.racine ?? 0, fil: c.cible.doc.fil ?? [] } : { chemin: c.cible.d.chemin, dossier: true, racine: c.cible.d.racine, fil: c.cible.d.fil };
  return (
    <section className={replie ? 'documents colonne-repliee' : 'documents'}>
      <Colonne recents={recents} ouvert={ouvert} replie={replie} basculer={basculerRepli} />
      <div className="doc-centre" ref={centre}>
        {!a && <p className="muted">Choisis un document dans la liste, ou ouvre un chemin cité par le maire.</p>}
        {a && c.etat === 'attente' && <p className="muted">ouverture…</p>}
        {a && c.etat === 'refus' && <p className="doc-refus">Ce document n’est pas ouvrable ici.</p>}
        {a && c.etat === 'erreur' && <p className="doc-refus">Le lecteur n’a pas répondu.</p>}
        {a && c.etat === 'ok' && c.cible.genre === 'dossier' && <DossierPage key={c.cible.d.chemin} d={c.cible.d} />}
        {a && doc && (
          <>
            <Entete d={{ ...doc, ligne: a.ligne }} source={source} basculer={() => setChoix({ cle: cleLien, source: !source })} recharger={recharger} />
            <div className="doc-corps">
              <Rendre d={{ ...doc, ligne: a.ligne }} source={source} rev={rev} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}

export const onglets: OngletsModule = { documents: Documents };
