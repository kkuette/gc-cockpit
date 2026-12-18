// Pièces jointes au maire (gc-cockpit#54) : règles pures et réception sur un dossier temporaire. Données factices.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { after, describe, it } from 'node:test';
import { Pieces } from '../pieces.ts';
import { echec, enCours, envoyees, figer, joindre, lirePuces, pretes, quitter, retirer, SANS_CRYPTO, televerser } from '../web/pieces.ts';
import { ABANDON_MS, composer, extension, GARDE_RECUE_MS, ligne, MAX_EN_COURS, MAX_NOM, MAX_PIECE, MORCEAU, nettoyer, reconnaitre, separer, tailleLisible, typeDeNom } from '../regles-pieces.ts';

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-pieces-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const neuf = (maintenant = () => Date.now()) => new Pieces(join(TMP, `p${n++}`, 'pieces'), maintenant);

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 7)]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(40, 7)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(30, 7)]);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n');
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(30)]);
const GZ = Buffer.concat([Buffer.from([0x1f, 0x8b, 0x08]), Buffer.alloc(30, 1)]);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

// Envoi complet d'un contenu par le chemin normal ; rend la pièce reçue.
function envoyer(p: Pieces, nom: string, contenu: Buffer, type?: string) {
  const t = typeDeNom(nom);
  const { id } = p.debut({ nom, type: type ?? ('type' in t ? t.type : 'x'), taille: contenu.length });
  for (let r = 0; r * MORCEAU < contenu.length; r++) p.morceau({ id, rang: r, donnees: contenu.subarray(r * MORCEAU, (r + 1) * MORCEAU).toString('base64') });
  return p.fin({ id, sha256: sha(contenu) });
}
const refuse = (f: () => unknown, code: number, motif?: RegExp) =>
  assert.throws(f, (e: Error) => e.message.startsWith(`${code} `) && (!motif || motif.test(e.message)), `attendu ${code}`);
const fichiers = (p: Pieces) => {
  const sortie: string[] = [];
  const marche = (d: string) => {
    if (!existsSync(d)) return;
    for (const f of readdirSync(d, { withFileTypes: true })) {
      if (f.isDirectory()) marche(join(d, f.name));
      else sortie.push(join(d, f.name));
    }
  };
  marche(p.dossier);
  return sortie;
};

