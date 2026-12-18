// Morceaux de la planche partagés par l'onglet Planches et la section « Coin du maire » :
// le cadre isolé (iframe sandbox="allow-scripts" sans allow-same-origin, adresse signée que le
// cœur sert sous CSP sandbox, default-src 'none') et la boîte de commentaire (relais au maire par
// planches.commenter). Du cadre, le parent n'accepte que {ancre}, {fil}, {hauteur}, {etat: {cle, valeur}} et
// {envoyer: true} (lireCadre), venus de CE cadre, origine opaque ({fil} : la pastille d'un fil cliquée) ; la
// sélection, les repères du lot et les pastilles des fils ouverts lui sont renvoyés ({selection, reperes}, sens
// unique), et l'état de la planche ({etat}, qu'il tient du serveur). Un commentaire part seul (Entrée) ou avec
// le lot de la planche (« envoyer », lot.ts). L'état de la page part au maire seulement sur le clic « Envoyer »
// de la ligne que le parent affiche HORS du cadre quand la page le demande : un geste dans le cadre ne suffit
// jamais. Une révision archivée (`version`) est en lecture seule : ni ancre, ni écriture d'état, ni envoi.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { commande } from '@gc-cockpit/coeur';
import { nommer, type Commentaire } from '../commentaire.ts';
import { basculer, lireCadre, MAX_POINTS, rendreFocus } from './cadre.ts';
import { suffixeCadre } from './suffixe.ts';
import { aEnvoyer, ajouterAuLot, argsEnvoi, ecrireLot, lireLot, reperes, reprendre, retirerDuLot, type Lot } from './lot.ts';

// Thème forcé par la coque (data-theme sur <html>) et thème de couleur (data-palette), transmis à la planche
// par son adresse : le suffixe `&theme=…&palette=…` (suffixe.ts), vide quand ni l'un ni l'autre n'est posé.
export function useThemeCoque(): string {
  const lire = () => suffixeCadre(document.documentElement.dataset['theme'], document.documentElement.dataset['palette']);
  const [t, setT] = useState(lire);
  useEffect(() => {
    const o = new MutationObserver(() => setT(lire()));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
    return () => o.disconnect();
  }, []);
  return t;
}

// Points accrochés au prochain commentaire, et la saisie à laquelle un clic dans le cadre rend le focus.
export function useAccroche() {
  const saisie = useRef<HTMLTextAreaElement>(null);
  const [ancres, setAncres] = useState<string[]>([]);
  const surAncre = useCallback((a: string) => {
    setAncres((s) => basculer(s, a));
    rendreFocus(saisie.current);
  }, []);
  return { saisie, ancres, setAncres, surAncre };
}

// Le lot de commentaires en attente d'une planche : relu du navigateur à chaque planche, réécrit à
// chaque changement. Le stockage lui-même est derrière un try/catch (refusé ou absent : le lot vit en
// mémoire et `persistant` le dit). Deux pages sur la même planche ne se suivent pas à chaud : la clé est relue à l'ouverture.
const stockage = () => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
export interface LotPlanche {
  lot: Lot;
  persistant: boolean;
  ranger: (l: Lot) => void;
}
export function useLot(id: string): LotPlanche {
  const lire = () => ({ id, ...lireLot(id ? stockage() : null, id) });
  const [etat, setEtat] = useState(lire);
  if (etat.id !== id) setEtat(lire()); // autre planche (le coin suit l'épinglée) : son lot, pas celui d'avant
  const ranger = useCallback((l: Lot) => setEtat({ id, lot: l, persistant: ecrireLot(stockage(), id, l) }), [id]);
  return { lot: etat.id === id ? etat.lot : [], persistant: etat.persistant, ranger };
}

interface UiEtat {
  pour: string;
  demande: boolean; // la page demande d'envoyer son état au maire
  occupe: boolean;
  errEtat: string | null;
  annonce: string;
}
const UI_VIDE: UiEtat = { pour: '', demande: false, occupe: false, errEtat: null, annonce: '' };

const SANS_FILS: [string, string, string][] = [];

