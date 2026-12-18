// Pièces jointes d'un maire en pod, côté page (gc-cockpit#114, E-11 et E-12 ; REQ-006, REQ-015, REQ-019, US-2, OQ-004) : `televerser` et
// `joindre` sous node (commande injectée), puis le rendu de la page par le harnais de `reference-101.ts`. Données inventées.
// « Non vu dans un navigateur » : le pod n'en a pas. Le rendu est statique (aucun effet ne tourne) : la zone d'erreur de la saisie et la
// demande d'adresse de la bulle se prouvent par les fonctions que la page appelle et par la lecture de ce que la source leur passe.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { composer, ligne, MAX_PIECES, PIECES_SANS_PARTAGE, separer } from '../regles-pieces.ts';
import { adresseDePiece, affichees, enCours, joindre, lirePuces, pretes, retirer, televerser, type Fichier } from '../web/pieces.ts';
import { chargerRendu, type Rendu } from './reference-101.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
const fichier = (nom = 'a.png'): Fichier => ({ name: nom, size: PNG.length, arrayBuffer: async () => PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.length) as ArrayBuffer });
const comme = (f: Fichier) => ({ ...f, type: '' }) as unknown as File;
const FERME = `503 ${PIECES_SANS_PARTAGE}`;
const PIECE = { id: '0123456789abcdef', jour: '2026-12-15', nom: 'a.png', type: 'image/png', taille: PNG.length };

type Appel = { nom: string; args: Record<string, unknown> };
// Une commande qui note ses appels et répond comme le serveur ; `debut` peut être remplacée (refus, attente tenue).
function faux(debut?: (args: Record<string, unknown>) => Promise<unknown>) {
  const appels: Appel[] = [];
  const commande = async (nom: string, args: unknown) => {
    const a = args as Record<string, unknown>;
    appels.push({ nom, args: a });
    if (nom === 'maire.piece_debut') return debut ? debut(a) : { id: PIECE.id };
    if (nom === 'maire.piece_fin') return PIECE;
    return {};
  };
  return { appels, commande };
}
// Attend (au plus 2 s) que la condition soit vraie : le téléversement enchaîne plusieurs promesses et lectures, un nombre fixe de tours serait fragile.
const jusqua = async (cond: () => boolean) => {
  for (let i = 0; i < 400 && !cond(); i++) await new Promise<void>((r) => setTimeout(r, 5));
  assert.ok(cond(), 'condition jamais vraie');
};
const tick = () => new Promise<void>((r) => setTimeout(r, 20)); // pour prouver qu'il ne se passe RIEN d'autre
const vider = (maire: string) => {
  for (const p of [...lirePuces(maire)]) retirer(p, async () => ({}));
};

describe('#114 E-11 : `televerser` — le champ `maire` ne va que sur `piece_debut`, et seulement s’il est explicite', () => {
  it('maire explicite : `piece_debut` le porte ; morceaux, fin : jamais', async () => {
    const f = faux();
    await televerser(fichier(), f.commande, undefined, undefined, { maire: 'projet-a/maire-1' });
    assert.deepEqual(
      f.appels.map((a) => a.nom),
      ['maire.piece_debut', 'maire.piece_morceau', 'maire.piece_fin'],
    );
    assert.equal(f.appels[0].args.maire, 'projet-a/maire-1');
    for (const a of f.appels.slice(1)) assert.ok(!('maire' in a.args), `${a.nom} sans champ maire`);
  });

  it('annulation (signal) : `piece_annuler` n’a pas de champ `maire`', async () => {
    const ctrl = new AbortController();
    const f = faux();
    const commande = async (nom: string, args: unknown) => {
      const r = await f.commande(nom, args);
      if (nom === 'maire.piece_debut') ctrl.abort(); // arrêt entre le début et le premier morceau
      return r;
    };
    await assert.rejects(televerser(fichier(), commande, undefined, ctrl.signal, { maire: 'projet-a/maire-1' }), /interrompu/);
    const annul = f.appels.find((a) => a.nom === 'maire.piece_annuler');
    assert.ok(annul && !('maire' in annul.args), 'piece_annuler partie, sans `maire`');
  });

  it('maire d’origine (absent ou vide) : la trame d’avant, à la clé près — aucun `maire` nulle part', async () => {
    for (const opts of [undefined, {}, { maire: '' }]) {
      const f = faux();
      await televerser(fichier(), f.commande, undefined, undefined, opts);
      assert.deepEqual(
        f.appels.map((a) => Object.keys(a.args).sort()),
        [['nom', 'taille', 'type'], ['donnees', 'id', 'rang'], ['id', 'sha256']],
        JSON.stringify(opts),
      );
    }
  });

  it('`debute` est appelé dès la réponse de `piece_debut`, avant tout morceau ; jamais si le début est refusé', async () => {
    const ordre: string[] = [];
    const f = faux();
    const commande = async (nom: string, args: unknown) => {
      ordre.push(nom);
      return f.commande(nom, args);
    };
    await televerser(fichier(), commande, undefined, undefined, { debute: () => ordre.push('debute') });
    assert.deepEqual(ordre, ['maire.piece_debut', 'debute', 'maire.piece_morceau', 'maire.piece_fin']);
    let appele = false;
    const refus = faux(async () => Promise.reject(new Error(FERME)));
    await assert.rejects(televerser(fichier(), refus.commande, undefined, undefined, { debute: () => (appele = true) }), (e: Error) => e.message === FERME);
    assert.equal(appele, false);
  });

  it('l’empreinte est calculée après le début : un fichier mauvais ou refusé n’attend pas de calcul, la fin porte la bonne empreinte', async () => {
    const f = faux();
    await televerser(fichier(), f.commande);
    const attendu = (await import('node:crypto')).createHash('sha256').update(PNG).digest('hex');
    assert.equal(f.appels.at(-1)?.args.sha256, attendu);
  });
});

