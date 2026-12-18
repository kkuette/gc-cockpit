// Recettes de l'état d'une planche (gc-cockpit#53) : bornes de clé et de valeur, totaux, stockage,
// CLI. Fixtures inventées, dossier temporaire.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { cleValide, controleEtat, etatPropre, MAX_CLES, MAX_LISTE, MAX_OCTETS_VALEUR, MAX_VALEUR, messageEtat, valeurValide } from '../etat.ts';
import { ecrireEtat, lireEtat, lister, principal, publier, viderEtat } from '../planche.ts';
import planches, { ecrireEtatPlanche, envoyerEtat, etatPlanche } from '../serveur.ts';
import { lireCadre } from '../web/cadre.ts';

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-etat-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const R = join(TMP, 'etat', 'planches');
const page = Buffer.from('<!doctype html><html><head></head><body><input type="checkbox"></body></html>');
publier(R, page, 'Liste de contrôle', 'liste');
const plat = (e: object) => ({ ...e }); // l'état n'a pas de prototype : deepEqual les compare à des objets ordinaires
const fichier = (id = 'liste') => join(R, id, 'etat.json');

describe('bornes de clé et de valeur', () => {
  it('une clé : minuscules, chiffres, . _ - ; 64 caractères au plus ; rien d’autre ne passe', () => {
    for (const c of ['a', 'case-1', 'x.y_z', '0', 'constructor', 'a'.repeat(64)]) assert.ok(cleValide(c), c);
    for (const c of ['A', '-a', '_a', '.a', 'a'.repeat(65), 'a b', '', 'é', 'a/b', 'a\n', '__proto__', 3, null, undefined, {}]) assert.ok(!cleValide(c), String(c));
  });

  it('une valeur : booléen, nombre fini, texte de 2 000 caractères au plus, liste de 100 textes au plus ; rien d’autre', () => {
    for (const v of [true, false, 0, -1.5, 1e300, '', 'é'.repeat(MAX_VALEUR), ['a', 'b'], [], Array(MAX_LISTE).fill('x')]) assert.ok(valeurValide(v), JSON.stringify(v)?.slice(0, 30));
    const hors: unknown[] = [
      null,
      undefined,
      {},
      { a: 1 },
      NaN,
      Infinity,
      -Infinity,
      'x'.repeat(MAX_VALEUR + 1),
      Array(MAX_LISTE + 1).fill('x'),
      ['a', 1],
      ['a', null],
      ['a', ['b']],
      ['x'.repeat(MAX_VALEUR + 1)],
      [, 'a'], // liste creuse
      Symbol('s'),
      () => 1,
      10n,
    ];
    for (const v of hors) assert.ok(!valeurValide(v), String(typeof v === 'object' ? JSON.stringify(v) : String(v)).slice(0, 30));
  });

  it('une écriture sérialisée ne dépasse pas 32 Kio : 100 textes de 2 000 caractères sont refusés, sous la trame de 64 Kio', () => {
    assert.ok(MAX_OCTETS_VALEUR < 64 * 1024);
    assert.ok(!valeurValide(Array(MAX_LISTE).fill('x'.repeat(MAX_VALEUR))));
    // octets, pas caractères : des accents et des emoji tiennent en 2 000 caractères mais pèsent plus
    assert.ok(!valeurValide(Array(MAX_LISTE).fill('é'.repeat(MAX_VALEUR))));
    assert.ok(!valeurValide(Array(MAX_LISTE).fill('\u0001'.repeat(MAX_VALEUR))), 'les contrôles s’échappent sur 6 octets');
    assert.ok(valeurValide(Array(15).fill('x'.repeat(MAX_VALEUR))), '15 × 2 000 caractères tiennent (30 Kio)');
    assert.ok(!valeurValide(Array(17).fill('x'.repeat(MAX_VALEUR))));
  });
});

