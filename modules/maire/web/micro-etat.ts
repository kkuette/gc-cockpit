// Le contrôleur du micro (gc-cockpit#135, étape 2) : dictée dans le champ, écoute du mode appel, suspension pendant la voix, relances, arrêts.
// Sans React, sans navigateur : la reconnaissance (`Reconnaissance`), l'horloge et l'écouteur de page cachée sont injectés ; les essais prennent des faux.
// Un SEUL maire est écouté par onglet. Construire le contrôleur n'interroge rien (ni `available`, ni le constructeur) ; l'écouteur de page cachée n'est
// posé qu'au premier clic. Rien ici ne part vers le serveur : la seule sortie d'un tour est `sorties.envoyer`, et seulement en mode appel.
//
// Le JETON (`jeton`) compte les arrêts voulus : suspension, arrêt immédiat, fermeture, page cachée, second clic, changement de mode. Toute suite qui
// attend (la garde `available`, le recul d'une relance, la garde de reprise) relit le jeton APRÈS l'attente et ne démarre pas s'il a bougé : un arrêt
// voulu pendant l'attente n'est jamais suivi d'un démarrage (C-3 de la revue du plan). Les `end` et `error` tardifs d'une session coupée sont ignorés
// parce que la session n'est plus `courante`, jamais pris pour un arrêt spontané.
import { avancer, echeance, texteAffiche, texteFinal, TOUR_VIDE, type Tour } from './fin-de-tour.ts';
import {
  etat,
  etatDeCode,
  garder,
  lireResultats,
  RAISONS_MICRO,
  type EtatMicro,
  type Final,
  type Reconnaissance,
  type ResultatBrut,
  type SessionReconnaissance,
} from './reconnaissance.ts';
import type { Horloge } from './voix.ts';

export const GARDE_REPRISE_MS = 500; // après la fin de la voix : assez pour ne pas capter sa queue, court devant la cible de 2 s
export const RECUL_INITIAL_MS = 250;
export const RECUL_MAX_MS = 4000;
export const RELANCES_MAX = 5;
export const BORNE_ARRET_MS = 2000; // l'arrêt doux d'une dictée attend `end` jusque-là, puis `abort`
const PORTEUR_DEFAUT = {}; // porteur des appels sans porteur nommé (essais, hôte direct) : une seule place partagée

export type ModeMicro = 'dictee' | 'appel';
export interface SortiesMicro {
  ajouter(texte: string): void; // au champ de saisie, à la fin (dictée ; texte final d'un tour que la suspension rend)
  envoyer(texte: string, finParole: number): void; // un tour fini en mode appel
}
export interface DepsMicro {
  reconnaissance: Reconnaissance | null;
  horloge: Horloge;
  surCachee?: (f: () => void) => () => void; // `visibilitychange` vers hidden et `pagehide` ; rend le retrait
}
export interface LectureMicro {
  cle: string | null; // le maire écouté, `null` sans écoute
  mode: ModeMicro | null;
  etat: EtatMicro;
  enCours: string; // ce que dit la ligne « en cours » : finaux et partiel d'un tour
}

const MOTS_ETAT: Record<'verification' | 'pret' | 'a-telecharger' | 'telechargement', string> = {
  verification: 'vérification…',
  pret: 'prêt',
  'a-telecharger': 'paquet français à télécharger',
  telechargement: 'téléchargement en cours',
};
// L'état en mots (jamais la couleur seule) : les raisons ont leurs mots dans `RAISONS_MICRO`, l'écoute dit son mode.
export function motsEtat(e: EtatMicro, mode: ModeMicro | null): string {
  if (e.raison !== null) return RAISONS_MICRO[e.raison];
  if (e.nom === 'ecoute') return mode === 'dictee' ? 'dictée en cours' : 'écoute ouverte';
  return e.nom in MOTS_ETAT ? MOTS_ETAT[e.nom as keyof typeof MOTS_ETAT] : e.nom;
}

// Ajout à la fin du contenu COURANT du champ, une espace si besoin ; ce que le user a tapé pendant la dictée n'est jamais écrasé.
export const joindre = (champ: string, texte: string): string => {
  if (texte === '') return champ;
  return champ === '' || /\s$/u.test(champ) ? champ + texte : `${champ} ${texte}`;
};

interface Ecoute {
  num: number;
  sess: SessionReconnaissance | null;
  fermante: boolean; // arrêt doux en cours (dictée) : les finaux d'avant `end` s'ajoutent encore
}

