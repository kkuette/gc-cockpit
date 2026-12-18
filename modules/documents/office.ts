// Point d'entrée du worker de conversion (conversion.ts). Word : mammoth → HTML (images en `data:`, liens sans adresse).
// Excel : feuilles lues dans le XML, valeurs MISES EN CACHE (aucun recalcul). PowerPoint : titre, texte et images de
// chaque diapositive, en DONNÉES (texte brut : la page le rend en nœuds, aucun HTML). L'archive est d'abord décompressée par zip.ts, sous
// la borne des octets réels. Aucun accès au disque ni au réseau : le worker ne reçoit que les octets.
import { parentPort, workerData } from 'node:worker_threads';
import { DOMParser } from '@xmldom/xmldom';
import mammoth from 'mammoth';
import { MAX_CELLULE, MAX_CELLULES, MAX_COLONNES, MAX_DIAPOSITIVES, MAX_IMAGE_OFFICE, MAX_LIGNES, MAX_TEXTE_DIAPO, MAX_TITRE, MAX_TITRES } from './bornes.ts';
import type { Diapo, Morceau, Resultat, Titre, TypeOffice } from './conversion.ts';
import { ErreurZip, Zip } from './zip.ts';

const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const MAX_FEUILLES = 100;
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' };

// Un DOM xmldom ; un DOCTYPE ou une ENTITY (jamais dans un fichier Office) est refusé avant l'analyse.
function xml(z: Zip, nom: string): Document {
  const texte = z.extraire(nom).toString('utf8');
  if (/<!(DOCTYPE|ENTITY)/i.test(texte)) throw new ErreurZip();
  return new DOMParser({ errorHandler: () => {} }).parseFromString(texte, 'text/xml') as unknown as Document;
}
const tous = (n: Document | Element, ns: string, local: string): Element[] => Array.from(n.getElementsByTagNameNS(ns, local) as unknown as ArrayLike<Element>);

// Relations d'une partie : id → cible, résolue depuis le dossier de la partie.
function relations(z: Zip, partie: string): Map<string, string> {
  const dossier = partie.slice(0, partie.lastIndexOf('/') + 1);
  const rels = `${dossier}_rels/${partie.slice(dossier.length)}.rels`;
  const m = new Map<string, string>();
  if (!z.entrees.has(rels)) return m;
  for (const r of tous(xml(z, rels), NS_REL, 'Relationship')) {
    const cible = r.getAttribute('Target') ?? '';
    if (r.getAttribute('TargetMode') === 'External') continue;
    const parts = (cible.startsWith('/') ? cible.slice(1) : dossier + cible).split('/');
    const sortie: string[] = [];
    for (const p of parts) {
      if (p === '..') sortie.pop();
      else if (p !== '.' && p !== '') sortie.push(p);
    }
    m.set(r.getAttribute('Id') ?? '', sortie.join('/'));
  }
  return m;
}

const colonne = (ref: string): number => {
  let n = 0;
  for (const c of ref.replace(/[0-9]/g, '')) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
};
const texteDe = (n: Element): string => tous(n as unknown as Document, NS_S, 't').map((t) => t.textContent ?? '').join('');

function excel(z: Zip) {
  const classeur = xml(z, 'xl/workbook.xml');
  const rels = relations(z, 'xl/workbook.xml');
  const partages = z.entrees.has('xl/sharedStrings.xml') ? tous(xml(z, 'xl/sharedStrings.xml'), NS_S, 'si').map((si) => {
    const sans = tous(si as unknown as Document, NS_S, 'rPh');
    const t = texteDe(si);
    return sans.length ? t.slice(0, t.length - sans.map(texteDe).join('').length) : t;
  }) : [];
  let cellules = 0;
  const feuilles: { nom: string; lignes: string[][]; coupe: boolean }[] = [];
  for (const s of tous(classeur, NS_S, 'sheet').slice(0, MAX_FEUILLES)) {
    const partie = rels.get(s.getAttributeNS(NS_R, 'id') ?? '');
    if (!partie || !z.entrees.has(partie)) continue;
    const lignes: string[][] = [];
    let coupe = false;
    let rang = 0;
    for (const r of tous(xml(z, partie), NS_S, 'row')) {
      const n = Number(r.getAttribute('r')) || rang + 1;
      rang = n;
      if (n > MAX_LIGNES || cellules >= MAX_CELLULES) {
        coupe = true;
        break;
      }
      const ligne: string[] = [];
      let suite = 0;
      for (const c of tous(r as unknown as Document, NS_S, 'c')) {
        const ref = c.getAttribute('r');
        const col = ref ? colonne(ref) : suite;
        suite = col + 1;
        if (col >= MAX_COLONNES) {
          coupe = true;
          continue;
        }
        const t = c.getAttribute('t');
        const v = tous(c as unknown as Document, NS_S, 'v')[0]?.textContent ?? '';
        let val = v;
        if (t === 's') val = partages[Number(v)] ?? '';
        else if (t === 'inlineStr') val = texteDe(c);
        else if (t === 'b') val = v === '1' ? 'VRAI' : 'FAUX';
        if (val.length > MAX_CELLULE) {
          val = val.slice(0, MAX_CELLULE);
          coupe = true;
        }
        while (ligne.length < col) ligne.push('');
        ligne[col] = val;
        cellules++;
      }
      while (lignes.length < n - 1) lignes.push([]); // lignes absentes : vides
      lignes[n - 1] = ligne;
    }
    while (lignes.length > 0 && (lignes[lignes.length - 1] as string[]).every((c) => c === '')) lignes.pop();
    feuilles.push({ nom: s.getAttribute('name') ?? `Feuille ${feuilles.length + 1}`, lignes, coupe });
  }
  return { feuilles };
}