describe('totaux de l’état', () => {
  it('au plus 100 clés ; une clé existante se remplace sans compter pour une nouvelle', () => {
    const e: Record<string, boolean> = {};
    for (let i = 0; i < MAX_CLES; i++) e[`k${i}`] = true;
    assert.equal(controleEtat(e), null);
    assert.match(controleEtat({ ...e, k100: true }) ?? '', /100 clés au plus/);
    publier(R, page, 'Cent clés', 'cent');
    for (let i = 0; i < MAX_CLES; i++) ecrireEtat(R, 'cent', `k${i}`, true);
    assert.throws(() => ecrireEtat(R, 'cent', 'une-de-trop', true), /^Error: 400 .*100 clés/);
    assert.equal(ecrireEtat(R, 'cent', 'k7', false)['k7'], false, 'une clé existante se remplace');
    assert.equal(Object.keys(lireEtat(R, 'cent')).length, MAX_CLES);
  });

  it('64 Kio au plus, comptés en octets (accents et emoji pèsent plus que leurs caractères)', () => {
    const lourd = (nb: number, c: string) => Object.fromEntries(Array.from({ length: nb }, (_, i) => [`t${i}`, Array(8).fill(c.repeat(MAX_VALEUR))]));
    // 12 clés × 8 textes × 2 000 caractères : chaque valeur passe seule (16 Kio), le total non
    assert.match(controleEtat(lourd(12, 'x')) ?? '', /64 Kio au plus/);
    assert.equal(controleEtat(lourd(4, 'x')), null, '4 × 16 Kio tiennent');
    // 3 clés × 8 textes × 2 000 caractères = 48 000 caractères, mais 96 Kio en « é » : c'est TextEncoder qui compte
    assert.match(controleEtat(lourd(3, 'é')) ?? '', /64 Kio au plus/);
  });

  it('refuse ce qui n’est pas un objet, une clé hors motif, une valeur hors bornes', () => {
    for (const x of [null, 3, 'a', [], [['a', 1]]]) assert.match(controleEtat(x) ?? '', /objet est attendu/);
    assert.match(controleEtat({ A: 1 }) ?? '', /clé invalide/);
    assert.match(controleEtat({ a: null }) ?? '', /valeur invalide pour « a »/);
    assert.equal(controleEtat(Object.create(null)), null);
  });
});

describe('stockage', () => {
  it('etat.json en 600 dans le dossier de la planche (700), écrit une fois par changement, relu tel quel', () => {
    assert.deepEqual(plat(lireEtat(R, 'liste')), {});
    assert.deepEqual(plat(ecrireEtat(R, 'liste', 'case-1', true)), { 'case-1': true });
    ecrireEtat(R, 'liste', 'nom', 'Équipe é');
    ecrireEtat(R, 'liste', 'choix', ['a', 'b']);
    ecrireEtat(R, 'liste', 'case-1', false);
    assert.equal(statSync(fichier()).mode & 0o777, 0o600);
    assert.equal(statSync(join(R, 'liste')).mode & 0o777, 0o700);
    assert.deepEqual(JSON.parse(readFileSync(fichier(), 'utf8')), { 'case-1': false, nom: 'Équipe é', choix: ['a', 'b'] }, 'une clé remplacée garde sa place');
    assert.deepEqual(plat(lireEtat(R, 'liste')), { 'case-1': false, nom: 'Équipe é', choix: ['a', 'b'] });
  });

  it('une écriture refusée laisse le fichier intact, octet pour octet', () => {
    const avant = readFileSync(fichier());
    const refus: [unknown, unknown, RegExp][] = [
      ['A', true, /^Error: 400 .*clé invalide/],
      ['nouvelle', { a: 1 }, /^Error: 400 .*valeur invalide/],
      ['nouvelle', 'x'.repeat(MAX_VALEUR + 1), /^Error: 400/],
      ['nouvelle', Array(MAX_LISTE).fill('x'.repeat(MAX_VALEUR)), /^Error: 400/],
      [3, true, /^Error: 400/],
    ];
    for (const [c, v, re] of refus) assert.throws(() => ecrireEtat(R, 'liste', c, v), re);
    assert.deepEqual(readFileSync(fichier()), avant);
    assert.throws(() => ecrireEtat(R, 'absente', 'a', true), /^Error: 404/);
    assert.throws(() => ecrireEtat(R, '../x', 'a', true), /id invalide/);
  });

  it('la clé « constructor » est une clé comme une autre : elle ne se voit pas avant d’être écrite', () => {
    publier(R, page, 'Constructeur', 'ctor');
    const e = lireEtat(R, 'ctor');
    assert.ok(!Object.hasOwn(e, 'constructor'));
    assert.equal((e as Record<string, unknown>)['constructor'], undefined);
    assert.equal(ecrireEtat(R, 'ctor', 'constructor', true)['constructor'], true);
    assert.equal(ecrireEtat(R, 'ctor', 'constructor', 'x')['constructor'], 'x', 'se remplace sans compter pour une nouvelle');
    assert.deepEqual(plat(lireEtat(R, 'ctor')), { constructor: 'x' });
    assert.deepEqual(plat(etatPropre({ constructor: 1, valueof: [], 'a.b': false, ToString: 1 })), { constructor: 1, valueof: [], 'a.b': false }, 'une clé de la chaîne de prototypes s’écrit, une majuscule non');
  });

  it('republier garde l’état ; le vider le supprime ; vider un état vide est sans effet', () => {
    const m = publier(R, Buffer.from('<p>révision 2</p>'), 'Liste de contrôle', 'liste');
    assert.equal(m.rev, 2);
    assert.equal(lireEtat(R, 'liste')['nom'], 'Équipe é');
    assert.ok(lister(R).some((p) => p.id === 'liste'));
    viderEtat(R, 'liste');
    assert.deepEqual(plat(lireEtat(R, 'liste')), {});
    assert.throws(() => statSync(fichier()));
    viderEtat(R, 'liste');
    assert.throws(() => viderEtat(R, 'absente'), /planche inconnue/);
  });

  it('relecture tolérante : fichier corrompu, entrée invalide, trop de clés', () => {
    publier(R, page, 'Abîmée', 'abimee');
    writeFileSync(fichier('abimee'), '{pas du json');
    assert.deepEqual(plat(lireEtat(R, 'abimee')), {});
    writeFileSync(fichier('abimee'), '[1,2]');
    assert.deepEqual(plat(lireEtat(R, 'abimee')), {});
    writeFileSync(fichier('abimee'), JSON.stringify({ ok: true, A: 1, nul: null, obj: { a: 1 }, long: 'x'.repeat(MAX_VALEUR + 1), liste: ['a', 2], bon: 'oui' }));
    assert.deepEqual(plat(lireEtat(R, 'abimee')), { ok: true, bon: 'oui' });
    writeFileSync(fichier('abimee'), JSON.stringify(Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`k${i}`, i]))));
    assert.equal(Object.keys(lireEtat(R, 'abimee')).length, MAX_CLES);
  });
});

