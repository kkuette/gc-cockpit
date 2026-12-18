// Le suivi des livraisons « remises » (gc-cockpit#106, D-9) : rend `null`, lit `maire.etat.livraisons` de chaque maire dont un envoi
// remis attend son issue, et la donne au magasin d'envois (`issues`). Depuis #109 il lit aussi `maire.etat.positions` (où est le message :
// collé, en file chez le maire, pris) pour chaque maire dont une bulle porte un `suivi` : la position d'un message livré continue d'arriver.
// Rien n'est rendu au repos (aucune bulle « remis » ni « issue inconnue ») : l'onglet au repos reste identique aux références. Le
// résultat s'écrit chez la clé du clic, quel que soit le maire affiché.
import { useEffect, useSyncExternalStore } from 'react';
import { ContexteMaire, useSujetMaire } from './choix.tsx';
import { envois, LIBELLE_BULLE, libelleBulle, NOM_POSITION, NOM_REMIS, type Bulle, type Livraison, type PositionPubliee } from './envois.ts';

function SuiviMaire({ cle }: { cle: string }) {
  const etat = useSujetMaire<{ livraisons?: Livraison[]; positions?: PositionPubliee[] }>('maire.etat');
  const livraisons = etat?.livraisons;
  const positions = etat?.positions;
  useEffect(() => {
    envois.issues(cle, livraisons); // ne notifie que si une issue s'applique
    envois.positions(cle, positions); // ne notifie que si une position change (après les issues : `livre` passe la bulle à « reçu ✓ » d'abord)
  }, [cle, livraisons, positions]);
  return null;
}

export function SuiviLivraisons() {
  const cles = useSyncExternalStore(envois.abonner, envois.observes, envois.observes);
  if (!cles.size) return null;
  return (
    <>
      {[...cles].map((cle) => (
        <ContexteMaire.Provider key={cle} value={cle || null}>
          <SuiviMaire cle={cle} />
        </ContexteMaire.Provider>
      ))}
    </>
  );
}

// L'état d'une bulle, en mots. La position que dit le serveur (#109) l'emporte ; sinon « remis » porte un nom accessible qui ne dit que
// ce que l'on sait : la livraison est lancée, pas acceptée. Les mots ne changent jamais avec la couleur seule.
export function EtatBulleTexte({ bulle }: { bulle: Pick<Bulle, 'etat' | 'ou'> }) {
  if (bulle.ou)
    return (
      <span role="img" aria-label={NOM_POSITION[bulle.ou]}>
        {libelleBulle(bulle)}
      </span>
    );
  if (bulle.etat === 'remis')
    return (
      <span role="img" aria-label={NOM_REMIS}>
        {LIBELLE_BULLE.remis}
      </span>
    );
  return <>{LIBELLE_BULLE[bulle.etat]}</>;
}
