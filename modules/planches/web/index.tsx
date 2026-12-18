// Onglet Planches : la planche ouverte (la plus récente, ou celle du lien) en pleine largeur, puis la
// galerie en cartes (galerie.tsx), le panneau du maire fixé à droite (manifeste). Le cadre isolé et la boîte de commentaire sont dans planche.tsx
// (partagés avec la section « Coin du maire », coin.tsx). Chaque clic dans le cadre ajoute ou
// retire un point de la sélection ; un commentaire part au maire avec tous ses points, ou plusieurs
// d'une traite (le lot de la planche, planche.tsx).
import { useEffect, useMemo, useRef, useState } from 'react';
import { commande, Heure, useSujet, type OngletsModule, type SectionsModule } from '@gc-cockpit/coeur';
import { RE_FIL } from '../commentaire.ts';
import { grouper, pastilles } from '../fils.ts';
import { Coin } from './coin.tsx';
import { FilsPlanche, type MessageVue } from './fils.tsx';
import { Galerie } from './galerie.tsx';
import { BoiteCommentaire, CadrePlanche, useAccroche, useLot } from './planche.tsx';
import './planches.css';

interface Version {
  rev: number;
  ts: number;
  titre: string;
}
interface Planche {
  id: string;
  titre: string;
  cree: number;
  maj: number;
  rev: number;
  fil: MessageVue[];
  resolus?: string[];
  description?: string;
  icone?: string;
  epinglee?: boolean;
  maire?: string;
  maireRetire?: boolean;
}

const vueDuLien = () => decodeURIComponent(location.hash.split('/')[1] || '') || null;
// #planches/ID/FIL : le fil à ouvrir (lien de la pastille d'un fil, au coin du maire)
const filDuLien = () => {
  const f = location.hash.split('/')[2];
  return f && RE_FIL.test(f) ? f : null;
};

// Les révisions archivées de la planche, redemandées à chaque nouvelle révision.
function useVersions(id: string, rev: number): { versions: Version[]; erreur: string | null } {
  const [etat, setEtat] = useState<{ versions: Version[]; erreur: string | null }>({ versions: [], erreur: null });
  useEffect(() => {
    let vivant = true;
    commande<{ versions: Version[] }>('planches.versions', { id }).then(
      (r) => vivant && setEtat({ versions: r.versions, erreur: null }),
      (e: Error) => vivant && setEtat({ versions: [], erreur: e.message }),
    );
    return () => {
      vivant = false;
    };
  }, [id, rev]);
  return etat;
}

// Sélecteur de révision : la courante, puis les archivées. Rien à choisir sans archive.
function Revisions({ p, choix, choisir }: { p: Planche; choix: number | undefined; choisir: (r: number | undefined) => void }) {
  const { versions, erreur } = useVersions(p.id, p.rev);
  if (erreur) return <p className="down">⚠ historique : {erreur}</p>;
  if (!versions.length) return null;
  return (
    <div className="planche-revisions">
      <label>
        révision{' '}
        <select value={choix ?? ''} onChange={(e) => choisir(e.target.value ? Number(e.target.value) : undefined)} aria-label={`révision de la planche ${p.titre}`}>
          <option value="">{p.rev} · courante</option>
          {versions.map((v) => (
            <option key={v.rev} value={v.rev}>
              {v.rev} · {new Date(v.ts * 1000).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · {v.titre}
            </option>
          ))}
        </select>
      </label>
      {choix !== undefined ? (
        <span className="vide">
          {' '}
          <b>Révision {choix}, lecture seule.</b> Les commentaires vont à la révision courante ({p.rev}).{' '}
          <button type="button" className="ghost" onClick={() => choisir(undefined)}>
            revenir à la courante
          </button>
        </span>
      ) : null}
    </div>
  );
}

function Planche({ p, filLien }: { p: Planche; filLien?: string | null }) {
  const { saisie, ancres, setAncres, surAncre } = useAccroche();
  const lot = useLot(p.id);
  const groupes = useMemo(() => grouper(p.fil, p.resolus ?? []), [p.fil, p.resolus]);
  const marques = useMemo(() => pastilles(groupes.fils), [groupes]);
  const [ouvert, setOuvert] = useState<string | null>(filLien ?? null);
  const [lienVu, setLienVu] = useState(filLien);
  if (filLien !== lienVu) {
    setLienVu(filLien); // un nouveau lien de fil (hashchange) ouvre ce fil
    if (filLien) setOuvert(filLien);
  }
  const [choix, setChoix] = useState<number | undefined>();
  return (
    <article className="carte large planche">
      <h2>
        {p.titre}
        <span className="sp vide">
          <span className="mono">{p.id}</span> · publiée <Heure a={p.maj * 1000} />
          {p.rev > 1 ? ` · révision ${p.rev}` : ''}
        </span>
      </h2>
      <Revisions p={p} choix={choix} choisir={setChoix} />
      <CadrePlanche key={choix ?? 'courante'} p={p} ancres={ancres} lot={lot.lot} surAncre={surAncre} version={choix} fils={marques} surFil={setOuvert} />
      <FilsPlanche p={p} general={groupes.general} fils={groupes.fils} ouvert={ouvert} />
      <BoiteCommentaire p={p} ancres={ancres} setAncres={setAncres} saisie={saisie} lot={lot} />
    </article>
  );
}

function Planches() {
  const st = useSujet<{ rev: number; planches: Planche[]; erreur?: string }>('planches.liste');
  const [vue, setVue] = useState(vueDuLien);
  const [filLien, setFilLien] = useState(filDuLien);
  useEffect(() => {
    const h = () => {
      setVue(vueDuLien());
      setFilLien(filDuLien());
    };
    addEventListener('hashchange', h);
    return () => removeEventListener('hashchange', h);
  }, []);
  const ouverte = useRef<HTMLDivElement>(null);
  const premiere = useRef(true);
  useEffect(() => {
    // un clic sur une carte ouvre la planche en tête de page : on l'y amène (pas au premier rendu)
    if (!premiere.current && vue) ouverte.current?.scrollIntoView({ block: 'start' });
    premiere.current = false;
  }, [vue]);
  if (!st) return <p className="vide">lecture des planches…</p>;
  const L = st.planches;
  const choisie = vue ? L.find((p) => p.id === vue) : undefined;
  const recente = L.reduce<Planche | undefined>((a, p) => (!a || p.maj > a.maj ? p : a), undefined); // la liste met les épinglées en tête
  const tete = choisie ?? recente;
  return (
    <section className="planches" aria-label="planches du maire">
      {st.erreur ? <p className="down">⚠ {st.erreur}</p> : null}
      {vue && !choisie ? <p className="down">Planche « {vue} » introuvable : voici la plus récente.</p> : null}
      {choisie && choisie !== recente ? (
        <p className="vide">
          Planche choisie par lien. <a href="#planches">Revenir à la plus récente</a>
        </p>
      ) : null}
      {tete ? (
        <div className="galerie-ouverte" ref={ouverte}>
          <Planche key={tete.id} p={tete} filLien={filLien} />
        </div>
      ) : (
        <div className="carte large">
          <h2>Aucune planche</h2>
          <p className="vide">
            Le maire publie avec <code>planche.ts publier FICHIER.html --titre "…"</code> ; la planche paraît ici sans
            rechargement.
          </p>
        </div>
      )}
      {L.length > 0 ? <Galerie planches={L} ouverte={tete?.id} /> : null}
    </section>
  );
}

export const onglets: OngletsModule = { planches: Planches };
export const sections: SectionsModule = { coin: Coin };
