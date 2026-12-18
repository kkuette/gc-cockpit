// La WebSocket de l'onglet : une seule, partagée par la coque et tous les modules
// (`@gc-cockpit/coeur` est servi une fois, par l'import map). Reconnexion seule, reprise
// par curseur. Plus de jeton de navigateur (#88) : l'accès se règle côté serveur (bouclage, ou authentification à l'entrée web).
import { useCallback, useSyncExternalStore } from 'react';
import { FERMETURE, VERSION_PROTOCOLE, type ConfigVue, type MessageServeur, type ProjetVue } from '../../../serveur/src/protocole.ts';
import { adresseWs, appliquer, sujetVide, type EtatSujet } from './etat-bus.ts';
import { projetsDe } from './projets.ts';

export type Statut = 'connexion' | 'ouvert' | 'coupe';
const CLE_JETON_ANCIEN = 'gc-cockpit.jeton';
const SILENCE_MS = 40_000;
const DELAI_COMMANDE_MS = 35_000;

// Un navigateur d'avant #88 garde l'ancien jeton (stockage local) et peut ouvrir un ancien lien `#jeton=…` : le cockpit ne s'en sert
// plus ; on efface l'un et on retire l'autre de la barre d'adresse, pour qu'il ne reste ni dans l'historique ni dans un favori.
function oublierAncienJeton(): void {
  try {
    localStorage.removeItem(CLE_JETON_ANCIEN);
  } catch {
    /* stockage refusé : rien à effacer */
  }
  if (location.hash.startsWith('#jeton=')) history.replaceState(null, '', location.pathname + location.search);
}

interface Suivi {
  etat: EtatSujet;
  refs: number;
  ecouteurs: Set<() => void>;
}

class Connexion {
  statut: Statut = 'connexion';
  dernier = 0;
  private ws?: WebSocket;
  private n = 0;
  private readonly sujets = new Map<string, Suivi>();
  private readonly attente = new Map<string, { ok: (v: unknown) => void; ko: (e: Error) => void }>();
  private readonly ecouteurs = new Set<() => void>();
  private instantane = { statut: this.statut, dernier: 0 };

  constructor() {
    oublierAncienJeton();
    this.ouvrir();
    setInterval(() => {
      if (this.statut === 'ouvert' && Date.now() - this.dernier > SILENCE_MS) this.ws?.close();
    }, 5000);
  }

  private changer(statut: Statut): void {
    this.statut = statut;
    this.instantane = { statut, dernier: this.dernier };
    for (const e of this.ecouteurs) e();
  }