describe('#114 E-11 : `joindre` — refus sans partage : aucune puce affichée, ni restante', () => {
  it('pendant l’attente : la puce est comptée (Envoyer désactivé), jamais affichée ; le refus la retire et appelle `auRefus`', async () => {
    const maire = 'projet-a/maire-1';
    let finir!: () => void;
    const f = faux(
      () =>
        new Promise((_, rejeter) => {
          finir = () => rejeter(new Error(FERME));
        }),
    );
    const textes: string[] = [];
    assert.equal(joindre([comme(fichier())], f.commande, maire, (t) => textes.push(t)), null);
    await jusqua(() => f.appels.length === 1);
    assert.equal(lirePuces(maire).length, 1, 'comptée (borne de 10)');
    assert.equal(affichees(maire).length, 0, 'jamais affichée');
    assert.equal(enCours(maire), true, 'le bouton Envoyer reste désactivé');
    assert.equal(pretes(maire).length, 0);
    finir();
    await jusqua(() => textes.length === 1);
    await tick();
    assert.deepEqual(textes, [PIECES_SANS_PARTAGE]);
    assert.equal(lirePuces(maire).length, 0, 'plus aucune puce');
    assert.equal(affichees(maire).length, 0);
    assert.equal(enCours(maire), false);
    assert.equal(f.appels.length, 1, 'ni morceau ni fin ni annulation : une seule commande');
    assert.equal(f.appels[0].args.maire, maire);
  });

  it('un refus coiffé d’un code ou d’un préfixe est reconnu (`includes`), et `auRefus` reçoit le texte constant', async () => {
    const maire = 'projet-a/maire-2';
    const f = faux(async () => Promise.reject(new Error(`[503] ${FERME} (ville essai)`)));
    const textes: string[] = [];
    joindre([comme(fichier())], f.commande, maire, (t) => textes.push(t));
    await jusqua(() => textes.length === 1);
    assert.deepEqual(textes, [PIECES_SANS_PARTAGE]);
    assert.equal(lirePuces(maire).length, 0);
  });

  it('le refus n’est pas mémorisé : un second ajout interroge le serveur, et un dossier configuré entre-temps s’accepte sans recharger', async () => {
    const maire = 'projet-a/maire-3';
    let configure = false;
    const f = faux(async () => (configure ? { id: PIECE.id } : Promise.reject(new Error(FERME))));
    const textes: string[] = [];
    joindre([comme(fichier())], f.commande, maire, (t) => textes.push(t));
    await jusqua(() => textes.length === 1);
    configure = true;
    joindre([comme(fichier())], f.commande, maire, (t) => textes.push(t));
    await jusqua(() => pretes(maire).length === 1);
    assert.equal(textes.length, 1, 'plus de refus');
    assert.equal(f.appels.filter((a) => a.nom === 'maire.piece_debut').length, 2, 'le serveur est interrogé de nouveau');
    assert.equal(affichees(maire).length, 1, 'la puce paraît une fois le début accepté');
    assert.equal(pretes(maire).length, 1);
    vider(maire);
  });

  it('une autre faute (réseau, type refusé) n’est PAS un refus de partage : la puce paraît en erreur, `auRefus` n’est pas appelé', async () => {
    const maire = 'projet-b/maire-1';
    const f = faux(async () => Promise.reject(new Error('503 module maire arrêté')));
    const textes: string[] = [];
    joindre([comme(fichier()), comme(fichier('x.exe'))], f.commande, maire, (t) => textes.push(t));
    await jusqua(() => lirePuces(maire).every((p) => p.etat === 'erreur'));
    assert.deepEqual(textes, []);
    assert.deepEqual(
      affichees(maire).map((p) => p.etat),
      ['erreur', 'erreur'],
    );
    vider(maire);
  });

  it('la borne de 10 pièces compte aussi celles en attente', () => {
    const maire = 'projet-b/maire-2';
    const f = faux(() => new Promise(() => {}));
    const sortie = joindre(Array.from({ length: MAX_PIECES + 1 }, () => comme(fichier())), f.commande, maire);
    assert.match(String(sortie), /10 pièces au plus/);
    assert.equal(lirePuces(maire).length, MAX_PIECES);
    assert.equal(affichees(maire).length, 0);
    vider(maire);
  });

  it('maire d’origine : même refus, même chemin ; sans identité explicite aucun champ `maire` sur `piece_debut`', async () => {
    const f = faux(async () => Promise.reject(new Error(FERME)));
    const textes: string[] = [];
    joindre([comme(fichier())], f.commande, '', (t) => textes.push(t));
    await jusqua(() => textes.length === 1);
    assert.deepEqual(textes, [PIECES_SANS_PARTAGE]);
    assert.ok(!('maire' in f.appels[0].args));
  });
});

