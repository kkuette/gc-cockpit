// Serveur du cockpit : statique de la coque, WebSocket du bus, modules vivants.
// Garanties (recettes dans serveur/test/securite.test.ts) :
// - écoute sur 127.0.0.1 par défaut ; une autre adresse (`ecoute`) seulement avec une liste de
//   relais (`relais`), jamais 0.0.0.0 ni :: ; connexion d'une adresse hors liste fermée avant toute
//   lecture (ecoute.ts) ; recettes : serveur/test/reseau.test.ts ;
// - pas de jeton de navigateur (#88) : en bouclage, l'adresse et Host/Origin ; derrière un relais de
//   confiance, l'authentification faite à l'entrée web : requête venue d'un relais listé, jeton du
//   relais (`X-Relais-Jeton`), identité de `utilisateurs` dans l'en-tête d'identité (`Remote-User` par
//   défaut). Cet en-tête n'est lu que dans ce mode et que d'un relais listé ; aucun autre en-tête de
//   relais (X-Forwarded-*, Forwarded…) n'est lu ;
// - classe de la requête par l'adresse de sa socket, jamais par un en-tête : d'un relais listé, Host =
//   un des `noms` sans port et Origin = https://<Host> ; d'ailleurs, Host = localhost, 127.0.0.1 ou
//   l'adresse d'écoute, avec le port (rebinding DNS) ;
// - Origin, si présente, = celle du cockpit ; exigée à l'ouverture de la WebSocket ;
// - aucune donnée avant le bonjour : le premier message de la WebSocket est `bonjour` (version du protocole) ;
// - trames de 64 Kio au plus, enveloppe et arguments de commande validés par schéma ;
// - document de module (cadre.ts) : adresse signée et CSP sandbox sans same-origin ni réseau.
// Évolution à chaud : un module installé, réinstallé ou désinstallé (outils/module.ts), ou
// ajouté à la liste de la config ou retiré, est chargé, rechargé ou déchargé sans
// redémarrer le cœur ; un tableau de l'instance aussi. Le cœur ne lit les modules que dans
// les dossiers d'installation : jamais dans une copie de travail.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, watch, type FSWatcher } from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, dirname, join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import { Bus, type Abonne } from './bus.ts';
import { cleModule, cspCadre, signatureValide } from './cadre.ts';
import { RACINE } from './chemins.ts';
import { admission, canonique, cspPage, dansReseaux, ErreurEcoute, hoteUrl, juger, JournalRefus, lireEcoute, lireJetonRelais, PERMISSIONS_CADRE, PERMISSIONS_PAGE, type Admission, type Ecoute, type Verdict } from './ecoute.ts';
import { Releveur } from './mise-a-jour.ts';
import { ajv, lireManifeste, lireTableaux, sujetsDuTableau, validerManifeste, type Manifeste } from './modules.ts';
import {
  FERMETURE,
  RE_SUJET,
  TAILLE_MAX_TRAME,
  VERSION_PROTOCOLE,
  type ConfigVue,
  type VersionCockpit,
  PALETTES,
  type MessageClient,
  type MessageServeur,
} from './protocole.ts';
import type { Projet } from './contrat.ts';
import { ecartsConfig, nettoyerConfig, reglageRegard } from './forme-config.ts';
import { normaliserProjets, vueProjets } from './projets.ts';
import { ErreurCommande, Registre } from './registre.ts';

// `bandeau` (avant #7) est accepté et ignoré.
export interface ConfigInstance {
  titre?: string;
  port?: number;
  modules?: string[]; // absent = tous ceux du premier dossier de modules
  onglets?: string[];
  accueil?: string;
  palette?: string; // thème de couleur par défaut de l'instance (PALETTES) ; absent = actuel (#57)
  regard?: { pause?: boolean; grace_s?: number }; // #111 : pause des lectures sans onglet (défaut : active, grâce de 30 s) ; relue à chaud
  ecoute?: string; // lues au démarrage seulement, comme `port` (voir ecoute.ts)
  noms?: string[];
  relais?: string[];
  relais_jeton_fichier?: string; // #47 : le fichier du secret partagé avec le relais (X-Relais-Jeton), obligatoire avec `relais`
  utilisateurs?: string[]; // #88 : les identités admises derrière le relais, obligatoire avec `relais`
  identite_entete?: string; // #88 : nom de l'en-tête d'identité du relais (défaut Remote-User)
  [section: string]: unknown;
}