  private ouvrir(): void {
    const ws = new WebSocket(adresseWs(location.protocol, location.host));
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'bonjour', v: VERSION_PROTOCOLE }));
    ws.onmessage = (e) => this.recevoir(JSON.parse(String(e.data)) as MessageServeur);
    ws.onclose = (e) => {
      for (const a of this.attente.values()) a.ko(new Error('connexion coupée'));
      this.attente.clear();
      if (e.code === FERMETURE.protocole && e.reason === 'version') return location.reload();
      this.changer('coupe');
      setTimeout(() => this.ouvrir(), 1000);
    };
  }

  private envoyer(m: unknown): void {
    if (this.statut === 'ouvert') this.ws?.send(JSON.stringify(m));
  }

  private abonner(nom: string, s: Suivi): void {
    this.envoyer({ t: 'abonner', sujet: nom, ...(s.etat.curseur ? { depuis: s.etat.curseur } : {}) });
  }

  private recevoir(m: MessageServeur): void {
    this.dernier = Date.now();
    if (m.t === 'bienvenue') {
      this.changer('ouvert');
      for (const [nom, s] of this.sujets) this.abonner(nom, s);
      return;
    }
    if (m.t === 'reponse') {
      const a = this.attente.get(m.id);
      this.attente.delete(m.id);
      if (m.ok) a?.ok(m.resultat);
      else a?.ko(Object.assign(new Error(m.erreur.message), { code: m.erreur.code }));
      return;
    }
    if (m.t === 'etat' || m.t === 'page' || m.t === 'ajouts' || m.t === 'fin') {
      const s = this.sujets.get(m.sujet);
      if (!s) return;
      const r = appliquer(s.etat, m);
      if (r === 'trou') this.abonner(m.sujet, s);
      if (r === 'change') for (const e of s.ecouteurs) e();
    }
    if (m.t === 'erreur') console.warn(`cockpit : ${m.code} — ${m.message}`);
    this.instantane = { statut: this.statut, dernier: this.dernier };
    for (const e of this.ecouteurs) e();
  }

  suivre(nom: string, ecouteur: () => void): () => void {
    let s = this.sujets.get(nom);
    if (!s) {
      s = { etat: sujetVide(), refs: 0, ecouteurs: new Set() };
      this.sujets.set(nom, s);
    }
    s.ecouteurs.add(ecouteur);
    if (++s.refs === 1) this.abonner(nom, s);
    const suivi = s;
    return () => {
      suivi.ecouteurs.delete(ecouteur);
      // désabonnement différé : un composant remonté (changement d'onglet, StrictMode) garde son sujet
      if (--suivi.refs === 0) {
        setTimeout(() => {
          if (suivi.refs > 0 || this.sujets.get(nom) !== suivi) return;
          this.envoyer({ t: 'desabonner', sujet: nom });
          this.sujets.delete(nom);
        }, 2000);
      }
    };
  }

  valeur(nom: string): unknown {
    return this.sujets.get(nom)?.etat.valeur;
  }

  commande(nom: string, args: unknown = {}): Promise<unknown> {
    if (this.statut !== 'ouvert') return Promise.reject(new Error('cockpit déconnecté'));
    const id = `c${++this.n}`;
    return new Promise((ok, ko) => {
      const t = setTimeout(() => {
        this.attente.delete(id);
        ko(new Error('délai dépassé'));
      }, DELAI_COMMANDE_MS);
      this.attente.set(id, {
        ok: (v) => (clearTimeout(t), ok(v)),
        ko: (e) => (clearTimeout(t), ko(e)),
      });
      this.envoyer({ t: 'commande', id, nom, args });
    });
  }

  suivreStatut(e: () => void): () => void {
    this.ecouteurs.add(e);
    return () => this.ecouteurs.delete(e);
  }

  lireStatut(): { statut: Statut; dernier: number } {
    return this.instantane;
  }
}

const connexion = new Connexion();

// Valeur d'un sujet : dernière valeur (état) ou liste des événements (journal) ; undefined
// tant que rien n'est arrivé, ou après la fin du sujet.
export function useSujet<T = unknown>(nom: string | undefined): T | undefined {
  const suivre = useCallback((e: () => void) => (nom ? connexion.suivre(nom, e) : () => {}), [nom]);
  return useSyncExternalStore(suivre, () => (nom ? (connexion.valeur(nom) as T | undefined) : undefined));
}

// Les projets de l'instance, dans l'ordre de la config : jamais vide. Une instance sans `projets` (ou un serveur d'avant #96)
// en a un seul, implicite, à un seul maire. Les ids, noms, rigs et ids des maires seulement : jamais de config de maire.
export function useProjets(): readonly ProjetVue[] {
  return projetsDe(useSujet<ConfigVue>('coeur.config'));
}

const suivreStatut = (e: () => void) => connexion.suivreStatut(e);
const lireStatut = () => connexion.lireStatut();

export function useConnexion(): { statut: Statut; dernier: number } {
  return useSyncExternalStore(suivreStatut, lireStatut);
}

// Envoie une commande `<module>.<commande>` ; rejette avec `code` (inconnue, schema, echec, delai).
export function commande<R = unknown>(nom: string, args?: unknown): Promise<R> {
  return connexion.commande(nom, args) as Promise<R>;
}
