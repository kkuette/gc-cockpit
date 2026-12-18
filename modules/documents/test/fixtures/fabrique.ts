// Fabrique, pour les tests, de zip et de documents Office minimaux : XML écrit à la main, zippé avec zlib. Aucune donnée réelle.
import { crc32, deflateRawSync } from 'node:zlib';

export interface EntreeZip {
  nom: string;
  data: Buffer | string;
  methode?: 0 | 8;
  declare?: number; // taille « décompressée » annoncée, quand on veut mentir
}

export function zip(entrees: EntreeZip[], opts: { tronquer?: boolean } = {}): Buffer {
  const morceaux: Buffer[] = [];
  const centrale: Buffer[] = [];
  let pos = 0;
  for (const e of entrees) {
    const brut = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    const methode = e.methode ?? 8;
    const donnees = methode === 8 ? deflateRawSync(brut) : brut;
    const nom = Buffer.from(e.nom);
    const crc = crc32(brut);
    const taille = e.declare ?? brut.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(methode, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(donnees.length, 18);
    local.writeUInt32LE(taille, 22);
    local.writeUInt16LE(nom.length, 26);
    morceaux.push(local, nom, donnees);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(methode, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(donnees.length, 20);
    c.writeUInt32LE(taille, 24);
    c.writeUInt16LE(nom.length, 28);
    c.writeUInt32LE(pos, 42);
    centrale.push(c, nom);
    pos += 30 + nom.length + donnees.length;
  }
  const cent = Buffer.concat(centrale);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(entrees.length, 8);
  fin.writeUInt16LE(entrees.length, 10);
  fin.writeUInt32LE(cent.length, 12);
  fin.writeUInt32LE(pos, 16);
  const tout = Buffer.concat([...morceaux, cent, fin]);
  return opts.tronquer ? tout.subarray(0, tout.length - 40) : tout;
}

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (items: [string, string, string][]) => `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, t, c]) => `<Relationship Id="${id}" Type="${REL}/${t}" Target="${c}"/>`).join('')}</Relationships>`;

// Un paragraphe Word (`style` : `Heading1`…`Heading3`), et une image dans un paragraphe (éventuellement un titre).
export const paraDocx = (t: string, style?: string, num?: boolean) => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${num ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : ''}</w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`;
export const imageDocx = (style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="10" cy="10"/><wp:docPr id="1" name="i"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="i"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId10"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

export function docx(opts: { corps?: string } = {}): Buffer {
  const para = paraDocx;
  const image = imageDocx();
  const tableau = '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
  return zip([
    { nom: '[Content_Types].xml', data: `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>` },
    { nom: '_rels/.rels', data: rels([['rId1', 'officeDocument', 'word/document.xml']]) },
    { nom: 'word/_rels/document.xml.rels', data: rels([['rId1', 'styles', 'styles.xml'], ['rId2', 'numbering', 'numbering.xml'], ['rId10', 'image', 'media/image1.png']]) },
    { nom: 'word/styles.xml', data: `${X}<w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/></w:style></w:styles>` },
    { nom: 'word/numbering.xml', data: `${X}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>` },
    { nom: 'word/media/image1.png', data: PNG, methode: 0 },
    { nom: 'word/document.xml', data: `${X}<w:document ${W}><w:body>${opts.corps ?? `${para('Titre', 'Heading1')}${para('Un paragraphe &lt;&amp;&gt; sûr')}${para('un', undefined, true)}${para('deux', undefined, true)}${tableau}${image}`}</w:body></w:document>` },
  ]);
}

const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
export function xlsx(opts: { lignes?: number } = {}): Buffer {
  const grande = Array.from({ length: opts.lignes ?? 0 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`).join('');
  return zip([
    { nom: '[Content_Types].xml', data: `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>` },
    { nom: 'xl/workbook.xml', data: `${X}<workbook ${S}><sheets><sheet name="Premier" sheetId="1" r:id="rId1"/><sheet name="Second &amp; fin" sheetId="2" r:id="rId2"/></sheets></workbook>` },
    { nom: 'xl/_rels/workbook.xml.rels', data: rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'sharedStrings', 'sharedStrings.xml']]) },
    { nom: 'xl/sharedStrings.xml', data: `${X}<sst ${S}><si><t>Nom</t></si><si><r><t>Va</t></r><r><t>leur</t></r></si></sst>` },
    { nom: 'xl/worksheets/sheet1.xml', data: `${X}<worksheet ${S}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="3"><c r="A3"><v>42</v></c><c r="B3"><f>A3*2</f><v>84</v></c><c r="C3" t="b"><v>1</v></c><c r="D3" t="inlineStr"><is><t>en ligne</t></is></c></row></sheetData></worksheet>` },
    { nom: 'xl/worksheets/sheet2.xml', data: `${X}<worksheet ${S}><sheetData>${grande || '<row r="1"><c r="A1"><v>seul</v></c></row>'}</sheetData></worksheet>` },
  ]);
}

