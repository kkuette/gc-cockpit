// Thèmes de couleur (web/src/theme.css, web/src/palette.ts) : chaque thème définit tous les jetons de
// couleur dans ses trois blocs (clair, sombre système, sombre forcé), le texte atteint 4,5 pour 1 partout,
// les listes du serveur, de la coque et de theme.css ont les mêmes ids, et le thème actuel n'a pas bougé.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { PALETTES as PALETTES_SERVEUR } from '../../serveur/src/protocole.ts';
import type { Stockage } from '../src/largeur.ts';
import { CLE_PALETTE, ecrirePalette, lirePalette, PALETTES, paletteEffective } from '../src/palette.ts';

const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

type Decls = Map<string, string>;
interface Bloc {
  selecteur: string;
  media: boolean;
  decls: Decls;
}

// Analyse à la main : des règles `sel { decls }` au premier niveau, et des `@media (…) { règles }` qui en
// contiennent. Un bloc que l'analyse ne verrait pas ferait passer une recette à tort : le nombre de blocs est contrôlé plus bas.
function analyser(texte: string): Bloc[] {
  const blocs: Bloc[] = [];
  const lire = (s: string, media: boolean) => {
    let i = 0;
    while (i < s.length) {
      const o = s.indexOf('{', i);
      if (o < 0) break;
      let prof = 1;
      let f = o + 1;
      while (prof > 0 && f < s.length) {
        prof += s[f] === '{' ? 1 : s[f] === '}' ? -1 : 0;
        f++;
      }
      const tete = s.slice(i, o).trim();
      const corps = s.slice(o + 1, f - 1);
      if (tete.startsWith('@media')) lire(corps, true);
      else {
        const decls: Decls = new Map();
        for (const d of corps.split(';')) {
          const c = d.indexOf(':');
          if (c > 0) decls.set(d.slice(0, c).trim(), d.slice(c + 1).trim());
        }
        blocs.push({ selecteur: tete, media, decls });
      }
      i = f;
    }
  };
  lire(texte, false);
  return blocs;
}

const blocs = analyser(css);
const sel = (p: string) => (p === 'actuel' ? ':root' : `:root[data-palette="${p}"]`);
const systeme = (p: string) => `${sel(p)}:not([data-theme="light"])`;
const forcee = (p: string) => (p === 'actuel' ? ':root[data-theme="dark"]' : `${sel(p)}[data-theme="dark"]`);
const trouver = (selecteur: string, media: boolean) => blocs.filter((b) => b.selecteur === selecteur && b.media === media);

const SOMBRE_SEUL = ['monokai'];
const ids = PALETTES.map((p) => p.id);
// Les jetons de couleur : ceux du bloc sombre d'`actuel`, qui ne porte que des couleurs (les tailles, polices et
// rayons ne vivent que dans :root).
const COULEURS = [...trouver(forcee('actuel'), false)[0].decls.keys()];

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contraste = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

// color-mix(in oklab, a p%, b) du navigateur : mélange dans l'espace oklab, sans gamme à corriger pour des teintes opaques.
const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const enc = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const versLab = (h: string) => {
  const [r, g, b] = rgb(h).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const melange = (a: string, b: string, p: number) => {
  const [x, y] = [versLab(a), versLab(b)];
  const [L, A, B] = x.map((v, i) => v * p + y[i] * (1 - p));
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, enc(v)))).toString(16).padStart(2, '0')).join('');
};
// Les paliers de la carte de chaleur de tickets.css (.hm.l1 à .l5) : pourcentage de --seq sur --surface-2.
const PALIERS = [18, 36, 56, 78, 100];

// Les blocs de chaque thème, avec leur étiquette : actuel et les cinq thèmes à deux modes en ont trois, Monokai un.
const blocsDe = (p: string): { nom: string; decls: Decls; clair: boolean }[] => {
  const un = (nom: string, selecteur: string, media: boolean, clair: boolean) => {
    const t = trouver(selecteur, media);
    assert.equal(t.length, 1, `${p} : un seul bloc « ${nom} » attendu (${selecteur}), ${t.length} trouvé(s)`);
    return { nom: `${p} ${nom}`, decls: t[0].decls, clair };
  };
  return SOMBRE_SEUL.includes(p)
    ? [un('sombre', sel(p), false, false)]
    : [un('clair', sel(p), false, true), un('sombre système', systeme(p), true, false), un('sombre forcé', forcee(p), false, false)];
};