export class Micro {
  private readonly r: Reconnaissance | null;
  private readonly h: Horloge;
  private readonly surCachee: DepsMicro['surCachee'];
  private retraitCachee: (() => void) | null = null;
  private readonly abonnes = new Set<() => void>();
  private vue: LectureMicro;
  private dispo: EtatMicro = etat('verification');
  private cle: string | null = null;
  private mode: ModeMicro | null = null;
  private sorties: SortiesMicro | null = null;
  private delaiMs = 0;
  private voulu = false; // l'écoute est demandée par le user (même suspendue ou entre deux relances)
  private occupeHote = false; // « le maire parle » ou « un envoi est en vol », dit par l'hôte
  private readonly porteurs = new Set<object>(); // qui demande la suspension : une `Occupation` par `Chat` (ou `PORTEUR_DEFAUT`)
  private tourParti = false; // un tour vient de partir : l'écoute attend la fin de son envoi (`occupe(false)`)
  private jeton = 0;
  private numSession = 0;
  private courante: Ecoute | null = null;
  private tour: Tour = TOUR_VIDE;
  private partielDictee = '';
  private ajoutes = new Set<string>();
  private relances = 0;
  private installation = 0;
  private annulerTour: (() => void) | null = null;
  private annulerArret: (() => void) | null = null;

  constructor(d: DepsMicro) {
    this.r = d.reconnaissance;
    this.h = d.horloge;
    this.surCachee = d.surCachee;
    this.vue = this.construire();
  }

  lire = (): LectureMicro => this.vue;

  abonner(f: () => void): () => void {
    this.abonnes.add(f);
    return () => void this.abonnes.delete(f);
  }

  // L'état de la garde pour l'affichage du bouton, une fois à l'affichage (jamais au rendu) : `available` n'ouvre pas le micro (non établi : dit).
  async verifier(): Promise<void> {
    if (this.voulu || this.installation > 0) return;
    const mien = ++this.installation;
    const g = await garder(this.r, this.h);
    if (mien !== this.installation) return;
    this.installation = 0;
    this.poserDispo(g.pret ? etat('pret') : g.etat);
  }

  // Le clic du bouton, selon l'état : arrêter l'écoute, la démarrer, lancer l'installation du paquet, ou relire la garde.
  cliquer(cle: string, mode: ModeMicro, delaiMs: number, sorties: SortiesMicro): void {
    if (this.voulu && this.cle === cle) {
      if (this.mode === 'dictee') this.arreterDoucement();
      else this.arreter();
      return;
    }
    if (this.voulu) this.arreter(); // un seul maire écouté : la première écoute s'arrête, son tour est jeté
    const e = this.dispo.nom;
    if (e === 'a-telecharger') void this.installer();
    else if (e === 'telechargement') void this.verifier();
    else if (e === 'pret' || e === 'arrete') this.demarrerVoulu(cle, mode, delaiMs, sorties);
  }

  // Arrêt immédiat (fermeture de l'appel, changement de maire, démontage, page cachée, réglage retiré, Entrée) : tour jeté, rien d'envoyé.
  arreter(cle?: string): void {
    if (cle !== undefined && this.cle !== cle) return;
    if (!this.voulu && this.courante === null) return;
    this.invalider();
    this.couperSession();
    this.voulu = false;
    this.tourParti = false;
    this.effacerTour();
    this.publier();
  }

  // Ouvrir ou fermer l'appel pendant une écoute : la session s'arrête, le tour est jeté ; le user rouvre le micro dans le nouveau mode.
  changerMode(cle: string, mode: ModeMicro): void {
    if (this.voulu && this.cle === cle && this.mode !== mode) this.arreter();
  }

  // « Le maire parle » ou « un envoi est en vol » : chaque porteur demande la suspension (le texte final du tour entamé est rendu au champ) ;
  // l'écoute se suspend au premier et reprend après la garde quand le DERNIER porteur l'a levée : un porteur fermé ne lève jamais la suspension
  // d'un autre. `occupe(false, porteur)` lève aussi la suspension posée par l'envoi d'un tour : l'hôte l'appelle à la fin de l'envoi, refusé ou non.
  occupe(oui: boolean, porteur: object = PORTEUR_DEFAUT): void {
    if (oui) {
      this.porteurs.add(porteur);
      if (this.occupeHote) return;
      this.occupeHote = true;
      if (this.voulu) this.suspendre();
      return;
    }
    this.porteurs.delete(porteur);
    if (this.porteurs.size > 0) return;
    if (!this.occupeHote && !this.tourParti) return;
    this.occupeHote = false;
    this.tourParti = false;
    if (this.voulu) this.apresDelai(GARDE_REPRISE_MS);
  }

  // ───────────── démarrage ─────────────

