// Tests du style d'une planche (gc-cockpit#56) : `publier --style propre|cockpit` (gardé à la republication,
// valeur inconnue refusée), injection de page() selon le style (défaut inchangé, `propre` réduit aux ancres),
// ancres et sélection présentes dans les deux modes, révision archivée au style de la planche, data-theme.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { after, describe, it } from 'node:test';
import { meta, principal, publier } from '../planche.ts';
import { page } from '../serveur.ts';
import { suffixeCadre } from '../web/suffixe.ts';

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-style-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const R = join(TMP, 'planches');
const THEME = join(TMP, 'theme.css');
const JETONS = ':root { --jeton-du-theme: #123456; }';
writeFileSync(THEME, JETONS);
const cadre = (f: string) => readFileSync(join(import.meta.dirname, '..', 'cadre', f), 'utf8');
const html = (corps: string) => Buffer.from(`<!doctype html><html><head><title>t</title></head><body>${corps}</body></html>`);
const brut = (id: string) => JSON.parse(readFileSync(join(R, id, 'meta.json'), 'utf8')) as Record<string, unknown>;
const servi = (id: string, rev?: number) => page(R, id, THEME, rev)?.toString() ?? '';
// L'injection : tout ce qui précède le <title> de la planche.
const injection = (p: string) => p.slice(p.indexOf('<head>') + '<head>'.length, p.indexOf('<title>'));

function cli(...argv: string[]) {
  const sortie: string[] = [];
  const err: string[] = [];
  const ecrit = process.stderr.write;
  process.stderr.write = ((s: string) => (err.push(String(s)), true)) as typeof process.stderr.write;
  let code: number;
  try {
    code = principal(argv, { racine: R, lien: 'http://x/#planches/{id}', epinglee: 'aujourdhui' }, (s) => sortie.push(s));
  } finally {
    process.stderr.write = ecrit;
  }
  return { code, sortie, err: err.join('') };
}

