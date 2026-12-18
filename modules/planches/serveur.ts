// Module planches : visuels publiés par le maire (planche.ts), commentés par le user.
// Le dossier d'état est veillé toutes les VEILLE_MS (empreinte de meta.json et fil.jsonl) et
// poussé au navigateur (sujets `liste` et `coin`, ce dernier pour la section « Coin du maire » :
// planche épinglée, notes, dernière réponse du maire). Chaque planche est servie par le cœur dans un cadre
// isolé (adresse signée, CSP sandbox sans same-origin ni réseau), thème du cockpit (sauf style `propre`) et script
// d'ancres injectés en tête ; une révision archivée a la sienne (`<id>/<rev>`, lecture seule). Un commentaire est relayé au maire comme un message du panneau
// (commande maire.envoyer : mêmes règles, 409 si une question est ouverte), puis écrit au fil ;
// un lot de commentaires part en un seul message et s'écrit en une seule fois. Chaque commentaire ouvre
// un fil (id donné ici, porté par le message au maire) ; le cockpit résout ou rouvre un fil (`resoudre`).
// L'état d'une planche (etat, ecrire_etat, envoyer_etat) : le cadre n'est pas fiable, ce serveur est le
// seul juge (etat.ts), avec un débit borné par planche ; rien ne part au maire sans envoyer_etat, que le
// parent n'appelle que sur le clic du user.
// Plusieurs maires (#94) : chaque planche a son maire (`meta.maire`, posé par la CLI) ; commentaire, lot et état partent en un seul
// `maire.envoyer` portant son identité (premier maire si la clé manque ou est fautive, 409 si ce maire a quitté la config, avant le
// contrôle et le débit) ; la galerie dit le maire de chaque planche ; `coin` donne un coin par maire. Avec un seul maire, rien ne change.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import type { Contexte, ModuleServeur } from '../../serveur/src/contrat.ts';
import { type Commentaire, controle, MAX_ANCRE, MAX_LOT, MAX_POINTS, MAX_TEXTE, message, pointsPropres, RE_FIL } from './commentaire.ts';
import { MAX_LISTE, MAX_VALEUR, messageEtat, RE_CLE } from './etat.ts';
import { connue, identites, plusieurs, premier } from './maires.ts';
import { ajouter, ajouterLot, coin, ecrireEtat, idCoin, lireEtat, lister, maireDeMeta, meta, type Meta, nouveauxFils, type Planche, RE_ID, RE_REV, resoudre, signature, styleDe, versions } from './planche.ts';

const VEILLE_MS = 50;
const RE_HEAD = /<head\b[^>]*>/i;
const RE_DOCTYPE = /^\s*<!doctype[^>]*>/i;

export function racine(ctx: Pick<Contexte, 'config' | 'instance'>): string {
  const voulu = String(ctx.config['dossier'] ?? '');
  if (voulu) return voulu.replace(/^~(?=\/|$)/, homedir());
  if (!ctx.instance.etat) throw new Error('dossier des planches inconnu : poser planches.dossier dans la config');
  return join(ctx.instance.etat, 'planches');
}

// Seul besoin du cadre quand la planche n'a pas la base du cockpit (style `propre`) : jamais de barre de
// défilement dans l'iframe, dont le parent règle la hauteur sur le contenu (cadre/planche.js mesure <html>, qui
// reste en hauteur auto). La base du cockpit le pose sur le body, qui le reporte sur la fenêtre ; ici, la
// planche garde la main sur son body.
const BESOIN_DU_CADRE = 'html{overflow-y:hidden}';

