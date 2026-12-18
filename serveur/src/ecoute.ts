// Écoute réseau du cœur : lecture des clés facultatives `ecoute`, `noms`, `relais`, `relais_jeton_fichier`, `utilisateurs`
// et `identite_entete` de config.json, forme canonique des adresses, Host et Origin admis, identité admise derrière un
// relais, CSP de la page, limiteur du journal des refus. Il n'y a plus de jeton de navigateur (#88) : en bouclage, la
// barrière est l'adresse et Host/Origin ; derrière un relais de confiance, c'est l'authentification faite à l'entrée web
// (identité transmise par le relais). Calcul pur, sans état global ni réseau : tout se teste sans ouvrir de socket.
import { timingSafeEqual } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isIPv4, isIPv6 } from 'node:net';
import { isAbsolute } from 'node:path';

// `noms` : liste (et non ensemble) dédoublonnée dans l'ordre de première apparition, `--lien` prend le premier.
// `reseaux` : les relais donnés en réseau IPv4 (`a.b.c.d/n`, #46), quand le relais n'a pas d'adresse fixe (pod d'un cluster).
export type Reseau = { base: number; longueur: number };
// `jetonFichier` : `relais_jeton_fichier` (#47), le fichier du secret partagé que le relais présente dans `X-Relais-Jeton` ;
// obligatoire avec `relais` (#88). `utilisateurs` : les identités admises derrière le relais (liste exacte, obligatoire avec
// `relais`) ; `identite` : le nom, en minuscules, de l'en-tête qui porte l'identité (`remote-user` par défaut).
export type Ecoute = {
  adresse: string;
  posee: boolean;
  relais?: ReadonlySet<string>;
  reseaux?: readonly Reseau[];
  noms?: readonly string[];
  jetonFichier?: string;
  utilisateurs?: ReadonlySet<string>;
  identite: string;
};

export class ErreurEcoute extends Error {}

const DEFAUT = '127.0.0.1';
export const ENTETE_IDENTITE = 'remote-user';

// Adresse IP littérale → forme canonique (IPv6 en minuscules, abrégée ; IPv4 mappée ramenée en
// IPv4), ou null : nom, port, crochets, zone (`%`, que isIPv6 accepte), CIDR, IPv4 mal formée.
export function canonique(texte: string): string | null {
  if (isIPv4(texte)) return texte;
  if (!isIPv6(texte) || texte.includes('%')) return null;
  const v6 = new URL(`http://[${texte}]/`).hostname.slice(1, -1);
  const mappee = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
  if (!mappee) return v6;
  const [h, l] = [parseInt(mappee[1], 16), parseInt(mappee[2], 16)];
  return `${h >> 8}.${h & 255}.${l >> 8}.${l & 255}`;
}

const ipv4 = (a: string): number => a.split('.').reduce((n, o) => n * 256 + Number(o), 0);
const masque = (longueur: number): number => (longueur === 0 ? 0 : (0xffffffff << (32 - longueur)) >>> 0);

// Réseau IPv4 de relais (#46) : `a.b.c.d/n`, n de 8 à 32, adresse alignée sur le masque (pas de bits d'hôte), sinon null.
export function reseau(texte: string): Reseau | null {
  const m = /^([0-9.]+)\/([0-9]{1,2})$/.exec(texte);
  if (!m || !isIPv4(m[1])) return null;
  const longueur = Number(m[2]);
  if (longueur < 8 || longueur > 32) return null;
  const base = ipv4(m[1]);
  return ((base & ~masque(longueur)) >>> 0) === 0 ? { base, longueur } : null;
}

// L'adresse canonique `ip` tombe-t-elle dans un des réseaux de relais ? IPv4 seulement.
export const dansReseaux = (reseaux: readonly Reseau[] | undefined, ip: string): boolean =>
  !!reseaux && isIPv4(ip) && reseaux.some((r) => ((ipv4(ip) & masque(r.longueur)) >>> 0) === r.base);

