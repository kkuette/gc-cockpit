// La CLI des planches prend le maire de la session (#94, WI-4) : `meta.json`, `--maire`, `--coin`, échec sûr, notes au coin du
// maire, colonne de `lister`. Noms factices seulement. L'environnement de la session est passé en argument : aucun test ne lit
// ni ne pose de variable du processus.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { ajouter, fil, idCoin, maireDeMeta, meta, notes, principal, publier, RE_ID, restaurer, epingler, type Lieu, versions } from '../planche.ts';
import { RE_IDENTITE } from '../maires.ts';

const TMP = mkdtempSync(join(tmpdir(), 'planches-cli-maires-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const HTML = join(TMP, 'p.html');
writeFileSync(HTML, '<!doctype html><title>x</title><p>x</p>');

// Valeurs de config qui ne doivent jamais sortir (socket, accès, chemins) : posées exprès sur les maires.
const SECRET = 'secret-chemin-ne-sort-pas';
const maire = (id: string, modele?: string) => ({ id, ...(modele ? { modele } : {}), socket: `/${SECRET}/${id}.sock`, acces: [`/${SECRET}/bin`] });
const TROIS = {
  projets: [
    { id: 'projet-a', nom: 'Projet A', rigs: ['rig-a1'], maires: [maire('maire-1', 'mayor-1'), maire('maire-2', 'mayor-2')] },
    { id: 'projet-b', nom: 'Projet B', rigs: ['rig-b1'], maires: [maire('maire-3', 'mayor-3')] },
  ],
};
const HOMONYMES = {
  projets: [
    { id: 'projet-a', maires: [maire('maire-1', 'mayor-1'), maire('maire-2', 'mayor-2')] },
    { id: 'projet-b', maires: [maire('maire-4', 'mayor-1')] },
  ],
};
const UN_SEUL = { projets: [{ id: 'projet-a', maires: [maire('maire-1', 'mayor-1')] }] };
const SECTION_MAIRE = { maire: { modele: 'mayor' } }; // sans `projets` : le projet implicite

let n = 0;
function racine(): string {
  return join(TMP, `r${++n}`, 'planches');
}
function lieu(r: string, config: Record<string, unknown>): Lieu {
  return { racine: r, lien: 'http://x/#planches/{id}', epinglee: 'aujourdhui', config };
}
// Lance la CLI et rend le code, la sortie standard et la sortie d'erreur.
function cli(r: string, config: Record<string, unknown>, argv: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const ecrire = process.stderr.write;
  process.stderr.write = ((s: string) => (err.push(String(s)), true)) as typeof process.stderr.write;
  let code: number;
  try {
    code = principal(argv, lieu(r, config), (s) => out.push(s), env);
  } finally {
    process.stderr.write = ecrire;
  }
  return { code, out: out.join('\n'), err: err.join('') };
}
const publierCli = (r: string, config: Record<string, unknown>, env: Record<string, string>, ...plus: string[]) => cli(r, config, ['publier', HTML, '--titre', 'T', ...plus], env);
const lireMeta = (r: string, id: string) => JSON.parse(readFileSync(join(r, id, 'meta.json'), 'utf8')) as Record<string, unknown>;
const contenu = (r: string): string[] => (existsSync(r) ? readdirSync(r, { recursive: true }).map(String).sort() : []);

describe('publier : le maire de la session dans meta.json (AC-3, BR-5)', () => {
  let R: string;
  beforeEach(() => {
    R = racine();
  });

  it('GC_AGENT désigne le maire par son modèle (E1)', () => {
    const r = publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--id', 'p1');
    assert.equal(r.code, 0, r.err);
    assert.equal(lireMeta(R, 'p1').maire, 'projet-a/maire-2');
  });

  it('GC_AGENT sans correspondance : GC_TEMPLATE `<rig>/<modèle>` désigne le maire (E2)', () => {
    const r = publierCli(R, TROIS, { GC_AGENT: 'pool-17', GC_TEMPLATE: 'rig-a1/mayor-3' }, '--id', 'p1');
    assert.equal(r.code, 0, r.err);
    assert.equal(lireMeta(R, 'p1').maire, 'projet-b/maire-3');
  });

  it('--maire l’emporte sur l’environnement (E3)', () => {
    const r = publierCli(R, TROIS, { GC_AGENT: 'mayor-1' }, '--id', 'p1', '--maire', 'projet-b/maire-3');
    assert.equal(r.code, 0, r.err);
    assert.equal(lireMeta(R, 'p1').maire, 'projet-b/maire-3');
  });

  it('un seul maire : aucune clé, meta.json de même forme qu’avant, sans variable de session (E4)', () => {
    for (const [config, id] of [[UN_SEUL, 'un'], [SECTION_MAIRE, 'section'], [{}, 'vide']] as const) {
      const r = publierCli(R, config, {}, '--id', id);
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(Object.keys(lireMeta(R, id)).sort(), ['cree', 'id', 'maj', 'rev', 'titre']);
      assert.ok(!readFileSync(join(R, id, 'meta.json'), 'utf8').includes('maire'));
    }
    // Même avec une variable de session qui ne correspond à rien : aucun maire n'est exigé.
    assert.equal(publierCli(R, UN_SEUL, { GC_AGENT: 'pool-17' }, '--id', 'autre').code, 0);
    assert.ok(!('maire' in lireMeta(R, 'autre')));
  });

  it('sans --id : l’id horodaté, le maire écrit quand même', () => {
    const r = publierCli(R, TROIS, { GC_AGENT: 'mayor-1' });
    assert.equal(r.code, 0, r.err);
    const [id] = readdirSync(R);
    assert.equal(lireMeta(R, id as string).maire, 'projet-a/maire-1');
  });

  it('bibliothèque : une identité hors forme est refusée, rien n’est écrit ; epingler et restaurer gardent la clé', () => {
    assert.throws(() => publier(R, Buffer.from('<p>1</p>'), 'T', 'x', { maire: 'Projet-A/maire-1' }), /maire invalide/);
    assert.deepEqual(contenu(R), []);
    publier(R, Buffer.from('<p>1</p>'), 'T', 'x', { maire: 'projet-a/maire-1' });
    publier(R, Buffer.from('<p>2</p>'), 'T2', 'x'); // non donné : gardé
    assert.equal(meta(R, 'x')?.maire, 'projet-a/maire-1');
    assert.equal(epingler(R, 'x', true).maire, 'projet-a/maire-1');
    restaurer(R, 'x', 1);
    assert.equal(meta(R, 'x')?.maire, 'projet-a/maire-1');
    assert.equal(meta(R, 'x')?.rev, 3);
  });

  it('une clé `maire` éditée à la main hors forme se lit comme absente (BR-5)', () => {
    assert.equal(maireDeMeta({ maire: 'projet-a/maire-1' }), 'projet-a/maire-1');
    for (const v of ['', 'maire-1', 'Projet-A/maire-1', 'a/b/c', 'projet-a/../x', 12, null, {}]) assert.equal(maireDeMeta({ maire: v as string }), undefined);
    assert.equal(maireDeMeta(null), undefined);
  });
});

describe('échec sûr : rien ne désigne un maire (AC-4, BR-6, D-3)', () => {
  let R: string;
  beforeEach(() => {
    R = racine();
  });
  const IDS = ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3'];

  it('aucune correspondance : code 1, rien d’écrit, les identités et --maire dans le message (E5)', () => {
    for (const env of [{ GC_AGENT: 'inconnu' }, {}, { GC_AGENT: 'pool-17', GC_TEMPLATE: 'rig-z/inconnu' }] as Record<string, string>[]) {
      const r = publierCli(R, TROIS, env, '--id', 'p1');
      assert.equal(r.code, 1);
      assert.deepEqual(contenu(R), [], 'le dossier des planches reste vide');
      for (const i of IDS) assert.ok(r.err.includes(i), `${i} listée`);
      assert.match(r.err, /--maire/);
      assert.ok(!r.err.includes(SECRET) && !/sock|acces/.test(r.err), 'aucun socket, accès ni chemin');
    }
  });

  it('homonymes : ambigu, même échec (E6, H-1) ; --maire lève le doute', () => {
    const r = publierCli(R, HOMONYMES, { GC_AGENT: 'mayor-1' }, '--id', 'p1');
    assert.equal(r.code, 1);
    assert.deepEqual(contenu(R), []);
    assert.match(r.err, /plusieurs maires correspondent/);
    for (const i of ['projet-a/maire-1', 'projet-b/maire-4']) assert.ok(r.err.includes(i));
    // Ambigu : on ne passe pas à GC_TEMPLATE.
    assert.equal(publierCli(R, HOMONYMES, { GC_AGENT: 'mayor-1', GC_TEMPLATE: 'mayor-2' }, '--id', 'p2').code, 1);
    assert.deepEqual(contenu(R), []);
    assert.equal(publierCli(R, HOMONYMES, { GC_AGENT: 'mayor-1' }, '--id', 'p3', '--maire', 'projet-b/maire-4').code, 0);
    assert.equal(lireMeta(R, 'p3').maire, 'projet-b/maire-4');
  });

  it('--maire mal formé, inconnu ou trop long : refus, rien d’écrit, la valeur n’est pas recopiée (E7)', () => {
    for (const v of ['Projet-A/maire-1', 'x'.repeat(200), 'projet-a/maire-9', 'projet-a', 'projet-a/maire-1/x', '../etc/passwd', 'projet-a/maire-1\n']) {
      const r = publierCli(R, TROIS, { GC_AGENT: 'mayor-1' }, '--id', 'p1', '--maire', v);
      assert.equal(r.code, 1, v);
      assert.deepEqual(contenu(R), []);
      assert.ok(!(r.err.split(' parmi : ')[0] as string).includes(v), 'la valeur reçue n’est pas recopiée');
      assert.ok(r.err.includes('projet-a/maire-1'));
    }
    // À un seul maire aussi : un --maire qui n'est pas ce maire est refusé.
    assert.equal(publierCli(R, UN_SEUL, {}, '--id', 'p1', '--maire', 'projet-b/maire-3').code, 1);
    assert.deepEqual(contenu(R), []);
  });

  it('--maire sans valeur : erreur d’usage (2), rien d’écrit', () => {
    assert.equal(cli(R, TROIS, ['publier', HTML, '--titre', 'T', '--maire'], { GC_AGENT: 'mayor-1' }).code, 2);
    assert.equal(cli(R, TROIS, ['note', 'x', '--maire'], {}).code, 2);
    assert.deepEqual(contenu(R), []);
  });

  it('une note échoue de même : rien d’écrit', () => {
    for (const argv of [['note', 'texte'], ['note', '--lister'], ['note', '--retirer', 'abcd1234']]) {
      const r = cli(R, TROIS, argv, { GC_AGENT: 'inconnu' });
      assert.equal(r.code, 1, argv.join(' '));
      assert.match(r.err, /--maire/);
    }
    assert.deepEqual(contenu(R), []);
  });
});

describe('republier et coin d’un autre (AC-5, BR-7, D-4)', () => {
  let R: string;
  beforeEach(() => {
    R = racine();
  });

  it('republier garde le maire ; un autre maire sans --maire est refusé (E11) ; avec --maire la planche change, fil et révisions gardés (E12)', () => {
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-1' }, '--id', 'p1').code, 0);
    ajouter(R, 'p1', 'user', 'un commentaire');
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-1' }, '--id', 'p1').code, 0);
    assert.equal(lireMeta(R, 'p1').maire, 'projet-a/maire-1');
    assert.equal(lireMeta(R, 'p1').rev, 2);

    const refus = publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--id', 'p1');
    assert.equal(refus.code, 1);
    assert.match(refus.err, /--maire projet-a\/maire-2/);
    assert.equal(lireMeta(R, 'p1').rev, 2, 'rien n’est écrit');
    assert.equal(lireMeta(R, 'p1').maire, 'projet-a/maire-1');

    const ok = publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--id', 'p1', '--maire', 'projet-a/maire-2');
    assert.equal(ok.code, 0, ok.err);
    assert.equal(lireMeta(R, 'p1').maire, 'projet-a/maire-2');
    assert.equal(lireMeta(R, 'p1').rev, 3);
    assert.equal(fil(R, 'p1').length, 1, 'le fil est gardé');
    assert.deepEqual(versions(R, 'p1').map((v) => v.rev), [2, 1], 'les révisions sont gardées');
  });

  it('une planche sans clé appartient au premier maire : lui republie, un autre est refusé', () => {
    publier(R, Buffer.from('<p>1</p>'), 'Ancienne', 'ancienne'); // d'avant #94 : pas de clé
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--id', 'ancienne').code, 1);
    assert.ok(!('maire' in lireMeta(R, 'ancienne')));
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-1' }, '--id', 'ancienne').code, 0);
    assert.equal(lireMeta(R, 'ancienne').maire, 'projet-a/maire-1');
  });

  it('une planche neuve sous l’id du coin d’un autre maire est refusée', () => {
    const coin2 = idCoin('aujourdhui', 'projet-a/maire-2', ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3']);
    assert.equal(coin2, 'coin-8-projet-a-maire-2');
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-1' }, '--id', coin2).code, 1);
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-1' }, '--id', coin2, '--maire', 'projet-a/maire-2').code, 0, '--maire égal au maire du coin : accepté');
    assert.equal(lireMeta(R, coin2).maire, 'projet-a/maire-2');
    // Le coin du premier maire est `aujourdhui` : un autre maire ne peut pas le prendre.
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--id', 'aujourdhui').code, 1);
    assert.ok(!existsSync(join(R, 'aujourdhui')));
  });

  it('F-3 : l’id du coin de maire-1 n’accepte que lui, planche existante comprise, même avec --maire ; sa planche et sa méta restent intactes', () => {
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-1' }, '--coin').code, 0);
    const avant = lireMeta(R, 'aujourdhui');
    const avantHtml = readFileSync(join(R, 'aujourdhui', 'planche.html'), 'utf8');
    for (const plus of [[], ['--maire', 'projet-a/maire-2']]) {
      const refus = publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--id', 'aujourdhui', ...plus);
      assert.equal(refus.code, 1, plus.join(' '));
      assert.match(refus.err, /coin d’un autre maire|coin d'un autre maire/);
      assert.deepEqual(lireMeta(R, 'aujourdhui'), avant);
      assert.equal(readFileSync(join(R, 'aujourdhui', 'planche.html'), 'utf8'), avantHtml);
    }
    // voisins : le maire du coin republie par --coin, par --id, ou avec --maire <soi>
    for (const plus of [['--coin'], ['--id', 'aujourdhui'], ['--id', 'aujourdhui', '--maire', 'projet-a/maire-1']]) {
      assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-1' }, ...plus).code, 0, plus.join(' '));
    }
    assert.equal(lireMeta(R, 'aujourdhui').maire, 'projet-a/maire-1');
    assert.equal(lireMeta(R, 'aujourdhui').rev, 4);
  });

  it('F-8 : une clé `maire` écrite à plusieurs maires n’est pas recopiée à la republication quand la config revient à un seul maire ; à plusieurs, elle est gardée', () => {
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--id', 'p1').code, 0);
    assert.equal(lireMeta(R, 'p1').maire, 'projet-a/maire-2');
    // à plusieurs maires, republier garde la clé
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--id', 'p1').code, 0);
    assert.equal(lireMeta(R, 'p1').maire, 'projet-a/maire-2');
    // retour à un seul maire : la clé n'est plus recopiée
    [UN_SEUL, SECTION_MAIRE, {}].forEach((config, i) => {
      const id = `q${i}`;
      assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--id', id).code, 0);
      assert.equal(lireMeta(R, id).maire, 'projet-a/maire-2');
      assert.equal(publierCli(R, config, {}, '--id', id).code, 0);
      assert.ok(!('maire' in lireMeta(R, id)), id);
    });
    assert.equal(publierCli(R, UN_SEUL, {}, '--id', 'p1').code, 0);
    assert.ok(!('maire' in lireMeta(R, 'p1')));
    assert.equal(lireMeta(R, 'p1').rev, 3);
  });

  it('--coin : l’id du coin du maire de la session (H-2) ; --coin et --id différents : usage', () => {
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-1' }, '--coin').code, 0);
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--coin').code, 0);
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-3' }, '--coin').code, 0);
    assert.deepEqual(readdirSync(R).sort(), ['aujourdhui', 'coin-8-projet-a-maire-2', 'coin-8-projet-b-maire-3']);
    assert.equal(lireMeta(R, 'coin-8-projet-b-maire-3').maire, 'projet-b/maire-3');
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--coin', '--id', 'ailleurs').code, 2);
    assert.equal(publierCli(R, TROIS, { GC_AGENT: 'mayor-2' }, '--coin', '--id', 'coin-8-projet-a-maire-2').code, 0, 'même id : accepté');
    assert.ok(!existsSync(join(R, 'ailleurs')));
    // À un seul maire, --coin = planches.aujourdhui.
    const R2 = racine();
    assert.equal(publierCli(R2, UN_SEUL, {}, '--coin').code, 0);
    assert.deepEqual(readdirSync(R2), ['aujourdhui']);
  });
});

describe('notes au coin du maire (AC-6, BR-8, BR-17)', () => {
  let R: string;
  beforeEach(() => {
    R = racine();
  });

  it('chaque maire écrit, liste et retire dans son coin ; jamais dans celui d’un autre', () => {
    const a = cli(R, TROIS, ['note', 'note du un'], { GC_AGENT: 'mayor-1' });
    const b = cli(R, TROIS, ['note', 'note du deux'], { GC_AGENT: 'mayor-2' });
    assert.equal(a.code, 0, a.err);
    assert.equal(b.code, 0, b.err);
    assert.match(a.out, /^note [0-9a-f]{8} ajoutée au coin du maire projet-a\/maire-1 \(planche aujourdhui\)$/);
    assert.match(b.out, /\(planche coin-8-projet-a-maire-2\)$/);
    assert.deepEqual(notes(R, 'aujourdhui').map((x) => x.texte), ['note du un']);
    assert.deepEqual(notes(R, 'coin-8-projet-a-maire-2').map((x) => x.texte), ['note du deux']);

    const l1 = cli(R, TROIS, ['note', '--lister'], { GC_AGENT: 'mayor-1' });
    const l2 = cli(R, TROIS, ['note', '--lister'], { GC_AGENT: 'mayor-2' });
    assert.match(l1.out, /note du un/);
    assert.ok(!l1.out.includes('note du deux'));
    assert.match(l2.out, /note du deux/);
    assert.ok(!l2.out.includes('note du un'));
    assert.equal(cli(R, TROIS, ['note', '--lister'], { GC_AGENT: 'mayor-3' }).out, '', 'un coin vide');

    // Retirer : l'id d'une note d'un autre coin est inconnu pour ce maire.
    const idDeux = notes(R, 'coin-8-projet-a-maire-2')[0]?.id as string;
    const r = cli(R, TROIS, ['note', '--retirer', idDeux], { GC_AGENT: 'mayor-1' });
    assert.equal(r.code, 1);
    assert.match(r.err, /note inconnue/);
    assert.equal(notes(R, 'coin-8-projet-a-maire-2').length, 1);
    assert.equal(cli(R, TROIS, ['note', '--retirer', idDeux], { GC_AGENT: 'mayor-2' }).code, 0);
    assert.equal(notes(R, 'coin-8-projet-a-maire-2').length, 0);
  });

  it('--maire place la note au coin désigné (E15), avant ou après le texte', () => {
    assert.equal(cli(R, TROIS, ['note', '--maire', 'projet-a/maire-2', 'x'], {}).code, 0);
    assert.equal(cli(R, TROIS, ['note', 'y', '--maire', 'projet-b/maire-3'], { GC_AGENT: 'mayor-1' }).code, 0);
    assert.deepEqual(notes(R, 'coin-8-projet-a-maire-2').map((x) => x.texte), ['x']);
    assert.deepEqual(notes(R, 'coin-8-projet-b-maire-3').map((x) => x.texte), ['y']);
    assert.deepEqual(notes(R, 'aujourdhui'), []);
    assert.equal(cli(R, TROIS, ['note', '--lister', '--maire', 'projet-a/maire-2'], {}).out.includes('\tx'), true);
  });

  it('un seul maire : le coin `aujourdhui`, message d’avant, aucune variable de session exigée', () => {
    for (const config of [UN_SEUL, SECTION_MAIRE, {}]) {
      const r = cli(racine(), config, ['note', 'hello'], {});
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /^note [0-9a-f]{8} ajoutée au coin du maire \(planche aujourdhui\)$/);
    }
  });

  it('`planches.aujourdhui` d’une instance sert d’id au premier maire et de base à personne d’autre', () => {
    const l: Lieu = { ...lieu(R, TROIS), epinglee: 'mon-coin' };
    assert.equal(principal(['note', 'a'], l, () => {}, { GC_AGENT: 'mayor-1' }), 0);
    assert.equal(principal(['note', 'b'], l, () => {}, { GC_AGENT: 'mayor-2' }), 0);
    assert.deepEqual(notes(R, 'mon-coin').map((x) => x.texte), ['a']);
    assert.deepEqual(notes(R, 'coin-8-projet-a-maire-2').map((x) => x.texte), ['b']);
  });
});

describe('idCoin : identifiants de coin injectifs (AC-13, D-5)', () => {
  it('paires adverses : projet-a/b-maire-1 contre projet-a-b/maire-1', () => {
    const toutes = ['projet-z/premier', 'projet-a/b-maire-1', 'projet-a-b/maire-1'];
    const a = idCoin('aujourdhui', 'projet-a/b-maire-1', toutes);
    const b = idCoin('aujourdhui', 'projet-a-b/maire-1', toutes);
    assert.notEqual(a, b);
    assert.match(a, RE_ID);
    assert.match(b, RE_ID);
  });

  it('aucune collision sur un ensemble d’identités à tirets et à chiffres ; toutes conformes à RE_ID, 57 caractères au plus', () => {
    const mots = ['a', 'a-b', 'b', 'b-a', 'a-1', 'a-1-2', 'a1', 'x'.repeat(24), 'p-1', 'p', 'z9-a'];
    const toutes = ['premier/maire'];
    for (const p of mots) for (const m of mots) toutes.push(`${p}/${m}`);
    const ids = new Map<string, string>();
    for (const i of toutes.slice(1)) {
      assert.match(i, RE_IDENTITE);
      const id = idCoin('aujourdhui', i, toutes);
      assert.match(id, RE_ID);
      assert.ok(id.length <= 57, id);
      assert.equal(ids.get(id), undefined, `collision ${id} : ${ids.get(id)} et ${i}`);
      ids.set(id, i);
    }
    assert.equal(idCoin('aujourdhui', toutes[0] as string, toutes), 'aujourdhui');
  });

  it('un seul maire : toujours l’id épinglé ; identité invalide : erreur', () => {
    assert.equal(idCoin('aujourdhui', 'projet-a/maire-1', ['projet-a/maire-1']), 'aujourdhui');
    assert.throws(() => idCoin('aujourdhui', 'n-importe-quoi', ['a/b', 'c/d']), /invalide/);
  });
});

describe('lister : la colonne du maire (AC-7, BR-9)', () => {
  it('l’identité, ou vide pour une planche sans clé ou à clé hors forme ; à un maire comme à plusieurs', () => {
    const R = racine();
    publier(R, Buffer.from('<p>1</p>'), 'Sans clé', 'sans-cle');
    publier(R, Buffer.from('<p>1</p>'), 'Avec clé', 'avec-cle', { maire: 'projet-b/maire-3' });
    publier(R, Buffer.from('<p>1</p>'), 'Fautive', 'fautive');
    const f = join(R, 'fautive', 'meta.json');
    writeFileSync(f, JSON.stringify({ ...(JSON.parse(readFileSync(f, 'utf8')) as object), maire: 'Pas/Une/Identité' }));
    for (const config of [TROIS, UN_SEUL]) {
      const lignes = cli(R, config, ['lister'], {}).out.split('\n');
      const col = (id: string) => (lignes.find((l) => l.startsWith(`${id}\t`)) as string).split('\t');
      assert.equal(col('avec-cle')[4], 'projet-b/maire-3');
      assert.equal(col('avec-cle')[5], 'Avec clé');
      assert.equal(col('sans-cle')[4], '');
      assert.equal(col('fautive')[4], '');
      assert.equal(col('sans-cle').length, 6);
    }
  });
});

describe('aide', () => {
  it('dit --maire, --coin, $GC_AGENT et $GC_TEMPLATE', () => {
    const r = cli(racine(), TROIS, ['--help'], {});
    assert.equal(r.code, 0);
    for (const m of ['--maire', '--coin', 'GC_AGENT', 'GC_TEMPLATE']) assert.ok(r.out.includes(m), m);
  });
});
