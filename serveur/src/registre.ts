// Registre des modules vivants, côté cœur : un processus par module, chargé, vérifié par le
// test de contrat, puis branché sur le bus. Recharger = charger la nouvelle version à côté,
// la vérifier, et ne remplacer l'ancienne que si elle passe : une version cassée ne fait
// pas tomber celle qui tourne.
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fork, type ChildProcess } from 'node:child_process';
import type { Bus } from './bus.ts';
import { cleModule } from './cadre.ts';
import type { Description, Document, Instance, Projet } from './contrat.ts';
import type { VersCoeur, VersModule } from './hote-module.ts';
import { ajv, lireManifeste, validerEnveloppeGraphe, validerNoeudGraphe, verifierModule, type Manifeste } from './modules.ts';
import type { EtatSource, GrapheAgrege, NoeudGraphe } from './protocole.ts';
import { normaliserProjets } from './projets.ts';

// Les projets d'un contexte sans config : le projet implicite (test de contrat, appels sans projets).
const PROJETS_DEFAUT: readonly Projet[] = normaliserProjets({}).projets;

const HOTE = join(import.meta.dirname, 'hote-module.ts');
const DELAI_DESCRIPTION_MS = 10_000;
const DELAI_COMMANDE_MS = 30_000;
const REFUS_PAGE_SEULE = '403 commande réservée à la page';
const RELANCE_MS = 5_000;
const ARRET_MS = 2_000;

export class ErreurCommande extends Error {
  readonly code: 'inconnue' | 'schema' | 'echec' | 'delai';
  constructor(code: ErreurCommande['code'], message: string) {
    super(message);
    this.code = code;
  }
}

interface SourceVivante {
  nom: string;
  complet: string;
  cadence: number;
  dernier: number;
  enCours: boolean;
  etat: EtatSource;
}

export interface ModuleVivant {
  nom: string;
  dossier: string;
  manifeste: Manifeste;
  installation: string; // date d'installation (installe.json), « dev » hors installation
  description: Description;
  proc: ChildProcess;
  sources: SourceVivante[];
  valideurs: Map<string, ReturnType<typeof ajv.compile>>;
  attente: Map<number, { ok: (v: unknown) => void; ko: (e: Error) => void }>;
  panne?: string;
}

export interface Hote {
  bus: Bus;
  instance: Instance;
  cle: Buffer; // clé du cœur, dont chaque module reçoit une dérivée (adresses signées)
  journal(m: string): void;
  changement(quoi: 'config' | 'sources'): void; // onglets et erreurs, ou états des sources
}

export class Registre {
  readonly modules = new Map<string, ModuleVivant>();
  private n = 0;
  private arrete = false;
  private readonly enVol = new Set<ChildProcess>(); // processus lancés dont la description n'est pas encore jugée
  private readonly sorties = new Set<Promise<void>>(); // arrêts en cours : arreter() les attend tous (#76)
  private readonly contributions = new Map<string, NoeudGraphe[]>(); // nœuds retenus, par module vivant
  private readonly hote: Hote;
  private regardCourant = false; // #111 : l'état « regardé » que le cœur a dit en dernier (H-1 : non regardé au départ)
  private nTours = 0;

  constructor(hote: Hote) {
    this.hote = hote;
  }

