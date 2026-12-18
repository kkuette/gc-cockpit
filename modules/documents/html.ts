// Un fichier HTML servi dans le cadre isolé. Variante `html` : scripts coupés deux fois (le `sandbox` de l'iframe n'a pas
// `allow-scripts`, et un meta CSP `script-src 'none'` s'ajoute en tête). Variante `html-scripts` : le fichier tel quel,
// l'iframe porte `sandbox="allow-scripts"` (jamais `allow-same-origin`) et la CSP du cadre n'autorise aucun réseau.
// Les octets du fichier ne sont jamais altérés : le meta est inséré avant eux, après le doctype s'il y en a un
// (avant un doctype, le navigateur passerait en mode quirks).
const META = Buffer.from(`<meta http-equiv="Content-Security-Policy" content="script-src 'none'">`);
const RE_DOCTYPE = /^(﻿|\s)*<!doctype[^>]*>/i;

export function pageHtml(octets: Buffer, scripts: boolean): Buffer {
  if (scripts) return octets;
  const m = RE_DOCTYPE.exec(octets.subarray(0, 512).toString('latin1'));
  const i = m ? m[0].length : 0; // latin1 : un caractère par octet, la position est celle de l'octet
  return Buffer.concat([octets.subarray(0, i), META, octets.subarray(i)]);
}

// Word : le HTML converti par mammoth, présenté comme une page (feuille de la couleur des surfaces, ombre, marges, largeur
// de page) dans les couleurs du cockpit. Pas de pagination : la conversion ne la connaît pas. L'iframe n'a pas
// `allow-scripts` et le meta ferme aussi les scripts. `theme` et `palette` viennent de l'adresse signée, jugés avant.
// `scroll-margin-top` : un fragment d'adresse (le sommaire de la page parente) amène le titre sous le bord haut.
const BASE_OFFICE = `html{color-scheme:light;scroll-behavior:smooth}@media(prefers-color-scheme:dark){html:not([data-theme="light"]){color-scheme:dark}}html[data-theme="dark"]{color-scheme:dark}
body{margin:0;padding:var(--sp-4,16px) var(--sp-3,12px);background:var(--bg,#f3f3f1);color:var(--text,#111);font:var(--fs-body,15px)/var(--lh,1.6) var(--sans,system-ui);overflow-wrap:anywhere}
.page{box-sizing:border-box;max-width:52rem;margin:0 auto;padding:clamp(16px,6vw,56px);background:var(--surface,#fff);border:1px solid var(--border,#ccc);border-radius:var(--radius,12px);box-shadow:var(--shadow,0 1px 2px rgba(0,0,0,.08))}
h1,h2,h3,h4{font-weight:600;margin:1em 0 .4em;scroll-margin-top:var(--sp-4,16px)}.page>:first-child{margin-top:0}.page>:last-child{margin-bottom:0}
table{border-collapse:collapse;margin:.8em 0;max-width:100%;display:block;overflow-x:auto}th,td{border:1px solid var(--border,#ccc);padding:4px 10px;text-align:left;vertical-align:top}
img{max-width:100%;height:auto}`;

export function pageOffice(corps: string, css: string, attrs: string): string {
  return `<!doctype html><html lang="fr"${attrs}><head><meta charset="utf-8">${META.toString()}<meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><style>${BASE_OFFICE}</style></head><body><main class="page">${corps || '<p>Document vide.</p>'}</main></body></html>`;
}
