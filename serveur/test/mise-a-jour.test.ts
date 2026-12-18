// Le cœur est-il à jour (#73) : le relevé contre un faux GitLab (127.0.0.1, port éphémère), le releveur à minuterie
// injectée, puis le cœur lui-même (cache, bonjour, config à chaud, jeton). Aucune forge réelle, aucune attente réelle d'intervalle.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { INTERVALLE_DEFAUT_MIN, MRS_MAX, RAISONS, Releveur, releverGitlab, validerConfigMiseAJour, type ConfigMiseAJour } from '../src/mise-a-jour.ts';
import type { ConfigVue, MiseAJour, VersionCockpit } from '../src/protocole.ts';
import { client, lancer, type Client } from './aide.ts';

const SECRET = 'glpat-jamais-affiche-4d3c2b1a0f9e';
const sha = (n: number) => n.toString(16).padStart(40, '0');
const INSTALLE = sha(0xc130a0d);
const TETE = sha(0xabc);
const VERSION: VersionCockpit = { commit: INSTALLE.slice(0, 7), date: '2026-11-08T14:48:00+01:00', branche: 'main', installe: '2026-11-08T15:00:00.000Z', modifie: false };
const DEPUIS = '2026-11-07T13:48:00.000Z'; // date du commit en UTC, moins un jour de marge

interface Mr {
  iid: number;
  title: string;
  web_url: string;
  merged_at?: string | null;
  merge_commit_sha?: string | null;
  squash_commit_sha?: string | null;
  sha?: string | null;
}
interface Requete {
  methode: string;
  chemin: string; // sans le préfixe /api/v4/projects/groupe%2Fcockpit
  q: URLSearchParams;
  jeton?: string;
}
type Reponse = { code?: number; corps?: unknown; entetes?: Record<string, string>; suspendre?: boolean };

// Faux GitLab : un scénario par champs, et `surcharge` pour forcer une réponse (erreur, JSON de travers, silence).
class Faux {
  tete = TETE;
  installe = INSTALLE;
  base = INSTALLE; // merge_base rendu
  retard: string[] = [sha(1), sha(2), sha(3)];
  mrs: Mr[] = [];
  surcharge?: (r: Requete) => Reponse | undefined;
  readonly requetes: Requete[] = [];
  readonly serveur: Server;
  constructor() {
    this.serveur = createServer((req, res) => this.repondre(req, res));
  }
  async ouvrir(): Promise<void> {
    await new Promise<void>((ok) => this.serveur.listen(0, '127.0.0.1', ok));
  }
  get port(): number {
    return (this.serveur.address() as AddressInfo).port;
  }
  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }
  fermer(): void {
    this.serveur.closeAllConnections();
    this.serveur.close();
  }
  lien(iid: number): string {
    return `${this.url}/groupe/cockpit/-/merge_requests/${iid}`;
  }
  private repondre(req: IncomingMessage, res: ServerResponse): void {
    const u = new URL(req.url ?? '', 'http://x');
    const chemin = u.pathname.replace('/api/v4/projects/groupe%2Fcockpit', '');
    const r: Requete = { methode: req.method ?? '', chemin, q: u.searchParams, jeton: req.headers['private-token'] as string | undefined };
    this.requetes.push(r);
    const envoyer = ({ code = 200, corps = {}, entetes = {}, suspendre }: Reponse) => {
      if (suspendre) return;
      res.writeHead(code, { 'content-type': 'application/json', ...entetes });
      res.end(typeof corps === 'string' ? corps : JSON.stringify(corps));
    };
    if (r.jeton !== SECRET || !u.pathname.startsWith('/api/v4/projects/groupe%2Fcockpit/')) return envoyer({ code: 401 });
    envoyer(this.surcharge?.(r) ?? this.scenario(r));
  }
  private page<T>(r: Requete, tout: T[]): Reponse {
    const p = Number(r.q.get('page') ?? 1);
    const n = Number(r.q.get('per_page') ?? 100);
    const suite = p * n < tout.length;
    return { corps: tout.slice((p - 1) * n, p * n), entetes: { 'x-next-page': suite ? String(p + 1) : '' } };
  }
  private scenario(r: Requete): Reponse {
    if (r.chemin === '/repository/branches/main') return { corps: { commit: { id: this.tete } } };
    if (r.chemin.startsWith('/repository/commits/')) {
      return this.installe.startsWith(r.chemin.slice('/repository/commits/'.length)) ? { corps: { id: this.installe } } : { code: 404 };
    }
    if (r.chemin === '/repository/merge_base') {
      assert.deepEqual(r.q.getAll('refs[]'), [this.installe, 'main']);
      return { corps: { id: this.base } };
    }
    if (r.chemin === '/repository/commits') {
      assert.equal(r.q.get('ref_name'), `${this.installe}..main`);
      return this.page(r, this.retard.map((id) => ({ id })));
    }
    if (r.chemin === '/merge_requests') {
      assert.equal(r.q.get('state'), 'merged');
      assert.equal(r.q.get('target_branch'), 'main');
      assert.equal(r.q.get('updated_after'), DEPUIS, 'la date décodée doit être en UTC, sans « + » brut');
      return this.page(r, this.mrs);
    }
    return { code: 404 };
  }
}