export const bouclage = (adresse: string): boolean => adresse === '::1' || /^127\./.test(adresse);

export const hoteUrl = (adresse: string): string => (adresse.includes(':') ? `[${adresse}]` : adresse);

// Nom d'hôte exact : ASCII seulement (testé AVANT toLowerCase, qui ramène le signe kelvin U+212A à `k`),
// étiquettes de 1 à 63 caractères, 253 au plus ; ni joker, ni port, ni schéma, ni point final.
const RE_NOM = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

// Dernière étiquette numérique : le navigateur lirait une IPv4 (règle WHATWG), même mal formée.
const nomValide = (n: unknown): n is string =>
  typeof n === 'string' && RE_NOM.test(n) && !/^[0-9]+$/.test(n.slice(n.lastIndexOf('.') + 1)) && n.toLowerCase() !== 'localhost';

function lireListe(valeur: unknown, cle: string, quoi: string): unknown[] | undefined {
  if (valeur === undefined) return undefined;
  if (!Array.isArray(valeur)) throw new ErreurEcoute(`\`${cle}\` doit être une liste ${quoi}`);
  if (valeur.length === 0) throw new ErreurEcoute(`\`${cle}\` est vide : lister au moins une entrée ou retirer la clé`);
  return valeur;
}

// Identité admise : ASCII imprimable sans espace (un en-tête HTTP n'est pas de l'UTF-8 sûr), 128 caractères au plus.
const RE_IDENTITE = /^[\x21-\x7e]{1,128}$/;
// Nom d'en-tête réglable : un jeton HTTP, pas un des en-têtes que le cœur lit pour autre chose.
const RE_ENTETE = /^[a-z0-9][a-z0-9-]{0,63}$/;
// (y compris ceux dont Node jette les doublons au lieu de les joindre : un en-tête répété n'y serait pas refusé, le premier l'emporterait)
const ENTETES_RESERVES = new Set(['host', 'origin', 'x-relais-jeton', 'cookie', 'authorization', 'proxy-authorization', 'connection', 'upgrade', 'content-length', 'content-type', 'transfer-encoding', 'user-agent', 'from', 'referer', 'max-forwards']);

export type ConfigEcoute = {
  ecoute?: unknown;
  clients?: unknown;
  noms?: unknown;
  relais?: unknown;
  relais_jeton_fichier?: unknown;
  utilisateurs?: unknown;
  identite_entete?: unknown;
};