describe('theme.css : blocs des thèmes', () => {
  it("l'analyse voit tous les blocs : 3 pour actuel, 3 par thème à deux modes, 1 pour Monokai", () => {
    const attendu = ids.reduce((n, p) => n + (SOMBRE_SEUL.includes(p) ? 1 : 3), 0);
    assert.equal(blocs.length, attendu);
    assert.equal(blocs.filter((b) => b.media).length, ids.length - SOMBRE_SEUL.length);
  });

  it('les listes du serveur, de la coque, du cadre des planches et de theme.css ont les mêmes ids', () => {
    assert.deepEqual([...PALETTES_SERVEUR], ids);
    const cadre = readFileSync(new URL('../../modules/planches/cadre/planche.js', import.meta.url), 'utf8');
    const liste = /const PALETTES = \[([^\]]*)\]/.exec(cadre);
    assert.ok(liste, 'la liste du cadre est introuvable');
    assert.deepEqual([...liste[1].matchAll(/'([a-z-]+)'/g)].map((m) => m[1]), ids);
    const dansCss = [...css.matchAll(/:root\[data-palette="([a-z-]+)"\]/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(dansCss)], ids.filter((p) => p !== 'actuel'));
  });

  it("les blocs d'actuel ne portent aucun data-palette", () => {
    for (const s of [':root', ':root:not([data-theme="light"])', ':root[data-theme="dark"]']) {
      assert.equal(trouver(s, s.includes(':not')).length, 1, s);
    }
  });

  for (const p of ids) {
    describe(p, () => {
      for (const { nom, decls, clair } of blocsDe(p)) {
        it(`${nom} : tous les jetons de couleur et color-scheme`, () => {
          assert.ok(COULEURS.includes('color-scheme') && COULEURS.includes('--bg') && COULEURS.includes('--shadow'));
          for (const k of COULEURS) assert.ok(decls.has(k), `${nom} : ${k} manque`);
          if (p !== 'actuel' || !clair) assert.deepEqual([...decls.keys()].sort(), [...COULEURS].sort(), `${nom} : jetons en trop`);
          assert.equal(decls.get('color-scheme'), clair ? 'light' : 'dark');
        });

        it(`${nom} : carte de chaleur, chiffres des cinq paliers à 4,5 pour 1`, () => {
          const v = (k: string) => (decls.get(k) as string).replace('var(--text)', decls.get('--text') as string);
          PALIERS.forEach((pc, n) => {
            const encre = n < 3 ? v('--text') : v(n === 3 ? '--on-seq4' : '--on-seq5');
            const fond = melange(v('--seq'), v('--surface-2'), pc / 100);
            const c = contraste(encre, fond);
            assert.ok(c >= 4.5, `${nom} : palier ${n + 1} (${pc} %) ${encre} sur ${fond} : ${c.toFixed(2)}`);
          });
        });

        it(`${nom} : contraste d'au moins 4,5 pour 1`, () => {
          const surface = decls.get('--surface') as string;
          for (const k of ['--text', '--muted', '--accent', '--ok', '--warn', '--danger']) {
            const c = contraste(decls.get(k) as string, surface);
            assert.ok(c >= 4.5, `${nom} : ${k} ${decls.get(k)} sur --surface : ${c.toFixed(2)}`);
          }
          const c = contraste(decls.get('--on-accent') as string, decls.get('--accent') as string);
          assert.ok(c >= 4.5, `${nom} : --on-accent sur --accent : ${c.toFixed(2)}`);
        });
      }

      if (!SOMBRE_SEUL.includes(p)) {
        it('les deux blocs sombres ont les mêmes déclarations', () => {
          const [, sys, forc] = blocsDe(p);
          assert.deepEqual([...sys.decls], [...forc.decls]);
        });
      }
    });
  }
});

