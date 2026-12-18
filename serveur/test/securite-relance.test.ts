// Recette de sécurité de la relance d'un maire (gc-cockpit#116, `maire` 0.21.0, gardée par la clé `relance` en 0.21.1). Ce fichier est À CÔTÉ de `securite.test.ts` (proche de la borne
// de 120 s par fichier de `npm test`), de `securite-liaison.test.ts` et de `securite-gestes.test.ts`, qu'il ne touche pas. Le VRAI cœur, le VRAI module
// maire (trois maires factices sur trois sockets), le faux tmux d'un appel par processus, le faux superviseur STRICT de `fixtures-relance.ts` : il
// répond à une seule écriture, `POST …/session/<sid>/kill` sans requête, et note dans `interdits` toute autre route en écriture. Noms factices.
//   R-R1 schéma fermé · R-R2 adresse exacte, en-têtes, identifiant d'état hostile · R-R3 deux maires · R-R4 aucun autre module ne nomme la commande
//   R-R4b un module qui l'appelle par ctx.commande est refusé par le cœur · R-R5 une à la fois, délai · R-R6 journal et trames sans identifiant ni clé
//   R-R7 corps d'erreur piégé nulle part · R-R8 huit écritures refusées pendant la relance · R-R8b lecture des sources de maire.ts · R-R9 `interdits` vide.
// Un seul `kill` par maire au plus est permis pendant tout le fichier (délai minimal de 180 s) : les essais s'enchaînent dans l'ordre, chacun
// disant l'état où il laisse les maires. Rien n'attend un délai fixe : états observés, avec une borne ; le `kill` est retenu par le faux jusqu'à `relacher()`.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { client, lancer, RACINE } from './aide.ts';
import { creerFauxTmux, US, type FauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import { creerFauxSuperviseur, CORPS_PIEGE, RE_UUID, type FauxSuperviseur } from '../../modules/maire/test/fixtures-relance.ts';
import { MOTS_RELANCE, RELANCE_EN_COURS_ECRITURE, RELANCE_MIN_MS } from '../../modules/maire/maire.ts';
import type { MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const M3 = 'projet-a/maire-3';
const SESSION: Record<string, string> = { [M1]: 'projet-a.maire-1', [M2]: 'projet-a.maire-2' };
const SID: Record<string, string> = { [M1]: 's-1', [M2]: 's-2' };
const MODELE: Record<string, string> = { [M1]: 'mayor-1', [M2]: 'mayor-2', [M3]: 'mayor-3' };
const SID_HOSTILE = 'x?force=true'; // ce que l'API pourrait rendre : `follow` ne le valide pas, la relance si
const ECRITURES_TMUX = new Set(['send-keys', 'load-buffer', 'paste-buffer']);
const sujetDe = (base: string, id: string) => `maire.${base}.${id.replace('/', '.')}`;
const FERME_ECRITURE = `409 ${RELANCE_EN_COURS_ECRITURE}`;

type Reponse = Extract<MessageServeur, { t: 'reponse' }>;
type Client = Awaited<ReturnType<typeof client>>;
let numeroCmd = 0;
const commande = async (k: Client, nom: string, args: unknown): Promise<Reponse> => {
  const id = `r${++numeroCmd}`;
  k.envoyer({ t: 'commande', id, nom, args });
  return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 15_000)) as Reponse;
};
const attendreVrai = async (ok: () => boolean, quoi: string, ms = 15_000): Promise<void> => {
  for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
};
const dernierEtat = (k: Client, sujet: string): unknown => {
  const r = [...k.recus].reverse().find((x) => x.t === 'etat' && x.sujet === sujet);
  return r?.t === 'etat' ? r.valeur : undefined;
};
const refus = (r: Reponse, attendu: RegExp, quoi: string) => {
  assert.ok(!r.ok, `${quoi} : accepté (${JSON.stringify(r)})`);
  if (!r.ok) assert.match(r.erreur.message, attendu, quoi);
};
const brutTmux = (tmux: FauxTmux): string[][] =>
  readFileSync(join(tmux.etat, 'journal'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(US).slice(2));
function poserEnv(tmux: FauxTmux, home: string): () => void {
  const posees: Record<string, string | undefined> = { ...tmux.env(), HOME: home };
  for (const k of ['XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']) posees[k] = undefined;
  const ancien: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(posees)) {
    ancien[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return () => {
    for (const [k, v] of Object.entries(ancien)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}
// Un maire factice. `avecTmux` faux : aucune session tmux listée, la session vient de l'API (le cas d'un identifiant que `follow` ne valide pas).
function maireFactice(tmp: string, tmux: FauxTmux, api: string, identite: string, avecTmux = true): Record<string, unknown> {
  const id = identite.split('/')[1]!;
  const base = join(tmp, id);
  const transcripts = join(base, 'projets');
  mkdirSync(join(base, 'crochets'), { recursive: true });
  mkdirSync(transcripts, { recursive: true });
  writeFileSync(join(transcripts, 't.jsonl'), JSON.stringify({ uuid: `t-${id}`, type: 'assistant', timestamp: '2026-11-01T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
  if (avecTmux) {
    writeFileSync(join(base, 'crochets', `etat-${SID[identite]}.json`), JSON.stringify({ etat: 'travail', transcript: join(transcripts, 't.jsonl') }));
    tmux.session(SESSION[identite]!, { gabarit: MODELE[identite]!, id: SID[identite]! });
  }
  // #119 — prouvait : la relance de #116 sans clé ; prouve : la même chose clé allumée (la clé éteinte est prouvée par `securite-cle-relance.test.ts`)
  return { id, api, city: 'essai', relance: true, modele: MODELE[identite], tmux: tmux.socket(id), crochets: join(base, 'crochets'), transcripts, historique: join(base, 'historique.jsonl'), sessions: join(base, 'sessions') };
}
const session = (sid: string, template: string, plus: Record<string, unknown> = {}) => ({ id: sid, template, state: 'active', running: true, session_name: sid, ...plus });

// ── Lecture des sources : de quelle méthode vient chaque appel ──────────────────────────────────────────────────────────────────────
const MAIRE_TS = join(RACINE, 'modules', 'maire', 'maire.ts');
const MOT_CLE = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'constructor']);
interface Methode {
  nom: string;
  debut: number; // index de la ligne de déclaration
  fin: number; // index de la première ligne de la méthode suivante
}
// Lignes du code (commentaires de ligne et de fin de ligne retirés : un `//` précédé d'un blanc, jamais le `://` d'une adresse).
const lignesCode = (t: string): string[] => t.split('\n').map((l) => (/^\s*\/\//.test(l) ? '' : l.replace(/\s\/\/\s.*$/, '')));
function methodes(lignes: string[]): Methode[] {
  const re = /^ {2}(?:(?:private|public|protected|static|async|readonly)\s+)*(?:get\s+|set\s+)?([A-Za-z_]\w*)\s*(?:<[^>(]*>)?\(/;
  const m: Methode[] = [];
  lignes.forEach((l, i) => {
    const r = re.exec(l);
    if (r && !MOT_CLE.has(r[1]!)) m.push({ nom: r[1]!, debut: i, fin: lignes.length });
  });
  m.forEach((x, i) => (x.fin = m[i + 1]?.debut ?? lignes.length));
  return m;
}
const methodeDe = (ms: Methode[], i: number): string => ms.filter((x) => x.debut <= i).at(-1)?.nom ?? '(hors méthode)';
const appelants = (lignes: string[], ms: Methode[], motif: RegExp): string[] => [...new Set(lignes.flatMap((l, i) => (motif.test(l) ? [methodeDe(ms, i)] : [])))].sort();

describe('relance d’un maire (#116) : une route, une session, une à la fois, rien d’écrit pendant, jamais depuis un module', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-relance-'));
  const etat = join(tmp, 'etat');
  const tmux = creerFauxTmux(tmp);
  const lignes: string[] = [];
  let gc: FauxSuperviseur;
  let c: Cockpit;
  let k: Client;
  let k2: Client;
  let rendre: () => void;
  const etatDe = (m: string) => dernierEtat(k, sujetDe('etat', m)) as { sid?: string; relance?: { etat: string; depuis: number; offert_a?: number }; gestes?: string[] } | undefined;
  const ecritureTmux = (depuis: number) => brutTmux(tmux).slice(depuis).filter((a) => ECRITURES_TMUX.has(a[1]!));
  const toutesTrames = () => JSON.stringify([...k.recus, ...k2.recus]);
  // Ce que le faux superviseur a reçu de la ville d'essai, sans les lectures : les écritures (le `kill`, rien d'autre) et les envois du module.
  const effets = () => ({ ecritures: gc.ecritures().length, envois: gc.envois.length });

  before(async () => {
    mkdirSync(etat, { recursive: true });
    mkdirSync(join(tmp, 'home'));
    gc = await creerFauxSuperviseur({
      sessions: { 's-1': session('s-1', 'mayor-1', { session_name: SESSION[M1] }), 's-2': session('s-2', 'mayor-2', { session_name: SESSION[M2] }), [SID_HOSTILE]: session(SID_HOSTILE, 'mayor-3') },
    });
    gc.reglage.kill.corps = CORPS_PIEGE; // le corps de la réponse porte un faux nom de pod : il ne doit jamais ressortir
    rendre = poserEnv(tmux, join(tmp, 'home'));
    const { c: coeur, port } = await lancer({
      config: {
        modules: ['maire', 'relanceur'],
        projets: [{ id: 'projet-a', maires: [maireFactice(tmp, tmux, gc.api, M1), maireFactice(tmp, tmux, gc.api, M2), maireFactice(tmp, tmux, gc.api, M3, false)] }],
      },
      chemins: [join(import.meta.dirname, 'modules'), join(RACINE, 'modules')],
      etat,
      journal: (l) => lignes.push(l),
    });
    c = coeur;
    k = await client(port);
    k2 = await client(port);
    for (const id of [M1, M2, M3]) k.envoyer({ t: 'abonner', sujet: sujetDe('etat', id) });
    await attendreVrai(() => etatDe(M1)?.sid === 's-1' && etatDe(M2)?.sid === 's-2' && etatDe(M3)?.sid === SID_HOSTILE, 'les trois maires ont trouvé leur session');
  });
  after(async () => {
    k?.ws.close();
    k2?.ws.close();
    await c?.arreter();
    await gc?.ferme();
    rendre?.();
    rmSync(tmp, { recursive: true, force: true });
  });
  // R-R9, à la fin de chaque essai : jamais une autre route (`reset`, `wake`, `stop`, `suspend`, `close`, `?force`, autre méthode).
  afterEach(() => assert.deepEqual(gc.interdits, [], 'le faux superviseur n’a reçu aucune écriture hors `kill`'));

  it('R-R1 : un schéma fermé : `{session}`, `{force}`, `{id}`, un champ en trop, un maire en liste ou en nombre sont refusés par le cœur, rien n’est appelé', async () => {
    const avant = effets();
    const mauvais: unknown[] = [
      { maire: M1, session: 's-2' }, { maire: M1, force: true }, { maire: M1, id: 's-2' }, { maire: M1, x: 1 }, { maire: M1, maire2: M2 },
      { maire: ['a', 'b'] }, { maire: 7 }, { maire: null }, { maire: {} }, { maire: M1, route: 'reset' }, { maire: M1, kill: true }, { maire: M1, url: 'http://127.0.0.1/' },
      [], 'relancer', 7,
    ];
    for (const args of mauvais) {
      const r = await commande(k, 'maire.relancer', args);
      assert.ok(!r.ok && r.erreur.code === 'schema', `${JSON.stringify(args)} : ${JSON.stringify(r).slice(0, 160)}`);
    }
    assert.equal(gc.kills().length, 0, 'aucun kill');
    assert.deepEqual(effets(), avant, 'aucune écriture de plus');
  });

  it('R-R3 (refus) : plusieurs maires, sans `maire` : 400 ; un maire inconnu : 404 ; rien n’est appelé', async () => {
    const avant = effets();
    refus(await commande(k, 'maire.relancer', {}), /^400 champ maire requis : plusieurs maires configurés$/, 'sans maire');
    for (const inconnu of ['projet-a/maire-9', 'principal/maire', 'projet-b/maire-1']) refus(await commande(k, 'maire.relancer', { maire: inconnu }), /^404 maire inconnu$/, `maire ${JSON.stringify(inconnu)}`);
    // Une valeur qui n'a pas la forme d'une identité est refusée par le schéma, avant le module : jamais une clé de recherche, un chemin ni un argument.
    for (const hors of ['maire-1', 'projet-a/../x', '', 'projet-a/maire-1/../maire-2', 'Projet-A/maire-1', 'projet-a/maire-1 ']) {
      const r = await commande(k, 'maire.relancer', { maire: hors });
      assert.ok(!r.ok && r.erreur.code === 'schema', `${JSON.stringify(hors)} : ${JSON.stringify(r).slice(0, 160)}`);
    }
    assert.equal(gc.kills().length, 0);
    assert.deepEqual(effets(), avant);
  });

  it('R-R4 : aucun module autre que `maire` ne nomme `maire.relancer` ; côté serveur, le module maire ne s’appelle pas lui-même (la page seule le nomme)', () => {
    const sources = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) => {
        const p = join(d, e.name);
        if (e.isDirectory()) return e.name === 'test' || e.name === 'node_modules' ? [] : sources(p);
        return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
      });
    const racine = join(RACINE, 'modules');
    const vus: string[] = [];
    for (const m of readdirSync(racine).filter((n) => statSync(join(racine, n)).isDirectory())) {
      for (const f of sources(join(racine, m))) {
        if (m === 'maire' && /[\\/]web[\\/]/.test(f)) continue; // la page du module : le bouton « Relancer »
        const t = readFileSync(f, 'utf8');
        if (/maire\.relancer/.test(t)) vus.push(`${f}`);
        if (m === 'maire' && /ctx\.commande\([^)]*relanc/.test(t)) vus.push(`${f} : ctx.commande vers relancer`);
      }
    }
    assert.deepEqual(vus, []);
    // et la page n'en nomme qu'une, par `cmd` : une seule source de la page contient le nom
    const page = sources(join(racine, 'maire', 'web')).filter((f) => /maire\.relancer/.test(readFileSync(f, 'utf8')));
    assert.deepEqual(page.map((f) => f.slice(racine.length + 1)), [join('maire', 'web', 'relance.tsx')]);
  });

  it('R-R4b : un module qui appelle `maire.relancer` par `ctx.commande`, avec un maire valide, reçoit le refus du cœur : zéro kill, aucune relance', async () => {
    const avant = effets();
    const r = await commande(k, 'relanceur.tenter', { maire: M2 });
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(r.ok && r.resultat, { refus: '403 commande réservée à la page' });
    assert.equal(gc.kills().length, 0, 'aucun kill');
    assert.deepEqual(effets(), avant);
    assert.equal(etatDe(M2)?.relance, undefined, 'maire-2 n’a rien demandé : le champ `relance` est absent');
  });

  it('R-R5, R-R2 : deux commandes simultanées de deux clients, un seul `kill`, à l’adresse exacte, sans requête ni corps, avec l’en-tête et une clé du serveur', async () => {
    const d = brutTmux(tmux).length;
    gc.reglage.kill.retenir = true; // le premier kill reste « en vol » : la seconde commande le voit
    const premiere = commande(k, 'maire.relancer', { maire: M1 });
    const seconde = commande(k2, 'maire.relancer', { maire: M1 });
    await attendreVrai(() => gc.kills().length === 1, 'le kill est parti');
    // Un seul kill est parti ; l'une des deux commandes a déjà reçu son refus (409), l'autre attend la réponse retenue.
    const rapide = await Promise.race([premiere.then((r) => ({ r, qui: 1 })), seconde.then((r) => ({ r, qui: 2 }))]);
    refus(rapide.r, /^409 relance déjà en cours : attends le retour du maire \(rien n’est relancé\)$/, 'la commande simultanée');
    gc.relacher();
    const lente = rapide.qui === 1 ? await seconde : await premiere;
    assert.ok(lente.ok, JSON.stringify(lente));
    assert.deepEqual(lente.ok && lente.resultat, { ok: true });
    // Une commande rapprochée, plus tard : refusée aussi (en cours), aucun second kill.
    refus(await commande(k, 'maire.relancer', { maire: M1 }), /^409 relance déjà en cours/, 'commande rapprochée');
    assert.equal(gc.kills().length, 1, 'un seul kill, quoi qu’il arrive ensuite');
    const [kill] = gc.kills();
    assert.equal(kill!.methode, 'POST');
    assert.equal(kill!.chemin, '/v0/city/essai/session/s-1/kill', 'l’adresse exacte : la session suivie de maire-1');
    assert.equal(kill!.requete, '', 'aucune requête (jamais ?force)');
    assert.equal(kill!.corps, '', 'aucun corps');
    assert.equal(kill!.entetes.xgc, 'cockpit');
    assert.match(kill!.entetes.cle ?? '', RE_UUID, 'une clé d’idempotence tirée par le serveur');
    assert.equal(kill!.entetes.type, undefined, 'pas de Content-Type : pas de corps');
    assert.equal(gc.lectures('s-1').length > 0, true, 'la lecture d’avant a eu lieu');
    await attendreVrai(() => etatDe(M1)?.relance?.etat === 'demandée', 'maire-1 publie « demandée »');
    assert.equal(ecritureTmux(d).length, 0, 'la relance ne tape rien dans tmux');
  });

  it('R-R3 (deux maires) : la relance de maire-1 n’appelle rien pour maire-2 : zéro requête à sa session, son état n’a pas de `relance`', () => {
    const chemins = gc.requetes.filter((v) => v.chemin.includes('/session/s-2/') || v.chemin.endsWith('/session/s-2')).filter((v) => v.methode !== 'GET');
    assert.deepEqual(chemins, [], 'aucune écriture vers la session de maire-2');
    assert.equal(gc.kills('s-2').length, 0);
    assert.equal(etatDe(M2)?.relance, undefined);
    assert.equal(etatDe(M3)?.relance, undefined);
  });

  it('R-R8 : pendant la relance de maire-1, les huit écritures sont refusées par un texte fermé : zéro écriture au faux superviseur, zéro frappe du faux tmux', async () => {
    const d = brutTmux(tmux).length;
    const avant = effets();
    const ecritures: [string, unknown][] = [
      ['envoyer', { message: 'bonjour', maire: M1 }],
      ['envoyer', { message: 'bonjour', suivi: 'abcd1234', maire: M1 }],
      ['repondre', { id: 'q1', answers: [], maire: M1 }],
      ['approuver', { action: 'approve', maire: M1 }],
      ['annuler_claude', { id: 'c1-0123abcd', maire: M1 }],
      ['modifier_claude', { id: 'c1-0123abcd', maire: M1 }],
      ['interrompre', { maire: M1 }],
      ['touches', { touche: 'Enter', maire: M1 }],
      ['touches', { texte: 'x', maire: M1 }],
      ['geste', { nom: 'fond', maire: M1 }],
      ['geste', { nom: 'retour', maire: M1 }],
    ];
    for (const [nom, args] of ecritures) {
      const r = await commande(k, `maire.${nom}`, args);
      assert.ok(!r.ok, `${nom} : accepté pendant la relance (${JSON.stringify(r)})`);
      if (!r.ok) assert.equal(r.erreur.message, FERME_ECRITURE, nom);
    }
    assert.deepEqual(effets(), avant, 'aucun submit, aucun respond, aucun kill de plus');
    assert.equal(ecritureTmux(d).length, 0, 'aucun send-keys, load-buffer ni paste-buffer');
    assert.equal(etatDe(M1)?.gestes === undefined || etatDe(M1)?.gestes?.length === 0, true, 'la barre de gestes est publiée vide pendant la relance');
    // Les lectures continuent : l'état est toujours publié, la relance en mots.
    assert.equal(etatDe(M1)?.relance?.etat, 'demandée');
    // maire-2 n'est pas touché : sa saisie n'est pas refusée pour la relance de maire-1 (elle l'est pour d'autres raisons, jamais ce texte).
    const r2 = await commande(k, 'maire.approuver', { action: 'approve', maire: M2 });
    if (!r2.ok) assert.notEqual(r2.erreur.message, FERME_ECRITURE, 'le refus de maire-1 ne vaut pas pour maire-2');
  });

  it('R-R8b : les sources de maire.ts : `poster(` n’est appelé que par `expedierSous` et `approuver`, `taperSansSuperviseur` que par `poster`, `gardeRelance` ouvre `geste()` et précède chaque appel', () => {
    const l = lignesCode(readFileSync(MAIRE_TS, 'utf8'));
    const ms = methodes(l);
    const corps = (nom: string): string[] => {
      const m = ms.find((x) => x.nom === nom);
      assert.ok(m, `méthode ${nom} introuvable`);
      return l.slice(m.debut + 1, m.fin);
    };
    // 1. Les seuls appelants de poster( : l'envoi, à son tour, et l'approbation.
    assert.deepEqual(appelants(l, ms, /\bthis\.poster\(/), ['approuver', 'expedierSous']);
    // 2. taperSansSuperviseur n'est appelé que par poster (donc seulement après les gardes de l'envoi et de l'approbation).
    assert.deepEqual(appelants(l, ms, /\bthis\.taperSansSuperviseur\(/), ['poster']);
    // 3. Les seuls appels POST de tout le module : `poster` et la relance ; une écriture de plus ferait échouer cette liste.
    assert.deepEqual(appelants(l, ms, /method:\s*'POST'/), ['poster', 'relancer']);
    assert.deepEqual(appelants(l, ms, /method:\s*'(?!GET'|POST')/), [], 'aucune autre méthode HTTP');
    // 4. `gardeRelance` est la première instruction de `geste()` ; `geste(` enveloppe les sept écritures du clavier et de l'envoi, et `gesteNomme`.
    const premiere = corps('geste').find((x) => x.trim() !== '');
    assert.match(premiere ?? '', /^\s*this\.gardeRelance\(\);/, 'première instruction de geste()');
    const noms = [...l.join('\n').matchAll(/\bthis\.geste\(\s*(?:'([^']+)'|(nom))\s*,/g)].map((x) => x[1] ?? 'nom (gesteNomme)').sort();
    assert.deepEqual(noms, ['annuler', 'envoi', 'interrompre', 'modifier', 'nom (gesteNomme)', 'réponse', 'touches']);
    assert.deepEqual(appelants(l, ms, /\bthis\.geste\(/), ['annulerClaude', 'expedier', 'gesteNomme', 'interrompre', 'modifierClaude', 'repondre', 'touchesEcran']);
    // 5. `approuver` appelle `gardeRelance` avant `poster`, et avant tout autre jugement.
    const appro = corps('approuver');
    const ig = appro.findIndex((x) => /\bthis\.gardeRelance\(\)/.test(x));
    const ip = appro.findIndex((x) => /\bthis\.poster\(/.test(x));
    assert.ok(ig >= 0 && ip > ig, 'approuver : gardeRelance avant poster');
    assert.equal(appro.slice(0, ig).filter((x) => x.trim() !== '' && !/^\s*[{}]?\s*$/.test(x)).length, 0, 'approuver : rien avant la garde');
    // 6. `expedierSous` : la garde est avant le premier poster( et avant la capture de l'envoi, après le rejugement de la session.
    const exp = corps('expedierSous');
    const eg = exp.findIndex((x) => /\bthis\.gardeRelance\(\)/.test(x));
    const ep = exp.findIndex((x) => /\bthis\.poster\(/.test(x));
    const ec = exp.findIndex((x) => /\bthis\.captureReutilisable\(\)/.test(x));
    assert.ok(eg >= 0 && eg < ep && eg < ec, 'expedierSous : gardeRelance avant la capture et avant poster');
    // 7. La file du panneau attend sans erreur : `pas()` rend faux sous `relanceBloque()`.
    assert.ok(corps('pas').some((x) => /\bthis\.relanceBloque\(\)/.test(x)), 'pas() juge relanceBloque');
    // 8. `gardeRelance` ne lève que le texte fermé, sous la condition `relanceBloque()` ; la relance elle-même ne passe ni par `geste` ni par `poster`.
    assert.match(corps('gardeRelance').join('\n'), /if \(this\.relanceBloque\(\)\) throw new ErreurMaire\(409, RELANCE_EN_COURS_ECRITURE\);/);
    assert.equal(corps('relancer').some((x) => /\bthis\.(geste|poster)\(/.test(x)), false, 'relancer() ne passe ni par geste() ni par poster()');
  });

  it('R-R2 (identifiant d’état hostile) : une session que l’API nomme `x?force=true` est suivie, mais la relance est refusée (503, texte fermé) : zéro kill', async () => {
    assert.equal(etatDe(M3)?.sid, SID_HOSTILE, 'le suivi a pris l’identifiant que l’API donne');
    const avant = effets();
    const r = await commande(k, 'maire.relancer', { maire: M3 });
    refus(r, /^503 session du maire inconnue$/, 'identifiant hostile');
    assert.equal(gc.kills().length, 1, 'le seul kill du fichier est celui de maire-1');
    assert.deepEqual(effets(), avant);
    assert.equal(gc.requetes.some((v) => v.requete !== '' && v.methode !== 'GET'), false, 'aucune écriture avec une requête');
    assert.equal(etatDe(M3)?.relance, undefined, 'un refus avant l’appel ne laisse aucune relance');
  });

  it('R-R7 : un `kill` qui répond 500 avec un corps piégé : texte fermé « peut-être partie », le corps n’est ni dans la réponse, ni dans une trame, ni dans le journal', async () => {
    gc.reglage.kill.code = 500;
    gc.reglage.kill.retenir = false;
    const r = await commande(k, 'maire.relancer', { maire: M2 });
    refus(r, /^502 erreur du superviseur : la relance est peut-être partie ; vérifie le terminal \(rien n’est renvoyé\)$/, 'cinq cent');
    assert.equal(gc.kills('s-2').length, 1);
    await attendreVrai(() => etatDe(M2)?.relance?.etat === 'incertaine', 'maire-2 publie « incertaine »');
    for (const piege of ['pod-secret-7', 'nom-de-pod-interdit']) {
      assert.ok(!JSON.stringify(r).includes(piege), 'la réponse');
      assert.ok(!toutesTrames().includes(piege), 'aucune trame envoyée à un client');
      assert.ok(!lignes.some((x) => x.includes(piege)), 'aucune ligne de journal');
    }
    // Rien n'est renvoyé : une seconde demande pour maire-2 est refusée (incertaine), le délai minimal court.
    refus(await commande(k, 'maire.relancer', { maire: M2 }), /^409 relance déjà en cours/, 'incertaine : pas de seconde relance');
    assert.equal(gc.kills('s-2').length, 1, 'jamais deux kill pour une relance incertaine');
  });

  it('R-R6 : le journal ne porte que les mots fermés de `relance :`, jamais un identifiant de session, une clé, une adresse ni un corps ; les trames non plus pour la clé et l’adresse', () => {
    const toutes = lignes.filter((x) => x.includes('relance :'));
    assert.ok(toutes.length >= 5, `lignes de relance au journal : ${JSON.stringify(toutes)}`);
    for (const x of toutes) assert.ok(MOTS_RELANCE.some((mot) => x.endsWith(mot)), `ligne hors de la liste fermée : ${x}`);
    const interdit = [...gc.kills().map((v) => v.entetes.cle ?? ''), gc.api, new URL(gc.api).host, CORPS_PIEGE, '/kill'];
    const vues = toutesTrames();
    for (const mot of interdit) {
      assert.ok(mot.length > 3);
      assert.ok(!lignes.some((x) => x.includes(mot)), `journal : ${mot.slice(0, 12)}`);
      assert.ok(!vues.includes(mot), `trames : ${mot.slice(0, 12)}`);
    }
    for (const x of toutes) assert.ok(!/\bs-[12]\b/.test(x), `la ligne cite une session : ${x}`);
    // L'état publié ne porte que `etat`, `depuis` et `offert_a`, trois champs fermés.
    for (const m of [M1, M2]) assert.deepEqual(Object.keys(etatDe(m)?.relance ?? {}).filter((x) => !['etat', 'depuis', 'offert_a'].includes(x)), [], m);
  });

  it('R-R9 : dans tout ce fichier, deux `kill` en tout (maire-1, maire-2), tous `POST` sans requête ni corps ; `interdits` est vide', () => {
    assert.deepEqual(gc.kills().map((v) => v.chemin), ['/v0/city/essai/session/s-1/kill', '/v0/city/essai/session/s-2/kill']);
    assert.ok(gc.kills().every((v) => v.methode === 'POST' && v.requete === '' && v.corps === '' && v.entetes.xgc === 'cockpit' && RE_UUID.test(v.entetes.cle ?? '')));
    assert.notEqual(gc.kills()[0]!.entetes.cle, gc.kills()[1]!.entetes.cle, 'une clé par tentative');
    assert.deepEqual(gc.ecritures().map((v) => v.chemin), gc.kills().map((v) => v.chemin), 'aucune autre écriture');
    assert.deepEqual(gc.interdits, []);
    assert.ok(RELANCE_MIN_MS >= 120_000, 'le délai minimal tient les 120 s relevées');
  });
});
