// Ce que l'hôte (`Chat`) fait des sorties du contrôleur du micro (gc-cockpit#135, étape 2), SANS React : la fabrique des `sorties` et le suivi de
// l'occupation. À part de `micro.tsx` pour que les essais la jouent sous node, sans rendu.
// Règle de fond : un texte reconnu part par `envoyer` de l'hôte, ou il est rendu au champ avec sa raison ; il n'est jamais perdu. La fabrique ne garde
// AUCUN état de l'hôte : elle le lit par `lire()` à chaque sortie (une référence tenue à jour à chaque rendu), jamais par une fermeture prise au
// clic : une question ouverte, une invite ou un appel fermé APRÈS le clic doivent refuser l'envoi suivant (C-2 de la revue du plan).
import type { Commande } from './envois.ts';
import { apercuSaisie } from './fil.ts';
import type { Micro, SortiesMicro } from './micro-etat.ts';

export interface HoteMicro {
  enAppel: boolean;
  refus(): string | null; // pourquoi rien ne doit partir maintenant (question, invite, approbation, téléversement en cours), `null` sinon
  ajouter(texte: string): void; // à la fin du champ, jamais en l'écrasant
  envoyer(texte: string, finParole: number): void; // l'envoi du champ, `envoyer` d'`index.tsx`
  dire(raison: string): void; // la zone d'erreur de la saisie
}

export const RAISON_APPEL_FERME = 'l’appel est fermé : le texte reconnu est dans le champ';
export const RAISON_COMMANDE = 'une commande ne part pas à la voix : le texte reconnu est dans le champ';

// « Le maire parle » et « un envoi est en vol » suspendent l'écoute ; elle ne reprend que quand les deux sont finis.
// Un `Micro` par onglet, une `Occupation` par `Chat` : `fermer()` la détache du micro (démontage, changement de maire) et relâche ce qu'elle tenait ;
// fermée, elle n'agit plus : une fin d'envoi tardive ne doit pas lever la suspension posée par la voix d'un autre maire. `ouvrir()` la rattache : le
// même `Chat` qui remonte (effets rejoués au montage par le mode strict de React) retrouve une occupation qui suspend, jamais une occupation morte.
export interface Occupation {
  parle(oui: boolean): void;
  envoi(oui: boolean): void;
  ouvrir(): void;
  fermer(): void;
}
export function occupation(micro: Pick<Micro, 'occupe'>): Occupation {
  const porteur = {};
  let parle = false;
  let envoi = false;
  let ferme = false;
  return {
    parle(oui) {
      if (ferme) return;
      parle = oui;
      micro.occupe(parle || envoi, porteur);
    },
    envoi(oui) {
      if (ferme) return;
      envoi = oui;
      micro.occupe(parle || envoi, porteur);
    },
    ouvrir() {
      ferme = false; // `parle` et `envoi` sont faux depuis `fermer()` : l'effet qui suit redit « le maire parle »
    },
    fermer() {
      if (ferme) return;
      ferme = true;
      if (parle || envoi) micro.occupe(false, porteur); // relâche ce que cette occupation tenait, sans toucher aux autres porteurs
      parle = false;
      envoi = false;
    },
  };
}

export function creerSorties(lire: () => HoteMicro, occ: Occupation): SortiesMicro {
  return {
    ajouter: (texte) => lire().ajouter(texte),
    envoyer(texte, finParole) {
      const h = lire();
      const raison = !h.enAppel ? RAISON_APPEL_FERME : (h.refus() ?? (apercuSaisie(texte).mode !== null ? RAISON_COMMANDE : null));
      if (raison !== null) {
        h.ajouter(texte);
        h.dire(raison);
        occ.envoi(false); // l'envoi n'aura pas lieu : l'écoute n'a plus à l'attendre
        return;
      }
      occ.envoi(true);
      h.envoyer(texte, finParole);
    },
  };
}

// La fin de la commande d'envoi d'un tour parlé, réussie, rejetée ou levée tout de suite, lève la suspension de l'écoute : sans elle l'écoute resterait
// suspendue pour toujours après un envoi.
export const suivreEnvoi = (cmd: Commande, occ: Occupation): Commande => (nom, args) => new Promise<unknown>((ok) => ok(cmd(nom, args))).finally(() => occ.envoi(false));
