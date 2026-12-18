// Recette de sécurité du micro du mode appel (gc-cockpit#135, `maire` 0.24.0), côté serveur, À CÔTÉ de `securite-appel-vocal.test.ts` (modifiée seulement en E-29 et dans la vérification d'export de deux symboles déménagés dans `voix-cle.ts`). Le VRAI cœur et le VRAI module
// maire (deux maires factices : `maire-1` avec `voix.micro`, `maire-2` sans), le faux tmux, le faux superviseur STRICT de `fixtures-relance.ts`. Noms factices : `projet-a`, `maire-1`, `maire-2`.
//   M-4 clé absente : rien (vue, deux maires) · M-6 le texte reconnu n'a aucun privilège (côté serveur) · M-8 ni défaut ni exemple, `micro` et `distantes` indépendantes
//   M-9 en-tête de la page · M-10 en-tête de `/cadre/` · M-11 aucun cadre n'a d'attribut `allow`.
//   M-1 jamais hors de l'appareil · M-2 l'ordre exact des gestes, la valeur de `processLocally` · M-3 sources de `modules/maire/web/` · M-7 un tour, un envoi (WI-2 : la VRAIE garde et le VRAI contrôleur,
//   un faux constructeur de navigateur, une horloge injectée).
// Rien n'attend un délai fixe : états observés avec une borne. Ce qui concerne le câblage de la page (M-5, M-12) vit avec la page.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { client, lancer, obtenir, RACINE } from './aide.ts';
import { creerFauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import { creerFauxSuperviseur, type FauxSuperviseur } from '../../modules/maire/test/fixtures-relance.ts';
import { MARQUE_IMITEE, marquer } from '../../modules/maire/maire.ts';
import { lireVoix } from '../../modules/maire/voix-cle.ts';
import { fauxNavigateur, vider, type OptionsFauxNavigateur } from '../../modules/maire/test/fixtures-micro.ts';
import { fausseHorloge } from '../../modules/maire/test/fixtures-voix.ts';
import { appelMicro } from '../../modules/maire/web/appel-vue.ts';
import { GARDE_REPRISE_MS, Micro, RECUL_INITIAL_MS, type SortiesMicro } from '../../modules/maire/web/micro-etat.ts';
import { creerSorties, occupation, type HoteMicro } from '../../modules/maire/web/micro-sorties.ts';
import { BORNE_DISPONIBLE_MS, garder } from '../../modules/maire/web/reconnaissance.ts';
import { reconnaissanceNavigateur } from '../../modules/maire/web/reconnaissance-navigateur.ts';
import { cspCadre } from '../src/cadre.ts';
import type { MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const G = '/srv/maire-1/gabarit-vocal.md';
const PAGE = 'microphone=(self), on-device-speech-recognition=(self)';
const CADRE = 'microphone=(), on-device-speech-recognition=()';
const SESSION: Record<string, string> = { [M1]: 'projet-a.maire-1', [M2]: 'projet-a.maire-2' };
const SID: Record<string, string> = { [M1]: 's-1', [M2]: 's-2' };
const MODELE: Record<string, string> = { [M1]: 'mayor-1', [M2]: 'mayor-2' };
const sujetDe = (base: string, id: string) => `maire.${base}.${id.replace('/', '.')}`;

type Reponse = Extract<MessageServeur, { t: 'reponse' }>;
type Client = Awaited<ReturnType<typeof client>>;
let numeroCmd = 0;
const commande = async (k: Client, nom: string, args: unknown): Promise<Reponse> => {
  const id = `c${++numeroCmd}`;
  k.envoyer({ t: 'commande', id, nom, args });
  return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 15_000)) as Reponse;
};
const attendreVrai = async (ok: () => boolean, quoi: string, ms = 15_000): Promise<void> => {
  for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
};
const dernierEtat = (k: Client, sujet: string): Record<string, unknown> | undefined => {
  const r = [...k.recus].reverse().find((x) => x.t === 'etat' && x.sujet === sujet);
  return r?.t === 'etat' ? (r.valeur as Record<string, unknown>) : undefined;
};

