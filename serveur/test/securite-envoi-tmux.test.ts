// Recette de sécurité de l'envoi par tmux d'abord (gc-cockpit#109, `maire` 0.20.0 ; plan §3, WI-3). Ce fichier est À CÔTÉ de `securite.test.ts`
// (proche de la borne de 120 s par fichier de `npm test`), de `securite-liaison.test.ts` et de `securite-gestes.test.ts`, qu'il ne touche pas.
// Deux étages, tous deux factices (noms `projet-a`, `maire-1`, jamais une session vivante) :
//   1. le VRAI cœur, le vrai module maire (deux maires sur UN MÊME serveur tmux factice), le faux tmux de `creerFauxTmux` (pannes réglables,
//      barrières `FauxTmux.tenir`) et un faux Gas City qui enregistre chaque `submit` : T-B1, T-B2, T-G1, T-G2, T-T1, T-J1, T-V1, T-K1 ;
//   2. le vrai module sans le cœur, à tmux factice programmable (`MaireMesure`, qui remplace `execTmux`) pour ce qu'un faux tmux en script ne
//      sait pas jouer (changer de cible entre deux appels, lire la région avant et après le lancement, montrer à l'écran un texte étranger) :
//      T-B3, T-B4, T-G3, T-C1, T-C2.
// Rien n'est retiré ni assoupli : un refus qui passe à 200 est une régression.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { client, lancer } from './aide.ts';
import * as E from '../../modules/maire/test/fixtures-ecrans.ts';
import { attendre as attendreModule, monde, TEXTE as TEXTE_MODULE } from '../../modules/maire/test/fixtures-envoi.ts';
import { creerFauxGasCity, creerFauxTmux, US, type FauxGasCity, type FauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import { RE_LIGNE_MESURE_109 } from '../../modules/maire/test/reference-93.ts';
import type { MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const SESSION: Record<string, string> = { [M1]: 'projet-a.maire-1', [M2]: 'projet-a.maire-2' };
const SID: Record<string, string> = { [M1]: 's-1', [M2]: 's-2' };
const MODELE: Record<string, string> = { [M1]: 'mayor-1', [M2]: 'mayor-2' };
const sujetDe = (base: string, id: string) => `maire.${base}.${id.replace('/', '.')}`;
const TEXTE_1 = 'bonjour de maire-1, message secret 4711';
const TEXTE_2 = 'bonjour de maire-2, autre message secret 4712';
const MARQUEUR = 'MARQUEUR-ECRAN-DE-MAIRE-1';
const REFUS_DIALOGUE = 'un dialogue est ouvert à l’écran du maire : réponds-y dans le terminal d’abord (rien n’est tapé)';

type Reponse = Extract<MessageServeur, { t: 'reponse' }>;
type Client = Awaited<ReturnType<typeof client>>;
let numeroCmd = 0;
const commande = async (k: Client, nom: string, args: unknown): Promise<Reponse> => {
  const id = `e${++numeroCmd}`;
  k.envoyer({ t: 'commande', id, nom: `maire.${nom}`, args });
  return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 20_000)) as Reponse;
};
const attendreVrai = async (ok: () => boolean, quoi: string, ms = 15_000): Promise<void> => {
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
    .map((l) => l.split(US).slice(2)); // [socket, commande, ...args]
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
function maireFactice(tmp: string, tmux: FauxTmux, gc: FauxGasCity, identite: string, socket: string, envoi?: 'tmux' | 'gascity'): Record<string, unknown> {
  const id = identite.split('/')[1]!;
  const base = join(tmp, id);
  const transcripts = join(base, 'projets');
  mkdirSync(join(base, 'crochets'), { recursive: true });
  mkdirSync(transcripts, { recursive: true });
  writeFileSync(join(transcripts, 't.jsonl'), JSON.stringify({ uuid: `t-${id}`, type: 'assistant', timestamp: '2026-11-01T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
  writeFileSync(join(base, 'crochets', `etat-${SID[identite]}.json`), JSON.stringify({ etat: 'attente', transcript: join(transcripts, 't.jsonl') }));
  tmux.session(SESSION[identite]!, { gabarit: MODELE[identite]!, id: SID[identite]! });
  return { id, api: gc.api, city: 'essai', modele: MODELE[identite], tmux: socket, crochets: join(base, 'crochets'), transcripts, historique: join(base, 'historique.jsonl'), sessions: join(base, 'sessions'), ...(envoi ? { envoi } : {}) };
}

// ── Étage 1 : le vrai cœur, deux maires sur un même serveur tmux factice ─────────────────────────────────────────────────────────
// Sert deux fois : la clé par défaut (tmux d'abord) et `envoi: "gascity"` (les propriétés de garde valent pour les deux voies).
const REFUS_PAR_CLE: Record<string, Record<string, string>> = {};

for (const cle of ['tmux', 'gascity'] as const) {
  describe(`envoi par tmux d'abord (#109), vrai cœur, deux maires sur un même tmux factice — clé ${cle === 'tmux' ? 'par défaut (tmux)' : '`gascity`'}`, () => {
    const tmp = mkdtempSync(join(tmpdir(), `gc-cockpit-envoi-tmux-${cle}-`));
    const tmux = creerFauxTmux(tmp);
    const lignes: string[] = [];
    const SOCKET = tmux.socket('partage'); // UN serveur tmux pour les deux maires
    let gc: FauxGasCity;
    let c: Cockpit;
    let k: Client;
    let rendre: () => void;
    let n = 0;
    const suivi = () => (0xa1b2c300 + ++n).toString(16); // huit chiffres hexadécimaux, jamais deux fois le même
    const ecritures = (depuis: number) => brutTmux(tmux).slice(depuis).filter((a) => ['send-keys', 'load-buffer', 'paste-buffer'].includes(a[1]!));
    const repere = () => brutTmux(tmux).length;
    const depuis = (d: number, cmd: string) => brutTmux(tmux).slice(d).filter((a) => a[1] === cmd);
    const livraisonsDe = (m: string) => (dernierEtat(k, sujetDe('etat', m)) as { livraisons?: { id: string; etat: string; erreur?: string }[] } | undefined)?.livraisons;
    const envoyer = (m: string, message: string, s = suivi()) => commande(k, 'envoyer', { maire: m, message, suivi: s });
    // « remis » n'est qu'un accusé : un envoi mis en file le reçoit avant tout geste. Un envoi est fini à son refus (le rejet suit tous ses appels tmux),
    // à son issue publiée ou à sa position « issue inconnue » : régler le faux ou juger son journal avant cela court contre un geste encore en vol (#129).
    const positionDe = (m: string, s: string) => (dernierEtat(k, sujetDe('etat', m)) as { positions?: { id: string; ou: string }[] } | undefined)?.positions?.find((p) => p.id === s)?.ou;
    const fini = async (m: string, s: string, r: Reponse) => {
      if (r.ok) await attendreVrai(() => livraisonsDe(m)?.some((l) => l.id === s) === true || positionDe(m, s) === 'issue inconnue', `fin de l’envoi ${s}`);
    };
    const refus = (r: Reponse, attendu: RegExp, quoi: string) => {
      assert.ok(!r.ok, `${quoi} : accepté (${JSON.stringify(r).slice(0, 200)})`);
      if (!r.ok) assert.match(r.erreur.message, attendu, quoi);
    };
    const nbSubmit = () => gc.soumis.length;

    before(async () => {
      mkdirSync(join(tmp, 'etat'), { recursive: true });
      mkdirSync(join(tmp, 'home'));
      tmux.lenteur(0.02);
      gc = await creerFauxGasCity({ sessions: { 'mayor-1': { id: 's-1' }, 'mayor-2': { id: 's-2' } }, racine: join(tmp, 'city') });
      rendre = poserEnv(tmux, join(tmp, 'home'));
      const { c: coeur, port } = await lancer({
        config: { modules: ['maire'], projets: [{ id: 'projet-a', maires: [maireFactice(tmp, tmux, gc, M1, SOCKET, cle), maireFactice(tmp, tmux, gc, M2, SOCKET, cle)] }] },
        etat: join(tmp, 'etat'),
        journal: (l) => lignes.push(l),
      });
      c = coeur;
      k = await client(port);
      for (const id of [M1, M2]) k.envoyer({ t: 'abonner', sujet: sujetDe('etat', id) });
      await attendreVrai(() => [M1, M2].every((id) => (dernierEtat(k, sujetDe('etat', id)) as { sid?: string } | undefined)?.sid === SID[id]), 'les deux maires ont trouvé leur session');
    });
    afterEach(() => {
      tmux.relacherTout();
      tmux.echecs();
      tmux.sansCollage(false);
      tmux.muetApresEntree(false);
      tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
      gc.reglage.pending = null;
      // un texte laissé dans la saisie par un refus (collage non vu) ne doit pas faire « saisie occupée » chez le test suivant
      for (const d of ['collage', 'entree']) {
        rmSync(join(tmux.etat, d), { recursive: true, force: true });
        mkdirSync(join(tmux.etat, d));
      }
    });
    after(async () => {
      k?.ws.close();
      await c?.arreter();
      await gc?.ferme();
      rendre?.();
      rmSync(tmp, { recursive: true, force: true });
    });

    it('nominal : « remis », puis « livre » ; sous tmux d’abord aucun submit, un seul paste-buffer, Entrée seule ; sous `gascity` un seul submit et aucun tampon', async () => {
      tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
      const d = repere();
      const avant = nbSubmit();
      const s = suivi();
      const r = await envoyer(M1, TEXTE_1, s);
      assert.ok(r.ok, JSON.stringify(r));
      assert.deepEqual((r as { resultat?: unknown }).resultat, { status: 'remis', id: s });
      await attendreVrai(() => livraisonsDe(M1)?.some((l) => l.id === s && l.etat === 'livre') === true, 'issue « livre »');
      if (cle === 'tmux') {
        assert.equal(nbSubmit(), avant, 'aucun submit');
        assert.equal(depuis(d, 'paste-buffer').length, 1);
        assert.equal(depuis(d, 'load-buffer').length, 1);
      } else {
        assert.equal(nbSubmit(), avant + 1, 'un submit');
        assert.equal(depuis(d, 'paste-buffer').length, 0);
        assert.equal(depuis(d, 'load-buffer').length, 0);
      }
      assert.deepEqual(tmux.tampons(), [], 'aucun tampon ne reste');
    });

    it('T-G1 : refus 409 devant l’autorisation en attente, le dialogue, l’écran de commande ; rien de collé, rien de tapé ; mêmes textes sous les deux clés', async () => {
      const refusDe: Record<string, string> = {};
      const jouer = async (nom: string, ecran: string, attendu: RegExp) => {
        tmux.ecran(ecran);
        await new Promise((r) => setTimeout(r, 50));
        const d = repere();
        const avant = nbSubmit();
        const sj = suivi();
        const r = await envoyer(M1, TEXTE_1, sj);
        if (r.ok) await attendreVrai(() => livraisonsDe(M1)?.some((l) => l.id === sj) === true, `${nom} : l’issue de l’envoi accepté`); // la voie d'avant : Gas City décide
        if (cle === 'tmux') {
          refus(r, attendu, nom);
          assert.deepEqual(ecritures(d), [], `${nom} : rien n’est tapé ni collé`);
          assert.equal(nbSubmit(), avant, `${nom} : aucun repli`);
        }
        refusDe[nom] = r.ok ? 'accepté' : r.erreur.message;
      };
      // Autorisation en attente : Gas City la dit à la lecture de `/pending`, la voie tmux la juge avant tout collage.
      // Le module lit `/pending` à la connexion de son flux : on coupe le flux pour la lui faire relire.
      gc.reglage.pending = { request_id: 'r1', kind: 'approval', prompt: 'Lancer ?', options: ['Yes', 'No'] };
      gc.coupeFlux();
      await attendreVrai(() => (dernierEtat(k, sujetDe('etat', M1)) as { pending?: unknown } | undefined)?.pending != null, 'l’autorisation est publiée');
      await jouer('autorisation', E.SAISIE, /^409 une autorisation attend ta réponse/);
      gc.reglage.pending = null;
      gc.coupeFlux();
      await attendreVrai(() => (dernierEtat(k, sujetDe('etat', M1)) as { pending?: unknown } | undefined)?.pending == null, 'l’autorisation est retirée');
      await jouer('dialogue', E.RETOUR_ARRIERE, new RegExp(`^409 ${REFUS_DIALOGUE.replace(/[().]/g, '\\$&')}$`));
      await jouer('écran de commande', E.MODEL, new RegExp(`^409 ${REFUS_DIALOGUE.replace(/[().]/g, '\\$&')}$`));
      REFUS_PAR_CLE[cle] = refusDe;
    });

    it('T-G1 : au plus MAX_EN_ATTENTE envois en attente ; le suivant reçoit 409 avant « remis », rien n’est collé ni soumis pour lui', async () => {
      tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
      if (cle === 'tmux') tmux.tenir(SOCKET);
      else gc.reglage.retenirSubmit = true;
      const d = repere();
      const avant = nbSubmit();
      const ids = Array.from({ length: 5 }, () => suivi());
      const reponses: Reponse[] = [];
      const en_vol = ids.map((s, i) => commande(k, 'envoyer', { maire: M1, message: `message ${i} 4711`, suivi: s }).then((r) => void reponses.push(r)));
      await attendreVrai(() => reponses.some((r) => !r.ok), 'un envoi de trop est refusé tout de suite');
      const refuses = reponses.filter((r) => !r.ok);
      assert.ok(refuses.length >= 1);
      for (const r of refuses) if (!r.ok) assert.match(r.erreur.message, /^409 /, `refus 409 : ${r.erreur.message}`);
      tmux.relacherTout();
      gc.relacher();
      await Promise.all(en_vol);
      // « remis » n'est que l'accusé : on attend les issues de tous les envois acceptés avant de compter (et avant le test suivant)
      const acceptesIds = reponses.flatMap((r) => (r.ok ? [(r.resultat as { id: string }).id] : []));
      await attendreVrai(() => acceptesIds.every((id) => livraisonsDe(M1)?.some((l) => l.id === id)), 'les issues de tous les envois acceptés');
      const acceptes = acceptesIds.length;
      assert.ok(acceptes <= 4, `au plus un qui part et trois en attente : ${acceptes}`);
      assert.equal(acceptes + refuses.length, 5);
      if (cle === 'tmux') assert.equal(depuis(d, 'paste-buffer').length, acceptes, 'un collage par envoi accepté, aucun pour les refusés');
      else assert.equal(nbSubmit() - avant, acceptes, JSON.stringify([gc.soumis.slice(avant).map((s) => (s.corps as { message?: string }).message), refuses.map((r) => (r.ok ? '' : r.erreur.message))]));
    });

    it('T-V1 : voies inchangées — sans `suivi`, commande « ! » et « / » : Gas City comme sous la clé `gascity`, ni load-buffer ni paste-buffer', async () => {
      tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
      const d = repere();
      const avant = nbSubmit();
      assert.ok((await commande(k, 'envoyer', { maire: M2, message: 'sans suivi 4713' })).ok);
      assert.ok((await envoyer(M2, '!git log --oneline -3')).ok, 'commande « ! » avec suivi');
      assert.ok((await envoyer(M2, '/help')).ok, 'commande « / » avec suivi');
      await attendreVrai(() => nbSubmit() - avant === 3, 'trois submit chez Gas City');
      assert.deepEqual(gc.soumis.slice(avant).map((s) => (s.corps as { message?: string }).message), ['sans suivi 4713', '!git log --oneline -3', '/help']);
      assert.equal(depuis(d, 'load-buffer').length, 0);
      assert.equal(depuis(d, 'paste-buffer').length, 0);
    });

    if (cle === 'tmux') {
      it('T-B1 : paste-buffer en erreur, collage non vu, capture illisible après Entrée — exactement un paste-buffer, ZÉRO submit ; jamais deux fois', async () => {
        const cas: [string, () => void, RegExp | null][] = [
          ['paste-buffer en erreur', () => tmux.echecs('paste-buffer'), /^502 collage incertain/],
          ['collage non vu', () => tmux.sansCollage(true), /^502 collage non vu/],
          ['capture illisible après Entrée', () => tmux.muetApresEntree(true), null], // « remis » a été donné : l'issue devient « inconnue », jamais un renvoi
        ];
        for (const [nom, preparer, texteRefus] of cas) {
          tmux.relacherTout();
          tmux.echecs();
          tmux.sansCollage(false);
          tmux.muetApresEntree(false);
          tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
          for (const dossier of ['collage', 'entree']) {
            rmSync(join(tmux.etat, dossier), { recursive: true, force: true });
            mkdirSync(join(tmux.etat, dossier));
          }
          preparer();
          const d = repere();
          const avant = nbSubmit();
          const s = suivi();
          const r = await envoyer(M1, TEXTE_1, s);
          if (texteRefus) refus(r, texteRefus, nom);
          else assert.ok(r.ok, `${nom} : ${JSON.stringify(r)}`);
          await fini(M1, s, r);
          assert.equal(depuis(d, 'paste-buffer').length, 1, `${nom} : exactement un paste-buffer`);
          assert.equal(nbSubmit(), avant, `${nom} : zéro submit (jamais de repli après frappe)`);
          assert.ok(depuis(d, 'send-keys').length <= 1, `${nom} : au plus une Entrée`);
          if (!texteRefus) {
            // le message est peut-être parti : un second envoi du même `suivi` est refusé, et la livraison n'est ni « livre » ni « echec »
            refus(await envoyer(M1, TEXTE_1, s), /^409 cet envoi est déjà parti/, `${nom} : second envoi du même suivi`);
            assert.ok(!(livraisonsDe(M1) ?? []).some((l) => l.id === s), `${nom} : aucune issue affirmée`);
            assert.equal(depuis(d, 'paste-buffer').length, 1, `${nom} : toujours un seul paste-buffer`);
          }
        }
      });

      it('T-B2 : le repli sur Gas City n’a lieu qu’avant toute frappe — forme hors liste, load-buffer en échec, saisie occupée, écran inconnu : un submit, ni paste-buffer ni send-keys', async () => {
        const cas: [string, () => void, string][] = [
          ['forme hors liste (deux lignes)', () => tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`), 'ligne un\nligne deux'],
          ['load-buffer en échec', () => tmux.echecs('load-buffer'), TEXTE_1],
          ['saisie occupée', () => tmux.ecran(E.SAISIE_TEXTE), TEXTE_1],
          ['écran inconnu (aucune zone de saisie)', () => tmux.ecran('un écran sans filets\nni zone de saisie'), TEXTE_1],
        ];
        for (const [nom, preparer, texte] of cas) {
          tmux.echecs();
          tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
          preparer();
          await new Promise((ok) => setTimeout(ok, 50));
          const d = repere();
          const avant = nbSubmit();
          const s = suivi();
          const r = await envoyer(M1, texte, s);
          assert.ok(r.ok, `${nom} : ${JSON.stringify(r)}`);
          await attendreVrai(() => livraisonsDe(M1)?.some((l) => l.id === s && l.etat === 'livre') === true, `${nom} : issue « livre »`);
          assert.equal(nbSubmit() - avant, 1, `${nom} : un submit`);
          assert.equal(depuis(d, 'paste-buffer').length, 0, `${nom} : aucun paste-buffer`);
          assert.equal(depuis(d, 'send-keys').length, 0, `${nom} : aucune touche`);
        }
      });

      it('T-T1 : le tampon ne reste jamais — après load-buffer en échec, paste-buffer refusé, collage non vu, issue inconnue : aucun tampon', async () => {
        for (const preparer of [() => tmux.echecs('load-buffer'), () => tmux.echecs('paste-buffer'), () => tmux.sansCollage(true), () => tmux.muetApresEntree(true)]) {
          tmux.echecs();
          tmux.sansCollage(false);
          tmux.muetApresEntree(false);
          tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
          preparer();
          const s = suivi();
          await fini(M1, s, await envoyer(M1, TEXTE_1, s));
          assert.deepEqual(tmux.tampons(), [], 'aucun tampon ne reste');
        }
      });

      // Les deux maires partagent un serveur tmux : le chevauchement des deux `load-buffer` est tenu par la barrière du faux
      // (`FauxTmux.tenir(SOCKET)`), pas par un délai. Les lignes `load-buffer` sont écrites au journal avant la barrière : on attend
      // qu'elles y soient toutes les deux et qu'aucun `paste-buffer` ne soit encore parti, puis on relâche. `finally` relâche aussi
      // en cas d'échec de l'attente ; `afterEach` garde `relacherTout`.
      it('T-G2 : deux maires envoient en même temps sur le même serveur tmux — chaque tampon porte l’identité de son maire, chaque paste-buffer et chaque Entrée visent la session de son maire', async () => {
        tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
        const dejaRecus = { [M1]: tmux.recu(SESSION[M1]!).length, [M2]: tmux.recu(SESSION[M2]!).length };
        const [s1, s2] = [suivi(), suivi()];
        const relacher = tmux.tenir(SOCKET);
        const d = repere();
        const envois = Promise.all([envoyer(M1, TEXTE_1, s1), envoyer(M2, TEXTE_2, s2)]);
        try {
          await attendreVrai(() => depuis(d, 'load-buffer').length >= 2 && depuis(d, 'paste-buffer').length === 0, 'les deux load-buffer retenus par la barrière, avant tout collage');
        } finally {
          relacher();
        }
        const [a, b] = await envois;
        const l = depuis(d, 'load-buffer').map((x) => x[x.indexOf('-b') + 1]!);
        assert.equal(l.length, 2);
        assert.equal(new Set(l).size, 2, 'deux tampons distincts, aucun partagé');
        assert.ok(l.some((x) => x.includes('projet-a.maire-1')) && l.some((x) => x.includes('projet-a.maire-2')), `l’identité est dans le nom du tampon : ${l.join(', ')}`);
        assert.ok(a.ok && b.ok, JSON.stringify([a, b]));
        await attendreVrai(() => livraisonsDe(M1)?.some((l) => l.id === s1) === true && livraisonsDe(M2)?.some((l) => l.id === s2) === true, 'les deux issues');
        for (const [m, texte] of [[M1, TEXTE_1], [M2, TEXTE_2]] as const) {
          const t = l.find((x) => x.includes(m.replace('/', '.')))!;
          const pastes = depuis(d, 'paste-buffer').filter((x) => x.includes(t));
          assert.equal(pastes.length, 1);
          assert.equal(sansEgal(pastes[0]![pastes[0]!.indexOf('-t') + 1]), SESSION[m]);
          assert.deepEqual(tmux.recu(SESSION[m]!).slice(dejaRecus[m]), [texte], 'chaque maire ne reçoit que son message');
        }
        const entrees = depuis(d, 'send-keys').filter((x) => x.includes('Enter'));
        assert.deepEqual(entrees.map((x) => sansEgal(x[x.indexOf('-t') + 1])).sort(), [SESSION[M1], SESSION[M2]].sort());
      });

      it('T-J1 : ni le texte, ni sa longueur, ni l’écran, ni le marqueur dans le journal, l’état publié ni une erreur ; les lignes de mesure sont de la grammaire fermée', async () => {
        const interdits = [TEXTE_1, TEXTE_2, MARQUEUR];
        tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
        const erreurs: string[] = [];
        for (const preparer of [() => undefined, () => tmux.echecs('paste-buffer'), () => tmux.sansCollage(true), () => tmux.echecs('load-buffer')]) {
          tmux.echecs();
          tmux.sansCollage(false);
          preparer();
          const s = suivi();
          const r = await envoyer(M1, TEXTE_1, s);
          if (!r.ok) erreurs.push(r.erreur.message);
          await fini(M1, s, r);
        }
        const tout = JSON.stringify([lignes, dernierEtat(k, sujetDe('etat', M1)), erreurs, c.bus.lire(sujetDe('etat', M1))]);
        for (const i of interdits) assert.ok(!tout.includes(i), `jamais « ${i} » dans la sortie du cockpit`);
        const mesures = lignes.filter((l) => /envoi : /.test(l));
        assert.ok(mesures.length >= 4, 'une ligne de mesure par envoi');
        for (const l of mesures) assert.match(l.replace(/^.*?(envoi : )/, '$1'), RE_LIGNE_MESURE_109, `ligne hors grammaire : ${l}`);
        for (const e of erreurs) assert.doesNotMatch(e, /\b\d{2,3} (?:caractères|car\.)/, 'une erreur ne donne pas la longueur');
      });

      it('T-K1 : aucune touche autre qu’Entrée n’est tapée par un envoi (jamais C-c, jamais Échap), et seulement vers la session du maire visé', async () => {
        tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
        const d = repere();
        const [s1, s2] = [suivi(), suivi()];
        const r1 = await envoyer(M1, TEXTE_1, s1);
        assert.deepEqual(r1.ok ? r1.resultat : r1, { status: 'remis', id: s1 }, 'le premier envoi est accepté');
        // le réglage du faux est partagé : il ne se pose que quand plus aucun geste de M1 n'est en vol, sinon il casserait le collage d'un envoi en file
        await attendreVrai(() => livraisonsDe(M1)?.some((l) => l.id === s1 && l.etat === 'livre') === true, 'issue « livre » du premier envoi');
        tmux.echecs('paste-buffer');
        const r2 = await envoyer(M2, TEXTE_2, s2);
        refus(r2, /^502 collage incertain/, 'le second envoi : collage en échec');
        await fini(M2, s2, r2);
        tmux.echecs();
        const touches = depuis(d, 'send-keys');
        assert.ok(touches.length >= 1);
        for (const t of touches) {
          assert.equal(t.length, 5, `forme inattendue : ${t.join(' ')}`);
          assert.deepEqual([t[1], t[2], sansEgal(t[3]), t[4]], ['send-keys', '-t', SESSION[M1], 'Enter'], `touche inattendue : ${t.join(' ')}`);
        }
        assert.ok(!brutTmux(tmux).slice(d).flat().some((x) => x === 'C-c' || x === 'Escape'), 'ni C-c ni Échap');
      });
    }
  });
}

describe('envoi par tmux d’abord (#109) : les garde-fous disent la même chose sous les deux clés', () => {
  it('T-G1 : les refus devant une autorisation, un dialogue, un écran de commande ont les mêmes textes fermés (jamais l’écran, jamais le texte)', () => {
    const t = REFUS_PAR_CLE['tmux'];
    assert.ok(t, 'le bloc de la clé par défaut a tourné');
    assert.match(t['autorisation']!, /^409 une autorisation attend ta réponse/);
    assert.equal(t['dialogue'], `409 ${REFUS_DIALOGUE}`);
    assert.equal(t['écran de commande'], `409 ${REFUS_DIALOGUE}`);
    for (const m of Object.values(t)) for (const interdit of [TEXTE_1, MARQUEUR]) assert.ok(!m.includes(interdit));
  });
});

// ── Étage 2 : le vrai module, un tmux factice programmable ──────────────────────────────────────────────────────────────────────
describe('envoi par tmux d’abord (#109) : frontière et vérification du collage, vrai module à tmux programmable', () => {
  const S = 'a1b2c3d4';
  const entrees = (m: { appels: string[][] }) => m.appels.filter((a) => a[0] === 'send-keys').length;
  const nb = (m: { appels: string[][] }, nom: string) => m.appels.filter((a) => a[0] === nom).length;

  it('T-B3 : cible changée entre load-buffer et paste-buffer — 409 CIBLE_CHANGEE, ni paste-buffer ni submit, le tampon est supprimé', async () => {
    const { gc, m } = await monde({ cfg: { envoi: 'tmux' } });
    const execute = m['execTmux'].bind(m);
    m['execTmux'] = async (a: string[], s?: string) => {
      const r = await execute(a, s);
      if (a[0] === 'load-buffer') m.state.tmux = 'autre-session-tmux';
      return r;
    };
    await assert.rejects(m.envoyer(TEXTE_MODULE, [], S), /^Error: 409 la session tmux du maire a changé pendant le geste \(rien n’est tapé\)$/);
    assert.deepEqual(gc.recu, [], 'aucun submit');
    assert.equal(nb(m, 'paste-buffer'), 0);
    assert.equal(entrees(m), 0);
    assert.equal(m.tampons.size, 0, 'aucun tampon ne reste');
  });

  it('T-B4 : la frontière — la région est « avant frappe » au load-buffer, « après frappe » au lancement de paste-buffer ; sa panne n’ouvre aucun repli', async () => {
    for (const panne of ['paste-buffer', 'send-keys']) {
      const { gc, m } = await monde({ cfg: { envoi: 'tmux' } });
      const vues: Record<string, string | null> = {};
      const execute = m['execTmux'].bind(m);
      m['execTmux'] = async (a: string[], s?: string) => {
        if (a[0] === 'load-buffer' || a[0] === 'paste-buffer') vues[a[0]] = m.regionEnvoiPourEssai();
        return execute(a, s);
      };
      m.echecs.add(panne);
      await m.envoyer(TEXTE_MODULE, [], S).catch(() => undefined);
      await new Promise((ok) => setTimeout(ok, 100));
      assert.deepEqual(vues, { 'load-buffer': 'avant frappe', 'paste-buffer': 'après frappe' }, panne);
      assert.deepEqual(gc.recu, [], `${panne} en panne : zéro submit, jamais de repli après frappe`);
      assert.equal(nb(m, 'paste-buffer'), 1, `${panne} : exactement un paste-buffer`);
    }
  });

  // Revue de #109 (F-1, F-2) : les gardes d'écran sont jugées sur une capture VISIBLE prise sous le verrou des frappes, jamais sur la capture
  // large d'avant l'attente du verrou. Retirer cette capture, ou juger sur l'autre, fait rougir cette recette.
  it('T-G3 : un écran gardé qui paraît entre la capture d’envoi et le tour de l’envoi (sélecteur de retour, invite, écran de commande) — 409, rien de collé, aucune Entrée, aucun submit', async () => {
    const RETOUR = 'Rewind\n  Restore code and conversation\n  Restore conversation\nEsc to cancel';
    for (const [nom, ecran] of [['sélecteur de retour', RETOUR], ['invite', E.INVITE], ['écran de commande', E.MODEL]] as const) {
      const { gc, m } = await monde({ cfg: { envoi: 'tmux' } });
      m.apresCaptureLarge = () => {
        m.apresCaptureLarge = null;
        m.brut = ecran; // ce qu'un geste qui tenait le verrou des frappes vient d'ouvrir
      };
      await assert.rejects(m.envoyer(TEXTE_MODULE, [], S), /^Error: 409 /, nom);
      assert.equal(nb(m, 'load-buffer'), 0, `${nom} : aucun tampon chargé`);
      assert.equal(nb(m, 'paste-buffer'), 0, `${nom} : rien de collé`);
      assert.equal(entrees(m), 0, `${nom} : aucune Entrée`);
      assert.deepEqual(gc.recu, [], `${nom} : aucun submit`);
      assert.equal(m.tampons.size, 0, `${nom} : aucun tampon`);
    }
    // Un marqueur de dialogue resté dans l'historique, hors de l'écran visible, n'est pas un dialogue ouvert : l'envoi part par tmux.
    const { gc, m } = await monde({ cfg: { envoi: 'tmux' } });
    m.histo = ['Esc to cancel', 'Enter to select'];
    await m.envoyer(TEXTE_MODULE, [], S);
    await attendreModule(() => nb(m, 'paste-buffer') === 1 && entrees(m) >= 1, 'collé puis validé');
    assert.deepEqual(gc.recu, [], 'aucun submit : la voie tmux a livré');
  });

  it('T-C1 : collage non vu — absent, autre (deux ordres), étiquette, écran de commande, invite apparue : AUCUNE Entrée, aucune touche, aucun submit, texte laissé', async () => {
    const formes: [string, (t: string) => string][] = [
      ['absent', () => ''],
      ['autre devant', (t) => `relance ${t}`],
      ['autre derrière', (t) => `${t} relance`],
      ['étiquette de collage', () => '[Pasted text #1 +4 lines]'],
      ['dialogue apparu', () => 'Enter to select'],
    ];
    for (const [nom, coller] of formes) {
      const { gc, m } = await monde({ cfg: { envoi: 'tmux' } });
      m.coller = coller;
      await assert.rejects(m.envoyer(TEXTE_MODULE, [], S), /^Error: (?:502|409) /, nom);
      assert.equal(entrees(m), 0, `${nom} : aucune Entrée`);
      assert.deepEqual(gc.recu, [], `${nom} : aucun submit`);
      assert.equal(m.zone, coller(TEXTE_MODULE), `${nom} : le texte collé est laissé, jamais retiré par des touches`);
      assert.equal(m.tampons.size, 0, `${nom} : aucun tampon`);
    }
    // écran de commande ou invite qui paraît entre le collage et la vérification
    for (const [nom, ecran] of [['écran de commande', E.MODEL], ['invite', E.INVITE]] as const) {
      const { gc, m } = await monde({ cfg: { envoi: 'tmux' } });
      m.coller = (t) => {
        m.brut = ecran;
        return t;
      };
      await assert.rejects(m.envoyer(TEXTE_MODULE, [], S), /^Error: (?:502|409) /, nom);
      assert.equal(entrees(m), 0, `${nom} : aucune Entrée`);
      assert.deepEqual(gc.recu, [], `${nom} : aucun submit`);
    }
  });

  it('T-C2 (#78) : un collage qui arrive vide — par la voie tmux comme par `taper` — est refusé (COLLAGE_NON_VU), aucune Entrée, jamais « accepté »', async () => {
    for (const envoi of ['tmux', 'gascity'] as const) {
      const { m } = await monde({ cfg: { envoi } });
      m.coller = () => '';
      await assert.rejects(m.taper('bonjour maire-1'), /^Error: 502 collage non vu à l’écran du maire : Entrée n’est pas tapée/, `taper, clé ${envoi}`);
      assert.equal(entrees(m), 0, `taper, clé ${envoi} : aucune Entrée`);
    }
    const { m } = await monde({ cfg: { envoi: 'tmux' } });
    m.coller = () => '';
    await assert.rejects(m.envoyer(TEXTE_MODULE, [], S), /^Error: 502 collage non vu/);
    assert.equal(entrees(m), 0);
    await attendreModule(() => true, 'fin');
  });
});
