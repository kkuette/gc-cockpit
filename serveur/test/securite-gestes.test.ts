// Recette de sécurité des gestes de la barre (gc-cockpit#110, `maire` 0.19.0). Ce fichier est À CÔTÉ de `securite.test.ts` et de
// `securite-liaison.test.ts` (qu'il ne touche pas) : `npm test` borne chaque fichier à 120 s et `securite.test.ts` en prend déjà une centaine.
// Les petits outils ci-dessous sont des copies de ceux de `securite.test.ts` (non exportés là-bas). Le vrai cœur, le vrai module maire (deux
// maires factices sur deux sockets), le faux tmux d'un appel par processus, un faux Gas City. Noms factices seulement.
//   R-G1 refus 409 sans frappe, R-G2 schéma, R-G4 deux Échap, R-G5 deux maires, R-G7 planches, R-G8 journal, R-G9 `touches`,
//   R-G10 la ligne `run-shell` ; R-G3 (jamais C-c) et la garde d'exécution de `run-shell` sont aussi dans modules/maire/test/gestes.test.ts.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { client, lancer, RACINE, preparerModuleHorloge } from './aide.ts';
import * as E from '../../modules/maire/test/fixtures-ecrans.ts';
import { creerFauxGasCity, creerFauxTmux, US, type FauxGasCity, type FauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import { LIGNE_RETOUR } from '../../modules/maire/maire.ts';
import { idClaude, type EvtFile } from '../../modules/maire/file.ts';
import { attendre as attendreModule, monde, TEXTE as TEXTE_MODULE, type MaireMesure } from '../../modules/maire/test/fixtures-envoi.ts';
import type { MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const SESSION: Record<string, string> = { [M1]: 'projet-a.maire-1', [M2]: 'projet-a.maire-2' };
const SID: Record<string, string> = { [M1]: 's-1', [M2]: 's-2' };
const MODELE: Record<string, string> = { [M1]: 'mayor-1', [M2]: 'mayor-2' };
const sujetDe = (base: string, id: string) => `maire.${base}.${id.replace('/', '.')}`;
const ECRITURES = new Set(['send-keys', 'load-buffer', 'paste-buffer']);

type Reponse = Extract<MessageServeur, { t: 'reponse' }>;
type Client = Awaited<ReturnType<typeof client>>;
let numeroCmd = 0;
const commande = async (k: Client, nom: string, args: unknown): Promise<Reponse> => {
  const id = `g${++numeroCmd}`;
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
const brutTmux = (tmux: FauxTmux): string[][] =>
  readFileSync(join(tmux.etat, 'journal'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(US).slice(2));
const sansEgal = (t: string | undefined) => t?.replace(/^=/, '');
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
function maireFactice(tmp: string, tmux: FauxTmux, gc: FauxGasCity, identite: string): Record<string, unknown> {
  const id = identite.split('/')[1]!;
  const base = join(tmp, id);
  const transcripts = join(base, 'projets');
  mkdirSync(join(base, 'crochets'), { recursive: true });
  mkdirSync(transcripts, { recursive: true });
  writeFileSync(join(transcripts, 't.jsonl'), JSON.stringify({ uuid: `t-${id}`, type: 'assistant', timestamp: '2026-11-01T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
  writeFileSync(join(base, 'crochets', `etat-${SID[identite]}.json`), JSON.stringify({ etat: 'travail', transcript: join(transcripts, 't.jsonl') }));
  tmux.session(SESSION[identite]!, { gabarit: MODELE[identite]!, id: SID[identite]! });
  return { id, api: gc.api, city: 'essai', modele: MODELE[identite], tmux: tmux.socket(id), crochets: join(base, 'crochets'), transcripts, historique: join(base, 'historique.jsonl'), sessions: join(base, 'sessions') };
}

describe('gestes de la barre (#110) : refus, deux maires, deux Échap, la ligne `run-shell`', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-gestes-'));
  const etat = join(tmp, 'etat');
  const tmux = creerFauxTmux(tmp);
  const lignes: string[] = [];
  let gc: FauxGasCity;
  let c: Cockpit;
  let k: Client;
  let rendre: () => void;
  let horloge: ReturnType<typeof preparerModuleHorloge>;
  const socket = (m: string) => tmux.socket(m.split('/')[1]!);
  const repere = () => brutTmux(tmux).length;
  const ecritures = (depuis: number) => brutTmux(tmux).slice(depuis).filter((a) => ECRITURES.has(a[1]!));
  const ecran = (m: string, contenu: string) => tmux.ecran(contenu, SESSION[m]);
  const etatDe = (m: string) => dernierEtat(k, sujetDe('etat', m)) as { repos?: boolean; gestes?: string[] } | undefined;
  const vueOuverte = (m: string) => (dernierEtat(k, sujetDe('ecran', m)) as { ouvert?: boolean } | undefined)?.ouvert === true;
  // Le crochet d'état du maire : « travail » (en tour) ou « attente » (au repos) ; on attend que l'état publié le dise.
  const crochet = async (m: string, etatCrochet: 'travail' | 'attente') => {
    const id = m.split('/')[1]!;
    writeFileSync(join(tmp, id, 'crochets', `etat-${SID[m]}.json`), JSON.stringify({ etat: etatCrochet, transcript: join(tmp, id, 'projets', 't.jsonl') }));
    await attendreVrai(() => etatDe(m)?.repos === (etatCrochet === 'attente'), `${m} : repos = ${etatCrochet === 'attente'}`);
  };
  // L'écran du maire et l'état attendu des gestes publiés (d'après le guet, toutes les 2 s).
  const montre = async (m: string, contenu: string, gestes: string[]) => {
    ecran(m, contenu);
    await attendreVrai(() => JSON.stringify(etatDe(m)?.gestes ?? []) === JSON.stringify(gestes), `${m} : gestes ${JSON.stringify(gestes)} (vus ${JSON.stringify(etatDe(m)?.gestes)})`);
  };
  const refus = (r: Reponse, attendu: RegExp, quoi: string) => {
    assert.ok(!r.ok, `${quoi} : accepté (${JSON.stringify(r)})`);
    if (!r.ok) assert.match(r.erreur.message, attendu, quoi);
  };
  const echapPorteur = (a: string[]) => a.includes('Escape');

  before(async () => {
    mkdirSync(etat, { recursive: true });
    mkdirSync(join(tmp, 'home'));
    gc = await creerFauxGasCity({ sessions: { 'mayor-1': { id: 's-1' }, 'mayor-2': { id: 's-2' } }, racine: join(tmp, 'city') });
    horloge = preparerModuleHorloge(tmp);
    rendre = poserEnv(tmux, join(tmp, 'home'));
    const { c: coeur, port } = await lancer({
      config: { modules: ['maire'], projets: [{ id: 'projet-a', maires: [maireFactice(tmp, tmux, gc, M1), maireFactice(tmp, tmux, gc, M2)] }] },
      chemins: [horloge.chemins, join(RACINE, 'modules')],
      etat,
      journal: (l) => lignes.push(l),
    });
    c = coeur;
    k = await client(port);
    for (const id of [M1, M2]) for (const base of ['etat', 'ecran']) k.envoyer({ t: 'abonner', sujet: sujetDe(base, id) });
    await attendreVrai(() => [M1, M2].every((id) => (dernierEtat(k, sujetDe('etat', id)) as { sid?: string } | undefined)?.sid === SID[id]), 'les deux maires ont trouvé leur session');
    tmux.ecran(E.SAISIE);
  });
  after(async () => {
    k?.ws.close();
    await c?.arreter();
    await gc?.ferme();
    rendre?.();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('R-G2 : un nom hors de {fond, retour}, un champ en trop, un champ de touche : schéma refusé, rien tapé (R-G10 d : aucun champ n’atteint la ligne)', async () => {
    const d = repere();
    const mauvais: unknown[] = [
      { nom: 'interrompre', maire: M1 }, { nom: 'C-c', maire: M1 }, { nom: 'x', maire: M1 }, { nom: '', maire: M1 }, { nom: 'Escape', maire: M1 }, { nom: 'C-b', maire: M1 },
      { nom: 7, maire: M1 }, { nom: ['fond'], maire: M1 }, { maire: M1 }, { nom: 'fond', maire: M1, touche: 'Escape' }, { nom: 'retour', maire: M1, run: 'id' },
      { nom: 'retour', maire: M1, delai: 0 }, { nom: 'fond', maire: M1, cible: 'maire-2' }, { nom: 'fond;retour', maire: M1 },
    ];
    for (const args of mauvais) {
      const r = await commande(k, 'geste', args);
      assert.ok(!r.ok && r.erreur.code === 'schema', `${JSON.stringify(args)} : ${JSON.stringify(r).slice(0, 160)}`);
    }
    assert.deepEqual(ecritures(d), [], 'rien tapé');
    assert.ok(!brutTmux(tmux).slice(d).some((a) => a.includes('run-shell')), 'aucun run-shell');
  });

  it('plusieurs maires : sans `maire`, la commande `geste` est refusée (400), une identité inconnue aussi (404), rien tapé', async () => {
    const d = repere();
    refus(await commande(k, 'geste', { nom: 'fond' }), /^400 champ maire requis : plusieurs maires configurés$/, 'sans maire');
    refus(await commande(k, 'geste', { nom: 'fond', maire: 'projet-a/maire-9' }), /^404 maire inconnu$/, 'maire inconnu');
    assert.deepEqual(ecritures(d), []);
  });

  it('R-G9 : `touches` C-b est refusé (schéma), rien tapé (le texte sur forme inconnue : recettes 1, 4 et 5 de securite.test.ts)', async () => {
    const d = repere();
    const r = await commande(k, 'touches', { touche: 'C-b', maire: M1 });
    assert.ok(!r.ok && r.erreur.code === 'schema', JSON.stringify(r));
    assert.deepEqual(ecritures(d), []);
  });

  it('R-G1 : fond sans indication de premier plan, retour en tour, saisie non vide, dialogue, invite : 409, aucun send-keys ni run-shell', async () => {
    const d = repere();
    await crochet(M1, 'travail');
    await montre(M1, E.TOUR_EN_COURS, ['interrompre']);
    refus(await commande(k, 'geste', { nom: 'fond', maire: M1 }), /^409 le maire n’est pas en train d’exécuter une commande au premier plan/, 'fond sans indication');
    refus(await commande(k, 'geste', { nom: 'retour', maire: M1 }), /^409 le maire n’est pas au repos/, 'retour en tour');
    await crochet(M1, 'attente');
    for (const [ecr, motif] of [[E.SAISIE_TEXTE, /^409 la saisie du terminal du maire n’est pas vide/], [E.RETOUR_ARRIERE, /^409 un dialogue est ouvert|^409 /], [E.INVITE, /^409 /]] as [string, RegExp][]) {
      ecran(M1, ecr);
      refus(await commande(k, 'geste', { nom: 'retour', maire: M1 }), motif, `retour sur ${ecr.slice(0, 20)}`);
      refus(await commande(k, 'geste', { nom: 'fond', maire: M1 }), /^409 /, `fond sur ${ecr.slice(0, 20)}`);
    }
    assert.deepEqual(ecritures(d), [], 'aucune frappe');
    assert.ok(!brutTmux(tmux).slice(d).some((a) => a.includes('run-shell')), 'aucun run-shell');
    assert.ok(!lignes.some((l) => /geste : (fond|retour)$/.test(l)), 'un refus n’écrit aucune ligne de journal');
  });

  it('R-G5, OQ-7 : `gestes` publié par maire d’après son propre écran ; `fond` ne tape C-b que chez maire-1 (socket et session), rien chez maire-2', async () => {
    await crochet(M1, 'travail');
    await crochet(M2, 'travail');
    await montre(M2, E.TOUR_EN_COURS, ['interrompre']);
    await montre(M1, E.PREMIER_PLAN, ['interrompre', 'fond']);
    assert.deepEqual(etatDe(M2)?.gestes, ['interrompre'], 'chez maire-2 : aucun fond');
    const d = repere();
    const r = await commande(k, 'geste', { nom: 'fond', maire: M1 });
    assert.ok(r.ok, JSON.stringify(r));
    const frappes = ecritures(d);
    assert.equal(frappes.length, 1, 'une seule frappe');
    assert.deepEqual(frappes[0]!.map(sansEgal), [socket(M1), 'send-keys', '-t', SESSION[M1], 'C-b']);
    assert.equal(ecritures(d).filter((a) => a[0] === socket(M2)).length, 0, 'rien chez maire-2');
    assert.ok(!frappes.flat().includes('Enter'), 'jamais Entrée');
    // R-G8 : une ligne `geste : fond`, préfixée de l'identité, sans écran ni tâche
    const l = lignes.filter((x) => /geste : fond$/.test(x));
    assert.equal(l.length, 1, JSON.stringify(lignes.filter((x) => x.includes('geste'))));
    assert.ok(l[0]!.includes('maire-1'), 'la ligne porte l’identité');
    assert.ok(!lignes.some((x) => x.includes('sleep 300') || x.includes('Réflexion') || x.includes('ctrl+b ctrl+b')), 'le journal ne porte ni écran ni tâche');
  });

  it('R-G10 a, R-G4, R-G5 : `retour` = UNE invocation, exactement LIGNE_RETOUR(cible), deux Échap, aucun Entrée ; un second Échap, de toute origine, est refusé', async () => {
    await crochet(M1, 'attente');
    await montre(M1, E.SAISIE, ['retour']);
    await crochet(M2, 'travail');
    const d = repere();
    const r = await commande(k, 'geste', { nom: 'retour', maire: M1 });
    assert.ok(r.ok, JSON.stringify(r));
    const retours = brutTmux(tmux).slice(d).filter((a) => a.includes('run-shell'));
    assert.equal(retours.length, 1, 'une seule invocation porteuse de run-shell');
    const ligne = LIGNE_RETOUR(SESSION[M1]!); // `execTmux` met `-t <cible>` après le premier mot, comme pour toute commande
    assert.deepEqual(retours[0]!.map((x) => sansEgal(x)), [socket(M1), ligne[0], '-t', SESSION[M1], ...ligne.slice(1)]);
    assert.equal(retours[0]!.filter((x) => x === 'send-keys').length, 2, 'deux send-keys');
    assert.equal(retours[0]!.filter((x) => x === 'Escape').length, 2, 'deux Échap');
    assert.ok(!retours[0]!.some((x) => /^(Enter|C-m|C-j|C-c)$/.test(x)), 'ni Entrée ni autre touche');
    assert.deepEqual(ecritures(d).filter(echapPorteur).map((a) => a[0]), [socket(M1)], 'une seule frappe porteuse d’Échap, chez maire-1');
    assert.ok(lignes.some((l) => /geste : retour$/.test(l) && l.includes('maire-1')), 'journal');
    // Les trois sources d'Échap, aussitôt après : refusées (409), aucun Échap de plus.
    const apres = repere();
    refus(await commande(k, 'geste', { nom: 'retour', maire: M1 }), /^409 /, 'retour puis retour');
    refus(await commande(k, 'interrompre', { maire: M1 }), /^409 /, 'retour puis interrompre');
    refus(await commande(k, 'touches', { touche: 'Escape', maire: M1 }), /^409 /, 'retour puis touches Escape');
    assert.deepEqual(ecritures(apres), [], 'aucun Échap de plus');
    // R-G5 : le délai de maire-1 ne bloque pas maire-2 (en tour : interrompre part)
    ecran(M2, E.TOUR_EN_COURS);
    const d2 = repere();
    const i2 = await commande(k, 'interrompre', { maire: M2 });
    assert.ok(i2.ok, JSON.stringify(i2));
    assert.deepEqual(ecritures(d2).map((a) => [a[0], a.includes('Escape')]), [[socket(M2), true]]);
  });

  it('R-G4 : deux `touches` Escape rapprochés sur un écran de commande non redessiné : le second 409, un seul send-keys', async () => {
    // maire-1 : l'horloge injectée avance de `interruptionMs` (le délai du `retour` est écoulé, l'état « délai écoulé » se lit sur
    // le premier `touches` Escape accepté), puis la paire à la même date figée.
    ecran(M1, E.MODEL);
    await attendreVrai(() => vueOuverte(M1), 'la vue de maire-1 est ouverte');
    horloge.avancer();
    const d = repere();
    const r = await commande(k, 'touches', { touche: 'Escape', maire: M1 });
    assert.ok(r.ok, `le délai d’Échap de maire-1 est écoulé : ${JSON.stringify(r)}`);
    const second = await commande(k, 'touches', { touche: 'Escape', maire: M1 });
    refus(second, /^409 un Échap vient d’être envoyé/, 'second touches Escape');
    assert.equal(ecritures(d).filter(echapPorteur).length, 1, 'un seul send-keys porteur d’Échap');
  });

  // #109 (« Reprendre » et « Modifier » sur la bulle, plan §2.11, REQ-014) : aucune commande nouvelle. Les deux commandes existantes jugent l'identifiant
  // par un motif fermé, puis contre la file de Claude Code ; un identifiant forgé ne tape rien, chez aucun maire.
  it('R-G11 (#109) : `annuler_claude` et `modifier_claude` avec un identifiant forgé (hors motif : schéma ; inconnu : 404) ne tapent rien, chez aucun des deux maires', async () => {
    const d = repere();
    const hors = ['', 'c1-0123abcd;kill-server', 'c1-0123ABCD', 'c1-0123abc', "c1-0123abcd'", 'C-c', 'Escape', '../../x', 'c-1-0123abcd', ' c1-0123abcd', 5, null, ['c1-0123abcd']];
    for (const nom of ['annuler_claude', 'modifier_claude']) {
      for (const id of hors) {
        const r = await commande(k, nom, { maire: M1, id });
        assert.ok(!r.ok && r.erreur.code === 'schema', `${nom} ${JSON.stringify(id)} : ${JSON.stringify(r).slice(0, 160)}`);
      }
      for (const m of [M1, M2]) refus(await commande(k, nom, { maire: m, id: 'c1-0123abcd' }), /^404 élément de la file introuvable/, `${nom} sur ${m}, élément inconnu`);
      const r = await commande(k, nom, { maire: M1, id: 'c1-0123abcd', touche: 'C-c' });
      assert.ok(!r.ok && r.erreur.code === 'schema', `${nom} : champ en trop`);
    }
    assert.deepEqual(ecritures(d), [], 'rien tapé, rien collé');
  });

  it('R-G7 : aucun module autre que `maire` ne nomme la commande `geste`, `touches` ni `interrompre` (une planche n’emprunte que envoyer, repondre, approuver)', () => {
    const racine = join(import.meta.dirname, '..', '..', 'modules');
    const sources = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) => {
        const p = join(d, e.name);
        if (e.isDirectory()) return e.name === 'test' || e.name === 'node_modules' ? [] : sources(p);
        return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
      });
    const vus: string[] = [];
    for (const m of readdirSync(racine).filter((n) => n !== 'maire' && statSync(join(racine, n)).isDirectory())) {
      for (const f of sources(join(racine, m))) {
        const t = readFileSync(f, 'utf8');
        for (const nom of ['maire.geste', 'maire.touches', 'maire.interrompre']) if (t.includes(nom)) vus.push(`${f} : ${nom}`);
      }
    }
    assert.deepEqual(vus, []);
  });
});

// « Reprendre » et « Modifier » sur la bulle (gc-cockpit#109, plan §2.11, REQ-014, OQ-010). Le vrai module à tmux programmable (`MaireMesure`) : la
// file de Claude Code est rejouée d'événements écrits par l'essai ; ce que `annuler_claude` et `modifier_claude` tapent est jugé sur les appels tmux.
describe('Reprendre et Modifier (#109) : touches fixes seulement, gardes de #105 intactes', () => {
  const S1 = 'a1b2c3d4';
  const interne = (m: MaireMesure) => m as unknown as { noterEvt: (e: Omit<EvtFile, 'i'>) => void; nEvt: number };
  const touches = (m: MaireMesure, depuis: number): string[] => m.appels.slice(depuis).filter((a) => a[0] === 'send-keys').map((a) => a[a.length - 1]!);
  const enFile = async () => {
    const { m } = await monde({ cfg: { envoi: 'tmux' } });
    m.calmeMs = 1e9;
    m.preuveMs = 40;
    m.graceMs = 5;
    await m.envoyer(TEXTE_MODULE, [], S1);
    await attendreModule(() => (m.etat().livraisons as { etat: string }[] | undefined)?.[0]?.etat === 'livre', 'issue livre');
    interne(m).noterEvt({ ts: Date.now(), op: 'enqueue', texte: TEXTE_MODULE });
    const p = (m.etat().positions as { id: string; ou: string; element?: string }[] | undefined)?.[0];
    assert.deepEqual([p?.id, p?.ou, p?.element], [S1, 'en file', idClaude(interne(m).nEvt, TEXTE_MODULE)]);
    return { m, element: p!.element!, avant: m.appels.length };
  };

  it('R-G12 : seules `Up`, `C-u` et `BSpace` (et `Escape` pour interrompre) sont tapées ; jamais `C-c`, jamais un texte venu de la page (`send-keys -l`, `load-buffer`, `paste-buffer`)', async () => {
    for (const geste of ['annulerClaude', 'modifierClaude'] as const) {
      const { m, element, avant } = await enFile();
      await assert.rejects(m[geste](element), /^Error: 502 état inconnu/, geste); // pas de reprise dans le transcript : la garde « élément connu » est passée
      const frappees = touches(m, avant);
      assert.ok(frappees.includes('Up'), `${geste} : Up`);
      for (const t of frappees) assert.ok(['Up', 'C-u', 'BSpace', 'Escape'].includes(t), `${geste} : touche inattendue ${t}`);
      assert.ok(!m.appels.slice(avant).some((a) => a[0] === 'paste-buffer' || a[0] === 'load-buffer' || a.includes('-l')), `${geste} : aucun texte tapé ni collé`);
      assert.equal(frappees.filter((t) => t === 'Escape').length <= 1, true, `${geste} : jamais deux Échap`);
    }
  });

  it('R-G13 : un message pris entre l’affichage et le clic : 409, rien n’est tapé ; un élément inconnu : 404, rien n’est tapé', async () => {
    for (const geste of ['annulerClaude', 'modifierClaude'] as const) {
      const { m, element, avant } = await enFile();
      interne(m).noterEvt({ ts: Date.now(), op: 'dequeue', texte: '' });
      await assert.rejects(m[geste](element), /^Error: 409 déjà remis au maire/, geste);
      assert.deepEqual(touches(m, avant), [], `${geste} : aucune touche`);
      await assert.rejects(m[geste]('c99-deadbeef'), /^Error: 404/, `${geste} : élément inconnu`);
      assert.deepEqual(touches(m, avant), [], `${geste} : aucune touche`);
    }
  });
});
