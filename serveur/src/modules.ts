// Chargement et vérification des modules et des tableaux déclaratifs.
// `verifierModule` est le test de contrat : le serveur refuse de démarrer sur une erreur,
// la CI le passe sur chaque dossier de modules/ et sur la sortie du générateur.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Ajv } from 'ajv';
import type { Description } from './contrat.ts';
import { RE_SUJET, type ContributionGraphe, type NoeudGraphe, type Tableau } from './protocole.ts';

export const VERSION_CONTRAT = 1;
export const RE_NOM_MODULE = /^[a-z][a-z0-9_]{0,31}$/;
export const RE_ID_ONGLET = /^[a-z][a-z0-9-]{0,31}$/;
const RE_NOM_COURT = /^[a-z][a-z0-9_.-]{0,63}$/;

export interface Manifeste {
  nom: string;
  version: string;
  description: string;
  titre?: string; // titre du module dans le pouls des sources (repli : titre de son onglet unique, sinon son nom)
  coeur: number;
  // panneau : sur cet onglet, le panneau latéral est ouvert sans repli (fixe) ou absent (aucun)
  // cache : l'onglet a une adresse (`#id/...`) mais pas de lien au bandeau (page ouverte par un lien d'un autre onglet)
  onglets: { id: string; titre: string; panneau?: 'fixe' | 'aucun'; cache?: boolean }[];
  panneau?: { titre: string }; // panneau latéral, à droite des onglets, repliable (partie web : export `panneau`)
  indicateur?: { sujet: string; ancre: string }; // bouton du bandeau, nourri par le sujet d'état `<module>.<sujet>` ; un clic mène à `#<ancre>`
  projets?: boolean; // #96 : le module lit `ctx.projets` (ou calcule ses sujets d'après eux) ; un changement de `projets` le recharge. Clé inconnue d'un cœur d'avant : il refuse le module (schéma fermé), la version en place reste
  requiert?: string[]; // clés de la section de config du module (chaîne non vide) sans lesquelles il n'est ni chargé ni montré : ni onglet, ni indicateur, ni source
  sections?: { id: string; onglet: string; titre: string; place?: 'tete' | 'pied' }[]; // sections rendues sur l'onglet `onglet` (d'un module ou d'un tableau), composant `sections[id]` de la partie web ; `place` : avant (`tete`) ou après (`pied`, défaut) le contenu de l'onglet
}

// strictRequired coupé : le discriminant (`t`, `widget`) est exigé au-dessus du oneOf qui le définit.
export const ajv = new Ajv({ strict: true, strictRequired: false, discriminator: true });

const S_TEXTE = { type: 'string', minLength: 1, maxLength: 200 };
const S_CHAMP = { type: 'string', maxLength: 200 };
const communs = { titre: S_TEXTE, champ: S_CHAMP, large: { type: 'boolean' } };
const carte = (widget: string, props: object, requis: string[]) => ({
  type: 'object',
  properties: { widget: { const: widget }, ...communs, ...props },
  required: ['widget', 'titre', ...requis],
  additionalProperties: false,
});
const S_SUJET = { type: 'string', pattern: RE_SUJET };

export const validerTableau = ajv.compile<Tableau>({
  type: 'object',
  properties: {
    id: { type: 'string', pattern: RE_ID_ONGLET.source },
    titre: S_TEXTE,
    cartes: {
      type: 'array',
      maxItems: 50,
      items: {
        type: 'object',
        required: ['widget'],
        discriminator: { propertyName: 'widget' },
        oneOf: [
          carte('chiffre', { sujet: S_SUJET, unite: { type: 'string', maxLength: 20 } }, ['sujet']),
          carte(
            'tableau',
            {
              sujet: S_SUJET,
              colonnes: {
                type: 'array',
                minItems: 1,
                maxItems: 12,
                items: {
                  type: 'object',
                  properties: { cle: S_CHAMP, titre: S_TEXTE },
                  required: ['cle', 'titre'],
                  additionalProperties: false,
                },
              },
            },
            ['sujet', 'colonnes'],
          ),
          carte('courbe', { sujet: S_SUJET, series: { type: 'array', maxItems: 8, items: S_TEXTE } }, ['sujet']),
          carte('markdown', { sujet: S_SUJET, texte: { type: 'string', maxLength: 20000 } }, []),
          carte('frise', { sujet: S_SUJET }, ['sujet']),
        ],
      },
    },
  },
  required: ['id', 'titre', 'cartes'],
  additionalProperties: false,
});

