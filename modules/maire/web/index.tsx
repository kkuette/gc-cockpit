// Conversation avec le maire : page plein écran (onglet #maire) et panneau latéral (repliable,
// fixe sur l'onglet Planches), servis par le même composant ; ⤢ passe du panneau à la page.
// Push : le sujet `maire.etat` (question, état en direct, approbation, erreur) et le journal
// `maire.fil` (tours), repris par curseur après une coupure ; « charger plus » demande les
// tours précédents par la commande `maire.precedents`. Le fil est rendu en nœuds React
// (Markdown du cœur), jamais en HTML : un HTML présent dans le fil reste du texte. Logique
// sans DOM (outils, clavier, brouillon, planches citées) : fil.ts, testée sous node.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { commande, Heure as Depuis, Markdown, useConnexion, useSujet, type OngletsModule, type PanneauModule } from '@gc-cockpit/coeur';
import { ATTENTE_MAIRES, choisirDepuisSelecteur, ContexteMaire, Selecteur, useCommandeMaire, useEtroit, useIdentite, useMaires, useSujetMaire } from './choix.tsx';
import { ColonneMaires, useMarquerLu } from './colonne.tsx';
import { envois, rattraper, type Bulle } from './envois.ts';
import { CorpsMaire } from './affichage.tsx';
import { appelDistantes, appelMicro, appelPermis } from './appel-vue.ts';
import { BoutonAppel, LigneAppel, SANS_PIECE_APPEL, useAppel, useAppelFil } from './appel.tsx';
import { BoutonMicro, LigneMicro, useMicro } from './micro.tsx';
import { joindre as joindreParole } from './micro-etat.ts';
import { EtatBulleTexte, SuiviLivraisons } from './suivi.tsx';
import { CarteDocument, OUTILS_FICHIER, TexteLie, useCitations } from './documents.tsx';
import { VignetteImage, VueEcran } from './ecran.tsx';
import { BarreGestes, InterrompreBulle } from './gestes.tsx';
import { RelanceMaire } from './relance.tsx';
import { difference, type Diff as DiffRangee } from './difference.ts';
import * as Reg from './reglages.ts';
import {
  apercuSaisie,
  ouvreDialogue,
  ajouterCitation,
  citationDepuis,
  completer,
  ctrlU,
  duree,
  ecrireBrouillon,
  envoieAuClavier,
  extrait,
  fusionner,
  grouper,
  lignesCurseur,
  ligneAgent,
  ligneEtat,
  libelleElement,
  lienCiter,
  lireBrouillon,
  naviguer,
  ouvrirMenu,
  planchesCitees,
  partiraEnFile,
  rangees,
  relancePermise,
  reperRafraichit,
  reperTerminal,
  reperSansSuperviseur,
  resultatAgent,
  resume,
  texteEtat,
  tirerSuite,
  titre,
  toucheListe,
  versBrouillon,
  ageTache,
  type Carte,
  type CarteAsk,
  type ContexteRangees,
  type ElementClaude,
  type ElementPanneau,
  type EntreeCommande,
  type NavigationHistorique,
  type Rangee,
  type Rappel,
  type Tour,
  type TrancheAgent,
} from './fil.ts';
import { abonner, adresseDePiece, affichees, enCours, figer, joindre, pretes, retirer, type Puce } from './pieces.ts';
import { adresseAgent, adresseMaire, adresseTaches, analyser, avecSelecteur, cleBrouillon, explicite, tous, type ListeMaires } from './roster.ts';
import { Poignee, TachesDeFond, useHorloge, type VueTaches } from './taches.tsx';
import { separer, tailleLisible, type LignePiece } from '../regles-pieces.ts';
import './maire.css';

interface Question {
  id: string;
  ts?: string;
  questions: { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }[];
}
interface Live {
  etat: 'travail' | 'attente' | 'notification';
  depuis?: number | null;
  outil?: string | null;
  outil_ts?: number | null;
  message?: string | null;
}
interface Etat {
  sid: string | null;
  activity?: string | null;
  pending?: { request_id?: string; kind?: string; prompt?: string; options?: string[] } | null;
  question: Question | null;
  invite?: string | null;
  live: Live | null;
  error: string | null;
  source?: 'fichier' | 'api' | null; // d'où vient le fil (#69)
  api?: string | null; // panne du superviseur de Gas City, null = joignable
  terminal?: string; // #113 : la session tmux du maire n'est pas reconnue (un mot fermé du module ; champ absent sinon)
  rafraichit?: true; // #111 : le suivi reprend après une pause, le fil n'est pas encore relu (champ absent sinon)
  lo: number;
  older: boolean;
  trop?: boolean; // le fil a sauté une ligne trop grosse (#74) : un appel sans résultat n'est pas une interruption
  e: string;
  now: number;
  modele?: string; // modèle de la session (dernière réponse du maire)
  effort?: string;
  repos?: boolean;
  gestes?: string[]; // #110 : les gestes que le serveur offre à cet instant (champ absent = aucun)
  relance_permise?: unknown; // #119 : présent (true) seulement clé `relance` allumée pour ce maire (relu par `relancePermise`, fil.ts)
  appel_permis?: unknown; // #121 : présent (true) seulement clé `voix` posée pour ce maire (relu par `appelPermis`, appel-vue.ts)
  appel_distantes?: unknown; // #126 : présent (true) seulement avec `voix.distantes: true` (relu par `appelDistantes`, appel-vue.ts)
  appel_micro?: unknown; // #135 : le délai de fin de tour, présent seulement avec `voix.micro` (relu par `appelMicro`, appel-vue.ts)
  relance?: unknown; // #116 : l'état de la relance de la session (relu par `relancePubliee`, fil.ts ; champ absent au repos)
  prevenu?: unknown; // #120 : où en est le message d'office au maire relancé (relu par `prevenuPublie`, fil.ts ; clé allumée et relance armée seulement)
  file?: { panneau: ElementPanneau[]; claude: ElementClaude[] };
}
type Reponse = { option?: number; options?: number[]; text?: string };

const dur = (s: number) =>
  s < 90
    ? `${Math.round(s)} s`
    : s < 5400
      ? `${Math.round(s / 60)} min`
      : s < 172800
        ? `${Math.floor(s / 3600)} h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`
        : `${Math.round(s / 86400)} j`;
const heure = (t?: string) => {
  const d = new Date(t ?? '');
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
};
function Heure({ t, children }: { t?: string; children?: string }) {
  const d = new Date(t ?? '');
  return (
    <time className="h" title={Number.isNaN(d.getTime()) ? '' : d.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'medium' })}>
      {children ?? heure(t)}
    </time>
  );
}
const stockage = () => {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
};
let citeA = 0; // dernière citation prise dans l'adresse (ms) : le Chat qui monte juste après prend le focus

// Un tour du fil, l'auteur et l'heure en tête, discrets. Le user : une bulle, à droite. Le maire : du texte sur toute la
// largeur du fil (sans bulle), puis une barre discrète (copier, citer, l'heure). Son markdown n'est rendu qu'une fois
// (les tours ne changent plus). Un lien #planches/<id> du maire ajoute la vignette de la planche.
// `noms` : qui parle (la conversation d'un sous-agent : l'agent répond, le maire lui parle). `citer` : le lien qui dépose
// le message dans la saisie du maire ; la conversation d'un sous-agent ne l'a pas, il la ferait quitter (gc-cockpit#70).
const NOMS_FIL = { assistant: 'maire', user: 'toi' };
export function TourBulle({ t, noms = NOMS_FIL, citer = true }: { t: Tour; noms?: { assistant: string; user: string }; citer?: boolean }) {
  const maire = t.role === 'assistant';
  // Les lignes `[Pièce jointe : …]` qui terminent un message du user deviennent des vignettes ou des cartes (jamais pour le maire).
  const { texte, pieces } = useMemo(() => (maire ? { texte: t.text, pieces: [] as LignePiece[] } : separer(t.text)), [maire, t.text]);
  // Chemins de fichiers cités par le maire (jamais ceux du user) : liens dans le texte et cartes dessous, seulement pour ce que le lecteur retient.
  const docs = useCitations(maire ? texte : '', t.ts, maire);
  const corps = useMemo(() => {
    if (!texte) return null;
    const liens = docs.liens.size ? docs.liens : undefined;
    // Le corps du maire passe par `CorpsMaire` (l'encadré de ce qui est à l'affichage) ; sans balise il rend exactement `<Markdown>` d'avant.
    return maire ? <CorpsMaire texte={texte} liens={liens} /> : <Markdown texte={texte} liens={liens} />;
  }, [maire, texte, docs.liens]);
  const cites = useMemo(() => (maire ? planchesCitees(t.text) : []), [maire, t.text]);
  return (
    <div className={`tour ${maire ? 'maire' : 'toi'}`}>
      <p className="tete">
        {maire ? noms.assistant : noms.user} · <Heure t={t.ts} />
        {!maire && t.vocal === true ? (
          <>
            {' · '}
            <span className="repere-vocal">vocal</span>
          </>
        ) : null}
      </p>
      <div className={`bulle ${maire ? 'maire' : 'toi'}`}>
        {corps}
        {cites.map((id) => (
          <Vignette key={id} id={id} />
        ))}
        {docs.cartes.map((c) => (
          <CarteDocument key={c.chemin} c={c} />
        ))}
        {pieces.map((p) => (
          <PieceBulle key={p.id} p={p} />
        ))}
      </div>
      {maire && t.text.trim() ? (
        <div className="barre" role="group" aria-label="actions sur ce message">
          <BoutonCopier texte={t.text} nom="le message" />
          {citer ? (
            <a className="ghost" href={lienCiter(t.text)} aria-label="citer ce message dans la saisie">
              citer
            </a>
          ) : null}
          <Heure t={t.ts} />
        </div>
      ) : null}
    </div>
  );
}

// Adresse signée d'une pièce, demandée quand la bulle paraît (elle expire en 10 min, le journal se rejoue) ;
// `absente` : le fichier a disparu (404) ou l'adresse ne se renouvelle pas.
function useAdresse(p: LignePiece) {
  const identite = useIdentite(); // `null` : le maire d'origine, rien de plus sur la commande ; sinon `maire` (rangement du maire à clé)
  const boite = useRef<HTMLDivElement>(null);
  const [vue, setVue] = useState(false);
  const [adresse, setAdresse] = useState<{ url: string; a: number } | null>(null);
  const [absente, setAbsente] = useState(false);
  useEffect(() => {
    const el = boite.current;
    if (!el || vue) return;
    const o = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) setVue(true);
    });
    o.observe(el);
    return () => o.disconnect();
  }, [vue]);
  const demander = () =>
    adresseDePiece(commande, p.id, p.jour, identite).then(
      (r) => {
        setAdresse({ url: r.adresse, a: Date.now() });
        return r.adresse;
      },
      () => {
        setAbsente(true);
        return null;
      },
    );
  useEffect(() => {
    if (vue) void demander();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vue, p.id, p.jour, identite]);
  return { boite, adresse, absente, demander, perdue: () => setAbsente(true) };
}