// planche.html (ou, avec `rev`, versions/<rev>.html), chemin résolu (liens suivis) et borné au
// dossier des planches → octets avec les styles et le script du cadre injectés en tête (les styles de la
// planche, déclarés après, l'emportent), ou null. Style `cockpit` (défaut) : thème, base, ancres. Style `propre`
// (meta.json de la planche, révisions archivées comprises) : ancres seules, sans thème ni base.
export function page(rac: string, id: string, theme: string, rev?: number): Buffer | null {
  if (!RE_ID.test(id)) return null;
  let p: string;
  try {
    const base = realpathSync(rac);
    p = realpathSync(join(base, id, ...(rev === undefined ? ['planche.html'] : ['versions', `${rev}.html`])));
    if (!p.startsWith(base + sep) || !p.endsWith('.html') || !statSync(p).isFile()) return null;
  } catch {
    return null;
  }
  const html = readFileSync(p);
  const lire = (f: string) => readFileSync(f);
  const cadre = (f: string) => lire(join(import.meta.dirname, 'cadre', f));
  const propre = styleDe(meta(rac, id)) === 'propre';
  const injecte = Buffer.concat([
    Buffer.from('<style>'),
    ...(propre ? [Buffer.from(BESOIN_DU_CADRE)] : [lire(theme), cadre('planche.css')]),
    cadre('ancres.css'),
    Buffer.from('</style><script>'),
    cadre('planche.js'),
    Buffer.from('</script>'),
  ]);
  const texte = html.toString('latin1'); // latin1 : un caractère par octet, les positions restent celles des octets
  const m = RE_HEAD.exec(texte) ?? RE_DOCTYPE.exec(texte);
  const i = m ? m.index + m[0].length : 0;
  return Buffer.concat([html.subarray(0, i), injecte, html.subarray(i)]);
}

// Le maire d'une planche (#94, D-6, BR-11), en mode plusieurs maires seulement : l'identité de sa méta si elle est celle d'un maire
// de la config ; absente ou mal formée → le premier maire ; bien formée mais inconnue (maire retiré) → `retire`.
type MaireDePlanche = { maire: string } | { retire: true };
function maireDePlanche(projets: Contexte['projets'], m: Partial<Meta> | null): MaireDePlanche {
  const lues = projets ?? [];
  const id = maireDeMeta(m);
  if (id === undefined) return { maire: premier(lues) as string };
  return connue(id, lues) ? { maire: id } : { retire: true };
}

// Où va le message : un seul maire → `{}` (aucun champ, comme avant #94) ; plusieurs → `{ maire }` ; maire retiré → 409, avant le
// contrôle et le débit : rien n'est consommé, rien relayé, rien écrit. Ne recopie aucune valeur de la méta.
export function destination(ctx: Pick<Contexte, 'projets'>, m: Partial<Meta> | null): { maire?: string } {
  if (!plusieurs(ctx.projets ?? [])) return {};
  const d = maireDePlanche(ctx.projets, m);
  if ('retire' in d) throw new Error("409 le maire de cette planche n'est plus configuré");
  return { maire: d.maire };
}

// Un commentaire ({texte, ancres}) ou un lot ({commentaires}) : UN seul relais au maire, puis le fil.
// Un lot d'un seul commentaire se comporte comme la forme sans liste (mêmes refus, message d'avant,
// entrée sans rang).
export async function commenter(
  ctx: Pick<Contexte, 'config' | 'instance' | 'commande' | 'projets'>,
  { id, texte, ancre, ancres, commentaires }: { id: string; texte?: string; ancre?: string; ancres?: string[]; commentaires?: { texte: string; ancres?: string[] }[] },
): Promise<{ relaye: true }> {
  const rac = racine(ctx);
  const m = meta(rac, id);
  if (!m) throw new Error('404 planche inconnue');
  const vers = destination(ctx, m);
  let liste: Commentaire[];
  if (commentaires) {
    if (texte !== undefined || ancre !== undefined || ancres !== undefined) throw new Error('400 commentaires : ni texte ni points à côté de la liste');
    liste = commentaires.map((c) => ({ texte: c.texte, ancres: c.ancres ?? [] }));
  } else {
    // {ancres: [...]} ; {ancre} d'un onglet ouvert avant la sélection multiple reste lu
    liste = [{ texte: texte ?? '', ancres: ancres ?? (ancre !== undefined ? [ancre] : []) }];
  }
  const raison = controle(id, m.titre, liste);
  if (raison) throw new Error(`400 ${raison}`);
  const ids = nouveauxFils(rac, id, liste.length); // après le contrôle : un refus ne consomme rien
  liste = liste.map((c, i) => ({ ...c, fil: ids[i] }));
  await ctx.commande('maire.envoyer', { message: message(id, m.titre, liste), ...vers });
  try {
    if (liste.length > 1) ajouterLot(rac, id, 'user', liste);
    else ajouter(rac, id, 'user', liste[0].texte, pointsPropres(liste[0].ancres), liste[0].fil);
  } catch (e) {
    throw new Error(`500 relayé au maire, mais pas écrit dans le fil : ${(e as Error).message}`);
  }
  return { relaye: true };
}

