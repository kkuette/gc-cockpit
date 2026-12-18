// Un composant par rendu. Tout est rendu en nœuds React : jamais de HTML tiré d'un fichier (le contenu actif passe par
// le cadre isolé, cadre.tsx). Les listes longues se montrent par paquets.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Markdown } from '@gc-cockpit/coeur';
import { ancreDocument, taille } from './ancre.ts';
import { CadreDocument, ImageDocument } from './cadre.tsx';
import { colorer, langueDe, MENTIONS, raisonDeBorne } from './coloration.ts';
import { Sommaire, useTitreCourant } from './sommaire.tsx';
import { dimensions, estNombre, type Feuille, formater, lettre, libelleDimensions } from './tableur.ts';
import { type TitreDom, titresDuDom } from './titres.ts';

export interface Doc {
  chemin: string;
  nom: string;
  dossier: string;
  taille: number;
  mtime: number;
  type: string;
  ligne?: number;
  texte?: string;
  coupe?: boolean;
  valeur?: unknown;
  lignes?: string[][];
  feuilles?: Feuille[];
  id?: string;
  titres?: { id: string; niveau: 1 | 2 | 3; texte: string }[]; // Word : le sommaire, chaque titre avec son id dans le HTML du cadre
  diapos?: Diapo[]; // PowerPoint : titre, textes et images (`null` = image non montrée)
  racine?: number; // indice de la racine du document
  fil?: { nom: string; chemin: string }[]; // de la racine au dossier parent
  trop_gros?: boolean;
  detecte?: string;
  erreur?: string; // message fixe d'une conversion d'Office qui a échoué
}

export interface Diapo {
  titre: string;
  elements: ({ t: string } | { img: string | null })[];
}

const PAQUET = 2000;

// Le langage de coloration d'un document : l'extension du nom d'abord, sinon son type (un Markdown, un JSON, un YAML ou
// un HTML ouvert en source).
const LANGUE_DU_TYPE: Record<string, string> = { markdown: 'markdown', json: 'json', yaml: 'yaml', html: 'markup' };
export const langueDoc = (d: Doc): string | undefined => langueDe(d.nom) ?? LANGUE_DU_TYPE[d.type];

// Texte et code : chasse fixe, numéros de ligne (un clic choisit la ligne), coloration par langage (nœuds React : les
// jetons de Prism arrivent en données), la ligne demandée surlignée et amenée à l'écran. Au-delà des bornes de
// coloration, le texte reste numéroté et la mention le dit.
export function Texte({ texte, ligne, langue, onLigne }: { texte: string; ligne?: number | undefined; langue?: string | undefined; onLigne?: (n: number) => void }) {
  const lignes = useMemo(() => texte.split('\n'), [texte]);
  const colore = useMemo(() => colorer(texte, langue), [texte, langue]);
  const raison = useMemo(() => (langue === undefined ? null : raisonDeBorne(texte)), [texte, langue]);
  const [n, setN] = useState(Math.max(PAQUET, (ligne ?? 0) + 200));
  const cible = useRef<HTMLDivElement>(null);
  // Des accolades : certains navigateurs renvoient un objet de scrollIntoView, que React prendrait pour un nettoyage.
  useEffect(() => {
    cible.current?.scrollIntoView?.({ block: 'center' });
  }, [ligne, texte]);
  return (
    <div className="doc-texte" role="region" aria-label="texte">
      {raison && <p className="muted doc-coupe">{MENTIONS[raison]}</p>}
      <pre>
        {lignes.slice(0, n).map((l, i) => (
          <div key={i} ref={i + 1 === ligne ? cible : undefined} className={i + 1 === ligne ? 'ligne visee' : 'ligne'}>
            {onLigne ? (
              <button type="button" className="num" aria-label={`ligne ${i + 1}`} onClick={() => onLigne(i + 1)}>
                {i + 1}
              </button>
            ) : (
              <span className="num">{i + 1}</span>
            )}
            <span className="txt">
              {colore?.[i] && colore[i].length > 0
                ? colore[i].map((sg, k) => (sg.cat ? <span key={k} className={`tok tok-${sg.cat}`}>{sg.texte}</span> : sg.texte))
                : l || ' '}
            </span>
          </div>
        ))}
      </pre>
      {lignes.length > n && (
        <button type="button" onClick={() => setN(n + PAQUET)}>
          afficher la suite ({lignes.length - n} lignes)
        </button>
      )}
    </div>
  );
}

const ENFANTS = 200;