// Une pièce jointe dans la bulle du user : vignette d'une image, sinon carte (nom, taille, téléchargement). Une adresse
// expirée est redemandée une fois ; un fichier supprimé à la main donne la carte avec « fichier introuvable ».
function PieceBulle({ p }: { p: LignePiece }) {
  const { boite, adresse, absente, demander, perdue } = useAdresse(p);
  const [refait, setRefait] = useState(false);
  const image = p.type.startsWith('image/');
  const telecharger = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!adresse || Date.now() - adresse.a < 8 * 60_000) return;
    e.preventDefault(); // adresse trop vieille : une neuve, puis le même clic
    void demander().then((url) => {
      if (!url) return;
      const a = document.createElement('a');
      a.href = url;
      a.download = p.nom;
      a.click();
    });
  };
  if (image && !absente) {
    return (
      <div className="piece image" ref={boite}>
        {adresse ? (
          <img
            src={adresse.url}
            alt={p.nom}
            title={`${p.nom} · ${p.taille}`}
            referrerPolicy="no-referrer"
            onError={() => {
              if (refait) return perdue();
              setRefait(true);
              void demander();
            }}
          />
        ) : (
          <span className="vide">{p.nom}…</span>
        )}
      </div>
    );
  }
  return (
    <div className="piece carte" ref={boite}>
      <span className="icone" aria-hidden="true">
        📎
      </span>
      <b>{p.nom}</b>
      <span className="s">
        {p.taille}
        {absente ? ' · fichier introuvable' : ''}
      </span>
      {adresse && !absente ? (
        <a className="ouvrir" href={adresse.url} download={p.nom} onClick={telecharger}>
          Télécharger
        </a>
      ) : null}
    </div>
  );
}

interface PlancheListe {
  id: string;
  titre: string;
  maj: number;
  rev: number;
  fil: unknown[];
}

// Vignette d'une planche citée : aperçu réduit dans le même cadre isolé que l'onglet Planches
// (sandbox sans allow-same-origin, adresse signée), demandé seulement quand la carte paraît ;
// le cadre est inerte (ni clic, ni focus) et ses messages ne sont écoutés par personne.
function Vignette({ id }: { id: string }) {
  const liste = useSujet<{ planches?: PlancheListe[] }>('planches.liste');
  const p = liste?.planches?.find((x) => x.id === id);
  const rev = p?.rev;
  const boite = useRef<HTMLDivElement>(null);
  const [vue, setVue] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const el = boite.current;
    if (!el || vue) return;
    const o = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) setVue(true);
    });
    o.observe(el);
    return () => o.disconnect();
  }, [vue, rev]);
  useEffect(() => {
    if (!vue || rev == null) return;
    let vivant = true;
    const { theme, palette } = document.documentElement.dataset;
    const th = `${theme ? `&theme=${theme}` : ''}${palette ? `&palette=${palette}` : ''}`; // même adresse que planches/web/suffixe.ts, qu'un module n'importe pas d'un autre
    commande<{ adresse: string }>('planches.adresse', { id }).then(
      (r) => vivant && setSrc(`${r.adresse}&rev=${rev}${th}`),
      () => vivant && setSrc(null),
    );
    return () => {
      vivant = false;
    };
  }, [vue, id, rev]);
  if (!p) return null;
  const n = p.fil.length;
  return (
    <div className="vignette" ref={boite}>
      <div className="apercu" aria-hidden="true">
        {src ? <iframe src={src} sandbox="allow-scripts" referrerPolicy="no-referrer" tabIndex={-1} title={`aperçu : ${p.titre}`} /> : null}
      </div>
      <div className="infos">
        <b>{p.titre}</b>
        <span className="s">
          rév. {p.rev} · {n} message{n > 1 ? 's' : ''} · <Depuis a={p.maj * 1000} />
        </span>
        <a className="ouvrir" href={`#planches/${id}`}>
          Ouvrir
        </a>
      </div>
    </div>
  );
}

// Long message système (démarrage de Gas City, résumé de compaction) : une ligne, dépliable ;
// le markdown n'est rendu qu'à l'ouverture.
function TourSys({ t }: { t: Tour }) {
  const [ouvert, setOuvert] = useState(false);
  const ligne = (t.text.split('\n').find((l) => l.trim()) ?? '').trim();
  return (
    <details className="sys" onToggle={(e) => setOuvert(e.currentTarget.open)}>
      <summary>
        {t.sys} · {heure(t.ts)} · {t.text.split('\n').length} lignes — {ligne}
      </summary>
      {ouvert ? (
        <div className="bulle toi">
          <Markdown texte={t.text} />
        </div>
      ) : null}
    </details>
  );
}

// Copie dans le presse-papiers. Un refus, une page sans l'API (origine non sûre) : silence, le bouton ne confirme pas.
const copierTexte = (texte: string): Promise<boolean> => navigator.clipboard?.writeText(texte).then(() => true, () => false) ?? Promise.resolve(false);

function BoutonCopier({ texte, nom }: { texte: string; nom: string }) {
  const [fait, setFait] = useState(false);
  const copier = () =>
    void copierTexte(texte).then((ok) => {
      if (!ok) return;
      setFait(true);
      setTimeout(() => setFait(false), 1500);
    });
  return (
    <button type="button" className="ghost copier" onClick={copier} aria-label={`copier : ${nom}`}>
      {fait ? 'copié ✓' : 'copier'}
    </button>
  );
}

// Bloc monospace avec son bouton « copier » (copie le texte entier, même si l'affichage est coupé). `lignes` : nombre de
// lignes montrées avant « voir plus ».
function Bloc({ titre, texte, classe, lignes }: { titre: string; texte: string; classe: string; lignes?: number }) {
  const [tout, setTout] = useState(false);
  const ex = lignes && !tout ? extrait(texte, lignes) : { texte, coupe: false };
  return (
    <div className={`bloc ${classe}`}>
      <div className="bt">
        <span>{titre}</span>
        <BoutonCopier texte={texte} nom={titre} />
      </div>
      <pre>{ex.texte}</pre>
      {ex.coupe ? (
        <button type="button" className="ghost voir-plus" onClick={() => setTout(true)}>
          voir plus ({texte.split('\n').length - (lignes ?? 0)} lignes)
        </button>
      ) : null}
    </div>
  );
}

const LIGNES_DIFF = 40;

// Différence d'un Edit ou d'un Write : numéro de ligne, signe (le signe porte le sens, la couleur le double), texte. 40 lignes,
// puis « voir plus ». Toujours des nœuds texte.
function Diff({ d }: { d: DiffRangee }) {
  const [tout, setTout] = useState(false);
  const lignes = tout ? d.lignes : d.lignes.slice(0, LIGNES_DIFF);
  return (
    <div className="diff" role="group" aria-label="différence">
      {lignes.map((l, i) => (
        <div key={i} className={l.genre === '+' ? 'aj' : l.genre === '-' ? 'su' : ''}>
          <span className="no">{l.genre === '-' ? l.a : l.b}</span>
          <span className="sg" aria-label={l.genre === '+' ? 'ajout' : l.genre === '-' ? 'retrait' : 'inchangée'}>
            {l.genre === ' ' ? '' : l.genre === '-' ? '−' : '+'}
          </span>
          <code>{l.texte}</code>
        </div>
      ))}
      {d.lignes.length > LIGNES_DIFF && !tout ? (
        <button type="button" className="ghost voir-plus" onClick={() => setTout(true)}>
          voir plus ({d.lignes.length - LIGNES_DIFF} lignes)
        </button>
      ) : null}
      {d.tronque ? <p className="vide">différence tronquée : le fil ne garde que les 20 000 premiers caractères de chaque champ</p> : null}
    </div>
  );
}

// Commande `!` ou `/` : badge, ligne en mono, arguments, pastille « erreur » ; dépliée, la sortie
// standard et la sortie d'erreur dans deux blocs copiables (rendus à l'ouverture). Sans sortie :
// une ligne, rien à déplier.
function CarteCommande({ c }: { c: Carte }) {
  const [ouvert, setOuvert] = useState(false);
  const entete = (
    <>
      <span className={`badge ${c.genre === 'shell' ? 'f-bash' : 'f-commande'}`}>{c.genre === 'shell' ? 'shell' : 'commande'}</span>
      <code className="ligne">{c.genre === 'shell' ? c.ligne : [c.ligne, c.args].filter(Boolean).join(' ')}</code>
      {c.erreur ? <span className="badge f-erreur">erreur</span> : null}
      <Heure t={c.ts} />
    </>
  );
  if (!c.sortie && !c.erreur) return <div className="carte-cmd vide">{entete}</div>;
  return (
    <details className={`carte-cmd${c.erreur ? ' err' : ''}`} onToggle={(e) => setOuvert(e.currentTarget.open)}>
      <summary>{entete}</summary>
      {ouvert ? (
        <>
          {c.sortie ? <Bloc titre="sortie standard" texte={c.sortie} classe="resultat" /> : null}
          {c.erreur ? <Bloc titre="sortie d’erreur" texte={c.erreur} classe="erreur" /> : null}
        </>
      ) : null}
    </details>
  );
}

const ETAT: Record<Rangee['etat'], string> = { ok: '✓', erreur: '✗ erreur', refuse: '⊘ refusé', interrompu: '■ interrompu', en_cours: '● en cours', non_charge: '⋯ non chargé', attente: '…' };

// Un appel façon CLI : badge du nom, argument principal entre parenthèses, durée, état ; dessous une ligne de résumé (1re ligne du
// résultat, un compte, ou ce qu'il est advenu de l'appel). Dépliée : la commande puis le résultat (12 lignes, « voir plus »), les
// vignettes de ses images, ou, pour un Edit ou un Write réussi, le chemin (copiable) et la différence.
export function RangeeOutil({ r }: { r: Rangee }) {
  const [ouvert, setOuvert] = useState(false);
  const docs = useCitations(OUTILS_FICHIER.has(r.nom) ? r.desc : '', undefined, OUTILS_FICHIER.has(r.nom));
  const d = useMemo(() => (ouvert ? difference(r) : null), [ouvert, r]);
  const fichier = OUTILS_FICHIER.has(r.nom);
  return (
    <li className={`rangee ${r.etat}`}>
      <details onToggle={(e) => setOuvert(e.currentTarget.open)}>
        <summary>
          <span className={`badge f-${r.famille}`}>{r.nomCourt}</span>
          <span className="desc" title={r.outil?.desc ? `${r.outil.desc} — ${r.arg}` : r.arg}>
            {r.arg ? '(' : ''}
            {fichier && docs.liens.size ? <TexteLie texte={r.arg || r.desc} liens={docs.liens} /> : r.arg}
            {r.arg ? ')' : ''}
          </span>
          <span className="d">{duree(r.duree)}</span>
          <span className={`etat ${r.etat}`} title={r.etat === 'attente' ? 'sans résultat' : undefined}>
            {ETAT[r.etat]}
          </span>
          <span className="resume">⎿ {r.resume}</span>
        </summary>
        {ouvert ? (
          d ? (
            <>
              <div className="chemin">
                <code>{r.cmd}</code>
                <BoutonCopier texte={r.cmd} nom="le chemin" />
                <span className="plus-n">+{d.plus}</span>
                <span className="moins-n">−{d.moins}</span>
              </div>
              <Diff d={d} />
            </>
          ) : (
            <>
              <Bloc titre="commande" texte={r.cmd} classe="commande" />
              {r.resultat != null ? <Bloc titre="résultat" texte={r.resultat} classe="resultat" lignes={12} /> : <p className="vide">{r.resume}</p>}
              {r.res?.images?.length ? (
                <div className="vignettes" role="group" aria-label="images du résultat">
                  {r.res.images.map((im, k) => (
                    <VignetteImage key={im.cle ?? k} im={im} nom={r.nomCourt} />
                  ))}
                </div>
              ) : null}
            </>
          )
        ) : null}
      </details>
    </li>
  );
}