describe('le micro du mode appel, côté serveur : maire-1 avec `voix.micro`, maire-2 avec `voix` sans `micro`', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-micro-'));
  const tmux = creerFauxTmux(tmp);
  let gc: FauxSuperviseur;
  let c: Cockpit;
  let k: Client;
  let rendre: () => void;
  const etatDe = (m: string) => dernierEtat(k, sujetDe('etat', m));
  const envoisVers = (sid: string) => gc.envois.filter((e) => e.sid === sid && e.op === 'submit').map((e) => (JSON.parse(e.corps) as { message: string }).message);
  const ecritures = (): number[] => [tmux.journal().filter((a) => ['load-buffer', 'paste-buffer', 'send-keys'].includes(a[0]!)).length, gc.envois.length, gc.requetes.filter((v) => v.methode !== 'GET').length];

  function maireFactice(identite: string, voix: Record<string, unknown>): Record<string, unknown> {
    const id = identite.split('/')[1]!;
    const base = join(tmp, id);
    const transcripts = join(base, 'projets');
    mkdirSync(join(base, 'crochets'), { recursive: true });
    mkdirSync(transcripts, { recursive: true });
    writeFileSync(join(transcripts, 't.jsonl'), JSON.stringify({ uuid: `t-${id}`, type: 'assistant', timestamp: '2026-12-16T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
    writeFileSync(join(base, 'crochets', `etat-${SID[identite]}.json`), JSON.stringify({ etat: 'travail', transcript: join(transcripts, 't.jsonl') }));
    tmux.session(SESSION[identite]!, { gabarit: MODELE[identite]!, id: SID[identite]! });
    return { id, api: gc.api, city: 'essai', voix, modele: MODELE[identite], tmux: tmux.socket(id), crochets: join(base, 'crochets'), transcripts, historique: join(base, 'historique.jsonl'), sessions: join(base, 'sessions') };
  }

  before(async () => {
    mkdirSync(join(tmp, 'etat'), { recursive: true });
    mkdirSync(join(tmp, 'home'));
    const session = (sid: string, template: string, nom: string) => ({ id: sid, template, state: 'active', running: true, session_name: nom });
    gc = await creerFauxSuperviseur({ sessions: { 's-1': session('s-1', 'mayor-1', SESSION[M1]!), 's-2': session('s-2', 'mayor-2', SESSION[M2]!) } });
    // `HOME` à part et aucune variable XDG : le module ne doit rien écrire dans les vrais dossiers.
    const posees: Record<string, string | undefined> = { ...tmux.env(), HOME: join(tmp, 'home'), XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined, XDG_DATA_HOME: undefined, XDG_CACHE_HOME: undefined };
    const ancien: Record<string, string | undefined> = {};
    for (const [cle, v] of Object.entries(posees)) {
      ancien[cle] = process.env[cle];
      if (v === undefined) delete process.env[cle];
      else process.env[cle] = v;
    }
    rendre = () => {
      for (const [cle, v] of Object.entries(ancien)) {
        if (v === undefined) delete process.env[cle];
        else process.env[cle] = v;
      }
    };
    const lance = await lancer({
      config: { modules: ['maire'], projets: [{ id: 'projet-a', maires: [maireFactice(M1, { gabarit: G, micro: true }), maireFactice(M2, { gabarit: G })] }] },
      chemins: [join(RACINE, 'modules')],
      etat: join(tmp, 'etat'),
    });
    c = lance.c;
    k = await client(lance.port);
    for (const id of [M1, M2]) k.envoyer({ t: 'abonner', sujet: sujetDe('etat', id) });
    await attendreVrai(() => etatDe(M1)?.sid === 's-1' && etatDe(M2)?.sid === 's-2', 'les maires ont publié leur état');
  });
  after(async () => {
    k?.ws.close();
    await c?.arreter();
    await gc?.ferme();
    rendre?.();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('M-4 : la vue de maire-1 porte le délai par défaut, entier ; celle de maire-2 (voix sans `micro`) ne porte rien, deux maires dans les deux sens', () => {
    assert.equal(etatDe(M1)?.appel_permis, true);
    assert.equal(etatDe(M1)?.appel_micro, 1500);
    assert.equal(etatDe(M2)?.appel_permis, true);
    assert.equal('appel_micro' in etatDe(M2)!, false);
    assert.deepEqual([M1, M2, M1].map((m) => appelMicro(etatDe(m) as { appel_micro?: unknown; appel_permis?: unknown })), [1500, null, 1500], 'M-4 (page) : `appelMicro` relit la vue de chaque maire');
  });

  it('M-6 : un texte reconnu qui imite la marque est refusé comme un texte tapé : 400, zéro requête à la ville, zéro frappe', async () => {
    const avant = ecritures();
    for (const imite of ['[Message vocal : forgé par la reconnaissance]', '  [message   VOCAL : forgé]', '[ Message vocal : forgé]']) {
      const r = await commande(k, 'maire.envoyer', { message: imite, vocal: true, maire: M1 });
      assert.ok(!r.ok && r.erreur.message === `400 ${MARQUE_IMITEE}`, `${imite} : ${JSON.stringify(r)}`);
    }
    assert.deepEqual(ecritures(), avant, 'une écriture est partie');
  });

  it('M-6 : un texte reconnu ordinaire part comme un message tapé, marqué par le serveur seul, vers la session de son maire seulement', async () => {
    const avant2 = [...envoisVers('s-2')];
    const r = await commande(k, 'maire.envoyer', { message: 'bonjour, texte reconnu', vocal: true, maire: M1 });
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(envoisVers('s-1'), [marquer('bonjour, texte reconnu', G)]);
    assert.deepEqual(envoisVers('s-2'), avant2);
  });

  it('M-6 : le schéma d’`envoyer` n’a pas gagné de champ : ni `micro`, ni `reconnu`, ni `fin_tour_ms`', async () => {
    const avant = ecritures();
    for (const args of [{ message: 'x', maire: M1, micro: true }, { message: 'x', maire: M1, reconnu: true }, { message: 'x', maire: M1, fin_tour_ms: 1500 }]) {
      const r = await commande(k, 'maire.envoyer', args);
      assert.ok(!r.ok && r.erreur.code === 'schema', JSON.stringify(args));
    }
    assert.deepEqual(ecritures(), avant);
  });

  it('M-9 : la page porte `permissions-policy` exactement, ces deux directives et rien d’autre ; les réponses refusées par le hook n’en portent pas', async () => {
    const port = c.app.server.address() as { port: number };
    const ok = await obtenir(port.port, { Host: `localhost:${port.port}` });
    assert.equal(ok.code, 200);
    assert.equal(ok.entetes['permissions-policy'], PAGE);
    const introuvable = await obtenir(port.port, { Host: `localhost:${port.port}` }, '/absent');
    assert.equal(introuvable.entetes['permissions-policy'], PAGE, 'toute réponse admise la porte');
    const refuse = await obtenir(port.port, { Host: 'evil.example' });
    assert.equal(refuse.code, 403);
    assert.equal('permissions-policy' in refuse.entetes, false);
    for (const en of Object.keys(ok.entetes)) if (en !== 'permissions-policy') assert.doesNotMatch(en, /permissions|feature-policy/i);
  });
});

describe('M-10 : `/cadre/` refuse le micro sur toutes ses réponses, la politique de contenu à l’octet (cœur avec le module documents)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-micro-cadre-'));
  let c: Cockpit;
  let port = 0;
  before(async () => {
    mkdirSync(join(tmp, 'racine'));
    writeFileSync(join(tmp, 'racine', 'image.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 5)]));
    ({ c, port } = await lancer({ config: { modules: ['documents'], documents: { racines: [join(tmp, 'racine')] } }, etat: join(tmp, 'etat') }));
  });
  after(async () => {
    await c.arreter();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('succès, 403 (signature fausse, adresse expirée) et 404 (module ou document inconnu) : la valeur de refus, jamais celle de la page', async () => {
    const k = await client(port);
    const cmd = (nom: string, args: unknown) => commande(k, `documents.${nom}`, args);
    const o = (await cmd('ouvrir', { chemin: join(tmp, 'racine', 'image.png') })) as Reponse;
    assert.ok(o.ok, JSON.stringify(o));
    const id = (o.resultat as { id: string }).id;
    const a = await cmd('adresse', { id, variante: 'brut' });
    assert.ok(a.ok, JSON.stringify(a));
    const adresse = (a.resultat as { adresse: string }).adresse;
    const h = { Host: `localhost:${port}` };
    const succes = await obtenir(port, h, adresse);
    assert.equal(succes.code, 200);
    assert.equal(succes.entetes['permissions-policy'], CADRE);
    assert.equal(succes.entetes['content-security-policy'], cspCadre(port), 'cspCadre à l’octet');
    const faux = await obtenir(port, h, adresse.replace(/sig=(.)/, (_, x: string) => `sig=${x === 'A' ? 'B' : 'A'}`));
    assert.equal(faux.code, 403);
    assert.equal(faux.entetes['permissions-policy'], CADRE);
    const expiree = await obtenir(port, h, adresse.replace(/exp=\d+/, `exp=${Date.now() - 1000}`));
    assert.equal(expiree.code, 403);
    assert.equal(expiree.entetes['permissions-policy'], CADRE);
    const sansModule = await obtenir(port, h, '/cadre/absent/x');
    assert.equal(sansModule.code, 404);
    assert.equal(sansModule.entetes['permissions-policy'], CADRE);
    for (const r of [succes, faux, expiree, sansModule]) assert.notEqual(r.entetes['permissions-policy'], PAGE);
    k.ws.close();
  });
});

describe('M-8 et M-11 : ni défaut ni exemple, `micro` indépendante de `distantes`, aucun cadre avec `allow`', () => {
  const lire = (...p: string[]) => readFileSync(join(RACINE, ...p), 'utf8');
  const fichiers = (dossier: string, motif: RegExp): string[] =>
    readdirSync(join(RACINE, dossier), { recursive: true, encoding: 'utf8' })
      .filter((f) => motif.test(f) && !/node_modules|(^|\/)test\//.test(f))
      .map((f) => join(dossier, f));

  it('M-8 : `micro` n’est dans aucun défaut du module, ni dans `module.json`', () => {
    const m = JSON.parse(lire('modules/maire/module.json')) as { defauts?: Record<string, unknown> };
    assert.equal(m.defauts === undefined || !('micro' in m.defauts) && !('voix' in m.defauts), true);
    const defauts = /\nconst DEFAUTS[^]*?\n};?\n/.exec(lire('modules/maire/serveur.ts'));
    assert.ok(defauts, 'DEFAUTS introuvable');
    assert.doesNotMatch(defauts[0], /micro|voix/);
  });

  it('M-8 : aucun exemple de config de `deploiement/` ne porte `micro`, ni `fin_tour_ms`', () => {
    const exemples = fichiers('deploiement', /config[^/]*\.exemple\.json$/);
    assert.ok(exemples.length >= 3, `exemples trouvés : ${exemples.join(', ')}`);
    for (const f of exemples) assert.doesNotMatch(lire(f), /"micro"|fin_tour_ms/, f);
  });

  it('M-8 : `micro` et `distantes` sont indépendantes : l’une n’allume jamais l’autre', () => {
    assert.equal('micro' in lireVoix({ gabarit: G, distantes: true })!, false);
    assert.equal('distantes' in lireVoix({ gabarit: G, micro: true })!, false);
  });

  it('M-11 : aucun `<iframe>` ni `createElement(\'iframe\')` des sources de la page ne porte d’attribut `allow`', () => {
    const sources = [...fichiers('web/src', /\.tsx?$/), ...fichiers('modules', /(^|\/)web\/[^/]+\.tsx?$/).filter((f) => !f.includes('/test/'))];
    assert.ok(sources.length > 20, `sources lues : ${sources.length}`);
    let cadres = 0;
    for (const f of sources) {
      const t = lire(f);
      for (const m of t.matchAll(/<iframe\b/g)) {
        cadres++;
        const balise = t.slice(m.index, t.indexOf('/>', m.index));
        assert.doesNotMatch(balise, /(^|\s)allow\s*=/, `${f} : un <iframe> porte \`allow\``);
      }
      assert.doesNotMatch(t, /createElement\(\s*['"]iframe['"]/, `${f} : un iframe créé à la main`);
      assert.doesNotMatch(t, /setAttribute\(\s*['"]allow['"]/, `${f} : \`allow\` posé à la main`);
    }
    assert.ok(cadres >= 4, `cadres vus : ${cadres} (documents, maire, planches ×2 au moins)`);
  });
});

// ───────────── WI-2 : la garde, l'adaptateur et le contrôleur contre un faux constructeur de navigateur ─────────────

const CLE = 'projet-a/maire-1';
const sorties = () => {
  const s = { ajouts: [] as string[], envois: [] as string[], ajouter: (t: string) => void s.ajouts.push(t), envoyer: (t: string) => void s.envois.push(t) };
  return s satisfies SortiesMicro;
};
interface InstanceVue {
  onresult: (e: unknown) => void;
  onend: () => void;
  onerror: (e: { error: string }) => void;
}
// Un événement `result` : `results` est une liste de listes d'alternatives portant `isFinal`.
const evenement = (resultIndex: number, ...items: [boolean, string][]) => ({
  resultIndex,
  results: items.map(([isFinal, transcript]) => Object.assign([{ transcript }], { isFinal })),
});
const NON_PRETS: [string, OptionsFauxNavigateur][] = [
  ['le prototype ne porte pas `processLocally`', { prototype: false }],
  ['pas de fonction `available`', { available: null }],
  ['available : unavailable', { available: () => Promise.resolve('unavailable') }],
  ['available : downloadable', { available: () => Promise.resolve('downloadable') }],
  ['available : downloading', { available: () => Promise.resolve('downloading') }],
  ['available : un mot inconnu', { available: () => Promise.resolve('nouveau-mot') }],
  ['available : rejet', { available: () => Promise.reject(new Error('refus')) }],
  ['available : aucune réponse dans la borne', { available: () => new Promise(() => {}) }],
];
const sansStart = (journal: string[]) => assert.ok(!journal.includes('start') && !journal.includes('new'), `journal : ${journal.join(' ')}`);

describe('M-1 : rien ne démarre hors de l’appareil (garde réelle, adaptateur réel, faux constructeur, horloge injectée)', () => {
  for (const [nom, o] of NON_PRETS) {
    it(`${nom} : le bouton ne devient pas prêt, aucun \`new\` ni \`start\``, async () => {
      const h = fausseHorloge();
      const nav = fauxNavigateur(o);
      const m = new Micro({ reconnaissance: reconnaissanceNavigateur(nav.portee), horloge: h });
      void m.verifier();
      await vider();
      h.avancer(BORNE_DISPONIBLE_MS);
      await vider();
      assert.notEqual(m.lire().etat.nom, 'pret');
      assert.notEqual(m.lire().etat.nom, 'verification', 'la borne ferme la vérification');
      m.cliquer(CLE, 'appel', 1500, sorties());
      await vider();
      sansStart(nav.journal);
    });

  }

  // Le bouton était prêt à l'affichage, la réponse d'`available` change avant le clic : la garde est rejouée avant CHAQUE démarrage.
  for (const [nom, o] of NON_PRETS.filter(([, x]) => typeof x.available === 'function')) {
    it(`${nom} : jugé AU DÉMARRAGE aussi, pas seulement à l’affichage`, async () => {
      const h = fausseHorloge();
      let reponse: () => Promise<unknown> = () => Promise.resolve('available');
      const nav = fauxNavigateur({ available: () => reponse() });
      const m = new Micro({ reconnaissance: reconnaissanceNavigateur(nav.portee), horloge: h });
      await m.verifier();
      assert.equal(m.lire().etat.nom, 'pret');
      reponse = () => o.available!(undefined);
      m.cliquer(CLE, 'appel', 1500, sorties());
      await vider();
      h.avancer(BORNE_DISPONIBLE_MS);
      await vider();
      sansStart(nav.journal);
    });
  }

  it('aucune réponse dans la borne : le refus tombe à BORNE_DISPONIBLE_MS, une réponse tardive ne démarre rien', async () => {
    const h = fausseHorloge();
    const tardive: ((v: unknown) => void)[] = [];
    const nav = fauxNavigateur({ available: () => new Promise((r) => tardive.push(r)) });
    const m = new Micro({ reconnaissance: reconnaissanceNavigateur(nav.portee), horloge: h });
    void m.verifier();
    await vider();
    h.avancer(BORNE_DISPONIBLE_MS - 1);
    assert.equal(m.lire().etat.nom, 'verification');
    h.avancer(1);
    await vider();
    assert.deepEqual(m.lire().etat, { nom: 'indisponible', raison: 'sans-reponse' });
    tardive[0]!('available');
    await vider();
    assert.equal(m.lire().etat.nom, 'indisponible');
    sansStart(nav.journal);
  });
});

describe('M-2 : l’ordre exact des gestes et la valeur de `processLocally`', () => {
  it('constructeur, test du prototype, available, puis new, lang, continuous, interimResults, processLocally = true, start', async () => {
    const nav = fauxNavigateur();
    const r = reconnaissanceNavigateur(nav.portee)!;
    assert.deepEqual((await garder(r, fausseHorloge())), { pret: true });
    r.demarrer({ resultat: () => {}, fin: () => {}, erreur: () => {} });
    assert.deepEqual(nav.journal, [
      'constructeur',
      'prototype',
      'available',
      'new',
      'lang=fr-FR',
      'continuous=true',
      'interimResults=true',
      'processLocally=true',
      'start',
    ]);
    assert.deepEqual(nav.options, [{ langs: ['fr-FR'], processLocally: true }]);
  });

  it('le constructeur préfixé est accepté ; sans aucun constructeur : `null`', () => {
    assert.ok(reconnaissanceNavigateur(fauxNavigateur({ prefixe: true }).portee));
    assert.equal(reconnaissanceNavigateur({}), null);
  });

  it('install : seulement les mêmes options, et seulement quand on le demande', async () => {
    const nav = fauxNavigateur({ install: () => Promise.resolve(true) });
    const r = reconnaissanceNavigateur(nav.portee)!;
    assert.equal(r.aInstaller(), true);
    assert.ok(!nav.journal.includes('install'));
    await r.installer();
    assert.deepEqual(nav.options, [{ langs: ['fr-FR'], processLocally: true }]);
  });

  it('`start` n’est JAMAIS appelé avant que la réponse d’available soit arrivée', async () => {
    const h = fausseHorloge();
    const reponses: ((v: unknown) => void)[] = [];
    const nav = fauxNavigateur({ available: () => new Promise((r) => reponses.push(r)) });
    const m = new Micro({ reconnaissance: reconnaissanceNavigateur(nav.portee), horloge: h });
    const v = m.verifier();
    await vider();
    reponses[0]!('available');
    await v;
    m.cliquer(CLE, 'appel', 1500, sorties());
    await vider();
    assert.equal(reponses.length, 2, 'available est redemandé au démarrage');
    sansStart(nav.journal);
    reponses[1]!('available');
    await vider();
    assert.equal(nav.journal.at(-1), 'start');
    assert.equal(nav.journal.filter((j) => j === 'start').length, 1);
  });

  it('la valeur de `processLocally` est toujours `true`, sur chaque démarrage (relances comprises)', async () => {
    const h = fausseHorloge();
    const nav = fauxNavigateur();
    const m = new Micro({ reconnaissance: reconnaissanceNavigateur(nav.portee), horloge: h });
    await m.verifier();
    m.cliquer(CLE, 'appel', 1500, sorties());
    await vider();
    (nav.instances[0] as unknown as InstanceVue).onend();
    h.avancer(RECUL_INITIAL_MS);
    await vider();
    assert.equal(nav.instances.length, 2);
    for (const inst of nav.instances) assert.equal((inst as { processLocally?: unknown }).processLocally, true);
    assert.ok(nav.journal.filter((j) => j.startsWith('processLocally=')).every((j) => j === 'processLocally=true'));
  });
});

describe('M-3 : les sources de `modules/maire/web/` (un seul point d’entrée, un seul start, aucune capture de son)', () => {
  const dossier = join(RACINE, 'modules/maire/web');
  const fichiersWeb = readdirSync(dossier).filter((f) => /\.tsx?$/.test(f));
  const source = (f: string) => readFileSync(join(dossier, f), 'utf8');
  const code = (f: string) => source(f).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

  it('un seul fichier nomme l’interface du navigateur : l’adaptateur', () => {
    assert.ok(fichiersWeb.length > 20, `fichiers lus : ${fichiersWeb.length}`);
    const nomme = fichiersWeb.filter((f) => /(webkit)?SpeechRecognition/i.test(source(f)));
    assert.deepEqual(nomme, ['reconnaissance-navigateur.ts']);
  });

  it('un seul `.start(` dans l’adaptateur, et toute affectation de `processLocally` du dossier est le littéral `true`', () => {
    assert.equal((code('reconnaissance-navigateur.ts').match(/\.start\(/g) ?? []).length, 1);
    const toutes = fichiersWeb.flatMap((f) => [...code(f).matchAll(/processLocally\s*=(?!=)\s*([^\s;,)]*)/g)].map((m) => `${f} : ${m[1]}`));
    assert.ok(toutes.length >= 1, 'l’affectation de l’adaptateur doit être vue');
    for (const t of toutes) assert.match(t, / : true$/, t);
  });

  it('un seul appel `.demarrer(` hors de l’adaptateur, dans le contrôleur', () => {
    const appels = fichiersWeb.flatMap((f) => (code(f).match(/\.demarrer\(/g) ?? []).map(() => f));
    assert.deepEqual(appels, ['micro-etat.ts']);
  });

  it('aucun fichier ne capte le son lui-même, ni ne choisit un micro', () => {
    const interdits = /getUserMedia|enumerateDevices|MediaRecorder|AudioContext|AudioWorklet|MediaStream/;
    for (const f of fichiersWeb) assert.doesNotMatch(source(f), interdits, f);
  });
});

describe('M-7 : un tour, un envoi ; jamais d’envoi d’office en dictée ; jamais de blancs (adaptateur réel, faux constructeur)', () => {
  const monde = async () => {
    const h = fausseHorloge();
    const nav = fauxNavigateur();
    const m = new Micro({ reconnaissance: reconnaissanceNavigateur(nav.portee), horloge: h });
    const s = sorties();
    await m.verifier();
    const ouvrir = async (mode: 'dictee' | 'appel') => {
      m.cliquer(CLE, mode, 1500, s);
      await vider();
    };
    const inst = () => nav.instances[nav.instances.length - 1] as unknown as InstanceVue;
    return { h, m, s, ouvrir, inst };
  };

  it('dictée : les finaux vont au champ, jamais à `envoyer`, quel que soit le temps écoulé', async () => {
    const { h, s, ouvrir, inst } = await monde();
    await ouvrir('dictee');
    inst().onresult(evenement(0, [true, 'bonjour']));
    h.avancer(120_000);
    assert.deepEqual(s.ajouts, ['bonjour']);
    assert.deepEqual(s.envois, []);
  });

  it('appel : des blancs seuls ne partent pas', async () => {
    const { h, s, ouvrir, inst } = await monde();
    await ouvrir('appel');
    inst().onresult(evenement(0, [true, '   ']));
    h.avancer(120_000);
    assert.deepEqual(s.envois, []);
  });

  it('appel : le même final livré deux fois, puis un partiel qui s’éternise : un seul envoi', async () => {
    const { h, s, ouvrir, inst } = await monde();
    await ouvrir('appel');
    inst().onresult(evenement(0, [true, 'où en est la ville ?']));
    inst().onresult(evenement(0, [true, 'où en est la ville ?']));
    h.avancer(1500);
    h.avancer(120_000);
    assert.deepEqual(s.envois, ['où en est la ville ?']);
  });

  it('appel : le tour parti ne revient pas avec le suivant (un tour, un envoi, la reprise repart de zéro)', async () => {
    const { h, m, s, ouvrir, inst } = await monde();
    await ouvrir('appel');
    inst().onresult(evenement(0, [true, 'premier ordre']));
    h.avancer(1500);
    assert.deepEqual(s.envois, ['premier ordre']);
    m.occupe(false);
    h.avancer(GARDE_REPRISE_MS);
    await vider();
    inst().onresult(evenement(0, [true, 'second ordre']));
    h.avancer(1500);
    assert.deepEqual(s.envois, ['premier ordre', 'second ordre']);
  });

  it('appel : un arrêt du navigateur au milieu du tour puis la reprise : un seul message, les deux morceaux', async () => {
    const { h, s, ouvrir, inst } = await monde();
    await ouvrir('appel');
    inst().onresult(evenement(0, [true, 'je voudrais']));
    inst().onend();
    h.avancer(RECUL_INITIAL_MS);
    await vider();
    inst().onresult(evenement(0, [true, 'savoir']));
    h.avancer(1500);
    assert.deepEqual(s.envois, ['je voudrais savoir']);
    h.avancer(120_000);
    assert.equal(s.envois.length, 1);
  });
});

describe('M-5 : clé absente, aucune interrogation du navigateur', () => {
  const web = join(RACINE, 'modules/maire/web');
  const code = (f: string) => readFileSync(join(web, f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

  it('un contrôleur créé n’interroge rien : ni `available`, ni `install`, ni le constructeur, ni `start`', () => {
    const nav = fauxNavigateur();
    new Micro({ reconnaissance: reconnaissanceNavigateur(nav.portee), horloge: fausseHorloge() });
    for (const geste of ['available', 'install', 'new', 'start']) assert.ok(!nav.journal.some((j) => j === geste || j.startsWith(`${geste}`)), `${geste} : ${nav.journal.join(', ')}`);
  });

  // LECTURE DE CODE, non jouée sous React : le rendu statique ne lance aucun effet. La limite est dite ici.
  it('lecture de code : `useMicro` ne crée l’instance que si le délai est publié ; `Chat` ne lui donne un délai que si le serveur l’offre ; `verifier` ne part que d’un effet', () => {
    assert.match(code('micro.tsx'), /const micro = offert \? microDeLOnglet\(\) : courant;/);
    assert.equal((code('micro.tsx').match(/microDeLOnglet\(\)/g) ?? []).length, 2, 'la définition et l’unique appel de `useMicro`');
    assert.match(code('index.tsx'), /delai: permis \? appelMicro\(m\) : null,/);
    assert.match(code('micro.tsx'), /useEffect\(\(\) => \{\s*if \(offert\) void micro\?\.verifier\(\);/);
    assert.equal((code('micro.tsx').match(/\.verifier\(/g) ?? []).length, 1, 'un seul appel de `verifier` hors du contrôleur');
  });
});

describe('M-6 (page) : le texte reconnu n’a aucun privilège', () => {
  const web = join(RACINE, 'modules/maire/web');
  const code = (f: string) => readFileSync(join(web, f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  const hote = (plus: Partial<HoteMicro> = {}) => {
    const h: HoteMicro & { envois: string[]; champ: string[] } = { enAppel: true, refus: () => null, envois: [], champ: [], ajouter: (t) => void h.champ.push(t), envoyer: (t) => void h.envois.push(t), dire: () => undefined, ...plus };
    return h;
  };

  it('le contrôleur ne produit qu’un `envoyer(texte, finParole)` ; l’hôte ne l’achemine que par l’`envoyer` du fil (lecture de code)', () => {
    assert.equal((code('micro-etat.ts').match(/sorties\??\.envoyer\(/g) ?? []).length, 1);
    assert.equal((code('micro-sorties.ts').match(/h\.envoyer\(/g) ?? []).length, 1);
    assert.equal((code('index.tsx').match(/envoyer: \(t, p\) => envoyer\(t, p\)/g) ?? []).length, 1);
    for (const f of ['micro-etat.ts', 'micro-sorties.ts', 'micro.tsx', 'reconnaissance.ts', 'reconnaissance-navigateur.ts', 'fin-de-tour.ts']) {
      assert.doesNotMatch(code(f), /\bcommande\s*\(|maire\.|\bfetch\s*\(|WebSocket|XMLHttpRequest|sendBeacon/, `${f} : aucune voie vers le serveur`);
    }
  });

  it('rien n’est envoyé devant une question, une invite, une approbation, un téléversement ni un dialogue ; une commande reconnue non plus ; le texte reste au champ', () => {
    const cas: [string, (h: HoteMicro) => void, string][] = [
      ['question', (h) => (h.refus = () => 'question'), 'bonjour'],
      ['invite', (h) => (h.refus = () => 'invite'), 'bonjour'],
      ['approbation', (h) => (h.refus = () => 'approbation'), 'bonjour'],
      ['téléversement', (h) => (h.refus = () => 'téléversement'), 'bonjour'],
      ['dialogue', () => undefined, '/cost'],
      ['commande /', () => undefined, '/clear'],
      ['commande !', () => undefined, '!ls'],
      ['appel fermé', (h) => (h.enAppel = false), 'bonjour'],
    ];
    for (const [nom, plus, texte] of cas) {
      const h = hote();
      plus(h);
      const occ = occupation(new Micro({ reconnaissance: null, horloge: fausseHorloge() }));
      creerSorties(() => h, occ).envoyer(texte, 0);
      assert.deepEqual(h.envois, [], nom);
      assert.deepEqual(h.champ, [texte], nom);
    }
  });
});

describe('M-12 : aucune dépendance, aucune ressource externe, aucun `innerHTML` dans le code neuf', () => {
  const web = join(RACINE, 'modules/maire/web');
  const NEUFS = ['appel-vue.ts', 'micro.tsx', 'micro-sorties.ts', 'micro-etat.ts', 'reconnaissance.ts', 'reconnaissance-navigateur.ts', 'fin-de-tour.ts'];
  const sansCommentaires = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

  it('ni `innerHTML`, ni `dangerouslySetInnerHTML`, ni adresse `http(s)://`, ni `@import`, ni « ecran » dans un nom ou un symbole', () => {
    for (const f of NEUFS) {
      const t = readFileSync(join(web, f), 'utf8');
      assert.doesNotMatch(t, /innerHTML|dangerouslySetInnerHTML|https?:\/\/|@import/, f);
      assert.doesNotMatch(f, /ecran/i, f);
      assert.doesNotMatch(sansCommentaires(t), /ecran/i, `${f} : un symbole « ecran »`);
    }
    assert.doesNotMatch(readFileSync(join(web, 'appel.css'), 'utf8'), /url\(|@import|@font-face/);
  });

  it('`package.json` et `package-lock.json` sont ceux de `origin/main`', (t) => {
    const ref = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'origin/main'], { cwd: RACINE });
    if (ref.status !== 0) return t.skip('origin/main absent de ce clone : essai joué par la CI de la branche et par le poste');
    const diff = spawnSync('git', ['diff', '--quiet', 'origin/main', '--', 'package.json', 'package-lock.json'], { cwd: RACINE });
    assert.equal(diff.status, 0, 'package.json ou package-lock.json diffère de origin/main');
  });
});