describe('types admis', () => {
  it('chaque type admis l’est d’après ses premiers octets', () => {
    const cas: [string, Buffer, string][] = [
      ['a.png', PNG, 'image/png'],
      ['a.jpg', JPEG, 'image/jpeg'],
      ['a.JPEG', JPEG, 'image/jpeg'],
      ['a.gif', GIF, 'image/gif'],
      ['a.webp', WEBP, 'image/webp'],
      ['a.pdf', PDF, 'application/pdf'],
      ['a.zip', ZIP, 'application/zip'],
      ['a.tar.gz', GZ, 'application/gzip'],
      ['a.tgz', GZ, 'application/gzip'],
      ['a.txt', Buffer.from('bonjour'), 'text/plain'],
      ['a.md', Buffer.from('# titre'), 'text/markdown'],
      ['a.csv', Buffer.from('a;b\n1;2'), 'text/csv'],
      ['a.ts', Buffer.from('export const x = 1;'), 'text/plain'],
      ['a.json', Buffer.from('{}'), 'application/json'],
    ];
    for (const [nom, o, type] of cas) assert.deepEqual(reconnaitre(nom, o), { type, genre: (reconnaitre(nom, o) as { genre: string }).genre }, nom);
  });

  it('un PNG renommé en .pdf, un faux .png fait de texte, une extension inconnue : refusés avec leur raison', () => {
    assert.match((reconnaitre('a.pdf', PNG) as { refus: string }).refus, /ne correspond pas/);
    assert.match((reconnaitre('a.png', Buffer.from('juste du texte')) as { refus: string }).refus, /ne correspond pas/);
    assert.match((reconnaitre('a.png', JPEG) as { refus: string }).refus, /ne correspond pas/);
    assert.match((reconnaitre('a.exe', Buffer.from('MZ')) as { refus: string }).refus, /non admis \(\.exe\)/);
    assert.match((reconnaitre('sans-extension', Buffer.from('x')) as { refus: string }).refus, /sans extension/);
    assert.match((reconnaitre('a.png', Buffer.alloc(0)) as { refus: string }).refus, /vide/);
  });

  it('un SVG est refusé, par son nom comme par son contenu', () => {
    assert.match((typeDeNom('dessin.svg') as { refus: string }).refus, /SVG refusé/);
    for (const nom of ['a.png', 'a.txt', 'a.xml', 'a.md']) {
      for (const c of ['<svg xmlns="http://www.w3.org/2000/svg"></svg>', '<?xml version="1.0"?>\n<svg></svg>', '  \n<SVG>']) {
        assert.match((reconnaitre(nom, Buffer.from(c)) as { refus: string }).refus, /SVG refusé/, `${nom} ${c}`);
      }
    }
    assert.ok('type' in reconnaitre('a.xml', Buffer.from('<?xml version="1.0"?><note/>')));
  });

  it('texte : seul un octet nul est refusé (pas d’exigence UTF-8) ; un é à cheval sur la frontière des morceaux, du Latin-1 et du cp1252 passent', () => {
    const e = Buffer.from('é'); // 2 octets
    const cheval = Buffer.concat([Buffer.alloc(MORCEAU - 1, 'a'), e, Buffer.from('fin')]);
    assert.ok('type' in reconnaitre('a.txt', cheval.subarray(0, MORCEAU)), 'coupé au milieu de é');
    assert.ok('type' in reconnaitre('a.csv', Buffer.from([0x63, 0xe9, 0x74, 0xe9, 0x3b, 0x80])), 'Latin-1 et cp1252');
    assert.match((reconnaitre('a.txt', Buffer.from('a\0b')) as { refus: string }).refus, /octets nuls/);
    assert.match((reconnaitre('a.txt', Buffer.from('hi', 'utf16le')) as { refus: string }).refus, /octets nuls/);
  });

  it('extension : tar.gz compte pour une seule', () => {
    assert.equal(extension('Archive.TAR.GZ'), 'tar.gz');
    assert.equal(extension('a.b.c'), 'c');
    assert.equal(extension('.gitignore'), '');
  });
});

describe('nom nettoyé', () => {
  it('nom hostile : ni séparateur, ni .., ni contrôle, ni crochet, ni point médian ; 100 caractères au plus', () => {
    for (const brut of ['../../x.txt', 'a/b.txt', 'a\\b.txt', 'a\nb\r.txt', 'a\u0000b.txt', 'x].txt', 'a · b.txt', '..\\..\\win.ini.txt', 'a\u202etxt.exe', 'a\u2028b.txt', '.\u0000.hidden.txt', 'a'.repeat(300) + '.pdf', '日本語'.repeat(80) + '.txt']) {
      const m = nettoyer(brut);
      assert.ok([...m].length <= MAX_NOM, `${brut.slice(0, 20)} → ${[...m].length}`);
      assert.doesNotMatch(m, /[\x00-\x1f\x7f/\\[\]·\u2028\u2029\u202e]|\.\./, brut.slice(0, 20));
      assert.ok(!m.startsWith('.'), m);
    }
    assert.equal(nettoyer('../../x.txt'), 'x.txt');
    assert.equal(extension(nettoyer('a'.repeat(300) + '.pdf')), 'pdf');
    assert.equal(extension(nettoyer('a'.repeat(300) + '.tar.gz')), 'tar.gz');
    assert.equal(nettoyer('///'), 'piece');
    assert.equal(nettoyer('Rapport mensuel é.pdf'), 'Rapport mensuel é.pdf');
  });

  it('le fichier reste dans pieces/<jour>/ quel que soit le nom annoncé', () => {
    const p = neuf();
    const r = envoyer(p, '../../../etc/évasion.txt', Buffer.from('x'));
    const [f] = fichiers(p);
    assert.ok(resolve(f).startsWith(resolve(p.dossier, r.jour) + sep), f);
    assert.equal(r.nom, 'etcévasion.txt');
  });
});