// Série d'appels d'outils, repliée en une ligne grise qui dit ce qu'elle a fait (`titre`), avec une marque discrète s'il y a
// eu une erreur et la durée ; dépliée : une rangée par appel (rendues à l'ouverture seulement). `contexte` dit où en est un appel
// sans résultat (en cours, interrompu, non chargé : voir `rangees`).
export function Outils({ items, contexte }: { items: Tour[]; contexte?: ContexteRangees }) {
  const [ouvert, setOuvert] = useState(false);
  const { enCours, apres, trop } = contexte ?? {};
  const rs = useMemo(() => rangees(items, enCours === undefined ? {} : { enCours, apres, trop }), [items, enCours, apres, trop]);
  const t = useMemo(() => titre(items, rs), [items, rs]);
  const d = resume(items, rs).duree;
  if (!rs.length) return null; // résultats seuls, appels coupés par la page : rien à dire
  return (
    <details className={`outils${t.erreurs ? ' err' : ''}`} onToggle={(e) => setOuvert(e.currentTarget.open)}>
      <summary>
        <span className="titre-outils">{t.texte}</span>
        {t.erreurs ? <span className="marque-err">✗ {t.erreurs > 1 ? `${t.erreurs} erreurs` : 'erreur'}</span> : null}
        {rs.some((x) => x.etat === 'en_cours') ? <span className="marque-cours">● en cours</span> : null}
        {d != null ? <span className="d">{duree(d)}</span> : null}
      </summary>
      {ouvert ? (
        <ol className="rangees">
          {rs.map((x) => (
            <RangeeOutil key={x.cle} r={x} />
          ))}
        </ol>
      ) : null}
    </details>
  );
}

// « le maire travaille… », l'outil en cours et sa durée (crochet d'état).
// decal = horloge du serveur − horloge du navigateur.
function Travail({ live, decal }: { live: Live; decal: number }) {
  const [maintenant, setMaintenant] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setMaintenant(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, []);
  const age = (x?: number | null) => (x ? dur(Math.max(0, maintenant + decal - x)) : null);
  return (
    <div className="travail" role="status">
      <span className="points" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      le maire travaille…
      {live.outil ? (
        <>
          {' '}
          <span className="mono outil">{live.outil}</span> · {age(live.outil_ts)}
        </>
      ) : live.depuis ? (
        ` · ${age(live.depuis)}`
      ) : (
        ''
      )}
    </div>
  );
}

// Question posée par le maire et réponse donnée, gardées dans le fil : la question, ses options, le choix retenu. Une réponse
// libre est écrite telle quelle ; sans réponse du user (refus, interruption), le résultat du transcript.
function QuestionFil({ c }: { c: CarteAsk }) {
  return (
    <section className="ask" aria-label="question du maire et réponse">
      {c.questions.map((x, i) => {
        const rep = c.reponses?.find((r) => r.question === x.question) ?? c.reponses?.[i];
        const pris = rep ? (x.multiSelect ? rep.reponse.split(/,\s*/) : [rep.reponse]) : [];
        const libre = rep && !x.options.some((o) => pris.includes(o.label));
        return (
          <div key={i} className="q">
            <p className="enonce">
              {x.header ? <span className="chip">{x.header}</span> : null} {x.question}
            </p>
            <ul>
              {x.options.map((o, j) => {
                const on = pris.includes(o.label);
                return (
                  <li key={j} className={on ? 'on' : ''} aria-current={on ? 'true' : undefined}>
                    <span aria-hidden="true">{on ? '◉' : '○'}</span> {o.label}
                    {on ? <span className="choisi"> · choisi</span> : null}
                    {o.description ? <small>{o.description}</small> : null}
                  </li>
                );
              })}
            </ul>
            {libre ? <p className="reponse">Réponse : {rep.reponse}</p> : null}
          </div>
        );
      })}
      {!c.reponses ? <p className="vide">{c.recue ? `sans réponse : ${(c.texte ?? '').slice(0, 200)}` : 'en attente de réponse'}</p> : null}
    </section>
  );
}

// Question ouverte du maire (AskUserQuestion), en carte au bas du fil. Choix simple : un
// bouton par option, ou un texte libre ; choix multiple : cases à cocher. Le cockpit tape la
// réponse dans le terminal du maire, et refuse si le dialogue n'y est pas à l'écran.
function CarteQuestion({ q, busy, act, envoi }: { q: Question; busy: boolean; act: (nom: string, args: unknown) => void; envoi: string | null }) {
  const [rep, setRep] = useState<Record<number, number | number[]>>({});
  const [libre, setLibre] = useState<Record<number, string>>({});
  const [vu, setVu] = useState(q.id);
  if (vu !== q.id) {
    setVu(q.id);
    setRep({});
    setLibre({});
  }
  const val = (i: number): Reponse | null => {
    const r = rep[i];
    if (q.questions[i].multiSelect) return Array.isArray(r) && r.length ? { options: r } : null;
    if ((libre[i] ?? '').trim()) return { text: libre[i].trim() };
    return typeof r === 'number' ? { option: r } : null;
  };
  const reponses = q.questions.map((_, i) => val(i));
  const pret = reponses.every(Boolean);
  const choisir = (i: number, k: number, multi: boolean) =>
    setRep((r) => {
      const avant = Array.isArray(r[i]) ? (r[i] as number[]) : [];
      return { ...r, [i]: multi ? (avant.includes(k) ? avant.filter((x) => x !== k) : [...avant, k]) : k };
    });
  return (
    <section className="question" aria-label="question du maire">
      <p className="k">
        question du maire · {q.ts ? <Depuis a={q.ts} /> : null}
      </p>
      {q.questions.map((x, i) => (
        <fieldset key={i}>
          <legend>
            {x.header ? <span className="chip">{x.header}</span> : null} {x.question}
          </legend>
          <div className="opts">
            {x.options.map((o, j) => {
              const r = rep[i];
              const on = x.multiSelect ? Array.isArray(r) && r.includes(j + 1) : r === j + 1 && !(libre[i] ?? '').trim();
              return (
                <button
                  key={j}
                  type="button"
                  className={`opt${on ? ' on' : ''}`}
                  aria-pressed={on}
                  disabled={busy}
                  title={o.description}
                  onClick={() => choisir(i, j + 1, x.multiSelect)}
                >
                  <span aria-hidden="true">{x.multiSelect ? (on ? '☑' : '☐') : on ? '◉' : '○'}</span> {o.label}
                  {o.description ? <small>{o.description}</small> : null}
                </button>
              );
            })}
          </div>
          {!x.multiSelect ? (
            <input
              type="text"
              className="libre"
              placeholder="autre réponse (texte libre)"
              aria-label={`réponse libre : ${x.question}`}
              value={libre[i] ?? ''}
              onChange={(e) => setLibre({ ...libre, [i]: e.target.value })}
            />
          ) : null}
        </fieldset>
      ))}
      <div className="envoi">
        <button type="button" className="principal" disabled={busy || !pret} onClick={() => act('maire.repondre', { id: q.id, answers: reponses })}>
          répondre
        </button>
        {envoi ? <span role="status">{envoi}</span> : <span className="vide">ou réponds dans le terminal du maire</span>}
      </div>
    </section>
  );
}

// Ligne sous la saisie : « travaille depuis 3 min · modèle · effort » ou « au repos · … » (voir `ligneEtat`). Le tic d'une
// seconde ne tourne que pendant que le maire travaille. Le remplissage du contexte n'y est pas : le transcript donne les
// jetons de la dernière requête mais jamais la taille de la fenêtre, un pourcentage serait deviné.
function LigneEtat({ travail, depuis, decal, modele, effort, repere, rafraichit, terminal }: { travail: boolean; depuis?: number | null; decal: number; modele?: string; effort?: string; repere?: { texte: string; titre: string } | null; rafraichit?: { texte: string; titre: string } | null; terminal?: { texte: string; titre: string } | null }) {
  const [maintenant, setMaintenant] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!travail) return;
    const t = setInterval(() => setMaintenant(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, [travail]);
  const age = travail && depuis ? maintenant + decal - depuis : null;
  return (
    <p className="etat-session">
      {ligneEtat(travail, age, modele, effort)}
      {repere ? (
        <>
          {' · '}
          <span title={repere.titre}>{repere.texte}</span>
        </>
      ) : null}
      {rafraichit ? (
        <>
          {' · '}
          <span role="status" title={rafraichit.titre}>
            {rafraichit.texte}
          </span>
        </>
      ) : null}
      {terminal ? (
        <>
          {' · '}
          <span role="status" title={terminal.titre}>
            {terminal.texte}
          </span>
        </>
      ) : null}
    </p>
  );
}

// Menu de l'onglet (« Aa ») : largeur du fil et taille du texte, propres à ce navigateur (voir reglages.ts).
const LIBELLE_DISPOSITION: Record<Reg.Disposition, string> = { empilee: 'Empilée', 'taches-gauche': 'Tâches à gauche', 'taches-droite': 'Tâches à droite' };

// `dispo` : la disposition de la page (#61), tenue par PageMaire (le panneau n'a pas ce menu).
interface Dispo {
  valeur: Reg.Disposition;
  regler: (d: Reg.Disposition) => void;
  defaut: () => void; // « par défaut » : disposition, largeur de la colonne et repli reprennent leur état de départ
}