  // Rend les écarts ; vide = chargé (ou rechargé). `projets` : ceux de l'instance, donnés au module en lecture seule (#96).
  async charger(dossier: string, config: Record<string, unknown>, projets: readonly Projet[] = PROJETS_DEFAUT): Promise<string[]> {
    let manifeste: Manifeste;
    try {
      manifeste = lireManifeste(dossier);
    } catch (e) {
      return [`module.json illisible : ${(e as Error).message}`];
    }
    if (this.arrete) return ['registre arrêté'];
    const proc = lancer(dossier, config, projets, this.hote.instance, cleModule(this.hote.cle, basename(dossier)));
    this.enVol.add(proc);
    let description: Description;
    try {
      description = await premiereDescription(proc);
    } catch (e) {
      this.tuer(proc);
      return this.arrete ? ['registre arrêté'] : [`chargement en échec : ${(e as Error).message}`]; // tué par l'arrêt du cœur
    } finally {
      this.enVol.delete(proc);
    }
    // arrêté pendant l'attente (relance ou rechargement en vol) : ce processus ne doit pas survivre au cœur
    if (this.arrete) {
      this.tuer(proc);
      return ['registre arrêté'];
    }
    const ecarts = verifierModule(dossier, description);
    if (ecarts.length) {
      this.tuer(proc);
      return ecarts;
    }
    const nom = description.nom;
    const ancien = this.modules.get(nom);
    if (ancien) this.arreterModule(ancien, false);

    const bus = this.hote.bus;
    const sujets = new Set<string>();
    for (const [s, d] of Object.entries(description.sujets ?? {})) {
      bus.declarer(`${nom}.${s}`, d.genre, d.garde);
      sujets.add(`${nom}.${s}`);
    }
    const sources: SourceVivante[] = (description.sources ?? []).map((s) => {
      const complet = `${nom}.${s.nom}`;
      bus.declarer(complet, 'etat');
      sujets.add(complet);
      return { nom: s.nom, complet, cadence: s.cadence, dernier: 0, enCours: false, etat: { nom: complet, libelle: s.libelle, etat: 'jamais' } };
    });
    for (const s of ancien ? this.sujetsDe(ancien) : []) if (!sujets.has(s)) bus.retirer(s);

    const mv: ModuleVivant = {
      nom,
      dossier,
      manifeste,
      installation: lireInstallation(dossier),
      description,
      proc,
      sources,
      valideurs: new Map(Object.entries(description.commandes ?? {}).map(([c, d]) => [c, ajv.compile(d.schema)])),
      attente: new Map(),
    };
    this.modules.set(nom, mv);
    proc.on('message', (m: VersCoeur) => this.recevoir(mv, m));
    const tomber = (raison: string) => {
      if (this.modules.get(nom) !== mv || mv.panne) return;
      mv.panne = raison;
      this.retirerContribution(nom); // ses nœuds ne doivent pas rester affichés comme vivants
      for (const a of mv.attente.values()) a.ko(new ErreurCommande('echec', `module en panne : ${raison}`));
      mv.attente.clear();
      for (const s of mv.sources) {
        Object.assign(s.etat, { etat: s.etat.a ? 'erreur' : 'jamais', erreur: `module en panne : ${raison}` });
        delete s.etat.rafraichit; // un module en panne ne relit rien : pas de « en rafraîchissement » sans fin (#111, C-2)
      }
      this.hote.journal(`${nom} : en panne (${raison}), relance dans ${RELANCE_MS / 1000} s`);
      this.hote.changement('config');
      // ponytail: relance fixe ; un backoff si un module tombe en boucle
      setTimeout(() => {
        if (!this.arrete && this.modules.get(nom) === mv) void this.charger(dossier, config, projets);
      }, RELANCE_MS).unref();
    };
    proc.on('error', (e) => tomber(e.message));
    proc.on('exit', (code, sig) => tomber(`sortie ${code ?? sig}`));
    // L'IPC est ordonnée : le module connaît l'état dès son `demarrer`, aussi après un rechargement à chaud ou une relance
    // après une panne (#111, OQ-7).
    proc.send({ t: 'regard', regarde: this.regardCourant } satisfies VersModule);
    proc.send({ t: 'demarrer' } satisfies VersModule);
    this.hote.journal(`${nom} : ${ancien ? 'rechargé' : 'chargé'} (${dossier})`);
    this.hote.changement('config');
    return [];
  }

  decharger(nom: string): void {
    const mv = this.modules.get(nom);
    if (!mv) return;
    this.modules.delete(nom);
    this.arreterModule(mv, true);
    this.hote.journal(`${nom} : déchargé`);
    this.hote.changement('config');
  }

  // Arrêt du cœur : SIGTERM à chaque module (chargements en vol compris), SIGKILL à ARRET_MS pour celui qui traîne, et la
  // promesse ne se résout qu'une fois tous sortis. Le processus du cœur peut alors sortir sans laisser d'orphelin (#76).
  arreter(): Promise<void> {
    this.arrete = true;
    for (const mv of this.modules.values()) this.arreterModule(mv, false);
    this.modules.clear();
    for (const p of this.enVol) this.tuer(p);
    return Promise.all(this.sorties).then(() => undefined);
  }

  etatsSources(): EtatSource[] {
    return [...this.modules.values()].flatMap((m) => m.sources.map((s) => s.etat));
  }

  // Nombre de tours de `tic` depuis le départ (lecture seule) : les essais le prennent pour fenêtre d'observation bornée,
  // à la place d'un délai fixe (#111).
  get tours(): number {
    return this.nTours;
  }

  // Sources dont une lecture est en vol (lecture seule). Une fois la pause installée plus aucune ne part : un essai qui juge une absence de
  // requête attend 0 avant de poser son repère, au lieu d'un nombre de tours qu'une lecture lente dépasserait (#131).
  get lecturesEnVol(): number {
    return [...this.modules.values()].reduce((n, mv) => n + mv.sources.filter((s) => s.enCours).length, 0);
  }

