// Recette 12 de sécurité (gc-cockpit#93, EX-008, BR-012, AC-002), hors de `securite.test.ts` (que `npm test` borne à 120 s par
// fichier et qui pèse déjà plus de 2 000 lignes). Le VRAI cœur, le vrai module maire
// (deux maires factices sur UN MÊME socket tmux), le faux tmux d'un appel par processus et un faux Gas City. Jamais un vrai tmux,
// jamais un vrai maire. Noms et textes factices.
// Aides copiées de `securite.test.ts` (d'où la recette sort) : seulement ce que la recette emploie.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { client, lancer } from './aide.ts';
import * as E from '../../modules/maire/test/fixtures-ecrans.ts';
import { creerFauxGasCity, creerFauxTmux, US, type FauxGasCity, type FauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import type { MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const SESSION: Record<string, string> = { [M1]: 'projet-a.maire-1', [M2]: 'projet-a.maire-2' };
const SID: Record<string, string> = { [M1]: 's-1', [M2]: 's-2' };
const MODELE: Record<string, string> = { [M1]: 'mayor-1', [M2]: 'mayor-2' };
const sujetDe = (base: string, id: string) => `maire.${base}.${id.replace('/', '.')}`;

type Reponse = Extract<MessageServeur, { t: 'reponse' }>;
type Client = Awaited<ReturnType<typeof client>>;
let numeroCmd = 0;
const commande = async (k: Client, nom: string, args: unknown): Promise<Reponse> => {
  const id = `m${++numeroCmd}`;
  k.envoyer({ t: 'commande', id, nom: `maire.${nom}`, args });
  return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 10_000)) as Reponse;
};
const attendreVrai = async (ok: () => boolean, quoi: string, ms = 12_000): Promise<void> => {
  for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
};
const dernierEtat = (k: Client, sujet: string): unknown => {
  const r = [...k.recus].reverse().find((x) => x.t === 'etat' && x.sujet === sujet);
  return r?.t === 'etat' ? r.valeur : undefined;
};
// Le journal brut du faux tmux : [socket, commande, ...args] pour chaque appel, dans l'ordre.
const brutTmux = (tmux: FauxTmux): string[][] =>
  readFileSync(join(tmux.etat, 'journal'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(US).slice(2));
// Variables d'environnement d'un essai : le faux tmux en tête du PATH, `HOME` à part, aucune variable XDG (le processus du module
// les hérite au moment où le cœur le lance).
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
// Un maire factice : sa config (gabarit, socket et dossiers à lui) et ses fichiers d'état (crochet « travail », transcript d'une ligne).
function maireFactice(tmp: string, tmux: FauxTmux, gc: FauxGasCity, identite: string, socket: string): Record<string, unknown> {
  const id = identite.split('/')[1]!;
  const base = join(tmp, id);
  const transcripts = join(base, 'projets');
  mkdirSync(join(base, 'crochets'), { recursive: true });
  mkdirSync(transcripts, { recursive: true });
  const transcript = join(transcripts, 't.jsonl');
  writeFileSync(transcript, JSON.stringify({ uuid: `t-${id}`, type: 'assistant', timestamp: '2026-11-01T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
  writeFileSync(join(base, 'crochets', `etat-${SID[identite]}.json`), JSON.stringify({ etat: 'travail', transcript }));
  tmux.session(SESSION[identite]!, { gabarit: MODELE[identite]!, id: SID[identite]! });
  return {
    id,
    api: gc.api,
    city: 'essai',
    modele: MODELE[identite],
    tmux: socket,
    crochets: join(base, 'crochets'),
    transcripts,
    historique: join(base, 'historique.jsonl'),
    sessions: join(base, 'sessions'),
  };
}

// Recette 12 (EX-008, BR-012, AC-002) de bout en bout : deux maires d'un MÊME socket tmux, deux `envoyer` simultanés par deux clients.
describe('plusieurs maires (#93) : recette 12, deux envois simultanés sur un même socket', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-tampons-'));
  const tmux = creerFauxTmux(tmp);
  let gc: FauxGasCity;
  let c: Cockpit;
  let ka: Client;
  let kb: Client;
  let rendre: () => void;
  const partage = tmux.socket('partage');
  const repere = () => brutTmux(tmux).length;
  const depuis = (d: number, cmd: string) => brutTmux(tmux).slice(d).filter((a) => a[1] === cmd);
  before(async () => {
    mkdirSync(join(tmp, 'home'));
    gc = await creerFauxGasCity({ sessions: { 'mayor-1': { id: 's-1' }, 'mayor-2': { id: 's-2' } }, racine: join(tmp, 'city') });
    rendre = poserEnv(tmux, join(tmp, 'home'));
    const m = (id: string) => maireFactice(tmp, tmux, gc, id, partage);
    const { c: coeur, port } = await lancer({ config: { modules: ['maire'], projets: [{ id: 'projet-a', maires: [m(M1), m(M2)] }] }, etat: join(tmp, 'etat') });
    c = coeur;
    ka = await client(port);
    kb = await client(port);
    for (const id of [M1, M2]) ka.envoyer({ t: 'abonner', sujet: sujetDe('etat', id) });
    await attendreVrai(() => [M1, M2].every((id) => (dernierEtat(ka, sujetDe('etat', id)) as { sid?: string } | undefined)?.sid === SID[id]), 'les deux maires ont trouvé leur session');
    tmux.vider(); // repart de zéro : le journal du chargement ne compte pas
    tmux.session(SESSION[M1]!, { gabarit: MODELE[M1]!, id: SID[M1]! });
    tmux.session(SESSION[M2]!, { gabarit: MODELE[M2]!, id: SID[M2]! });
    tmux.ecran(E.ENQUETE); // la ligne d'enquête à l'écran : `envoyer` colle dans tmux (taper)
  });
  after(async () => {
    ka?.ws.close();
    kb?.ws.close();
    await c?.arreter();
    await gc?.ferme();
    rendre?.();
    rmSync(tmp, { recursive: true, force: true });
  });
  afterEach(() => tmux.relacherTout());

  it('chaque terminal ne reçoit que son texte, deux noms de tampon distincts (à l’étiquette de leur maire), aucun tampon ne reste', async () => {
    // La barrière `tenir(partage)` tient ouverts les `load-buffer` du socket partagé (et d'eux seuls) : on attend que les deux
    // soient au journal et qu'aucun `paste-buffer` ne soit parti, puis on relâche ; aucune latence réglée.
    const relacher = tmux.tenir(partage);
    const d = repere();
    const envois = Promise.all([commande(ka, 'envoyer', { maire: M1, message: 'message pour le maire un' }), commande(kb, 'envoyer', { maire: M2, message: 'message pour le maire deux' })]);
    try {
      await attendreVrai(() => depuis(d, 'load-buffer').length >= 2 && depuis(d, 'paste-buffer').length === 0, 'les deux load-buffer retenus par la barrière, avant tout collage');
    } finally {
      relacher();
    }
    const [a, b] = await envois;
    assert.ok(a.ok, `envoi vers maire-1 : ${JSON.stringify(a)}`);
    assert.ok(b.ok, `envoi vers maire-2 : ${JSON.stringify(b)}`);
    assert.deepEqual(tmux.recu(SESSION[M1]!), ['message pour le maire un'], 'le terminal de maire-1 ne reçoit que son texte');
    assert.deepEqual(tmux.recu(SESSION[M2]!), ['message pour le maire deux'], 'le terminal de maire-2 ne reçoit que son texte');
    const charges = depuis(d, 'load-buffer');
    assert.equal(charges.length, 2);
    assert.ok(charges.every((x) => x[0] === partage), 'les deux chargements passent par le même socket');
    const noms = charges.map((x) => x[x.indexOf('-b') + 1]!);
    assert.equal(new Set(noms).size, 2, `deux noms de tampon distincts, vu : ${noms.join(', ')}`);
    assert.ok(noms.some((n) => /^cockpit-\d+-projet-a\.maire-1-\d+$/.test(n)) && noms.some((n) => /^cockpit-\d+-projet-a\.maire-2-\d+$/.test(n)), `noms : ${noms.join(', ')}`);
    assert.deepEqual(tmux.tampons(), [], 'aucun tampon ne reste (paste-buffer -d)');
  });
});