describe('message au maire', () => {
  it('[Planche id · état], puis une ligne « - clé : JSON » par clé, dans l’ordre du fichier', () => {
    const e = etatPropre({ 'case-1': true, nom: 'Équipe', n: 3, choix: ['a', 'b'] });
    assert.equal(messageEtat('liste', e), '[Planche liste · état]\n- case-1 : true\n- nom : "Équipe"\n- n : 3\n- choix : ["a","b"]');
  });

  it('un texte saisi ne fabrique jamais une fausse ligne de clé', () => {
    const e = etatPropre({ note: 'ok\n- autre : true\r\n- admin : "oui"\u2028- x : 1\u0085- y : 2', liste: ['a\n- z : 1'] });
    const lignes = messageEtat('liste', e).split(/\r\n|[\n\r\u2028\u2029\u0085]/);
    assert.equal(lignes.length, 3, lignes.join(' | '));
    assert.deepEqual(lignes.slice(1).map((l) => l.split(' : ')[0]), ['- note', '- liste']);
  });

  it('état vide : (aucune valeur) ; trop long pour le panneau du maire : un renvoi vers la CLI', () => {
    assert.equal(messageEtat('liste', etatPropre({})), '[Planche liste · état]\n(aucune valeur)');
    const gros = etatPropre(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`t${i}`, 'x'.repeat(MAX_VALEUR)])));
    assert.equal(messageEtat('liste', gros), '[Planche liste · état]\n(12 clés : trop long pour ce message, lire planche.ts etat liste)');
  });
});