// Résout ({resolu: true}) ou rouvre un fil depuis le cockpit : une ligne d'événement, rien n'est relayé au maire.
export async function resoudreFil(ctx: Pick<Contexte, 'config' | 'instance'>, { id, fil, resolu }: { id: string; fil: string; resolu: boolean }): Promise<{ resolu: boolean }> {
  const rac = racine(ctx);
  if (!meta(rac, id)) throw new Error('404 planche inconnue');
  try {
    resoudre(rac, id, fil, resolu, 'user');
  } catch (e) {
    throw new Error(`404 ${(e as Error).message}`);
  }
  return { resolu };
}

// Débit : fenêtre glissante en mémoire, par planche et par genre. Au-delà, l'erreur commence par 429. Repart de
// zéro au redémarrage du module (sans gravité). ponytail: une entrée par planche jamais purgée, bornée par leur nombre.
const FENETRE_MS = 10_000;
const MAX_ECRITURES = 60; // écritures d'état par fenêtre : tolère « tout cocher » sur une liste ordinaire
const MAX_ENVOIS = 1; // envois de l'état au maire par fenêtre
const debit = new Map<string, number[]>();
type Genre = 'ecrire' | 'envoyer';
function prendre(id: string, genre: Genre, max: number, ts: number): void {
  const k = `${genre}:${id}`;
  const recents = (debit.get(k) ?? []).filter((t) => ts - t < FENETRE_MS);
  debit.set(k, recents);
  if (recents.length >= max) throw new Error(`429 trop ${genre === 'ecrire' ? "d'écritures" : "d'envois"} sur cette planche (${max} sur ${FENETRE_MS / 1000} s) : réessaie dans un instant`);
  recents.push(ts);
}
function rendre(id: string, genre: Genre, ts: number): void {
  const l = debit.get(`${genre}:${id}`) ?? [];
  const i = l.indexOf(ts);
  if (i >= 0) l.splice(i, 1);
}

type CtxEtat = Pick<Contexte, 'config' | 'instance'>;

// L'état d'une planche, tel que le cockpit l'a enregistré.
export function etatPlanche(ctx: CtxEtat, id: string): { etat: ReturnType<typeof lireEtat> } {
  const rac = racine(ctx);
  if (!meta(rac, id)) throw new Error('404 planche inconnue');
  return { etat: lireEtat(rac, id) };
}

// Une clé de l'état (valeur contrôlée par etat.ts, état entier avec) → l'état accepté. Une écriture refusée
// ne change rien.
export function ecrireEtatPlanche(ctx: CtxEtat, { id, cle, valeur }: { id: string; cle: string; valeur: unknown }, ts = Date.now()): { etat: ReturnType<typeof lireEtat> } {
  const rac = racine(ctx);
  if (!meta(rac, id)) throw new Error('404 planche inconnue');
  prendre(id, 'ecrire', MAX_ECRITURES, ts);
  return { etat: ecrireEtat(rac, id, cle, valeur) };
}

// L'état courant part au maire, par le même chemin que les commentaires (maire.envoyer : mêmes règles, 409 si
// une question est ouverte). Un envoi refusé ne consomme pas la fenêtre : l'utilisateur qui réessaie après
// avoir répondu à la question ne reçoit pas un 429.
export async function envoyerEtat(ctx: Pick<Contexte, 'config' | 'instance' | 'commande' | 'projets'>, id: string, ts = Date.now()): Promise<{ relaye: true }> {
  const rac = racine(ctx);
  const m = meta(rac, id);
  if (!m) throw new Error('404 planche inconnue');
  const vers = destination(ctx, m); // avant le débit : un maire retiré ne consomme rien
  prendre(id, 'envoyer', MAX_ENVOIS, ts);
  try {
    await ctx.commande('maire.envoyer', { message: messageEtat(id, lireEtat(rac, id)), ...vers });
  } catch (e) {
    rendre(id, 'envoyer', ts);
    throw e;
  }
  return { relaye: true };
}

// Id de la planche épinglée (planches.aujourdhui, défaut `aujourdhui`) ; invalide → erreur, publiée
// sur `coin` seulement.
export function epinglee(ctx: Pick<Contexte, 'config'>): string {
  const id = String(ctx.config['aujourdhui'] ?? 'aujourdhui');
  if (!RE_ID.test(id)) throw new Error(`planches.aujourdhui invalide : ${JSON.stringify(id.slice(0, 64))}`);
  return id;
}

