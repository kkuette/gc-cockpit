// La barre de gestes du terminal du maire (#110) : trois boutons, « Interrompre », « Passer en tâche de fond », « Revenir en arrière »,
// et eux seuls, dans cet ordre. Le serveur dit lesquels sont possibles à cet instant (`gestes` de `maire.etat`) ; un bouton que le
// serveur n'offre pas reste affiché, inactif (attribut natif `disabled`, que les lecteurs d'écran lisent « estompé »). Un clic envoie
// un NOM, jamais une touche : le serveur juge sur une capture de contrôle avant de taper quoi que ce soit.
// La barre ne pose aucun écouteur de touche (BR-26) : ni raccourci, ni détournement d'une combinaison du navigateur.
import { useEffect, useRef, useState } from 'react';
import { useCommandeMaire } from './choix.tsx';
import { commandeGeste, gestePossible, LIBELLES_GESTES, NOMS_GESTES, texteInterrompre, type NomGeste } from './fil.ts';

export const CONFIRMER_MS = 6000; // la confirmation d'« interrompre » retombe seule (celle de « Relancer », relance.tsx, la reprend)

const sansCode = (m: string) => m.replace(/^\d{3} /, '');

export function BarreGestes({ gestes, enFile }: { gestes?: unknown; enFile: number }) {
  const cmd = useCommandeMaire();
  const [enVol, setEnVol] = useState<NomGeste | null>(null); // un geste à la fois
  const [confirmer, setConfirmer] = useState(false); // « Interrompre » demande une confirmation légère
  const [erreur, setErreur] = useState<string | null>(null);
  const bouton = useRef<HTMLButtonElement>(null);
  const possible = (n: NomGeste) => gestePossible(gestes, n);
  // La confirmation retombe seule ; elle n'est montrée que tant que le serveur offre « interrompre » (le tour fini, elle disparaît).
  useEffect(() => {
    if (!confirmer) return;
    bouton.current?.focus();
    const r = setTimeout(() => setConfirmer(false), CONFIRMER_MS);
    return () => clearTimeout(r);
  }, [confirmer]);
  const envoyer = (nom: NomGeste) => {
    const { commande, args } = commandeGeste(nom);
    setEnVol(nom);
    setErreur(null);
    cmd(commande, args)
      .catch((e: unknown) => setErreur(e instanceof Error ? sansCode(e.message) : 'geste refusé'))
      .finally(() => {
        setEnVol(null);
        setConfirmer(false);
      });
  };
  return (
    <p className="interrompre" role="group" aria-label="gestes du terminal du maire">
      {NOMS_GESTES.map((nom) => (
        <button key={nom} type="button" className="ghost" disabled={enVol !== null || !possible(nom)} onClick={() => (nom === 'interrompre' ? setConfirmer(true) : envoyer(nom))}>
          {LIBELLES_GESTES[nom]}
        </button>
      ))}
      {confirmer && possible('interrompre') ? (
        <span role="group" aria-label="confirmer l’interruption">
          <span>{texteInterrompre(enFile)}</span>{' '}
          <button type="button" ref={bouton} disabled={enVol !== null} onClick={() => envoyer('interrompre')}>
            Confirmer
          </button>{' '}
          <button type="button" className="ghost" disabled={enVol !== null} onClick={() => setConfirmer(false)}>
            Annuler
          </button>
        </span>
      ) : null}
      {erreur ? (
        <span className="down" role="alert">
          ⚠ {erreur}
        </span>
      ) : null}
    </p>
  );
}

// « Interrompre » sur la bulle d'un message pris (#109, REQ-014) : le même geste que la barre, avec la même confirmation en deux temps
// (`CONFIRMER_MS`). Le serveur sait que le message a quitté la file et qu'un tour est en cours ; il ne sait PAS si ce tour est celui que le
// message a lancé (en file, un message rejoint le tour en cours) : le bouton interrompt le tour du maire, comme celui de la barre, et son
// nom accessible le dit. Rendu seulement quand le serveur offre `interrompre` ; aucun écouteur de touche, aucun raccourci.
export function InterrompreBulle({ gestes, enFile }: { gestes?: unknown; enFile: number }) {
  const cmd = useCommandeMaire();
  const [confirmer, setConfirmer] = useState(false);
  const [enVol, setEnVol] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const bouton = useRef<HTMLButtonElement>(null);
  const possible = gestePossible(gestes, 'interrompre');
  useEffect(() => {
    if (!confirmer) return;
    bouton.current?.focus();
    const r = setTimeout(() => setConfirmer(false), CONFIRMER_MS);
    return () => clearTimeout(r);
  }, [confirmer]);
  if (!possible && !erreur) return null;
  const envoyer = () => {
    const { commande, args } = commandeGeste('interrompre');
    setEnVol(true);
    setErreur(null);
    cmd(commande, args)
      .catch((e: unknown) => setErreur(e instanceof Error ? sansCode(e.message) : 'geste refusé'))
      .finally(() => {
        setEnVol(false);
        setConfirmer(false);
      });
  };
  return (
    <span className="actions" role="group" aria-label="geste sur le message pris">
      {possible ? (
        <button type="button" className="ghost" disabled={enVol} onClick={() => setConfirmer(true)} aria-label="interrompre le tour en cours du maire">
          {LIBELLES_GESTES.interrompre}
        </button>
      ) : null}
      {confirmer && possible ? (
        <span role="group" aria-label="confirmer l’interruption">
          <span>{texteInterrompre(enFile)}</span>{' '}
          <button type="button" ref={bouton} disabled={enVol} onClick={envoyer}>
            Confirmer
          </button>{' '}
          <button type="button" className="ghost" disabled={enVol} onClick={() => setConfirmer(false)}>
            Annuler
          </button>
        </span>
      ) : null}
      {erreur ? (
        <span className="down" role="alert">
          ⚠ {erreur}
        </span>
      ) : null}
    </span>
  );
}
