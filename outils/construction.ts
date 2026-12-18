// Construction du front avec Vite (mode bibliothèque), sans serveur de dev :
//   coque/partage/*.js  React, ReactDOM et l'API du cœur (@gc-cockpit/coeur), en modules ES,
//                       partagés par la coque et les modules grâce à l'import map de index.html ;
//   coque/app.js        la coque ;
//   <module>/web/index.js  la partie web d'un module, une seule unité, partages en externe.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type InlineConfig, type Plugin } from 'vite';
import { RACINE } from '../serveur/src/chemins.ts';

// Spécificateur → URL servie par le cœur. Le même tableau écrit l'import map.
export const PARTAGES: Record<string, string> = {
  react: '/partage/react.js',
  'react/jsx-runtime': '/partage/jsx-runtime.js',
  'react-dom/client': '/partage/react-dom-client.js',
  '@gc-cockpit/coeur': '/partage/coeur.js',
};
const EXTERNES = Object.keys(PARTAGES);
const COQUE = join(RACINE, 'coque');
const exiger = createRequire(join(RACINE, 'package.json'));

// Le `require("react")` CommonJS de ReactDOM resterait un require à l'exécution : on le fait
// passer par un module ES qui réexporte l'import nu, résolu par l'import map.
const reactPartage: Plugin = {
  name: 'react-partage',
  enforce: 'pre',
  resolveId(id, importeur) {
    if (id !== 'react') return null;
    if (importeur === '\0react-partage') return { id: 'react', external: true };
    return importeur?.includes(`${sep}node_modules${sep}`) ? '\0react-partage' : null;
  },
  load: (id) => (id === '\0react-partage' ? 'export * from "react";' : null),
};

async function bibliotheque(entree: string, sortie: string, nom: string, externes: string[], racine = RACINE, plugins = [reactPartage]): Promise<void> {
  const config: InlineConfig = {
    configFile: false,
    plugins,
    logLevel: 'warn',
    root: racine,
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir: sortie,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      lib: { entry: entree, formats: ['es'], fileName: () => nom, cssFileName: nom.replace(/\.js$/, '') },
      rolldownOptions: { external: externes },
    },
  };
  await build(config);
}

// React est publié en CommonJS : chaque partage est réexporté nom par nom.
function entreeReexport(spec: string): string {
  const noms = Object.keys(exiger(spec) as object).filter((k) => k !== 'default' && /^[A-Za-z_$][\w$]*$/.test(k));
  return `import M from '${spec}';\nexport default M;\nexport const { ${noms.join(', ')} } = M;\n`;
}

export async function construireCoque(): Promise<void> {
  rmSync(COQUE, { recursive: true, force: true });
  const tmp = join(RACINE, 'node_modules', '.gc-cockpit');
  mkdirSync(tmp, { recursive: true });
  for (const spec of ['react', 'react/jsx-runtime', 'react-dom/client']) {
    const nom = PARTAGES[spec].split('/').pop() as string;
    const entree = join(tmp, nom);
    writeFileSync(entree, entreeReexport(spec));
    // `react` hors des externes : le greffon le prend en charge, sinon l'externe passerait avant lui.
    const externes = EXTERNES.filter((e) => e !== spec && e !== 'react' && e !== '@gc-cockpit/coeur');
    await bibliotheque(entree, join(COQUE, 'partage'), nom, externes, RACINE, spec === 'react' ? [] : [reactPartage]);
  }
  await bibliotheque(join(RACINE, 'web', 'src', 'coeur', 'index.ts'), join(COQUE, 'partage'), 'coeur.js', EXTERNES.filter((e) => e !== '@gc-cockpit/coeur'));
  await bibliotheque(join(RACINE, 'web', 'src', 'app.tsx'), COQUE, 'app.js', EXTERNES);
  const carte = JSON.stringify({ imports: PARTAGES });
  const page = readFileSync(join(RACINE, 'web', 'index.html'), 'utf8').replace('<!--import-map-->', `<script type="importmap">${carte}</script>`);
  writeFileSync(join(COQUE, 'index.html'), page);
  for (const css of ['theme.css', 'coque.css']) copyFileSync(join(RACINE, 'web', 'src', css), join(COQUE, css));
}

// Partie web d'un module : web/index.tsx → <sortie>/index.js (+ index.css si le module en importe).
export async function construireModuleWeb(dossier: string, sortie: string): Promise<void> {
  await bibliotheque(join(dossier, 'web', 'index.tsx'), sortie, 'index.js', EXTERNES, dossier);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await construireCoque();
  console.log(`coque construite dans ${COQUE}`);
}
