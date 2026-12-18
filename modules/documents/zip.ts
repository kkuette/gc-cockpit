// Lecteur zip borné, écrit avec la bibliothèque standard. Une archive Office est un zip, et un zip piégé annonce de
// petites tailles qu'il ne tient pas : on DÉCOMPRESSE vraiment, avec `maxOutputLength` égal au budget restant, donc la
// borne porte sur les octets réels, jamais sur les tailles déclarées. Le répertoire central est lu en premier (nombre
// d'entrées borné) ; méthodes 0 (stocké) et 8 (deflate) seulement ; zip64, chiffrement et noms douteux refusés.
// Toute irrégularité lève ErreurZip, au message fixe : rien du fichier n'en sort.
import { constants, crc32, inflateRawSync } from 'node:zlib';
import { MAX_DECOMPRESSE, MAX_ENTREES_ZIP } from './bornes.ts';

export class ErreurZip extends Error {
  constructor() {
    super('archive refusée');
  }
}
const refus = (): never => {
  throw new ErreurZip();
};

interface Entree {
  nom: string;
  methode: number;
  compresse: number;
  taille: number; // déclarée
  crc: number;
  debut: number; // de l'en-tête local
}

export class Zip {
  readonly entrees = new Map<string, Entree>();
  restant = MAX_DECOMPRESSE; // budget d'octets décompressés, partagé entre toutes les extractions
  readonly #buf: Buffer;

  constructor(buf: Buffer, budget = MAX_DECOMPRESSE) {
    this.#buf = buf;
    this.restant = budget;
    // fin du répertoire central : signature 0x06054b50, dans les 64 Kio + 22 derniers octets
    let e = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        e = i;
        break;
      }
    }
    if (e < 0) refus();
    const total = buf.readUInt16LE(e + 10);
    const taille = buf.readUInt32LE(e + 12);
    const debut = buf.readUInt32LE(e + 16);
    if (total === 0xffff || taille === 0xffffffff || debut === 0xffffffff) refus(); // zip64
    if (total > MAX_ENTREES_ZIP || debut + taille > e) refus();
    let p = debut;
    for (let i = 0; i < total; i++) {
      if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) refus();
      const flags = buf.readUInt16LE(p + 8);
      const nom = buf.toString('utf8', p + 46, p + 46 + buf.readUInt16LE(p + 28));
      const suite = 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
      const ent: Entree = { nom, methode: buf.readUInt16LE(p + 10), compresse: buf.readUInt32LE(p + 20), taille: buf.readUInt32LE(p + 24), crc: buf.readUInt32LE(p + 16), debut: buf.readUInt32LE(p + 42) };
      if (flags & 1) refus(); // chiffrée
      if (ent.methode !== 0 && ent.methode !== 8) refus();
      if (!nom || nom.includes('\0') || nom.startsWith('/') || nom.split('/').includes('..') || this.entrees.has(nom)) refus();
      this.entrees.set(nom, ent);
      p += suite;
      if (p > e) refus();
    }
  }

  // Décompresse une entrée (et rend ses octets), ou refuse. L'entrée compte contre le budget.
  extraire(nom: string): Buffer {
    const e = this.entrees.get(nom);
    if (!e) return refus();
    const b = this.#buf;
    if (e.debut + 30 > b.length || b.readUInt32LE(e.debut) !== 0x04034b50) refus();
    const d = e.debut + 30 + b.readUInt16LE(e.debut + 26) + b.readUInt16LE(e.debut + 28);
    if (d + e.compresse > b.length) refus();
    const donnees = b.subarray(d, d + e.compresse);
    let out: Buffer;
    if (e.methode === 0) {
      out = donnees;
      if (out.length > this.restant) refus();
    } else {
      try {
        out = inflateRawSync(donnees, { maxOutputLength: Math.max(1, this.restant), finishFlush: constants.Z_SYNC_FLUSH });
      } catch {
        return refus();
      }
    }
    if (out.length !== e.taille || crc32(out) !== e.crc) refus(); // la taille déclarée doit être la vraie
    this.restant -= out.length;
    return out;
  }

  // Prouve que TOUTE l'archive tient sous le budget (Word : mammoth relit ensuite l'archive, déjà prouvée sous la borne).
  tout(): void {
    for (const nom of this.entrees.keys()) if (!nom.endsWith('/')) this.extraire(nom);
  }
}
