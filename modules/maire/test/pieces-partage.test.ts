// Pièces jointes d'un maire en pod (#114, E-4) : le rangement partagé de `pieces.ts` sur un faux volume (dossier temporaire). Noms factices
// (`projet-a/maire-1`, `/mnt/vu/…`). Prouve : écriture sous `<dossier>/pieces/<jour>/`, ligne avec le chemin du maire, modes effectifs 700/600 et
// 750/640 sous `umask` 022 et 077 (jamais de bit « autres »), setgid gardé, racine jamais créée ni « chmodée », aucun lien suivi (dossiers, `.part`,
// fichier final), un FIFO ne bloque pas. Les cas qui n'attendent qu'un refus de DROIT sautent sous root (la CI tourne en root : `access` y réussit
// toujours) ; l'indisponibilité est aussi prouvée sans droit (racine absente, fichier, lien) pour que ces cas tournent partout.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { Pieces } from '../pieces.ts';
import { MORCEAU } from '../regles-pieces.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-pieces-partage-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const MAIRE = 'projet-a/maire-1';
const VU = '/mnt/vu/maire-1';
const root = process.getuid?.() === 0;
const MIDI = new Date(2026, 0, 15, 12).getTime(); // horloge fixe, midi local : deux envois d'un même essai sont toujours du même jour (jamais un minuit entre les deux)

// Un faux volume : `<TMP>/v<n>/partage/maire-1` (la racine du maire, qui existe, inscriptible) et un état d'instance voisin.
function monde(lecture: 'proprietaire' | 'groupe' = 'proprietaire', racineMode = 0o755) {
  const base = join(TMP, `v${n++}`);
  const racine = join(base, 'partage', 'maire-1');
  mkdirSync(racine, { recursive: true });
  chmodSync(racine, racineMode);
  const etat = join(base, 'etat', 'pieces');
  const p = new Pieces(etat, () => MIDI);
  p.inscrire(MAIRE, { dossier: racine, chezLeMaire: VU, lecture });
  return { base, racine, etat, p };
}
const envoyer = (p: Pieces, nom: string, contenu: Buffer, maire: string | null = MAIRE) => {
  const { id } = p.debut({ nom, type: nom.endsWith('.png') ? 'image/png' : 'text/plain', taille: contenu.length }, { maire });
  for (let r = 0; r * MORCEAU < contenu.length; r++) p.morceau({ id, rang: r, donnees: contenu.subarray(r * MORCEAU, (r + 1) * MORCEAU).toString('base64') });
  return p.fin({ id, sha256: sha(contenu) });
};
const refuse = (f: () => unknown, code: number, motif?: RegExp) => assert.throws(f, (e: Error) => e.message.startsWith(`${code} `) && (!motif || motif.test(e.message)), `attendu ${code}`);
const mode = (c: string) => lstatSync(c).mode & 0o7777;
const NOTE = Buffer.from('contenu de la pièce factice\n');
const tout = (d: string): string[] => (existsSync(d) ? readdirSync(d, { recursive: true }).map(String).sort() : []);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);