export interface Options {
  config: ConfigInstance;
  ecartsConfig?: string[]; // écarts de forme déjà relevés par l'appelant (principal.ts) ; ils s'affichent dans `coeur.config`
  fichierConfig?: string; // relu à chaud s'il change
  avisDemarrage?: string[]; // lignes à porter au journal une fois l'écoute ouverte (principal.ts : fichier de jeton devenu inutile)
  chemins: string[]; // dossiers des modules installés, dans l'ordre de recherche
  web?: string; // coque construite ; absente = pas de statique
  tableaux?: string; // dossier de tableaux de l'instance, relu à chaud
  instance?: string; // nom de l'instance, donné aux modules
  etat?: string; // dossier des données durables de l'instance, donné aux modules
  port?: number; // 0 = au choix du système (tests)
  ecoute?: string; // adresse d'écoute donnée au lancement (`--ecoute`, #76) : l'emporte sur la clé `ecoute`, mêmes règles
  journal?: (m: string) => void;
  delaiBonjour?: number;
  regardMs?: number; // délai de grâce injecté par les tests (ms, sans plancher) ; l'emporte sur `regard.grace_s`
  veille?: boolean; // surveiller les fichiers (défaut : oui)
  version?: VersionCockpit | null; // version du cœur installé (lireVersion) ; absente = inconnue
  delaiReleveMs?: number; // délai du premier relevé de mise à jour (#73) ; 5000 par défaut, 0 en test
}

const RETARD_MAX = 8 * 1024 * 1024;
const BATTEMENT_MS = 15_000;
const S_SUJET = { type: 'string', pattern: RE_SUJET };

const validerMessage = ajv.compile<MessageClient>({
  type: 'object',
  required: ['t'],
  discriminator: { propertyName: 't' },
  oneOf: [
    {
      // `jeton` : champ d'un ancien client (avant #88), accepté et ignoré pour qu'un onglet resté ouvert reçoive la fermeture « version » et se recharge
      properties: { t: { const: 'bonjour' }, v: { type: 'integer' }, jeton: { type: 'string', maxLength: 256 } },
      required: ['v'],
      additionalProperties: false,
    },
    {
      properties: {
        t: { const: 'abonner' },
        sujet: S_SUJET,
        depuis: {
          type: 'object',
          properties: { epoque: { type: 'string', maxLength: 64 }, seq: { type: 'integer', minimum: 0 } },
          required: ['epoque', 'seq'],
          additionalProperties: false,
        },
      },
      required: ['sujet'],
      additionalProperties: false,
    },
    { properties: { t: { const: 'desabonner' }, sujet: S_SUJET }, required: ['sujet'], additionalProperties: false },
    {
      properties: { t: { const: 'commande' }, id: { type: 'string', minLength: 1, maxLength: 64 }, nom: S_SUJET, args: {} },
      required: ['id', 'nom'],
      additionalProperties: false,
    },
  ],
});

