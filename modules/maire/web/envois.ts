// L'état des envois de l'onglet Maire, par maire, hors des composants (gc-cockpit#105), sans React ni cœur.
// `Chat` est démonté à chaque changement de maire ou d'onglet : tout ce qui suivait la réponse d'un envoi (bulle « reçu ✓ »,
// erreur, texte à rendre, minuteries) agissait alors sur un composant mort. Ici, c'est le magasin qui lance la commande,
// UNE fois par clic, avec la commande du maire du clic, et qui écrit le résultat chez ce maire et nulle part ailleurs.
// Rien n'est renvoyé de soi-même : ni lecture, ni remontage, ni remise du texte dans le brouillon ne déclenche une commande.
// « Remis » (#106) : le serveur répond dès que les gardes sont passées et que la livraison est lancée ; l'issue (livrée, échouée) vient
// ensuite par `issues()`, que lit `suivi.tsx`. « Remis » ne veut PAS dire « Gas City a accepté » : un refus rapide arrive après lui et
// se montre comme un échec (texte rendu au brouillon). Une bulle sans issue ne devient jamais un échec : elle dit « issue inconnue » et
// reste suivie tant qu'elle existe.
// La clé est l'identité du maire (`identite ?? ''`, comme `pieces.ts`) ; le brouillon de texte suit la grammaire de clés de
// `roster.ts` (`cleBrouillon`), sans clé de stockage nouvelle. L'état est en mémoire : un rechargement de la page le vide.
import { ecrireBrouillon, lireBrouillon, versBrouillon, type Tour } from './fil.ts';
import { echec, envoyees, type Puce } from './pieces.ts';
import { cleBrouillon } from './roster.ts';

export type EtatBulle = 'envoi…' | 'remis' | 'issue inconnue' | 'reçu ✓';
export type EtatReponse = 'envoi…' | '✓ envoyé';
// Où est le message, d'après le serveur (#109, `maire.etat.positions`) : quatre mots, jamais plus avancé que ce que le serveur a établi.
export type MotPosition = 'collé' | 'en file' | 'pris' | 'issue inconnue';
export const MOTS_POSITION: readonly MotPosition[] = ['collé', 'en file', 'pris', 'issue inconnue'];
export interface Bulle {
  id: number;
  text: string;
  apres: number; // rang du dernier tour du fil au moment du clic
  etat: EtatBulle;
  pieces?: { nom: string; taille: number }[]; // pièces jointes : la bulle optimiste les nomme
  suivi?: string; // l'identifiant tiré au clic (#109) : la clé des positions que le serveur publie
  ou?: MotPosition; // où est le message d'après le serveur ; absent tant qu'il ne le sait pas (aucun bouton alors)
  element?: string; // l'identifiant de l'élément de la file de Claude Code (déjà publié dans `file.claude`) quand `ou` vaut `en file`
}
export interface EntreeEnvois {
  bulles: readonly Bulle[];
  reponse: EtatReponse | null; // `act` : réponse à une question ou à une approbation
  erreur: string | null; // texte du serveur, tel quel, jusqu'au prochain résultat d'envoi de ce maire
  aRendre: string | null; // texte d'un envoi échoué, pas encore rentré dans le brouillon
  nonRevu: boolean; // un échec est arrivé quand aucune conversation de ce maire n'était montée
}
// Ce que la page lit de `maire.etat.livraisons` (omis côté serveur quand il est vide).
export interface Livraison {
  id: string;
  etat: 'livre' | 'echec';
  erreur?: string;
}
// Le libellé de la bulle, en mots (jamais un signe seul) ; « remis » a en plus un nom accessible (C-3 : ce que l'on sait, pas plus).
export const LIBELLE_BULLE: Record<EtatBulle, string> = {
  'envoi…': 'envoi…',
  remis: 'remis',
  'issue inconnue': 'remis, issue inconnue : vérifie le terminal du maire',
  'reçu ✓': 'reçu ✓',
};
export const NOM_REMIS = 'remis, livraison en cours';
// Le libellé d'une position, en mots, et son nom accessible : ce que l'on sait, pas plus.
export const LIBELLE_POSITION: Record<MotPosition, string> = {
  collé: 'collé',
  'en file': 'en file chez le maire',
  pris: 'pris',
  'issue inconnue': LIBELLE_BULLE['issue inconnue'],
};
export const NOM_POSITION: Record<MotPosition, string> = {
  collé: 'collé dans la saisie du maire, en attente d’Entrée',
  'en file': 'en file chez le maire : il le prendra au prochain outil',
  pris: 'pris par le maire',
  'issue inconnue': LIBELLE_BULLE['issue inconnue'],
};
// Ce que la page lit de `maire.etat.positions` (omis côté serveur quand rien n'est publiable).
export interface PositionPubliee {
  id: string;
  ou: MotPosition;
  element?: string;
}
// Le libellé de la bulle : la position quand le serveur la dit, sinon l'état d'avant (#105, #106).
export const libelleBulle = (b: Pick<Bulle, 'etat' | 'ou'>): string => (b.ou ? LIBELLE_POSITION[b.ou] : LIBELLE_BULLE[b.etat]);
export const ENTREE_VIDE: EntreeEnvois = Object.freeze({ bulles: Object.freeze([]) as readonly Bulle[], reponse: null, erreur: null, aRendre: null, nonRevu: false });

