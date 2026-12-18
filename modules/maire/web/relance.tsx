// Le bouton « Relancer » de la page du maire (#116) : un geste d'un autre ordre que la barre de gestes (#110), qui agit DANS le terminal par
// des touches ; ici rien n'est tapé, la session repart par la seule route `kill` du superviseur. Un groupe à part, à l'écart de la barre.
// Le serveur dit si la relance est offerte (`relance` de `maire.etat`, omis au repos) ; un bouton non offert reste affiché, inactif
// (attribut natif `disabled`), avec son « pourquoi » en mots. Un clic demande une confirmation en deux clics qui retombe seule
// (`CONFIRMER_MS`, celle de la barre). La page n'envoie qu'un NOM de commande, jamais un identifiant : le serveur vise la session qu'il suit.
// Aucun écouteur de touche, aucun raccourci (comme la barre, BR-26). Rendu par `Chat` pour la page de l'onglet Maire seulement, jamais le panneau.
import { useEffect, useRef, useState } from 'react';
import { useCommandeMaire } from './choix.tsx';
import { avertissementsRelance, LIBELLE_RELANCE, NOM_RELANCE, prevenuPublie, relanceOfferte, relancePubliee, texteConfirmerRelance, texteEtatPrevenu, texteEtatRelance } from './fil.ts';
import { CONFIRMER_MS } from './gestes.tsx';

const sansCode = (m: string) => m.replace(/^\d{3} /, '');

export interface EtatRelanceMaire {
  sid: string | null;
  relance?: unknown;
  prevenu?: unknown; // #120 : où en est le message d'office au maire relancé (relu par `prevenuPublie`, fil.ts ; champ absent sans relance)
  question?: unknown;
  pending?: unknown;
  invite?: unknown;
  file?: { claude?: readonly unknown[] } | null;
}

// `decal` : horloge du serveur − horloge du navigateur (comme `Chat`) ; `travail` : un tour est en cours ; `envois` : messages en cours d'envoi ;
// `taches` : le nombre de tâches de fond que la page connaît déjà pour ce maire (`MaireVue.taches`, #120 ; jamais une nouvelle lecture).
export function RelanceMaire({ m, decal, travail, envois, taches }: { m: EtatRelanceMaire; decal: number; travail: boolean; envois: number; taches?: number }) {
  const cmd = useCommandeMaire();
  const [confirmer, setConfirmer] = useState(false);
  const [enVol, setEnVol] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [, relire] = useState(0);
  const bouton = useRef<HTMLButtonElement>(null);
  const maintenant = Date.now() / 1000 + decal; // eslint-disable-line react-hooks/purity
  const { offerte, pourquoi } = relanceOfferte(m, maintenant);
  const relance = relancePubliee(m.relance);
  const compte = relance?.offert_a !== undefined; // un délai court : le décompte se relit chaque seconde
  useEffect(() => {
    if (!compte) return;
    const r = setInterval(() => relire((n) => n + 1), 1000);
    return () => clearInterval(r);
  }, [compte]);
  // La confirmation retombe seule, et dès que le serveur cesse d'offrir la relance.
  if (confirmer && !offerte) setConfirmer(false); // le serveur n'offre plus la relance : la confirmation tombe aussitôt (réglage d'état au rendu)
  useEffect(() => {
    if (!confirmer) return;
    bouton.current?.focus();
    const r = setTimeout(() => setConfirmer(false), CONFIRMER_MS);
    return () => clearTimeout(r);
  }, [confirmer]);
  const envoyer = () => {
    setEnVol(true);
    setErreur(null);
    cmd('maire.relancer', {})
      .catch((e: unknown) => setErreur(e instanceof Error ? sansCode(e.message) : 'relance refusée'))
      .finally(() => {
        setEnVol(false);
        setConfirmer(false);
      });
  };
  const avertissements = confirmer && offerte ? avertissementsRelance(m, { travail, envois }) : [];
  const etat = texteEtatRelance(relance, maintenant) ?? pourquoi ?? '';
  const prevenu = texteEtatPrevenu(prevenuPublie(m.prevenu)) ?? '';
  return (
    <p className="relance" role="group" aria-label="relance du maire">
      <button type="button" disabled={enVol || !offerte} onClick={() => setConfirmer(true)} aria-label={NOM_RELANCE}>
        {LIBELLE_RELANCE}
      </button>
      {confirmer && offerte ? (
        <span role="group" aria-label="confirmer la relance">
          <span>{[texteConfirmerRelance(taches), ...avertissements.map((a) => `${a[0].toUpperCase()}${a.slice(1)}.`)].join(' ')}</span>{' '}
          <button type="button" ref={bouton} disabled={enVol} onClick={envoyer}>
            Confirmer
          </button>{' '}
          <button type="button" disabled={enVol} onClick={() => setConfirmer(false)}>
            Annuler
          </button>
        </span>
      ) : null}
      <span role="status">{etat}</span>
      {prevenu ? <span role="status">{prevenu}</span> : null}
      {erreur ? <span role="alert">⚠ {erreur}</span> : null}
    </p>
  );
}