  // Une source que `tic` lancerait maintenant : module vivant (pas en panne), pas déjà en vol, cadence échue. Un seul
  // prédicat pour `tic` et pour le marquage « en rafraîchissement » : les deux ne peuvent pas diverger (#111, C-2).
  private due(mv: ModuleVivant, s: SourceVivante, maintenant: number): boolean {
    return !mv.panne && !s.enCours && maintenant - s.dernier >= s.cadence * 1000;
  }

  // Appelé chaque seconde par le cœur : lance les sources dues, si la page est regardée.
  tic(regarde: boolean): void {
    this.nTours += 1;
    if (!regarde) return;
    const maintenant = Date.now();
    for (const mv of this.modules.values()) {
      for (const s of mv.sources) {
        if (this.due(mv, s, maintenant)) void this.lancerSource(mv, s);
      }
    }
  }

  // #111 : le cœur dit que l'état « regardé » a changé (jamais appelé pour un état inchangé). L'état part à chaque processus
  // de module vivant, qui n'est pas en panne (un module relancé le reçoit avant `demarrer`, voir `charger`). Au passage de
  // non regardé à regardé, chaque source qui va partir au prochain `tic(true)`, ou qui est déjà en vol, est marquée « en
  // rafraîchissement » jusqu'au retour de sa lecture, et `coeur.sources` est publié sur-le-champ, avant le `bienvenue` du
  // client qui réveille l'instance : la première trame de sources que la page reçoit porte déjà le mot.
  regard(regarde: boolean): void {
    if (regarde === this.regardCourant) return;
    this.regardCourant = regarde;
    for (const mv of this.modules.values()) {
      if (!mv.panne && mv.proc.connected) mv.proc.send({ t: 'regard', regarde } satisfies VersModule);
    }
    if (!regarde) return;
    const maintenant = Date.now();
    let marque = false;
    for (const mv of this.modules.values()) {
      for (const s of mv.sources) {
        if (this.due(mv, s, maintenant) || (!mv.panne && s.enCours)) {
          s.etat.rafraichit = true;
          marque = true;
        }
      }
    }
    if (marque) this.hote.bus.publier('coeur.sources', this.etatsSources());
  }

  // Commande réservée à la page (#116) : jugée sur la description que le module a donnée au chargement, jamais sur l'appelant.
  private pageSeule(complet: string): boolean {
    const i = complet.indexOf('.');
    return this.modules.get(complet.slice(0, i))?.description.commandes?.[complet.slice(i + 1)]?.seulementPage === true;
  }

  async commande(complet: string, args: unknown): Promise<unknown> {
    const i = complet.indexOf('.');
    const mv = this.modules.get(complet.slice(0, i));
    const nom = complet.slice(i + 1);
    const valider = mv?.valideurs.get(nom);
    if (!mv || !valider) throw new ErreurCommande('inconnue', `commande inconnue : ${complet}`);
    if (!valider(args)) throw new ErreurCommande('schema', ajv.errorsText(valider.errors));
    if (mv.panne) throw new ErreurCommande('echec', `module en panne : ${mv.panne}`);
    return this.demander(mv, { t: 'commande', id: 0, nom, args }, DELAI_COMMANDE_MS);
  }

  // Document d'un module pour un cadre isolé ; null = introuvable.
  async document(nom: string, chemin: string): Promise<Document | null> {
    const mv = this.modules.get(nom);
    if (!mv?.description.document || mv.panne) return null;
    return (await this.demander(mv, { t: 'document', id: 0, chemin }, DELAI_COMMANDE_MS)) as Document | null;
  }

  private async lancerSource(mv: ModuleVivant, s: SourceVivante): Promise<void> {
    s.enCours = true;
    s.dernier = Date.now();
    try {
      const v = await this.demander(mv, { t: 'source', id: 0, nom: s.nom }, Math.max(10_000, s.cadence * 1000));
      if (this.modules.get(mv.nom) !== mv) return;
      this.hote.bus.publier(s.complet, v);
      Object.assign(s.etat, { etat: 'ok', a: Date.now() });
      delete s.etat.erreur;
    } catch (e) {
      Object.assign(s.etat, { etat: s.etat.a ? 'erreur' : 'jamais', erreur: (e as Error).message });
    } finally {
      s.enCours = false;
      delete s.etat.rafraichit; // toutes les sorties : bonne, en erreur, module rechargé pendant la lecture (#111, C-1)
      this.hote.changement('sources');
    }
  }