describe('réception', () => {
  it('écriture réussie : contenu identique, fichier en 600, dossier en 700, rien de final avant la fin', () => {
    const p = neuf();
    const contenu = Buffer.concat([PNG, Buffer.alloc(MORCEAU * 2 + 5, 3)]);
    const { id } = p.debut({ nom: 'cap.png', type: 'image/png', taille: contenu.length });
    p.morceau({ id, rang: 0, donnees: contenu.subarray(0, MORCEAU).toString('base64') });
    assert.deepEqual(fichiers(p).map((f) => f.split(sep).pop()), [`.${id}.part`]);
    assert.equal(statSync(fichiers(p)[0]).mode & 0o777, 0o600);
    p.morceau({ id, rang: 1, donnees: contenu.subarray(MORCEAU, 2 * MORCEAU).toString('base64') });
    p.morceau({ id, rang: 2, donnees: contenu.subarray(2 * MORCEAU).toString('base64') });
    const r = p.fin({ id, sha256: sha(contenu) });
    const [f] = fichiers(p);
    assert.equal(f.split(sep).pop(), `${id}-cap.png`);
    assert.deepEqual(readFileSync(f), contenu);
    assert.equal(statSync(f).mode & 0o777, 0o600);
    assert.equal(statSync(join(p.dossier, r.jour)).mode & 0o777, 0o700);
    assert.equal(statSync(p.dossier).mode & 0o777, 0o700);
  });

  it('bornes : 25 Mio + 1 octet (413), taille nulle, 11e pièce (429), 200 Mio en cours (429)', () => {
    const p = neuf();
    refuse(() => p.debut({ nom: 'a.png', type: 'image/png', taille: MAX_PIECE + 1 }), 413);
    refuse(() => p.debut({ nom: 'a.png', type: 'image/png', taille: 0 }), 400);
    refuse(() => p.debut({ nom: 'a.png', type: 'image/png', taille: 1.5 }), 400);
    p.debut({ nom: 'a.png', type: 'image/png', taille: MAX_PIECE }); // 25 Mio exactement
    const grosses = Math.floor(MAX_EN_COURS / MAX_PIECE); // 8 de 25 Mio = 200 Mio
    for (let i = 1; i < grosses; i++) p.debut({ nom: 'a.png', type: 'image/png', taille: MAX_PIECE });
    refuse(() => p.debut({ nom: 'a.png', type: 'image/png', taille: 1 }), 429, /octets/);
    const q = neuf();
    for (let i = 0; i < 10; i++) q.debut({ nom: 'a.png', type: 'image/png', taille: 10 });
    refuse(() => q.debut({ nom: 'a.png', type: 'image/png', taille: 10 }), 429, /trop de pièces/);
  });

  it('10 pièces reçues jamais envoyées (page rechargée) : le refus dit qu’elles s’effacent seules, et elles le font au bout d’une heure', () => {
    let t = 1_000_000;
    const p = neuf(() => t);
    for (let i = 0; i < 10; i++) envoyer(p, `o${i}.txt`, Buffer.from('x'));
    assert.throws(() => p.debut({ nom: 'a.png', type: 'image/png', taille: 10 }), /^Error: 429 trop de pièces.*s’effacent d’elles-mêmes au bout d’une heure/);
    t += GARDE_RECUE_MS;
    assert.equal(p.menage(), 10);
    assert.ok(p.debut({ nom: 'a.png', type: 'image/png', taille: 10 }).id);
  });

  it('plus d’octets que la taille annoncée : refusé et effacé', () => {
    const p = neuf();
    const { id } = p.debut({ nom: 'a.txt', type: 'text/plain', taille: 10 });
    refuse(() => p.morceau({ id, rang: 0, donnees: Buffer.alloc(11, 'a').toString('base64') }), 413);
    assert.deepEqual(fichiers(p), []);
    refuse(() => p.morceau({ id, rang: 0, donnees: Buffer.alloc(10, 'a').toString('base64') }), 404); // l'envoi n'existe plus
  });

  it('morceau hors ordre, répété ou manquant : refusés, l’envoi est effacé, ni .part ni fichier', () => {
    const contenu = Buffer.alloc(MORCEAU * 3, 'a');
    const morceau = (r: number) => contenu.subarray(r * MORCEAU, (r + 1) * MORCEAU).toString('base64');
    const cas: [string, (p: Pieces, id: string) => void][] = [
      ['hors ordre', (p, id) => p.morceau({ id, rang: 1, donnees: morceau(1) })],
      ['répété', (p, id) => (p.morceau({ id, rang: 0, donnees: morceau(0) }), p.morceau({ id, rang: 0, donnees: morceau(0) }))],
      ['sauté', (p, id) => (p.morceau({ id, rang: 0, donnees: morceau(0) }), p.morceau({ id, rang: 2, donnees: morceau(2) }))],
      ['fin avant le dernier', (p, id) => (p.morceau({ id, rang: 0, donnees: morceau(0) }), p.fin({ id, sha256: sha(contenu) }))],
      ['fin sans morceau', (p, id) => p.fin({ id, sha256: sha(contenu) })],
      ['rang au-delà du compte', (p, id) => (p.morceau({ id, rang: 0, donnees: morceau(0) }), p.morceau({ id, rang: 1, donnees: morceau(1) }), p.morceau({ id, rang: 2, donnees: morceau(2) }), p.morceau({ id, rang: 3, donnees: morceau(0) }))],
      ['morceau court au milieu', (p, id) => p.morceau({ id, rang: 0, donnees: Buffer.alloc(100, 'a').toString('base64') })],
      ['base64 faux', (p, id) => p.morceau({ id, rang: 0, donnees: 'AB' })],
    ];
    for (const [nom, f] of cas) {
      const p = neuf();
      const { id } = p.debut({ nom: 'a.txt', type: 'text/plain', taille: contenu.length });
      assert.throws(f.bind(null, p, id), /^Error: (4\d\d) /, nom);
      assert.deepEqual(fichiers(p), [], nom);
      refuse(() => p.fin({ id, sha256: sha(contenu) }), 404);
    }
  });

  it('empreinte fausse à la fin : refusée, rien ne reste', () => {
    const p = neuf();
    const { id } = p.debut({ nom: 'a.txt', type: 'text/plain', taille: 3 });
    p.morceau({ id, rang: 0, donnees: Buffer.from('abc').toString('base64') });
    refuse(() => p.fin({ id, sha256: sha(Buffer.from('abd')) }), 400, /empreinte/);
    assert.deepEqual(fichiers(p), []);
  });

  it('type : annoncé différent du nom, SVG, faux contenu, octet nul au premier morceau', () => {
    const p = neuf();
    refuse(() => p.debut({ nom: 'a.pdf', type: 'image/png', taille: 5 }), 415, /annoncé/);
    refuse(() => p.debut({ nom: 'a.svg', type: 'image/svg+xml', taille: 5 }), 415, /SVG/);
    refuse(() => p.debut({ nom: 'a.exe', type: 'application/x-msdownload', taille: 5 }), 415, /non admis/);
    for (const [nom, type, contenu, motif] of [
      ['a.png', 'image/png', Buffer.from('<svg></svg>'), /SVG/],
      ['a.txt', 'text/plain', Buffer.from('<?xml version="1.0"?><svg/>'), /SVG/],
      ['a.pdf', 'application/pdf', PNG, /correspond/],
      ['a.png', 'image/png', Buffer.from('texte'), /correspond/],
      ['a.txt', 'text/plain', Buffer.from('a\0b'), /nuls/],
    ] as const) {
      const { id } = p.debut({ nom, type, taille: contenu.length });
      refuse(() => p.morceau({ id, rang: 0, donnees: contenu.toString('base64') }), 415, motif);
      assert.deepEqual(fichiers(p), [], nom);
    }
  });

  it('un .ts déposé depuis un navigateur (File.type video/mp2t, ignoré par la page) est admis comme texte', () => {
    const p = neuf();
    // la page n'annonce jamais File.type : le type du nom, calculé par les mêmes règles
    const r = envoyer(p, 'index.ts', Buffer.from('export {};\n'));
    assert.equal(r.type, 'text/plain');
    refuse(() => p.debut({ nom: 'index.ts', type: 'video/mp2t', taille: 5 }), 415, /annoncé/);
  });

  it('sans dossier d’état : 503, rien d’écrit', () => {
    refuse(() => new Pieces('').debut({ nom: 'a.txt', type: 'text/plain', taille: 1 }), 503);
    refuse(() => new Pieces('').prendre(['0123456789abcdef']), 503);
  });

  it('annuler efface une pièce en cours ou reçue, sans erreur si elle n’existe plus ; pas une pièce réservée', () => {
    const p = neuf();
    const { id } = p.debut({ nom: 'a.txt', type: 'text/plain', taille: 3 });
    p.morceau({ id, rang: 0, donnees: Buffer.from('abc').toString('base64') });
    assert.deepEqual(p.annuler(id), { ok: true });
    assert.deepEqual(fichiers(p), []);
    const r = envoyer(p, 'b.txt', Buffer.from('xyz'));
    p.prendre([r.id]);
    refuse(() => p.annuler(r.id), 409);
    p.liberer([r.id]);
    p.annuler(r.id);
    assert.deepEqual(fichiers(p), []);
    assert.deepEqual(p.annuler('0123456789abcdef'), { ok: true });
  });
});