describe('publier --style', () => {
  it('propre s’écrit dans meta.json, se garde à la republication, cockpit retire la clé', () => {
    assert.equal(publier(R, html('a'), 'A', 'a', { style: 'propre' }).style, 'propre');
    assert.equal(brut('a')['style'], 'propre');
    assert.equal(publier(R, html('b'), 'A', 'a').style, 'propre', 'sans l’option : la valeur d’avant');
    assert.equal(brut('a')['style'], 'propre');
    const retire = publier(R, html('c'), 'A', 'a', { style: 'cockpit' });
    assert.ok(!('style' in retire) && !('style' in brut('a')), '`cockpit` retire la clé');
    assert.ok(!('style' in publier(R, html('d'), 'A', 'a')), 'et reste le défaut ensuite');
  });

  it('sans l’option, un meta.json reste ce qu’il était : mêmes clés, aucune clé style', () => {
    publier(R, html('x'), 'Sans', 'sans');
    assert.deepEqual(Object.keys(brut('sans')), ['id', 'titre', 'cree', 'maj', 'rev']);
    publier(R, html('x'), 'Sans', 'sans', { style: 'cockpit' });
    assert.deepEqual(Object.keys(brut('sans')), ['id', 'titre', 'cree', 'maj', 'rev']);
  });

  it('une valeur inconnue est refusée : erreur, rien n’est publié', () => {
    publier(R, html('avant'), 'Refus', 'refus', { style: 'propre' });
    for (const v of ['Propre', 'sombre', '', ' propre', '__proto__']) {
      assert.throws(() => publier(R, html('apres'), 'Refus', 'refus', { style: v }), /style inconnu/, v);
    }
    assert.equal(meta(R, 'refus')?.rev, 1, 'ni révision ni fichier de plus');
    assert.match(readFileSync(join(R, 'refus', 'planche.html'), 'utf8'), /avant/);
    assert.throws(() => publier(R, html('x'), 'Neuve', 'neuve-refus', { style: 'sombre' }), /style inconnu/);
    assert.equal(meta(R, 'neuve-refus'), null, 'une planche neuve n’apparaît pas non plus');
  });

  it('la CLI : propre, republier garde, cockpit retire ; une valeur inconnue ou absente sort en 2, rien publié', () => {
    const f = join(TMP, 'p.html');
    writeFileSync(f, html('cli'));
    assert.equal(cli('publier', f, '--titre', 'Cli', '--id', 'cli', '--style', 'propre').code, 0);
    assert.equal(meta(R, 'cli')?.style, 'propre');
    assert.equal(cli('publier', f, '--titre', 'Cli', '--id', 'cli').code, 0);
    assert.equal(meta(R, 'cli')?.style, 'propre');
    for (const argv of [['--style', 'sombre'], ['--style']]) {
      const r = cli('publier', f, '--titre', 'Cli', '--id', 'cli', ...argv);
      assert.equal(r.code, 2, argv.join(' '));
      assert.match(r.err, /planche : style (inconnu « sombre »|manquant) ; styles : cockpit propre/);
    }
    assert.equal(meta(R, 'cli')?.rev, 2, 'les refus ne publient rien');
    assert.equal(cli('publier', f, '--titre', 'Cli', '--id', 'cli', '--style', 'cockpit').code, 0);
    assert.equal(meta(R, 'cli')?.style, undefined);
  });

  it('l’aide du CLI nomme l’option', () => {
    const r = cli('--help');
    assert.equal(r.code, 0);
    assert.match(r.sortie.join('\n'), /--style propre\|cockpit/);
    assert.match(readFileSync(join(import.meta.dirname, '..', 'planche.ts'), 'utf8').split('\n').slice(0, 40).join('\n'), /--style propre\|cockpit/, 'et l’en-tête du fichier');
  });

  it('un meta.json édité à la main avec un style inconnu se lit comme cockpit', () => {
    publier(R, html('m'), 'Main', 'main');
    writeFileSync(join(R, 'main', 'meta.json'), JSON.stringify({ ...brut('main'), style: 'rose' }));
    assert.ok(injection(servi('main')).includes(JETONS));
    assert.equal(publier(R, html('m2'), 'Main', 'main').style, undefined, 'republier ne recopie pas la valeur inconnue');
  });
});