  private demander(mv: ModuleVivant, q: Extract<VersModule, { id: number }>, ms: number): Promise<unknown> {
    const id = ++this.n;
    return new Promise((ok, ko) => {
      const t = setTimeout(() => {
        mv.attente.delete(id);
        ko(new ErreurCommande('delai', 'délai dépassé'));
      }, ms);
      mv.attente.set(id, {
        ok: (v) => (clearTimeout(t), ok(v)),
        ko: (e) => (clearTimeout(t), ko(e)),
      });
      mv.proc.send({ ...q, id });
    });
  }

  private recevoir(mv: ModuleVivant, m: VersCoeur): void {
    if (this.modules.get(mv.nom) !== mv) return;
    const d = mv.description.sujets ?? {};
    if (m.t === 'resultat') {
      const a = mv.attente.get(m.id);
      mv.attente.delete(m.id);
      // L'IPC structurée passe un BigInt ou un cycle que le JSON refuse : jugé ici, pour ce module seul.
      if (m.ok && !serialisable(m.valeur)) {
        this.hote.journal(`${mv.nom} : résultat de commande non sérialisable en JSON, refusé`);
        a?.ko(new ErreurCommande('echec', 'résultat non sérialisable'));
      } else if (m.ok) a?.ok(m.valeur);
      else a?.ko(new ErreurCommande('echec', m.message));
    } else if (m.t === 'publier' || m.t === 'ajouter' || m.t === 'vider') {
      const genre = m.t === 'publier' ? 'etat' : 'journal';
      if (d[m.sujet]?.genre !== genre) return this.hote.journal(`${mv.nom} : ${m.t} sur un sujet non déclaré (${m.sujet})`);
      if (!serialisable(m.t === 'publier' ? m.valeur : m.t === 'ajouter' ? m.evs : null)) {
        return this.hote.journal(`${mv.nom} : ${m.t} sur ${m.sujet} refusé, valeur non sérialisable en JSON (BigInt, cycle…)`);
      }
      const complet = `${mv.nom}.${m.sujet}`;
      if (m.t === 'publier') this.hote.bus.publier(complet, m.sujet === 'graphe' ? this.filtrerGraphe(mv.nom, m.valeur) : m.valeur);
      else if (m.t === 'ajouter') this.hote.bus.ajouter(complet, ...m.evs);
      else this.hote.bus.declarer(complet, 'journal', d[m.sujet].garde);
    } else if (m.t === 'appel') {
      // commande d'un autre module (ou du même), mêmes garde-fous que celles du navigateur
      const repondre = (r: VersModule) => {
        if (this.modules.get(mv.nom) === mv && mv.proc.connected) mv.proc.send(r);
      };
      if (this.pageSeule(m.nom)) {
        repondre({ t: 'retour', id: m.id, ok: false, message: REFUS_PAGE_SEULE });
        return;
      }
      this.commande(m.nom, m.args).then(
        (valeur) => repondre({ t: 'retour', id: m.id, ok: true, valeur: valeur ?? null }),
        (e: Error) => repondre({ t: 'retour', id: m.id, ok: false, message: e.message }),
      );
    } else if (m.t === 'journal') {
      this.hote.journal(`${mv.nom} : ${m.message}`);
    }
  }

  // Contribution au graphe de la city : chaque nœud est jugé seul, un mauvais n'emporte pas les
  // autres. Une enveloppe hors schéma vaut une contribution vide. Le journal dit combien et
  // pourquoi (première erreur Ajv), jamais la valeur. Rend ce qui est publié sur `<module>.graphe`.
  private filtrerGraphe(module: string, valeur: unknown): { noeuds: NoeudGraphe[] } {
    const noeuds: NoeudGraphe[] = [];
    let ecartes = 0;
    let erreur: string | undefined;
    if (validerEnveloppeGraphe(valeur)) {
      for (const n of valeur.noeuds) {
        if (validerNoeudGraphe(n)) noeuds.push(n);
        else {
          ecartes += 1;
          erreur ??= ajv.errorsText(validerNoeudGraphe.errors?.slice(0, 1));
        }
      }
    } else {
      ecartes = 1;
      erreur = ajv.errorsText(validerEnveloppeGraphe.errors?.slice(0, 1));
    }
    if (ecartes) this.hote.journal(`${module} : graphe, ${ecartes} écarté(s) (${erreur})`);
    if (noeuds.length) this.contributions.set(module, noeuds);
    else this.contributions.delete(module);
    this.publierGraphe();
    return { noeuds };
  }