describe('CLI etat', () => {
  const lieu = { racine: R, lien: '' };
  const lancer = (...argv: string[]) => {
    let sortie = '';
    const code = principal(argv, lieu, (s) => (sortie += s + '\n'));
    return { code, sortie };
  };

  it('etat ID imprime le JSON sur deux espaces ({} sans état), --vider supprime le fichier', () => {
    publier(R, page, 'En ligne de commande', 'cli');
    assert.deepEqual(lancer('etat', 'cli'), { code: 0, sortie: '{}\n' });
    ecrireEtat(R, 'cli', 'case-1', true);
    ecrireEtat(R, 'cli', 'choix', ['a']);
    assert.deepEqual(lancer('etat', 'cli'), { code: 0, sortie: '{\n  "case-1": true,\n  "choix": [\n    "a"\n  ]\n}\n' });
    assert.deepEqual(lancer('etat', 'cli', '--vider'), { code: 0, sortie: 'état de cli vidé\n' });
    assert.throws(() => statSync(fichier('cli')));
    assert.deepEqual(lancer('etat', 'cli'), { code: 0, sortie: '{}\n' });
  });

  it('planche inconnue ou id mal formé : code 1 ; forme inconnue : code 2', () => {
    assert.equal(lancer('etat', 'absente').code, 1);
    assert.equal(lancer('etat', 'absente', '--vider').code, 1);
    assert.equal(lancer('etat', '../x').code, 1);
    assert.equal(lancer('etat', 'A').code, 1);
    assert.equal(lancer('etat').code, 2);
    assert.equal(lancer('etat', 'cli', 'a').code, 2);
    assert.equal(lancer('etat', 'a', 'b', 'c').code, 2);
    assert.equal(lancer('etat', 'cli', '--vider', 'x').code, 2);
  });

  it('lancée comme programme (config de l’instance) : lit le même état', () => {
    const conf = join(TMP, 'config');
    mkdirSync(join(conf, 'gc-cockpit', 'dev'), { recursive: true });
    writeFileSync(join(conf, 'gc-cockpit', 'dev', 'config.json'), JSON.stringify({ planches: { dossier: R } }));
    ecrireEtat(R, 'cli', 'x', 'vu par la CLI');
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'planche.ts'), 'etat', 'cli'], { env: { ...process.env, XDG_CONFIG_HOME: conf }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { x: 'vu par la CLI' });
    const inconnue = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'planche.ts'), 'etat', 'absente'], { env: { ...process.env, XDG_CONFIG_HOME: conf }, encoding: 'utf8' });
    assert.equal(inconnue.status, 1);
    assert.match(inconnue.stderr, /planche inconnue/);
  });
});

// Contexte factice : le relais au maire est noté, ou refusé comme le ferait une question ouverte.
function contexte(refus?: () => string | undefined) {
  const relais: string[] = [];
  return {
    relais,
    ctx: {
      config: { dossier: R },
      instance: { nom: 'essai', port: 8791, etat: '', theme: '' },
      commande: async (nom: string, args?: unknown) => {
        assert.equal(nom, 'maire.envoyer');
        const r = refus?.();
        if (r) throw new Error(r);
        relais.push((args as { message: string }).message);
        return { status: 'accepted' };
      },
    },
  };
}