export type Commande = (nom: string, args?: unknown) => Promise<unknown>;
type Stockage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export interface Dependances {
  minuterie: (f: () => void, ms: number) => void;
  stockage: () => Stockage | undefined;
  pieces: { envoyees: (lot: Puce[]) => void; echec: (lot: Puce[], message: string) => void };
  suivi: () => string; // identifiant d'un envoi (8 caractères hexadécimaux), tiré au clic
}
// Un envoi remis dont l'issue n'est pas connue : de quoi l'appliquer, tant qu'il est suivi.
interface Suivi {
  cle: string;
  bulle: number; // id de la bulle, 0 sans bulle
  lot: Puce[];
  texte: string; // rendu au brouillon si l'issue est un échec ; vide quand le message est revenu par le fil (ou la file annulée)
}
export interface OptionsEnvoi {
  cmd: Commande; // celle du maire du clic (`useCommandeMaire`, prise au clic)
  texte: string;
  lot: Puce[]; // pièces figées par l'appelant ; vide sans pièces
  bulle: boolean; // faux pour une commande qui partira plus tard (`partiraEnFile`) ou une commande complétée
  apres: number;
  args: unknown; // arguments de `maire.envoyer`
  remis?: () => void; // #121 : appelé une fois à la réponse `remis` (mesure du mode appel) ; absent hors mode appel
  refuse?: () => void; // #121 : appelé si l'envoi échoue ou reste en file avant toute remise (ce n'est pas une mesure)
}
export interface OptionsReponse {
  cmd: Commande;
  nom: string;
  args: unknown;
}

export const DELAI_RECU_MS = 60000; // « reçu ✓ » cède la place au message ; sinon il disparaît au bout de 60 s
export const DELAI_ENVOYE_MS = 3000; // « ✓ envoyé » (act)
// Borne du suivi d'une livraison « remise » (#106) : sans issue au-delà, la bulle dit « issue inconnue », jamais un échec. Elle est au-dessus
// du pire cas d'une file pleine du serveur ((MAX_EN_ATTENTE + 1) × (CAPTURE_MS + SUBMIT_MS) = 120 s) et sous `GARDE_ISSUE_MS` (180 s) :
// `bornes.test.ts` garde cet ordre. Une bulle « issue inconnue » reste suivie (C-1) : une issue tardive l'applique encore.
export const BORNE_SUIVI_MS = 150_000;
export const MOTIF_SUIVI = /^[0-9a-f]{8}$/;
const suiviAleatoire = (): string => {
  const v = new Uint32Array(1);
  crypto.getRandomValues(v);
  return v[0].toString(16).padStart(8, '0');
};