describe('#114 E-11 : `separer` — l’adresse d’un maire à clé reste une vignette, une queue inattendue reste du texte', () => {
  const nouveau = (nom: string) => ligne({ nom, type: 'image/png', taille: 41, chemin: `/mnt/pj/pieces/2026-12-15/${PIECE.id}-${nom}` });
  const ancien = (nom: string) => ligne({ nom, type: 'image/png', taille: 41, chemin: `/usr/etat/pieces/2026-12-15/${PIECE.id}-${nom}` });

  it('une ligne `/mnt/pj/pieces/<jour>/<id>-a.png` devient une pièce', () => {
    const s = separer(composer('regarde', [nouveau('a.png')]));
    assert.equal(s.texte, 'regarde');
    assert.deepEqual(
      s.pieces.map((p) => [p.nom, p.jour, p.id]),
      [['a.png', '2026-12-15', PIECE.id]],
    );
  });

  it('une ligne d’avant (chemin d’instance) aussi, y compris en mélange', () => {
    const s = separer(composer('', [ancien('a.png'), nouveau('b.png')]));
    assert.equal(s.texte, '');
    assert.deepEqual(
      s.pieces.map((p) => p.nom),
      ['a.png', 'b.png'],
    );
  });

  it('une queue inattendue après la ligne la laisse en texte : rien n’est séparé', () => {
    const t = `${nouveau('a.png')}\nmerci d’avance`;
    const s = separer(t);
    assert.equal(s.pieces.length, 0);
    assert.equal(s.texte, t);
    const t2 = `${nouveau('a.png')} (voir)`;
    assert.equal(separer(t2).pieces.length, 0);
  });
});