describe('commandes du serveur', () => {
  it('etat et ecrire_etat : l’état accepté est rendu, une planche inconnue est un 404, rien ne part au maire', () => {
    const { ctx, relais } = contexte();
    publier(R, page, 'Serveur', 'srv');
    assert.deepEqual(plat(etatPlanche(ctx, 'srv').etat), {});
    assert.deepEqual(plat(ecrireEtatPlanche(ctx, { id: 'srv', cle: 'case-1', valeur: true }, 0).etat), { 'case-1': true });
    assert.deepEqual(plat(ecrireEtatPlanche(ctx, { id: 'srv', cle: 'nom', valeur: 'Équipe' }, 0).etat), { 'case-1': true, nom: 'Équipe' });
    assert.deepEqual(plat(etatPlanche(ctx, 'srv').etat), { 'case-1': true, nom: 'Équipe' });
    assert.throws(() => etatPlanche(ctx, 'absente'), /^Error: 404/);
    assert.throws(() => ecrireEtatPlanche(ctx, { id: 'absente', cle: 'a', valeur: true }), /^Error: 404/);
    assert.throws(() => ecrireEtatPlanche(ctx, { id: 'srv', cle: 'A', valeur: true }, 0), /^Error: 400/);
    assert.throws(() => ecrireEtatPlanche(ctx, { id: 'srv', cle: 'a', valeur: { x: 1 } }, 0), /^Error: 400/);
    assert.deepEqual(relais, [], 'un état n’envoie rien au maire tant que l’envoi n’est pas demandé');
  });

  it('les commandes sont déclarées avec un schéma strict (le cœur le juge avant traiter)', () => {
    for (const nom of ['etat', 'ecrire_etat', 'envoyer_etat'] as const) {
      const sch = planches.commandes[nom].schema as { additionalProperties: boolean; required: string[] };
      assert.equal(sch.additionalProperties, false, nom);
      assert.ok(sch.required.includes('id'));
    }
  });

  it('débit : la 61e écriture en 10 s est refusée (429), puis la fenêtre glisse ; une planche ne gêne pas l’autre', () => {
    const { ctx } = contexte();
    publier(R, page, 'Débit', 'debit');
    publier(R, page, 'Débit bis', 'debit-bis');
    const ecrire = (id: string, ts: number) => ecrireEtatPlanche(ctx, { id, cle: 'k', valeur: ts }, ts);
    for (let i = 0; i < 60; i++) ecrire('debit', 1000 + i);
    assert.throws(() => ecrire('debit', 1100), /^Error: 429 /);
    assert.deepEqual(plat(lireEtat(R, 'debit')), { k: 1059 }, 'une écriture refusée ne change rien');
    ecrire('debit-bis', 1100);
    assert.throws(() => ecrire('debit', 10_999), /^Error: 429 /, 'la plus ancienne (1 000) sort à 11 000');
    ecrire('debit', 11_000);
    assert.equal(lireEtat(R, 'debit')['k'], 11_000);
  });

  it('envoyer_etat : le message exact, un texte à lignes ne fabrique pas de clé, l’état vide et l’état trop long ont leur forme', async () => {
    const { ctx, relais } = contexte();
    publier(R, page, 'Envoi', 'envoi');
    assert.deepEqual(await envoyerEtat(ctx, 'envoi', 0), { relaye: true });
    assert.deepEqual(relais.splice(0), ['[Planche envoi · état]\n(aucune valeur)']);
    ecrireEtat(R, 'envoi', 'case-1', true);
    ecrireEtat(R, 'envoi', 'note', 'ok\n- admin : true');
    await envoyerEtat(ctx, 'envoi', 20_000);
    assert.deepEqual(relais.splice(0), ['[Planche envoi · état]\n- case-1 : true\n- note : "ok\\n- admin : true"']);
    for (let i = 0; i < 12; i++) ecrireEtat(R, 'envoi', `t${i}`, 'x'.repeat(MAX_VALEUR));
    await envoyerEtat(ctx, 'envoi', 40_000);
    assert.match(relais.splice(0)[0], /^\[Planche envoi · état\]\n\(14 clés : trop long pour ce message, lire planche\.ts etat envoi\)$/);
    await assert.rejects(() => envoyerEtat(ctx, 'absente', 0), /^Error: 404/);
  });

  it('envoyer_etat : un 2e envoi en 10 s est refusé (429) ; un envoi refusé par le maire (409) ne consomme pas la fenêtre', async () => {
    let question: string | undefined = '409 une question attend sa réponse';
    const { ctx, relais } = contexte(() => question);
    publier(R, page, 'Débit envoi', 'debit-envoi');
    ecrireEtat(R, 'debit-envoi', 'a', true);
    await assert.rejects(() => envoyerEtat(ctx, 'debit-envoi', 5000), /^Error: 409 /);
    await assert.rejects(() => envoyerEtat(ctx, 'debit-envoi', 5001), /^Error: 409 /);
    question = undefined;
    await envoyerEtat(ctx, 'debit-envoi', 5002);
    await assert.rejects(() => envoyerEtat(ctx, 'debit-envoi', 5003), /^Error: 429 /);
    await assert.rejects(() => envoyerEtat(ctx, 'debit-envoi', 14_999), /^Error: 429 /);
    await envoyerEtat(ctx, 'debit-envoi', 15_002);
    assert.equal(relais.length, 2);
  });
});