describe('envoi du message : prendre, marquer, liberer', () => {
  it('prendre rend les lignes sans consommer ; marquer consomme ; liberer rend la pièce', () => {
    const p = neuf();
    const a = envoyer(p, 'a.png', PNG);
    const b = envoyer(p, 'b.txt', Buffer.from('xyz'));
    const lignes = p.prendre([a.id, b.id]);
    assert.equal(lignes.length, 2);
    assert.match(lignes[0], new RegExp(`^\\[Pièce jointe : a\\.png · image/png · ${tailleLisible(PNG.length)} · /.*/pieces/${a.jour}/${a.id}-a\\.png\\]$`));
    refuse(() => p.prendre([a.id]), 409, /déjà envoyée/); // deux envois simultanés : un seul part
    p.liberer([a.id, b.id]);
    assert.equal(p.prendre([a.id]).length, 1);
    p.marquer([a.id]);
    refuse(() => p.prendre([a.id]), 409, /déjà envoyée/);
    refuse(() => p.annuler(b.id) && p.prendre([b.id]), 404);
  });

  it('une pièce inconnue, inachevée ou citée deux fois : refusée, et aucune du lot n’est réservée', () => {
    const p = neuf();
    const bonne = envoyer(p, 'a.txt', Buffer.from('x'));
    const { id: cours } = p.debut({ nom: 'c.txt', type: 'text/plain', taille: 5 });
    refuse(() => p.prendre([bonne.id, '0123456789abcdef']), 404);
    refuse(() => p.prendre([bonne.id, cours]), 404);
    refuse(() => p.prendre([bonne.id, bonne.id]), 400);
    refuse(() => p.prendre(['pas-un-id']), 404);
    assert.equal(p.prendre([bonne.id]).length, 1); // la bonne n'a pas été réservée par les essais
  });
});

