// Régulateur de publication (#101, WI-3, BR-014) : pur, sans horloge ni minuterie propres (injectées, donc testables avec une horloge
// factice). Il décide QUAND une valeur candidate de `maire.maires` part, jamais ce qu'elle contient.
//
// Règles, dans cet ordre :
//  1. une valeur identique (JSON) à la dernière publiée ne part pas (dédup, comme avant #101), et annule toute valeur en attente ;
//  2. la première valeur proposée part tout de suite ;
//  3. si l'ensemble des maires qui attendent une réponse a changé depuis la dernière publication, la valeur part tout de suite
//     (BR-014 : l'attente reste publiée sans retard perceptible) ;
//  4. sinon elle part tout de suite si la dernière publication date d'au moins `delai` ms ; sinon elle est gardée (la dernière
//     proposée remplace la précédente) et une minuterie, une seule, la publie quand le délai est écoulé.
// `arreter()` efface la minuterie et jette la valeur en attente : plus rien ne part ensuite.

export interface OptionsRegulateur<T> {
  publier: (valeur: T) => void;
  maintenant: () => number; // ms
  planifier: (fn: () => void, ms: number) => unknown; // une minuterie ; le retour sert seulement à `annuler`
  annuler: (minuterie: unknown) => void;
  delai?: number; // ms entre deux publications ordinaires (1 000 par défaut, OQ-008)
}

export interface Regulateur<T> {
  // `attente` : clé stable de l'ensemble des maires qui attendent (deux ensembles égaux donnent la même clé).
  proposer(valeur: T, attente: string): void;
  arreter(): void;
}

export const DELAI_PUBLICATION_MS = 1000;

export function creerRegulateur<T>(o: OptionsRegulateur<T>): Regulateur<T> {
  const delai = o.delai ?? DELAI_PUBLICATION_MS;
  let jsonPublie: string | undefined; // dernier JSON publié
  let attentePubliee = '';
  let instantPublie = 0;
  let enAttente: { valeur: T; json: string; attente: string } | undefined; // dernière valeur gardée
  let minuterie: unknown;
  let arrete = false;

  const effacerMinuterie = () => {
    if (minuterie !== undefined) o.annuler(minuterie);
    minuterie = undefined;
  };
  const partir = (valeur: T, json: string, attente: string) => {
    effacerMinuterie();
    enAttente = undefined;
    jsonPublie = json;
    attentePubliee = attente;
    instantPublie = o.maintenant();
    o.publier(valeur);
  };

  return {
    proposer(valeur, attente) {
      if (arrete) return;
      const json = JSON.stringify(valeur);
      if (json === jsonPublie) {
        // revenue à la valeur déjà publiée : celle qui attendait est périmée
        effacerMinuterie();
        enAttente = undefined;
        return;
      }
      const ecoule = o.maintenant() - instantPublie;
      if (jsonPublie === undefined || attente !== attentePubliee || ecoule >= delai) {
        partir(valeur, json, attente);
        return;
      }
      enAttente = { valeur, json, attente };
      if (minuterie === undefined) {
        minuterie = o.planifier(() => {
          minuterie = undefined;
          const a = enAttente;
          if (!arrete && a && a.json !== jsonPublie) partir(a.valeur, a.json, a.attente);
          else enAttente = undefined;
        }, Math.max(0, delai - ecoule));
      }
    },
    arreter() {
      arrete = true;
      effacerMinuterie();
      enAttente = undefined;
    },
  };
}