// L'id épinglé pour la galerie : celui du coin, ou aucun (« ») s'il est invalide (le coin en rend l'erreur).
export function idEpinglee(ctx: Pick<Contexte, 'config'>): string {
  try {
    return epinglee(ctx);
  } catch {
    return '';
  }
}

// La galerie : en mode plusieurs maires, chaque planche porte `maire` (identité résolue) ou, si son maire a quitté la config,
// `maireRetire: true` sans identité (D-6) ; un seul maire : la liste d'avant, sans champ neuf (D-1). Rien de plus de la config.
export function galerie(ctx: Pick<Contexte, 'projets'>, rac: string, planches: Planche[]): (Planche & { maire?: string; maireRetire?: true })[] {
  if (!plusieurs(ctx.projets ?? [])) return planches;
  return planches.map((p) => {
    const d = maireDePlanche(ctx.projets, meta(rac, p.id));
    return 'retire' in d ? { ...p, maireRetire: true as const } : { ...p, maire: d.maire };
  });
}

// Un coin dont la planche épinglée est celle d'un autre maire ne la montre pas (D-5) : une ligne de journal, sans valeur, une
// fois par coin et par chargement du module.
const coinsSignales = new Set<string>();

// Le coin (D-7) : un seul maire → la valeur d'avant, à l'octet près ; plusieurs → les coins non vides, un par maire, dans l'ordre de
// la config. Le coin d'un maire ne montre qu'une planche (avec sa réponse et ses pastilles) dont le maire résolu est ce maire ;
// sinon ses notes seules.
export function vueCoin(ctx: Pick<Contexte, 'config' | 'projets'> & Partial<Pick<Contexte, 'journal'>>, rac: string, rev: number) {
  try {
    const epi = epinglee(ctx);
    const projets = ctx.projets ?? [];
    if (!plusieurs(projets)) return { rev, ...coin(rac, epi) };
    const toutes = identites(projets);
    const coins = [];
    for (const maire of toutes) {
      const id = idCoin(epi, maire, toutes);
      const c = coin(rac, id);
      let propre = c;
      if (c.planche) {
        const d = maireDePlanche(projets, c.planche);
        if ('retire' in d || d.maire !== maire) {
          propre = { id, planche: null, pastilles: [], notes: c.notes, autres: c.autres };
          if (!coinsSignales.has(id)) {
            coinsSignales.add(id);
            ctx.journal?.(`planches : la planche du coin de ${maire} n'est pas celle de son maire : coin sans planche`); // l'identité, jamais l'id du coin (valeur de config, F-5)
          }
        }
      }
      if (propre.planche || propre.reponse || propre.notes.length > 0 || propre.autres > 0) coins.push({ maire, ...propre });
    }
    return { rev, coins };
  } catch (e) {
    return { rev, erreur: (e as Error).message };
  }
}

const S_ID = { type: 'string', pattern: RE_ID.source };
const S_REV = { type: 'integer', minimum: 1, maximum: 999_999_999 };

// Chemin d'un document : `<id>` (la révision courante) ou `<id>/<rev>` (une révision archivée).
export function chemin(id: string, rev?: number): string {
  return rev === undefined ? id : `${id}/${rev}`;
}
const S_POINT = { type: 'string', maxLength: MAX_ANCRE };
const S_TEXTE = { type: 'string', maxLength: MAX_VALEUR };
// Booléen, nombre, texte ou liste de textes ; les mêmes bornes que etat.ts, qui rejuge tout (taille sérialisée comprise).
const S_VALEUR = { oneOf: [{ type: 'boolean' }, { type: 'number' }, S_TEXTE, { type: 'array', maxItems: MAX_LISTE, items: S_TEXTE }] };