describe('ménage et purge', () => {
  it('menage : un envoi muet depuis 10 min, une pièce reçue jamais envoyée depuis 1 h ; une pièce réservée reste', () => {
    let t = 1_000_000;
    const p = neuf(() => t);
    const { id: muet } = p.debut({ nom: 'a.txt', type: 'text/plain', taille: 100 });
    const recue = envoyer(p, 'b.txt', Buffer.from('b'));
    const reservee = envoyer(p, 'c.txt', Buffer.from('c'));
    p.prendre([reservee.id]);
    assert.equal(p.menage(t + ABANDON_MS - 1), 0);
    assert.equal(p.menage(t + ABANDON_MS), 1); // le muet
    refuse(() => p.fin({ id: muet, sha256: 'x' }), 404);
    assert.equal(fichiers(p).length, 2);
    assert.equal(p.menage(t + GARDE_RECUE_MS - 1), 0); // la reçue vit 1 h
    assert.equal(p.menage(t + GARDE_RECUE_MS), 1); // seule b : c est réservée, rien ne la touche
    refuse(() => p.prendre([recue.id]), 404);
    assert.equal(fichiers(p).length, 1);
    const t0 = t;
    t += 30 * 60_000;
    p.liberer([reservee.id]); // dernier usage de c : t0 + 30 min
    assert.equal(p.menage(t0 + 30 * 60_000 + GARDE_RECUE_MS - 1), 0);
    assert.equal(p.menage(t0 + 30 * 60_000 + GARDE_RECUE_MS), 1);
    assert.deepEqual(fichiers(p), []);
  });

  it('purger efface les .part d’un processus précédent, pas les pièces', () => {
    const p = neuf();
    const r = envoyer(p, 'a.txt', Buffer.from('x'));
    const { id } = p.debut({ nom: 'b.txt', type: 'text/plain', taille: 3 });
    p.morceau({ id, rang: 0, donnees: Buffer.from('abc').toString('base64') });
    const suivant = new Pieces(p.dossier);
    assert.equal(suivant.purger(), 1);
    assert.deepEqual(fichiers(p).map((f) => f.split(sep).pop()), [`${r.id}-a.txt`]);
  });
});