export function lireEcoute(config: ConfigEcoute): Ecoute {
  const { ecoute, clients, noms, relais, relais_jeton_fichier: jetonFichier, utilisateurs, identite_entete: enteteIdentite } = config;
  if (clients !== undefined) {
    throw new ErreurEcoute(
      '`clients` n\'existe plus : sans jeton de navigateur, un poste du réseau ne serait plus authentifié. ' +
        'Retirer `clients`, puis soit écouter en bouclage (retirer aussi `ecoute`), soit passer par un relais inverse de confiance qui authentifie ' +
        '(`ecoute`, `relais`, `noms`, `relais_jeton_fichier`, `utilisateurs`)',
    );
  }
  if (jetonFichier !== undefined) {
    if (typeof jetonFichier !== 'string' || !isAbsolute(jetonFichier)) throw new ErreurEcoute('`relais_jeton_fichier` doit être le chemin absolu d\'un fichier');
    if (relais === undefined) throw new ErreurEcoute('`relais_jeton_fichier` sans `relais` : le jeton ne sert qu\'aux requêtes relayées');
  }
  if (utilisateurs !== undefined && relais === undefined) throw new ErreurEcoute('`utilisateurs` sans `relais` : l\'identité n\'est lue que d\'un relais de confiance, retirer `utilisateurs`');
  if (enteteIdentite !== undefined && relais === undefined) throw new ErreurEcoute('`identite_entete` sans `relais` : l\'identité n\'est lue que d\'un relais de confiance, retirer `identite_entete`');
  const listeNoms = lireListe(noms, 'noms', 'de noms d\'hôte');
  const listeRelais = lireListe(relais, 'relais', 'd\'adresses IP');
  const lesNoms: string[] = [];
  listeNoms?.forEach((n, i) => {
    if (!nomValide(n)) {
      throw new ErreurEcoute(`\`noms[${i}]\` doit être un nom d'hôte exact (ni joker, ni port, ni schéma, ni adresse IP, ni \`localhost\`, ni point final) : ${JSON.stringify(n)}`);
    }
    const bas = n.toLowerCase();
    if (!lesNoms.includes(bas)) lesNoms.push(bas);
  });
  const lesRelais = new Set<string>();
  const lesReseaux: Reseau[] = [];
  listeRelais?.forEach((r, i) => {
    const net = typeof r === 'string' && r.includes('/') ? reseau(r) : null;
    if (net) {
      lesReseaux.push(net);
      return;
    }
    const a = typeof r === 'string' ? canonique(r) : null;
    if (a === null) throw new ErreurEcoute(`\`relais[${i}]\` n'est ni une adresse IP exacte, ni un réseau IPv4 \`a.b.c.d/n\` (n de 8 à 32, sans bits d'hôte) : ${JSON.stringify(r)}`);
    if (a === '0.0.0.0' || a === '::') throw new ErreurEcoute(`\`relais[${i}]\` : ${r} désigne toutes les adresses, pas un relais`);
    lesRelais.add(a);
  });
  if (listeNoms && !listeRelais) throw new ErreurEcoute('`noms` sans `relais` : ajouter `relais` (l\'adresse du relais de confiance) ou retirer `noms`');
  if (listeRelais && !listeNoms) throw new ErreurEcoute('`relais` sans `noms` : ajouter `noms` (les noms que le relais présente) ou retirer `relais`');
  // Derrière un relais, le cockpit n'admet que ce qui est passé par l'authentification : le jeton du relais (il empêche un autre
  // client de forger les en-têtes) et la liste des identités sont obligatoires, jamais devinées.
  if (listeRelais && jetonFichier === undefined) {
    throw new ErreurEcoute('`relais` sans `relais_jeton_fichier` : poser le chemin absolu du fichier du secret que le relais présente dans `X-Relais-Jeton` (sans lui, un processus qui joint le cockpit forgerait l\'identité)');
  }
  let lesUtilisateurs: Set<string> | undefined;
  if (listeRelais) {
    const liste = lireListe(utilisateurs, 'utilisateurs', 'd\'identités');
    if (!liste) {
      throw new ErreurEcoute('`relais` sans `utilisateurs` : poser `utilisateurs`, la liste exacte des identités admises (une ou plusieurs personnes), telles que le relais les transmet');
    }
    lesUtilisateurs = new Set<string>();
    liste.forEach((u, i) => {
      if (typeof u !== 'string' || !RE_IDENTITE.test(u)) throw new ErreurEcoute(`\`utilisateurs[${i}]\` doit être une identité exacte (ASCII imprimable, sans espace, 128 caractères au plus)`);
      lesUtilisateurs!.add(u);
    });
  }
  let identite = ENTETE_IDENTITE;
  if (enteteIdentite !== undefined) {
    const bas = typeof enteteIdentite === 'string' ? enteteIdentite.toLowerCase() : '';
    if (!RE_ENTETE.test(bas) || ENTETES_RESERVES.has(bas)) throw new ErreurEcoute('`identite_entete` doit être un nom d\'en-tête simple (lettres, chiffres, tirets), distinct de ceux que le cockpit lit pour autre chose');
    identite = bas;
  }
  if (ecoute === undefined) {
    if (listeNoms) throw new ErreurEcoute('`noms` et `relais` sans `ecoute` : poser `ecoute` (l\'adresse par laquelle le relais joint le cockpit)');
    return { adresse: DEFAUT, posee: false, identite };
  }
  const adresse = typeof ecoute === 'string' ? canonique(ecoute) : null;
  if (adresse === null) {
    throw new ErreurEcoute(`\`ecoute\` doit être une adresse IP littérale (IPv4 ou IPv6, sans port, ni crochets, ni zone) : ${JSON.stringify(ecoute)}`);
  }
  if (adresse === '0.0.0.0' || adresse === '::') {
    throw new ErreurEcoute(`\`ecoute\` : écouter sur toutes les interfaces n'est pas permis (${ecoute}) ; donner l'adresse de l'interface voulue`);
  }
  if (!listeRelais && !bouclage(adresse)) {
    throw new ErreurEcoute(`\`ecoute\` ${adresse} n'est pas une adresse de bouclage : sans jeton de navigateur, seul un relais inverse de confiance qui authentifie peut précéder le cockpit (\`relais\`, \`noms\`, \`relais_jeton_fichier\`, \`utilisateurs\`)`);
  }
  return {
    adresse,
    posee: true,
    ...(listeRelais && { relais: lesRelais }),
    ...(lesReseaux.length > 0 && { reseaux: lesReseaux }),
    ...(listeNoms && { noms: lesNoms }),
    ...(typeof jetonFichier === 'string' && { jetonFichier }),
    ...(lesUtilisateurs && { utilisateurs: lesUtilisateurs }),
    identite,
  };
}