  private demarrerVoulu(cle: string, mode: ModeMicro, delaiMs: number, sorties: SortiesMicro): void {
    this.invalider(); // un arrêt doux encore en cours (dictée) est abandonné : une écoute à la fois
    this.couperSession();
    this.cle = cle;
    this.mode = mode;
    this.delaiMs = delaiMs;
    this.sorties = sorties;
    this.voulu = true;
    this.tourParti = false;
    this.relances = 0;
    this.effacerTour();
    this.retraitCachee ??= this.surCachee?.(() => this.arreter()) ?? null;
    this.publier();
    if (!this.occupeHote) void this.ecouter();
  }

  // La garde, puis le démarrage : le jeton est relu après l'attente (C-3), un arrêt voulu entre-temps ne laisse aucun démarrage.
  private async ecouter(): Promise<void> {
    const mien = this.jeton;
    const g = await garder(this.r, this.h);
    if (mien !== this.jeton) return;
    if (!g.pret) {
      this.voulu = false;
      this.poserDispo(g.etat);
      return;
    }
    this.ouvrir();
  }

  private ouvrir(): void {
    const r = this.r;
    if (r === null || this.courante !== null) return;
    const ec: Ecoute = { num: ++this.numSession, sess: null, fermante: false };
    this.courante = ec;
    try {
      ec.sess = r.demarrer({
        resultat: (debut, liste) => this.surResultat(ec, debut, liste),
        fin: () => this.surFin(ec),
        erreur: (code) => this.surErreur(ec, code),
      });
    } catch {
      this.courante = null; // un démarrage qui lève n'a pas de code : arrêt dit en mots, sans relance
      this.arretSurErreur(etat('arrete', 'arret'));
      return;
    }
    this.publier();
  }

  // Le recul d'une relance et la garde de reprise passent par ici : la suite relit le jeton, jamais d'écoute rouverte après un arrêt voulu.
  private apresDelai(ms: number): void {
    const mien = this.jeton;
    this.h.plusTard(() => {
      if (mien !== this.jeton || !this.voulu || this.occupeHote || this.tourParti) return;
      void this.ecouter();
    }, ms);
  }

  private async installer(): Promise<void> {
    const r = this.r;
    const mien = ++this.installation;
    this.poserDispo(etat('telechargement'));
    let fait: unknown = false;
    try {
      fait = r !== null && r.aInstaller() ? await r.installer() : false;
    } catch {
      if (mien === this.installation) this.poserDispo(etat('arrete', 'install-echec'));
      return;
    }
    if (mien !== this.installation) return;
    if (fait !== true) this.poserDispo(etat('arrete', 'install-refuse'));
    else {
      this.installation = 0;
      await this.verifier(); // après l'installation, la garde est redemandée avant de dire « prêt »
    }
  }

  // ───────────── événements d'une session ─────────────

  private surResultat(ec: Ecoute, debut: number, liste: readonly ResultatBrut[]): void {
    if (this.courante !== ec) return;
    this.relances = 0;
    const { finaux, partiel } = lireResultats(ec.num, debut, liste);
    if (this.mode === 'dictee') this.dicter(ec, finaux, partiel);
    else this.nourrirTour(finaux, partiel);
    this.publier();
  }

  private dicter(ec: Ecoute, finaux: readonly Final[], partiel: string): void {
    for (const f of finaux) {
      if (this.ajoutes.has(f.cle)) continue;
      this.ajoutes.add(f.cle);
      if (f.texte !== '') this.sorties?.ajouter(f.texte);
    }
    this.partielDictee = ec.fermante ? '' : partiel; // le partiel ne va jamais dans le champ
  }

  private nourrirTour(finaux: readonly Final[], partiel: string): void {
    const t = this.h.maintenant();
    this.tour = avancer(this.tour, { type: 'resultat', t, finaux, partiel }, this.delaiMs).tour;
    this.programmer();
  }

  // Une seule minuterie : à l'échéance du tour, par l'horloge injectée.
  private programmer(): void {
    this.annulerTour?.();
    this.annulerTour = null;
    const e = echeance(this.tour, this.delaiMs);
    const reste = e === null ? 0 : e - this.h.maintenant();
    if (reste > 0) this.annulerTour = this.h.plusTard(() => this.sonner(), reste);
  }

  private sonner(): void {
    this.annulerTour = null;
    if (this.mode !== 'appel' || !this.voulu) return;
    const r = avancer(this.tour, { type: 'tic', t: this.h.maintenant() }, this.delaiMs);
    this.tour = r.tour;
    if (r.sortie.type === 'fini') this.livrer(r.sortie.texte, r.sortie.finParole);
    else {
      this.programmer(); // une minuterie qui part un peu tôt ne laisse pas le tour sans échéance
      this.publier();
    }
  }