// Contribution au graphe de la city (sujet `graphe`). Le registre valide chaque nœud, pas la liste :
// un nœud mal formé est écarté, les autres restent. Une enveloppe hors schéma vaut une contribution vide.
export const MAX_NOEUDS_GRAPHE = 200;

export const validerNoeudGraphe = ajv.compile<NoeudGraphe>({
  type: 'object',
  properties: {
    id: { type: 'string', pattern: '^[A-Za-z0-9_.:-]{1,64}$' },
    libelle: { type: 'string', minLength: 1, maxLength: 120 },
    etat: { enum: ['travaille', 'attend', 'inactif'] },
    rig: { type: 'string', minLength: 1, maxLength: 64 },
    agent: { type: 'string', minLength: 1, maxLength: 64 },
    lien: { enum: ['trait', 'pointille'] },
    detail: { type: 'string', maxLength: 300 },
  },
  required: ['id', 'libelle'],
  oneOf: [{ required: ['rig'] }, { required: ['agent'] }], // exactement un des deux
  additionalProperties: false,
});

export const validerEnveloppeGraphe = ajv.compile<ContributionGraphe>({
  type: 'object',
  properties: { noeuds: { type: 'array', maxItems: MAX_NOEUDS_GRAPHE } },
  required: ['noeuds'],
  additionalProperties: false,
});

export const validerManifeste = ajv.compile<Manifeste>({
  type: 'object',
  properties: {
    nom: { type: 'string', pattern: RE_NOM_MODULE.source },
    version: { type: 'string', maxLength: 32 },
    description: { type: 'string', maxLength: 300 },
    titre: S_TEXTE,
    coeur: { type: 'integer' },
    onglets: {
      type: 'array',
      maxItems: 8,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', pattern: RE_ID_ONGLET.source },
          titre: S_TEXTE,
          panneau: { enum: ['fixe', 'aucun'] },
          cache: { type: 'boolean' },
        },
        required: ['id', 'titre'],
        additionalProperties: false,
      },
    },
    panneau: { type: 'object', properties: { titre: S_TEXTE }, required: ['titre'], additionalProperties: false },
    indicateur: {
      type: 'object',
      properties: {
        sujet: { type: 'string', pattern: RE_NOM_COURT.source },
        ancre: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,31}(/[a-z0-9_-]{1,64})?$' },
      },
      required: ['sujet', 'ancre'],
      additionalProperties: false,
    },
    projets: { type: 'boolean' },
    requiert: { type: 'array', maxItems: 4, uniqueItems: true, items: { type: 'string', pattern: RE_NOM_COURT.source } },
    sections: {
      type: 'array',
      maxItems: 4,
      items: {
        type: 'object',
        properties: { id: { type: 'string', pattern: RE_ID_ONGLET.source }, onglet: { type: 'string', pattern: RE_ID_ONGLET.source }, titre: S_TEXTE, place: { enum: ['tete', 'pied'] } },
        required: ['id', 'onglet', 'titre'],
        additionalProperties: false,
      },
    },
  },
  required: ['nom', 'version', 'description', 'coeur', 'onglets'],
  additionalProperties: false,
});

export function lireManifeste(dossier: string): Manifeste {
  return JSON.parse(readFileSync(join(dossier, 'module.json'), 'utf8')) as Manifeste;
}

// Sujets qu'un module expose, noms complets.
export function sujetsDu(m: Description): string[] {
  return [
    ...Object.keys(m.sujets ?? {}).map((s) => `${m.nom}.${s}`),
    ...(m.sources ?? []).map((s) => `${m.nom}.${s.nom}`),
  ];
}

export function lireTableaux(dossier: string): { tableau?: Tableau; fichier: string; erreur?: string }[] {
  if (!existsSync(dossier)) return [];
  return readdirSync(dossier)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const fichier = join(dossier, f);
      try {
        const t: unknown = JSON.parse(readFileSync(fichier, 'utf8'));
        if (!validerTableau(t)) return { fichier, erreur: ajv.errorsText(validerTableau.errors) };
        return { fichier, tableau: t };
      } catch (e) {
        return { fichier, erreur: (e as Error).message };
      }
    });
}

export function sujetsDuTableau(t: Tableau): string[] {
  return t.cartes.flatMap((c) => (c.sujet ? [c.sujet] : []));
}