const config = (f: Faux, plus: Partial<ConfigMiseAJour> = {}): ConfigMiseAJour => ({ url: f.url, projet: 'groupe/cockpit', jeton: JETON, ...plus });
let JETON = '';
const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-maj-'));
before(() => {
  JETON = join(tmp, 'jeton');
  writeFileSync(JETON, `${SECRET}\n`, { mode: 0o600 });
});
after(() => rmSync(tmp, { recursive: true, force: true }));

const lire = (f: Faux, o: { version?: VersionCockpit; plus?: Partial<ConfigMiseAJour>; delaiMs?: number } = {}) =>
  releverGitlab(config(f, o.plus), o.version ?? VERSION, new AbortController().signal, o.delaiMs);

// Raison d'un relevé en échec : celle de l'erreur levée.
const raison = (p: Promise<unknown>) =>
  p.then(
    () => assert.fail('le relevé aurait dû échouer'),
    (e: Error) => e.message,
  );

describe('relevé : états', () => {
  const f = new Faux();
  before(() => f.ouvrir());
  after(() => f.fermer());
  const remise = () => {
    Object.assign(f, { tete: TETE, installe: INSTALLE, base: INSTALLE, retard: [sha(1), sha(2), sha(3)], mrs: [], surcharge: undefined });
    f.requetes.length = 0;
  };

  it('à jour : la tête est le commit installé, 2 appels seulement, GET seulement', async () => {
    remise();
    f.tete = INSTALLE;
    assert.deepEqual(await lire(f), { etat: 'a_jour', branche: 'main' });
    assert.deepEqual(f.requetes.map((r) => r.chemin), ['/repository/branches/main', `/repository/commits/${VERSION.commit}`]);
    assert.ok(f.requetes.every((r) => r.methode === 'GET'));
  });

  it('retard : compte, MR retenues par merge_commit_sha, squash_commit_sha ou sha, autres écartées, tri par date', async () => {
    remise();
    f.mrs = [
      { iid: 10, title: 'fusion', web_url: f.lien(10), merged_at: '2026-11-09T10:00:00.000Z', merge_commit_sha: sha(1) },
      { iid: 11, title: 'squash', web_url: f.lien(11), merged_at: '2026-11-10T10:00:00.000Z', merge_commit_sha: null, squash_commit_sha: sha(2) },
      { iid: 12, title: 'avance rapide', web_url: f.lien(12), merged_at: '2026-11-09T12:00:00.000Z', merge_commit_sha: null, sha: sha(3) },
      { iid: 13, title: 'autre branche ou déjà incluse', web_url: f.lien(13), merged_at: '2026-11-11T10:00:00.000Z', merge_commit_sha: sha(99) },
    ];
    const r = await lire(f);
    assert.equal(r.etat, 'retard');
    assert.equal(r.retard, 3);
    assert.equal(r.retard_plus, undefined);
    assert.deepEqual(r.mrs, [
      { iid: 11, titre: 'squash', lien: f.lien(11) },
      { iid: 12, titre: 'avance rapide', lien: f.lien(12) },
      { iid: 10, titre: 'fusion', lien: f.lien(10) },
    ]);
    assert.equal(r.autres, undefined);
    assert.ok(f.requetes.length <= 5 && f.requetes.every((q) => q.methode === 'GET'));
  });

  it('bornes : 20 MR et « autres », titre coupé, lien hors origine ou en javascript: ignoré, plus de 1000 commits', async () => {
    remise();
    f.retard = Array.from({ length: 25 }, (_, i) => sha(100 + i));
    f.mrs = f.retard.map((id, i) => ({ iid: i + 1, title: 'x'.repeat(500), web_url: i === 0 ? 'https://forge.exemple/g/c/-/merge_requests/1' : i === 1 ? 'javascript:alert(1)' : f.lien(i + 1), merged_at: `2026-11-09T10:${String(i).padStart(2, '0')}:00.000Z`, merge_commit_sha: id }));
    const r = await lire(f);
    assert.equal(r.mrs?.length, MRS_MAX);
    assert.equal(r.autres, 5);
    assert.ok(r.mrs?.every((m) => m.titre.length === 200));
    assert.equal(r.mrs?.[0].iid, 25, 'la plus récente d’abord');
    f.mrs = f.mrs.slice(0, 2); // les deux dont le lien est refusé
    const sans = await lire(f);
    assert.deepEqual(sans.mrs?.map((m) => m.lien), [undefined, undefined]);

    remise();
    f.retard = Array.from({ length: 1200 }, (_, i) => sha(1000 + i));
    const plus = await lire(f);
    assert.equal(plus.retard, 1000);
    assert.equal(plus.retard_plus, true);
  });

  it('divergé : merge_base différent du commit installé, ni retard ni liste des commits', async () => {
    remise();
    f.base = sha(7);
    assert.deepEqual(await lire(f), { etat: 'diverge', branche: 'main' });
    assert.ok(!f.requetes.some((r) => r.chemin === '/repository/commits' || r.chemin === '/merge_requests'));
  });

  it('divergé : historiques sans lien (merge_base en 404)', async () => {
    remise();
    f.surcharge = (r) => (r.chemin === '/repository/merge_base' ? { code: 404 } : undefined);
    assert.deepEqual(await lire(f), { etat: 'diverge', branche: 'main' });
  });

  it('modifié : le commit est comparé comme un autre, même requête, même état', async () => {
    remise();
    f.tete = INSTALLE;
    assert.deepEqual(await lire(f, { version: { ...VERSION, modifie: true } }), { etat: 'a_jour', branche: 'main' });
  });

  it('branche et projet par id : la branche suivie est celle de la config', async () => {
    remise();
    f.surcharge = (r) => (r.chemin === '/repository/branches/dev%2Fx' ? { corps: { commit: { id: INSTALLE } } } : undefined);
    assert.equal((await lire(f, { plus: { branche: 'dev/x' } })).etat, 'a_jour');
  });
});