function Noeud({ nom, v, ouvert }: { nom?: string; v: unknown; ouvert?: boolean }) {
  const etiquette = nom === undefined ? null : <span className="cle">{nom} : </span>;
  if (v === null || typeof v !== 'object') {
    return (
      <div className="feuille">
        {etiquette}
        <span className={`val ${v === null ? 'nul' : typeof v}`}>{typeof v === 'string' ? JSON.stringify(v) : String(v)}</span>
      </div>
    );
  }
  const liste = Array.isArray(v);
  const entrees = liste ? (v as unknown[]).map((x, i) => [String(i), x] as const) : Object.entries(v as Record<string, unknown>);
  return (
    <details open={ouvert}>
      <summary>
        {etiquette}
        <span className="resume">{liste ? `[${entrees.length}]` : `{${entrees.length}}`}</span>
      </summary>
      <div className="enfants">
        {entrees.slice(0, ENFANTS).map(([k, x]) => (
          <Noeud key={k} nom={k} v={x} />
        ))}
        {entrees.length > ENFANTS && <div className="feuille muted">… et {entrees.length - ENFANTS} autres</div>}
      </div>
    </details>
  );
}

// JSON, YAML : arbre repliable de <details> (la source est une bascule de l'en-tête).
export const Arbre = ({ valeur }: { valeur: unknown }) => (
  <div className="doc-arbre" role="tree" aria-label="arbre des valeurs">
    <Noeud v={valeur} ouvert />
  </div>
);