describe('E-4 : écriture et ligne (REQ-003, AC-4)', () => {
  it('la pièce est écrite sous `<dossier>/pieces/<jour>/` et la ligne porte le chemin du MAIRE, jamais celui du cockpit', () => {
    const { p, racine, etat } = monde();
    const r = envoyer(p, 'note.txt', NOTE);
    const final = join(racine, 'pieces', r.jour, `${r.id}-note.txt`);
    assert.deepEqual(readFileSync(final), NOTE);
    const [l] = p.prendre([r.id], MAIRE);
    assert.equal(l, `[Pièce jointe : note.txt · text/plain · ${NOTE.length} o · ${VU}/pieces/${r.jour}/${r.id}-note.txt]`);
    assert.ok(!l!.includes(racine) && !l!.includes(etat), 'le chemin du cockpit n’est pas dans la ligne');
    assert.deepEqual(tout(etat), [], 'rien dans `<état>/pieces`');
  });

  it('document et existe passent par le rangement du maire, jamais par celui de l’instance', () => {
    const { p } = monde();
    const r = envoyer(p, 'note.txt', NOTE);
    assert.equal(p.existe(r.jour, r.id, MAIRE), true);
    assert.equal(p.existe(r.jour, r.id), false, 'sans l’identité : le rangement d’instance, où elle n’est pas');
    const adresse = `pieces/projet-a.maire-1/${r.jour}/${r.id}`;
    assert.deepEqual(p.document(adresse)?.corps, NOTE);
    assert.equal(p.document(`pieces/${r.jour}/${r.id}`), null);
    assert.equal(p.document(`pieces/projet-a.maire-2/${r.jour}/${r.id}`), null, 'un maire sans rangement n’a pas d’adresse');
  });

  it('un rangement partagé fonctionne sans dossier d’état (CORRECTION 5) ; le rangement d’instance garde son refus', () => {
    const racine = join(TMP, `sans-etat-${n++}`);
    mkdirSync(racine);
    const p = new Pieces('');
    p.inscrire(MAIRE, { dossier: racine, chezLeMaire: VU, lecture: 'proprietaire' });
    const r = envoyer(p, 'note.txt', NOTE);
    assert.equal(p.prendre([r.id], MAIRE).length, 1);
    refuse(() => p.debut({ nom: 'a.txt', type: 'text/plain', taille: 3 }, { maire: null }), 503, /pas de dossier d’état/);
    refuse(() => p.debut({ nom: 'a.txt', type: 'text/plain', taille: 3 }, { maire: 'projet-a/maire-2' }), 503, /pas de dossier d’état/);
  });
});

describe('E-4 : modes effectifs, jamais « autres » (REQ-007, REQ-009, AC-8, AC-10)', () => {
  const umask0 = process.umask();
  after(() => process.umask(umask0));
  for (const masque of [0o022, 0o077]) {
    for (const [lecture, dossier, fichier] of [['proprietaire', 0o700, 0o600], ['groupe', 0o750, 0o640]] as const) {
      it(`lecture ${lecture}, umask ${masque.toString(8).padStart(3, '0')} : dossiers ${dossier.toString(8)}, fichiers ${fichier.toString(8)}, aucun bit « autres », pendant l’envoi et après`, () => {
        process.umask(masque);
        const { p, racine } = monde(lecture);
        const { id } = p.debut({ nom: 'note.txt', type: 'text/plain', taille: NOTE.length }, { maire: MAIRE });
        const jour = readdirSync(join(racine, 'pieces'))[0]!;
        assert.equal(mode(join(racine, 'pieces')), dossier, '`pieces/`');
        assert.equal(mode(join(racine, 'pieces', jour)), dossier, 'le jour');
        p.morceau({ id, rang: 0, donnees: NOTE.toString('base64') });
        assert.equal(mode(join(racine, 'pieces', jour, `.${id}.part`)), fichier, 'le `.part`, mode posé sur le descripteur : il ne dépend pas de l’umask');
        p.fin({ id, sha256: sha(NOTE) });
        assert.equal(mode(join(racine, 'pieces', jour, `${id}-note.txt`)), fichier, 'le fichier final');
        for (const c of [join(racine, 'pieces'), join(racine, 'pieces', jour), join(racine, 'pieces', jour, `${id}-note.txt`)]) assert.equal(mode(c) & 0o007, 0, `aucun bit « autres » : ${c}`);
      });
    }
  }

  it('un dossier déjà là avec un mode trop ouvert est resserré, un dossier déjà au bon mode n’est pas touché', () => {
    process.umask(0o022);
    const { p, racine } = monde();
    envoyer(p, 'a.txt', NOTE);
    const dossierPieces = join(racine, 'pieces');
    chmodSync(dossierPieces, 0o755);
    envoyer(p, 'b.txt', NOTE);
    assert.equal(mode(dossierPieces), 0o700, 'resserré');
    const avant = statSync(dossierPieces).ctimeMs;
    envoyer(p, 'c.txt', NOTE);
    assert.equal(statSync(dossierPieces).ctimeMs, avant, 'pas de chmod quand le mode est déjà le bon');
  });

  it('le bit setgid d’un dossier déjà là est GARDÉ (700 + setgid = 2700), jamais perdu (OQ-008)', () => {
    const { p, racine } = monde();
    const r = envoyer(p, 'a.txt', NOTE);
    for (const c of [join(racine, 'pieces'), join(racine, 'pieces', r.jour)]) chmodSync(c, 0o2755);
    envoyer(p, 'b.txt', NOTE);
    for (const c of [join(racine, 'pieces'), join(racine, 'pieces', r.jour)]) assert.equal(mode(c), 0o2700, c);
  });
});