export class Cockpit {
  readonly bus = new Bus();
  readonly app: FastifyInstance;
  readonly registre: Registre;
  private config: ConfigInstance;
  private projets: Projet[]; // normalisés depuis la config (projet implicite compris) : jamais vide
  private erreurs = new Map<string, string[]>(); // par module, ou « config » ; « config.palette » : le point exclut tout nom de module
  private manquants = new Set<string>(); // modules de la liste `modules` qui portent l'erreur « clé requise manquante »
  private palette = 'actuel';
  private port = 0;
  private ecoute?: Ecoute;
  private postes?: ReadonlySet<string>; // relais, posé avant listen ; absent = pas de filtre (bouclage)
  private acces?: Admission; // dépend du port, posé après listen ; absent = tout refusé
  private readonly refus = new JournalRefus();
  private regards = 0;
  private dernierRegard = 0;
  private regardCourant = false; // dernier état « regardé » transmis au registre (#111) ; non regardé au départ
  private readonly minuteurs: NodeJS.Timeout[] = [];
  private readonly veilleurs: FSWatcher[] = [];
  private readonly rechargements = new Map<string, () => void>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: TAILLE_MAX_TRAME });
  // `identite` : l'identité admise à l'ouverture (mode relais) ; absente en bouclage. Rien ne s'appuie dessus pour l'instant (#88).
  private readonly clients = new Map<WebSocket, { vivant: boolean; authentifie: boolean; identite?: string }>();
  private readonly opt: Options;
  private readonly log: (m: string) => void;
  private readonly cle = randomBytes(32); // adresses signées des cadres ; renouvelée à chaque démarrage
  private readonly instance = { nom: '', port: 0, etat: '', theme: '' };
  private publication?: NodeJS.Timeout;
  private aPublier = { config: false, sources: false };
  private releveur?: Releveur; // comparaison à la forge (#73) ; absent = clé `mise_a_jour` absente de la config
  private releveurPret = false; // faux avant demarrer() : appliquer() ne touche alors pas au releveur

  constructor(opt: Options) {
    this.opt = opt;
    // Config mal typée au démarrage : les clés fautives sont ignorées, l'erreur reste affichée, le cœur démarre.
    const { config, ecarts } = nettoyerConfig(opt.config);
    this.config = config;
    this.projets = projetsDe(config);
    this.log = opt.journal ?? ((m) => console.log(`${new Date().toISOString()} ${m}`));
    Object.assign(this.instance, {
      nom: opt.instance ?? 'dev',
      etat: opt.etat ?? '',
      theme: join(opt.web ?? join(RACINE, 'web', 'src'), 'theme.css'),
    });
    this.registre = new Registre({
      bus: this.bus,
      instance: this.instance,
      cle: this.cle,
      journal: this.log,
      changement: (quoi) => this.republier(quoi),
    });
    this.bus.declarer('coeur.config', 'etat');
    const tous = [...(opt.ecartsConfig ?? []), ...ecarts];
    if (tous.length) {
      this.erreurs.set('config', [`config invalide au démarrage, clés fautives ignorées : ${tous.join(' ; ')}`]);
      this.log(`config invalide au démarrage : ${tous.join(' ; ')}`);
    }
    this.bus.declarer('coeur.sources', 'etat');
    this.bus.declarer('coeur.graphe', 'etat'); // contributions au graphe de la city, agrégées par le registre
    this.bus.publier('coeur.graphe', []);

    // L'import map est le seul script en ligne : autorisé par son empreinte, rien d'autre.
    const carte = opt.web && /<script type="importmap">([^<]*)<\/script>/.exec(readFileSync(join(opt.web, 'index.html'), 'utf8'));
    const scripts = carte ? `'self' 'sha256-${createHash('sha256').update(carte[1]).digest('base64')}'` : "'self'";

    // forceCloseConnections : sinon close() attend sans fin les sockets d'un navigateur sans requête finie (#24).
    this.app = Fastify({ logger: false, bodyLimit: TAILLE_MAX_TRAME, forceCloseConnections: true });
    // Filtre de poste : en tête des écouteurs de connexion, avant le parseur HTTP et l'upgrade ; il ne
    // lit que la socket (jamais un en-tête). `postes` est posé avant listen : aucune fenêtre ouverte.
    this.app.server.prependListener('connection', (s) => {
      const a = canonique(s.remoteAddress ?? '');
      if (!this.postes || (a && (this.postes.has(a) || dansReseaux(this.ecoute?.reseaux, a)))) return;
      const ligne = this.refus.refuser(a ?? '?', Date.now());
      if (ligne) this.log(ligne);
      s.destroy();
    });
    this.app.addHook('onRequest', async (req, rep) => {
      const v = this.juger(req.socket.remoteAddress, req.headers, false);
      if (!('classe' in v)) return rep.code(403).type('text/plain; charset=utf-8').send('refusé');
      rep.headers({
        'content-security-policy': cspPage(scripts, req.headers.host!, v.classe === 'nom'),
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-cache',
        'permissions-policy': PERMISSIONS_PAGE,
      });
    });
    if (opt.web) this.app.register(fastifyStatic, { root: opt.web, cacheControl: false });
    else this.app.get('/', async () => 'gc-cockpit');
    // Partie web d'un module chargé : deux fichiers possibles, lus dans son dossier d'installation.
    this.app.get<{ Params: { nom: string; fichier: string } }>('/modules/:nom/:fichier', async (req, rep) => {
      const { nom, fichier } = req.params;
      const m = this.registre.modules.get(nom);
      const f = m && (fichier === 'index.js' || fichier === 'index.css') ? join(m.dossier, 'web', fichier) : '';
      if (!f || !existsSync(f)) return rep.code(404).type('text/plain; charset=utf-8').send('introuvable');
      return rep.type(fichier.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8').send(readFileSync(f));
    });

    // Document de module pour un cadre isolé : adresse signée par le module (ctx.adresse).
    this.app.get<{ Params: { nom: string; '*': string }; Querystring: { exp?: string; sig?: string } }>(
      '/cadre/:nom/*',
      async (req, rep) => {
        const { nom, '*': chemin } = req.params;
        rep.header('permissions-policy', PERMISSIONS_CADRE); // première instruction : le 404, le 403 et le succès refusent le micro (#135)
        const introuvable = () => rep.code(404).type('text/plain; charset=utf-8').send('introuvable');
        if (!this.registre.modules.has(nom)) return introuvable();
        if (!signatureValide(cleModule(this.cle, nom), chemin, req.query.exp, req.query.sig)) {
          return rep.code(403).type('text/plain; charset=utf-8').send('adresse expirée ou invalide');
        }
        const d = await this.registre.document(nom, chemin).catch(() => null);
        if (!d) return introuvable();
        rep.headers({ 'content-security-policy': cspCadre(this.port, this.ecoute?.posee ? this.ecoute.adresse : undefined, this.ecoute?.noms), 'cache-control': 'no-store' });
        if (d.telechargement) rep.header('content-disposition', 'attachment');
        return rep.type(d.type).send(typeof d.corps === 'string' ? d.corps : Buffer.from(d.corps));
      },
    );

    this.app.server.on('upgrade', (req, socket, head) => {
      const refuser = (code: string) => socket.end(`HTTP/1.1 ${code}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      // admettre d'abord, puis le chemin comparé sans `new URL` : une cible mal formée (forme absolue invalide)
      // ne doit jamais lever dans cet écouteur natif, qui tuerait le cœur.
      const v = this.juger(req.socket.remoteAddress, req.headers, true);
      if (!('classe' in v)) return refuser('403 Forbidden');
      if ((req.url ?? '').split(/[?#]/, 1)[0] !== '/ws') return refuser('404 Not Found');
      this.wss.handleUpgrade(req, socket, head, (ws) => this.connexion(ws, v.identite));
    });
  }

  // Jugement d'une requête ou d'une ouverture de WebSocket ; tout refus est journalisé (adresse, motif de la liste fermée,
  // identité refusée si elle a la forme d'une identité), au plus une ligne par adresse et motif et par minute.
  private juger(source: string | undefined, h: IncomingHttpHeaders, exigee: boolean): Verdict {
    const v: Verdict = this.acces
      ? juger(this.acces, source, h.host, h.origin, exigee, h['x-relais-jeton'], h[this.acces.identite])
      : { refus: 'Host ou Origin non admis' };
    if (!('classe' in v)) {
      const ligne = this.refus.refuser(canonique(source ?? '') ?? '?', Date.now(), v.refus, v.identite);
      if (ligne) this.log(ligne);
    }
    return v;
  }

  async demarrer(): Promise<number> {
    // L'adresse du lancement passe par Options, pas par la config : un rechargement de config.json ne la perd pas.
    this.ecoute = lireEcoute(this.opt.ecoute === undefined ? this.config : { ...this.config, ecoute: this.opt.ecoute });
    const jeton = this.ecoute.jetonFichier ? lireJetonRelais(this.ecoute.jetonFichier) : undefined; // avant listen : un fichier mauvais n'ouvre rien
    const { adresse } = this.ecoute;
    // Avant listen : le filtre de connexion ne doit jamais être ouvert pendant l'écoute (il ne dépend pas du port).
    this.postes = this.ecoute.relais;
    const demande = this.opt.port ?? this.config.port ?? 8790;
    try {
      await this.app.listen({ host: adresse, port: demande });
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      throw new ErreurEcoute(`impossible d'écouter sur ${hoteUrl(adresse)}:${demande} : ${err.code ?? err.message}`);
    }
    this.port = (this.app.server.address() as AddressInfo).port;
    this.acces = admission(this.ecoute, this.port, jeton);
    this.instance.port = this.port;
    // Avant appliquer() : sa première publication doit déjà porter l'état de `mise_a_jour`.
    this.releveurPret = true;
    this.lancerReleveur();
    await this.appliquer(this.config);
    this.minuteurs.push(setInterval(() => this.registre.tic(this.majRegard()), 1000));
    this.minuteurs.push(setInterval(() => this.battre(), BATTEMENT_MS));
    if (this.opt.veille !== false) this.veiller();
    this.log(`écoute sur http://${hoteUrl(adresse)}:${this.port}/`);
    for (const l of this.opt.avisDemarrage ?? []) this.log(l);
    return this.port;
  }

  async arreter(): Promise<void> {
    for (const t of this.minuteurs) clearInterval(t);
    for (const v of this.veilleurs) v.close();
    this.releveurPret = false;
    this.releveur?.arreter();
    clearTimeout(this.publication);
    const modules = this.registre.arreter(); // attendu : aucun processus de module ne survit au cœur (#76)
    for (const ws of this.clients.keys()) ws.terminate();
    await this.app.close();
    await modules;
  }

  // #111 : l'état « regardé » se décide ici et nulle part ailleurs. Regardée = un client est passé par le `bonjour` et n'est
  // pas parti, ou le dernier est parti depuis moins du délai de grâce (`regard.grace_s`, 30 s par défaut ; `regardMs` des
  // tests l'emporte). Pause éteinte (`regard.pause: false`) : toujours regardée. Au départ, personne n'est venu : non regardée.
  regarde(): boolean {
    const r = reglageRegard(this.config);
    if (!r.pause) return true;
    const grace = this.opt.regardMs ?? r.graceMs;
    return this.regards > 0 || (this.dernierRegard > 0 && Date.now() - this.dernierRegard < grace);
  }

  // Compare l'état « regardé » au dernier transmis ; à chaque changement, le dit au registre (qui le dit aux modules et marque
  // les sources « en rafraîchissement ») et écrit une ligne au journal, sans nom de client. Rend l'état courant. Une fermeture
  // ne fait rien sur le moment : la grâce court, et un rechargement de page dans la grâce ne change rien.
  private majRegard(): boolean {
    const r = this.regarde();
    if (r === this.regardCourant) return r;
    this.regardCourant = r;
    if (r) this.log(this.regards > 0 ? 'regard : un client, reprise des lectures' : 'regard : pause éteinte, lectures vers Gas City reprises');
    else if (this.dernierRegard > 0) this.log(`regard : plus personne depuis ${Math.round((Date.now() - this.dernierRegard) / 1000)} s, lectures vers Gas City en pause`);
    else this.log('regard : personne ne regarde, lectures vers Gas City en pause');
    this.registre.regard(r);
    return r;
  }

  // Met les modules vivants d'accord avec la config : charge, recharge si la section a
  // changé, décharge ceux qui n'y sont plus. La palette suit la même config : valeur connue ou
  // absente (= actuel), elle est prise et son erreur effacée ; inconnue, l'ancienne reste et
  // `config.palette` porte l'erreur.
  async appliquer(config: ConfigInstance): Promise<void> {
    const avant = this.config;
    const projetsAvant = JSON.stringify(this.projets);
    this.config = config;
    this.projets = projetsDe(config);
    this.majRegard(); // avant de charger : le registre connaît l'état dès le premier module, et un changement de `regard` à chaud s'applique
    const projetsChange = JSON.stringify(this.projets) !== projetsAvant;
    this.appliquerPalette(config.palette);
    // Section `mise_a_jour` changée (ajoutée, modifiée, retirée) : le releveur repart ; la publication ci-dessous porte le nouvel état.
    if (this.releveurPret && JSON.stringify(avant.mise_a_jour) !== JSON.stringify(config.mise_a_jour)) this.lancerReleveur();
    const voulus = this.voulus();
    for (const nom of [...this.registre.modules.keys()]) {
      if (!voulus.includes(nom)) {
        this.registre.decharger(nom);
        this.erreurs.delete(nom);
      }
    }
    this.noterManques();
    this.republier(); // onglets de tous les modules voulus, avant le premier chargement (#27)
    for (const nom of voulus) {
      const vivant = this.registre.modules.has(nom);
      // Un changement de `projets` ne recharge que les modules dont le manifeste déclare `projets: true` (#96).
      const depend = projetsChange && this.registre.modules.get(nom)?.manifeste.projets === true;
      if (vivant && !depend && JSON.stringify(sectionDe(avant, nom)) === JSON.stringify(sectionDe(config, nom))) continue;
      await this.charger(nom);
    }
    this.republier();
  }

  // Un releveur par section `mise_a_jour` : l'ancien est arrêté (minuterie et relevé en vol), le nouveau relève après le délai initial.
  private lancerReleveur(): void {
    this.releveur?.arreter();
    const section = this.config.mise_a_jour;
    this.releveur =
      section === undefined || section === null
        ? undefined
        : new Releveur({ config: section, version: this.opt.version ?? null, journal: this.log, changement: () => this.republier(), delaiInitialMs: this.opt.delaiReleveMs ?? 5000 });
    this.releveur?.demarrer();
  }

  private appliquerPalette(valeur: unknown): void {
    if (valeur === undefined || (typeof valeur === 'string' && (PALETTES as readonly string[]).includes(valeur))) {
      this.palette = (valeur as string | undefined) ?? 'actuel';
      this.erreurs.delete('config.palette');
      return;
    }
    const lue = typeof valeur === 'string' ? valeur : JSON.stringify(valeur);
    this.erreurs.set('config.palette', [
      `config : palette « ${lue.slice(0, 40)} » inconnue, thème en vigueur : ${this.palette} ; valeurs admises : ${PALETTES.join(', ')}`,
    ]);
  }

  async charger(nom: string): Promise<void> {
    // Toute voie de chargement passe ici (config, installation vue par la veille) : sans ses clés requises, jamais.
    if (this.manques(nom).length) {
      this.noterManques();
      this.republier();
      return;
    }
    const dossier = this.trouver(nom);
    const ecarts = dossier
      ? await this.registre.charger(dossier, this.section(nom), this.projets)
      : [`introuvable dans ${this.opt.chemins.join(', ')}`];
    if (ecarts.length) {
      const garde = this.registre.modules.has(nom) ? ' (la version en service reste chargée)' : '';
      this.erreurs.set(nom, ecarts.map((e) => `${nom} : ${e}${garde}`));
      this.log(`${nom} refusé :\n  ${ecarts.join('\n  ')}`);
    } else {
      this.erreurs.delete(nom);
    }
    this.republier();
  }

  private section(nom: string): Record<string, unknown> {
    const s = sectionDe(this.config, nom);
    return s && typeof s === 'object' ? (s as Record<string, unknown>) : {};
  }

  private voulus(): string[] {
    return (this.config.modules ?? this.presents(this.opt.chemins[0])).filter((nom) => this.requisOk(nom));
  }

  // `requiert` du manifeste : les clés requises qui ne sont pas une chaîne non vide dans la section de
  // l'instance (pas dans `defauts` : un défaut vide ne suffit pas). Module introuvable ou manifeste
  // refusé : aucune, il est gardé pour que son erreur (« introuvable », schéma) reste affichée.
  private manques(nom: string): string[] {
    const dossier = this.trouver(nom);
    const section = this.section(nom);
    return ((dossier ? manifesteValide(dossier) : undefined)?.requiert ?? []).filter((cle) => typeof section[cle] !== 'string' || section[cle] === '');
  }

  // Liste `modules` explicite : un module nommé mais privé d'une clé requise reste muet, l'opérateur le lit
  // dans les erreurs. Recalculé à chaque appel : un module sorti de la liste (ou liste redevenue implicite)
  // perd son erreur.
  private noterManques(): void {
    for (const nom of this.manquants) this.erreurs.delete(nom);
    this.manquants.clear();
    for (const nom of this.config.modules ?? []) {
      const manque = this.manques(nom);
      if (!manque.length) continue;
      this.erreurs.set(nom, [`${nom} : clé requise manquante : ${manque.join(', ')}`]);
      this.manquants.add(nom);
    }
  }

  private requisOk(nom: string): boolean {
    return this.manques(nom).length === 0;
  }

  private presents(dossier: string | undefined): string[] {
    if (!dossier || !existsSync(dossier)) return [];
    return readdirSync(dossier)
      .filter((n) => existsSync(join(dossier, n, 'module.json')))
      .sort();
  }

  private trouver(nom: string): string | undefined {
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(nom)) return undefined;
    return this.opt.chemins.map((c) => join(c, nom)).find((d) => existsSync(join(d, 'module.json')));
  }

  private veiller(): void {
    // La config se veille par son dossier : un veilleur posé sur le fichier suit son inode, et
    // un remplacement atomique (fichier temporaire renommé : sed -i, éditeurs) l'en détacherait.
    const f = this.opt.fichierConfig;
    if (f && existsSync(f)) {
      const relire = apres(300, () => {
        try {
          const lue: unknown = JSON.parse(readFileSync(f, 'utf8'));
          const ecarts = ecartsConfig(lue);
          if (ecarts.length) throw new Error(ecarts.join(' ; '));
          this.erreurs.delete('config');
          // `appliquer` est asynchrone : un rejet ne doit jamais rester sans réponse (il tuerait le cœur).
          this.appliquer(lue as ConfigInstance).catch((e: unknown) => {
            this.erreurs.set('config', [`config : application échouée : ${(e as Error)?.message ?? String(e)}`]);
            this.republier();
          });
        } catch (e) {
          this.erreurs.set('config', [`config illisible, l'ancienne reste en vigueur : ${(e as Error).message}`]);
          this.republier();
        }
      });
      this.veilleurs.push(watch(dirname(f), (_evt, n) => {
        if (String(n ?? '') === basename(f)) relire();
      }));
    }
    if (this.opt.tableaux && existsSync(this.opt.tableaux)) {
      this.veilleurs.push(watch(this.opt.tableaux, apres(300, () => this.republier())));
    }
    // Une installation renomme <nom> dans le dossier : rechargement, ou déchargement s'il a disparu.
    for (const chemin of this.opt.chemins) {
      if (!existsSync(chemin)) continue;
      this.veilleurs.push(
        watch(chemin, (_evt, f) => {
          const nom = String(f ?? '');
          const suivi = this.registre.modules.has(nom) || this.erreurs.has(nom);
          const voulu = this.voulus().includes(nom);
          if (nom.startsWith('.') || !(suivi || voulu)) return;
          if (!this.rechargements.has(nom)) this.rechargements.set(nom, apres(300, () => void this.rafraichir(nom)));
          this.rechargements.get(nom)?.();
        }),
      );
    }
  }

  private async rafraichir(nom: string): Promise<void> {
    if (this.trouver(nom)) return this.charger(nom);
    this.registre.decharger(nom);
    this.erreurs.set(nom, [`${nom} : désinstallé`]);
    this.republier();
  }

  // Les changements arrivent par rafales (rechargement, fin de sources) : une publication par
  // tour de boucle suffit ; la config (onglets, tableaux) ne repart que si elle a pu changer.
  private republier(quoi: 'config' | 'sources' = 'config'): void {
    if (quoi === 'config') this.aPublier.config = true;
    this.aPublier.sources = true;
    if (this.publication) return;
    this.publication = setTimeout(() => {
      this.publication = undefined;
      if (this.aPublier.config) this.bus.publier('coeur.config', this.vue());
      this.bus.publier('coeur.sources', this.registre.etatsSources());
      this.aPublier = { config: false, sources: false };
    }, 0);
  }

  // Onglets : ceux des modules, puis les tableaux (modules, puis instance) ; ordre de la config.
  // Fixes dès la première publication (#27) : les onglets d'un module voulu viennent de son
  // manifeste, lu avant son code ; pas encore prêt ou en échec, il garde sa place (`etat`).
  vue(): ConfigVue {
    const c = this.config;
    const onglets: ConfigVue['onglets'] = [];
    const erreurs = [...this.erreurs.values()].flat();
    const vivants = this.registre.modules;
    const dossiers: string[] = [];
    const attente = new Map<string, { etat: 'chargement' } | { etat: 'erreur'; erreur: string }>(); // modules voulus, pas encore vivants
    let panneau: ConfigVue['panneau'];
    const titres: ConfigVue['titres'] = {};
    const indicateurs: ConfigVue['indicateurs'] = [];
    const sections: ConfigVue['sections'] = [];
    const modules: NonNullable<ConfigVue['modules']> = [];
    for (const nom of new Set([...this.voulus(), ...vivants.keys()])) {
      const m = vivants.get(nom);
      const dossier = m?.dossier ?? this.trouver(nom);
      const manifeste = m?.manifeste ?? (dossier ? manifesteValide(dossier) : undefined);
      if (!dossier || !manifeste) continue;
      dossiers.push(dossier);
      modules.push({ nom, version: manifeste.version });
      if (manifeste.titre) titres[nom] = manifeste.titre;
      if (!m) {
        const e = this.erreurs.get(nom);
        const etat = e ? { etat: 'erreur' as const, erreur: e.join(' ; ') } : { etat: 'chargement' as const };
        attente.set(nom, etat);
        for (const o of manifeste.onglets) onglets.push({ id: o.id, titre: o.titre, module: nom, ...(o.panneau ? { panneau: o.panneau } : {}), ...(o.cache ? { cache: true } : {}), ...etat });
        continue;
      }
      const css = existsSync(join(m.dossier, 'web', 'index.css'));
      for (const o of m.manifeste.onglets) {
        onglets.push({ id: o.id, titre: o.titre, module: m.nom, v: m.installation, css, ...(o.panneau ? { panneau: o.panneau } : {}), ...(o.cache ? { cache: true } : {}) });
      }
      if (m.manifeste.panneau && !panneau) panneau = { titre: m.manifeste.panneau.titre, module: m.nom, v: m.installation, css };
      const ind = m.manifeste.indicateur;
      if (ind) indicateurs.push({ module: m.nom, sujet: `${m.nom}.${ind.sujet}`, ancre: ind.ancre });
      for (const s of m.manifeste.sections ?? []) sections.push({ ...s, module: m.nom, v: m.installation, css });
    }
    const tableaux = [
      ...dossiers.flatMap((d) => lireTableaux(join(d, 'tableaux'))),
      ...(this.opt.tableaux ? lireTableaux(this.opt.tableaux) : []),
    ];
    for (const t of tableaux) {
      if (!t.tableau) {
        erreurs.push(`tableau ${t.fichier} : ${t.erreur}`);
        continue;
      }
      const id = t.tableau.id;
      const sujets = sujetsDuTableau(t.tableau);
      // un sujet d'un module en attente n'est pas encore déclaré : l'onglet attend avec lui
      const attendus = sujets.flatMap((s) => attente.get(s.split('.')[0]) ?? []);
      const inconnus = sujets.filter((s) => !this.bus.existe(s) && !attente.has(s.split('.')[0]));
      if (inconnus.length) erreurs.push(`tableau ${id} : sujet inconnu ${inconnus.join(', ')}`);
      else if (onglets.some((o) => o.id === id)) erreurs.push(`tableau ${id} : id déjà pris`);
      else onglets.push({ id, titre: t.tableau.titre, tableau: t.tableau, ...(attendus.find((a) => a.etat === 'erreur') ?? attendus[0]) });
    }
    const ordre = c.onglets ?? [];
    const rang = (id: string) => (ordre.includes(id) ? ordre.indexOf(id) : ordre.length);
    onglets.sort((a, b) => rang(a.id) - rang(b.id));
    return {
      titre: c.titre ?? 'cockpit',
      palette: this.palette,
      accueil: c.accueil && onglets.some((o) => o.id === c.accueil) ? c.accueil : (onglets[0]?.id ?? ''),
      titres,
      onglets,
      ...(panneau ? { panneau } : {}),
      indicateurs,
      sections,
      erreurs,
      version: this.opt.version ?? null,
      mise_a_jour: this.releveur?.vue() ?? null,
      modules,
      projets: vueProjets(this.projets),
    };
  }

  private connexion(ws: WebSocket, identite?: string): void {
    const client = { vivant: true, authentifie: false, ...(identite !== undefined && { identite }) };
    this.clients.set(ws, client);
    ws.on('pong', () => (client.vivant = true));
    ws.on('error', () => {}); // trame trop grosse, etc. : ws ferme lui-même avec le bon code
    const attente = setTimeout(() => ws.close(FERMETURE.protocole, 'bonjour'), this.opt.delaiBonjour ?? 5000);
    const envoyer: Abonne = (m) => {
      if (ws.readyState !== ws.OPEN) return;
      if (ws.bufferedAmount > RETARD_MAX) return ws.close(FERMETURE.retard, 'retard');
      // Un message non sérialisable ne doit jamais remonter jusqu'au cœur (bus, rappel d'un module) : ce client
      // ne le reçoit pas, les autres continuent.
      let texte: string;
      try {
        texte = JSON.stringify(m);
      } catch {
        return this.log('message non sérialisable écarté avant envoi à un client');
      }
      ws.send(texte);
    };
    ws.on('message', (data, binaire) => {
      let m: unknown;
      try {
        m = binaire ? undefined : JSON.parse(String(data));
      } catch {
        m = undefined;
      }
      if (!validerMessage(m)) return ws.close(FERMETURE.protocole, 'protocole');
      if (!client.authentifie) {
        if (m.t !== 'bonjour') return ws.close(FERMETURE.protocole, 'protocole');
        if (m.v !== VERSION_PROTOCOLE) return ws.close(FERMETURE.protocole, 'version');
        client.authentifie = true;
        clearTimeout(attente);
        this.regards += 1;
        this.majRegard(); // avant `bienvenue` : le premier `coeur.sources` que la page reçoit porte déjà « en rafraîchissement »
        envoyer({ t: 'bienvenue', v: VERSION_PROTOCOLE, epoque: this.bus.epoque });
        this.registre.tic(true);
        return;
      }
      if (m.t === 'bonjour') return ws.close(FERMETURE.protocole, 'protocole');
      if (m.t === 'abonner') {
        if (!this.bus.existe(m.sujet)) return envoyer({ t: 'erreur', code: 'sujet', message: `sujet inconnu : ${m.sujet}` });
        this.bus.desabonner(m.sujet, envoyer);
        return this.bus.abonner(m.sujet, envoyer, m.depuis);
      }
      if (m.t === 'desabonner') return this.bus.desabonner(m.sujet, envoyer);
      this.registre.commande(m.nom, m.args ?? {}).then(
        (resultat) => envoyer({ t: 'reponse', id: m.id, ok: true, resultat: resultat ?? null }),
        (e: unknown) => {
          const code = e instanceof ErreurCommande ? e.code : 'echec';
          envoyer({ t: 'reponse', id: m.id, ok: false, erreur: { code, message: (e as Error)?.message ?? String(e) } });
        },
      );
    });
    ws.on('close', () => {
      clearTimeout(attente);
      this.bus.oublier(envoyer);
      this.clients.delete(ws);
      if (client.authentifie) {
        this.regards -= 1;
        this.dernierRegard = Date.now();
      }
    });
  }

  private battre(): void {
    for (const l of this.refus.purger(Date.now())) this.log(l);
    const m = JSON.stringify({ t: 'battement' } satisfies MessageServeur);
    for (const [ws, c] of this.clients) {
      if (!c.vivant) {
        ws.terminate();
        continue;
      }
      c.vivant = false;
      ws.ping();
      if (c.authentifie && ws.readyState === ws.OPEN) ws.send(m);
    }
  }
}

// Section de config d'un module. `projets` est une clé du cœur (#96) : jamais la section d'un module qui s'appellerait ainsi.
function sectionDe(config: ConfigInstance, nom: string): unknown {
  return nom === 'projets' ? undefined : config[nom];
}

// Les projets d'une config. `appliquer` peut recevoir une config que `ecartsConfig` n'a pas jugée (appel direct) : `projets`
// fautif est alors ignoré en entier, comme au démarrage (nettoyerConfig), et l'instance se lit comme une instance sans `projets`.
function projetsDe(config: ConfigInstance): Projet[] {
  const { projets, erreurs } = normaliserProjets(config);
  return erreurs.length ? normaliserProjets({ ...config, projets: undefined }).projets : projets;
}

// Manifeste d'un module pas encore chargé : seulement s'il passe le schéma (sinon, pas d'onglet).
function manifesteValide(dossier: string): Manifeste | undefined {
  try {
    const m = lireManifeste(dossier);
    return validerManifeste(m) ? m : undefined;
  } catch {
    return undefined;
  }
}

function apres(ms: number, f: () => void): () => void {
  let t: NodeJS.Timeout | undefined;
  return () => {
    clearTimeout(t);
    t = setTimeout(f, ms);
  };
}
