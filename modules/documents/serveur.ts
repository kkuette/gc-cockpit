// Module documents : lecteur de fichiers en LECTURE SEULE, sous des racines déclarées (config `racines`, vide =
// inactif : aucune commande ne lit le disque). Il garde seul les racines, la résolution des chemins, la liste des
// secrets, l'arbre, la lecture, la conversion (dans ce processus, jamais dans le cœur) et les adresses signées.
// Les autres modules lui demandent `resoudre` (maire, city) puis posent un lien `#documents/<chemin>`.
// Rien n'est écrit sur disque (les récents vivent en mémoire). Aucun chemin ni contenu dans le journal ni dans une
// erreur : un refus rend `null`. Page wiki : « Module documents ».
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import type { Commande, Contexte, Document, ModuleServeur } from '../../serveur/src/contrat.ts';
import { DUREE_ID_MS, MAX_CHEMIN, MAX_CHEMINS, MAX_FICHIER, MAX_ID, MAX_LIEN_BLOCS, MAX_RECENTS, MAX_REPONSE, MAX_TEXTE } from './bornes.ts';
import { analyser as analyserCsv, separateur } from './csv.ts';
import { chargerRacines, racinesVoulues, type Disque, disqueReel, fil, lireOctets, lister, ouvrirFichier, type Etape, type Ouvert, type Racine, sansLigne, situerDossier } from './racines.ts';
import { CacheConversion, convertir, type Diapo, type Echec, type Options as OptionsConversion, type Resultat } from './conversion.ts';
import { pageHtml, pageOffice } from './html.ts';
import { attrsTheme, PALETTES, pageVisionneuse } from './pdf.ts';
import { extension, MIME_IMAGE, rendu as rendreType, type Rendu, signature } from './types.ts';
import { lireYaml } from './yaml.ts';

interface Etat {
  racines: Racine[];
  interdits: string[];
}
export interface Recent {
  chemin: string;
  nom: string;
  type: Rendu;
  taille: number;
  ts: number;
}
export interface Carte {
  brut?: string; // le chemin tel que demandé (résoudre), pour que l'appelant sache quelle chaîne est devenue ce document
  chemin: string;
  nom: string;
  type: Rendu;
  taille: number;
  ligne?: number;
}

const VARIANTES = ['brut', 'html', 'html-scripts', 'pdf', 'word'];
const S_CHEMIN = { type: 'string', minLength: 1, maxLength: MAX_CHEMIN };

// Une réponse `ouvrir` ne dépasse jamais MAX_REPONSE une fois sérialisée : on rogne d'abord ce qui est redondant
// (l'arbre de valeurs, qui se refait depuis le texte), puis les lignes, puis le texte.
export function plafonner<T extends Record<string, unknown>>(r: T): T {
  const taille = () => JSON.stringify(r).length;
  const x = r as Record<string, unknown>;
  for (let i = 0; i < 40 && taille() > MAX_REPONSE; i++) {
    if (x.valeur !== undefined) delete x.valeur;
    else if (Array.isArray(x.lignes) && x.lignes.length > 1) {
      x.lignes = x.lignes.slice(0, Math.floor(x.lignes.length / 2));
      x.coupe = true;
    } else if (Array.isArray(x.feuilles) && x.feuilles.length > 0) {
      for (const f of x.feuilles as { lignes: unknown[]; coupe?: boolean }[]) {
        f.lignes = f.lignes.slice(0, Math.floor(f.lignes.length / 2));
        f.coupe = true;
      }
    } else if (typeof x.texte === 'string' && x.texte.length > 1024) {
      x.texte = x.texte.slice(0, Math.floor(x.texte.length / 2));
      x.coupe = true;
    } else break;
  }
  return r;
}

