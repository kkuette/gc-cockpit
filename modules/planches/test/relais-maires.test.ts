// Le serveur des planches relaie au maire de la planche (#94, WI-5) : commentaire, lot et état vers l'identité de la méta, premier
// maire pour une clé absente ou fautive, 409 pour un maire retiré (avant le contrôle et le débit), refus du module maire sans trace
// dans le fil, schémas fermés, galerie, coins par maire. Noms factices seulement ; un faux `ctx.commande` enregistre ses appels.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import planches, { commenter, destination, envoyerEtat, galerie, vueCoin } from '../serveur.ts';
import { RE_IDENTITE } from '../maires.ts';
import { ajouter, coin, epingler, fil, idCoin, lister, noter, publier, RE_ID } from '../planche.ts';

const TMP = mkdtempSync(join(tmpdir(), 'planches-relais-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const HTML = Buffer.from('<!doctype html><html><head></head><body><p>x</p></body></html>');
let n = 0;
const racine = () => join(TMP, `r${++n}`, 'planches');
// Le débit du module est global (par id de planche) : chaque test prend des ids à lui.
const uid = (base: string) => `${base}-${++n}`;

const SECRET = 'secret-chemin-ne-sort-pas';
const TROIS = [
  { id: 'projet-a', nom: 'Projet A', rigs: ['rig-a1'], sources: [], racines: [], maires: [{ id: 'maire-1' }, { id: 'maire-2' }] },
  { id: 'projet-b', nom: 'Projet B', rigs: ['rig-b1'], sources: [], racines: [], maires: [{ id: 'maire-3' }] },
];
const UN = [{ id: 'projet-a', nom: 'Projet A', rigs: [], sources: [], racines: [], maires: [{ id: 'maire-1' }] }];
const IMPLICITE = [{ id: 'principal', nom: 'cockpit', rigs: [], sources: [], racines: [], maires: [{ id: 'maire' }], implicite: true as const }];

type Appel = { nom: string; args: Record<string, unknown> };
function faux(r: string, projets: unknown, refus?: string) {
  const appels: Appel[] = [];
  const journal: string[] = [];
  const ctx = {
    config: { dossier: r, aujourdhui: 'aujourdhui' },
    instance: { nom: 'essai', port: 8791, etat: '', theme: '' },
    projets,
    journal: (l: string) => void journal.push(l),
    commande: async (nom: string, args: unknown) => {
      appels.push({ nom, args: args as Record<string, unknown> });
      if (refus) throw new Error(refus);
      return {};
    },
  } as unknown as Parameters<typeof commenter>[0] & { projets: typeof TROIS };
  return { ctx, appels, journal };
}
const brut = (r: string, id: string) => JSON.parse(readFileSync(join(r, id, 'meta.json'), 'utf8')) as Record<string, unknown>;
const poser = (r: string, id: string, cle: string, v: unknown) => writeFileSync(join(r, id, 'meta.json'), JSON.stringify({ ...brut(r, id), [cle]: v }));
const erreur = async (p: Promise<unknown>) => ((await p.then(() => null, (e: unknown) => e)) as Error | null)?.message ?? '';

describe('commentaire, lot et état vers le maire de la planche (AC-8, AC-9)', () => {
  it('trois maires : un seul envoyer, avec l’identité de la planche', async () => {
    const r = racine();
    publier(r, HTML, 'A', 'p-un', { maire: 'projet-a/maire-2' });
    publier(r, HTML, 'B', 'p-trois', { maire: 'projet-b/maire-3' });
    const { ctx, appels } = faux(r, TROIS);
    await commenter(ctx, { id: 'p-un', texte: 'un mot', ancres: ['a'] });
    await commenter(ctx, { id: 'p-trois', commentaires: [{ texte: 'un' }, { texte: 'deux', ancres: ['b'] }, { texte: 'trois' }] });
    await envoyerEtat(ctx, 'p-un', 1000);
    await envoyerEtat(ctx, 'p-trois', 1000);
    assert.deepEqual(appels.map((a) => [a.nom, a.args.maire]), [
      ['maire.envoyer', 'projet-a/maire-2'],
      ['maire.envoyer', 'projet-b/maire-3'],
      ['maire.envoyer', 'projet-a/maire-2'],
      ['maire.envoyer', 'projet-b/maire-3'],
    ]);
    assert.deepEqual(Object.keys(appels[0].args).sort(), ['maire', 'message']);
    assert.equal(fil(r, 'p-trois').length, 3, 'le lot s’écrit en une fois, un seul relais');
  });

  it('un seul maire, ou le projet implicite : aucun champ maire (BR-13, D-1)', async () => {
    for (const projets of [UN, IMPLICITE, undefined]) {
      const r = racine();
      const p = uid('p');
      publier(r, HTML, 'A', p);
      const { ctx, appels } = faux(r, projets);
      await commenter(ctx, { id: p, texte: 'x' });
      await envoyerEtat(ctx, p, 1000);
      assert.equal(appels.length, 2);
      for (const a of appels) assert.deepEqual(Object.keys(a.args), ['message']);
    }
  });

  it('planche sans clé ou à clé fautive : le premier maire, un seul appel (BR-11)', async () => {
    const r = racine();
    publier(r, HTML, 'A', 'sans');
    publier(r, HTML, 'B', 'faute');
    for (const mauvaise of ['n’importe quoi', 7, 'projet-a/', '../x/y', { a: 1 }]) {
      poser(r, 'faute', 'maire', mauvaise);
      const { ctx, appels } = faux(r, TROIS);
      await commenter(ctx, { id: 'faute', texte: 'x' });
      assert.equal(appels.length, 1);
      assert.equal(appels[0].args.maire, 'projet-a/maire-1');
    }
    const { ctx, appels } = faux(r, TROIS);
    await commenter(ctx, { id: 'sans', texte: 'x' });
    assert.equal(appels.length, 1);
    assert.equal(appels[0].args.maire, 'projet-a/maire-1');
  });

  it('maire retiré : 409 avant le contrôle et le débit, aucun appel, fil inchangé, débit rendu (AC-10, D-6)', async () => {
    const r = racine();
    const p = uid('p');
    publier(r, HTML, 'A', p, { maire: 'projet-c/maire-9' });
    const { ctx, appels } = faux(r, TROIS);
    const filAvant = readFileSync(join(r, p, 'meta.json'), 'utf8');
    // un texte qui échouerait au contrôle (400) : le 409 passe d'abord
    assert.match(await erreur(commenter(ctx, { id: p, texte: '   ' })), /^409 le maire de cette planche n'est plus configuré$/);
    assert.match(await erreur(commenter(ctx, { id: p, texte: 'x' })), /^409 /);
    // le débit n'est pas consommé : douze essais de suite restent des 409, jamais un 429
    for (let i = 0; i < 12; i++) assert.match(await erreur(envoyerEtat(ctx, p, 5000)), /^409 /);
    assert.equal(appels.length, 0);
    assert.deepEqual(fil(r, p), []);
    assert.equal(readFileSync(join(r, p, 'meta.json'), 'utf8'), filAvant);
    // la même planche, maire rétabli : le premier envoi passe à la même seconde, rien n'a été consommé
    poser(r, p, 'maire', 'projet-a/maire-2');
    await envoyerEtat(ctx, p, 5000);
    assert.equal(appels.length, 1);
  });

  it('refus du module maire (400, 404, 409) : rien au fil, débit rendu, erreur d’aujourd’hui', async () => {
    for (const refus of ['400 champ maire requis', '404 maire inconnu', '409 une question est ouverte']) {
      const r = racine();
      const p = uid('p');
      publier(r, HTML, 'A', p, { maire: 'projet-b/maire-3' });
      const { ctx, appels } = faux(r, TROIS, refus);
      assert.equal(await erreur(commenter(ctx, { id: p, texte: 'x' })), refus);
      assert.equal(await erreur(commenter(ctx, { id: p, commentaires: [{ texte: 'a' }, { texte: 'b' }] })), refus);
      assert.deepEqual(fil(r, p), []);
      assert.equal(await erreur(envoyerEtat(ctx, p, 7000)), refus);
      assert.equal(await erreur(envoyerEtat(ctx, p, 7000)), refus, 'le débit a été rendu : pas de 429');
      assert.equal(appels.length, 4);
    }
  });

  it('un commentaire refusé par le contrôle (400) ne consomme pas de fil et n’appelle personne', async () => {
    const r = racine();
    publier(r, HTML, 'A', 'p', { maire: 'projet-a/maire-2' });
    const { ctx, appels } = faux(r, TROIS);
    assert.match(await erreur(commenter(ctx, { id: 'p', texte: '  ' })), /^400 /);
    assert.equal(appels.length, 0);
  });

  it('le message ne porte jamais une valeur de config (socket, accès, chemin)', async () => {
    const r = racine();
    publier(r, HTML, 'A', 'p', { maire: 'projet-a/maire-2' });
    const avecSecret = TROIS.map((p) => ({ ...p, maires: p.maires.map((x) => ({ ...x, socket: `/${SECRET}/x.sock`, acces: [`/${SECRET}/bin`] })) }));
    const { ctx, appels } = faux(r, avecSecret);
    await commenter(ctx, { id: 'p', texte: 'x' });
    assert.ok(!JSON.stringify(appels).includes(SECRET));
  });
});

describe('schémas fermés (BR-14, AC-9)', () => {
  it('commenter et envoyer_etat n’admettent aucun champ maire de la page', () => {
    for (const nom of ['commenter', 'envoyer_etat'] as const) {
      const s = planches.commandes[nom].schema as { additionalProperties: boolean; properties: Record<string, unknown> };
      assert.equal(s.additionalProperties, false);
      assert.ok(!('maire' in s.properties));
    }
    const items = (planches.commandes.commenter.schema as { properties: { commentaires: { items: { additionalProperties: boolean } } } }).properties.commentaires.items;
    assert.equal(items.additionalProperties, false);
  });
});

describe('destination', () => {
  it('à un maire : {} ; à plusieurs : l’identité ; retiré : 409', () => {
    assert.deepEqual(destination({ projets: UN }, { maire: 'projet-z/maire-9' }), {});
    assert.deepEqual(destination({ projets: TROIS }, { maire: 'projet-b/maire-3' }), { maire: 'projet-b/maire-3' });
    assert.deepEqual(destination({ projets: TROIS }, {}), { maire: 'projet-a/maire-1' });
    assert.throws(() => destination({ projets: TROIS }, { maire: 'projet-b/maire-9' }), /^Error: 409 /);
  });
});

describe('galerie (AC-11, BR-9)', () => {
  it('plusieurs maires : chaque planche porte maire ; un maire retiré, maireRetire sans identité', () => {
    const r = racine();
    publier(r, HTML, 'A', 'a', { maire: 'projet-b/maire-3' });
    publier(r, HTML, 'B', 'b');
    publier(r, HTML, 'C', 'c', { maire: 'projet-c/maire-9' });
    const g = galerie({ projets: TROIS }, r, lister(r, 50, { aujourdhui: 'aujourdhui' }));
    const par = Object.fromEntries(g.map((p) => [p.id, p]));
    assert.equal(par['a'].maire, 'projet-b/maire-3');
    assert.equal(par['b'].maire, 'projet-a/maire-1');
    assert.equal(par['c'].maire, undefined);
    assert.equal(par['c'].maireRetire, true);
    assert.ok(!JSON.stringify(g).includes('projet-c'), 'l’identité d’un maire retiré ne sort pas');
    assert.ok(!JSON.stringify(g).includes(SECRET));
  });

  it('un seul maire : la liste d’avant, sans champ neuf', () => {
    const r = racine();
    publier(r, HTML, 'A', 'a', { maire: 'projet-a/maire-1' });
    const liste = lister(r, 50, { aujourdhui: 'aujourdhui' });
    for (const projets of [UN, IMPLICITE, undefined]) assert.deepEqual(galerie({ projets }, r, liste), liste);
  });
});

describe('coin par maire (AC-12, D-5, D-7)', () => {
  it('identifiants sans collision sur des paires adverses, conformes à RE_ID', () => {
    const toutes = ['projet-a/maire-1', 'a-b/c', 'a/b-c', 'a/b', 'a-b-c/d', 'a/b-c-d'];
    const ids = toutes.map((i) => idCoin('aujourdhui', i, toutes));
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) assert.match(id, RE_ID);
    assert.equal(idCoin('aujourdhui', 'a-b/c', toutes), 'coin-3-a-b-c');
    assert.equal(idCoin('aujourdhui', 'a/b-c', toutes), 'coin-1-a-b-c');
    const longues = `${'a'.repeat(24)}/${'b'.repeat(24)}`;
    assert.match(idCoin('aujourdhui', longues, ['x/y', longues]), RE_ID);
    for (const i of toutes) assert.match(i, RE_IDENTITE);
  });

  it('un seul maire : la valeur d’aujourd’hui, à l’octet près', () => {
    const r = racine();
    publier(r, HTML, 'Du jour', 'aujourdhui');
    noter(r, 'aujourdhui', 'une note');
    const attendu = JSON.stringify({ rev: 3, ...coin(r, 'aujourdhui') });
    for (const projets of [UN, IMPLICITE, undefined]) assert.equal(JSON.stringify(vueCoin({ config: { aujourdhui: 'aujourdhui' }, projets } as never, r, 3)), attendu);
  });

  it('plusieurs maires : les coins non vides, dans l’ordre de la config, chacun à son id', () => {
    const r = racine();
    const toutes = ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3'];
    const c2 = idCoin('aujourdhui', 'projet-a/maire-2', toutes);
    const c3 = idCoin('aujourdhui', 'projet-b/maire-3', toutes);
    publier(r, HTML, 'Coin 3', c3, { maire: 'projet-b/maire-3' });
    epingler(r, c3, true);
    ajouter(r, c3, 'maire', 'réponse du maire 3');
    noter(r, c2, 'note du maire 2');
    const { ctx } = faux(r, TROIS);
    const v = vueCoin(ctx, r, 4) as unknown as { rev: number; coins: { maire: string; id: string; planche: { id: string } | null; reponse?: { texte: string }; notes: unknown[] }[] };
    assert.deepEqual(v.coins.map((c) => [c.maire, c.id]), [['projet-a/maire-2', c2], ['projet-b/maire-3', c3]]);
    assert.equal(v.coins[0].planche, null);
    assert.equal(v.coins[0].notes.length, 1);
    assert.equal(v.coins[1].planche?.id, c3);
    assert.equal(v.coins[1].reponse?.texte, 'réponse du maire 3');
    assert.ok(!JSON.stringify(v).includes(SECRET));
  });

  it('la planche d’un autre maire n’entre pas dans ce coin : notes seules, une ligne de journal sans valeur', () => {
    const r = racine();
    const toutes = ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3'];
    const c2 = idCoin('aujourdhui', 'projet-a/maire-2', toutes);
    publier(r, HTML, 'Étrangère', c2, { maire: 'projet-b/maire-3' }); // publiée sous le coin du maire 2, mais au maire 3
    ajouter(r, c2, 'maire', 'réponse qui ne doit pas sortir');
    noter(r, c2, 'note du maire 2');
    const { ctx, journal } = faux(r, TROIS);
    const v = JSON.stringify(vueCoin(ctx, r, 1));
    assert.ok(!v.includes('Étrangère') && !v.includes('ne doit pas sortir'));
    assert.ok(v.includes('note du maire 2'));
    vueCoin(ctx, r, 2);
    const miennes = journal.filter((l) => l.includes(c2));
    assert.ok(miennes.length <= 1, 'une fois par chargement');
    assert.ok(!journal.some((l) => l.includes('projet-b') || l.includes(SECRET)));
  });

  it('F-5 : le journal du coin du premier maire donne son identité, jamais la valeur de planches.aujourdhui', () => {
    const r = racine();
    const valeur = 'coin-distinctif-factice'; // valeur de config : ne doit jamais sortir dans le journal
    // l'ordre des maires a changé : la planche du coin du premier maire est celle du maire 3
    publier(r, HTML, 'Étrangère', valeur, { maire: 'projet-b/maire-3' });
    noter(r, valeur, 'note du premier maire');
    const { ctx, journal } = faux(r, TROIS);
    const v = JSON.stringify(vueCoin({ ...ctx, config: { dossier: r, aujourdhui: valeur } } as never, r, 1));
    assert.ok(!v.includes('Étrangère') && v.includes('note du premier maire'));
    vueCoin({ ...ctx, config: { dossier: r, aujourdhui: valeur } } as never, r, 2);
    assert.equal(journal.length, 1, 'une ligne par coin et par chargement');
    assert.ok(journal[0]!.includes('projet-a/maire-1'));
    assert.ok(!journal.some((l) => l.includes(valeur)));
    assert.ok(!journal.some((l) => l.includes('maire-3') || l.includes(SECRET)));
  });

  it('la note d’un maire est absente du coin d’un autre', () => {
    const r = racine();
    const toutes = ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3'];
    noter(r, idCoin('aujourdhui', 'projet-a/maire-2', toutes), 'chez le deux');
    const { ctx } = faux(r, TROIS);
    const v = vueCoin(ctx, r, 1) as unknown as { coins: { maire: string; notes: { texte: string }[] }[] };
    assert.deepEqual(v.coins.map((c) => c.maire), ['projet-a/maire-2']);
    assert.deepEqual(v.coins[0].notes.map((x) => x.texte), ['chez le deux']);
  });

  it('un id épinglé invalide : {rev, erreur}, comme aujourd’hui', () => {
    const r = racine();
    const { ctx } = faux(r, TROIS);
    const v = vueCoin({ ...ctx, config: { aujourdhui: 'Pas Valide' } } as never, r, 1) as { erreur?: string };
    assert.match(v.erreur ?? '', /planches\.aujourdhui invalide/);
  });
});
