// Conversion d'Office dans un worker_thread du processus du module (jamais dans le cœur) : tas borné, `execArgv` vide,
// `terminate()` au bout du délai. Le worker reçoit les OCTETS déjà lus (borne MAX_FICHIER), jamais un chemin : il ne
// touche pas le disque. Toute erreur de conversion est remplacée par un message FIXE : mammoth et xmldom mettent parfois
// un fragment du contenu dans les leurs, qui ne doivent sortir ni en erreur ni au journal.
import { Worker } from 'node:worker_threads';
import { DELAI_CONVERSION_MS, TAS_CONVERSION_MO } from './bornes.ts';

export type TypeOffice = 'word' | 'excel' | 'powerpoint';
// Word : le HTML (pour le cadre isolé) et la liste de ses titres, chacun avec l'`id` posé dans le HTML. PowerPoint :
// des diapositives en données (le texte est brut, une image est un `data:` ou `null` : « image non montrée »).
export interface Titre {
  id: string; // `t<n>`, l'ancre du titre dans le HTML du cadre
  niveau: 1 | 2 | 3;
  texte: string;
}
export type Morceau = { t: string } | { img: string | null };
export interface Diapo {
  titre: string;
  elements: Morceau[];
}
export type Resultat = { html: string; titres: Titre[] } | { feuilles: { nom: string; lignes: string[][]; coupe: boolean }[] } | { diapos: Diapo[] };
export type Echec = 'conversion impossible' | 'conversion trop longue';

export interface Options {
  delaiMs?: number;
  script?: URL; // le worker : office.ts ; un test en passe un autre (bloquant, qui plante…)
}
const SCRIPT = new URL('./office.ts', import.meta.url);

export function convertir(octets: Buffer, type: TypeOffice, o: Options = {}): Promise<Resultat> {
  return new Promise((ok, ko: (e: Echec) => void) => {
    let fini = false;
    const w = new Worker(o.script ?? SCRIPT, { workerData: { octets, type }, resourceLimits: { maxOldGenerationSizeMb: TAS_CONVERSION_MO }, execArgv: [], stdout: false, stderr: false });
    const clore = (suite: () => void) => {
      if (fini) return;
      fini = true;
      clearTimeout(minuteur);
      void w.terminate();
      suite();
    };
    const minuteur = setTimeout(() => clore(() => ko('conversion trop longue')), o.delaiMs ?? DELAI_CONVERSION_MS);
    w.once('message', (m: { ok: true; resultat: Resultat } | { ok: false }) => clore(() => (m.ok ? ok(m.resultat) : ko('conversion impossible'))));
    w.once('error', () => clore(() => ko('conversion impossible')));
    w.once('exit', () => clore(() => ko('conversion impossible')));
  });
}

// Résultats mis en cache par (chemin réel, mtime, taille) : 8 au plus, le plus ancien sort.
export class CacheConversion {
  readonly #m = new Map<string, Resultat>();
  async obtenir(cle: string, calcul: () => Promise<Resultat>): Promise<Resultat> {
    const v = this.#m.get(cle);
    if (v) {
      this.#m.delete(cle);
      this.#m.set(cle, v);
      return v;
    }
    const r = await calcul();
    this.#m.set(cle, r);
    while (this.#m.size > 8) this.#m.delete(this.#m.keys().next().value as string);
    return r;
  }
}