describe('document (vignette signée)', () => {
  it('une image part en image/*, sans téléchargement ; le reste en octet-stream avec téléchargement', () => {
    const p = neuf();
    const img = envoyer(p, 'a.png', PNG);
    const pdf = envoyer(p, 'a.pdf', PDF);
    const txt = envoyer(p, 'a.txt', Buffer.from('bonjour'));
    const zip = envoyer(p, 'a.zip', ZIP);
    const d = p.document(`pieces/${img.jour}/${img.id}`);
    assert.equal(d?.type, 'image/png');
    assert.equal(d?.telechargement, undefined);
    assert.deepEqual(Buffer.from(d?.corps ?? []), PNG);
    for (const x of [pdf, txt, zip]) {
      const e = p.document(`pieces/${x.jour}/${x.id}`);
      assert.equal(e?.type, 'application/octet-stream');
      assert.equal(e?.telechargement, true);
    }
  });

  it('chemin hors motif, id inconnu, envoi inachevé, fichier remplacé par un lien ou par un faux type : null', () => {
    const p = neuf();
    const img = envoyer(p, 'a.png', PNG);
    const { id: cours } = p.debut({ nom: 'b.png', type: 'image/png', taille: PNG.length });
    p.morceau({ id: cours, rang: 0, donnees: PNG.toString('base64') });
    for (const c of [`pieces/${img.jour}/../${img.id}`, `pieces/${img.jour}/${img.id}-a.png`, `pieces/${img.jour}/0123456789abcdef`, `pieces/2020-01-01/${img.id}`, `pieces/${img.jour}/${cours}`, `${img.jour}/${img.id}`, 'pieces/x/y', '']) {
      assert.equal(p.document(c), null, c);
    }
    writeFileSync(join(p.dossier, img.jour, `${img.id}-a.png`), '<svg onload=alert(1)></svg>'); // remplacé à la main
    assert.equal(p.document(`pieces/${img.jour}/${img.id}`), null);
  });
});

describe('ligne et separer', () => {
  const dossier = '/home/essai/.local/state/gc-cockpit/pieces';
  const jour = '2026-11-05';
  const mk = (nom: string, type = 'image/png', taille = 1500) => ligne({ nom, type, taille, chemin: `${dossier}/${jour}/0123456789abcdef-${nom}` });

  it('l’aller-retour garde les pièces, dans l’ordre', () => {
    const t = composer('regarde ça', [mk('a.png'), mk('b c.pdf', 'application/pdf', 3 * 2 ** 20)]);
    assert.equal(t.split('\n').length, 4);
    const s = separer(t);
    assert.equal(s.texte, 'regarde ça');
    assert.deepEqual(s.pieces.map((p) => [p.nom, p.type, p.taille, p.jour, p.id]), [
      ['a.png', 'image/png', '1,5 Kio', jour, '0123456789abcdef'],
      ['b c.pdf', 'application/pdf', '3,0 Mio', jour, '0123456789abcdef'],
    ]);
    assert.equal(s.pieces[0].chemin, `${dossier}/${jour}/0123456789abcdef-a.png`);
  });

  it('une pièce seule, sans texte', () => {
    const s = separer(composer('', [mk('a.png')]));
    assert.equal(s.texte, '');
    assert.equal(s.pieces.length, 1);
  });

  it('une ligne mal formée, au milieu du texte, ou un chemin qui ne vient pas de pieces/<jour>/<id> reste du texte', () => {
    for (const t of [
      '[Pièce jointe : a.png · image/png · 1 o · /tmp/x]',
      `texte\n${mk('a.png')}\nsuite`,
      `[Pièce jointe : a.png · image/png · 1 o · /tmp/pieces/${jour}/zz-a.png]`,
      `[Pièce jointe : a.png · image/png · 1 o · /tmp/pieces/2026-1-5/0123456789abcdef-a.png]`,
      `[Pièce jointe : a.png · image/png · 1 o · /tmp/pieces/${jour}/0123456789abcdef-a.png] en plus`,
      'rien',
    ]) {
      const s = separer(t);
      assert.deepEqual(s.pieces, [], t);
      assert.equal(s.texte, t, t);
    }
  });

  it('un message sans lignes n’est pas modifié par composer', () => {
    assert.equal(composer('  texte ', []), '  texte ');
  });
});