  private retirerContribution(module: string): void {
    if (this.contributions.delete(module)) this.publierGraphe();
  }

  // coeur.graphe : modules ayant au moins un nœud retenu, triés par nom (valeur stable).
  private publierGraphe(): void {
    const agrege: GrapheAgrege = [...this.contributions].sort(([a], [b]) => (a < b ? -1 : 1)).map(([module, noeuds]) => ({ module, noeuds }));
    this.hote.bus.publier('coeur.graphe', agrege);
  }

  // Arrêt d'un processus de module, suivi jusqu'à sa sortie (voir arreter()).
  private tuer(p: ChildProcess): void {
    const sortie = tuer(p);
    this.sorties.add(sortie);
    void sortie.then(() => this.sorties.delete(sortie));
  }

  private sujetsDe(mv: ModuleVivant): string[] {
    return [...Object.keys(mv.description.sujets ?? {}).map((s) => `${mv.nom}.${s}`), ...mv.sources.map((s) => s.complet)];
  }

  private arreterModule(mv: ModuleVivant, retirerSujets: boolean): void {
    mv.panne = 'arrêté';
    for (const s of mv.sources) delete s.etat.rafraichit; // déchargé ou rechargé : plus rien n'est « en rafraîchissement » (#111, C-1)
    this.retirerContribution(mv.nom); // déchargement ou rechargement : le nouveau module republie
    mv.proc.removeAllListeners();
    this.tuer(mv.proc);
    for (const a of mv.attente.values()) a.ko(new ErreurCommande('echec', 'module rechargé ou arrêté'));
    mv.attente.clear();
    if (retirerSujets) for (const s of this.sujetsDe(mv)) this.hote.bus.retirer(s);
  }
}

// Une valeur venue d'un module part tôt ou tard en JSON vers les pages : si `JSON.stringify` lève (BigInt, objet
// cyclique, `toJSON` qui jette), elle est refusée à la réception.
function serialisable(valeur: unknown): boolean {
  try {
    JSON.stringify(valeur);
    return true;
  } catch {
    return false;
  }
}

function lireInstallation(dossier: string): string {
  try {
    return (JSON.parse(readFileSync(join(dossier, 'installe.json'), 'utf8')) as { a: string }).a;
  } catch {
    return 'dev';
  }
}

function lancer(dossier: string, config: Record<string, unknown>, projets: readonly Projet[], instance: Instance, cle: Buffer): ChildProcess {
  // execArgv vide : le module n'hérite pas des options du cœur (--test, --inspect…)
  const p = fork(HOTE, [], { execArgv: [], serialization: 'advanced', stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  p.send({ t: 'init', fichier: join(dossier, 'serveur.ts'), config, projets: [...projets], instance, cle } satisfies VersModule);
  return p;
}

// SIGTERM (le module lève son signal), puis SIGKILL s'il traîne. La promesse se résout à la sortie du processus.
function tuer(p: ChildProcess): Promise<void> {
  if (p.exitCode !== null || p.signalCode !== null) return Promise.resolve();
  const sortie = new Promise<void>((ok) => p.once('exit', () => ok()));
  p.kill('SIGTERM');
  const t = setTimeout(() => p.exitCode === null && p.signalCode === null && p.kill('SIGKILL'), ARRET_MS);
  t.unref();
  void sortie.then(() => clearTimeout(t));
  return sortie;
}

function premiereDescription(w: ChildProcess): Promise<Description> {
  return new Promise((ok, ko) => {
    const t = setTimeout(() => ko(new Error('pas de description en 10 s')), DELAI_DESCRIPTION_MS);
    const fin = () => {
      clearTimeout(t);
      w.off('message', lu);
      w.off('error', erreur);
      w.off('exit', sortie);
    };
    const lu = (m: VersCoeur) => {
      if (m.t !== 'decrit') return;
      fin();
      ok(m.description);
    };
    const erreur = (e: Error) => (fin(), ko(e));
    const sortie = (c: number | null, sig: string | null) => (fin(), ko(new Error(`sortie ${c ?? sig}`)));
    w.on('message', lu);
    w.on('error', erreur);
    w.on('exit', sortie);
  });
}

// Description d'un module sans le démarrer : sert au test de contrat de l'installation.
export async function decrire(dossier: string): Promise<Description> {
  const p = lancer(dossier, {}, PROJETS_DEFAUT, { nom: 'contrat', port: 0, etat: '', theme: '' }, Buffer.alloc(32));
  try {
    return await premiereDescription(p);
  } finally {
    void tuer(p);
  }
}
