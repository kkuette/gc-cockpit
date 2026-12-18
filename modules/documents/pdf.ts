// Visionneuse PDF servie par le module dans le cadre isolé (iframe sandbox="allow-scripts", sans allow-same-origin).
// La CSP de la page du cockpit porte `object-src 'none'` et le lecteur PDF du navigateur ne s'ouvre pas dans un cadre
// sandbox : on embarque pdf.js (pdfjs-dist, Apache-2.0). Le script de la visionneuse est le nôtre, le PDF n'est que des
// données (base64) : pas de `enableScripting`, `isEvalSupported: false`, `useWorkerFetch: false`, aucune URL externe,
// le *faux worker* tourne sur le fil principal du cadre (`globalThis.pdfjsWorker`). Rien de pdf.js ne s'exécute dans
// l'origine qui détient le jeton. Les deux fichiers de pdfjs-dist sont des modules ES : on réécrit leur `export{…}`
// final en affectation à `globalThis` pour les mettre en ligne. Si la forme change (nouvelle version), la page dit
// « PDF indisponible » et le test pdf.test.ts le voit à la montée de version.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { MAX_PAGES_PDF } from './bornes.ts';

// `</script` dans le source d'un script en ligne fermerait la balise ; `<\/script` dit la même chose dans une chaîne.
const echapper = (s: string) => s.replace(/<\/(script)/gi, '<\\/$1');

export function reecrireLib(src: string): string | null {
  const i = src.lastIndexOf('export{');
  if (i < 0) return null;
  const liste = src.slice(i + 7).replace(/};?\s*(\/\/.*)?$/, '');
  const m = liste.split(',').map((e) => e.trim()).find((e) => e === 'getDocument' || e.endsWith(' as getDocument'));
  if (!m) return null;
  const interne = m === 'getDocument' ? 'getDocument' : m.slice(0, m.length - ' as getDocument'.length);
  return `${src.slice(0, i)}globalThis.pdfjsLib={getDocument:${interne}};`;
}

export function reecrireWorker(src: string): string | null {
  const i = src.lastIndexOf('export{');
  if (i < 0) return null;
  const sans = src.slice(0, i);
  return sans.includes('globalThis.pdfjsWorker=') ? sans : `${sans}globalThis.pdfjsWorker={WorkerMessageHandler};`;
}

let lib: { lib: string; worker: string } | null | undefined;
function charger(): { lib: string; worker: string } | null {
  if (lib !== undefined) return lib;
  try {
    const racine = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
    const l = reecrireLib(readFileSync(join(racine, 'build', 'pdf.min.mjs'), 'utf8'));
    const w = reecrireWorker(readFileSync(join(racine, 'build', 'pdf.worker.min.mjs'), 'utf8'));
    lib = l && w ? { lib: l, worker: w } : null;
  } catch {
    lib = null;
  }
  return lib;
}

const RENDU = `
const hote = document.getElementById('pages');
const dire = (t) => { hote.textContent = t; };
try {
  const b64 = document.getElementById('donnees').textContent.trim();
  const bin = atob(b64);
  const octets = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) octets[i] = bin.charCodeAt(i);
  const doc = await globalThis.pdfjsLib.getDocument({ data: octets, isEvalSupported: false, useWorkerFetch: false, enableScripting: false, stopAtErrors: false }).promise;
  hote.textContent = '';
  const n = Math.min(doc.numPages, ${MAX_PAGES_PDF});
  const rendre = async (page, canvas) => {
    const vp0 = page.getViewport({ scale: 1 });
    const echelle = Math.min(2, Math.max(0.2, (hote.clientWidth - 2) / vp0.width));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const vp = page.getViewport({ scale: echelle * dpr });
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    canvas.style.width = Math.floor(vp.width / dpr) + 'px';
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
  };
  const vue = new IntersectionObserver((es) => {
    for (const e of es) {
      if (!e.isIntersecting || e.target.dataset.fait) continue;
      e.target.dataset.fait = '1';
      vue.unobserve(e.target);
      doc.getPage(Number(e.target.dataset.page)).then((p) => rendre(p, e.target)).catch(() => { e.target.replaceWith(Object.assign(document.createElement('p'), { textContent: 'page illisible' })); });
    }
  }, { rootMargin: '600px 0px' });
  for (let i = 1; i <= n; i++) {
    const c = document.createElement('canvas');
    c.dataset.page = String(i);
    c.width = 600; c.height = 800; c.style.width = '100%';
    hote.appendChild(c);
    vue.observe(c);
  }
  if (doc.numPages > n) { const p = document.createElement('p'); p.textContent = 'document coupé à ' + n + ' pages sur ' + doc.numPages; hote.appendChild(p); }
} catch (e) { dire('PDF illisible.'); }
`;

const BASE = `html{color-scheme:light}@media(prefers-color-scheme:dark){html:not([data-theme="light"]){color-scheme:dark}}html[data-theme="dark"]{color-scheme:dark}
body{margin:0;padding:var(--sp-3,12px);background:var(--surface,#fff);color:var(--text,#111);font:var(--fs-body,15px)/1.5 var(--sans,system-ui)}
#pages{display:flex;flex-direction:column;align-items:center;gap:12px}canvas{background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.3);max-width:100%;height:auto}`;

export const PALETTES: readonly string[] = ['catppuccin', 'gruvbox', 'monokai', 'nord', 'solarized', 'tokyo-night'];
export const attrsTheme = (theme?: string, palette?: string): string =>
  `${theme === 'light' || theme === 'dark' ? ` data-theme="${theme}"` : ''}${palette && PALETTES.includes(palette) ? ` data-palette="${palette}"` : ''}`;

// La page de visionneuse, ou null si pdf.js n'a pas pu être mis en ligne (on dit « PDF indisponible »).
export function pageVisionneuse(pdf: Buffer, css: string, theme?: string, palette?: string, journal?: (m: string) => void): string {
  const l = charger();
  const tete = `<!doctype html><html lang="fr"${attrsTheme(theme, palette)}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><style>${BASE}</style></head>`;
  if (!l) {
    journal?.('visionneuse PDF : pdf.js indisponible (forme du paquet inattendue)');
    return `${tete}<body><p>PDF indisponible.</p></body></html>`;
  }
  return (
    `${tete}<body><div id="pages">chargement…</div><script id="donnees" type="application/octet-stream">${pdf.toString('base64')}</script>` +
    `<script type="module">${echapper(l.worker)}</script><script type="module">${echapper(l.lib)}</script><script type="module">${RENDU}</script></body></html>`
  );
}
