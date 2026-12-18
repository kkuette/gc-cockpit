// Outils communs aux tests : une instance sur un port libre, un client WebSocket qui note tout.
import { copyFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocket } from 'ws';
import { VERSION_PROTOCOLE, type MessageServeur } from '../src/protocole.ts';
import { Cockpit, type Options } from '../src/serveur.ts';

// Derrière un relais de confiance (#88) : le secret du relais, l'identité admise et les en-têtes que le relais présente.
export const JETON_RELAIS = 'jeton-de-relais-0123456789abcdef';
export const UTILISATEUR = 'alice';
export const entetesRelais = (identite: string | null = UTILISATEUR): Record<string, string> => ({ 'X-Relais-Jeton': JETON_RELAIS, ...(identite !== null && { 'Remote-User': identite }) });
export const RACINE = join(import.meta.dirname, '..', '..');

// Le bloc du job `nom` de `.gitlab-ci.yml` (de sa ligne à la prochaine clé de premier niveau), commentaires retirés ; `null` s'il n'existe pas.
export function blocDuJob(ci: string, nom: string): string | null {
  const lignes = ci.split('\n');
  const debut = lignes.findIndex((l) => l === `${nom}:`);
  if (debut < 0) return null;
  const bloc: string[] = [];
  for (const l of lignes.slice(debut + 1)) {
    if (/^\S/.test(l) && !l.startsWith('#')) break;
    bloc.push(l.replace(/(^|\s)#.*$/, ''));
  }
  return bloc.join('\n');
}

// Le sous-bloc d'une clé de job (indentée de deux espaces) : ses lignes jusqu'à la prochaine clé de job ou de premier niveau ; `null` si la clé manque.
export function sousBloc(bloc: string, cle: string): string | null {
  const lignes = bloc.split('\n');
  const debut = lignes.findIndex((l) => l === `  ${cle}:` || new RegExp(`^ {2}${cle}:\\s`).test(l));
  if (debut < 0) return null;
  const corps: string[] = [];
  for (const l of lignes.slice(debut + 1)) {
    if (l.trim() !== '' && /^ {0,2}\S/.test(l)) break;
    corps.push(l);
  }
  return corps.join('\n');
}

export async function lancer(o: Partial<Options> = {}): Promise<{ c: Cockpit; port: number }> {
  const c = new Cockpit({
    config: { modules: ['demo'] },
    chemins: [join(RACINE, 'modules')],
    port: 0,
    veille: false,
    journal: () => {},
    ...o,
  });
  return { c, port: await c.demarrer() };
}

export interface Client {
  ws: WebSocket;
  recus: MessageServeur[];
  fermeture: Promise<{ code: number; raison: string }>;
  envoyer(m: unknown): void;
  attendre(p: (m: MessageServeur) => boolean, ms?: number): Promise<MessageServeur>;
}

// `hote` : adresse jointe (défaut localhost) ; `local` : adresse source du client (alias de bouclage, réseau.test.ts) ;
// `nom` : en-tête Host à présenter à la place de `hote:port` (nom d'un relais de confiance, reseau.test.ts) ;
// `entetes` : autres en-têtes de l'ouverture (jeton du relais, identité) ; `bonjour: false` : n'envoie pas le bonjour.
export async function client(port: number, o: { bonjour?: boolean; origine?: string; hote?: string; local?: string; nom?: string; entetes?: Record<string, string> } = {}): Promise<Client> {
  const hote = o.hote ?? 'localhost';
  const ws = new WebSocket(`ws://${hote}:${port}/ws`, { origin: o.origine ?? `http://${hote}:${port}`, localAddress: o.local, headers: { ...(o.nom && { Host: o.nom }), ...o.entetes } });
  const recus: MessageServeur[] = [];
  const guetteurs = new Set<() => void>();
  ws.on('message', (d) => {
    recus.push(JSON.parse(String(d)) as MessageServeur);
    for (const g of guetteurs) g();
  });
  const fermeture = new Promise<{ code: number; raison: string }>((ok) =>
    ws.on('close', (code, r) => ok({ code, raison: String(r) })),
  );
  await new Promise((ok, ko) => {
    ws.once('open', ok);
    ws.once('error', ko);
  });
  const c: Client = {
    ws,
    recus,
    fermeture,
    envoyer: (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)),
    attendre: (p, ms = 10_000) =>
      new Promise((ok, ko) => {
        let vu = 0;
        const voir = () => {
          for (; vu < recus.length; vu++) {
            if (p(recus[vu])) {
              guetteurs.delete(voir);
              clearTimeout(t);
              return ok(recus[vu]);
            }
          }
        };
        const t = setTimeout(() => {
          guetteurs.delete(voir);
          ko(new Error(`rien reçu ; vu : ${JSON.stringify(recus)}`));
        }, ms);
        guetteurs.add(voir);
        voir();
      }),
  };
  if (o.bonjour !== false) {
    c.envoyer({ t: 'bonjour', v: VERSION_PROTOCOLE });
    await c.attendre((m) => m.t === 'bienvenue');
  }
  return c;
}

// Adresse jointe et adresse source facultatives des clients bruts (alias de bouclage).
export type Reseau = { hote?: string; local?: string };

// Ouverture de WebSocket brute, en-têtes au choix : rend le code HTTP, 101 si acceptée.
export function ouverture(port: number, entetes: Record<string, string>, reseau: Reseau = {}): Promise<number> {
  return new Promise((ok, ko) => {
    const r = request({
      host: reseau.hote ?? '127.0.0.1',
      localAddress: reseau.local,
      port,
      path: '/ws',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
        ...entetes,
      },
    });
    r.on('response', (res) => {
      res.resume();
      ok(res.statusCode ?? 0);
    });
    r.on('upgrade', (_res, socket) => {
      socket.destroy();
      ok(101);
    });
    r.on('error', ko);
    r.end();
  });
}