function Reglages({ valeur, regler, dispo }: { valeur: Reg.Reglages; regler: (v: Reg.Reglages) => void; dispo?: Dispo }) {
  const change = (cle: keyof Reg.Reglages) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value);
    Reg.ecrire(stockage(), cle, v);
    regler({ ...valeur, [cle]: v });
  };
  return (
    <details className="reglages">
      <summary title="disposition, largeur du fil et taille du texte" aria-label="réglages de lecture">
        Aa
      </summary>
      <div className="menu" role="group" aria-label="réglages de lecture">
        {dispo ? (
          <fieldset className="dispo">
            <legend>disposition</legend>
            {Reg.DISPOSITIONS.map((d) => (
              <label key={d}>
                <input type="radio" name="maire-disposition" value={d} checked={dispo.valeur === d} onChange={() => dispo.regler(d)} />
                {LIBELLE_DISPOSITION[d]}
              </label>
            ))}
          </fieldset>
        ) : null}
        <label>
          <span>largeur du fil</span>
          <input type="range" min={Reg.LARGEUR.min} max={Reg.LARGEUR.max} step={10} value={valeur.largeur} onChange={change('largeur')} />
          <output>{valeur.largeur} px</output>
        </label>
        <label>
          <span>taille du texte</span>
          <input type="range" min={Reg.TEXTE.min} max={Reg.TEXTE.max} step={1} value={valeur.texte} onChange={change('texte')} />
          <output>{valeur.texte} px</output>
        </label>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            Reg.effacer(stockage());
            regler(Reg.lire(undefined));
            dispo?.defaut();
          }}
        >
          par défaut
        </button>
      </div>
    </details>
  );
}