// Les diapositives d'un PowerPoint sous le plafond d'une réponse, SANS toucher au résultat (il est en cache). D'abord
// les diapositives en trop (par la fin, le plus grand nombre qui tient une fois toutes les images remplacées par
// `null`), puis les images, dans l'ordre, tant que le budget le permet : une image trop grosse devient `null`, les
// suivantes qui tiennent restent. `coupe` dit que des diapositives manquent.
export function bornerDiapos(base: Record<string, unknown>, diapos: readonly Diapo[]): { diapos: Diapo[]; coupe: boolean } {
  const sansImages = (k: number): Diapo[] => diapos.slice(0, k).map((d) => ({ titre: d.titre, elements: d.elements.map((m) => ('img' in m ? { img: null } : m)) }));
  const taille = (k: number): number => JSON.stringify({ ...base, diapos: sansImages(k), coupe: true }).length;
  let k = diapos.length;
  if (taille(k) > MAX_REPONSE) {
    let [bas, haut] = [0, k - 1]; // le plus grand nombre de diapositives qui tient (0 si même une seule ne tient pas)
    while (bas < haut) {
      const milieu = Math.ceil((bas + haut) / 2);
      if (taille(milieu) <= MAX_REPONSE) bas = milieu;
      else haut = milieu - 1;
    }
    k = bas;
  }
  let reste = MAX_REPONSE - taille(k);
  const out = diapos.slice(0, k).map((d) => ({
    titre: d.titre,
    elements: d.elements.map((m) => {
      if (!('img' in m) || m.img === null) return m;
      const surcout = m.img.length - 2; // `"…"` à la place de `null`
      if (surcout > reste) return { img: null };
      reste -= surcout;
      return m;
    }),
  }));
  return { diapos: out, coupe: k < diapos.length };
}