describe('téléversement côté page (web/pieces.ts)', () => {
  const fichier = (name: string, contenu: Buffer, type = '') => ({ name, size: contenu.length, type, arrayBuffer: async () => contenu.buffer.slice(contenu.byteOffset, contenu.byteOffset + contenu.length) as ArrayBuffer });
  const faux = (rejeter?: string) => {
    const appels: { nom: string; args: Record<string, unknown> }[] = [];
    const commande = async (nom: string, args: unknown) => {
      appels.push({ nom, args: args as Record<string, unknown> });
      if (nom === rejeter) throw new Error('415 refusé');
      return nom === 'maire.piece_debut' ? { id: '0123456789abcdef' } : { id: '0123456789abcdef', jour: '2026-11-05', nom: 'x', type: 't', taille: 1 };
    };
    return { appels, commande };
  };

  it('découpe en morceaux de 32 Kio en base64, dans l’ordre, puis l’empreinte ; le type annoncé est celui du nom, jamais File.type', async () => {
    const contenu = Buffer.alloc(70_000, 'a');
    const { appels, commande } = faux();
    const vus: number[] = [];
    await televerser(fichier('index.ts', contenu, 'video/mp2t'), commande, (o) => vus.push(o));
    assert.deepEqual(appels.map((a) => a.nom), ['maire.piece_debut', 'maire.piece_morceau', 'maire.piece_morceau', 'maire.piece_morceau', 'maire.piece_fin']);
    assert.deepEqual(appels[0].args, { nom: 'index.ts', type: 'text/plain', taille: 70_000 });
    const morceaux = appels.filter((a) => a.nom === 'maire.piece_morceau');
    assert.deepEqual(morceaux.map((a) => a.args.rang), [0, 1, 2]);
    assert.deepEqual(morceaux.map((a) => Buffer.from(a.args.donnees as string, 'base64').length), [MORCEAU, MORCEAU, 70_000 - 2 * MORCEAU]);
    assert.equal((morceaux[0].args.donnees as string).length, 43_692);
    assert.deepEqual(vus, [MORCEAU, 2 * MORCEAU, 70_000]);
    assert.deepEqual(appels.at(-1)?.args, { id: '0123456789abcdef', sha256: sha(contenu) });
  });

  it('un refus de debut s’arrête avant tout morceau ; un contrôle local (SVG, extension, faux contenu, vide, trop gros) n’envoie rien', async () => {
    const { appels, commande } = faux('maire.piece_debut');
    await assert.rejects(televerser(fichier('a.txt', Buffer.from('x')), commande), /415 refusé/);
    assert.deepEqual(appels.map((a) => a.nom), ['maire.piece_debut']);
    for (const [f, motif] of [
      [fichier('dessin.svg', Buffer.from('<svg/>')), /SVG/],
      [fichier('a.txt', Buffer.from('<svg/>')), /SVG/],
      [fichier('prog.exe', Buffer.from('MZ')), /non admis/],
      [fichier('a.png', Buffer.from('texte')), /correspond/],
      [fichier('a.txt', Buffer.alloc(0)), /vide/],
      [{ name: 'gros.pdf', size: MAX_PIECE + 1, arrayBuffer: async () => new ArrayBuffer(0) }, /trop grosse/],
    ] as const) {
      const x = faux();
      await assert.rejects(televerser(f, x.commande), motif);
      assert.deepEqual(x.appels, [], f.name);
    }
  });

  it('sans crypto.subtle (page http hors boucle locale) : aucune commande, raison lisible', async () => {
    const d = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    try {
      const { appels, commande } = faux();
      await assert.rejects(televerser(fichier('a.txt', Buffer.from('x')), commande), (e: Error) => e.message === SANS_CRYPTO && /https ou 127\.0\.0\.1/.test(e.message));
      assert.deepEqual(appels, []);
    } finally {
      if (d) Object.defineProperty(globalThis, 'crypto', d);
    }
  });

  it('un AbortSignal arrête la boucle sans morceau de plus et annule la pièce côté serveur', async () => {
    const ctrl = new AbortController();
    const appels: string[] = [];
    const commande = async (nom: string) => {
      appels.push(nom);
      if (nom === 'maire.piece_morceau') ctrl.abort(); // le user vide la puce pendant le premier morceau
      return { id: '0123456789abcdef' };
    };
    await assert.rejects(televerser(fichier('a.txt', Buffer.alloc(100_000, 'a')), commande, () => {}, ctrl.signal), /interrompu/);
    assert.deepEqual(appels, ['maire.piece_debut', 'maire.piece_morceau', 'maire.piece_annuler']);
  });
});

