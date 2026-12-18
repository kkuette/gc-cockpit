// Côté module : un processus par module, lancé par le cœur (registre.ts) avec un canal IPC.
// Il charge le module, le décrit au cœur, puis exécute ses sources, ses commandes et ses
// documents à la demande. Un rechargement remplace le processus : le graphe d'imports repart
// de zéro, et une panne, une fuite ou une boucle du module n'atteint pas le cœur.
import { pathToFileURL } from 'node:url';
import { adresseSignee } from './cadre.ts';
import type { Contexte, Description, Instance, ModuleServeur, Projet } from './contrat.ts';
import { geler } from './projets.ts';

export type VersModule =
  | { t: 'init'; fichier: string; config: Record<string, unknown>; projets: Projet[]; instance: Instance; cle: Buffer }
  | { t: 'demarrer' }
  // #111 : l'état « regardé » de l'instance, avant `demarrer` puis à chaque changement
  | { t: 'regard'; regarde: boolean }
  | { t: 'source'; id: number; nom: string }
  | { t: 'commande'; id: number; nom: string; args: unknown }
  | { t: 'document'; id: number; chemin: string }
  // réponse à une commande que le module a demandée (ctx.commande)
  | { t: 'retour'; id: number; ok: true; valeur: unknown }
  | { t: 'retour'; id: number; ok: false; message: string };

export type VersCoeur =
  | { t: 'decrit'; description: Description }
  | { t: 'publier'; sujet: string; valeur: unknown }
  | { t: 'ajouter'; sujet: string; evs: unknown[] }
  | { t: 'vider'; sujet: string }
  | { t: 'appel'; id: number; nom: string; args: unknown }
  | { t: 'journal'; message: string }
  | { t: 'resultat'; id: number; ok: true; valeur: unknown }
  | { t: 'resultat'; id: number; ok: false; message: string };

if (!process.send) throw new Error('hote-module.ts se lance par le cœur, avec un canal IPC');
// Cœur parti : le canal est fermé (`connected` faux) ou se ferme pendant l'envoi (rappel en erreur, EPIPE). Dans les deux
// cas on sort proprement, avec une ligne courte, au lieu d'une pile complète dans le journal partagé.
let parti = false;
const cœurParti = () => {
  if (!parti) {
    parti = true;
    console.error('hôte de module : cœur parti, sortie');
  }
  process.exit(0);
};
const envoyer = (m: VersCoeur) => {
  if (!process.connected) return cœurParti();
  try {
    process.send?.(m, (e: Error | null) => {
      if (e) cœurParti();
    });
  } catch (e) {
    // `send` lève de façon synchrone pour une valeur qui ne se clone pas (DataCloneError : le cœur est vivant, l'appelant
    // la traite comme avant : résultat en échec, ou exception chez le module). Un canal fermé ne lève pas : il passe
    // son erreur au rappel ; ce code-là est gardé par prudence.
    if (!process.connected || (e as NodeJS.ErrnoException)?.code === 'ERR_IPC_CHANNEL_CLOSED') return cœurParti();
    throw e;
  }
};
process.on('disconnect', () => process.exit(0)); // cœur parti : on ne lui survit pas
const arret = new AbortController();
process.on('SIGTERM', () => {
  arret.abort();
  setTimeout(() => process.exit(0), 1000).unref();
});

const { fichier, config, projets, instance, cle } = await new Promise<Extract<VersModule, { t: 'init' }>>((ok) =>
  process.once('message', (q: VersModule) => q.t === 'init' && ok(q)),
);
const m = (await import(pathToFileURL(fichier).href)).default as ModuleServeur;
const etats = new Map<string, unknown>();
const appels = new Map<number, { ok: (v: unknown) => void; ko: (e: Error) => void }>();
let n = 0;
// #111 : « dans le doute, pas de pause » : avant tout message `regard`, et chez un cœur qui n'en envoie pas, le module se croit regardé.
let regard = true;
const abonnes = new Set<(regarde: boolean) => void>();
const ctx: Contexte = {
  nom: m.nom,
  config: { ...m.defauts, ...config },
  projets: geler(projets), // copie venue de l'IPC : gelée en profondeur, lecture seule
  instance,
  publier: (sujet, valeur) => {
    etats.set(sujet, valeur);
    envoyer({ t: 'publier', sujet, valeur });
  },
  ajouter: (sujet, ...evs) => {
    if (evs.length) envoyer({ t: 'ajouter', sujet, evs });
  },
  vider: (sujet) => envoyer({ t: 'vider', sujet }),
  lire: (sujet) => etats.get(sujet),
  commande: (nom, args = {}) =>
    new Promise((ok, ko) => {
      const id = ++n;
      appels.set(id, { ok, ko });
      envoyer({ t: 'appel', id, nom, args });
    }),
  adresse: (chemin, dureeMs) => adresseSignee(Buffer.from(cle), m.nom, chemin, dureeMs),
  journal: (message) => envoyer({ t: 'journal', message: String(message) }),
  signal: arret.signal,
  regarde: () => regard,
  surRegard: (f) => {
    abonnes.add(f);
    return () => void abonnes.delete(f);
  },
};

const sources = typeof m.sources === 'function' ? m.sources(ctx.config, projets) : m.sources;
const sujets = typeof m.sujets === 'function' ? m.sujets(ctx.config, projets) : m.sujets;

envoyer({
  t: 'decrit',
  description: {
    nom: m.nom,
    sujets,
    ...(typeof m.sujets === 'function' && { sujetsCalcules: true as const }),
    sources: sources?.map(({ nom, libelle, cadence }) => ({ nom, libelle, cadence })),
    commandes: Object.fromEntries(Object.entries(m.commandes ?? {}).map(([n, c]) => [n, { schema: c.schema, ...(c.seulementPage ? { seulementPage: true as const } : {}) }])),
    document: typeof m.document === 'function',
  },
});

process.on('message', async (q: VersModule) => {
  if (q.t === 'init') return;
  if (q.t === 'retour') {
    const a = appels.get(q.id);
    appels.delete(q.id);
    if (q.ok) a?.ok(q.valeur);
    else a?.ko(new Error(q.message));
    return;
  }
  // Branche à part, avant la source / commande / document : un message inconnu y serait lu comme une commande.
  if (q.t === 'regard') {
    if (q.regarde === regard) return;
    regard = q.regarde;
    for (const f of [...abonnes]) {
      const echec = (e: unknown) => ctx.journal(`abonné au regard en échec : ${(e as Error)?.message ?? String(e)}`);
      try {
        const r: unknown = f(regard);
        if (r instanceof Promise) r.catch(echec); // un abonné asynchrone ne laisse pas un rejet sans réponse
      } catch (e) {
        echec(e);
      }
    }
    return;
  }
  if (q.t === 'demarrer') {
    try {
      await m.demarrer?.(ctx);
    } catch (e) {
      ctx.journal(`démarrage en échec : ${(e as Error).message}`);
    }
    return;
  }
  try {
    const valeur =
      q.t === 'source'
        ? await sources?.find((s) => s.nom === q.nom)?.lire(ctx)
        : q.t === 'document'
          ? await m.document?.(q.chemin, ctx)
          : await m.commandes?.[q.nom]?.traiter(q.args as never, ctx);
    envoyer({ t: 'resultat', id: q.id, ok: true, valeur: valeur ?? null });
  } catch (e) {
    envoyer({ t: 'resultat', id: q.id, ok: false, message: (e as Error)?.message ?? String(e) });
  }
});
