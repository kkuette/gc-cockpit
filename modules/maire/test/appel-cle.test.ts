// La clé `voix` par maire (gc-cockpit#121 étape 1, `maire` 0.23.0) : E-1 (REQ-001) et E-2 (REQ-001, REQ-002). Tout est factice : `projet-a`, `maire-1`,
// chemins d'exemple `/srv/maire-1/gabarit-vocal.md`. Aucune valeur de config ne doit figurer dans un message de refus.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { Maire, type ConfigMaire } from '../maire.ts';
import { lireVoix, MAX_GABARIT } from '../voix-cle.ts';

const CHEMIN = '/srv/maire-1/gabarit-vocal.md';
const NOM = '`voix` du maire projet-a/maire-1';

describe('lireVoix : le chemin du gabarit, validé au chargement (E-1, REQ-001)', () => {
  it('absente : null (éteinte, le code d’avant)', () => assert.equal(lireVoix(undefined), null));

  it('un chemin valide est rendu normalisé', () => {
    assert.deepEqual(lireVoix({ gabarit: CHEMIN }), { gabarit: CHEMIN });
    assert.deepEqual(lireVoix({ gabarit: '/srv//maire-1/./gabarit-vocal.md' }), { gabarit: CHEMIN });
    assert.deepEqual(lireVoix({ gabarit: '/srv/maire-1/dossier/' }), { gabarit: '/srv/maire-1/dossier' });
    assert.deepEqual(lireVoix({ gabarit: `/${'a'.repeat(MAX_GABARIT - 1)}` }), { gabarit: `/${'a'.repeat(MAX_GABARIT - 1)}` }, 'exactement 300 caractères');
  });

  // [nom du cas, valeur de `voix`, fin du message attendu]
  const refus: [string, unknown, string][] = [
    ['null', null, 'doit être un objet { gabarit, distantes?, micro? }'],
    ['un tableau', [CHEMIN], 'doit être un objet { gabarit, distantes?, micro? }'],
    ['un texte', CHEMIN, 'doit être un objet { gabarit, distantes?, micro? }'],
    ['un nombre', 7, 'doit être un objet { gabarit, distantes?, micro? }'],
    ['un booléen', true, 'doit être un objet { gabarit, distantes?, micro? }'],
    ['un champ en trop', { gabarit: CHEMIN, autre: 1 }, 'ne porte que les champs gabarit, distantes et micro'],
    ['un seul champ, mais pas le bon', { temoin: CHEMIN }, 'ne porte que les champs gabarit, distantes et micro'],
    ['gabarit absent', {}, ': le champ gabarit est requis'],
    ['gabarit vide', { gabarit: '' }, ': gabarit doit être une chaîne de 1 à 300 caractères'],
    ['gabarit pas une chaîne', { gabarit: 3 }, ': gabarit doit être une chaîne de 1 à 300 caractères'],
    ['301 caractères', { gabarit: `/${'a'.repeat(MAX_GABARIT)}` }, ': gabarit doit être une chaîne de 1 à 300 caractères'],
    ['un caractère de contrôle', { gabarit: '/srv/maire-1/a\x07b' }, 'ni crochet'],
    ['une tabulation', { gabarit: '/srv/maire-1/a\tb' }, 'ni crochet'],
    ['un caractère de format (largeur nulle)', { gabarit: '/srv/maire-1/a\u200bb' }, 'ni crochet'],
    ['un caractère de combinaison', { gabarit: '/srv/maire-1/e\u0301' }, 'ni crochet'],
    ['U+2028', { gabarit: '/srv/maire-1/a\u2028b' }, 'ni crochet'],
    ['U+2029', { gabarit: '/srv/maire-1/a\u2029b' }, 'ni crochet'],
    ['un saut de ligne', { gabarit: '/srv/maire-1/a\nb' }, 'ni crochet'],
    ['un retour chariot', { gabarit: '/srv/maire-1/a\rb' }, 'ni crochet'],
    ['hors du plan de base', { gabarit: '/srv/maire-1/\u{1F600}' }, 'ni crochet'],
    ['un crochet ouvrant', { gabarit: '/srv/maire-1/[a' }, 'ni crochet'],
    ['un crochet fermant', { gabarit: '/srv/maire-1/a]' }, 'ni crochet'],
    ['relatif', { gabarit: 'maire-1/gabarit-vocal.md' }, ': gabarit doit être un chemin absolu'],
    ['un segment ..', { gabarit: '/srv/maire-1/../gabarit-vocal.md' }, ': gabarit ne doit contenir aucun segment « .. »'],
    ['la racine', { gabarit: '/' }, ': gabarit doit désigner un fichier, pas la racine du système'],
    ['la racine, doublée', { gabarit: '//' }, ': gabarit doit désigner un fichier, pas la racine du système'],
  ];
  for (const [nom, v, fin] of refus) {
    it(`refusé : ${nom}`, () => {
      assert.throws(
        () => lireVoix(v, NOM),
        (e: Error) => {
          assert.ok(e.message.startsWith(`${NOM} `), e.message);
          assert.ok(e.message.endsWith(fin), `${e.message} ne finit pas par « ${fin} »`);
          return true;
        },
      );
    });
  }

  it('le message ne recopie jamais la valeur ni un champ reçu (témoin)', () => {
    const valeurs: unknown[] = [
      { gabarit: '/srv/temoin-valeur-secrete/a\x07' },
      { gabarit: 'temoin-valeur-secrete' },
      { gabarit: '/srv/temoin-valeur-secrete/../x' },
      { 'temoin-champ-secret': '/srv/temoin-valeur-secrete' },
      'temoin-valeur-secrete',
    ];
    for (const v of valeurs) assert.throws(() => lireVoix(v, NOM), (e: Error) => !/temoin/.test(e.message), JSON.stringify(v));
  });

  it('le nom par défaut est celui de la clé du maire historique', () => {
    assert.throws(() => lireVoix({ gabarit: 'relatif' }), /^Error: `maire\.voix` : gabarit doit être un chemin absolu$/);
  });
});