// GET brut, Host au choix (fetch interdit de le fixer).
export function obtenir(port: number, entetes: Record<string, string>, chemin = '/', reseau: Reseau = {}): Promise<{ code: number; entetes: Record<string, unknown> }> {
  return new Promise((ok, ko) => {
    const r = request({ host: reseau.hote ?? '127.0.0.1', localAddress: reseau.local, port, path: chemin, headers: entetes }, (res) => {
      res.resume();
      ok({ code: res.statusCode ?? 0, entetes: res.headers });
    });
    r.on('error', ko);
    r.end();
  });
}

// gc-cockpit#131 (WI-1) : de quoi donner aux recettes de sécurité (vrai cœur, vrai module en processus séparé) l'option de construction
// `horlogeEchap`, sans toucher au chemin de service. Le banc écrit dans son dossier temporaire un module d'essai mince sous `maire/`
// (module.json recopié, serveur.ts qui reprend le module du dépôt et passe l'horloge) ; l'horloge lit un fichier du dossier temporaire de
// l'essai, par une variable d'environnement lue par ce module d'essai SEULEMENT (jamais par le module de production).
export interface ModuleHorloge {
  chemins: string; // dossier des modules d'essai, à mettre avant `modules` dans `chemins`
  fichier: string; // fichier d'horloge, lu par le module d'essai
  avancer(ms?: number): void; // avance l'horloge injectée (défaut : `interruptionMs` du maire, 3000)
}

export function preparerModuleHorloge(tmp: string, maintenant = 1_000_000, pas = 3000): ModuleHorloge {
  const chemins = join(tmp, 'modules-essai');
  const dossier = join(chemins, 'maire');
  mkdirSync(join(dossier, 'web'), { recursive: true }); // le test de contrat exige un dossier web/ avec des onglets déclarés
  copyFileSync(join(RACINE, 'modules', 'maire', 'module.json'), join(dossier, 'module.json'));
  const serveur = pathToFileURL(join(RACINE, 'modules', 'maire', 'serveur.ts')).href;
  writeFileSync(
    join(dossier, 'serveur.ts'),
    [
      `// Module d'essai (#131) : le module maire du dépôt, avec l'horloge du délai d'Échap lue dans un fichier.`,
      `import base, { demarrerAvecHorloge } from '${serveur}';`,
      `import { readFileSync } from 'node:fs';`,
      `const horlogeEchap = () => Number(readFileSync(process.env.GC_HORLOGE_ECHAP, 'utf8').trim());`,
      `export default { ...base, demarrer: (ctx) => demarrerAvecHorloge(ctx, { horlogeEchap }) };`,
      ``,
    ].join('\n'),
  );
  const fichier = join(tmp, 'horloge-echap');
  let t = maintenant;
  const fixer = (v: number) => {
    t = v;
    const voisin = `${fichier}.${process.pid}.tmp`;
    writeFileSync(voisin, String(v));
    renameSync(voisin, fichier);
  };
  fixer(t);
  process.env.GC_HORLOGE_ECHAP = fichier;
  return { chemins, fichier, avancer: (ms = pas) => fixer(t + ms) };
}