// `version` : une révision archivée, montrée en lecture seule dans le même cadre (son adresse signée
// est la sienne) : un clic dans le cadre n'accroche rien, la sélection et le lot n'y sont pas renvoyés.
// `version` ne change pas pendant la vie du composant : l'appelant le remonte (key) pour changer de révision.
export function CadrePlanche({
  p,
  ancres,
  lot,
  surAncre,
  version,
  fils = SANS_FILS,
  surFil,
}: {
  p: { id: string; titre: string; rev: number };
  ancres: string[];
  lot: Lot;
  surAncre: (a: string) => void;
  version?: number;
  fils?: [string, string, string][]; // pastilles des fils ouverts : [point, « #n », id du fil] (fils.ts)
  surFil?: (fil: string) => void;
}) {
  const cadre = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(360);
  const [err, setErr] = useState<string | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  // Ce que le parent montre de l'état, rattaché à la planche et à sa révision : une autre planche ou une autre
  // révision repart de zéro (la demande d'envoi d'une page ne survit pas à sa remplaçante).
  const quand = `${p.id}@${p.rev}`;
  const [ui, setUi] = useState<UiEtat>({ ...UI_VIDE, pour: quand });
  const { demande, occupe, errEtat, annonce } = ui.pour === quand ? ui : UI_VIDE;
  const maj = useCallback((m: Partial<UiEtat>) => setUi((s) => ({ ...(s.pour === quand ? s : UI_VIDE), ...m, pour: quand })), [quand]);
  const vus = useRef(new Set<string>()); // adresses dont le premier chargement a reçu l'état
  const th = useThemeCoque();
  const poster = (m: unknown) => cadre.current?.contentWindow?.postMessage(m, '*'); // origine opaque : '*' seul possible
  useEffect(() => {
    let vivant = true;
    commande<{ adresse: string }>('planches.adresse', version === undefined ? { id: p.id } : { id: p.id, rev: version }).then(
      (r) => vivant && setSrc(`${r.adresse}&rev=${version ?? p.rev}${th}`),
      (e: Error) => vivant && setErr(e.message),
    );
    return () => {
      vivant = false;
    };
  }, [p.id, p.rev, th, version]);
  useEffect(() => {
    const ecoute = (e: MessageEvent) => {
      if (!cadre.current || e.source !== cadre.current.contentWindow || e.origin !== 'null') return;
      const m = lireCadre(e.data);
      if (!m) return;
      if ('hauteur' in m) setH(Math.max(120, Math.min(Math.ceil(m.hauteur) + 2, 20000)));
      else if ('fil' in m) surFil?.(m.fil);
      else if (version !== undefined) return; // révision archivée : lecture seule
      else if ('ancre' in m) surAncre(m.ancre);
      else if ('envoyer' in m) maj({ demande: true }); // une demande de plus pendant qu'une autre est affichée ne change rien
      else {
        // Une écriture de la page : le serveur juge, et rend l'état accepté (reposté, la page n'a rien à redessiner).
        // Refusée, la page reçoit l'état du serveur et se redessine dessus.
        const resynchroniser = () => commande<{ etat: unknown }>('planches.etat', { id: p.id }).then((r) => cadre.current?.contentWindow?.postMessage({ etat: r.etat, ecrit: true }, '*'), () => undefined);
        commande<{ etat: unknown }>('planches.ecrire_etat', { id: p.id, ...m.etat }).then(
          (r) => {
            maj({ errEtat: null });
            cadre.current?.contentWindow?.postMessage({ etat: r.etat, ecrit: true }, '*');
          },
          (e: Error) => {
            maj({ errEtat: e.message });
            void resynchroniser();
          },
        );
      }
    };
    addEventListener('message', ecoute);
    return () => removeEventListener('message', ecoute);
  }, [surAncre, surFil, version, p.id, maj]);
  // Premier chargement d'une adresse : l'état est livré, toujours (`{}` et une erreur affichée si la lecture échoue).
  // Un second chargement de la même adresse veut dire que le cadre a navigué : plus d'état. Ce n'est PAS une
  // garantie (la page lit déjà son état, et peut naviguer avant le premier chargement) : l'état d'une planche
  // n'est pas un secret.
  const surChargement = () => {
    montrer();
    if (!src || vus.current.has(src)) return;
    vus.current.add(src);
    commande<{ etat: unknown }>('planches.etat', { id: p.id }).then(
      (r) => poster({ etat: r.etat }),
      (e: Error) => {
        maj({ errEtat: `état illisible : ${e.message}` });
        poster({ etat: {} });
      },
    );
  };
  // Seul ce clic, dans le parent, envoie l'état au maire.
  const confirmer = () => {
    maj({ occupe: true });
    commande('planches.envoyer_etat', { id: p.id })
      .then(() => maj({ errEtat: null, annonce: 'état envoyé au maire' }))
      .catch((e: Error) => maj({ errEtat: e.message }))
      .finally(() => maj({ occupe: false, demande: false }));
  };
  // surlignage, repères du lot et pastilles des fils dans le cadre, renvoyés aussi à chaque (re)chargement ; origine opaque : '*' seul possible
  const rep = useMemo<string[][]>(() => [...reperes(lot), ...fils], [lot, fils]);
  const montrer = () => {
    if (version === undefined) cadre.current?.contentWindow?.postMessage({ selection: ancres, reperes: rep }, '*');
  };
  useEffect(montrer, [ancres, rep, version]);
  return (
    <>
      {src ? (
        <iframe
          ref={cadre}
          src={src}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          title={version === undefined ? `planche : ${p.titre}` : `planche : ${p.titre} (révision ${version}, lecture seule)`}
          style={{ height: `${h}px` }}
          onLoad={surChargement}
        />
      ) : (
        <p className="vide">chargement de la planche…</p>
      )}
      {err ? <p className="down">⚠ {err}</p> : null}
      {demande ? (
        <p className="demande-envoi">
          La planche demande d'envoyer son état au maire
          <button type="button" className="principal" disabled={occupe} onClick={confirmer}>
            Envoyer
          </button>
          <button type="button" disabled={occupe} onClick={() => maj({ demande: false })}>
            Annuler
          </button>
        </p>
      ) : null}
      {errEtat ? <p className="down">⚠ {errEtat}</p> : null}
      <p className="vide" aria-live="polite">
        {annonce}
      </p>
    </>
  );
}