describe('E-4 : la racine du volume n’est jamais créée ni « chmodée » (REQ-007, AC-8)', () => {
  it('racine absente : 503, rien d’inscrit, rien créé ni sous la racine ni dans `<état>/pieces`', () => {
    const { p, racine, etat, base } = monde();
    rmSync(racine, { recursive: true });
    refuse(() => p.debut({ nom: 'a.txt', type: 'text/plain', taille: 3 }, { maire: MAIRE }), 503, /^503 dossier des pièces inaccessible$/);
    assert.equal(existsSync(racine), false, 'la racine n’est pas recréée');
    assert.deepEqual(tout(join(base, 'partage')), [], 'rien dans le volume');
    assert.deepEqual(tout(etat), [], 'aucun repli vers `<état>/pieces`');
    refuse(() => p.prendre(['0123456789abcdef'], MAIRE), 404);
  });

  it('racine en 0o755 : INCHANGÉE après un envoi complet (le piège de `chmodSync(this.dossier)`)', () => {
    const { p, racine } = monde('proprietaire', 0o755);
    envoyer(p, 'a.txt', NOTE);
    assert.equal(mode(racine), 0o755);
    const { p: p2, racine: r2 } = monde('groupe', 0o775);
    envoyer(p2, 'a.txt', NOTE);
    assert.equal(mode(r2), 0o775);
  });

  it('racine qui est un fichier ordinaire, ou un lien vers un fichier : 503', () => {
    const { p, racine, base } = monde();
    rmSync(racine, { recursive: true });
    writeFileSync(racine, 'je ne suis pas un dossier');
    refuse(() => p.debut({ nom: 'a.txt', type: 'text/plain', taille: 3 }, { maire: MAIRE }), 503, /inaccessible/);
    rmSync(racine);
    const cible = join(base, 'cible-fichier');
    writeFileSync(cible, 'x');
    symlinkSync(cible, racine);
    refuse(() => p.debut({ nom: 'a.txt', type: 'text/plain', taille: 3 }, { maire: MAIRE }), 503, /inaccessible/);
    assert.equal(readFileSync(cible, 'utf8'), 'x');
  });

  it('racine non inscriptible : 503 (saute sous root : `access` y réussit toujours)', { skip: root ? 'sous root un dossier en 0o555 reste inscriptible : essai joué par un compte ordinaire' : false }, () => {
    const { p, racine } = monde('proprietaire', 0o555);
    refuse(() => p.debut({ nom: 'a.txt', type: 'text/plain', taille: 3 }, { maire: MAIRE }), 503, /inaccessible/);
    assert.deepEqual(readdirSync(racine), []);
    chmodSync(racine, 0o755);
  });
});

