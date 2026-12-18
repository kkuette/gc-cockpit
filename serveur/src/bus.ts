// Bus des sujets : état (dernière valeur) ou journal (suite numérotée, gardée pour la reprise).
// Reprise sans perte ni doublon : chaque message porte (époque du sujet, seq). Le client
// renvoie le dernier curseur vu en se réabonnant ; même époque et seq encore gardé → seuls
// les événements suivants ; sinon une page entière, qui remplace ce qu'il tient.
import { randomUUID } from 'node:crypto';
import type { Curseur, Evenement, MessageServeur } from './protocole.ts';

export type Abonne = (m: MessageServeur) => void;
export type Genre = 'etat' | 'journal';

interface SujetVivant {
  genre: Genre;
  epoque: string;
  seq: number;
  valeur?: unknown;
  aValeur: boolean;
  evs: Evenement[];
  garde: number;
  abonnes: Set<Abonne>;
}

export class Bus {
  readonly epoque = randomUUID(); // celle du processus, donnée au bonjour
  private readonly sujets = new Map<string, SujetVivant>();

  // Déclarer un sujet existant le remet à zéro sous une nouvelle époque (module rechargé) :
  // ses abonnés restent, un journal leur envoie une page vide, un état attend sa publication.
  declarer(nom: string, genre: Genre, garde = 500): void {
    const avant = this.sujets.get(nom);
    if (avant && avant.genre !== genre) this.retirer(nom);
    const abonnes = avant?.genre === genre ? avant.abonnes : new Set<Abonne>();
    const s: SujetVivant = { genre, epoque: randomUUID(), seq: 0, aValeur: false, evs: [], garde, abonnes };
    this.sujets.set(nom, s);
    if (genre === 'journal') for (const a of abonnes) a({ t: 'page', sujet: nom, epoque: s.epoque, evs: [] });
  }

  retirer(nom: string): void {
    const s = this.sujets.get(nom);
    if (!s) return;
    this.sujets.delete(nom);
    for (const a of s.abonnes) a({ t: 'fin', sujet: nom });
  }

  existe(nom: string): boolean {
    return this.sujets.has(nom);
  }

  noms(): string[] {
    return [...this.sujets.keys()];
  }

  lire(nom: string): unknown {
    return this.sujet(nom, 'etat').valeur;
  }

  publier(nom: string, valeur: unknown): void {
    const s = this.sujet(nom, 'etat');
    s.seq += 1;
    s.valeur = valeur;
    s.aValeur = true;
    const m: MessageServeur = { t: 'etat', sujet: nom, epoque: s.epoque, seq: s.seq, valeur };
    for (const a of s.abonnes) a(m);
  }

  // Plusieurs événements d'un coup partent en un seul message.
  ajouter(nom: string, ...evs: unknown[]): void {
    const s = this.sujet(nom, 'journal');
    if (!evs.length) return;
    const neufs = evs.map((ev) => ({ seq: ++s.seq, ev }));
    s.evs.push(...neufs);
    if (s.evs.length > s.garde) s.evs.splice(0, s.evs.length - s.garde);
    const m: MessageServeur = { t: 'ajouts', sujet: nom, epoque: s.epoque, evs: neufs };
    for (const a of s.abonnes) a(m);
  }

  abonner(nom: string, a: Abonne, depuis?: Curseur): void {
    const s = this.sujets.get(nom);
    if (!s) throw new Error(`sujet inconnu : ${nom}`);
    s.abonnes.add(a);
    const meme = depuis?.epoque === s.epoque;
    if (s.genre === 'etat') {
      if (s.aValeur && !(meme && depuis?.seq === s.seq)) {
        a({ t: 'etat', sujet: nom, epoque: s.epoque, seq: s.seq, valeur: s.valeur });
      }
      return;
    }
    const premier = s.evs.length ? s.evs[0].seq : s.seq + 1;
    if (meme && depuis && depuis.seq >= premier - 1 && depuis.seq <= s.seq) {
      const evs = s.evs.filter((e) => e.seq > depuis.seq);
      if (evs.length) a({ t: 'ajouts', sujet: nom, epoque: s.epoque, evs });
      return;
    }
    a({ t: 'page', sujet: nom, epoque: s.epoque, evs: [...s.evs] });
  }

  desabonner(nom: string, a: Abonne): void {
    this.sujets.get(nom)?.abonnes.delete(a);
  }

  oublier(a: Abonne): void {
    for (const s of this.sujets.values()) s.abonnes.delete(a);
  }

  private sujet(nom: string, genre: Genre): SujetVivant {
    const s = this.sujets.get(nom);
    if (!s) throw new Error(`sujet inconnu : ${nom}`);
    if (s.genre !== genre) throw new Error(`${nom} est un sujet de ${s.genre}`);
    return s;
  }
}