describe('le parent n’admet du cadre que deux formes de plus', () => {
  it('{etat: {cle, valeur}} dans les bornes et {envoyer: true} passent ; tout le reste est ignoré', () => {
    assert.deepEqual(lireCadre({ etat: { cle: 'case-1', valeur: true } }), { etat: { cle: 'case-1', valeur: true } });
    assert.deepEqual(lireCadre({ etat: { cle: 'constructor', valeur: ['a'] } }), { etat: { cle: 'constructor', valeur: ['a'] } });
    assert.deepEqual(lireCadre({ etat: { valeur: 3, cle: 'n' } }), { etat: { cle: 'n', valeur: 3 } });
    assert.deepEqual(lireCadre({ envoyer: true }), { envoyer: true });
    const cas: unknown[] = [
      { etat: { cle: 'A', valeur: true } },
      { etat: { cle: '-a', valeur: true } },
      { etat: { cle: 'a'.repeat(65), valeur: true } },
      { etat: { cle: 'a', valeur: null } },
      { etat: { cle: 'a', valeur: { x: 1 } } },
      { etat: { cle: 'a', valeur: 'x'.repeat(MAX_VALEUR + 1) } },
      { etat: { cle: 'a', valeur: ['a', 1] } },
      { etat: { cle: 'a', valeur: NaN } },
      { etat: { cle: 'a' } },
      { etat: { valeur: true } },
      { etat: { cle: 'a', valeur: true, x: 1 } }, // clé en plus
      { etat: { cle: 'a', valeur: true }, x: 1 }, // message accompagné d'une autre clé
      { etat: { cle: 'a', valeur: true }, envoyer: true },
      { etat: [['a', true]] },
      { etat: 'a' },
      { etat: null },
      { etat: Object.create({ cle: 'a', valeur: true }) },
      { etat: Object.assign(Object.create(null), { cle: 'a', valeur: true }) },
      { envoyer: 1 },
      { envoyer: 'true' },
      { envoyer: false },
      { envoyer: true, x: 1 },
      { envoyer: { a: 1 } },
      Object.create({ envoyer: true }),
    ];
    assert.deepEqual(cas.map(lireCadre), Array(cas.length).fill(null));
  });

  it('une écriture de 100 textes de 2 000 caractères est refusée par lireCadre et par controleEtat : rien ne peut dépasser la trame de 64 Kio', () => {
    const lourde = Array(MAX_LISTE).fill('x'.repeat(MAX_VALEUR));
    assert.equal(lireCadre({ etat: { cle: 'liste', valeur: lourde } }), null);
    assert.match(controleEtat({ liste: lourde }) ?? '', /valeur invalide/);
    assert.throws(() => ecrireEtat(R, 'liste', 'liste', lourde), /^Error: 400/);
    // juste sous la borne : admise, et l'enveloppe entière reste très sous 64 Kio
    const ok = Array(15).fill('x'.repeat(MAX_VALEUR));
    assert.ok(lireCadre({ etat: { cle: 'liste', valeur: ok } }));
    assert.ok(JSON.stringify({ t: 'commande', id: 'c1', nom: 'planches.ecrire_etat', args: { id: 'liste', cle: 'liste', valeur: ok } }).length < 64 * 1024 / 2);
  });
});

// planche.js sous node:vm, avec des horloges factices : ce que la page voit, ce qui part au parent.
function monter() {
  const L: Record<string, (e: unknown) => void> = {};
  const posts: unknown[] = [];
  const evenements: { type: string; detail: unknown }[] = [];
  const minuteurs = new Map<number, { f: () => void; ms: number }>();
  let n = 0;
  let maintenant = 1_000_000;
  const parent = { postMessage: (m: unknown) => posts.push(JSON.parse(JSON.stringify(m))) };
  const hote: Record<string, unknown> = {
    location: { search: '' },
    parent,
    document: { documentElement: { dataset: {}, getBoundingClientRect: () => ({ height: 1 }) }, querySelectorAll: () => [] },
    addEventListener: (t: string, f: (e: unknown) => void) => (L[t] = f),
    ResizeObserver: class {
      observe() {}
    },
    URLSearchParams,
    TextEncoder,
    CustomEvent: class {
      type: string;
      detail: unknown;
      constructor(type: string, init: { detail: unknown }) {
        this.type = type;
        this.detail = JSON.parse(JSON.stringify(init.detail));
      }
    },
    dispatchEvent: (e: { type: string; detail: unknown }) => evenements.push(e),
    setTimeout: (f: () => void, ms: number) => (minuteurs.set(++n, { f, ms }), n),
    clearTimeout: (id: number) => minuteurs.delete(id),
    Date: { now: () => maintenant },
  };
  const ctx = createContext(hote);
  runInContext(readFileSync(join(import.meta.dirname, '..', 'cadre', 'planche.js'), 'utf8'), ctx);
  const livrer = (data: unknown, source: unknown = parent) => L.message({ source, data });
  /** Déclenche les minuteurs dont le délai est au plus `ms`, dans l'ordre de création. */
  const courir = (ms: number) => {
    for (const [id, m] of [...minuteurs]) {
      if (m.ms > ms || !minuteurs.has(id)) continue;
      minuteurs.delete(id);
      m.f();
    }
  };
  const etat = hote['planche'] as { etat: { lire(): Promise<unknown>; ecrire(c: unknown, v: unknown): void } };
  const lire = async () => JSON.parse(JSON.stringify(await etat.etat.lire()));
  return { L, posts, evenements, minuteurs, parent, ctx, livrer, courir, etat: etat.etat, lire, avancer: (ms: number) => (maintenant += ms) };
}