// `liste` et `id` : les maires publiés et celui qui est choisi (le sélecteur en dépend). `colonne` : la page a sa colonne des maires (#101),
// le sélecteur à pastilles n'est alors pas rendu ici ; le panneau ne le passe jamais. Le Chat est monté avec `key={id}` : changer de
// maire le démonte et remonte : l'état d'un envoi (bulles, réponse en vol, erreur, texte à rendre) vit dans `envois.ts`, par maire, et survit au
// remontage ; le reste (saisie, file, défilement) ne passe pas d'un maire à l'autre. Les sujets,
// les commandes et le brouillon sont ceux du maire du contexte (`useIdentite`, `null` pour le maire d'origine : rien ne change).
function Chat({ replier, panneau, dispo, liste, id, colonne }: { replier?: () => void; panneau?: boolean; dispo?: Dispo; liste: ListeMaires | null; id: string | null; colonne?: boolean }) {
  const identite = useIdentite();
  useMarquerLu(liste, id); // D-6 : le fil monté (page ou panneau) marque ce maire lu, page visible ; sans effet à moins de deux maires
  const cmd = useCommandeMaire();
  const cleB = cleBrouillon(identite); // clé du brouillon de ce maire
  const cleP = identite ?? ''; // rang de ses pièces en préparation, et de son état d'envoi (`envois.ts`)
  const lireEnvois = useCallback(() => envois.lire(cleP), [cleP]);
  const en = useSyncExternalStore(envois.abonner, lireEnvois, lireEnvois); // bulles, réponse en vol, erreur : celles de CE maire, au-delà du démontage
  const envoi = en.reponse;
  const busy = en.reponse === 'envoi…';
  const m = useSujetMaire<Etat>('maire.etat');
  const journal = useSujetMaire<Tour[]>('maire.fil');
  // Mode appel (#121) : offert dans la page de l'onglet seulement (jamais dans le panneau latéral) et seulement si le serveur publie `appel_permis: true`.
  const permis = !panneau && m !== undefined && appelPermis(m);
  const distantes = permis && appelDistantes(m);
  const { appel, ouvert: appelOuvert, voix } = useAppel(permis, distantes);
  const enAppel = permis && appel !== null && appelOuvert === cleP;
  const { statut } = useConnexion();
  const [anciens, setAnciens] = useState<{ e: string; tours: Tour[]; plus: boolean }>({ e: '', tours: [], plus: false });
  const [err, setErr] = useState<string | null>(null);
  // Brouillon : survit au changement d'onglet et au rechargement. `vu` garde ce que ce rendu en a lu et la version des écritures directes
  // d'un texte rendu (F-1) : si un échec l'écrit entre ce rendu et le montage, le montage relit le stockage (`rattraper`).
  const [vu] = useState(() => ({ version: envois.versionBrouillon(cleP), texte: lireBrouillon(stockage(), cleB) }));
  const [msg, setMsg] = useState(vu.texte);
  const page = !panneau; // la page de l'onglet Maire ; le panneau (replié ou fixe sur Planches) garde sa largeur et suit la taille du texte
  const [reg, setReg] = useState(() => Reg.lire(stockage())); // relu à chaque montage : le panneau reprend la taille choisie sur la page
  const [menu, setMenu] = useState(false); // menu « + » de la saisie
  const [nouveaux, setNouveaux] = useState(0);
  const [enBas, setEnBas] = useState(true);
  const fil = useRef<HTMLDivElement>(null);
  const bas = useRef(true);
  const pos = useRef<number | null>(null);
  const saisie = useRef<HTMLTextAreaElement>(null);
  const avant = useRef(0);
  const [catalogue, setCatalogue] = useState<EntreeCommande[] | null>(null); // demandé à la première frappe de `/`, gardé ensuite
  const [choix, setChoix] = useState(-1); // entrée de la liste de complétion choisie (-1 : aucune)
  const [fermee, setFermee] = useState(false); // Échap : la liste reste fermée jusqu'à la prochaine frappe
  const [rappel, setRappel] = useState<Rappel | null>(null); // rappel ↑ ↓ en cours : rang dans l'historique et brouillon à rendre
  const histo = useRef<string[]>([]); // relu à chaque entrée en rappel, jamais gardé d'un rappel à l'autre
  const msgCourant = useRef(msg);
  msgCourant.current = msg; // eslint-disable-line react-hooks/refs
  const pucesDe = useCallback(() => affichees(cleP), [cleP]);
  const puces = useSyncExternalStore(abonner, pucesDe, pucesDe); // brouillon de pièces de CE maire (sans celles en attente de `piece_debut`), partagé par le panneau et la page
  const choisir = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // menu « + » : Échap ou un clic ailleurs le ferme
    if (!menu) return;
    const hors = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.('.plus-menu, .menu-plus')) setMenu(false);
    };
    const echap = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    document.addEventListener('mousedown', hors);
    document.addEventListener('keydown', echap);
    return () => {
      document.removeEventListener('mousedown', hors);
      document.removeEventListener('keydown', echap);
    };
  }, [menu]);
  const [survol, setSurvol] = useState(false);
  const joindreFichiers = (fichiers: globalThis.File[]) => {
    if (enAppel) return setErr(SANS_PIECE_APPEL); // REQ-011 : ni menu, ni Ctrl+U, ni collage, ni dépôt en mode appel
    if (!fichiers.length) return;
    // `cleP` non vide (identité explicite) : `piece_debut` porte `maire` (posé par `televerser`) ; morceaux, fin et annulation n'en ont pas.
    // Un maire sans dossier partagé : le serveur refuse, la raison paraît dans la zone d'erreur de la saisie, sans puce.
    const refus = joindre(fichiers, (nom, args) => commande(nom, args), cleP, setErr);
    if (refus) setErr(refus);
  };

  // Les tours d'avant (« charger plus ») ne valent que s'ils précèdent le journal, même session.
  const recents = useMemo(() => journal ?? [], [journal]);
  const tours = useMemo(() => {
    const t = recents[0];
    const a = anciens.tours;
    const suivent = a.length && t && anciens.e === t.e && a[a.length - 1].n + 1 === t.n;
    return suivent ? [...a, ...recents] : recents;
  }, [recents, anciens]);
  const plus = tours.length > 0 && (tours !== recents ? anciens.plus : !!m && (tours[0].n > m.lo || m.older));
  const dernier = tours.length ? tours[tours.length - 1].n : 0;
  useAppelFil({ appel, enAppel, ouvert: appelOuvert, cle: cleP, permis, distantes, journal, tours, e: m?.e, repos: m?.repos }); // les effets du mode appel (appel.tsx)
  const decal = m ? m.now - Date.now() / 1000 : 0; // eslint-disable-line react-hooks/purity

  // Effets de mise en page (F-1, F-2) : la conversation est comptée montée dans la phase de commit, et son nettoyage part dans le commit
  // qui la retire ; un effet passif laissait deux fenêtres de quelques millisecondes (texte rendu réécrasé, échec sans signal).
  useLayoutEffect(() => {
    const demonter = envois.monter(cleP); // une conversation de ce maire est montée : on y est revenu
    if (envois.versionBrouillon(cleP) !== vu.version) {
      const relu = lireBrouillon(stockage(), cleB);
      setMsg((v) => rattraper(v, vu.texte, relu)); // eslint-disable-line react-hooks/set-state-in-effect
    }
    return demonter;
  }, [cleP, cleB, vu]);
  useLayoutEffect(() => {
    // un envoi échoué pendant que cette conversation était démontée (ou montée) rend son texte au brouillon, à la suite de la saisie ;
    // `prendre` ne vide `aRendre` qu'ici, une fois le texte pris
    const t = envois.prendre(cleP);
    if (t) setMsg((v) => versBrouillon(v, t)); // eslint-disable-line react-hooks/set-state-in-effect
  }, [cleP, en.aRendre]);
  useEffect(() => {
    // une bulle optimiste s'efface quand son message revient par le fil (`purger` ne notifie que si une bulle part)
    envois.purger(cleP, tours);
  }, [cleP, tours, en.bulles]);
  // Un message ramené dans la saisie (« Modifier », « Reprendre », la file) : à la suite du brouillon, le focus dans le champ.
  const ramener = (t: string) => {
    setMsg((v) => versBrouillon(v, t));
    setRappel(null);
    saisie.current?.focus();
  };
  // Un élément de la file de Claude Code que dit une bulle de cette page (`element`) est sur la bulle : la file ne le montre pas deux fois.
  const surBulle = new Set(en.bulles.flatMap((b) => (b.element ? [b.element] : [])));
  const fileClaude = (m?.file?.claude ?? []).filter((e) => !surBulle.has(e.id));
  // Défilement collé en bas, sauf si le user est remonté lire : une pastille compte alors les
  // nouveaux messages. Après « charger plus », la place est gardée. À chaque rendu : une carte
  // de question ou une bulle optimiste allonge aussi le fil.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const b = fil.current;
    if (!b) return;
    if (pos.current != null) {
      b.scrollTop = b.scrollHeight - pos.current;
      pos.current = null;
    } else if (bas.current) b.scrollTop = b.scrollHeight;
    else if (avant.current && dernier > avant.current) {
      const k = tours.filter((t) => t.n > avant.current && !t.tool).length;
      setNouveaux((x) => x + k);
    }
    avant.current = dernier;
  });
  const auBas = () => {
    const b = fil.current;
    if (!b) return;
    bas.current = b.scrollHeight - b.scrollTop - b.clientHeight < 48;
    if (bas.current !== enBas) setEnBas(bas.current);
    if (bas.current && nouveaux) setNouveaux(0);
  };
  const descendre = () => {
    const b = fil.current;
    if (b) b.scrollTop = b.scrollHeight;
    bas.current = true;
    setEnBas(true);
    setNouveaux(0);
  };
  useLayoutEffect(() => {
    // saisie extensible, bornée à ~40 % de la hauteur par la CSS (max-height) ; mesurée ici
    // seulement sans field-sizing (la feuille du module peut arriver après la mesure)
    const el = saisie.current;
    if (el && !CSS.supports('field-sizing', 'content')) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
    ecrireBrouillon(stockage(), msg, cleB);
  }, [msg, cleB]);
  // Lien `#maire/citer/<texte>` : la citation s'ajoute au brouillon, la saisie prend le focus, rien
  // n'est envoyé. L'adresse est remise à `#maire` avant tout le reste : un second rendu, ou l'autre
  // Chat (panneau et page, jamais lus ensemble par l'onglet) ne l'ajoute pas deux fois. Le brouillon est
  // aussi écrit dans le stockage : si ce Chat disparaît avec le changement d'onglet, celui qui monte le relit.
  useEffect(() => {
    const lire = () => {
      const c = citationDepuis(location.hash);
      if (c === null) return;
      history.replaceState(null, '', '#maire');
      ecrireBrouillon(stockage(), ajouterCitation(lireBrouillon(stockage(), cleB), c), cleB);
      setMsg((m) => ajouterCitation(m, c));
      citeA = Date.now();
      requestAnimationFrame(() => {
        const el = saisie.current;
        el?.focus();
        el?.setSelectionRange(el.value.length, el.value.length);
      });
    };
    if (Date.now() - citeA < 2000) requestAnimationFrame(() => saisie.current?.focus()); // citation prise par l'autre Chat
    lire();
    addEventListener('hashchange', lire);
    return () => removeEventListener('hashchange', lire);
  }, [cleB]);
  const groupes = useMemo(() => grouper(tours), [tours]);
  const { mode, sudo } = apercuSaisie(msg);
  const dialogue = ouvreDialogue(msg);
  // Pas de liste pendant un rappel ↑ ↓ : un `/context` rappelé l'ouvrirait, et elle garderait les ↑ ↓ (toute frappe sort du rappel et la rend).
  const propositions = useMemo(() => (mode === 'commande' && catalogue && !fermee && !rappel ? completer(catalogue, msg) : []), [mode, catalogue, fermee, rappel, msg]);
  const ouverte = propositions.length > 0 && !m?.question;
  useEffect(() => {
    if (mode !== 'commande' || catalogue) return;
    let vivant = true;
    // catalogue indisponible : pas de liste, la saisie reste libre ; redemandé au prochain `/`
    cmd<EntreeCommande[]>('maire.commandes', {}).then(
      (c) => {
        if (vivant) setCatalogue(c);
      },
      () => undefined,
    );
    return () => {
      vivant = false;
    };
  }, [mode, catalogue, cmd]);
  const chargerPlus = () => {
    if (!tours.length) return;
    const b = fil.current;
    pos.current = b ? b.scrollHeight - b.scrollTop : null;
    const premier = tours[0];
    cmd<{ tours: Tour[]; plus: boolean; e: string }>('maire.precedents', { avant: premier.n }).then(
      (x) => setAnciens({ e: x.e, tours: [...x.tours, ...(tours === recents ? [] : anciens.tours)], plus: x.plus }),
      (e: Error) => {
        pos.current = null;
        setErr(e.message);
      },
    );
  };
  // Réponse à une question ou à une approbation : « envoi… », puis la confirmation (ou l'erreur).
  const act = (nom: string, args: unknown) => {
    setErr(null);
    envois.repondre(cleP, { cmd, nom, args }); // le magasin lance la commande une fois et écrit le résultat chez ce maire
  };
  const pend = m?.pending;
  const q = m?.question;
  const live = m?.live;
  // Micro (#135) : offert si le serveur publie le délai de fin de tour de CE maire. Rien de ceci n'est lu au clic : le contrôleur relit `hote` à chaque sortie.
  const micro = useMicro({
    cle: cleP,
    delai: permis ? appelMicro(m) : null,
    enAppel,
    appel,
    hote: {
      enAppel,
      refus: () => (q ? 'une question est ouverte : réponds-y d’abord' : m?.invite || pend ? 'le maire attend une réponse : réponds-y d’abord' : enCours(cleP) ? 'attends la fin du téléversement des pièces' : null),
      ajouter: (t) => setMsg((v) => joindreParole(v, t)),
      envoyer: (t, p) => envoyer(t, p),
      dire: setErr,
    },
  });
  // Envoi optimiste : la bulle paraît aussitôt (« envoi… », puis « reçu ✓ ») et cède la place
  // au message quand le fil le renvoie. Question ouverte : le terminal du maire est dans son
  // dialogue, un message y deviendrait la réponse.
  // `parole` : le texte vient du micro (l'instant du dernier résultat) ; il ne passe jamais par le champ, qu'il laisse donc tel quel. Les refus de ce
  // chemin (question, invite, approbation, téléversement) sont jugés avant l'appel par `useMicro` : un texte reconnu part ou revient au champ.
  const envoyer = (force?: string, parole?: number) => {
    const texte = (force ?? msg).trim();
    const lot = force === undefined ? pretes(cleP) : []; // une commande complétée (force) part sans les pièces
    if ((!texte && !lot.length) || q) return;
    if (enCours(cleP)) return setErr('attends la fin du téléversement des pièces');
    // Mode appel : un message du champ (jamais une commande `!` ou `/`) part en vocal, sans pièce ; la voix en cours est coupée et la mesure commence.
    const vocal = enAppel && appel !== null && apercuSaisie(texte).mode === null;
    if (vocal && lot.length) return setErr(SANS_PIECE_APPEL);
    // une commande qui partira plus tard n'a pas de bulle : elle est dans la file au-dessus de la saisie
    const bulle = lot.length > 0 || !partiraEnFile(texte, m?.repos ?? false, m?.file?.panneau.length ?? 0);
    setErr(null);
    figer(lot);
    if (parole === undefined) {
      micro.arreter(); // Entrée pendant la dictée ou l'écoute : le micro s'arrête, le partiel est jeté
      setMsg('');
      setRappel(null);
    }
    descendre();
    // le magasin lance la commande (une fois, celle du maire du clic) ; la bulle, l'erreur, le texte rendu et les pièces suivent chez ce maire
    // Hors mode appel, ou pour une commande : les `args` d'aujourd'hui, à l'octet (pas de champ `vocal`).
    if (vocal) appel.envoi(m?.repos !== true, parole); // maire pas au repos : la mesure de ce tour est marquée non valable
    envois.envoyer(cleP, {
      cmd: parole === undefined ? cmd : micro.suivre(cmd),
      texte,
      lot,
      bulle,
      apres: dernier,
      args: { message: texte, ...(lot.length && { pieces: lot.flatMap((p) => (p.piece ? [p.piece.id] : [])) }), ...(vocal && { vocal: true }) },
      ...(vocal && { remis: () => appel.mesures.remis(), refuse: () => appel.mesures.refuse() }),
    });
  };
  // Tab ou clic sur une proposition : le nom complété, un blanc derrière (la liste se ferme, les arguments suivent).
  const completerAvec = (c: EntreeCommande) => {
    setMsg(`/${c.nom} `);
    setChoix(-1);
    saisie.current?.focus();
  };
  // ↑ ↓ : le message rappelé remplace le texte ; le curseur va au début après ↑ (la ↑ suivante reste sur la première
  // ligne) et à la fin après ↓. Un message rappelé ne part qu'avec Entrée.
  const rappeler = (n: NavigationHistorique) => {
    setRappel(n.rappel);
    setMsg(n.texte);
    setChoix(-1);
    requestAnimationFrame(() => {
      const p = n.curseur === 'debut' ? 0 : n.texte.length;
      saisie.current?.setSelectionRange(p, p);
    });
  };
  const toucheHistorique = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const l = lignesCurseur(msg, e.currentTarget.selectionStart, e.currentTarget.selectionEnd);
    const c = { premiereLigne: l.premiere, derniereLigne: l.derniere, listeOuverte: ouverte };
    if (e.key === 'ArrowUp' && !rappel) {
      if (!c.premiereLigne || c.listeOuverte) return;
      e.preventDefault();
      const brouillon = msg;
      // l'historique est demandé à l'entrée en rappel ; indisponible ou saisie changée entretemps : rien ne se passe
      cmd<string[]>('maire.historique', {}).then(
        (h) => {
          histo.current = h;
          const n = naviguer({ rappel: null, texte: brouillon, liste: h }, 'ArrowUp', c);
          if (n && msgCourant.current === brouillon) rappeler(n);
        },
        () => undefined,
      );
      return;
    }
    const n = naviguer({ rappel, texte: msg, liste: histo.current }, e.key, c);
    if (n) {
      e.preventDefault();
      rappeler(n);
    }
  };
  const travail = live ? live.etat === 'travail' : m?.activity === 'in-turn';
  // Un message du maire ou du user (hors série d'outils) suit-il la série ? Alors un appel sans résultat est resté sans suite.
  const dernierTexte = groupes.findLastIndex((x) => 'role' in x);
  const libelle = m
    ? travail
      ? 'au travail'
      : live?.etat === 'notification'
        ? 'attend une réponse'
        : m.activity === 'idle' || live
          ? 'en attente'
          : '…'
    : '…';
  return (
    <div
      className="chat"
      onClick={(e) => {
        // Sous 900 px le panneau couvre l'écran : un clic sur un lien de document le replie, le document est alors visible.
        if (replier && window.innerWidth <= 900 && (e.target as Element).closest?.('a[href^="#documents/"]')) replier();
      }}
      style={{ '--maire-texte': `${reg.texte}px`, ...(page ? { '--maire-fil': `${reg.largeur}px` } : {}) } as CSSProperties}>
      <header>
        <b>Maire</b>
        <span className={`pill ${travail ? 'ok' : ''}`}>
          <span className={`dot ${travail ? 'ok' : ''}`} />
          {libelle}
        </span>
        {statut !== 'ouvert' ? (
          <span className="pill warn" role="status">
            <span className="dot warn" />
            reconnexion…
          </span>
        ) : null}
        <span className="sp vide mono">{m?.sid ?? ''}</span>
        {page ? <Reglages valeur={reg} regler={setReg} dispo={dispo} /> : null}
        {replier ? (
          <>
            <a className="ghost" href={adresseMaire(identite)} title="ouvrir en plein écran" aria-label="ouvrir le maire en plein écran">
              ⤢
            </a>
            <button type="button" className="ghost" onClick={replier} aria-label="replier le panneau du maire">
              ▸
            </button>
          </>
        ) : null}
      </header>
      {colonne ? null : <Selecteur liste={liste} id={id} choisir={choisirDepuisSelecteur} />}
      {m?.error ? <p className="down">⚠ {m.error}</p> : null}
      {page && m && relancePermise(m) ? <RelanceMaire m={m} decal={decal} travail={!!travail} envois={en.bulles.filter((b) => b.etat === 'envoi…').length} taches={tous(liste).find((x) => x.id === id)?.taches} /> : null}
      <div className="filbox">
        <div className="fil" ref={fil} onScroll={auBas}>
          <div className="colonne">
            {plus ? (
              <button type="button" className="ghost plus" onClick={chargerPlus}>
                charger plus
              </button>
            ) : null}
            {m ? (
              groupes.map((g, k) =>
                'items' in g ? (
                  <Outils key={`o${g.n}`} items={g.items} contexte={{ enCours: travail, apres: k < dernierTexte, trop: m.trop }} />
                ) : 'carte' in g ? (
                  <CarteCommande key={`c${g.n}`} c={g} />
                ) : 'ask' in g ? (
                  m.question?.id === g.id && !g.recue ? null : <QuestionFil key={`a${g.n}`} c={g} /> // ouverte : la carte du bas la porte
                ) : g.sys ? (
                  <TourSys key={g.n} t={g} />
                ) : (
                  <TourBulle key={g.n} t={g} />
                ),
              )
            ) : (
              <p className="vide">lecture du fil…</p>
            )}
            {en.bulles.map((e) => (
              <div className="tour toi optimiste" key={`e${e.id}`}>
                <p className="tete">
                  toi · <EtatBulleTexte bulle={e} />
                </p>
                <div className="bulle toi">
                  {e.text ? <Markdown texte={e.text} /> : null}
                  {e.pieces?.map((p, i) => (
                    <p className="piece-optimiste" key={i}>
                      📎 {p.nom} · {tailleLisible(p.taille)}
                    </p>
                  ))}
                  <ActionsBulle bulle={e} gestes={m?.gestes} enFile={m?.file?.claude.length ?? 0} erreur={setErr} ramener={ramener} oublier={(t) => envois.oublier(cleP, t)} />
                </div>
              </div>
            ))}
            {travail && live ? <Travail live={live} decal={decal} /> : null}
            {live?.etat === 'notification' && live.message ? <p className="vide notif">{live.message}</p> : null}
            {q ? <CarteQuestion q={q} busy={busy} act={act} envoi={envoi} /> : null}
          </div>
        </div>
        {!enBas ? (
          <button type="button" className={`nouveaux${nouveaux > 0 || q ? '' : ' seul'}`} onClick={descendre} aria-label="revenir en bas du fil">
            ↓{q ? ' question du maire' : nouveaux > 0 ? ` ${nouveaux} nouveau${nouveaux > 1 ? 'x' : ''} message${nouveaux > 1 ? 's' : ''}` : ''}
          </button>
        ) : null}
      </div>
      {pend ? (
        <div className="pending" role="group" aria-label="approbation en attente">
          <p>{pend.prompt || pend.kind}</p>
          {(pend.options ?? []).map((o) => (
            <button key={o} type="button" disabled={busy} onClick={() => act('maire.approuver', { action: o, text: o, request_id: pend.request_id })}>
              {o}
            </button>
          ))}
          {pend.options?.length ? null : <p>Réponds dans le terminal du maire.</p>}
        </div>
      ) : m?.invite ? (
        <div className="pending" role="status">
          <p>Le terminal du maire attend une réponse (« {m.invite} ») : réponds-y dans le terminal.</p>
        </div>
      ) : null}
      {err ?? en.erreur ? <p className="down">⚠ {err ?? en.erreur}</p> : null}
      {envoi && !q ? (
        <p className="vide statut" role="status">
          {envoi}
        </p>
      ) : null}
      <VueEcran />
      <div className="saisie">
        {m ? <BarreGestes gestes={m.gestes} enFile={m.file?.claude.length ?? 0} /> : null}
        {m?.file && (m.file.panneau.length || fileClaude.length) ? <File
            file={{ panneau: m.file.panneau, claude: fileClaude }}
            erreur={setErr}
            ramener={ramener}
            oublier={(t) => envois.oublier(cleP, t)}
          /> : null}
        <div className="boite">
          {ouverte ? (
            <ul id="maire-liste" className="liste-commandes" role="listbox" aria-label="commandes">
              {propositions.map((c, i) => (
                <li
                  key={c.nom}
                  id={`maire-cmd-${i}`}
                  role="option"
                  aria-selected={i === choix}
                  className={i === choix ? 'choisie' : ''}
                  onMouseDown={(e) => {
                    e.preventDefault(); // la saisie garde le focus
                    completerAvec(c);
                  }}
                >
                  <b className="mono">/{c.nom}</b>
                  {c.desc ? <span>{c.desc}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {puces.length ? <Puces puces={puces} retirer={(p) => retirer(p, (nom, args) => commande(nom, args))} /> : null}
          {menu ? (
            <ul className="menu-plus" role="menu" aria-label="ajouter">
              {(
                [
                  ['joindre', 'Joindre des fichiers ou des images', 'Ctrl+U'],
                  ['slash', 'Commandes', '/'],
                  ['bang', 'Commandes shell', '!'],
                ] as const
              ).map(([action, libelle, touche]) => (
                <li key={action} role="none">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={action === 'joindre' && enAppel}
                    onClick={() => {
                      const r = ouvrirMenu(action, msg);
                      setMenu(false);
                      if (r.joindre) choisir.current?.click();
                      else {
                        setMsg(r.texte);
                        setRappel(null);
                        setFermee(false);
                        saisie.current?.focus();
                      }
                    }}
                  >
                    {libelle} <kbd>{touche}</kbd>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div
            className={`entree${survol ? ' depot' : ''}`}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes('Files') || q) return;
              e.preventDefault(); // sans cela le navigateur ouvre le fichier à la place de la page
              setSurvol(!enAppel); // en mode appel le dépôt est refusé (`joindreFichiers`) : pas de zone de dépôt affichée
            }}
            onDragLeave={() => setSurvol(false)}
            onDrop={(e) => {
              setSurvol(false);
              if (!e.dataTransfer.files.length || q) return;
              e.preventDefault();
              joindreFichiers([...e.dataTransfer.files]);
            }}
          >
            <div className="plus-menu">
              <button type="button" className="ghost plus-btn" disabled={!!q} aria-haspopup="menu" aria-expanded={menu} aria-label="ouvrir le menu d’ajout" onClick={() => setMenu((v) => !v)}>
                +
              </button>
            </div>
            {mode ? <span className={`badge ${mode === 'shell' ? 'f-bash' : 'f-commande'}`}>{mode === 'shell' ? 'shell' : 'commande'}</span> : null}
            <textarea
              rows={1}
              ref={saisie}
              value={msg}
              disabled={!!q}
              role="combobox"
              aria-label="message au maire"
              aria-describedby={sudo ? 'maire-touches maire-sudo' : dialogue ? 'maire-touches maire-dialogue' : 'maire-touches'}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-expanded={ouverte}
              aria-controls="maire-liste"
              aria-activedescendant={ouverte && choix >= 0 ? `maire-cmd-${choix}` : undefined}
              placeholder={q ? 'réponds d’abord à la question ci-dessus (ou « autre réponse »)' : 'Écris au maire…'}
              onPaste={(e) => {
                // une capture collée devient une image jointe ; un texte collé suit son cours (cellules de tableur : texte et image)
                const fichiers = [...e.clipboardData.files];
                if (!fichiers.length || q || e.clipboardData.types.includes('text/plain')) return;
                e.preventDefault();
                joindreFichiers(fichiers.map(nommer));
              }}
              onChange={(e) => {
                setMsg(e.target.value);
                setRappel(null); // toute frappe sort du rappel
                setChoix(-1);
                setFermee(false);
              }}
              onKeyDown={(e) => {
                if (ctrlU(e) && !q) {
                  e.preventDefault(); // pas la « source de la page » du navigateur : joindre un fichier
                  if (enAppel) setErr(SANS_PIECE_APPEL);
                  else choisir.current?.click();
                  return;
                }
                const seul = !(e.shiftKey || e.ctrlKey || e.metaKey || e.altKey);
                const a = ouverte && seul && !e.nativeEvent.isComposing ? toucheListe({ nb: propositions.length, choix }, e.key) : null;
                if (a) {
                  e.preventDefault();
                  setChoix(a.choix);
                  if (!('action' in a)) return;
                  if (a.action === 'fermer') setFermee(true);
                  else if (a.action === 'completer') completerAvec(propositions[a.choix]);
                  else envoyer(`/${propositions[a.choix].nom}`);
                  return;
                }
                if (seul && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.nativeEvent.isComposing && !q) {
                  toucheHistorique(e);
                  return;
                }
                if (envoieAuClavier({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing })) {
                  e.preventDefault();
                  envoyer();
                }
              }}
            />
            {permis && appel ? (
              <>
                {micro.offert ? <BoutonMicro lecture={micro.lecture} cliquer={micro.cliquer} /> : <span className="appel-place-micro" aria-hidden="true" />}
                <BoutonAppel etat={voix} ouvert={enAppel} basculer={() => (enAppel ? appel.fermer(cleP) : appel.ouvrir(cleP, distantes))} />
              </>
            ) : null}
          </div>
          {sudo ? (
            <p id="maire-sudo" className="sudo" role="alert">
              ⚠ sudo échouera : le terminal du maire n’est pas interactif (pas de mot de passe). L’envoi reste possible.
            </p>
          ) : null}
          {dialogue ? (
            <p id="maire-dialogue" className="sudo" role="alert">
              ⚠ /cost ouvre une boîte de dialogue qu’on ne ferme pas d’ici : le serveur la refuse. Lance-la dans le terminal du maire.
            </p>
          ) : null}
          <div className="aide">
            <span id="maire-touches">
              {mode === 'shell'
                ? 'Entrée : exécuter dans le terminal du maire · pas de terminal interactif (ni sudo, ni mot de passe)'
                : enAppel
                  ? 'appel ouvert · Entrée : envoyer · Maj+Entrée : nouvelle ligne · ↑ ↓ : messages précédents · pas de pièce en mode appel'
                  : 'Entrée : envoyer · Maj+Entrée : nouvelle ligne · ↑ ↓ : messages précédents · Ctrl+U : joindre'}
            </span>
            <input
              ref={choisir}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                joindreFichiers([...(e.target.files ?? [])]);
                e.target.value = ''; // le même fichier peut être rejoint après un retrait
              }}
            />
            <button type="button" className="principal" disabled={(!msg.trim() && !pretes(cleP).length) || enCours(cleP) || !!q} onClick={() => envoyer()}>
              envoyer
            </button>
          </div>
          {micro.offert ? <LigneMicro texte={micro.lecture.enCours} /> : null}
          {enAppel && appel ? <LigneAppel appel={appel} copier={(texte) => <BoutonCopier texte={texte} nom="les mesures" />} /> : null}
        </div>
        {m ? <LigneEtat travail={!!travail} depuis={live?.depuis} decal={decal} modele={m.modele} effort={m.effort} repere={reperSansSuperviseur(m.source, m.api)} rafraichit={reperRafraichit(m.rafraichit)} terminal={reperTerminal(m.terminal)} /> : null}
      </div>
    </div>
  );
}

// Une capture collée n'a pas de nom (« image.png ») : `capture-AAAAMMJJ-HHMMSS.png`.
function nommer(f: globalThis.File): globalThis.File {
  if (f.name && !/^image\.\w+$/i.test(f.name)) return f;
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const ext = /^image\/(png|jpeg|gif|webp)$/.exec(f.type)?.[1]?.replace('jpeg', 'jpg') ?? 'png';
  return new globalThis.File([f], `capture-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`, { type: f.type });
}

// Les pièces du message en préparation, sous la saisie : nom, taille, aperçu d'une image, avancement, raison d'un refus.
function Puces({ puces, retirer }: { puces: Puce[]; retirer: (p: Puce) => void }) {
  return (
    <ul className="puces" aria-label="pièces jointes">
      {puces.map((p) => (
        <li key={p.cle} className={`puce ${p.etat}`}>
          {p.apercu ? <img src={p.apercu} alt="" /> : <span className="icone" aria-hidden="true">📎</span>}
          <span className="nom" title={p.nom}>
            {p.nom}
          </span>
          <span className="s">
            {p.etat === 'erreur' ? p.erreur : p.etat === 'cours' ? `${Math.round((100 * p.octets) / Math.max(1, p.taille))} %` : tailleLisible(p.taille)}
          </span>
          {p.etat === 'cours' ? <progress max={p.taille} value={p.octets} aria-label={`téléversement de ${p.nom}`} /> : null}
          <button type="button" className="ghost" disabled={p.etat === 'envoi'} onClick={() => retirer(p)} aria-label={`retirer ${p.nom}`}>
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}

// File au-dessus de la saisie : ce que Claude Code a en file, puis celle du panneau (commandes `!` et `/` qui partiront à
// la fin du tour). Chaque élément venu du panneau se reprend : « annuler » le retire, « modifier » le retire et ramène son
// texte dans le brouillon. Pour la file de Claude Code, le module reprend le message dans le terminal du maire (↑) et
// prouve par le transcript qu'il est bien retiré ; un message tapé dans le terminal se reprend là-bas.
// Les gestes sur la bulle d'un message suivi (#109, REQ-014, REQ-015), seulement quand le serveur dit où il est : « en file chez le maire » avec son
// `element` → « Reprendre » et « Modifier » (`annuler_claude`, `modifier_claude`), « pris » → « Interrompre » (la barre de #110, même confirmation).
// Rien sans `element` (doublon de texte, position inconnue, voie Gas City). Un clic en vol désactive l'autre bouton ; aucun raccourci. En cas de
// refus (409 « déjà remis au maire… »), l'erreur du serveur s'affiche, rien n'est tapé, la bulle garde son état.
function ActionsBulle({ bulle, gestes, enFile, erreur, ramener, oublier }: { bulle: Bulle; gestes?: unknown; enFile: number; erreur: (m: string | null) => void; ramener: (texte: string) => void; oublier: (texte: string) => void }) {
  const cmd = useCommandeMaire();
  const [occupe, setOccupe] = useState<'reprendre' | 'modifier' | null>(null);
  if (bulle.ou === 'pris') return <InterrompreBulle gestes={gestes} enFile={enFile} />;
  const element = bulle.element;
  if (bulle.ou !== 'en file' || !element || !bulle.text) return null;
  const agir = async (verbe: 'reprendre' | 'modifier') => {
    setOccupe(verbe);
    try {
      const r = await cmd(verbe === 'reprendre' ? 'maire.annuler_claude' : 'maire.modifier_claude', { id: element });
      erreur(null);
      if (verbe === 'reprendre') {
        oublier(bulle.text);
        ramener(bulle.text);
      } else {
        const t = (r as { texte?: unknown } | null)?.texte;
        if (typeof t !== 'string') return;
        oublier(t);
        ramener(t);
      }
    } catch (e) {
      erreur((e as Error).message);
    } finally {
      setOccupe(null);
    }
  };
  return (
    <span className="actions" role="group" aria-label="gestes sur le message en file">
      <button type="button" className="ghost" disabled={occupe !== null} onClick={() => void agir('reprendre')} aria-label={libelleElement('reprendre', bulle.text)}>
        Reprendre
      </button>
      <button type="button" className="ghost" disabled={occupe !== null} onClick={() => void agir('modifier')} aria-label={libelleElement('modifier', bulle.text)}>
        Modifier
      </button>
    </span>
  );
}

function File({ file, erreur, ramener, oublier }: { file: { panneau: ElementPanneau[]; claude: ElementClaude[] }; erreur: (m: string | null) => void; ramener: (texte: string) => void; oublier: (texte: string) => void }) {
  const cmd = useCommandeMaire();
  const [occupe, setOccupe] = useState<string | null>(null); // élément dont la reprise est en cours : une à la fois
  const agir = async (cle: string, nom: string, args: unknown, apres: (r: unknown) => void) => {
    setOccupe(cle);
    try {
      const r = await cmd(nom, args);
      erreur(null);
      apres(r);
    } catch (e) {
      erreur((e as Error).message);
    } finally {
      setOccupe(null);
    }
  };
  const badge = (texte: string) => {
    const mode = apercuSaisie(texte).mode;
    return mode ? <span className={`badge ${mode === 'shell' ? 'f-bash' : 'f-commande'}`}>{mode === 'shell' ? 'shell' : 'commande'}</span> : null;
  };
  return (
    <ul className="file" aria-label="file d’envoi" aria-live="polite">
      {file.claude.map((e) => (
        <li key={e.id} className="elt">
          {e.texte.trimStart().startsWith('/') ? <span className="badge f-commande">commande</span> : null}
          <code className="mono">{e.texte}</code>
          <span className="mention">{e.origine === 'terminal' ? 'tapé dans le terminal · ↑ là-bas pour le modifier' : occupe === e.id ? 'reprise dans le terminal du maire…' : e.shell ? 'commande shell : partira au prochain outil, ne se reprend pas' : 'remis au maire au prochain outil'}</span>
          {e.origine === 'terminal' || e.shell ? null : (
            <span className="actions">
              <button type="button" className="ghost" disabled={occupe !== null} onClick={() => void agir(e.id, 'maire.annuler_claude', { id: e.id }, () => oublier(e.texte))} aria-label={libelleElement('annuler', e.texte)}>
                annuler
              </button>
              <button
                type="button"
                className="ghost"
                disabled={occupe !== null}
                onClick={() =>
                  void agir(e.id, 'maire.modifier_claude', { id: e.id }, (r) => {
                    const t = (r as { texte?: unknown } | null)?.texte;
                    if (typeof t !== 'string') return;
                    oublier(t);
                    ramener(t);
                  })
                }
                aria-label={libelleElement('modifier', e.texte)}
              >
                modifier
              </button>
            </span>
          )}
        </li>
      ))}
      {file.panneau.map((e) => {
        const verrou = e.etat === 'envoi';
        return (
          <li key={e.id} className={`elt${e.erreur ? ' err' : ''}`}>
            {badge(e.texte)}
            <code className="mono">{e.texte}</code>
            <span className="mention">{verrou ? 'envoi…' : e.erreur ? `⚠ ${e.erreur}` : 'partira quand le maire finira son tour'}</span>
            {apercuSaisie(e.texte).sudo ? <span className="mention sudo">⚠ sudo échouera</span> : null}
            {verrou ? null : (
              <span className="actions">
                <button type="button" className="ghost" disabled={occupe !== null} onClick={() => void agir(e.id, 'maire.retirer', { id: e.id }, () => ramener(e.texte))} aria-label={libelleElement('modifier', e.texte)}>
                  modifier
                </button>
                <button type="button" className="ghost" disabled={occupe !== null} onClick={() => void agir(e.id, 'maire.retirer', { id: e.id }, () => undefined)} aria-label={libelleElement('annuler', e.texte)}>
                  annuler
                </button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ── Conversation d'un sous-agent (gc-cockpit#66) ───────────────────────────────────────────────────────────────
// Onglet caché `maire-agent`, ouvert par `#maire-agent/<id>` depuis le bloc des tâches de fond : la zone principale
// reçoit la conversation, la coque garde le panneau du maire à droite (onglet `fixe`, comme le lecteur de documents).
// Lecture seule : ni saisie, ni arrêt. Le serveur ne garde rien : la page tient ses positions (début, fin) et tire.
const TIRAGE_MS = 2000; // suivi d'un agent en cours
const NOMS_AGENT = { assistant: 'agent', user: 'maire' };
const sansCode = (m: string) => m.replace(/^\d{3} /, '');
const enBas = () => innerHeight + scrollY >= document.documentElement.scrollHeight - 80;

interface ConvAgent {
  tours: Tour[];
  debut: number;
  fin: number;
  plus: boolean;
  consigne: string | null;
  plein: boolean;
}

function Consigne({ texte }: { texte: string }) {
  const [ouvert, setOuvert] = useState(false);
  return (
    <details className="consigne" onToggle={(e) => setOuvert(e.currentTarget.open)}>
      <summary>consigne reçue du maire</summary>
      {ouvert ? <Markdown texte={texte} /> : null}
    </details>
  );
}

// La liste des tours d'une conversation d'agent : jusqu'à 4 000 tours, que ni l'horloge de la page (chaque seconde) ni un
// suivi qui n'ajoute rien ne doivent redessiner (un rendu complet dépasse la seconde, la page se figerait). Les tours
// gardent leur identité d'un appel à l'autre (`fusionner`) ; un groupe d'actions est refait, on le compare par ses bouts.
const BulleAgent = memo(TourBulle);
const SysAgent = memo(TourSys);
const OutilsAgent = memo(Outils, (a, b) => a.items.length === b.items.length && a.items[0] === b.items[0] && a.items.at(-1) === b.items.at(-1));
export const ListeAgent = memo(function ListeAgent({ groupes }: { groupes: ReturnType<typeof grouper> }) {
  return groupes.map((g) =>
    'items' in g ? (
      <OutilsAgent key={`o${g.n}`} items={g.items} />
    ) : 'carte' in g ? (
      <CarteCommande key={`c${g.n}`} c={g} />
    ) : 'ask' in g ? (
      <QuestionFil key={`a${g.n}`} c={g} />
    ) : g.sys ? (
      <SysAgent key={g.n} t={g} />
    ) : (
      <BulleAgent key={g.n} t={g} noms={NOMS_AGENT} citer={false} />
    ),
  );
});

function ConversationAgent({ id }: { id: string }) {
  const identite = useIdentite();
  const cmd = useCommandeMaire();
  const vue = useSujetMaire<VueTaches>('maire.taches');
  const t = vue?.taches.find((x) => x.id === id) ?? vue?.finis?.find((x) => x.id === id);
  const maintenant = useHorloge(vue?.now);
  const [conv, setConv] = useState<ConvAgent | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [montee, setMontee] = useState(false);
  const vivant = useRef(true);
  const fin = useRef<number | null>(null); // où le suivi reprend
  const plein = useRef(false);
  const enVol = useRef(false);
  const avant = useRef<boolean | null>(null); // l'agent tournait-il au tic précédent ?
  const tourne = useRef(false);
  const collerBas = useRef(true); // l'ouverture montre la fin, comme le fil du maire
  const ancrage = useRef<number | null>(null); // hauteur de la page avant « voir plus haut »
  const existe = t !== undefined;
  const enCoursAgent = t?.etat === 'en_cours';
  useEffect(() => {
    tourne.current = enCoursAgent;
  }, [enCoursAgent]);
  useEffect(() => {
    vivant.current = true;
    return () => void (vivant.current = false);
  }, []);

  const ouvrir = useCallback(() => {
    cmd<TrancheAgent>('maire.sous_agent', { id }).then(
      (r) => {
        if (!vivant.current) return;
        const f = fusionner([], r.tours, 'apres');
        fin.current = r.fin;
        plein.current = f.plein;
        setConv({ tours: f.tours, debut: r.debut, fin: r.fin, plus: r.plus, consigne: r.consigne ?? null, plein: f.plein });
        setErreur(null);
      },
      (e: Error) => vivant.current && setErreur(sansCode(e.message)),
    );
  }, [id, cmd]);
  // Ouverture ; refaite si la ligne n'était pas encore connue du serveur (404) et que le relevé la donne ensuite.
  useEffect(() => {
    if (fin.current === null) ouvrir();
  }, [ouvrir, existe]);

  // Suivi : la suite du fichier toutes les 2 s tant que l'agent tourne, plus un dernier tirage après sa fin.
  useEffect(() => {
    const tic = setInterval(() => {
      const tirer = tirerSuite(avant.current, tourne.current);
      avant.current = tourne.current;
      if (!tirer || enVol.current || fin.current === null || plein.current) return;
      enVol.current = true;
      collerBas.current = enBas();
      cmd<TrancheAgent>('maire.sous_agent', { id, apres: fin.current })
        .then(
          (r) => {
            if (!vivant.current) return;
            fin.current = r.fin;
            setConv((c) => {
              if (!c) return c;
              const f = fusionner(c.tours, r.tours, 'apres');
              plein.current = f.plein;
              return { ...c, tours: f.tours, fin: r.fin, plein: f.plein };
            });
            setErreur(null);
          },
          (e: Error) => vivant.current && setErreur(sansCode(e.message)),
        )
        .finally(() => void (enVol.current = false));
    }, TIRAGE_MS);
    return () => clearInterval(tic);
  }, [id, cmd]);

  const monter = () => {
    if (!conv || montee) return;
    setMontee(true);
    cmd<TrancheAgent>('maire.sous_agent', { id, avant: conv.debut })
      .then(
        (r) => {
          if (!vivant.current) return;
          ancrage.current = document.documentElement.scrollHeight;
          setConv((c) => c && { ...c, tours: fusionner(c.tours, r.tours, 'avant').tours, debut: r.debut, plus: r.plus });
        },
        (e: Error) => vivant.current && setErreur(sansCode(e.message)),
      )
      .finally(() => vivant.current && setMontee(false));
  };
  // La page garde sa place après « voir plus haut » ; le bas suit les lignes nouvelles tant qu'on y était.
  useLayoutEffect(() => {
    if (ancrage.current !== null) {
      scrollBy(0, document.documentElement.scrollHeight - ancrage.current);
      ancrage.current = null;
    } else if (collerBas.current && conv) scrollTo(0, document.documentElement.scrollHeight);
  }, [conv?.tours.length, conv?.tours[0]?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const resultat = conv ? resultatAgent(conv.tours, enCoursAgent) : undefined;
  const groupes = useMemo(() => grouper(conv ? conv.tours.filter((x) => x !== resultat) : []), [conv, resultat]);
  const age = t ? ageTache(t, maintenant) : '';
  const parent = t?.parent ? (vue?.taches.find((x) => x.id === t.parent) ?? vue?.finis?.find((x) => x.id === t.parent)) : undefined;
  return (
    <section className="chat sous-agent" aria-label="conversation d’un sous-agent">
      <header className="agent-tete">
        <a className="ghost" href={adresseTaches(identite)}>
          ← tâches de fond
        </a>
        <h2>{t?.description ?? 'sous-agent'}</h2>
        {parent ? (
          <p className="agent-ligne">
            lancé par <a href={adresseAgent(identite, parent.id)}>{parent.description}</a>
          </p>
        ) : null}
        <p className="agent-ligne">
          {t ? (
            <span className={`etat ${t.etat}`}>
              {texteEtat(t)}
              {age ? ` · ${age}` : ''}
            </span>
          ) : null}
          {t && ligneAgent(t) ? <span className="agent-plus">{ligneAgent(t)}</span> : null}
          <span className="agent-lecture">lecture seule</span>
        </p>
      </header>
      {erreur ? (
        <p className="vide erreur" role="alert">
          {erreur}
        </p>
      ) : null}
      {conv?.consigne ? <Consigne texte={conv.consigne} /> : null}
      {conv?.plus ? (
        <button type="button" className="ghost plus-haut" onClick={monter} disabled={montee}>
          {montee ? 'lecture…' : 'voir plus haut'}
        </button>
      ) : null}
      <div className="colonne">
        {conv ? (
          <ListeAgent groupes={groupes} />
        ) : erreur ? null : (
          <p className="vide">lecture de la conversation…</p>
        )}
        {resultat ? (
          <aside className="resultat-agent" aria-label="résultat rendu au maire">
            <h3>{t?.etat === 'finie' ? 'résultat rendu au maire' : 'dernier message de l’agent'}</h3>
            <Markdown texte={resultat.text} />
          </aside>
        ) : null}
        {conv?.plein ? <p className="vide">conversation très longue : le suivi s’est arrêté ; recharger la page reprend à la fin.</p> : null}
      </div>
    </section>
  );
}

// `#maire-agent/<id>` (maire d'origine, ou le maire choisi) ou `#maire-agent/<projet>/<maire>/<id>` : l'adresse qui nomme un maire le
// choisit (useMaires), et la conversation se lit chez lui. Une identité inconnue ne montre aucun sous-agent.
function SousAgent() {
  const hash = useSyncExternalStore(
    (suivre) => {
      addEventListener('hashchange', suivre);
      return () => removeEventListener('hashchange', suivre);
    },
    () => location.hash,
    () => '',
  );
  const { liste, id: choisi, monter } = useMaires();
  const id = analyser(hash, liste)?.agent ?? null;
  const identite = explicite(choisi);
  if (!monter) return ATTENTE_MAIRES;
  if (!id)
    return (
      <p className="vide">
        Aucun sous-agent choisi : <a href={adresseTaches(identite)}>tâches de fond</a>.
      </p>
    );
  return (
    <ContexteMaire.Provider value={identite}>
      <ConversationAgent key={`${identite ?? ''}#${id}`} id={id} />
    </ContexteMaire.Provider>
  );
}

const largeurFenetre = () => (typeof innerWidth === 'number' ? innerWidth : 1440);

// Disposition au choix, propre à ce navigateur (#61) : empilée (défaut, la page d'origine) ou côte à côte, les tâches de
// fond en colonne à gauche ou à droite. Les deux blocs gardent leur identité d'un choix à l'autre (clés) : la saisie en cours reste.
function PageMaire() {
  const { liste, id, monter } = useMaires();
  const identite = explicite(id);
  const [choix, setChoix] = useState(() => Reg.lireDisposition(stockage()));
  const [page, setPage] = useState(largeurFenetre);
  const [larg, setLarg] = useState(() => Reg.lireTachesLargeur(stockage(), largeurFenetre()));
  const [replie, setRepliePage] = useState(() => Reg.lireTachesReplie(stockage()));
  const etroit = useEtroit();
  useEffect(() => {
    const suivre = () => setPage(innerWidth);
    addEventListener('resize', suivre);
    return () => removeEventListener('resize', suivre);
  }, []);
  const disposition = etroit ? 'empilee' : choix;
  const cote = disposition !== 'empilee';
  const droite = disposition === 'taches-droite';
  const setReplie = useCallback((r: boolean) => {
    setRepliePage(r);
    Reg.ecrireTachesReplie(stockage(), r);
  }, []);
  const retenir = (l: number) => {
    setLarg(l);
    Reg.ecrireTachesLargeur(stockage(), l);
  };
  const dispo: Dispo = {
    valeur: choix,
    regler: (d) => {
      setChoix(d);
      Reg.ecrireDisposition(stockage(), d);
    },
    defaut: () => {
      setChoix('empilee');
      setLarg(Reg.TACHES.defaut);
      setRepliePage(false);
    },
  };
  const poignee = (
    <Poignee
      key="poignee"
      l={larg}
      page={page}
      droite={droite}
      poser={setLarg}
      retenir={retenir}
      oublier={() => {
        Reg.effacerTachesLargeur(stockage());
        setLarg(Reg.TACHES.defaut);
      }}
    />
  );
  if (!monter) return ATTENTE_MAIRES;
  // Les clés portent l'identité : changer de maire remonte le bloc et le chat (rien ne fuit de l'un à l'autre) ; changer de disposition les garde.
  const taches = <TachesDeFond key={`taches-${id ?? ''}`} cote={cote ? { droite, replie, setReplie, poignee } : undefined} />;
  const colonne = avecSelecteur(liste); // D-7 : l'enveloppe et la colonne n'existent qu'avec deux maires ou plus
  const chat = <Chat key={`chat-${id ?? ''}`} dispo={dispo} liste={liste} id={id} colonne={colonne} />;
  const section = (
    <section
      className={cote ? `page-maire ${disposition}` : 'page-maire'}
      style={cote ? ({ '--taches-l': `${larg}px` } as CSSProperties) : undefined}
      aria-label="conversation avec le maire"
    >
      {droite ? [chat, taches] : [taches, chat]}
    </section>
  );
  return (
    <ContexteMaire.Provider value={identite}>
      {colonne ? (
        <div className="maires-page">
          <ColonneMaires liste={liste} id={id} etroit={etroit} />
          {section}
        </div>
      ) : (
        section
      )}
      <SuiviLivraisons />
    </ContexteMaire.Provider>
  );
}

export const onglets: OngletsModule = { maire: PageMaire, 'maire-agent': SousAgent };
// Le panneau : le même maire que la page (choix partagé), sans changer d'onglet ni d'adresse.
function PanneauMaire({ replier }: { replier?: () => void }) {
  const { liste, id, monter } = useMaires();
  if (!monter) return ATTENTE_MAIRES;
  return (
    <ContexteMaire.Provider value={explicite(id)}>
      <Chat key={id ?? ''} replier={replier} panneau liste={liste} id={id} />
      <SuiviLivraisons />
    </ContexteMaire.Provider>
  );
}
export const panneau: PanneauModule = ({ replier }) => <PanneauMaire replier={replier} />;