describe('relevé : inconnu, une raison par cas', () => {
  const f = new Faux();
  before(() => f.ouvrir());
  after(() => f.fermer());
  const avec = (surcharge: Faux['surcharge']) => {
    f.surcharge = surcharge;
    return raison(lire(f));
  };

  it('401, 403 : accès refusé ; 404 de la branche : projet ou branche introuvable ; 404 du commit : commit introuvable', async () => {
    assert.equal(await avec(() => ({ code: 401 })), RAISONS.acces);
    assert.equal(await avec(() => ({ code: 403 })), RAISONS.acces);
    assert.equal(await avec(() => ({ code: 404 })), RAISONS.introuvable);
    assert.equal(await avec((r) => (r.chemin.startsWith('/repository/commits/') ? { code: 404 } : undefined)), RAISONS.commit);
  });

  it('500 et hors schéma : réponse inattendue, sans le corps', async () => {
    assert.equal(await avec(() => ({ code: 500, corps: SECRET })), `${RAISONS.inattendue} (HTTP 500)`);
    assert.equal(await avec(() => ({ corps: { autre: 1 } })), RAISONS.inattendue);
    assert.equal(await avec(() => ({ corps: 'pas du json {' })), RAISONS.inattendue);
    assert.equal(await avec((r) => (r.chemin === '/repository/merge_base' ? { corps: { id: 'pas-un-sha' } } : undefined)), RAISONS.inattendue);
  });

  it('réponse qui n’arrive pas : délai dépassé, avec un délai court injecté', async () => {
    f.surcharge = () => ({ suspendre: true });
    assert.equal(await raison(lire(f, { delaiMs: 150 })), RAISONS.delai);
  });

  it('port fermé : injoignable', async () => {
    const mort = new Faux();
    await mort.ouvrir();
    const c = config(mort);
    mort.fermer();
    assert.equal(await raison(releverGitlab(c, VERSION, new AbortController().signal)), RAISONS.injoignable);
  });

  it('jeton absent ou vide : raison dédiée, aucune requête', async () => {
    f.requetes.length = 0;
    f.surcharge = undefined;
    const vide = join(tmp, 'vide');
    writeFileSync(vide, '\n');
    for (const jeton of [vide, join(tmp, 'nexiste-pas')]) {
      assert.equal(await raison(releverGitlab(config(f, { jeton }), VERSION, new AbortController().signal)), RAISONS.jeton);
    }
    assert.equal(f.requetes.length, 0);
  });

  it('redirection 302 : non suivie, aucune visite de l’autre serveur, raison dédiée', async () => {
    const visites: string[] = [];
    const ailleurs = createServer((req, r) => {
      visites.push(`${req.method} ${req.url} ${req.headers['private-token'] ?? ''}`);
      r.end('{}');
    });
    await new Promise<void>((ok) => ailleurs.listen(0, '127.0.0.1', ok));
    try {
      f.surcharge = () => ({ code: 302, entetes: { location: `http://127.0.0.1:${(ailleurs.address() as AddressInfo).port}/vol` } });
      assert.equal(await raison(lire(f)), RAISONS.redirection);
      assert.deepEqual(visites, []);
    } finally {
      ailleurs.close();
    }
  });

  it('arrêt demandé : l’erreur est un AbortError, pas une raison', async () => {
    f.surcharge = () => ({ suspendre: true });
    const arret = new AbortController();
    const p = releverGitlab(config(f), VERSION, arret.signal).then(
      () => 'reussi',
      (e: Error) => e.name,
    );
    setTimeout(() => arret.abort(), 50);
    assert.equal(await p, 'AbortError');
  });
});

