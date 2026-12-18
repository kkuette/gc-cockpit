// Où est le message : `positions` de `maire.etat` (gc-cockpit#109, WI-2 : §2.10 du plan ; US-3, TS-5, REQ-013 ; OQ-003, OQ-004, OQ-007).
// Tout est factice : tmux (`MaireMesure`), Gas City, noms `projet-a`, `maire-1`. La file de Claude Code est jouée en poussant des événements
// `queue-operation` dans le maire (`noterEvt`), comme le fait la lecture du transcript ; `rejouerFile` les rejoue.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GARDE_ISSUE_MS } from '../maire.ts';
import { idClaude, type EvtFile } from '../file.ts';
import { attendre, fauxGasCity, MARQUEUR, MaireMesure, monde, TEXTE, tous } from './fixtures-envoi.ts';

const S1 = 'a1b2c3d4';
const S2 = 'a1b2c3d5';
const S3 = 'a1b2c3d6';
const tmuxD = { cfg: { envoi: 'tmux' as const } };

interface PositionPubliee {
  id: string;
  ou: string;
  element?: string;
}
const positions = (m: MaireMesure): PositionPubliee[] | undefined => m.etat().positions as PositionPubliee[] | undefined;
const livraisons = (m: MaireMesure): { id: string; etat: string }[] | undefined => m.etat().livraisons as { id: string; etat: string }[] | undefined;
type Evt = Omit<EvtFile, 'i'>;
// Un événement de la file de Claude Code : comme si le transcript le disait à l'instant. Rend son rang.
const evt = (m: MaireMesure, e: Partial<Evt> & Pick<Evt, 'op'>): number => {
  const interne = m as unknown as { noterEvt: (e: Evt) => void; nEvt: number };
  interne.noterEvt({ ts: Date.now(), texte: TEXTE, ...e });
  return interne.nEvt;
};
// Un maire dont le repos n'élague pas les événements pendant l'essai (l'élagage a son essai à part).
const livre = async (suivi = S1, cfg = tmuxD) => {
  const { gc, m } = await monde(cfg);
  m.calmeMs = 1e9;
  await m.envoyer(TEXTE, [], suivi);
  await attendre(() => livraisons(m)?.some((l) => l.id === suivi && l.etat === 'livre') ?? false, 'issue livre');
  return { gc, m };
};