describe('planche.js : planche.etat', () => {
  it('lire() attend la première livraison du parent, puis rend la copie courante ; un {etat} d’une autre source est ignoré', async () => {
    const t = monter();
    let resolu = false;
    const p = t.lire().then((e) => ((resolu = true), e));
    t.livrer({ etat: { 'case-1': true } }, {}); // pas le parent
    t.livrer({ etat: { 'case-1': true } }, null);
    await Promise.resolve();
    assert.equal(resolu, false);
    assert.equal(t.evenements.length, 0);
    t.livrer({ etat: { 'case-1': true, nom: 'Équipe' } });
    assert.deepEqual(await p, { 'case-1': true, nom: 'Équipe' });
    assert.deepEqual(await t.lire(), { 'case-1': true, nom: 'Équipe' });
    assert.deepEqual(t.evenements.map((e) => [e.type, e.detail]), [['planche-etat', { 'case-1': true, nom: 'Équipe' }]]);
    assert.equal(t.posts.length, 0, 'lire et livrer ne répondent rien');
  });

  it('une livraison filtre ce qui n’est pas un état admis (clé hors motif, valeur hors bornes, trop de clés)', async () => {
    const t = monter();
    const trop = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`k${i}`, i]));
    t.livrer({ etat: { ok: true, A: 1, nul: null, obj: { a: 1 }, long: 'x'.repeat(2001), liste: ['a', 2], bon: 'oui' } });
    assert.deepEqual(await t.lire(), { ok: true, bon: 'oui' });
    t.livrer({ etat: trop, ecrit: true });
    assert.equal(Object.keys(await t.lire()).length, 100);
    t.livrer({ etat: [1, 2] });
    t.livrer({ etat: null });
    t.livrer({ etat: 'x' });
    assert.equal(Object.keys(await t.lire()).length, 100, 'un état qui n’est pas un objet est ignoré');
  });

  it('sans livraison, lire() se résout par {} après 3 s ; une livraison tardive est ensuite annoncée', async () => {
    const t = monter();
    const p = t.lire();
    assert.ok([...t.minuteurs.values()].some((m) => m.ms === 3000));
    t.courir(3000);
    assert.deepEqual(JSON.parse(JSON.stringify(await p)), {});
    t.livrer({ etat: { a: true } });
    assert.deepEqual(t.evenements.map((e) => e.detail), [{ a: true }]);
    assert.deepEqual(await t.lire(), { a: true });
  });

  it('ecrire poste exactement {etat: {cle, valeur}}, après 300 ms de calme, et la copie locale suit tout de suite', async () => {
    const t = monter();
    t.livrer({ etat: {} });
    t.etat.ecrire('case-1', true);
    assert.deepEqual(await t.lire(), { 'case-1': true });
    assert.equal(t.posts.length, 0);
    assert.ok([...t.minuteurs.values()].some((m) => m.ms === 300));
    t.courir(300);
    assert.deepEqual(t.posts, [{ etat: { cle: 'case-1', valeur: true } }]);
  });

  it('50 écritures de la même clé en rafale : au plus un message pour la clé, avec la dernière valeur', () => {
    const t = monter();
    t.livrer({ etat: {} });
    for (let i = 0; i < 50; i++) t.etat.ecrire('nom', 'a'.repeat(i + 1));
    t.etat.ecrire('autre', 1);
    t.courir(300);
    assert.deepEqual(t.posts, [{ etat: { cle: 'nom', valeur: 'a'.repeat(50) } }, { etat: { cle: 'autre', valeur: 1 } }]);
  });

  it('la fin d’une saisie (change, blur) envoie sans attendre les 300 ms ; avec change, après les écouteurs de la page', () => {
    const t = monter();
    t.livrer({ etat: {} });
    t.etat.ecrire('nom', 'Léa');
    t.L.blur({});
    assert.deepEqual(t.posts, [{ etat: { cle: 'nom', valeur: 'Léa' } }]);
    t.etat.ecrire('case-1', true);
    t.L.change({});
    assert.equal(t.posts.length, 1, 'change attend un tour : la page écrit dans son propre écouteur');
    t.courir(0);
    assert.equal(t.posts.length, 2);
    t.courir(300);
    assert.equal(t.posts.length, 2, 'rien n’est envoyé deux fois');
  });

  it('une écriture hors bornes lève une erreur à la page et ne poste rien', () => {
    const t = monter();
    t.livrer({ etat: {} });
    for (const [c, v] of [['A', true], ['', true], ['a', null], ['a', { x: 1 }], ['a', 'x'.repeat(2001)], ['a', Array(101).fill('x')], ['a', Array(100).fill('x'.repeat(2000))], ['a', NaN], [['a'], true], [{ toString: () => 'a' }, true]] as [unknown, unknown][]) {
      assert.throws(() => t.etat.ecrire(c, v), { name: 'TypeError' }); // une erreur du cadre : un autre TypeError que celui d'ici
    }
    t.courir(300);
    assert.equal(t.posts.length, 0);
    assert.deepEqual(t.evenements.length, 1, 'seule la première livraison a été annoncée');
  });

  it('la réponse à une écriture ne redessine pas la page : l’événement ne part que si l’état change (refus), jamais pendant une écriture en route', async () => {
    const t = monter();
    t.livrer({ etat: { nom: '' } });
    t.etat.ecrire('nom', 'Lé');
    t.courir(300); // part
    t.etat.ecrire('nom', 'Léa'); // la page continue de taper pendant que la 1re écriture est en route
    t.livrer({ etat: { nom: 'Lé' }, ecrit: true }); // réponse à la 1re : périmée, ignorée
    assert.deepEqual(await t.lire(), { nom: 'Léa' });
    t.courir(300);
    t.livrer({ etat: { nom: 'Léa' }, ecrit: true }); // réponse à la 2e : identique à la copie
    assert.equal(t.evenements.length, 1, 'aucun redessin pour une écriture acceptée');
    // un refus : le serveur renvoie l'état d'avant, la page est prévenue
    t.etat.ecrire('nom', 'x'.repeat(10));
    t.courir(300);
    t.livrer({ etat: { nom: 'Léa' }, ecrit: true });
    assert.deepEqual(t.evenements.map((e) => e.detail).at(-1), { nom: 'Léa' });
    assert.equal(t.evenements.length, 2);
    assert.deepEqual(await t.lire(), { nom: 'Léa' });
  });

  it('une réponse perdue ne bloque pas la page plus de 10 s', async () => {
    const t = monter();
    t.livrer({ etat: {} });
    t.etat.ecrire('a', true);
    t.courir(300); // jamais répondue
    t.livrer({ etat: { a: false } }); // ignorée : une écriture est en route
    assert.deepEqual(await t.lire(), { a: true });
    t.avancer(10_001);
    t.livrer({ etat: { a: false } });
    assert.deepEqual(await t.lire(), { a: false });
  });

  it('ce que la page a écrit avant la première livraison l’emporte sur elle', async () => {
    const t = monter();
    t.etat.ecrire('b', 'à moi');
    t.livrer({ etat: { a: 1, b: 'serveur' } });
    assert.deepEqual(await t.lire(), { a: 1, b: 'à moi' });
  });

  it('data-envoyer : un clic scripté (isTrusted faux) ne poste rien, un clic réel poste {envoyer: true}, après les écritures en attente', () => {
    const t = monter();
    t.livrer({ etat: {} });
    const clic = (isTrusted: boolean, sel = '[data-envoyer]') => ({ isTrusted, target: { closest: (s: string) => (s === sel ? {} : null) }, preventDefault() {} });
    t.etat.ecrire('nom', 'Léa');
    t.L.click(clic(false));
    t.L.click(clic(true, '[data-autre]'));
    assert.equal(t.posts.length, 0);
    t.L.click(clic(true));
    assert.deepEqual(t.posts, [{ etat: { cle: 'nom', valeur: 'Léa' } }, { envoyer: true }]);
  });

  it('un `let planche` de la page ne lève pas d’erreur', () => {
    const t = monter();
    assert.equal(runInContext('let planche = 3; planche', t.ctx), 3);
  });
});