describe('#114 E-12 : le rendu de la page (harnais de reference-101)', () => {
  let charge: Awaited<ReturnType<typeof chargerRendu>> = null;
  before(async () => {
    charge = await chargerRendu();
  });
  after(() => charge?.fermer());
  const g = globalThis as { __sujets?: Record<string, unknown> };
  const rendre = (rendu: Rendu): string => {
    g.__sujets = { 'maire.etat': { sid: 'sid-1', question: null, live: null, error: null, lo: 0, older: false, e: 'e', now: Date.now() / 1000 } };
    try {
      return rendu.renderToStaticMarkup(rendu.createElement(rendu.onglets.maire as never) as ReactElement);
    } finally {
      delete g.__sujets;
    }
  };
  type Pieces = { joindre: typeof joindre; lirePuces: typeof lirePuces; retirer: typeof retirer; adresseDePiece: typeof adresseDePiece };

  it('refus : aucune puce dans le balisage de la page, ni pendant l’attente ni après ; une pièce acceptée paraît', async (t) => {
    if (!charge) return t.skip('vite absent');
    const b = charge.rendu as unknown as Pieces;
    assert.doesNotMatch(rendre(charge.rendu), /class="puces"/, 'au repos');
    let finir!: (ok: boolean) => void;
    let nDebuts = 0;
    const commande = (nom: string) =>
      nom === 'maire.piece_debut'
        ? new Promise((ok, ko) => {
            nDebuts++;
            finir = (bon) => (bon ? ok({ id: PIECE.id }) : ko(new Error(FERME)));
          })
        : Promise.resolve(nom === 'maire.piece_fin' ? PIECE : {});
    const textes: string[] = [];
    b.joindre([comme(fichier('refusee.png'))], commande, '', (x) => textes.push(x));
    await jusqua(() => nDebuts === 1);
    assert.equal(b.lirePuces('').length, 1, 'la puce existe dans le brouillon du bundle');
    assert.doesNotMatch(rendre(charge.rendu), /refusee\.png|class="puces"/, 'en attente : la page ne la montre pas');
    finir(false);
    await jusqua(() => textes.length === 1);
    assert.deepEqual(textes, [PIECES_SANS_PARTAGE]);
    assert.doesNotMatch(rendre(charge.rendu), /refusee\.png|class="puces"/, 'refusée : aucune puce');
    const debuts = nDebuts;
    b.joindre([comme(fichier('acceptee.png'))], commande, '', (x) => textes.push(x));
    await jusqua(() => nDebuts > debuts);
    finir(true);
    await jusqua(() => b.lirePuces('').every((p) => p.etat === 'prete'));
    assert.match(rendre(charge.rendu), /acceptee\.png/, 'acceptée : la puce est rendue');
    assert.equal(textes.length, 1);
    for (const p of [...b.lirePuces('')]) b.retirer(p, async () => ({}));
  });

  it('la bulle d’un maire explicite demande `piece_adresse` avec `maire` ; celle du maire d’origine, la trame d’avant', async (t) => {
    if (!charge) return t.skip('vite absent');
    const b = charge.rendu as unknown as Pieces;
    const appels: Record<string, unknown>[] = [];
    const commande = async (_: string, args: unknown) => {
      appels.push(args as Record<string, unknown>);
      return { adresse: '/cadre/maire/x' };
    };
    await b.adresseDePiece(commande, PIECE.id, PIECE.jour, 'projet-a/maire-1');
    await b.adresseDePiece(commande, PIECE.id, PIECE.jour, null);
    await b.adresseDePiece(commande, PIECE.id, PIECE.jour);
    assert.deepEqual(appels, [{ id: PIECE.id, jour: PIECE.jour, maire: 'projet-a/maire-1' }, { id: PIECE.id, jour: PIECE.jour }, { id: PIECE.id, jour: PIECE.jour }]);
  });

  it('la page branche bien ces fonctions : refus vers `setErr`, adresse avec l’identité de la bulle, rien d’autre n’écrit `piece_adresse`', () => {
    const src = readFileSync(fileURLToPath(new URL('../web/index.tsx', import.meta.url)), 'utf8').replace(/\/\/.*$/gm, '');
    assert.match(src, /joindre\(fichiers, \(nom, args\) => commande\(nom, args\), cleP, setErr\)/, 'joindreFichiers : identité explicite et zone d’erreur de la saisie');
    assert.match(src, /adresseDePiece\(commande, p\.id, p\.jour, identite\)/, 'useAdresse : identité de la bulle');
    assert.doesNotMatch(src, /maire\.piece_adresse/, 'plus d’appel direct sans `maire`');
    assert.match(src, /affichees\(cleP\)/, 'la saisie lit les puces affichées');
    const pieces = readFileSync(fileURLToPath(new URL('../web/pieces.ts', import.meta.url)), 'utf8');
    assert.doesNotMatch(pieces, /n'ont pas de champ `maire`/, 'commentaire corrigé');
    assert.doesNotMatch(src, /n'ont pas de champ `maire`/, 'commentaire corrigé');
  });
});