// F-1 : `Chat` lit son brouillon au rendu (`lu`) ; un échec peut l'écrire au stockage avant que la conversation soit comptée montée
// (`versionBrouillon` a bougé). Au montage, la saisie `courante` prend alors ce que le stockage porte (`relu`, qui contient `lu` et le
// texte rendu) si elle n'a pas bougé ; si elle a bougé, le texte relu s'ajoute à la suite, sans doublon. Sans écriture, rien ne change.
export const rattraper = (courant: string, lu: string, relu: string): string => {
  if (courant === relu) return courant;
  if (courant === lu) return relu;
  const base = lu.replace(/\s+$/, '');
  const ajout = (relu.startsWith(base) ? relu.slice(base.length) : relu).trim();
  return !ajout || courant.includes(ajout) ? courant : versBrouillon(courant, ajout);
};

export const ecraser = (s: string) => (s || '').replace(/\s+/g, ' ').trim();
// Une bulle optimiste s'efface quand son message revient par le fil. Sans texte (pièces seules), le message revient avec la
// ligne de sa première pièce.
export const bulleRevenue = (b: Bulle, tours: readonly Tour[]): boolean =>
  tours.some((t) => t.n > b.apres && t.role === 'user' && !t.tool && ecraser(t.text).includes(ecraser(b.text || `[Pièce jointe : ${b.pieces?.[0]?.nom ?? ''}`)));

const stockageNavigateur = (): Stockage | undefined => {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
};
const parDefaut: Dependances = { minuterie: (f, ms) => void setTimeout(f, ms), stockage: stockageNavigateur, pieces: { envoyees, echec }, suivi: suiviAleatoire };