const P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
export interface OptionsPptx {
  diapos?: number; // des diapositives de texte seulement, `paras` paragraphes de `longueur` caractères chacune
  paras?: number;
  longueur?: number;
  image?: Buffer; // l'image de la diapositive du fichier n°2 (PNG par défaut)
  extension?: string; // celle de cette image (`png` par défaut ; `emf` : un format que la page ne montre pas)
}
export function pptx(opts: OptionsPptx = {}): Buffer {
  const ext = opts.extension ?? 'png';
  const diapo = (titre: string, texte: string, image: boolean) =>
    `${X}<p:sld ${P}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${titre}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="c"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${texte}</a:t></a:r></a:p></p:txBody></p:sp>${image ? '<p:pic><p:nvPicPr><p:cNvPr id="4" name="i"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId5"/></p:blipFill><p:spPr/></p:pic>' : ''}</p:spTree></p:cSld></p:sld>`;
  const contenu = { nom: '[Content_Types].xml', data: `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>` };
  if (opts.diapos) {
    const texte = (k: number) => `<p:sp><p:nvSpPr><p:cNvPr id="${k + 3}" name="c"/><p:cNvSpPr/><p:nvPr><p:ph idx="${k}"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${'x'.repeat(opts.longueur ?? 100)}</a:t></a:r></a:p></p:txBody></p:sp>`;
    const corps = Array.from({ length: opts.paras ?? 1 }, (_, k) => texte(k + 1)).join('');
    const n = opts.diapos;
    return zip([
      contenu,
      { nom: 'ppt/presentation.xml', data: `${X}<p:presentation ${P}><p:sldIdLst>${Array.from({ length: n }, (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst></p:presentation>` },
      { nom: 'ppt/_rels/presentation.xml.rels', data: rels(Array.from({ length: n }, (_, i) => [`rId${i + 1}`, 'slide', `slides/slide${i + 1}.xml`] as [string, string, string])) },
      ...Array.from({ length: n }, (_, i) => ({ nom: `ppt/slides/slide${i + 1}.xml`, data: `${X}<p:sld ${P}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Diapo ${i + 1}</a:t></a:r></a:p></p:txBody></p:sp>${corps}</p:spTree></p:cSld></p:sld>` })),
    ]);
  }
  return zip([
    contenu,
    // l'ordre des diapositives est celui de sldIdLst, pas celui des fichiers : la 2 passe avant la 1
    { nom: 'ppt/presentation.xml', data: `${X}<p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>` },
    { nom: 'ppt/_rels/presentation.xml.rels', data: rels([['rId1', 'slide', 'slides/slide1.xml'], ['rId2', 'slide', 'slides/slide2.xml']]) },
    { nom: 'ppt/slides/slide1.xml', data: diapo('Premier titre', 'Texte &lt;un&gt; &amp; deux', false) },
    { nom: 'ppt/slides/slide2.xml', data: diapo('Deuxième titre', 'Avec image', true) },
    { nom: 'ppt/slides/_rels/slide2.xml.rels', data: rels([['rId5', 'image', `../media/image1.${ext}`]]) },
    { nom: `ppt/media/image1.${ext}`, data: opts.image ?? PNG, methode: 0 },
  ]);
}