// Host et Origin admis : ceux d'avant (localhost, 127.0.0.1) plus l'adresse d'écoute, si posée.
// Le Set fond le cas `ecoute = 127.0.0.1`.
export function hotesAdmis(e: Ecoute, port: number): Set<string> {
  const hotes = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  if (e.posee) hotes.add(`${hoteUrl(e.adresse)}:${port}`);
  return hotes;
}

export const originesAdmises = (e: Ecoute, port: number): Set<string> =>
  new Set([...hotesAdmis(e, port)].map((h) => `http://${h}`));

// Le jeton du relais (#47) : le contenu du fichier, sans le saut de ligne final. Fichier 600 (ni groupe ni autres), non vide.
// Lu au démarrage ; le message d'erreur ne cite jamais le contenu.
export function lireJetonRelais(chemin: string): Buffer {
  let mode: number;
  try {
    mode = statSync(chemin).mode;
  } catch (e) {
    throw new ErreurEcoute(`\`relais_jeton_fichier\` illisible : ${chemin} (${(e as NodeJS.ErrnoException).code ?? 'erreur'})`);
  }
  if (mode & 0o077) throw new ErreurEcoute(`\`relais_jeton_fichier\` : ${chemin} est lisible par d'autres que son propriétaire (droits attendus : 600)`);
  const jeton = Buffer.from(readFileSync(chemin, 'utf8').replace(/\r?\n$/, ''), 'utf8');
  if (jeton.length < 16) throw new ErreurEcoute(`\`relais_jeton_fichier\` : ${chemin} contient moins de 16 octets`);
  return jeton;
}

// Comparaison à temps constant ; un en-tête absent, répété ou d'une autre longueur est refusé.
export function jetonValide(attendu: Buffer, recu: string | string[] | undefined): boolean {
  if (typeof recu !== 'string') return false;
  const b = Buffer.from(recu, 'utf8');
  return b.length === attendu.length && timingSafeEqual(b, attendu);
}

export type Admission = {
  hotes: ReadonlySet<string>;
  origines: ReadonlySet<string>;
  noms: ReadonlySet<string>;
  relais: ReadonlySet<string>;
  reseaux?: readonly Reseau[];
  jeton?: Buffer;
  utilisateurs?: ReadonlySet<string>; // posé = mode relais : seul un relais authentifié est admis
  identite: string;
};