// saisie extensible, comme le panneau du maire
const etendre = (el: HTMLTextAreaElement | null) => {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
};

// Les commentaires en attente, numérotés : ce qui partira, dans l'ordre, tel qu'il est écrit (texte
// brut en nœuds React, jamais du HTML ni du Markdown). « reprendre » ne vaut que sur un brouillon vide.
function ListeLot({ lot, libre, repriseLibre, retirer, reprendre }: { lot: Lot; libre: boolean; repriseLibre: boolean; retirer: (i: number) => void; reprendre: (i: number) => void }) {
  if (!lot.length) return null;
  return (
    <ol className="lot" aria-label="commentaires en attente">
      {lot.map((c, i) => (
        <li key={i}>
          <span className="num">{i + 1}.</span>
          <span className="ancre">{c.ancres.length ? nommer(c.ancres) : 'planche entière'}</span>
          <span className="texte-lot">{c.texte}</span>
          <span className="actions-lot">
            <button type="button" className="ghost" disabled={!libre || !repriseLibre} onClick={() => reprendre(i)} aria-label={`reprendre le commentaire ${i + 1}`}>
              reprendre
            </button>
            <button type="button" className="ghost" disabled={!libre} onClick={() => retirer(i)} aria-label={`retirer le commentaire ${i + 1}`}>
              retirer
            </button>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function BoiteCommentaire({
  p,
  ancres,
  setAncres,
  saisie,
  lot: l,
}: {
  p: { id: string; titre: string };
  ancres: string[];
  setAncres: (f: (s: string[]) => string[]) => void;
  saisie: RefObject<HTMLTextAreaElement | null>;
  lot: LotPlanche;
}) {
  const [texte, setTexte] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [annonce, setAnnonce] = useState('');
  useLayoutEffect(() => etendre(saisie.current), [texte, saisie]);
  const brouillon: Commentaire = { texte, ancres };
  const vide = !texte.trim() && !ancres.length; // H-3 : ni texte ni point
  const partants = l.lot.length + (texte.trim() ? 1 : 0);
  const vider = () => {
    setTexte('');
    setAncres(() => []);
    setErr(null);
  };
  // Le brouillon rejoint le lot ; refusé (bornes), il reste tel quel et la raison s'affiche.
  const ajouter = () => {
    if (busy) return;
    const r = ajouterAuLot(l.lot, brouillon, p.id, p.titre);
    if ('raison' in r) {
      if (r.raison) setErr(r.raison);
      return;
    }
    l.ranger(r.lot);
    vider();
    setAnnonce(`commentaire ${r.lot.length} ajouté au lot`);
    rendreFocus(saisie.current);
  };
  const retirer = (i: number) => {
    if (busy) return;
    l.ranger(retirerDuLot(l.lot, i));
    setAnnonce(`commentaire ${i + 1} retiré du lot`);
  };
  const reprise = (i: number) => {
    const r = busy ? null : reprendre(l.lot, i, vide);
    if (!r) return;
    l.ranger(r.lot);
    setTexte(r.brouillon.texte);
    setAncres(() => r.brouillon.ancres);
    setErr(null);
    setAnnonce(`commentaire ${i + 1} repris dans la saisie`);
    rendreFocus(saisie.current);
  };
  // Tout part en UN message : le lot, plus le brouillon s'il a un texte. Un échec laisse tout intact,
  // sauf « relayé au maire » : le message est parti, le lot aussi (le renvoyer le doublerait).
  const envoyer = () => {
    if (busy) return;
    const cs = aEnvoyer(l.lot, brouillon, p.id, p.titre);
    if (!Array.isArray(cs)) {
      if (cs.raison) setErr(cs.raison);
      return;
    }
    const avecLot = l.lot.length > 0;
    setBusy(true);
    commande('planches.commenter', argsEnvoi(p.id, cs))
      .then(() => {
        l.ranger([]);
        vider();
      })
      .catch((e: Error) => {
        if (avecLot && e.message.startsWith('500 relayé au maire')) {
          l.ranger([]);
          setTexte('');
          setAncres(() => []);
        }
        setErr(e.message);
      })
      .finally(() => setBusy(false));
  };
  // collée en bas de la vue tant qu'un élément est accroché, à sa place sinon
  return (
    <div className={ancres.length ? 'boite collee' : 'boite'}>
      {err ? <p className="down">⚠ {err}</p> : null}
      <ListeLot lot={l.lot} libre={!busy} repriseLibre={vide} retirer={retirer} reprendre={reprise} />
      {l.lot.length > 0 && !l.persistant ? (
        <p className="vide">le lot ne survivra pas au rechargement (stockage du navigateur indisponible)</p>
      ) : null}
      <p className="annonce" aria-live="polite">
        {annonce}
      </p>
      {ancres.length > 0 ? (
        <p className="brouillon-ancre">
          {ancres.length > 1 ? 'points' : 'point'}
          {ancres.map((a) => (
            <span key={a} className="ancre">
              « {a} »
              <button type="button" className="ghost" onClick={() => setAncres((s) => s.filter((x) => x !== a))} aria-label={`retirer le point « ${a} »`}>
                ✕
              </button>
            </span>
          ))}
          <button type="button" className="ghost" onClick={() => setAncres(() => [])}>
            ✕ tout retirer
          </button>
          {ancres.length >= MAX_POINTS ? <span className="vide">{MAX_POINTS} points au plus</span> : null}
        </p>
      ) : null}
      <div className="saisie">
        <textarea
          rows={1}
          ref={saisie}
          value={texte}
          disabled={busy}
          aria-label={`commentaire sur la planche ${p.titre}`}
          placeholder="commentaire au maire (Entrée envoie, Ctrl+Entrée ajoute au lot, Maj+Entrée va à la ligne)"
          onChange={(e) => setTexte(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (e.ctrlKey || e.metaKey) ajouter();
              else if (texte.trim()) envoyer(); // saisie vide : jamais d'envoi par la touche, même avec un lot (le bouton seul l'envoie)
            }
            if (e.key === 'Escape' && ancres.length) {
              e.preventDefault();
              setAncres(() => []);
            }
          }}
        />
        <button type="button" disabled={busy || !texte.trim()} onClick={ajouter}>
          ajouter au lot
        </button>
        <button type="button" className="principal" disabled={busy || !partants} onClick={envoyer}>
          {busy ? 'envoi…' : partants > 1 ? `envoyer (${partants})` : 'envoyer'}
        </button>
      </div>
    </div>
  );
}