describe('brouillon de pièces (web/pieces.ts)', () => {
  const attendre = async (f: () => boolean) => {
    for (let i = 0; i < 200 && !f(); i++) await new Promise((ok) => setTimeout(ok, 10));
    assert.ok(f());
  };
  it('10 pièces au plus ; une pièce prête se retire en l’annulant côté serveur ; un envoi perdu les marque en erreur sans rien effacer', async () => {
    const appels: string[] = [];
    const commande = async (nom: string) => {
      appels.push(nom);
      return nom === 'maire.piece_debut' ? { id: '0123456789abcdef' } : { id: '0123456789abcdef', jour: '2026-11-05', nom: 'x', type: 'text/plain', taille: 1 };
    };
    const refus = joindre(Array.from({ length: 11 }, (_, i) => new File(['x'], `f${i}.txt`, { type: 'text/plain' })), commande);
    assert.match(String(refus), /10 pièces au plus/);
    assert.equal(lirePuces().length, 10);
    await attendre(() => pretes().length === 10);
    assert.equal(enCours(), false);
    const lot = pretes().slice(0, 2);
    figer(lot);
    assert.equal(lirePuces().filter((p) => p.etat === 'envoi').length, 2);
    echec(lot, '503 session du maire inconnue'); // un refus ordinaire rend les pièces
    assert.deepEqual(lot.map((p) => p.etat), ['prete', 'prete']);
    figer(lot);
    echec(lot, '404 pièce inconnue ou inachevée');
    assert.deepEqual(lot.map((p) => p.etat), ['erreur', 'erreur']);
    assert.match(String(lot[0].erreur), /retire-la/);
    assert.equal(lirePuces().length, 10, 'rien d’effacé');
    envoyees([lirePuces()[5]]);
    assert.equal(lirePuces().length, 9);
    for (const p of [...lirePuces()]) retirer(p, commande);
    assert.equal(lirePuces().length, 0);
    assert.equal(appels.filter((a) => a === 'maire.piece_annuler').length, 9, 'chaque pièce reçue est annulée côté serveur');
  });

  it('quitter la page (pagehide) annule au mieux les pièces reçues et non envoyées, pas celles d’un envoi en cours', async () => {
    const appels: string[] = [];
    const commande = async (nom: string, a?: unknown) => {
      if (nom === 'maire.piece_annuler') appels.push((a as { id: string }).id);
      return nom === 'maire.piece_debut' ? { id: `${String(appels.length + 1).padStart(16, '0')}` } : { id: '0000000000000000', jour: '2026-11-05', nom: 'x', type: 'text/plain', taille: 1 };
    };
    for (const p of [...lirePuces()]) retirer(p, async () => undefined);
    joindre([new File(['x'], 'a.txt', { type: 'text/plain' }), new File(['y'], 'b.txt', { type: 'text/plain' })], commande);
    await attendre(() => pretes().length === 2);
    figer([pretes()[0]]);
    quitter(commande);
    await attendre(() => appels.length === 1);
    assert.equal(appels.length, 1, 'la pièce figée par un envoi n’est pas annulée');
    for (const p of [...lirePuces()]) retirer(p, async () => undefined);
  });
});