export const admission = (e: Ecoute, port: number, jeton?: Buffer): Admission => ({
  hotes: hotesAdmis(e, port),
  origines: originesAdmises(e, port),
  noms: new Set(e.noms),
  relais: e.relais ?? new Set(),
  reseaux: e.reseaux,
  ...(jeton && { jeton }),
  ...(e.utilisateurs && { utilisateurs: e.utilisateurs }),
  identite: e.identite,
});

// Les motifs de refus : liste fermée de textes, jamais un en-tête ni un secret.
export const MOTIFS = {
  poste: 'adresse qui n\'est pas celle d\'un relais',
  jeton: 'jeton du relais absent ou faux',
  identiteAbsente: 'identité absente',
  identiteHorsListe: 'identité hors liste',
  hote: 'Host ou Origin non admis',
} as const;
export type Motif = (typeof MOTIFS)[keyof typeof MOTIFS];

// `identite` d'une requête admise : l'identité de la liste présentée par le relais (mode relais seulement), à disposition du serveur (#88).
export type Verdict = { classe: 'nom' | 'adresse'; identite?: string } | { refus: Motif; identite?: string };

// Une identité n'entre dans une ligne de journal que si elle a la forme d'une identité admissible ; sinon un en-tête forgé
// ou illisible ne sortirait pas tel quel.
export const identiteJournal = (i: string): string => (RE_IDENTITE.test(i) ? i : '(forme non admise)');

// Jugement d'une requête (page ou ouverture de WebSocket). Classe par l'adresse de sa socket, jamais par un en-tête.
// - Mode relais (`utilisateurs` posé) : la requête doit venir d'un relais listé, porter le jeton du relais, porter une identité de
//   la liste (en-tête `identite`, une seule valeur, comparaison exacte) ; Host = un des noms (sans port), Origin = https://<Host>.
//   Une requête d'une autre adresse est refusée : la porte de l'authentification n'a qu'une entrée, et l'en-tête d'identité
//   présenté par un client direct n'a aucun effet.
// - Hors relais (bouclage) : règles d'avant le relais, sans jeton ni identité ; l'en-tête d'identité n'est pas lu.
// Un nom n'est jamais dans `hotes` (tous portent `:<port>`) : hors relais, il est refusé de lui-même.
export function juger(
  a: Admission,
  source: string | undefined,
  hote: string | undefined,
  origine: string | undefined,
  exigee: boolean,
  jetonRecu?: string | string[],
  identiteRecue?: string | string[],
): Verdict {
  const ip = source === undefined ? null : canonique(source);
  const relaye = ip !== null && (a.relais.has(ip) || dansReseaux(a.reseaux, ip));
  if (a.utilisateurs) {
    if (!relaye) return { refus: MOTIFS.poste };
    if (!a.jeton || !jetonValide(a.jeton, jetonRecu)) return { refus: MOTIFS.jeton };
    if (typeof identiteRecue !== 'string' || identiteRecue === '') return { refus: MOTIFS.identiteAbsente };
    if (!a.utilisateurs.has(identiteRecue)) return { refus: MOTIFS.identiteHorsListe, identite: identiteRecue };
    return hote !== undefined && a.noms.has(hote) && (origine === undefined ? !exigee : origine === `https://${hote}`) ? { classe: 'nom', identite: identiteRecue } : { refus: MOTIFS.hote };
  }
  return hote !== undefined && a.hotes.has(hote) && (origine === undefined ? !exigee : a.origines.has(origine)) ? { classe: 'adresse' } : { refus: MOTIFS.hote };
}

// 'nom' : venue d'un relais authentifié ; 'adresse' : bouclage ; null : 403.
export function admettre(a: Admission, source: string | undefined, hote: string | undefined, origine: string | undefined, exigee: boolean, jetonRecu?: string | string[], identiteRecue?: string | string[]): 'nom' | 'adresse' | null {
  const v = juger(a, source, hote, origine, exigee, jetonRecu, identiteRecue);
  return 'classe' in v ? v.classe : null;
}