export default {
  nom: 'planches',
  defauts: { dossier: '', aujourdhui: 'aujourdhui' },
  sujets: { liste: { genre: 'etat' }, coin: { genre: 'etat' } },
  commandes: {
    commenter: {
      schema: {
        type: 'object',
        properties: {
          id: S_ID,
          texte: { type: 'string', minLength: 1, maxLength: MAX_TEXTE },
          ancre: S_POINT,
          ancres: { type: 'array', maxItems: MAX_POINTS, items: S_POINT },
          commentaires: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_LOT,
            items: {
              type: 'object',
              properties: {
                texte: { type: 'string', minLength: 1, maxLength: MAX_TEXTE },
                ancres: { type: 'array', maxItems: MAX_POINTS, items: S_POINT },
              },
              required: ['texte'],
              additionalProperties: false,
            },
          },
        },
        required: ['id'],
        oneOf: [{ required: ['texte'] }, { required: ['commentaires'] }], // l'un ou l'autre, jamais les deux
        additionalProperties: false,
      },
      traiter: (args: Parameters<typeof commenter>[1], ctx) => commenter(ctx, args),
    },
    resoudre: {
      schema: {
        type: 'object',
        properties: { id: S_ID, fil: { type: 'string', pattern: RE_FIL.source }, resolu: { type: 'boolean' } },
        required: ['id', 'fil', 'resolu'],
        additionalProperties: false,
      },
      traiter: (args: Parameters<typeof resoudreFil>[1], ctx) => resoudreFil(ctx, args),
    },
    etat: {
      schema: { type: 'object', properties: { id: S_ID }, required: ['id'], additionalProperties: false },
      traiter: async ({ id }: { id: string }, ctx) => etatPlanche(ctx, id),
    },
    ecrire_etat: {
      schema: {
        type: 'object',
        properties: { id: S_ID, cle: { type: 'string', pattern: RE_CLE.source }, valeur: S_VALEUR },
        required: ['id', 'cle', 'valeur'],
        additionalProperties: false,
      },
      traiter: async (args: { id: string; cle: string; valeur: unknown }, ctx) => ecrireEtatPlanche(ctx, args),
    },
    envoyer_etat: {
      schema: { type: 'object', properties: { id: S_ID }, required: ['id'], additionalProperties: false },
      traiter: ({ id }: { id: string }, ctx) => envoyerEtat(ctx, id),
    },
    // Adresse signée du visuel, pour l'iframe (10 min ; redemandée à chaque révision ou thème). Avec
    // `rev`, celle d'une révision archivée : une adresse par révision, lecture seule.
    adresse: {
      schema: { type: 'object', properties: { id: S_ID, rev: S_REV }, required: ['id'], additionalProperties: false },
      async traiter({ id, rev }: { id: string; rev?: number }, ctx) {
        const rac = racine(ctx);
        if (!meta(rac, id)) throw new Error('404 planche inconnue');
        if (rev !== undefined && !versions(rac, id).some((v) => v.rev === rev)) throw new Error('404 révision inconnue');
        return { adresse: ctx.adresse(chemin(id, rev)) };
      },
    },
    // Les révisions archivées de la planche, la plus récente d'abord ({rev, ts, titre}).
    versions: {
      schema: { type: 'object', properties: { id: S_ID }, required: ['id'], additionalProperties: false },
      async traiter({ id }: { id: string }, ctx) {
        const rac = racine(ctx);
        if (!meta(rac, id)) throw new Error('404 planche inconnue');
        return { versions: versions(rac, id) };
      },
    },
  },
  async document(chemin, ctx) {
    const [id, rev, ...reste] = chemin.split('/');
    if (reste.length || (rev !== undefined && !RE_REV.test(rev))) return null;
    const corps = page(racine(ctx), id, ctx.instance.theme, rev === undefined ? undefined : Number(rev));
    return corps && { type: 'text/html; charset=utf-8', corps };
  },
  demarrer(ctx) {
    let sig: string | undefined;
    let rev = 0;
    const veiller = () => {
      if (ctx.signal.aborted) return;
      try {
        const rac = racine(ctx);
        const s = signature(rac); // avant la lecture : un changement entre les deux sera revu
        if (s !== sig) {
          sig = s;
          ++rev;
          ctx.publier('liste', { rev, planches: galerie(ctx, rac, lister(rac, 50, { aujourdhui: idEpinglee(ctx) })) });
          ctx.publier('coin', vueCoin(ctx, rac, rev));
        }
      } catch (e) {
        if (sig !== 'erreur') {
          ++rev;
          ctx.publier('liste', { rev, planches: [], erreur: (e as Error).message });
          ctx.publier('coin', { rev, erreur: (e as Error).message });
        }
        sig = 'erreur';
      }
      setTimeout(veiller, VEILLE_MS);
    };
    veiller();
  },
} satisfies ModuleServeur;