// `conv` : le délai et le worker de conversion, que seuls les tests changent.
export function creer(disque: Disque = disqueReel, conv: OptionsConversion = {}): ModuleServeur {
  const cache = new CacheConversion();
  let charge: Promise<Etat> | undefined;
  const etat = (ctx: Contexte): Promise<Etat> =>
    (charge ??= (async () => {
      const racines = await chargerRacines(racinesVoulues(ctx.config['racines'], ctx.projets), disque, ctx.journal);
      const interdits: string[] = [];
      if (racines.length > 0 && ctx.instance.etat) interdits.push(await realpath(ctx.instance.etat).catch(() => ctx.instance.etat));
      ctx.journal(`documents : ${racines.length} racine(s) active(s)`);
      return { racines, interdits };
    })());

  let session = '';
  let recents: Recent[] = [];
  // Adresses `/cadre/` : un id opaque par document ouvert (le chemin, lui, ne passe pas par l'adresse : sa syntaxe
  // refuse espaces et accents). 256 au plus, 15 min, plus longtemps que DUREE_CADRE_MS ; revalidé à chaque service.
  const ids = new Map<string, { reel: string; ts: number }>();
  const nouvelId = (reel: string): string => {
    const maintenant = Date.now();
    for (const [k, v] of ids) if (maintenant - v.ts > DUREE_ID_MS) ids.delete(k);
    while (ids.size >= MAX_ID) ids.delete(ids.keys().next().value as string);
    const id = randomBytes(12).toString('hex');
    ids.set(id, { reel, ts: maintenant });
    return id;
  };

  const decrire = async (e: Etat, brut: string, cwd: string | undefined): Promise<(Carte & { o: Ouvert }) | null> => {
    const { chemin, ligne } = sansLigne(brut);
    let o = await ouvrirFichier(e.racines, e.interdits, chemin, cwd, disque);
    if (!o && ligne !== undefined) o = await ouvrirFichier(e.racines, e.interdits, brut, cwd, disque); // un nom qui finit vraiment par :12
    if (!o) return null;
    const nom = o.segments[o.segments.length - 1] as string;
    const type = rendreType(nom, await lireOctets(o.fh, o.taille, MAX_LIEN_BLOCS));
    return { brut, chemin: o.reel, nom, type, taille: o.taille, ...(ligne === undefined ? {} : { ligne }), o };
  };

  const commandes: Record<string, Commande> = {
    // Les chemins que le serveur retient : sous une racine, fichier ordinaire, pas un secret. Ce qui revient est
    // validé (chemin réel). `:ligne` est retiré avant la résolution, puis rendu.
    resoudre: {
      schema: {
        type: 'object',
        properties: { chemins: { type: 'array', maxItems: MAX_CHEMINS, items: S_CHEMIN }, cwd: { type: 'string', maxLength: MAX_CHEMIN }, session: { type: 'string', maxLength: 200 }, ts: { type: 'string', maxLength: 20 } },
        required: ['chemins'],
        additionalProperties: false,
      },
      async traiter({ chemins, cwd, session: s, ts }: { chemins: string[]; cwd?: string; session?: string; ts?: string }, ctx) {
        const e = await etat(ctx);
        if (e.racines.length === 0) return [];
        const out: Carte[] = [];
        for (const c of chemins) {
          const d = await decrire(e, c, cwd);
          if (!d) continue;
          const { o, ...carte } = d;
          await o.fh.close().catch(() => {});
          out.push(carte);
        }
        if (s !== undefined && out.length > 0) {
          if (s !== session) {
            session = s;
            recents = [];
          }
          const t = Number(ts) || Date.now();
          for (const c of out) recents = [{ chemin: c.chemin, nom: c.nom, type: c.type, taille: c.taille, ts: t }, ...recents.filter((r) => r.chemin !== c.chemin)];
          recents = recents.sort((a, b) => b.ts - a.ts).slice(0, MAX_RECENTS);
          ctx.publier('recents', { session, recents });
        }
        return out;
      },
    },
    ouvrir: {
      schema: { type: 'object', properties: { chemin: S_CHEMIN, cwd: { type: 'string', maxLength: MAX_CHEMIN } }, required: ['chemin'], additionalProperties: false },
      async traiter({ chemin, cwd }: { chemin: string; cwd?: string }, ctx) {
        const e = await etat(ctx);
        if (e.racines.length === 0) return null;
        const d = await decrire(e, chemin, cwd);
        if (!d) return null;
        const { o, ...carte } = d;
        delete carte.brut;
        try {
          const racine = e.racines[o.racine] as Racine;
          const parents = o.segments.slice(0, -1);
          const entete = { ...carte, dossier: [racine.nom, ...parents].join('/'), mtime: o.mtime, racine: o.racine, fil: fil(racine, parents) };
          return await contenu(o, entete, ctx.journal);
        } finally {
          await o.fh.close().catch(() => {});
        }
      },
    },
    // Adresse signée d'un document déjà ouvert, pour l'iframe ou l'<img>. `theme` et `palette` s'écrivent dans le
    // chemin signé (jugés contre une liste fixe) : un cadre sans script ne peut pas lire l'adresse pour se thémer.
    adresse: {
      schema: {
        type: 'object',
        properties: { id: { type: 'string', pattern: '^[0-9a-f]{24}$' }, variante: { enum: VARIANTES }, theme: { enum: ['light', 'dark'] }, palette: { enum: PALETTES } },
        required: ['id', 'variante'],
        additionalProperties: false,
      },
      async traiter({ id, variante, theme, palette }: { id: string; variante: string; theme?: string; palette?: string }, ctx) {
        const e = ids.get(id);
        if (!e || Date.now() - e.ts > DUREE_ID_MS) throw new Error('404 document inconnu');
        const fin = theme || palette ? `/${theme ?? 'auto'}/${palette ?? 'actuel'}` : '';
        return { adresse: ctx.adresse(`v/${id}/${variante}${fin}`) };
      },
    },
    arbre: {
      schema: { type: 'object', properties: { racine: { type: 'integer', minimum: 0, maximum: 1000 }, chemin: { type: 'string', maxLength: MAX_CHEMIN } }, required: ['racine'], additionalProperties: false },
      async traiter({ racine, chemin }: { racine: number; chemin?: string }, ctx) {
        const e = await etat(ctx);
        if (e.racines.length === 0) return null;
        return lister(e.racines, e.interdits, racine, chemin ? chemin.split('/').filter(Boolean) : [], disque);
      },
    },
    // Un dossier sous une racine (ou la racine elle-même), jugé comme `ouvrir` et `arbre` : `null` sans motif pour tout
    // refus (hors racine, secret, lien qui sort, dossier d'état, pas un dossier). Pas de `:ligne` : la page n'en envoie pas.
    dossier: {
      schema: { type: 'object', properties: { chemin: S_CHEMIN, cwd: { type: 'string', maxLength: MAX_CHEMIN } }, required: ['chemin'], additionalProperties: false },
      async traiter({ chemin, cwd }: { chemin: string; cwd?: string }, ctx) {
        const e = await etat(ctx);
        if (e.racines.length === 0) return null;
        const s = await situerDossier(e.racines, e.interdits, chemin, cwd, disque);
        if (!s) return null;
        const racine = e.racines[s.racine] as Racine;
        const liste = await lister(e.racines, e.interdits, s.racine, s.segments, disque);
        if (!liste) return null;
        return { chemin: s.reel, nom: s.segments[s.segments.length - 1] ?? racine.nom, racine: s.racine, fil: fil(racine, s.segments), ...liste };
      },
    },
    racines: {
      schema: { type: 'object', properties: {}, additionalProperties: false },
      async traiter(_a: never, ctx) {
        return (await etat(ctx)).racines.map((r, indice) => ({ indice, nom: r.nom, chemin: r.reel, projet: r.projet }));
      },
    },
  };

  // Conversion d'Office (worker, délai, tas borné), mise en cache par (chemin réel, mtime, taille). L'échec est un message
  // FIXE, jamais celui de la bibliothèque ; le journal ne reçoit qu'un compte.
  async function convertirOctets(cle: string, octets: Buffer, type: 'word' | 'excel' | 'powerpoint', journal: (m: string) => void): Promise<Resultat | Echec> {
    try {
      return await cache.obtenir(`${cle}\0${type}`, () => convertir(octets, type, conv));
    } catch (e) {
      journal(`conversion refusée (${e === 'conversion trop longue' ? 'délai' : 'erreur'})`);
      return e === 'conversion trop longue' ? 'conversion trop longue' : 'conversion impossible';
    }
  }

  // Le contenu d'un fichier ouvert, selon son rendu. Les rendus binaires trop gros ne sont pas lus.
  async function contenu(o: Ouvert, entete: Carte & { dossier: string; mtime: number; racine: number; fil: Etape[] }, journal: (m: string) => void): Promise<Record<string, unknown>> {
    const base = { ...entete };
    const { type } = entete;
    if (type === 'autre') {
      const debut = await lireOctets(o.fh, o.taille, MAX_LIEN_BLOCS);
      return { ...base, detecte: signature(debut) };
    }
    if (type === 'markdown' || type === 'texte' || type === 'json' || type === 'yaml' || type === 'tableau' || type === 'html') {
      const buf = await lireOctets(o.fh, o.taille, MAX_TEXTE, true);
      const texte = buf.toString('utf8');
      const coupe = o.taille > buf.length;
      const r: Record<string, unknown> = { ...base, texte, coupe };
      if (type === 'json' && !coupe) {
        try {
          r['valeur'] = JSON.parse(texte);
        } catch {
          /* source seule */
        }
      }
      if (type === 'yaml' && !coupe) {
        const v = lireYaml(texte);
        if (v !== undefined) r['valeur'] = v;
      }
      if (type === 'html') {
        if (o.taille <= MAX_FICHIER) r['id'] = nouvelId(o.reel);
        else r['trop_gros'] = true; // pas de cadre ; le début reste lisible par la bascule « source »
      }
      if (type === 'tableau') {
        const t = analyserCsv(texte, separateur(entete.nom, texte));
        r['lignes'] = t.lignes;
        r['coupe'] = coupe || t.coupe;
      }
      return plafonner(r);
    }
    if (o.taille > MAX_FICHIER) return { ...base, trop_gros: true };
    if (type === 'image' || type === 'pdf') return { ...base, id: nouvelId(o.reel) };
    if (type === 'word' || type === 'excel' || type === 'powerpoint') {
      const r = await convertirOctets(`${o.reel}\0${o.mtime}\0${o.taille}`, await lireOctets(o.fh, o.taille, MAX_FICHIER), type, journal);
      if (typeof r === 'string') return { ...base, erreur: r };
      if ('feuilles' in r) return plafonner({ ...base, feuilles: r.feuilles });
      if ('diapos' in r) return { ...base, ...bornerDiapos(base, r.diapos) };
      return { ...base, id: nouvelId(o.reel), titres: r.titres };
    }
    return { ...base, detecte: type };
  }

  // `v/<id>/<variante>[/<theme>/<palette>]` : revalide le fichier à chaque service (sous une racine, ordinaire, pas un
  // secret, pas remplacé), puis sert ses octets selon la variante. Tout refus : null (404).
  async function document(chemin: string, ctx: Contexte): Promise<Document | null> {
    const [v, id, variante, theme, palette, ...reste] = chemin.split('/');
    const e = id ? ids.get(id) : undefined;
    if (v !== 'v' || !e || !variante || reste.length || Date.now() - e.ts > DUREE_ID_MS) return null;
    const etatMod = await etat(ctx);
    const o = await ouvrirFichier(etatMod.racines, etatMod.interdits, e.reel, undefined, disque);
    if (!o) return null;
    try {
      if (o.taille > MAX_FICHIER) return null;
      const octets = await lireOctets(o.fh, o.taille, MAX_FICHIER);
      const nom = o.segments[o.segments.length - 1] as string;
      const type = rendreType(nom, octets.subarray(0, MAX_LIEN_BLOCS));
      if (variante === 'brut' && type === 'image') return { type: MIME_IMAGE[extension(nom)] ?? 'application/octet-stream', corps: octets };
      if (variante === 'html' && type === 'html') return { type: 'text/html; charset=utf-8', corps: pageHtml(octets, false) };
      if (variante === 'html-scripts' && type === 'html') return { type: 'text/html; charset=utf-8', corps: pageHtml(octets, true) };
      const css = (): string => {
        try {
          return ctx.instance.theme ? readFileSync(ctx.instance.theme, 'utf8') : '';
        } catch {
          return ''; // sans les jetons du cockpit : la page garde ses valeurs de secours
        }
      };
      if (variante === 'word' && type === 'word') {
        const r = await convertirOctets(`${o.reel}\0${o.mtime}\0${o.taille}`, octets, type, ctx.journal);
        if (typeof r === 'string' || !('html' in r)) return null;
        return { type: 'text/html; charset=utf-8', corps: pageOffice(r.html, css(), attrsTheme(theme === 'auto' ? undefined : theme, palette === 'actuel' ? undefined : palette)) };
      }
      if (variante === 'pdf' && type === 'pdf') {
        return { type: 'text/html; charset=utf-8', corps: pageVisionneuse(octets, css(), theme === 'auto' ? undefined : theme, palette === 'actuel' ? undefined : palette, ctx.journal) };
      }
      return null;
    } finally {
      await o.fh.close().catch(() => {});
    }
  }

  return { nom: 'documents', defauts: { racines: [] }, sujets: { recents: { genre: 'etat' } }, commandes, document, demarrer: (ctx) => void etat(ctx).catch(() => {}) };
}

export default creer();