describe("theme.css : le thème actuel n'a pas bougé", () => {
  const clair = {
    'color-scheme': 'light', '--bg': '#f3f3f1', '--surface': '#fcfcfb', '--surface-2': '#efeeeb', '--border': '#d6d5cf', '--text': '#1b1b1a', '--muted': '#5a5955',
    '--accent': '#2160b0', '--on-accent': '#ffffff', '--accent-soft': 'rgba(33, 96, 176, .12)', '--ok': '#13740f', '--warn': '#8a5a00', '--danger': '#c0302f',
    '--s1': '#2a78d6', '--s2': '#eb6834', '--s3': '#1baf7a', '--s4': '#eda100', '--off': '#7d7c77', '--seq': '#256abf', '--on-seq4': 'var(--text)', '--on-seq5': '#ffffff',
    '--bar-bg': 'rgba(243, 243, 241, .92)', '--shadow': '0 1px 2px rgba(0, 0, 0, .08)',
  };
  const sombre = {
    'color-scheme': 'dark', '--bg': '#0f0f0e', '--surface': '#1a1a19', '--surface-2': '#242422', '--border': '#383835', '--text': '#f0efec', '--muted': '#b3b2aa',
    '--accent': '#6da7ec', '--on-accent': '#0b0b0b', '--accent-soft': 'rgba(109, 167, 236, .16)', '--ok': '#3cb83c', '--warn': '#f2b331', '--danger': '#f07575',
    '--s1': '#3987e5', '--s2': '#d95926', '--s3': '#199e70', '--s4': '#c98500', '--off': '#8a8983', '--seq': '#5598e7', '--on-seq4': '#0b0b0b', '--on-seq5': '#0b0b0b',
    '--bar-bg': 'rgba(15, 15, 14, .92)', '--shadow': '0 1px 3px rgba(0, 0, 0, .4)',
  };
  const pris = (d: Decls) => Object.fromEntries(COULEURS.map((k) => [k, d.get(k)]));
  it('clair, sombre système et sombre forcé gardent leurs valeurs', () => {
    assert.deepEqual(pris(trouver(':root', false)[0].decls), clair);
    assert.deepEqual(pris(trouver(':root:not([data-theme="light"])', true)[0].decls), sombre);
    assert.deepEqual(pris(trouver(':root[data-theme="dark"]', false)[0].decls), sombre);
  });
});

// Choix du navigateur et défaut de l'instance (web/src/palette.ts).
const memoire = (): Stockage & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const casse = (): Stockage => {
  const refus = () => {
    throw new Error('stockage refusé');
  };
  return { getItem: refus, setItem: refus, removeItem: refus };
};

describe('choix de la palette', () => {
  it('la clé est voisine de celle de la bascule clair/sombre', () => {
    assert.equal(CLE_PALETTE, 'gc-cockpit.palette');
  });

  it('paletteEffective : choix connu > défaut de l’instance connu > actuel', () => {
    assert.equal(paletteEffective('gruvbox', 'nord'), 'gruvbox');
    assert.equal(paletteEffective(undefined, 'nord'), 'nord');
    assert.equal(paletteEffective('rose', 'nord'), 'nord');
    assert.equal(paletteEffective('rose', 'bleu'), 'actuel');
    assert.equal(paletteEffective(undefined, undefined), 'actuel');
    assert.equal(paletteEffective('gruvbox', undefined), 'gruvbox');
  });

  it('écrire retient le choix, le lire le rend', () => {
    const s = memoire();
    ecrirePalette(s, 'tokyo-night');
    assert.equal(s.m.get(CLE_PALETTE), 'tokyo-night');
    assert.equal(lirePalette(s), 'tokyo-night');
  });

  it('« défaut de l’instance » efface la clé', () => {
    const s = memoire();
    ecrirePalette(s, 'nord');
    ecrirePalette(s, undefined);
    assert.equal(s.m.has(CLE_PALETTE), false);
    assert.equal(lirePalette(s), undefined);
  });

  it('une valeur absente ou inconnue est lue comme absente', () => {
    const s = memoire();
    assert.equal(lirePalette(s), undefined);
    s.m.set(CLE_PALETTE, 'rose');
    assert.equal(lirePalette(s), undefined);
    s.m.set(CLE_PALETTE, '');
    assert.equal(lirePalette(s), undefined);
  });

  it('sans stockage ou avec un stockage qui refuse : pas d’exception, défaut de l’instance', () => {
    for (const s of [undefined, casse()]) {
      assert.doesNotThrow(() => ecrirePalette(s, 'nord'));
      assert.doesNotThrow(() => ecrirePalette(s, undefined));
      assert.equal(lirePalette(s), undefined);
    }
  });
});