describe('E-4 : aucun lien suivi (REQ-011, TS-5, AC-12)', () => {
  const piege = (base: string) => {
    const cible = join(base, 'ailleurs');
    mkdirSync(cible);
    return cible;
  };

  // La cible a tantôt un mode trop ouvert (755 : la mise en droits sans suivre de lien refuserait déjà), tantôt EXACTEMENT le mode voulu (700 : seul le
  // `lstat` du dossier protège, aucune mise en droits n'a lieu).
  for (const modeCible of [0o755, 0o700]) {
    it(`\`pieces/\` remplacé par un lien vers un autre dossier (cible en ${modeCible.toString(8)}) : 503, rien écrit à la cible`, () => {
      const { p, racine, base } = monde();
      const cible = piege(base);
      chmodSync(cible, modeCible);
      symlinkSync(cible, join(racine, 'pieces'));
      refuse(() => p.debut({ nom: 'a.txt', type: 'text/plain', taille: 3 }, { maire: MAIRE }), 503, /inaccessible/);
      assert.deepEqual(readdirSync(cible), []);
      assert.equal(mode(cible), modeCible, 'le mode de la cible n’est pas touché');
    });
  }

  for (const modeCible of [0o755, 0o700]) {
    it(`le dossier du jour remplacé par un lien (cible en ${modeCible.toString(8)}) : 503, rien écrit ni « chmodé » à la cible`, () => {
      const { p, racine, base } = monde();
      const r = envoyer(p, 'a.txt', NOTE);
      const cible = piege(base);
      chmodSync(cible, modeCible);
      rmSync(join(racine, 'pieces', r.jour), { recursive: true });
      symlinkSync(cible, join(racine, 'pieces', r.jour));
      refuse(() => p.debut({ nom: 'b.txt', type: 'text/plain', taille: 3 }, { maire: MAIRE }), 503, /inaccessible/);
      assert.deepEqual(readdirSync(cible), []);
      assert.equal(mode(cible), modeCible, 'le mode de la cible n’est pas touché');
    });
  }

  it('`.part` remplacé par un lien entre deux morceaux : le morceau est refusé, la cible reste intacte', () => {
    const { p, racine, base } = monde();
    const gros = Buffer.alloc(MORCEAU + 10, 65);
    const { id } = p.debut({ nom: 'gros.txt', type: 'text/plain', taille: gros.length }, { maire: MAIRE });
    p.morceau({ id, rang: 0, donnees: gros.subarray(0, MORCEAU).toString('base64') });
    const jour = readdirSync(join(racine, 'pieces'))[0]!;
    const part = join(racine, 'pieces', jour, `.${id}.part`);
    const cible = join(base, 'cible.txt');
    writeFileSync(cible, 'intact');
    rmSync(part);
    symlinkSync(cible, part);
    refuse(() => p.morceau({ id, rang: 1, donnees: gros.subarray(MORCEAU).toString('base64') }), 503, /écriture de la pièce impossible/);
    assert.equal(readFileSync(cible, 'utf8'), 'intact');
    assert.equal(existsSync(part), false, 'le lien est effacé comme lien, pas sa cible');
    refuse(() => p.fin({ id, sha256: sha(gros) }), 404, /pièce inconnue/);
  });

  it('un `.part` déjà là au premier morceau (fichier, lien) : refusé (O_EXCL), la cible n’est pas écrite', () => {
    const { p, racine, base } = monde();
    const { id } = p.debut({ nom: 'a.txt', type: 'text/plain', taille: NOTE.length }, { maire: MAIRE });
    const jour = readdirSync(join(racine, 'pieces'))[0]!;
    const cible = join(base, 'cible.txt');
    writeFileSync(cible, 'intact');
    symlinkSync(cible, join(racine, 'pieces', jour, `.${id}.part`));
    refuse(() => p.morceau({ id, rang: 0, donnees: NOTE.toString('base64') }), 503, /écriture de la pièce impossible/);
    assert.equal(readFileSync(cible, 'utf8'), 'intact');
  });

  it('`.part` devenu un lien juste avant `fin` : refusé, `renameSync` ne déplace pas la cible', () => {
    const { p, racine, base } = monde();
    const { id } = p.debut({ nom: 'a.txt', type: 'text/plain', taille: NOTE.length }, { maire: MAIRE });
    p.morceau({ id, rang: 0, donnees: NOTE.toString('base64') });
    const jour = readdirSync(join(racine, 'pieces'))[0]!;
    const part = join(racine, 'pieces', jour, `.${id}.part`);
    const cible = join(base, 'cible.txt');
    writeFileSync(cible, 'intact');
    rmSync(part);
    symlinkSync(cible, part);
    refuse(() => p.fin({ id, sha256: sha(NOTE) }), 503, /écriture de la pièce impossible/);
    assert.equal(readFileSync(cible, 'utf8'), 'intact');
  });

  it('fichier final remplacé par un lien : `existe` faux, `document` nul, la cible n’est pas lue', () => {
    const { p, racine, base } = monde();
    const r = envoyer(p, 'note.txt', NOTE);
    const final = join(racine, 'pieces', r.jour, `${r.id}-note.txt`);
    const cible = join(base, 'secret.txt');
    writeFileSync(cible, 'secret du cockpit');
    rmSync(final);
    symlinkSync(cible, final);
    assert.equal(p.existe(r.jour, r.id, MAIRE), false);
    assert.equal(p.document(`pieces/projet-a.maire-1/${r.jour}/${r.id}`), null);
  });

  it('`pieces/` ou le jour devenus des liens en lecture : `existe` faux, `document` nul', () => {
    const { p, racine, base } = monde();
    const r = envoyer(p, 'note.txt', NOTE);
    const copie = join(base, 'copie');
    mkdirSync(copie);
    writeFileSync(join(copie, `${r.id}-note.txt`), NOTE);
    rmSync(join(racine, 'pieces', r.jour), { recursive: true });
    symlinkSync(copie, join(racine, 'pieces', r.jour));
    assert.equal(p.existe(r.jour, r.id, MAIRE), false);
    assert.equal(p.document(`pieces/projet-a.maire-1/${r.jour}/${r.id}`), null);
  });

  it('un FIFO à la place du fichier final : nul, sans bloquer', () => {
    const { p, racine } = monde();
    const r = envoyer(p, 'note.txt', NOTE);
    const final = join(racine, 'pieces', r.jour, `${r.id}-note.txt`);
    rmSync(final);
    execFileSync('mkfifo', [final]);
    assert.equal(p.existe(r.jour, r.id, MAIRE), false);
    assert.equal(p.document(`pieces/projet-a.maire-1/${r.jour}/${r.id}`), null);
  });

  it('un fichier plus gros que la borne est refusé à la lecture (la taille se juge sur le descripteur)', () => {
    const { p, racine } = monde();
    const r = envoyer(p, 'note.txt', NOTE);
    const final = join(racine, 'pieces', r.jour, `${r.id}-note.txt`);
    writeFileSync(final, Buffer.alloc(1));
    // sparse : la taille dépasse MAX_PIECE sans occuper de disque
    execFileSync('truncate', ['-s', String(25 * 2 ** 20 + 1), final]);
    assert.equal(p.existe(r.jour, r.id, MAIRE), false);
    assert.equal(p.document(`pieces/projet-a.maire-1/${r.jour}/${r.id}`), null);
  });

  it('une image rangée chez un maire est servie comme image, le reste en téléchargement', () => {
    const { p } = monde();
    const i = envoyer(p, 'a.png', PNG);
    const t = envoyer(p, 'note.txt', NOTE);
    assert.equal(p.document(`pieces/projet-a.maire-1/${i.jour}/${i.id}`)?.type, 'image/png');
    const d = p.document(`pieces/projet-a.maire-1/${t.jour}/${t.id}`);
    assert.equal(d?.type, 'application/octet-stream');
    assert.equal(d?.telechargement, true);
  });
});
