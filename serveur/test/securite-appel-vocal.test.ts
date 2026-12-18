// Recette de sécurité du mode appel (gc-cockpit#121 étape 1, `maire` 0.23.0), À CÔTÉ de `securite.test.ts` (que `npm test` borne à 120 s par fichier). Le VRAI cœur, le VRAI
// module maire (deux maires factices : `maire-1` avec la clé `voix`, `maire-2` sans), le faux tmux d'un appel par processus, le faux superviseur STRICT de
// `fixtures-relance.ts` (toute écriture hors `kill`, `submit` et `respond` est notée dans `interdits`). Noms factices.
//   E-17 schéma d'`envoyer` fermé, clé absente : 403 avant tout appel à la ville · E-18 par maire, dans les deux sens · E-19 relais, imitation de la marque
//   E-29 la politique de contenu n'a pas bougé · E-30 le gabarit d'exemple, les exemples de config, les fichiers nouveaux.
// Rien n'attend un délai fixe : états observés avec une borne. Le suivi de fond lit la ville sans cesse : aucun compteur global de requêtes ne sert de preuve.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { client, lancer, obtenir, RACINE } from './aide.ts';
import { creerFauxTmux, type FauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import { creerFauxSuperviseur, type FauxSuperviseur } from '../../modules/maire/test/fixtures-relance.ts';
import * as MAIRE from '../../modules/maire/maire.ts';
import * as VOIX from '../../modules/maire/voix-cle.ts';
import maire from '../../modules/maire/serveur.ts';
import { cspCadre } from '../src/cadre.ts';
import { cspPage } from '../src/ecoute.ts';
import type { MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const G = '/srv/maire-1/gabarit-vocal.md';
const SESSION: Record<string, string> = { [M1]: 'projet-a.maire-1', [M2]: 'projet-a.maire-2' };
const SID: Record<string, string> = { [M1]: 's-1', [M2]: 's-2' };
const MODELE: Record<string, string> = { [M1]: 'mayor-1', [M2]: 'mayor-2' };
const sujetDe = (base: string, id: string) => `maire.${base}.${id.replace('/', '.')}`;
const ETEINT = `403 ${MAIRE.APPEL_ETEINT}`;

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
const dernierEtat = (k: Client, sujet: string): unknown => {
  const r = [...k.recus].reverse().find((x) => x.t === 'etat' && x.sujet === sujet);
  return r?.t === 'etat' ? r.valeur : undefined;
};
const refus = (r: Reponse, attendu: RegExp | string, quoi: string) => {
  assert.ok(!r.ok, `${quoi} : accepté (${JSON.stringify(r)})`);
  if (r.ok) return;
  if (typeof attendu === 'string') assert.equal(r.erreur.message, attendu, quoi);
  else assert.match(r.erreur.message, attendu, quoi);
};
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
function maireFactice(tmp: string, tmux: FauxTmux, api: string, identite: string, voix: boolean): Record<string, unknown> {
  const id = identite.split('/')[1]!;
  const base = join(tmp, id);
  const transcripts = join(base, 'projets');
  mkdirSync(join(base, 'crochets'), { recursive: true });
  mkdirSync(transcripts, { recursive: true });
  writeFileSync(join(transcripts, 't.jsonl'), JSON.stringify({ uuid: `t-${id}`, type: 'assistant', timestamp: '2026-12-16T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
  writeFileSync(join(base, 'crochets', `etat-${SID[identite]}.json`), JSON.stringify({ etat: 'travail', transcript: join(transcripts, 't.jsonl') }));
  tmux.session(SESSION[identite]!, { gabarit: MODELE[identite]!, id: SID[identite]! });
  return { id, api, city: 'essai', ...(voix ? { voix: { gabarit: G } } : {}), modele: MODELE[identite], tmux: tmux.socket(id), crochets: join(base, 'crochets'), transcripts, historique: join(base, 'historique.jsonl'), sessions: join(base, 'sessions') };
}
const session = (sid: string, template: string, plus: Record<string, unknown> = {}) => ({ id: sid, template, state: 'active', running: true, session_name: sid, ...plus });

describe('mode appel (#121) : maire-1 avec la clé `voix`, maire-2 sans', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-appel-vocal-'));
  const etat = join(tmp, 'etat');
  const tmux = creerFauxTmux(tmp);
  const journal: string[] = [];
  let gc: FauxSuperviseur;
  let c: Cockpit;
  let port = 0;
  let k: Client;
  let rendre: () => void;
  const etatDe = (m: string) => dernierEtat(k, sujetDe('etat', m)) as Record<string, unknown> | undefined;
  const envoisVers = (sid: string) => gc.envois.filter((e) => e.sid === sid && e.op === 'submit').map((e) => (JSON.parse(e.corps) as { message: string }).message);
  const ecrituresTmux = (): number => tmux.journal().filter((a) => ['load-buffer', 'paste-buffer', 'send-keys'].includes(a[0]!)).length;
  const lignesAppel = (): string[] => journal.filter((l) => l.includes('appel : '));

  before(async () => {
    mkdirSync(etat, { recursive: true });
    mkdirSync(join(tmp, 'home'));
    gc = await creerFauxSuperviseur({ sessions: { 's-1': session('s-1', 'mayor-1', { session_name: SESSION[M1] }), 's-2': session('s-2', 'mayor-2', { session_name: SESSION[M2] }) } });
    rendre = poserEnv(tmux, join(tmp, 'home'));
    const lance = await lancer({
      config: { modules: ['maire', 'envoyeur'], projets: [{ id: 'projet-a', maires: [maireFactice(tmp, tmux, gc.api, M1, true), maireFactice(tmp, tmux, gc.api, M2, false)] }] },
      chemins: [join(import.meta.dirname, 'modules'), join(RACINE, 'modules')],
      etat,
      journal: (l) => void journal.push(l),
    });
    c = lance.c;
    port = lance.port;
    k = await client(port);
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

  it('E-17 : le schéma d’`envoyer` est celui d’avant plus `vocal: boolean`, fermé', () => {
    const schema = (maire.commandes as unknown as Record<string, { schema: { properties: Record<string, unknown>; required: string[]; additionalProperties: boolean } }>).envoyer!.schema;
    assert.deepEqual(Object.keys(schema.properties).sort(), ['maire', 'message', 'pieces', 'suivi', 'vocal']);
    assert.deepEqual(schema.properties.vocal, { type: 'boolean' });
    assert.deepEqual(schema.required, ['message']);
    assert.equal(schema.additionalProperties, false);
  });

  it('E-17 : un champ inconnu, ou un `vocal` qui n’est pas un booléen : refus de schéma, rien d’écrit', async () => {
    const avant = [ecrituresTmux(), gc.envois.length];
    for (const args of [{ message: 'x', maire: M1, vocale: true }, { message: 'x', maire: M1, vocal: 'oui' }, { message: 'x', maire: M1, vocal: 1 }, { message: 'x', maire: M1, appel: true }]) {
      const r = await commande(k, 'maire.envoyer', args);
      assert.ok(!r.ok && r.erreur.code === 'schema', `${JSON.stringify(args)} : ${JSON.stringify(r).slice(0, 160)}`);
    }
    assert.deepEqual([ecrituresTmux(), gc.envois.length], avant);
  });

  it('E-17 : clé absente : `{ message, vocal: true }` → 403 au texte fermé, aucune écriture vers la ville ni tmux, une ligne fermée', async () => {
    const avant = [ecrituresTmux(), gc.envois.length, gc.requetes.filter((v) => v.methode !== 'GET').length];
    const t0 = Date.now();
    refus(await commande(k, 'maire.envoyer', { message: 'bonjour', vocal: true, maire: M2 }), ETEINT, 'maire-2 sans clé');
    assert.ok(Date.now() - t0 < 5000);
    assert.deepEqual([ecrituresTmux(), gc.envois.length, gc.requetes.filter((v) => v.methode !== 'GET').length], avant, 'une écriture est partie');
    assert.deepEqual(lignesAppel().map((l) => l.replace(/^.*(appel : )/, '$1')), [MAIRE.MOTS_APPEL[0]]);
    assert.ok(!journal.join('\n').includes(G), 'le chemin n’est jamais au journal');
  });

  it('E-17 : clé absente, sans `vocal` et avec `vocal: false` : la même réponse et les mêmes requêtes qu’un envoi d’avant, aucune ligne de plus', async () => {
    const lignes = lignesAppel().length;
    const r1 = await commande(k, 'maire.envoyer', { message: 'un', maire: M2 });
    const r2 = await commande(k, 'maire.envoyer', { message: 'deux', vocal: false, maire: M2 });
    assert.ok(r1.ok && r2.ok, JSON.stringify([r1, r2]));
    assert.deepEqual(r1.ok && r2.ok ? r1.resultat : null, r2.ok ? r2.resultat : null, 'même réponse');
    assert.deepEqual(envoisVers('s-2'), ['un', 'deux'], 'les textes partent tels quels, sans marque');
    assert.equal(lignesAppel().length, lignes);
  });

  it('E-18 : `maire-1` avec clé : le message vocal part marqué vers sa session, rien chez `maire-2`', async () => {
    const avant2 = [...envoisVers('s-2')];
    const r = await commande(k, 'maire.envoyer', { message: 'bonjour maire-1', vocal: true, maire: M1 });
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(envoisVers('s-1'), [MAIRE.marquer('bonjour maire-1', G)]);
    assert.deepEqual(envoisVers('s-2'), avant2, 'aucune écriture chez maire-2');
    const sans = await commande(k, 'maire.envoyer', { message: 'ordinaire', maire: M1 });
    assert.ok(sans.ok);
    assert.equal(envoisVers('s-1').at(-1), 'ordinaire', 'sans `vocal`, aucune marque, même clé allumée');
  });

  it('E-18 : l’état publié : `appel_permis` pour maire-1 seulement', () => {
    assert.equal(etatDe(M1)?.appel_permis, true);
    assert.equal('appel_permis' in etatDe(M2)!, false);
  });

  it('E-18 : `maire` absent avec deux maires : le 400 d’avant, rien d’écrit', async () => {
    const avant = [ecrituresTmux(), gc.envois.length];
    const r = await commande(k, 'maire.envoyer', { message: 'x', vocal: true });
    assert.ok(!r.ok);
    if (!r.ok) assert.match(r.erreur.message, /^400 /);
    assert.deepEqual([ecrituresTmux(), gc.envois.length], avant);
  });

  it('E-19 : les relais (planches, questions) passent par `ctx.commande` sans `vocal` : le texte part tel quel, jamais marqué, même chez maire-1', async () => {
    const r = await commande(k, 'envoyeur.relayer', { message: 'relais de planche', maire: M1 });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(envoisVers('s-1').at(-1), 'relais de planche');
  });

  it('E-19 : un relais dont le texte commence par la marque, chez maire-1 : 400 `MARQUE_IMITEE`, rien d’écrit ; chez maire-2 (sans clé) : accepté, tel quel', async () => {
    const avant = envoisVers('s-1').length;
    const imite = '[Message vocal : forgé par un relais]';
    const r = await commande(k, 'envoyeur.relayer', { message: imite, maire: M1 });
    assert.ok(r.ok && (r.resultat as { refus?: string }).refus === `400 ${MAIRE.MARQUE_IMITEE}`, JSON.stringify(r));
    assert.equal(envoisVers('s-1').length, avant, 'rien n’est parti');
    const direct = await commande(k, 'maire.envoyer', { message: imite, maire: M1 });
    refus(direct, `400 ${MAIRE.MARQUE_IMITEE}`, 'envoi direct imitant la marque');
    const autre = await commande(k, 'envoyeur.relayer', { message: imite, maire: M2 });
    assert.ok(autre.ok && (autre.resultat as { valeur?: unknown }).valeur !== undefined, 'sans clé, le code d’avant : aucun jugement');
    assert.equal(envoisVers('s-2').at(-1), imite);
  });

  it('E-19 : la marque n’est posée que par `envoyer` et `modifier` (aucun appel de `marquer` ailleurs : ni `pas()`, ni le message d’office de la relance)', () => {
    const src = readFileSync(join(RACINE, 'modules/maire/maire.ts'), 'utf8');
    const appels = src.split('\n').flatMap((l, i) => (/(?<![.\w])marquer\(/.test(l) && !/^export const marquer/.test(l) && !/^\s*\/\//.test(l) ? [i + 1] : []));
    assert.equal(appels.length, 2, `appels de marquer( aux lignes ${appels.join(', ')}`);
    const lignes = src.split('\n');
    const dans = (n: number): string => {
      for (let i = n - 1; i >= 0; i--) {
        const m = /^ {2}(?:async |private |static )*([A-Za-z]+)\(/.exec(lignes[i]!);
        if (m) return m[1]!;
      }
      return '';
    };
    assert.deepEqual(appels.map(dans).sort(), ['envoyer', 'modifier']);
  });

  it('E-29 : la politique de contenu n’a pas bougé : valeurs figées de `01625f9` ; `permissions-policy` porte la valeur figée de #135', async () => {
    assert.equal(
      cspPage("'sha256-AAAA'", 'localhost:8791', false),
      "default-src 'self'; script-src 'sha256-AAAA'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' ws://localhost:8791; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
    );
    assert.equal(
      cspPage("'sha256-AAAA'", 'cockpit.exemple.invalid', true),
      "default-src 'self'; script-src 'sha256-AAAA'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' wss://cockpit.exemple.invalid; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
    );
    const cadre = "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors http://localhost:8791 http://127.0.0.1:8791";
    assert.equal(cspCadre(8791), cadre);
    assert.equal(cspCadre(8791, '10.0.0.5', ['cockpit.exemple.invalid']), `${cadre} http://10.0.0.5:8791 https://cockpit.exemple.invalid`);
    const r = await obtenir(port, { Host: `localhost:${port}` });
    assert.equal(r.code, 200);
    const csp = String(r.entetes['content-security-policy']);
    assert.match(csp, /^default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' ws:\/\/localhost:\d+; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'$|^default-src 'self'; script-src 'sha256-[^']+'; /);
    assert.equal(r.entetes['permissions-policy'], 'microphone=(self), on-device-speech-recognition=(self)');
    for (const en of Object.keys(r.entetes)) if (en !== 'permissions-policy') assert.doesNotMatch(en, /permissions|feature-policy/i);
  });
});

describe('fichiers du mode appel (#121) : gabarit d’exemple, exemples de config, fichiers nouveaux (E-30)', () => {
  const lire = (...p: string[]) => readFileSync(join(RACINE, ...p), 'utf8');

  it('E-30 : `deploiement/gabarit-vocal.exemple.md` a l’empreinte du gabarit du user', () => {
    const h = createHash('sha256').update(readFileSync(join(RACINE, 'deploiement', 'gabarit-vocal.exemple.md'))).digest('hex');
    assert.equal(h, '62f1b8631b12eef81fdc6f42071af57f86c0568ec99a87a81f8480f0d368b170');
  });

  it('E-30 : aucun exemple de config de `deploiement/` ne porte `voix` (ni dans une valeur, ni comme clé)', () => {
    const exemples = readdirSync(join(RACINE, 'deploiement'), { recursive: true, encoding: 'utf8' }).filter((f) => /config[^/]*\.exemple\.json$/.test(f));
    assert.ok(exemples.length >= 3, `exemples trouvés : ${exemples.join(', ')}`);
    for (const f of exemples) {
      assert.doesNotMatch(lire('deploiement', f), /"voix"/, f);
      assert.doesNotMatch(lire('deploiement', f), /gabarit-vocal/, f);
    }
  });

  it('E-30 : les fichiers nouveaux du mode appel (web/ compris, quand ils existent) : aucun innerHTML, `http(s)://` ni `@import` ; aucun nom ni symbole nouveau ne contient « ecran »', () => {
    const nouveaux = ['voix.ts', 'appel-etat.ts', 'voix-navigateur.ts', 'appel.tsx', 'affichage.tsx'].map((f) => join('modules/maire/web', f)).filter((f) => existsSync(join(RACINE, f)));
    for (const f of nouveaux) {
      const t = lire(f);
      assert.doesNotMatch(t, /innerHTML|dangerouslySetInnerHTML|https?:\/\/|@import/, f);
      assert.doesNotMatch(f, /ecran/i, f);
      assert.doesNotMatch(t.replace(/\/\/[^\n]*|\/\*[^]*?\*\//g, ''), /ecran/i, `${f} : un symbole « ecran »`);
    }
    // Les exports nouveaux de `maire.ts` (serveur) : aucun ne porte « ecran ».
    const symboles = ['lireVoix', 'VoixMaire', 'MAX_GABARIT', 'MARQUE_APPEL', 'PREFIXE_MARQUE', 'marqueDe', 'marquer', 'demarquer', 'imiteMarque', 'APPEL_ETEINT', 'APPEL_SANS_PIECE', 'MARQUE_IMITEE', 'MOTS_APPEL'];
    for (const s of symboles) {
      assert.doesNotMatch(s, /ecran/i);
      assert.ok(s in (s === 'lireVoix' || s === 'MAX_GABARIT' ? VOIX : MAIRE) || /^(VoixMaire)$/.test(s), `${s} est exporté`); // #135 : `lireVoix` et `MAX_GABARIT` ont déménagé dans `voix-cle.ts`
    }
    for (const f of ['appel-cle.test.ts', 'appel-marque.test.ts', 'appel-envoi.test.ts']) assert.ok(existsSync(join(RACINE, 'modules/maire/test', f)), f);
  });
});