describe('configuration', () => {
  const bonne = { url: 'https://forge.exemple', projet: 'groupe/cockpit', jeton: '~/jeton' };

  it('valide : rendue telle quelle, projet par chemin ou par id, préfixe de chemin admis', () => {
    for (const c of [bonne, { ...bonne, projet: 42 }, { ...bonne, url: 'https://forge.exemple/gitlab/' }, { ...bonne, branche: 'dev/x', intervalle_min: 10 }, { ...bonne, url: 'http://127.0.0.1:8080' }]) {
      assert.deepEqual(validerConfigMiseAJour(c), { config: c });
    }
  });

  it('invalide : le champ fautif est nommé, jamais sa valeur', () => {
    const mauvais: [unknown, string][] = [
      [null, 'mise_a_jour'],
      ['texte', 'mise_a_jour'],
      [{ ...bonne, intervalle_min: 1 }, 'intervalle_min'],
      [{ ...bonne, intervalle_min: 10.5 }, 'intervalle_min'],
      [{ ...bonne, url: 'ftp://forge.exemple' }, 'url'],
      [{ ...bonne, url: 'forge.exemple' }, 'url'],
      [{ ...bonne, url: 'https://util:mot-de-passe-secret@forge.exemple' }, 'url'],
      [{ ...bonne, url: 'https://forge.exemple/?a=1' }, 'url'],
      [{ ...bonne, url: 'https://forge.exemple/#x' }, 'url'],
      [{ ...bonne, projet: '' }, 'projet'],
      [{ ...bonne, projet: 0 }, 'projet'],
      [{ ...bonne, jeton: undefined }, 'jeton'],
      [{ ...bonne, branche: 'une branche' }, 'branche'],
      [{ ...bonne, chose: 1 }, 'chose'],
    ];
    for (const [c, champ] of mauvais) assert.deepEqual(validerConfigMiseAJour(c), { champ }, JSON.stringify(c));
  });
});