describe('page() selon le style', () => {
  it('cockpit (défaut, clé absente) : thème, base, ancres, script, octet pour octet', () => {
    publier(R, html('<p data-ancre="x">y</p>'), 'Défaut', 'defaut');
    const attendu = `<style>${JETONS}${cadre('planche.css')}${cadre('ancres.css')}</style><script>${cadre('planche.js')}</script>`;
    assert.equal(injection(servi('defaut')), attendu);
    publier(R, html('<p>y</p>'), 'Défaut', 'defaut', { style: 'cockpit' });
    assert.equal(injection(servi('defaut')), attendu, '`--style cockpit` : la même chose');
  });

  it('cockpit : base + ancres disent les mêmes règles que le planche.css d’avant la découpe', () => {
    // Les règles du fichier d’avant (commentaires et repli des jetons mis à part), empreinte prise sur la base du #56.
    const regles = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/var\((--[a-z0-9-]+), color-mix\([^()]*(?:\([^()]*\)[^()]*)*\)\)/g, 'var($1)').replace(/var\((--[a-z0-9-]+),[^()]*\)/g, 'var($1)').replace(/\s+/g, ' ').trim();
    const h = createHash('sha256').update(regles(cadre('planche.css') + cadre('ancres.css'))).digest('hex');
    assert.equal(h, '2cdc01b37fada713724f86b02d21ae8df3855414fa94af814bab8cfc1b0df27a');
  });

  it('propre : ni thème ni base, mais les ancres, le besoin du cadre et le script', () => {
    publier(R, html('<p data-ancre="x" class="ok">y</p>'), 'Propre', 'propre', { style: 'propre' });
    const inj = injection(servi('propre'));
    assert.equal(inj, `<style>html{overflow-y:hidden}${cadre('ancres.css')}</style><script>${cadre('planche.js')}</script>`);
    assert.ok(!inj.includes(JETONS), 'pas de theme.css');
    assert.ok(!inj.includes(cadre('planche.css')), 'pas la base');
    for (const marque of ['font: var(--fs-body)', 'border-collapse', '.ok {', 'h1, h2, h3']) assert.ok(!inj.includes(marque), `${marque} est de la base`);
    assert.ok(inj.includes('<script>') && inj.includes('addEventListener'));
  });

  it('propre : la planche passe après l’injection et garde ses propres couleurs', () => {
    publier(R, html('<style>body{background:#fdf6e3}</style>'), 'Couleurs', 'couleurs', { style: 'propre' });
    const p = servi('couleurs');
    assert.ok(p.indexOf('gc-fil') < p.indexOf('background:#fdf6e3'));
    assert.ok(p.indexOf('<script>') < p.indexOf('<title>'), 'injection en tête');
  });

  it('les règles d’ancre et de sélection sont dans les deux modes, avec un repli pour chaque jeton', () => {
    const regles = ['[data-ancre]:hover', '[data-ancre][data-lot]', '[data-ancre][data-choisi]', 'svg [data-ancre][data-choisi]', 'gc-repere', 'gc-rangee', 'gc-fil'];
    for (const id of ['defaut', 'propre']) {
      const inj = injection(servi(id));
      for (const r of regles) assert.ok(inj.includes(r), `${id} : ${r}`);
    }
    const css = cadre('ancres.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const jetons = [...css.matchAll(/var\(--[a-z0-9-]+(.)/g)];
    assert.ok(jetons.length >= 15);
    for (const [tout, suite] of jetons) assert.equal(suite, ',', `${tout} a un repli`);
    assert.doesNotMatch(css, /var\(--(bg|surface-2|border|muted|ok|warn|danger|mono|sp-\d|fs-body|fs-s|lh)\b/, 'rien de la base dans les ancres');
  });

  it('les replis des pastilles sont lisibles (AA) sur fond clair comme sombre', () => {
    const lum = (h: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contraste = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    const repli = (jeton: string) => new RegExp(`var\\(${jeton}, (#[0-9a-f]{6})\\)`).exec(cadre('ancres.css'))![1];
    const [texte, surface, accent, surAccent, s2] = ['--text', '--surface', '--accent', '--on-accent', '--s2'].map(repli);
    // pastille de fil sans --accent-soft : l'accent à 18 % sur --surface (opaque, d'accord avec --text de la planche)
    const melange = (a: string, b: string, k: number) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * k + parseInt(b.slice(i, i + 2), 16) * (1 - k)).toString(16).padStart(2, '0')).join('');
    const soft = melange(accent, surface, 0.18);
    assert.match(cadre('ancres.css'), /var\(--accent-soft, color-mix\(in srgb, var\(--accent, #3b82d6\) 18%, var\(--surface, #ffffff\)\)\)/);
    assert.ok(contraste(texte, surface) >= 4.5, 'texte de la pastille de repère');
    assert.ok(contraste(texte, soft) >= 4.5, 'texte de la pastille de fil');
    assert.ok(contraste(surAccent, accent) >= 4.5, 'pastille de fil au survol');
    for (const fond of ['#ffffff', '#1a1a19']) for (const trait of [accent, s2]) assert.ok(contraste(trait, fond) >= 3, `contour ${trait} sur ${fond}`);
  });

  it('une révision archivée suit le style actuel de la planche (meta.json), pas celui de sa publication', () => {
    publier(R, html('<p>rev un</p>'), 'Rev', 'rev');
    publier(R, html('<p>rev deux</p>'), 'Rev', 'rev', { style: 'propre' });
    publier(R, html('<p>rev trois</p>'), 'Rev', 'rev', { style: 'cockpit' });
    assert.ok(injection(servi('rev', 1)).includes(JETONS), 'la rév. 1 a suivi la planche revenue en cockpit');
    publier(R, html('<p>rev quatre</p>'), 'Rev', 'rev', { style: 'propre' });
    for (const rev of [undefined, 1, 2, 3]) {
      const inj = injection(servi('rev', rev));
      assert.ok(!inj.includes(JETONS) && inj.includes('gc-fil'), `rév. ${rev ?? 'courante'}`);
    }
    assert.match(servi('rev', 1), /rev un/);
  });
});

describe('data-theme dans une planche propre', () => {
  it('le script injecté pose data-theme depuis ?theme=, en clair comme en sombre', () => {
    publier(R, html('<p>t</p>'), 'Thème', 'theme', { style: 'propre' });
    const p = servi('theme');
    const script = /<script>([\s\S]*?)<\/script>/.exec(p)![1];
    assert.equal(script, cadre('planche.js'));
    for (const [search, voulu] of [['?theme=dark', 'dark'], ['?theme=light', 'light'], ['?theme=rose', undefined], ['', undefined]]) {
      const dataset: Record<string, string> = {};
      runInNewContext(script, {
        location: { search },
        parent: { postMessage() {} },
        document: { documentElement: { dataset, getBoundingClientRect: () => ({ height: 1 }) }, querySelectorAll: () => [] },
        addEventListener() {},
        ResizeObserver: class {
          observe() {}
        },
        URLSearchParams,
      });
      assert.equal(dataset['theme'], voulu, search);
    }
  });
});

describe('data-palette dans une planche (#57)', () => {
  // Le script injecté tourne dans un contexte minimal ; rend le dataset de <html> pour une adresse donnée.
  const poser = (search: string) => {
    publier(R, html('<p>p</p>'), 'Palette', 'palette', { style: 'propre' });
    const script = /<script>([\s\S]*?)<\/script>/.exec(servi('palette'))![1];
    const dataset: Record<string, string> = {};
    runInNewContext(script, {
      location: { search },
      parent: { postMessage() {} },
      document: { documentElement: { dataset, getBoundingClientRect: () => ({ height: 1 }) }, querySelectorAll: () => [] },
      addEventListener() {},
      ResizeObserver: class {
        observe() {}
      },
      URLSearchParams,
    });
    return dataset;
  };

  it('?palette=<nom connu> pose data-palette, pour chaque thème de la liste', () => {
    for (const p of ['actuel', 'monokai', 'solarized', 'gruvbox', 'nord', 'tokyo-night', 'catppuccin']) {
      assert.equal(poser(`?palette=${p}`)['palette'], p, p);
    }
  });

  it('une valeur inconnue, vide, d’un autre type de casse, ou absente ne pose rien', () => {
    for (const search of ['?palette=rose', '?palette=', '?palette=NORD', '?palette=nord%22%3E', '?palette=__proto__', '?theme=dark', '']) {
      assert.equal(poser(search)['palette'], undefined, search);
    }
  });

  it('theme et palette ensemble posent les deux', () => {
    const d = poser('?theme=dark&palette=gruvbox');
    assert.equal(d['theme'], 'dark');
    assert.equal(d['palette'], 'gruvbox');
  });
});

describe('suffixe de l’adresse du cadre (#57)', () => {
  it('aucun, theme seul, palette seule, les deux', () => {
    assert.equal(suffixeCadre('', ''), '');
    assert.equal(suffixeCadre(undefined, undefined), '');
    assert.equal(suffixeCadre('dark', ''), '&theme=dark');
    assert.equal(suffixeCadre(undefined, 'nord'), '&palette=nord');
    assert.equal(suffixeCadre('light', 'tokyo-night'), '&theme=light&palette=tokyo-night');
  });
});