const vide = (e: EntreeEnvois) => !e.bulles.length && e.reponse === null && e.erreur === null && e.aRendre === null && !e.nonRevu;
const rejet = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function creerEnvois(deps: Partial<Dependances> = {}) {
  const d: Dependances = { ...parDefaut, ...deps };
  const entrees = new Map<string, EntreeEnvois>();
  const montes = new Map<string, number>(); // conversations montées par maire (le panneau et la page ne le sont jamais ensemble, mais la course d'un changement d'onglet reste possible)
  const abonnes = new Set<() => void>();
  let compteur = 0;
  let serie = 0; // « ✓ envoyé » : la minuterie d'une réponse ne vide pas celle d'une réponse plus récente
  const vers = new Map<string, number>();
  let ensemble: ReadonlySet<string> = new Set();
  const suivis = new Map<string, Suivi>(); // envois remis dont l'issue n'est pas arrivée, par `suivi`
  let enSuiviEns: ReadonlySet<string> = new Set();
  let observesEns: ReadonlySet<string> = new Set(); // les maires dont la page lit `livraisons` et `positions` : un envoi suivi, ou une bulle qui porte un `suivi`
  const versions = new Map<string, number>(); // écritures directes d'un texte rendu au stockage, par maire (F-1)

  const notifier = () => {
    for (const f of [...abonnes]) f();
  };
  const lire = (cle: string): EntreeEnvois => entrees.get(cle) ?? ENTREE_VIDE;
  // Remplace l'entrée (nouvelle identité) ; une entrée vide est retirée (D-9). Ne notifie que si quelque chose a changé.
  const poser = (cle: string, modif: Partial<EntreeEnvois>): boolean => {
    const avant = lire(cle);
    const apres: EntreeEnvois = { ...avant, ...modif };
    if ((Object.keys(modif) as (keyof EntreeEnvois)[]).every((k) => apres[k] === avant[k])) return false;
    if (vide(apres)) entrees.delete(cle);
    else entrees.set(cle, apres);
    publierObserves();
    notifier();
    return true;
  };
  const sansBulle = (cle: string, id: number) => {
    const b = lire(cle).bulles;
    if (b.some((x) => x.id === id)) poser(cle, { bulles: b.filter((x) => x.id !== id) });
  };
  const changerBulle = (cle: string, id: number, etat: EtatBulle) => {
    const b = lire(cle).bulles;
    if (b.some((x) => x.id === id && x.etat !== etat)) poser(cle, { bulles: b.map((x) => (x.id === id ? { ...x, etat } : x)) });
  };
  // Des bulles quittent la liste (le message est revenu par le fil, ou la file est annulée) : si l'envoi est encore suivi, son texte ne
  // reviendra pas au brouillon (il est dans le fil, ou le user l'a retiré) ; l'issue règle encore les pièces et dit l'erreur.
  const bullesParties = (cle: string, partis: readonly Bulle[]) => {
    for (const b of partis) for (const sv of suivis.values()) if (sv.cle === cle && sv.bulle === b.id) sv.texte = '';
  };
  // Recalcule l'ensemble des maires suivis (le même objet tant qu'il ne change pas) ; vrai s'il a changé.
  const publierSuivis = (): boolean => {
    const cles = [...new Set([...suivis.values()].map((x) => x.cle))];
    const obs = publierObserves();
    if (cles.length === enSuiviEns.size && cles.every((c) => enSuiviEns.has(c))) return obs;
    enSuiviEns = new Set(cles);
    return true;
  };
  function publierObserves(): boolean {
    const cles = new Set([...suivis.values()].map((x) => x.cle));
    for (const [cle, e] of entrees) if (e.bulles.some((b) => b.suivi !== undefined)) cles.add(cle);
    if (cles.size === observesEns.size && [...cles].every((c) => observesEns.has(c))) return false;
    observesEns = cles;
    return true;
  }
  const clore = (suivi: string) => {
    if (suivis.delete(suivi) && publierSuivis()) notifier();
  };
  const nbMontes = (cle: string) => montes.get(cle) ?? 0;

  // Le texte d'un envoi échoué : en attente chez ce maire, puis dans son brouillon. Conversation montée : l'effet de `Chat`
  // le prend (`prendre`). Sinon : écrit tout de suite dans le stockage, par ajout, et relu ; refusé, il reste en attente.
  const rendre = (cle: string, texte: string): Partial<EntreeEnvois> => {
    const attente = lire(cle).aRendre;
    const aRendre = attente ? versBrouillon(attente, texte) : texte;
    if (nbMontes(cle) > 0) return { aRendre };
    const s = d.stockage();
    const k = cleBrouillon(cle === '' ? null : cle); // `cleBrouillon('')` rendrait `<base>:` : le maire d'origine passe par null
    const voulu = versBrouillon(lireBrouillon(s, k), aRendre);
    ecrireBrouillon(s, voulu, k);
    versions.set(cle, (versions.get(cle) ?? 0) + 1);
    return { aRendre: lireBrouillon(s, k) === voulu ? null : aRendre };
  };

  // Un échec : l'erreur reste chez ce maire ; « non revu » seulement si personne ne regarde sa conversation.
  const echoue = (cle: string, message: string, modif: Partial<EntreeEnvois> = {}, texte = '') => {
    poser(cle, { ...modif, ...(texte ? rendre(cle, texte) : {}), erreur: message, nonRevu: lire(cle).nonRevu || nbMontes(cle) === 0 });
  };

  // `cmd` est appelé ici, une fois ; une faute levée tout de suite vaut un rejet.
  const lancer = (cmd: Commande, nom: string, args: unknown): Promise<unknown> => {
    try {
      return Promise.resolve(cmd(nom, args));
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
  };

  return {
    lire,
    taille: () => entrees.size + montes.size + suivis.size,
    abonner(f: () => void): () => void {
      abonnes.add(f);
      return () => void abonnes.delete(f);
    },
    // Les maires dont un envoi a échoué sans qu'on y soit revenu : le même ensemble tant que rien ne change (colonne).
    echecs(): ReadonlySet<string> {
      const cles = [...entrees].filter(([, e]) => e.nonRevu).map(([c]) => c);
      if (cles.length !== ensemble.size || cles.some((c) => !ensemble.has(c))) ensemble = new Set(cles);
      return ensemble;
    },

    // Les maires dont un envoi remis attend son issue (bulle « remis » ou « issue inconnue ») : le même ensemble tant que rien ne change.
    enSuivi(): ReadonlySet<string> {
      return enSuiviEns;
    },
    // Les maires dont la page lit `livraisons` et `positions` (#109) : ceux de `enSuivi`, plus ceux dont une bulle porte encore un `suivi`
    // (la position d'un message livré continue d'arriver : « en file », « pris »). Le même ensemble tant que rien ne change.
    observes(): ReadonlySet<string> {
      return observesEns;
    },
    // Le compteur des écritures directes d'un texte rendu au stockage pour ce maire (F-1 : `Chat` le compare à celui de sa lecture).
    versionBrouillon: (cle: string): number => versions.get(cle) ?? 0,

    // Envoi d'un message (maire.envoyer). La bulle paraît aussitôt ; le résultat s'écrit chez `cle`, quel que soit le maire affiché.
    // Un `suivi` part avec la commande : le serveur répond « remis » dès l'accusé et publie l'issue (`issues`).
    envoyer(cle: string, o: OptionsEnvoi): void {
      const id = ++compteur;
      const suivi = d.suivi();
      const args = o.args !== null && typeof o.args === 'object' ? { ...(o.args as object), suivi } : o.args;
      if (o.bulle) {
        poser(cle, { bulles: [...lire(cle).bulles, { id, text: o.texte, apres: o.apres, etat: 'envoi…', pieces: o.lot.map((p) => ({ nom: p.nom, taille: p.taille })), suivi }] });
      }
      void lancer(o.cmd, 'maire.envoyer', args).then(
        (r) => {
          const status = (r as { status?: string } | null | undefined)?.status;
          if (status === 'remis') {
            o.remis?.();
            // Livraison lancée : les pièces et le texte attendent l'issue ; sans issue à BORNE_SUIVI_MS, « issue inconnue » (jamais un échec).
            suivis.set(suivi, { cle, bulle: o.bulle ? id : 0, lot: o.lot, texte: o.texte });
            const suivi1 = publierSuivis();
            const pose = poser(cle, { erreur: null, bulles: lire(cle).bulles.map((b) => (b.id === id ? { ...b, etat: 'remis' as const } : b)) });
            if (suivi1 && !pose) notifier();
            d.minuterie(() => {
              if (!suivis.has(suivi)) return;
              if (lire(cle).bulles.some((b) => b.id === id && b.etat === 'remis')) {
                changerBulle(cle, id, 'issue inconnue');
                d.minuterie(() => {
                  // La bulle sans issue part avec la minuterie de « reçu ✓ » ; son suivi s'arrête avec elle.
                  if (lire(cle).bulles.some((b) => b.id === id && b.etat === 'issue inconnue')) sansBulle(cle, id);
                  clore(suivi);
                }, DELAI_RECU_MS);
              } else clore(suivi);
            }, BORNE_SUIVI_MS);
            return;
          }
          d.pieces.envoyees(o.lot);
          const enFile = status === 'en_file';
          if (enFile) {
            o.refuse?.();
            sansBulle(cle, id);
            poser(cle, { erreur: null });
            return;
          }
          poser(cle, { erreur: null, bulles: lire(cle).bulles.map((b) => (b.id === id ? { ...b, etat: 'reçu ✓' as const } : b)) });
          d.minuterie(() => sansBulle(cle, id), DELAI_RECU_MS);
        },
        (e: unknown) => {
          const message = rejet(e);
          o.refuse?.();
          d.pieces.echec(o.lot, message); // les pièces reviennent chez ce maire (en erreur si le serveur les a perdues)
          sansBulle(cle, id);
          echoue(cle, message, {}, o.texte);
        },
      );
    },

    // Les issues publiées par le serveur pour ce maire (`maire.etat.livraisons`) : appliquées aux envois remis, une seule fois chacune.
    // Un id inconnu (rechargement, autre maire, issue déjà appliquée) est ignoré, rien n'est relancé. Une bulle « issue inconnue » est
    // encore suivie : `livre` la passe à « reçu ✓ », `echec` suit le chemin d'échec de #105 (texte au brouillon de CE maire, erreur,
    // signal de la colonne). Ne notifie que si quelque chose change.
    issues(cle: string, livraisons: readonly Livraison[] | undefined): void {
      for (const l of livraisons ?? []) {
        const sv = suivis.get(l.id);
        if (!sv || sv.cle !== cle) continue;
        suivis.delete(l.id);
        const suivi1 = publierSuivis();
        let pose = false;
        if (l.etat === 'livre') {
          d.pieces.envoyees(sv.lot);
          if (lire(cle).bulles.some((b) => b.id === sv.bulle)) {
            changerBulle(cle, sv.bulle, 'reçu ✓');
            pose = true;
            d.minuterie(() => sansBulle(cle, sv.bulle), DELAI_RECU_MS);
          }
          pose = poser(cle, { erreur: null }) || pose;
        } else {
          const message = (l.erreur ?? '') || 'envoi échoué';
          d.pieces.echec(sv.lot, message);
          sansBulle(cle, sv.bulle);
          echoue(cle, message, {}, sv.texte);
          pose = true;
        }
        if (suivi1 && !pose) notifier();
      }
    },

    // Les positions publiées par le serveur pour ce maire (`maire.etat.positions`, #109), appliquées aux bulles par `suivi`. Un id inconnu est
    // ignoré ; une bulle dont la position n'est plus publiée perd son mot et son bouton (le serveur ne sait plus). Ne notifie que si quelque
    // chose change.
    positions(cle: string, positions: readonly PositionPubliee[] | undefined): void {
      const b = lire(cle).bulles;
      if (!b.some((x) => x.suivi !== undefined)) return;
      const par = new Map((positions ?? []).map((p) => [p.id, p]));
      let change = false;
      const bulles = b.map((x) => {
        if (x.suivi === undefined) return x;
        const p = par.get(x.suivi);
        const ou = p && MOTS_POSITION.includes(p.ou) ? p.ou : undefined;
        const element = ou === 'en file' && typeof p?.element === 'string' ? p.element : undefined;
        if (x.ou === ou && x.element === element) return x;
        change = true;
        const reste: Bulle = { ...x };
        delete reste.ou;
        delete reste.element;
        return { ...reste, ...(ou ? { ou } : {}), ...(element ? { element } : {}) };
      });
      if (change) poser(cle, { bulles });
    },

    // Réponse à une question ou à une approbation (maire.repondre, maire.approuver) : une seule en vol par maire.
    repondre(cle: string, o: OptionsReponse): void {
      if (lire(cle).reponse === 'envoi…') return;
      poser(cle, { reponse: 'envoi…' });
      void lancer(o.cmd, o.nom, o.args).then(
        () => {
          const n = ++serie;
          vers.set(cle, n);
          poser(cle, { erreur: null, reponse: '✓ envoyé' });
          d.minuterie(() => {
            if (vers.get(cle) !== n) return;
            vers.delete(cle);
            if (lire(cle).reponse === '✓ envoyé') poser(cle, { reponse: null });
          }, DELAI_ENVOYE_MS);
        },
        (e: unknown) => echoue(cle, rejet(e), { reponse: null }),
      );
    },

    // Le fil a renvoyé des messages : les bulles dont le message est revenu s'effacent. Ne notifie que si une bulle part.
    purger(cle: string, tours: readonly Tour[]): void {
      const b = lire(cle).bulles;
      const reste = b.filter((x) => !bulleRevenue(x, tours));
      if (reste.length !== b.length) {
        bullesParties(cle, b.filter((x) => !reste.includes(x)));
        poser(cle, { bulles: reste });
      }
    },
    // Un élément de la file est annulé ou ramené dans la saisie : sa bulle (même texte) s'efface.
    oublier(cle: string, texte: string): void {
      const b = lire(cle).bulles;
      const reste = b.filter((x) => ecraser(x.text) !== ecraser(texte));
      if (reste.length !== b.length) {
        bullesParties(cle, b.filter((x) => !reste.includes(x)));
        poser(cle, { bulles: reste });
      }
    },
    // Le texte d'un échec, une seule fois (la conversation montée le met dans la saisie). Ne notifie que s'il y en avait un.
    prendre(cle: string): string | null {
      const t = lire(cle).aRendre;
      if (t === null) return null;
      poser(cle, { aRendre: null });
      return t;
    },
    // Une conversation de ce maire est montée : on y est revenu. Rend le démontage (sans effet s'il est rappelé).
    monter(cle: string): () => void {
      montes.set(cle, nbMontes(cle) + 1);
      poser(cle, { nonRevu: false });
      let fait = false;
      return () => {
        if (fait) return;
        fait = true;
        const n = nbMontes(cle) - 1;
        if (n > 0) montes.set(cle, n);
        else montes.delete(cle);
      };
    },
  };
}

export type Envois = ReturnType<typeof creerEnvois>;
export const envois: Envois = creerEnvois();
