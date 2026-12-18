// Documents de module servis dans un cadre isolé (planches) : un iframe chargé par HTTP ne passe pas
// par le `bonjour` de la WebSocket, d'où une adresse signée de courte durée,
// /cadre/<module>/<chemin>?exp=<ms>&sig=<hmac>. Le module la signe avec une clé dérivée de
// celle du cœur (une par module : il ne peut signer que ses propres documents) ; le cœur la
// vérifie et sert le document sous une CSP sandbox sans same-origin ni réseau.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { hoteUrl } from './ecoute.ts';

export const RE_CHEMIN_CADRE = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,127}(\/[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,127}){0,7}$/;
export const DUREE_CADRE_MS = 10 * 60_000;

export const cleModule = (cle: Buffer, nom: string): Buffer => createHmac('sha256', cle).update(`cadre\n${nom}`).digest();

const signature = (cle: Buffer, chemin: string, exp: number) =>
  createHmac('sha256', cle).update(`${chemin}\n${exp}`).digest('base64url');

export function adresseSignee(cle: Buffer, nom: string, chemin: string, dureeMs = DUREE_CADRE_MS): string {
  if (!RE_CHEMIN_CADRE.test(chemin)) throw new Error(`chemin de document invalide : ${chemin}`);
  const exp = Date.now() + dureeMs;
  return `/cadre/${nom}/${chemin}?exp=${exp}&sig=${signature(cle, chemin, exp)}`;
}

export function signatureValide(cle: Buffer, chemin: string, exp: string | undefined, sig: string | undefined): boolean {
  if (!RE_CHEMIN_CADRE.test(chemin) || !exp || !/^\d{1,15}$/.test(exp) || !sig) return false;
  if (Number(exp) < Date.now()) return false;
  const a = Buffer.from(signature(cle, chemin, Number(exp)));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Origine opaque (sandbox sans allow-same-origin) : ses requêtes partent avec `Origin: null`,
// refusée par le cœur ; default-src 'none' : aucune requête réseau ; seul le cockpit l'encadre.
// `ecoute` : l'adresse d'écoute canonique, si posée ; son origine encadre aussi les cadres.
// `noms` : les noms d'un relais de confiance, dont l'origine https encadre aussi les cadres.
export const cspCadre = (port: number, ecoute?: string, noms: readonly string[] = []) => {
  const origine = ecoute && `http://${hoteUrl(ecoute)}:${port}`;
  const bouclage = [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
  return (
    "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; " +
    "img-src data:; font-src data:; form-action 'none'; base-uri 'none'; " +
    `frame-ancestors ${[...(origine && !bouclage.includes(origine) ? [...bouclage, origine] : bouclage), ...noms.map((n) => `https://${n}`)].join(' ')}`
  );
};