describe('Releveur : minuterie injectée', () => {
  interface Plan {
    f: () => void;
    ms: number;
    annule: boolean;
  }
  const banc = (o: { config?: unknown; version?: VersionCockpit | null; relever?: typeof releverGitlab } = {}) => {
    const plans: Plan[] = [];
    const journal: string[] = [];
    let changements = 0;
    let suivant: (() => void) | undefined;
    const r = new Releveur({
      config: o.config ?? { url: 'https://forge.exemple', projet: 'groupe/cockpit', jeton: '/jeton' },
      version: o.version === undefined ? VERSION : o.version,
      journal: (m) => journal.push(m),
      changement: () => {
        changements++;
        suivant?.();
      },
      delaiInitialMs: 5000,
      planifier: (f, ms) => {
        const p = { f, ms, annule: false };
        plans.push(p);
        return () => (p.annule = true);
      },
      relever: o.relever ?? (async () => ({ etat: 'a_jour', branche: 'main' })),
    });
    // lance l'échéance planifiée et attend la fin du relevé
    const tirer = async (i: number) => {
      const fini = new Promise<void>((ok) => (suivant = ok));
      plans[i].f();
      await fini;
    };
    return { r, plans, journal, tirer, changements: () => changements };
  };

  it('le premier relevé est planifié au délai initial, rien ne part avant, le suivant à l’intervalle', async () => {
    const appels: string[] = [];
    const b = banc({ relever: async () => (appels.push('relevé'), { etat: 'a_jour', branche: 'main' }) });
    b.r.demarrer();
    assert.deepEqual(b.plans.map((p) => p.ms), [5000]);
    assert.deepEqual(b.r.vue(), { etat: 'inconnu', branche: 'main', raison: RAISONS.attente });
    assert.deepEqual(appels, []);
    await b.tirer(0);
    assert.deepEqual(appels, ['relevé']);
    assert.equal(b.r.vue().etat, 'a_jour');
    assert.match(b.r.vue().a ?? '', /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(b.changements(), 1);
    assert.deepEqual(b.plans.map((p) => p.ms), [5000, INTERVALLE_DEFAUT_MIN * 60_000]);
    await b.tirer(1);
    assert.deepEqual(appels, ['relevé', 'relevé'], 'un relevé par échéance, aucun autre');
  });

  it('intervalle_min de la config : c’est lui qui planifie', async () => {
    const b = banc({ config: { url: 'https://forge.exemple', projet: 1, jeton: '/j', intervalle_min: 15 } });
    b.r.demarrer();
    await b.tirer(0);
    assert.equal(b.plans[1].ms, 15 * 60_000);
  });

  it('un relevé en échec garde le dernier bon, avec la raison, l’heure de l’essai et celle du bon', async () => {
    let n = 0;
    const b = banc({
      relever: async () => {
        if (n++ === 0) return { etat: 'retard', branche: 'main', retard: 2, mrs: [] };
        throw new Error('détail interne qui ne doit pas sortir');
      },
    });
    b.r.demarrer();
    await b.tirer(0);
    const bon = b.r.vue();
    await b.tirer(1);
    const v = b.r.vue();
    assert.equal(v.etat, 'retard');
    assert.equal(v.retard, 2);
    assert.equal(v.a, bon.a);
    assert.equal(v.raison, RAISONS.inattendue);
    assert.match(v.essai ?? '', /^\d{4}-/);
    assert.deepEqual(b.journal, [`mise à jour : relevé en échec : ${RAISONS.inattendue}`]);
    assert.ok(!JSON.stringify([v, b.journal]).includes('interne'));
  });

  it('sans relevé bon : inconnu avec la raison, sans `a`', async () => {
    const b = banc({ relever: () => Promise.reject(new DOMException('trop long', 'TimeoutError')) });
    b.r.demarrer();
    await b.tirer(0);
    const v: MiseAJour = b.r.vue();
    assert.equal(v.etat, 'inconnu');
    assert.equal(v.raison, RAISONS.delai);
    assert.equal(v.a, undefined);
    assert.ok(v.essai);
  });

  it('arreter() avant le premier relevé : la minuterie est annulée', () => {
    const b = banc();
    b.r.demarrer();
    b.r.arreter();
    assert.equal(b.plans[0].annule, true);
  });

  it('arreter() pendant un relevé : rien écrit, rien journalisé, rien replanifié', async () => {
    let fini!: () => void;
    const termine = new Promise<void>((ok) => (fini = ok));
    const b = banc({
      relever: (_c, _v, signal) =>
        new Promise((_ok, ko) => {
          signal.addEventListener('abort', () => {
            ko(new DOMException('arrêt', 'AbortError'));
            fini();
          });
        }),
    });
    b.r.demarrer();
    b.plans[0].f();
    b.r.arreter();
    await termine;
    await new Promise((ok) => setImmediate(ok));
    assert.equal(b.changements(), 0);
    assert.deepEqual(b.journal, []);
    assert.equal(b.plans.length, 1, 'aucune échéance après l’arrêt');
    assert.deepEqual(b.r.vue(), { etat: 'inconnu', branche: 'main', raison: RAISONS.attente });
  });

  it('un relevé qui réussit après l’arrêt n’écrit rien non plus', async () => {
    let rendre!: () => void;
    const b = banc({ relever: () => new Promise((ok) => (rendre = () => ok({ etat: 'a_jour', branche: 'main' }))) });
    b.r.demarrer();
    b.plans[0].f();
    b.r.arreter();
    rendre();
    await new Promise((ok) => setImmediate(ok));
    assert.equal(b.changements(), 0);
    assert.equal(b.r.vue().etat, 'inconnu');
    assert.equal(b.plans.length, 1);
  });

  it('version inconnue : inconnu avec sa raison, ni appel ni minuterie', () => {
    const b = banc({ version: null });
    b.r.demarrer();
    assert.deepEqual(b.r.vue(), { etat: 'inconnu', branche: 'main', raison: RAISONS.version });
    assert.equal(b.plans.length, 0);
  });

  it('config invalide : inconnu, une ligne de journal qui nomme le champ sans sa valeur, ni appel ni minuterie', () => {
    const b = banc({ config: { url: 'https://util:mot-de-passe-secret@forge.exemple', projet: 'g/c', jeton: '/j' } });
    b.r.demarrer();
    assert.deepEqual(b.r.vue(), { etat: 'inconnu', raison: RAISONS.config });
    assert.equal(b.plans.length, 0);
    assert.deepEqual(b.journal, [`mise à jour : ${RAISONS.config} (champ url)`]);
  });
});

// ---- Le cœur lui-même : cache, bonjour, config à chaud, arrêt, jeton ----

const abonne = async (port: number): Promise<Client> => {
  const k = await client(port);
  k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
  return k;
};
// Un `coeur.config` reçu après l'index `depuis` dont `mise_a_jour` satisfait `p`.
const recoit = (k: Client, depuis: number, p: (m: MiseAJour | null | undefined) => boolean) =>
  k.attendre((m) => k.recus.indexOf(m) >= depuis && m.t === 'etat' && m.sujet === 'coeur.config' && p((m.valeur as ConfigVue).mise_a_jour));
const jusqua = async (cond: () => boolean, ms = 10_000) => {
  for (const fin = Date.now() + ms; !cond(); ) {
    if (Date.now() > fin) assert.fail('condition jamais remplie');
    await new Promise((ok) => setTimeout(ok, 10));
  }
};

describe('cœur : relevé de mise à jour', () => {
  const f = new Faux();
  before(() => f.ouvrir());
  after(() => f.fermer());
  const demarre = async (mise_a_jour: unknown, journal: string[] = []) => {
    f.surcharge = undefined;
    f.requetes.length = 0;
    return lancer({ config: { modules: ['demo'], ...(mise_a_jour === undefined ? {} : { mise_a_jour }) }, version: VERSION, delaiReleveMs: 0, journal: (m) => journal.push(m) });
  };

  it('cache : 5 connexions et 5 bonjour ne font qu’un relevé (2 requêtes, la tête étant le commit installé)', async () => {
    f.tete = INSTALLE;
    const { c, port } = await demarre(config(f));
    const ks: Client[] = [];
    try {
      for (let i = 0; i < 5; i++) ks.push(await abonne(port));
      for (const k of ks) await recoit(k, 0, (m) => m?.etat === 'a_jour');
      assert.equal(f.requetes.length, 2);
      assert.ok(f.requetes.every((r) => r.methode === 'GET'));
    } finally {
      ks.forEach((k) => k.ws.close());
      await c.arreter();
    }
  });

  it('après le bonjour seulement : sans bonjour ni avec une autre version du protocole, fermeture 1008 et aucune trame ne porte la comparaison', async () => {
    f.tete = INSTALLE;
    const { c, port } = await demarre(config(f));
    try {
      for (const version of [null, 1]) {
        const k = await client(port, { bonjour: false });
        if (version) k.envoyer({ t: 'bonjour', v: version });
        k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
        assert.equal((await k.fermeture).code, 1008);
        assert.ok(!JSON.stringify(k.recus).includes('mise_a_jour'), 'la comparaison part avant le bonjour');
      }
      const k = await abonne(port);
      await recoit(k, 0, (m) => m?.etat === 'a_jour');
      k.ws.close();
    } finally {
      await c.arreter();
    }
  });

  it('sans la clé mise_a_jour : mise_a_jour vaut null, aucun appel réseau', async () => {
    const appels: unknown[] = [];
    const vrai = globalThis.fetch;
    globalThis.fetch = ((...a: Parameters<typeof fetch>) => (appels.push(a[0]), vrai(...a))) as typeof fetch;
    const { c, port } = await demarre(undefined);
    try {
      const k = await abonne(port);
      const m = await recoit(k, 0, (x) => x === null);
      assert.equal((m as { valeur: ConfigVue }).valeur.mise_a_jour, null);
      assert.ok(Object.hasOwn((m as { valeur: ConfigVue }).valeur, 'mise_a_jour'), 'null, pas absent');
      k.ws.close();
      assert.deepEqual(appels, []);
      assert.equal(f.requetes.length, 0);
    } finally {
      globalThis.fetch = vrai;
      await c.arreter();
    }
  });

  it('config invalide : le cœur démarre, état inconnu avec la raison, une ligne au journal qui nomme le champ', async () => {
    const journal: string[] = [];
    const { c, port } = await demarre({ ...config(f), intervalle_min: 1 }, journal);
    try {
      const k = await abonne(port);
      const m = await recoit(k, 0, (x) => x?.etat === 'inconnu');
      assert.equal((m as { valeur: ConfigVue }).valeur.mise_a_jour?.raison, RAISONS.config);
      assert.ok(journal.some((l) => l.includes('(champ intervalle_min)')));
      assert.equal(f.requetes.length, 0);
      k.ws.close();
    } finally {
      await c.arreter();
    }
  });

  it('relue à chaud : section ajoutée, changée, retirée ; un relevé à chaque changement, aucun une fois retirée', async () => {
    f.tete = INSTALLE;
    const { c, port } = await demarre(undefined);
    const k = await abonne(port);
    try {
      await recoit(k, 0, (m) => m === null);
      let depuis = k.recus.length;
      await c.appliquer({ modules: ['demo'], mise_a_jour: config(f) });
      await recoit(k, depuis, (m) => m?.etat === 'a_jour');
      assert.equal(f.requetes.length, 2);

      depuis = k.recus.length;
      await c.appliquer({ modules: ['demo'], mise_a_jour: config(f, { intervalle_min: 11 }) });
      await recoit(k, depuis, (m) => m?.etat === 'a_jour');
      assert.equal(f.requetes.length, 4);

      depuis = k.recus.length;
      await c.appliquer({ modules: ['demo'], mise_a_jour: config(f, { intervalle_min: 11 }) });
      await c.appliquer({ modules: ['demo'] }); // retirée
      await recoit(k, depuis, (m) => m === null);
      await new Promise((ok) => setImmediate(ok));
      assert.equal(f.requetes.length, 4, 'une config inchangée ne relève pas, une section retirée non plus');
    } finally {
      k.ws.close();
      await c.arreter();
    }
  });

  it('arrêt pendant un relevé suspendu : rapide, sans ligne au journal ni requête de plus', async () => {
    const journal: string[] = [];
    const { c } = await demarre(config(f), journal);
    f.surcharge = () => ({ suspendre: true });
    await jusqua(() => f.requetes.length >= 1);
    const avant = f.requetes.length;
    await c.arreter();
    await new Promise((ok) => setImmediate(ok));
    assert.deepEqual(journal.filter((l) => l.includes('mise à jour')), []);
    assert.equal(f.requetes.length, avant);
  });

  it('jeton : ni la WebSocket ni le journal ne le contiennent, forge en panne, refusée ou qui redirige ; GET seulement', async () => {
    const visites: string[] = [];
    const ailleurs = createServer((req, r) => {
      visites.push(`${req.method} ${req.url}`);
      r.end('{}');
    });
    await new Promise<void>((ok) => ailleurs.listen(0, '127.0.0.1', ok));
    const journal: string[] = [];
    f.tete = TETE;
    f.mrs = [{ iid: 3, title: 'une MR', web_url: f.lien(3), merged_at: '2026-11-09T10:00:00.000Z', merge_commit_sha: sha(1) }];
    const { c, port } = await demarre({ ...config(f), intervalle_min: 10 }, journal);
    const k = await abonne(port);
    const etape = async (surcharge: Faux['surcharge'], attendu: (m: MiseAJour | null | undefined) => boolean, n: number) => {
      f.surcharge = surcharge;
      const depuis = k.recus.length;
      await c.appliquer({ modules: ['demo'], mise_a_jour: { ...config(f), intervalle_min: n } });
      await recoit(k, depuis, attendu);
    };
    try {
      await recoit(k, 0, (m) => m?.etat === 'retard');
      await etape(() => ({ code: 500, corps: { message: `erreur ${SECRET}` }, entetes: { 'x-echo': SECRET } }), (m) => !!m?.raison?.includes('HTTP 500'), 11);
      await etape(() => ({ code: 302, entetes: { location: `http://127.0.0.1:${(ailleurs.address() as AddressInfo).port}/vol`, 'x-echo': SECRET } }), (m) => m?.raison === RAISONS.redirection, 12);
      assert.deepEqual(visites, [], 'la redirection a été suivie, jeton compris');
      writeFileSync(join(tmp, 'mauvais-jeton'), 'autre-secret');
      f.surcharge = undefined;
      const depuis = k.recus.length;
      await c.appliquer({ modules: ['demo'], mise_a_jour: { ...config(f, { jeton: join(tmp, 'mauvais-jeton') }), intervalle_min: 13 } });
      await recoit(k, depuis, (m) => m?.raison === RAISONS.acces);
      assert.ok(f.requetes.length >= 6 && f.requetes.every((r) => r.methode === 'GET'));
      const tout = [...k.recus.map((m) => JSON.stringify(m)), ...journal].join('\n');
      for (const interdit of [SECRET, 'autre-secret', tmp]) assert.ok(!tout.includes(interdit), `${interdit.slice(0, 6)}… est sorti`);
    } finally {
      k.ws.close();
      await c.arreter();
      ailleurs.close();
    }
  });
});