// CSP de la page. `nomme` : requête d'un relais, la WebSocket passe par TLS (wss) ; sinon, la chaîne d'avant octet pour octet.
export const cspPage = (scripts: string, hote: string, nomme: boolean): string =>
  `default-src 'self'; script-src ${scripts}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; ` +
  `font-src 'self' data:; connect-src 'self' ${nomme ? 'wss' : 'ws'}://${hote}; frame-src 'self'; ` +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";

// Politique de permissions (#135, mode appel étape 2), constante, indépendante de la config et des modules. Sur la page : le micro et la reconnaissance sur l'appareil
// sont fixés à « la page elle-même » (ce que le navigateur ferait sans en-tête), ces deux directives et rien d'autre. Sur toute réponse de `/cadre/` (les documents
// des modules, bac à sable sans `allow-same-origin`) : refus des deux. `on-device-speech-recognition` est le nom de la documentation relevée, non vu dans un navigateur.
export const PERMISSIONS_PAGE = 'microphone=(self), on-device-speech-recognition=(self)';
export const PERMISSIONS_CADRE = 'microphone=(), on-device-speech-recognition=()';

const FENETRE_MS = 60_000;
const PLAFOND = 1024;

// Journal des refus : au plus une ligne par adresse (et par motif, pour les requêtes jugées) et par minute, puis, à la purge, le
// compte des refus tus pendant la minute. Ne porte que des adresses, des motifs de la liste fermée MOTIFS, des nombres et, pour
// « identité hors liste », la première identité refusée (jamais un en-tête brut, ni un chemin, ni un jeton).
// L'heure est passée en argument : les tests n'attendent pas.
export class JournalRefus {
  // ponytail: plafond de 1 024 clés suivies, les suivantes se comptent en bloc dans `autres` ;
  // monter le plafond si un réseau légitime le dépasse. `autres` compte des connexions
  // (pas un ensemble d'adresses : la mémoire reste bornée).
  private fenetres = new Map<string, { debut: number; compte: number; adresse: string; motif?: string }>();
  private autres = { debut: 0, compte: 0 };

  refuser(adresse: string, maintenant: number, motif?: string, identite?: string): string | undefined {
    const cle = motif === undefined ? adresse : `${adresse}|${motif}`;
    const f = this.fenetres.get(cle);
    if (f && maintenant - f.debut < FENETRE_MS) {
      f.compte++;
      return undefined;
    }
    if (!f && this.fenetres.size >= PLAFOND) {
      if (this.autres.compte === 0 || maintenant - this.autres.debut >= FENETRE_MS) this.autres = { debut: maintenant, compte: 0 };
      this.autres.compte++;
      return undefined;
    }
    this.fenetres.set(cle, { debut: maintenant, compte: 0, adresse, motif });
    if (motif === undefined) return `connexion refusée : ${adresse}`;
    return `requête refusée : ${adresse} (${motif}${identite === undefined ? '' : ` : ${identiteJournal(identite)}`})`;
  }

  purger(maintenant: number): string[] {
    const lignes: string[] = [];
    for (const [cle, f] of this.fenetres) {
      if (maintenant - f.debut < FENETRE_MS) continue;
      if (f.compte > 0) lignes.push(f.motif === undefined ? `connexions refusées : ${f.adresse}, ${f.compte} en 60 s` : `requêtes refusées : ${f.adresse} (${f.motif}), ${f.compte} en 60 s`);
      this.fenetres.delete(cle);
    }
    if (this.autres.compte > 0 && maintenant - this.autres.debut >= FENETRE_MS) {
      lignes.push(`connexions refusées : ${this.autres.compte} autres adresses en 60 s`);
      this.autres = { debut: 0, compte: 0 };
    }
    return lignes;
  }
}