// Excel et CSV comme un tableur : lettres de colonnes et numéros de ligne, première ligne (en gras) et colonne des numéros
// figées au défilement, nombres alignés à droite et arrondis à l'affichage (fr-FR, 2 décimales au plus), la valeur exacte
// de la cellule cliquée dans la barre du haut, feuilles en onglets en bas avec leur taille. Un seul gestionnaire de clic,
// sur le <tbody> (jusqu'à 100 000 cellules). Valeurs mises en cache dans le fichier, aucun recalcul. La grille garde SA
// boîte de défilement (un `overflow` casserait le `sticky` vertical) : seule exception au défilement unique de la page.
export function Grille({ feuilles }: { feuilles: Feuille[] }) {
  const [k, setK] = useState(0);
  const [sel, setSel] = useState<{ r: number; c: number } | null>(null);
  const onglets = useRef<(HTMLButtonElement | null)[]>([]);
  const f = feuilles[Math.min(k, feuilles.length - 1)];
  if (!f) return <p className="muted">classeur vide.</p>;
  const { colonnes } = dimensions(f);
  const choisir = (i: number) => {
    setK(i);
    setSel(null);
  };
  const clic = (e: React.MouseEvent) => {
    let n = e.target as Node | null;
    while (n && (n as Element).tagName !== 'TD') n = n.parentNode;
    const el = n as Element | null;
    if (!el || (el as Element).tagName !== 'TD') return;
    const r = Number(el.getAttribute('data-r'));
    const c = Number(el.getAttribute('data-c'));
    if (Number.isInteger(r) && Number.isInteger(c)) setSel({ r, c });
  };
  const touche = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = Math.max(0, Math.min(feuilles.length - 1, k + d));
    choisir(i);
    onglets.current[i]?.focus();
  };
  const exacte = sel ? (f.lignes[sel.r]?.[sel.c] ?? '') : '';
  return (
    <div className="tableur">
      <div className="formule">
        <span className="ref">{sel ? `${lettre(sel.c)}${sel.r + 1}` : ''}</span>
        <span className="valeur" aria-live="polite">
          {sel ? exacte : 'Clique une cellule pour voir sa valeur exacte.'}
        </span>
      </div>
      <div className="defile-grille" role="region" aria-label={`feuille ${f.nom}`} tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th className="coin" scope="col" aria-label="lignes et colonnes" />
              {Array.from({ length: colonnes }, (_, j) => (
                <th key={j} scope="col">
                  {lettre(j)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody onClick={clic}>
            {f.lignes.map((l, i) => (
              <tr key={i} className={i === 0 ? 'ligne-tete' : undefined}>
                <th scope="row">{i + 1}</th>
                {Array.from({ length: colonnes }, (_, j) => {
                  const v = l[j] ?? '';
                  const nombre = estNombre(v);
                  const classe = [nombre ? 'n' : '', sel?.r === i && sel.c === j ? 'sel' : ''].filter(Boolean).join(' ');
                  return (
                    <td key={j} data-r={i} data-c={j} className={classe || undefined}>
                      {nombre ? formater(v) : v}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {f.coupe && <p className="muted doc-coupe">tableau coupé : seules les premières lignes et colonnes sont montrées.</p>}
      <div className="feuilles" role="tablist" aria-label="feuilles" onKeyDown={touche}>
        {feuilles.map((x, i) => (
          <button key={i} type="button" role="tab" ref={(el) => void (onglets.current[i] = el)} aria-selected={i === k} tabIndex={i === k ? 0 : -1} onClick={() => choisir(i)}>
            {x.nom} <span className="dim">{libelleDimensions(x)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// PowerPoint : un rail de miniatures à gauche, une diapositive 16:9 à la fois, flèches ‹ › et touches ← → (seulement quand le
// lecteur a le focus : aucune écoute globale, qui volerait les touches au panneau du maire). Textes en nœuds texte ; une image
// est un `data:` du serveur (la CSP de la page l'admet) ou « image non montrée ». Les miniatures n'ont que le titre et le
// premier texte (les images ne sont pas rendues deux fois) ; leur contenu est masqué aux lecteurs d'écran, le bouton est nommé.
export function Diapos({ diapos, coupe }: { diapos: Diapo[]; coupe?: boolean | undefined }) {
  const [k, setK] = useState(0);
  const n = diapos.length;
  if (n === 0) return <p className="muted">présentation vide.</p>;
  const i = Math.min(k, n - 1);
  const d = diapos[i] as Diapo;
  const aller = (j: number) => setK(Math.max(0, Math.min(n - 1, j)));
  const touche = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      aller(i + (e.key === 'ArrowRight' ? 1 : -1));
    }
  };
  return (
    <div className="doc-diapos" role="region" aria-label="présentation" tabIndex={0} onKeyDown={touche}>
      <div className="rail">
        {diapos.map((x, j) => {
          const premier = x.elements.find((m): m is { t: string } => 't' in m);
          return (
            <button key={j} type="button" className="mini" aria-current={j === i ? 'true' : undefined} aria-label={`diapositive ${j + 1} : ${x.titre || 'sans titre'}`} onClick={() => aller(j)}>
              <span className="contenu" aria-hidden="true">
                <span className="num">{j + 1}</span>
                <strong>{x.titre}</strong>
                {premier && <small>{premier.t}</small>}
              </span>
            </button>
          );
        })}
      </div>
      <div className="scene">
        <article className="diapo" aria-label={`diapositive ${i + 1} sur ${n}`}>
          {d.titre && <h4>{d.titre}</h4>}
          {d.elements.map((m, j) => ('t' in m ? <p key={j}>{m.t}</p> : m.img ? <img key={j} src={m.img} alt="" /> : <p key={j} className="muted">image non montrée</p>))}
        </article>
        <div className="nav">
          <button type="button" aria-label="diapositive précédente" disabled={i === 0} onClick={() => aller(i - 1)}>
            ‹
          </button>
          <span className="muted" aria-live="polite">
            {i + 1} / {n}
          </span>
          <button type="button" aria-label="diapositive suivante" disabled={i === n - 1} onClick={() => aller(i + 1)}>
            ›
          </button>
        </div>
        {coupe && <p className="muted doc-coupe">diapositives suivantes non montrées (la réponse dépasse la borne).</p>}
      </div>
    </div>
  );
}

export const Autre = ({ d }: { d: Doc }) => (
  <p className="doc-autre">
    Type non pris en charge{d.detecte ? ` (${d.detecte})` : ''}, {taille(d.taille)}.
  </p>
);

export const Coupe = ({ d }: { d: Doc }) => (d.coupe ? <p className="muted doc-coupe">fichier coupé : {taille(d.taille)} au total, le début seulement est montré.</p> : null);

// Ce que « source » bascule : Markdown, CSV et tableaux, JSON, YAML, HTML.
export const aSource = (type: string) => ['markdown', 'tableau', 'json', 'yaml', 'html'].includes(type);

// Un lien `fichier:ligne` ouvre en source, à la ligne, tout document qui a la bascule et dont on a le texte.
export const ouvreEnSource = (d: Doc, ligne: number | undefined) => ligne !== undefined && d.texte !== undefined && aSource(d.type);

// Markdown à largeur de lecture, avec son sommaire à droite (au moins deux titres, masqué sous 900 px de zone par la CSS).
// Les titres sont lus dans le DOM rendu ; un clic amène le titre sous l'en-tête collé (`scroll-margin-top` de la CSS).
function MarkdownLu({ texte }: { texte: string }) {
  const corps = useRef<HTMLDivElement>(null);
  const [titres, setTitres] = useState<TitreDom[]>([]);
  useEffect(() => {
    // lecture du DOM que React vient de rendre : l'état ne peut pas se calculer avant
    if (corps.current) setTitres(titresDuDom(corps.current));
  }, [texte]);
  const elements = useMemo(() => titres.map((t) => t.el), [titres]);
  const courant = useTitreCourant(elements, corps);
  return (
    <div className="doc-lecture">
      <div className="doc-markdown" ref={corps}>
        <Markdown texte={texte} />
      </div>
      <Sommaire titres={titres} courant={courant === null ? undefined : titres[courant]?.cle} choisir={(cle) => void titres.find((t) => t.cle === cle)?.el.scrollIntoView?.({ behavior: 'smooth', block: 'start' })} />
    </div>
  );
}

// Word : la page dans le cadre isolé (le lecteur n'écoute rien de lui) et, à côté, le sommaire des titres que le serveur a
// extraits. Un clic change le fragment de l'adresse du cadre. Pas de titre courant : il faudrait un message du cadre.
function VueWord({ d, rev }: { d: Doc & { id: string }; rev: number }) {
  const [fragment, setFragment] = useState<string | undefined>();
  const titres = (d.titres ?? []).filter((t) => /^t\d{1,6}$/.test(t.id)).map((t) => ({ cle: t.id, niveau: t.niveau, texte: t.texte }));
  return (
    <div className="doc-lecture doc-word">
      <CadreDocument id={d.id} variante="word" titre={d.nom} rev={rev} fragment={fragment} />
      <Sommaire titres={titres} choisir={setFragment} />
    </div>
  );
}

const TropGros = ({ d }: { d: Doc }) => <p className="doc-autre">Fichier trop gros pour être ouvert ici : {taille(d.taille)}.</p>;

// HTML : cadre isolé, scripts coupés. La bascule est explicite, et le dit : les scripts tournent dans le cadre, sans réseau,
// sans accès au cockpit ; un script peut seulement faire naviguer le cadre.
function VueHtml({ d, rev }: { d: Doc; rev: number }) {
  const [scripts, setScripts] = useState(false);
  if (!d.id) return d.trop_gros ? <TropGros d={d} /> : <Autre d={d} />;
  return (
    <>
      <p className="doc-scripts">
        <button type="button" aria-pressed={scripts} onClick={() => setScripts(!scripts)}>
          {scripts ? 'couper les scripts' : 'exécuter les scripts'}
        </button>{' '}
        <span className="muted pas">{scripts ? 'les scripts du fichier tournent dans le cadre isolé (sans réseau).' : 'scripts coupés.'}</span>
      </p>
      <CadreDocument key={String(scripts)} id={d.id} variante={scripts ? 'html-scripts' : 'html'} titre={d.nom} rev={rev} />
    </>
  );
}

export function Rendre({ d, source, rev = 0 }: { d: Doc; source: boolean; rev?: number }) {
  if (d.erreur) return <p className="doc-refus">{d.erreur[0]?.toUpperCase()}{d.erreur.slice(1)} : ce fichier ne peut pas être affiché ici.</p>;
  if (d.trop_gros && d.texte === undefined) return <TropGros d={d} />;
  const voir = (c: React.ReactNode) => (
    <>
      {c}
      <Coupe d={d} />
    </>
  );
  const langue = langueDoc(d);
  const choisir = (n: number) => void (location.hash = ancreDocument(d.chemin, n));
  if (source && d.texte !== undefined) return voir(<Texte texte={d.texte} ligne={d.ligne} langue={langue} onLigne={choisir} />);
  switch (d.type) {
    case 'markdown':
      // Un lien `fichier:ligne` d'un Markdown s'ouvre en mode source, à la ligne (index.tsx pose `source`).
      return voir(<MarkdownLu texte={d.texte ?? ''} />);
    case 'json':
    case 'yaml':
      return d.valeur !== undefined ? voir(<Arbre valeur={d.valeur} />) : voir(<Texte texte={d.texte ?? ''} ligne={d.ligne} langue={langue} onLigne={choisir} />);
    case 'tableau':
      return d.lignes ? <Grille feuilles={[{ nom: d.nom, lignes: d.lignes, coupe: d.coupe }]} /> : <Autre d={d} />;
    case 'texte':
      return voir(<Texte texte={d.texte ?? ''} ligne={d.ligne} langue={langue} onLigne={choisir} />);
    case 'image':
      return d.id ? <ImageDocument id={d.id} nom={d.nom} rev={rev} /> : <Autre d={d} />;
    case 'pdf':
      return d.id ? <CadreDocument id={d.id} variante="pdf" titre={d.nom} rev={rev} /> : <Autre d={d} />;
    case 'html':
      return <VueHtml d={d} rev={rev} />;
    case 'word':
      return d.id ? <VueWord d={{ ...d, id: d.id }} rev={rev} /> : <Autre d={d} />;
    case 'powerpoint':
      return d.diapos ? <Diapos diapos={d.diapos} coupe={d.coupe} /> : <Autre d={d} />;
    case 'excel':
      return d.feuilles ? <Grille feuilles={d.feuilles} /> : <Autre d={d} />;
    default:
      return <Autre d={d} />;
  }
}