  // Un tour fini (`avancer` l'a déjà remis à zéro : un tour, un envoi) : l'écoute se suspend D'ABORD (un hôte qui refuse tout de suite et dit `occupe(false)` doit trouver la suspension posée), puis l'envoi.
  private livrer(texte: string, finParole: number): void {
    this.tourParti = true;
    this.invalider();
    this.couperSession();
    this.publier();
    this.sorties?.envoyer(texte, finParole);
  }

  private surFin(ec: Ecoute): void {
    if (this.courante !== ec) return;
    this.courante = null;
    if (ec.fermante) {
      this.annulerArret?.();
      this.annulerArret = null;
    } else {
      this.tour = avancer(this.tour, { type: 'fin-session' }, this.delaiMs).tour;
      this.relancer();
    }
    this.publier();
  }

  // `no-speech` et `aborted` non voulus sont une fin ; tout autre code arrête sans relancer ; un `network` n'a aucun repli.
  private surErreur(ec: Ecoute, code: string): void {
    if (this.courante !== ec) return;
    if (code === 'no-speech' || code === 'aborted') this.surFin(ec);
    else this.arretSurErreur(etatDeCode(code));
  }

  // Sessions enchaînées quand le navigateur s'arrête seul : recul doublé jusqu'à RECUL_MAX_MS, RELANCES_MAX sans résultat puis l'arrêt dit en mots.
  private relancer(): void {
    if (this.relances >= RELANCES_MAX) {
      this.arretSurErreur(etat('arrete', 'relances'));
      return;
    }
    this.apresDelai(Math.min(RECUL_INITIAL_MS * 2 ** this.relances, RECUL_MAX_MS));
    this.relances++;
  }

  // ───────────── arrêts et suspension ─────────────

  // Le jeton compte l'arrêt voulu ; la minuterie du tour est annulée, ce qui attendait relit le jeton.
  private invalider(): void {
    this.jeton++;
    this.annulerTour?.();
    this.annulerTour = null;
    this.annulerArret?.();
    this.annulerArret = null;
  }

  private couperSession(): void {
    this.courante?.sess?.abandonner();
    this.courante = null;
  }

  private effacerTour(): void {
    this.tour = TOUR_VIDE;
    this.partielDictee = '';
    this.ajoutes.clear();
  }

  // Suspension : la session est abandonnée, le texte final du tour entamé est RENDU au champ (jamais envoyé, jamais perdu), le partiel est jeté.
  private suspendre(): void {
    this.invalider();
    this.courante?.sess?.abandonner();
    this.courante = null;
    this.rendreTour();
    this.publier();
  }

  private rendreTour(): void {
    const texte = texteFinal(this.tour);
    if (texte !== '') this.sorties?.ajouter(texte);
    this.effacerTour();
  }

  // Un `error` (autre qu'une fin) : l'écoute s'arrête, ce qui était final est rendu au champ plutôt que perdu, l'état dit pourquoi, aucune relance.
  private arretSurErreur(e: EtatMicro): void {
    this.invalider();
    this.couperSession();
    this.voulu = false;
    this.rendreTour();
    this.poserDispo(e);
  }

  // Second clic d'une dictée : `stop` rend ce qui a été entendu ; les finaux d'avant `end` s'ajoutent, rien après ; sans `end` dans la borne, `abort`.
  private arreterDoucement(): void {
    const ec = this.courante;
    if (ec === null || ec.sess === null || ec.fermante) {
      this.arreter();
      return;
    }
    this.invalider();
    ec.fermante = true;
    this.voulu = false; // dès le second clic, l'écoute n'est plus voulue : ni relance, ni reprise après la voix
    this.partielDictee = '';
    ec.sess.arreter();
    this.annulerArret = this.h.plusTard(() => {
      this.annulerArret = null;
      this.couperSession();
      this.publier();
    }, BORNE_ARRET_MS);
    this.publier();
  }

  // ───────────── publication ─────────────

  private poserDispo(e: EtatMicro): void {
    this.dispo = e;
    this.publier();
  }

  private construire(): LectureMicro {
    const ecoute = this.voulu;
    return {
      cle: ecoute ? this.cle : null,
      mode: ecoute ? this.mode : null,
      etat: ecoute ? etat('ecoute') : this.dispo,
      enCours: this.mode === 'dictee' ? this.partielDictee : texteAffiche(this.tour),
    };
  }

  // Une nouvelle référence seulement quand la lecture change : un abonné ne se réveille pas pour rien.
  private publier(): void {
    const v = this.construire();
    const w = this.vue;
    if (v.cle === w.cle && v.mode === w.mode && v.etat.nom === w.etat.nom && v.etat.raison === w.etat.raison && v.enCours === w.enCours) return;
    this.vue = v;
    for (const f of [...this.abonnes]) f();
  }
}