describe('le constructeur et le source (E-2, REQ-001, REQ-002)', () => {
  const sortie = { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined };
  const cfg = (voix: unknown): ConfigMaire => ({ api: 'http://127.0.0.1:1', city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: '/nulle/part', transcripts: '/nulle/part', ...(voix === undefined ? {} : { voix }) });

  it('le module ne démarre pas : maire historique (`maire.voix`) et identité explicite (`voix` du maire <projet>/<maire>)', () => {
    assert.throws(() => new Maire(cfg({ gabarit: 'relatif' }), sortie), /^Error: `maire\.voix` : gabarit doit être un chemin absolu$/);
    assert.throws(() => new Maire(cfg({ gabarit: 'relatif' }), sortie, '', undefined, { identite: 'projet-a/maire-1' }), /^Error: `voix` du maire projet-a\/maire-1 : gabarit doit être un chemin absolu$/);
    assert.throws(() => new Maire(cfg(true), sortie, '', undefined, { identite: 'projet-a/maire-1' }), /^Error: `voix` du maire projet-a\/maire-1 doit être un objet \{ gabarit, distantes\?, micro\? \}$/);
  });

  it('clé absente : le maire n’offre pas le mode appel ; clé valide : il l’offre', () => {
    const sans = new Maire(cfg(undefined), sortie);
    assert.equal(sans.voix, null);
    assert.equal('appel_permis' in sans.etat(), false);
    const avec = new Maire(cfg({ gabarit: CHEMIN }), sortie, '', undefined, { identite: 'projet-a/maire-1' });
    assert.deepEqual(avec.voix, { gabarit: CHEMIN });
    assert.equal(avec.etat().appel_permis, true);
  });

  const source = (f: string): string => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  // Le corps d'une fonction ou d'une méthode : du début de sa signature à la première accolade fermante en tête de ligne qui la ferme.
  const corps = (src: string, debut: string): string => {
    const i = src.indexOf(debut);
    assert.ok(i >= 0, `${debut} introuvable`);
    const fin = src.indexOf('\n  }\n', i);
    const finFonction = src.indexOf('\n}\n', i);
    const f = debut.startsWith('export function') ? finFonction : fin;
    assert.ok(f > i, `fin de ${debut} introuvable`);
    return src.slice(i, f);
  };

  it('le cockpit ne lit pas le fichier du gabarit et ne teste pas son existence : aucun accès au disque dans `lireVoix` ni `garderAppel`', () => {
    const src = source('maire.ts');
    for (const [quoi, c] of [
      ['lireVoix', corps(source('voix-cle.ts'), 'export function lireVoix')],
      ['garderAppel', corps(src, '  garderAppel(')],
    ] as const) {
      assert.ok(c.length > 100, `${quoi} : corps trouvé`);
      assert.doesNotMatch(c, /\b(statSync|lstatSync|existsSync|accessSync|readFileSync|readFile|stat|lstat|access|exists|open|openSync|realpathSync|readdirSync)\s*\(/, `${quoi} touche le disque`);
    }
  });

  it('`voix` n’est dans aucun défaut du module (config de l’instance seulement)', () => {
    const m = JSON.parse(source('module.json')) as { defauts?: Record<string, unknown> };
    assert.equal(m.defauts === undefined || !('voix' in m.defauts), true);
    const defauts = /export const DEFAUTS[^]*?\n};?\n/.exec(source('serveur.ts')) ?? /const DEFAUTS[^]*?\n};?\n/.exec(source('serveur.ts'));
    if (defauts) assert.doesNotMatch(defauts[0], /voix/);
  });
});