function diapositives(z: Zip): Diapo[] {
  const pres = xml(z, 'ppt/presentation.xml');
  const rels = relations(z, 'ppt/presentation.xml');
  const diapos: Diapo[] = [];
  for (const id of tous(pres, NS_P, 'sldId').slice(0, MAX_DIAPOSITIVES)) {
    const partie = rels.get(id.getAttributeNS(NS_R, 'id') ?? '');
    if (!partie || !z.entrees.has(partie)) continue;
    const dia = xml(z, partie);
    const medias = relations(z, partie);
    const elements: Morceau[] = [];
    let titre = '';
    for (const forme of Array.from((tous(dia, NS_P, 'spTree')[0]?.childNodes ?? []) as unknown as ArrayLike<Element>)) {
      if (forme.namespaceURI !== NS_P) continue;
      if (forme.localName === 'sp') {
        const ph = tous(forme as unknown as Document, NS_P, 'ph')[0]?.getAttribute('type');
        const paras = tous(forme as unknown as Document, NS_A, 'p').map((p) => tous(p as unknown as Document, NS_A, 't').map((t) => t.textContent ?? '').join('')).filter(Boolean);
        if (ph === 'title' || ph === 'ctrTitle') titre ||= paras.join(' ').slice(0, MAX_TEXTE_DIAPO);
        else for (const p of paras) elements.push({ t: p.slice(0, MAX_TEXTE_DIAPO) });
      } else if (forme.localName === 'pic') {
        const media = medias.get(tous(forme as unknown as Document, NS_A, 'blip')[0]?.getAttributeNS(NS_R, 'embed') ?? '');
        const mime = media ? MIME[(media.split('.').pop() ?? '').toLowerCase()] : undefined;
        const e = media ? z.entrees.get(media) : undefined;
        // un format que la page ne montre pas (EMF, SVG…) ou une image trop grosse : `null`, la page dit « image non montrée »
        elements.push({ img: mime && e && e.taille <= MAX_IMAGE_OFFICE ? `data:${mime};base64,${z.extraire(media as string).toString('base64')}` : null });
      }
    }
    diapos.push({ titre, elements });
  }
  return diapos;
}

async function word(octets: Buffer, z: Zip): Promise<{ html: string; titres: Titre[] }> {
  z.tout(); // l'archive entière tient sous la borne ; mammoth la relit ensuite
  const r = await mammoth.convertToHtml(
    { buffer: octets },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        const mime = image.contentType;
        if (!['image/png', 'image/jpeg', 'image/gif'].includes(mime)) return { src: '' };
        const b64 = await image.read('base64');
        return b64.length > (MAX_IMAGE_OFFICE * 4) / 3 ? { src: '' } : { src: `data:${mime};base64,${b64}` };
      }),
    },
  );
  return numeroter(r.value.replace(/\shref="[^"]*"/g, '')); // lecture seule : pas de lien qui emmène le cadre ailleurs
}

const ENTITES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decoder = (s: string) =>
  s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (m, d?: string, x?: string, n?: string) => {
    if (n) return ENTITES[n.toLowerCase()] as string;
    const c = d ? Number(d) : parseInt(x as string, 16);
    return c > 0 && c <= 0x10ffff && (c < 0xd800 || c > 0xdfff) ? String.fromCodePoint(c) : m;
  });

// Pose `id="t<n>"` sur CHAQUE <h1>–<h3> de mammoth (n compte aussi les titres vides et ceux au-delà de la borne : un
// fragment ne mène jamais au mauvais titre) et rend la liste des titres lisibles, chacun avec son `id`.
export function numeroter(html: string): { html: string; titres: Titre[] } {
  const titres: Titre[] = [];
  let n = 0;
  const out = html.replace(/<h([1-3])>([\s\S]*?)<\/h\1>/g, (_m, niveau: string, interieur: string) => {
    const id = `t${++n}`;
    const texte = decoder(interieur.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim().slice(0, MAX_TITRE);
    if (texte && titres.length < MAX_TITRES) titres.push({ id, niveau: Number(niveau) as Titre['niveau'], texte });
    return `<h${niveau} id="${id}">${interieur}</h${niveau}>`;
  });
  return { html: out, titres };
}

export async function convertirOffice(octets: Buffer, type: TypeOffice): Promise<Resultat> {
  const z = new Zip(octets);
  if (type === 'word') return await word(octets, z);
  if (type === 'excel') return excel(z);
  return { diapos: diapositives(z) };
}

if (parentPort) {
  const { octets, type } = workerData as { octets: Uint8Array; type: TypeOffice };
  convertirOffice(Buffer.from(octets), type).then(
    (resultat) => parentPort?.postMessage({ ok: true, resultat }),
    () => parentPort?.postMessage({ ok: false }), // message fixe : jamais celui de mammoth ou xmldom
  );
}
