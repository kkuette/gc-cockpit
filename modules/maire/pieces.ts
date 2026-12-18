// Pièces jointes au maire (gc-cockpit#54) : réception morceau par morceau, stockage, réservation à l'envoi et service
// des vignettes. Logique du module, sans le cœur ni `Maire` : les tests la pilotent sur un dossier temporaire.
//
// Cycle d'une pièce : `debut` (nom, type, taille) → `morceau` ×N (dans l'ordre, écrits aussitôt dans `.<id>.part`) →
// `fin` (taille et empreinte SHA-256 vérifiées, renommage en `<id>-<nom>`) → `prendre` à l'envoi du message (réserve :
// deux envois de la même pièce ne partent pas) → `marquer` quand le maire a reçu le message, `liberer` sinon.
// Une erreur de réception efface l'envoi. Le dossier du jour est en 700, les fichiers en 600. Les erreurs sont des
// `ErreurMaire` sans contenu de fichier ni chemin. Le fichier ne sort jamais de la machine.
//
// Maire dans un autre conteneur (#114) : le magasin reste UN (les bornes sont celles de l'instance, tous maires confondus) mais range
// chaque pièce dans le rangement de son maire. Sans clé `pieces`, c'est `<état>/pieces`, avec les appels de fichier d'avant, à l'octet.
// Avec la clé (`inscrire`), c'est `<dossier>/pieces/<jour>/` d'un volume que le maire lit : la racine n'est jamais créée ni « chmodée »
// (elle est au volume), aucun lien n'est suivi (`lstat` des dossiers, `O_NOFOLLOW` à l'ouverture, « fichier ordinaire » vérifié sur le
// descripteur), le bit setgid est gardé, et les droits sont 700/600 (défaut) ou 750/640 (`lecture: "groupe"`), jamais d'accès « autres ».
import { createHash, randomBytes, type Hash } from 'node:crypto';
import {
  accessSync,
  appendFileSync,
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { ErreurMaire } from './file.ts';
import {
  ABANDON_MS,
  GARDE_RECUE_MS,
  ligne,
  MAX_EN_COURS,
  MAX_PIECE,
  MAX_PIECES,
  MAX_RANG,
  MORCEAU,
  nettoyer,
  reconnaitre,
  typeDeNom,
} from './regles-pieces.ts';

const RE_ID = /^[0-9a-f]{16}$/;
const RE_JOUR = /^\d{4}-\d\d-\d\d$/;
const RE_CHEMIN = /^pieces\/(\d{4}-\d\d-\d\d)\/([0-9a-f]{16})$/;
// `pieces/<projet>.<maire>/<jour>/<id>` : l'adresse d'une pièce rangée chez un maire à clé (grammaire d'identité de `identite.ts`).
const RE_CHEMIN_MAIRE = /^pieces\/([a-z][a-z0-9-]{0,23})\.([a-z][a-z0-9-]{0,23})\/(\d{4}-\d\d-\d\d)\/([0-9a-f]{16})$/;
const RE_PART = /^\.[0-9a-f]{16}\.part$/;
// Une page fermée ou rechargée laisse ses pièces reçues : elle n'en connaît plus l'id, le serveur les efface seul.
const ORPHELINES = 'envoie ou retire les précédentes ; celles qu’une page fermée ou rechargée a laissées s’effacent d’elles-mêmes au bout d’une heure au plus';
const MAX_ENVOYEES = 1000; // ids gardés pour répondre « déjà envoyée »

// Où une pièce est écrite (`ecrit`, vue du cockpit) et sous quel chemin le maire la lit (`vu`). `partage` : volume du maire, jamais celui du cockpit.
interface Rangement {
  ecrit: string;
  vu: string;
  partage: boolean;
  racine: string; // la racine du volume partagé (vide pour le rangement d'instance) : jamais créée ni « chmodée »
  modeDossier: number;
  modeFichier: number;
}

export interface PiecesDuMaire {
  dossier: string;
  chezLeMaire: string;
  lecture: 'proprietaire' | 'groupe';
}

interface Piece {
  id: string;
  nom: string; // nettoyé
  type: string;
  taille: number;
  jour: string;
  etat: 'cours' | 'recue';
  recu: number; // octets écrits
  rang: number; // prochain morceau attendu
  hash: Hash;
  reservee: boolean; // prise par un envoi en cours
  t: number; // dernier usage (ms)
  maire: string | null; // l'identité qui l'a commencée (#114) ; `null` : instance locale, sans maire désigné
  rangement: Rangement;
}

export interface PieceRecue {
  id: string;
  nom: string;
  type: string;
  taille: number;
  jour: string;
}

const jourLocal = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export class Pieces {
  private readonly pieces = new Map<string, Piece>();
  private readonly envoyees = new Map<string, string | null>(); // id → maire de la pièce (#114 : une pièce d'un autre maire n'est jamais « déjà envoyée » pour celui-ci)
  private readonly partages = new Map<string, Rangement>(); // identité → rangement de ce maire (clé `pieces`)

  // `dossier` : `<état de l'instance>/pieces` ; vide = pas de dossier d'état, aucune pièce acceptée dans le rangement d'instance.
  readonly dossier: string;
  private readonly instance: Rangement;
  private readonly maintenant: () => number;
  constructor(dossier: string, maintenant: () => number = Date.now) {
    this.dossier = dossier;
    this.maintenant = maintenant;
    this.instance = { ecrit: dossier, vu: dossier, partage: false, racine: '', modeDossier: 0o700, modeFichier: 0o600 };
  }

  // Le rangement d'un maire à clé (#114) : appelé une fois par `demarrer` pour chaque maire qui en porte une, avant toute pièce.
  inscrire(identite: string, p: PiecesDuMaire): void {
    const groupe = p.lecture === 'groupe';
    this.partages.set(identite, {
      ecrit: join(p.dossier, 'pieces'),
      vu: join(p.chezLeMaire, 'pieces'),
      partage: true,
      racine: p.dossier,
      modeDossier: groupe ? 0o750 : 0o700,
      modeFichier: groupe ? 0o640 : 0o600,
    });
  }
  private rangementDe(maire: string | null | undefined): Rangement {
    return (maire ? this.partages.get(maire) : undefined) ?? this.instance;
  }

  private part(p: Piece) {
    return join(p.rangement.ecrit, p.jour, `.${p.id}.part`);
  }
  private final(p: Piece) {
    return join(p.rangement.ecrit, p.jour, `${p.id}-${p.nom}`);
  }
  private effacer(p: Piece): void {
    this.pieces.delete(p.id);
    rmSync(this.part(p), { force: true });
    rmSync(this.final(p), { force: true });
  }
  private trouver(id: string, etat?: Piece['etat']): Piece {
    const p = RE_ID.test(id) ? this.pieces.get(id) : undefined;
    if (!p || (etat && p.etat !== etat)) throw new ErreurMaire(404, 'pièce inconnue ou inachevée');
    return p;
  }

  // Début d'un envoi. `type` est celui que la page a déterminé avec `reconnaitre` : il doit être celui du nom.
  // `cible.maire` (#114) : l'identité qui commence la pièce ; absent ou `null` = rangement d'instance, pièce sans maire (les appels d'avant).
  debut(a: { nom: string; type: string; taille: number }, cible?: { maire: string | null }): { id: string; nom: string } {
    const maire = cible?.maire ?? null;
    const rangement = this.rangementDe(maire);
    if (!rangement.partage && !this.dossier) throw new ErreurMaire(503, 'pas de dossier d’état : les pièces jointes sont indisponibles');
    const nom = nettoyer(a.nom);
    const t = typeDeNom(nom);
    if ('refus' in t) throw new ErreurMaire(415, t.refus);
    if (t.type !== a.type) throw new ErreurMaire(415, `type annoncé (${a.type.slice(0, 60)}) différent de celui du nom`);
    if (!Number.isInteger(a.taille) || a.taille <= 0) throw new ErreurMaire(400, 'taille invalide ou fichier vide');
    if (a.taille > MAX_PIECE) throw new ErreurMaire(413, 'pièce trop grosse (25 Mio au plus)');
    let total = a.taille;
    for (const p of this.pieces.values()) total += p.taille;
    if (this.pieces.size >= MAX_PIECES) throw new ErreurMaire(429, `trop de pièces non envoyées (${MAX_PIECES} au plus) : ${ORPHELINES}`);
    if (total > MAX_EN_COURS) throw new ErreurMaire(429, `trop d’octets de pièces non envoyées (200 Mio au plus) : ${ORPHELINES}`);
    const id = randomBytes(8).toString('hex');
    const maintenant = this.maintenant();
    const jour = jourLocal(maintenant);
    try {
      if (rangement.partage) this.preparer(rangement, jour);
      else {
        mkdirSync(join(this.dossier, jour), { recursive: true, mode: 0o700 });
        chmodSync(this.dossier, 0o700);
        chmodSync(join(this.dossier, jour), 0o700);
      }
    } catch {
      throw new ErreurMaire(503, 'dossier des pièces inaccessible');
    }
    this.pieces.set(id, { id, nom, type: t.type, taille: a.taille, jour, etat: 'cours', recu: 0, rang: 0, hash: createHash('sha256'), reservee: false, t: maintenant, maire, rangement });
    return { id, nom };
  }

  // Dossiers d'un volume partagé (#114) : la racine existe déjà et est inscriptible, ou la pièce est refusée (jamais créée, jamais « chmodée ») ;
  // `pieces/` puis `pieces/<jour>/` sont créés non récursivement par le cockpit, jugés par `lstat` (ni lien, ni fichier), et mis en droits
  // SEULEMENT si leur mode diffère de celui voulu, par un descripteur ouvert sans suivre de lien. Le bit setgid de la racine d'un volume
  // partagé est gardé. Toute faute lève : l'appelant en fait « dossier des pièces inaccessible », sans repli vers `<état>/pieces`.
  private preparer(r: Rangement, jour: string): void {
    if (!statSync(r.racine).isDirectory()) throw new Error('racine');
    accessSync(r.racine, constants.W_OK);
    for (const chemin of [r.ecrit, join(r.ecrit, jour)]) {
      let st = lstatOuNull(chemin);
      if (!st) {
        mkdirSync(chemin, { mode: r.modeDossier });
        st = lstatSync(chemin);
      }
      if (!st.isDirectory()) throw new Error('pas un dossier'); // un lien n'est pas un dossier pour `lstat`
      const voulu = (st.mode & 0o2000) | r.modeDossier;
      if ((st.mode & 0o7777) !== voulu) {
        const fd = openSync(chemin, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
        try {
          fchmodSync(fd, voulu);
        } finally {
          closeSync(fd);
        }
      }
    }
  }

  // Un morceau, dans l'ordre. Toute faute efface l'envoi : la page recommence par `debut`.
  morceau(a: { id: string; rang: number; donnees: string }): { recu: number } {
    const p = this.trouver(a.id, 'cours');
    const casse = (code: number, msg: string): never => {
      this.effacer(p);
      throw new ErreurMaire(code, msg);
    };
    if (a.rang !== p.rang) casse(409, `morceau hors ordre (attendu ${p.rang}, reçu ${a.rang})`);
    if (a.rang > MAX_RANG || a.rang >= Math.ceil(p.taille / MORCEAU)) casse(413, 'trop de morceaux pour la taille annoncée');
    const o = Buffer.from(a.donnees, 'base64');
    if (!o.length || o.toString('base64') !== a.donnees) casse(400, 'morceau vide ou base64 invalide');
    if (p.recu + o.length > p.taille) casse(413, 'plus d’octets que la taille annoncée');
    if (o.length !== MORCEAU && p.recu + o.length !== p.taille) casse(400, 'morceau de taille inattendue');
    if (a.rang === 0) {
      const r = reconnaitre(p.nom, o);
      if ('refus' in r) casse(415, r.refus);
    }
    try {
      if (p.rangement.partage) this.ecrirePartage(p, o);
      else appendFileSync(this.part(p), o, { mode: 0o600 });
    } catch {
      casse(503, 'écriture de la pièce impossible');
    }
    p.hash.update(o);
    p.recu += o.length;
    p.rang++;
    p.t = this.maintenant();
    return { recu: p.recu };
  }

  // Volume partagé : le premier morceau crée le `.part` (O_EXCL : jamais un fichier ou un lien déjà là) à un mode qui ne dépend pas du `umask` ;
  // les suivants l'ouvrent sans suivre de lien et vérifient sur le descripteur que c'est un fichier ordinaire.
  private ecrirePartage(p: Piece, o: Buffer): void {
    const f = this.part(p);
    const fd =
      p.rang === 0
        ? openSync(f, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, p.rangement.modeFichier)
        : openSync(f, constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW);
    try {
      if (p.rang === 0) fchmodSync(fd, p.rangement.modeFichier);
      else if (!fstatSync(fd).isFile()) throw new Error('pas un fichier');
      let ecrit = 0;
      while (ecrit < o.length) ecrit += writeSync(fd, o, ecrit);
    } finally {
      closeSync(fd);
    }
  }

  // Fin : tout est arrivé et l'empreinte est celle du fichier d'origine, sinon l'envoi est effacé.
  fin(a: { id: string; sha256: string }): PieceRecue {
    const p = this.trouver(a.id, 'cours');
    if (p.recu !== p.taille || p.rang === 0) {
      this.effacer(p);
      throw new ErreurMaire(409, 'morceau manquant : la pièce est incomplète');
    }
    if (p.hash.digest('hex') !== a.sha256.toLowerCase()) {
      this.effacer(p);
      throw new ErreurMaire(400, 'empreinte fausse : le fichier reçu n’est pas celui envoyé');
    }
    try {
      if (p.rangement.partage) {
        if (!lstatSync(this.part(p)).isFile()) throw new Error('pas un fichier'); // un lien posé entre deux morceaux : refusé, la cible n'est pas touchée
      } else chmodSync(this.part(p), 0o600);
      renameSync(this.part(p), this.final(p)); // `rename` ne suit pas de lien
    } catch {
      this.effacer(p);
      throw new ErreurMaire(503, 'écriture de la pièce impossible');
    }
    p.etat = 'recue';
    p.t = this.maintenant();
    return { id: p.id, nom: p.nom, type: p.type, taille: p.taille, jour: p.jour };
  }

  // Retirer une pièce avant l'envoi : effacée, en cours ou reçue. Une pièce déjà montrée au maire reste (hors ticket).
  annuler(id: string): { ok: true } {
    const p = RE_ID.test(id) ? this.pieces.get(id) : undefined;
    if (p?.reservee) throw new ErreurMaire(409, 'pièce en cours d’envoi');
    if (p) this.effacer(p);
    return { ok: true };
  }

  // Envoi d'un message (1/2) : vérifie que chaque pièce est reçue en entier et libre, la réserve, rend sa ligne. Rien
  // ne s'intercale jusqu'à `marquer` ou `liberer` : un second envoi des mêmes ids voit « déjà envoyée ».
  // `identite` (#114) : le maire qui envoie. Une pièce n'est prise que par le maire qui l'a commencée (ou, pour une pièce sans maire, par un maire
  // qui n'a pas de rangement partagé) ; sinon la MÊME `404` qu'une pièce inconnue, jugée pour tout le lot AVANT de réserver quoi que ce soit.
  // Sans `identite` : le rangement d'instance, pièces sans maire (les appels d'avant). La ligne porte le chemin que le MAIRE voit (`vu`).
  prendre(ids: string[], identite?: string): string[] {
    if (!this.dossier && this.partages.size === 0) throw new ErreurMaire(503, 'pas de dossier d’état : les pièces jointes sont indisponibles');
    if (new Set(ids).size !== ids.length) throw new ErreurMaire(400, 'pièce citée deux fois');
    const a = (p: { maire: string | null }) => (identite === undefined ? p.maire === null : p.maire === identite || (p.maire === null && !this.partages.has(identite)));
    const lot = ids.map((id) => {
      if (this.envoyees.has(id)) {
        if (!a({ maire: this.envoyees.get(id) ?? null })) throw new ErreurMaire(404, 'pièce inconnue ou inachevée');
        throw new ErreurMaire(409, 'pièce déjà envoyée');
      }
      const p = this.trouver(id, 'recue');
      if (!a(p)) throw new ErreurMaire(404, 'pièce inconnue ou inachevée');
      if (p.reservee) throw new ErreurMaire(409, 'pièce déjà envoyée (envoi en cours)');
      return p;
    });
    for (const p of lot) p.reservee = true;
    return lot.map((p) => ligne({ nom: p.nom, type: p.type, taille: p.taille, chemin: join(p.rangement.vu, p.jour, `${p.id}-${p.nom}`) }));
  }

  // Envoi (2/2) : le maire a reçu le message → les pièces sont envoyées, elles restent sur le disque.
  marquer(ids: string[]): void {
    for (const id of ids) {
      this.envoyees.set(id, this.pieces.get(id)?.maire ?? null);
      this.pieces.delete(id);
    }
    for (const id of this.envoyees.keys()) {
      if (this.envoyees.size <= MAX_ENVOYEES) break;
      this.envoyees.delete(id);
    }
  }

  // Envoi refusé après coup (question ouverte, session inconnue…) : les pièces restent à envoyer.
  liberer(ids: string[]): void {
    for (const id of ids) {
      const p = this.pieces.get(id);
      if (p) {
        p.reservee = false;
        p.t = this.maintenant();
      }
    }
  }

  // Document d'une vignette (`pieces/<jour>/<id>`, ou `pieces/<projet>.<maire>/<jour>/<id>` pour un maire à clé), retrouvé par son id dans le dossier
  // du jour, jamais par un nom reçu. Le type vient du nom et des premiers octets du fichier : une image part en `image/*`, tout le reste en
  // `application/octet-stream` et en téléchargement. Introuvable, inachevé ou douteux : null.
  document(chemin: string): { type: string; corps: Uint8Array; telechargement?: boolean } | null {
    const c = this.resoudre(chemin);
    const f = c ? this.fichier(c, true) : null;
    if (!f) return null;
    try {
      const corps = f.corps ?? readFileSync(f.fichier as string);
      const r = reconnaitre(f.nom, corps.subarray(0, 4096));
      if ('refus' in r) return null;
      return r.genre === 'image' ? { type: r.type, corps } : { type: 'application/octet-stream', corps, telechargement: true };
    } catch {
      return null;
    }
  }

  // Le fichier final d'une pièce reçue : ni lien, ni fichier caché, ni `.part`. `identite` (#114) : le rangement de ce maire s'il en a un (clé `pieces`).
  existe(jour: string, id: string, identite?: string): boolean {
    const r = identite ? this.partages.get(identite) : undefined;
    if (r) return !!this.fichier({ r, jour, id }, false);
    return !!this.fichier({ r: this.instance, jour, id }, false);
  }

  // Où chercher l'adresse d'un document : le rangement d'instance, ou celui d'un maire à clé (un maire sans clé n'a pas d'adresse propre).
  private resoudre(chemin: string): { r: Rangement; jour: string; id: string } | null {
    const m = RE_CHEMIN.exec(chemin);
    if (m) return this.dossier ? { r: this.instance, jour: m[1], id: m[2] } : null;
    const n = RE_CHEMIN_MAIRE.exec(chemin);
    const r = n ? this.partages.get(`${n[1]}/${n[2]}`) : undefined;
    return n && r ? { r, jour: n[3], id: n[4] } : null;
  }

  private fichier(c: { r: Rangement; jour: string; id: string }, lire: boolean): { fichier?: string; nom: string; corps?: Buffer } | null {
    if (!c.r.partage) {
      if (!this.dossier || !RE_ID.test(c.id) || !RE_JOUR.test(c.jour)) return null;
      const dossier = join(this.dossier, c.jour);
      try {
        const nom = readdirSync(dossier).find((n) => n.startsWith(`${c.id}-`));
        if (!nom) return null;
        const fichier = join(dossier, nom);
        return lstatSync(fichier).isFile() ? { fichier, nom: nom.slice(17) } : null;
      } catch {
        return null;
      }
    }
    // Volume partagé : ni dossier ni fichier qui soit un lien ; le fichier s'ouvre sans suivre de lien ni attendre (un FIFO ne bloque pas) et se
    // juge sur le descripteur (fichier ordinaire, taille bornée) avant toute lecture.
    if (!RE_ID.test(c.id) || !RE_JOUR.test(c.jour)) return null;
    try {
      const dossier = join(c.r.ecrit, c.jour);
      for (const d of [c.r.ecrit, dossier]) if (!lstatSync(d).isDirectory()) return null;
      const nom = readdirSync(dossier).find((n) => n.startsWith(`${c.id}-`));
      if (!nom) return null;
      const fd = openSync(join(dossier, nom), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const st = fstatSync(fd);
        if (!st.isFile() || st.size > MAX_PIECE) return null;
        if (!lire) return { nom: nom.slice(17) };
        const corps = Buffer.alloc(st.size);
        let lu = 0;
        while (lu < st.size) {
          const n = readSync(fd, corps, lu, st.size - lu, lu);
          if (n === 0) break;
          lu += n;
        }
        return lu === st.size ? { nom: nom.slice(17), corps } : null;
      } finally {
        closeSync(fd);
      }
    } catch {
      return null;
    }
  }

  // Une fois par minute : un envoi muet depuis ABANDON_MS, une pièce reçue et jamais envoyée depuis GARDE_RECUE_MS.
  menage(maintenant = this.maintenant()): number {
    let n = 0;
    for (const p of [...this.pieces.values()]) {
      const delai = p.etat === 'cours' ? ABANDON_MS : GARDE_RECUE_MS;
      if (!p.reservee && maintenant - p.t >= delai) {
        this.effacer(p);
        n++;
      }
    }
    return n;
  }

  // Au démarrage : un `.part` ne peut venir que d'un processus précédent, dont l'état en mémoire est perdu. Le rangement d'instance comme avant,
  // puis chaque rangement partagé (#114) : on ne descend que dans des dossiers qui ne sont pas des liens, on n'efface que des `.part` (un lien
  // nommé `.part` est effacé comme lien, sa cible n'est pas touchée) ; une racine absente ou illisible est sautée sans arrêter les autres.
  purger(): number {
    let n = 0;
    if (this.dossier) {
      try {
        for (const j of readdirSync(this.dossier)) {
          if (!RE_JOUR.test(j)) continue;
          for (const f of readdirSync(join(this.dossier, j))) {
            if (RE_PART.test(f)) {
              rmSync(join(this.dossier, j, f), { force: true });
              n++;
            }
          }
        }
      } catch {
        /* pas encore de dossier : rien à purger */
      }
    }
    for (const r of this.partages.values()) {
      try {
        if (!lstatSync(r.ecrit).isDirectory()) continue;
        for (const j of readdirSync(r.ecrit)) {
          if (!RE_JOUR.test(j)) continue;
          const jour = join(r.ecrit, j);
          if (!lstatSync(jour).isDirectory()) continue;
          for (const f of readdirSync(jour)) {
            if (RE_PART.test(f)) {
              rmSync(join(jour, f), { force: true });
              n++;
            }
          }
        }
      } catch {
        /* racine absente ou illisible : sautée */
      }
    }
    return n;
  }
}

const lstatOuNull = (chemin: string) => {
  try {
    return lstatSync(chemin);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
};