// Test de contrat d'un module : rend la liste des écarts, vide si le module est conforme.
export function verifierModule(dossier: string, serveur: Description): string[] {
  const err: string[] = [];
  let man: unknown;
  try {
    man = lireManifeste(dossier);
  } catch (e) {
    return [`module.json illisible : ${(e as Error).message}`];
  }
  if (!validerManifeste(man)) return [`module.json : ${ajv.errorsText(validerManifeste.errors)}`];
  if (man.nom !== basename(dossier)) err.push(`module.json : nom ${man.nom} ≠ dossier ${basename(dossier)}`);
  if (man.nom !== serveur.nom) err.push(`serveur.ts : nom ${serveur.nom} ≠ module.json ${man.nom}`);
  if (!existsSync(join(dossier, 'serveur.ts'))) err.push('serveur.ts absent');
  if (man.coeur !== VERSION_CONTRAT) err.push(`module.json : coeur ${man.coeur}, attendu ${VERSION_CONTRAT}`);
  const ids = man.onglets.map((o) => o.id);
  if (new Set(ids).size !== ids.length) err.push('module.json : id d’onglet en double');
  if (!existsSync(join(dossier, 'web'))) {
    if (ids.length) err.push('onglets déclarés sans dossier web/');
    else if (man.panneau) err.push('panneau déclaré sans dossier web/');
    if (man.sections?.length) err.push('sections déclarées sans dossier web/');
  }
  // L'onglet visé n'est pas vérifié : il peut appartenir à un autre module, installé ou non.
  const sections = (man.sections ?? []).map((s) => s.id);
  if (new Set(sections).size !== sections.length) err.push('module.json : section en double');

  const courts = [...Object.keys(serveur.sujets ?? {}), ...(serveur.sources ?? []).map((s) => s.nom)];
  for (const n of courts) if (!RE_NOM_COURT.test(n)) err.push(`nom de sujet invalide : ${n}`);
  // Sujets calculés (#96) : chaque nom rendu est revérifié en entier (module, point, nom) à chaque chargement, avec la config
  // et les projets de l'instance ; et le module qui les calcule se recharge quand `projets` change.
  const sujetRe = new RegExp(RE_SUJET);
  for (const n of courts) if (RE_NOM_COURT.test(n) && !sujetRe.test(`${serveur.nom}.${n}`)) err.push(`nom de sujet hors motif : ${serveur.nom}.${n}`);
  if (serveur.sujetsCalcules && !man.projets) err.push('sujets calculés sans `projets: true` au manifeste (un changement de `projets` ne rechargerait pas le module)');
  if (new Set(courts).size !== courts.length) err.push('sujet ou source en double');
  for (const [n, s] of Object.entries(serveur.sujets ?? {})) {
    if (s.genre !== 'etat' && s.genre !== 'journal') err.push(`sujet ${n} : genre ${String(s.genre)}`);
  }
  if (serveur.sujets?.['graphe'] && serveur.sujets['graphe'].genre !== 'etat') err.push('sujet graphe : genre etat attendu (contribution au graphe de la city)');
  if (man.indicateur) {
    const g = serveur.sujets?.[man.indicateur.sujet]?.genre;
    if (!g) err.push(`indicateur : sujet ${man.indicateur.sujet} non déclaré`);
    else if (g !== 'etat') err.push(`indicateur : sujet ${man.indicateur.sujet} : genre etat attendu`);
    const onglet = man.indicateur.ancre.split('/')[0];
    if (!ids.includes(onglet as string)) err.push(`indicateur : onglet ${onglet} absent du module`);
  }
  for (const s of serveur.sources ?? []) {
    if (!(s.cadence >= 1)) err.push(`source ${s.nom} : cadence < 1 s`);
    if (!s.libelle) err.push(`source ${s.nom} : libellé vide`);
  }
  for (const [n, c] of Object.entries(serveur.commandes ?? {})) {
    if (!RE_NOM_COURT.test(n)) err.push(`nom de commande invalide : ${n}`);
    const s = c.schema as { type?: string; additionalProperties?: unknown };
    if (s.type !== 'object' || s.additionalProperties !== false) {
      err.push(`commande ${n} : schéma sans type object et additionalProperties false`);
    }
    if ('seulementPage' in c && (c as { seulementPage?: unknown }).seulementPage !== true) err.push(`commande ${n} : seulementPage doit valoir true (ou être absent)`);
    try {
      ajv.compile(c.schema);
    } catch (e) {
      err.push(`commande ${n} : schéma refusé (${(e as Error).message})`);
    }
  }
  const connus = new Set([...sujetsDu(serveur), 'coeur.sources', 'coeur.graphe']);
  for (const t of lireTableaux(join(dossier, 'tableaux'))) {
    if (t.erreur) err.push(`${basename(t.fichier)} : ${t.erreur}`);
    for (const s of t.tableau ? sujetsDuTableau(t.tableau) : []) {
      if (!connus.has(s)) err.push(`${basename(t.fichier)} : sujet inconnu ${s}`);
    }
  }
  return err;
}
