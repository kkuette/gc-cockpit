// Ce que le navigateur tient d'un sujet, et comment chaque message le fait évoluer.
// Fonction pure, testée sous node (web/test/etat-bus.test.ts).
import type { Curseur, Evenement, MessageServeur } from '../../../serveur/src/protocole.ts';

export const MAX_EVS = 1000;

export interface EtatSujet {
  curseur?: Curseur;
  valeur?: unknown; // état : la valeur ; journal : la liste des événements (référence neuve à chaque changement)
  evs: Evenement[];
  fini: boolean;
}

// Adresse de la WebSocket : TLS (wss) quand la page est servie en HTTPS, par exemple derrière un relais.
export const adresseWs = (protocole: string, hote: string): string => `${protocole === 'https:' ? 'wss' : 'ws'}://${hote}/ws`;

export const sujetVide = (): EtatSujet => ({ evs: [], fini: false });

// 'trou' : il manque des événements, le client doit se réabonner avec son curseur.
export function appliquer(s: EtatSujet, m: MessageServeur): 'change' | 'rien' | 'trou' {
  if (m.t === 'etat') {
    if (s.curseur?.epoque === m.epoque && m.seq <= s.curseur.seq) return 'rien';
    s.curseur = { epoque: m.epoque, seq: m.seq };
    s.valeur = m.valeur;
    s.fini = false;
    return 'change';
  }
  if (m.t === 'page') {
    s.evs = m.evs.slice(-MAX_EVS);
    s.curseur = { epoque: m.epoque, seq: m.evs.length ? m.evs[m.evs.length - 1].seq : 0 };
    s.valeur = s.evs.map((e) => e.ev);
    s.fini = false;
    return 'change';
  }
  if (m.t === 'ajouts') {
    const c = s.curseur;
    if (!c || c.epoque !== m.epoque) return 'trou';
    const neufs = m.evs.filter((e) => e.seq > c.seq);
    if (!neufs.length) return 'rien';
    if (neufs[0].seq !== c.seq + 1) return 'trou';
    s.evs = [...s.evs, ...neufs].slice(-MAX_EVS);
    s.curseur = { epoque: c.epoque, seq: neufs[neufs.length - 1].seq };
    s.valeur = s.evs.map((e) => e.ev);
    return 'change';
  }
  if (m.t === 'fin') {
    Object.assign(s, { curseur: undefined, valeur: undefined, evs: [], fini: true });
    return 'change';
  }
  return 'rien';
}

// Valeur au chemin à points (`a.b.0.c`) ; chemin vide = la valeur entière.
export function extraire(v: unknown, champ?: string): unknown {
  if (!champ) return v;
  let x = v;
  for (const k of champ.split('.')) {
    if (x === null || typeof x !== 'object') return undefined;
    x = (x as Record<string, unknown>)[k];
  }
  return x;
}