describe('positions : ce que le serveur sait, et rien de plus (plan §2.10)', () => {
  it('au repos, et tant qu’aucun envoi n’est suivi : le champ est omis (l’état reste identique aux références)', async () => {
    const { m } = await monde(tmuxD);
    assert.ok(!('positions' in m.etat()));
  });

  it('« collé » est publié entre le collage vu et la lecture de l’issue (OQ-007), recopié, jamais inventé', async () => {
    const gc = await fauxGasCity();
    tous.push(gc);
    const vus: (PositionPubliee[] | undefined)[] = [];
    class Espion extends MaireMesure {
      protected override async execTmux(args: string[], stdin?: string): Promise<string> {
        if (args[0] === 'send-keys' && args[1] === 'Enter') vus.push(positions(this));
        return super.execTmux(args, stdin);
      }
    }
    const m = new Espion(gc.api, tmuxD.cfg);
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    assert.deepEqual(vus[0], [{ id: S1, ou: 'collé' }], 'au moment d’Entrée, le collage est vu et publié');
    assert.equal(positions(m), undefined, 'livré, sans rien lu de la file : rien n’est publié (la page dit « reçu ✓ » comme avant)');
  });

  it('livré, puis un enqueue vu après le collage : « en file », avec l’identifiant de l’élément déjà publié dans file.claude', async () => {
    const { m } = await livre();
    const i = evt(m, { op: 'enqueue' });
    assert.deepEqual(positions(m), [{ id: S1, ou: 'en file', element: idClaude(i, TEXTE) }]);
    const file = (m.etat().file as { claude: { id: string }[] }).claude;
    assert.deepEqual(file.map((e) => e.id), [idClaude(i, TEXTE)], 'l’élément est celui que la file publie');
  });

  it('en file puis dequeue : « pris » ; le mot reste quand l’élagage retire les événements (aucun recul)', async () => {
    const { m } = await livre();
    evt(m, { op: 'enqueue' });
    assert.equal(positions(m)?.[0].ou, 'en file');
    evt(m, { op: 'dequeue', texte: '' });
    assert.deepEqual(positions(m), [{ id: S1, ou: 'pris' }]);
    (m as unknown as { evts: EvtFile[] }).evts = []; // le repos tenu élague la file rejouée
    assert.deepEqual(positions(m), [{ id: S1, ou: 'pris' }], 'un message pris ne redevient pas inconnu');
  });

  it('un message reçu directement au repos (un événement `texte`, aucun enqueue) : « pris »', async () => {
    const { m } = await livre();
    evt(m, { op: 'texte' });
    assert.deepEqual(positions(m), [{ id: S1, ou: 'pris' }]);
  });

  it('repris dans la saisie (popAll) : plus de position, donc plus de bouton', async () => {
    const { m } = await livre();
    evt(m, { op: 'enqueue' });
    assert.equal(positions(m)?.[0].ou, 'en file');
    evt(m, { op: 'popAll' });
    assert.equal(positions(m), undefined);
  });

  it('un événement antérieur au collage ne compte pas pour ce message (le rang du collage)', async () => {
    const { gc, m } = await monde(tmuxD);
    m.calmeMs = 1e9;
    evt(m, { op: 'enqueue' }); // un message de même texte, déjà en file avant l'envoi
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    assert.equal(positions(m), undefined, 'l’élément d’avant n’est pas le nôtre');
    assert.deepEqual(gc.recu, []);
  });

  it('OQ-003 : deux éléments de même texte vus après le collage → rien n’est publié (ni mot, ni bouton)', async () => {
    const { m } = await livre();
    evt(m, { op: 'enqueue' });
    evt(m, { op: 'enqueue' });
    assert.equal(positions(m), undefined);
  });

  it('OQ-003 : deux envois de même texte, un seul élément en file → rien n’est publié pour l’un ni pour l’autre', async () => {
    const { m } = await livre(S1);
    await m.envoyer(TEXTE, [], S2);
    await attendre(() => livraisons(m)?.length === 2, 'deuxième issue');
    evt(m, { op: 'enqueue' });
    assert.equal(positions(m), undefined, 'le texte et l’ordre ne distinguent pas S1 de S2');
  });

  it('un élément de même texte tapé dans le terminal (origine « terminal ») n’est pas le nôtre', async () => {
    const { m } = await livre();
    evt(m, { op: 'enqueue', ts: Date.now() - 3_600_000 }); // hors de la fenêtre des envois du panneau
    const file = (m.etat().file as { claude: { origine: string }[] }).claude;
    assert.deepEqual(file.map((e) => e.origine), ['terminal']);
    assert.equal(positions(m), undefined);
  });

  it('OQ-004 : issue inconnue → la position « issue inconnue », rien dans livraisons, jamais un échec', async () => {
    const { m } = await monde(tmuxD);
    m.calmeMs = 1e9;
    m.muetApresEntree = true; // capture illisible après Entrée
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => positions(m)?.[0]?.ou === 'issue inconnue', 'position issue inconnue');
    assert.deepEqual(positions(m), [{ id: S1, ou: 'issue inconnue' }]);
    assert.equal(livraisons(m), undefined);
  });

  it('un échec (resté dans la saisie) : aucune position, l’issue « echec » dit le reste', async () => {
    const { m } = await monde(tmuxD);
    m.entreesPerdues = 9;
    await m.envoyer(TEXTE, [], S1);
    await attendre(() => livraisons(m)?.[0]?.etat === 'echec', 'issue echec');
    assert.equal(positions(m), undefined);
  });

  it('un envoi qui part par Gas City (hors forme, ou clé « gascity ») : aucune position, aucun bouton', async () => {
    const a = await monde(tmuxD);
    await a.m.envoyer('deux lignes\nsuite', [], S1);
    await attendre(() => livraisons(a.m)?.[0]?.etat === 'livre', 'issue livre (hors forme)');
    evt(a.m, { op: 'enqueue', texte: 'deux lignes\nsuite' });
    assert.equal(positions(a.m), undefined);
    const b = await monde({ cfg: { envoi: 'gascity' } });
    await b.m.envoyer(TEXTE, [], S2);
    await attendre(() => livraisons(b.m)?.[0]?.etat === 'livre', 'issue livre (gascity)');
    evt(b.m, { op: 'enqueue' });
    assert.equal(positions(b.m), undefined);
  });

  it('une position est gardée GARDE_ISSUE_MS, comme une issue, puis purgée', async () => {
    const { m } = await livre();
    evt(m, { op: 'enqueue' });
    assert.equal(positions(m)?.[0].ou, 'en file');
    m.t += GARDE_ISSUE_MS + 1;
    assert.equal(positions(m), undefined);
  });

  it('vingt positions au plus : les plus vieilles partent', async () => {
    const { m } = await monde(tmuxD);
    m.calmeMs = 1e9;
    for (let k = 0; k < 22; k++) {
      const suivi = k.toString(16).padStart(8, '0');
      await m.envoyer(`message numéro ${k}`, [], suivi);
      await attendre(() => livraisons(m)?.some((l) => l.id === suivi) ?? false, `issue ${k}`);
      evt(m, { op: 'enqueue', texte: `message numéro ${k}` });
    }
    const p = positions(m) ?? [];
    assert.ok(p.length <= 20 && p.length > 0);
    assert.ok(!p.some((x) => x.id === '00000000'), 'la plus vieille est partie');
  });

  it('rien d’autre que l’identifiant, le mot et l’élément : ni texte, ni longueur, ni écran, ni chemin (REQ-013)', async () => {
    const { m } = await monde({ ecran: `${MARQUEUR}`, ...tmuxD });
    m.calmeMs = 1e9;
    await m.envoyer(TEXTE, [], S3);
    await attendre(() => livraisons(m)?.[0]?.etat === 'livre', 'issue livre');
    evt(m, { op: 'enqueue' });
    const p = positions(m)!;
    assert.deepEqual(Object.keys(p[0]).sort(), ['element', 'id', 'ou']);
    const dit = JSON.stringify(p);
    for (const interdit of [TEXTE, MARQUEUR, String(TEXTE.length), 'projet-a']) assert.ok(!dit.includes(interdit), `jamais « ${interdit} » dans positions`);
  });
});
