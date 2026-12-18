// Rendu du graphe de la city : un <svg> en React, sans bibliothèque. Les positions viennent de `placer`
// (identifiants et appartenance seulement), les nœuds de `construire` ; ici on ne fait que dessiner.
// Tout texte venu de Gas City est rendu en nœuds React. L'état se lit par la couleur ET par la forme
// ET par un libellé ; la pulsation du contour d'un agent qui travaille cesse sous prefers-reduced-motion.
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Heure } from '@gc-cockpit/coeur';
import { nomCourt, TAILLES, tronquer } from './disposition.ts';
import type { Genre, Graphe, Noeud } from './graphe.ts';
import { genreDe, placer } from './placer.ts';

const NOM_GENRE: Record<Genre, string> = { centre: 'centre', secteur: 'secteur', rig: 'rig', agent: 'agent', bead: 'bead', contribue: 'contribution' };
const CLES_SURVOL: [string, string][] = [
  ['modele', 'modèle'],
  ['etape', 'étape'],
  ['derniere_activite', 'dernière activité'],
  ['detail', 'détail'],
];
const NB_CAR_PASTILLE = 15; // caractères d'une pastille de 96 px à 10,5 px de police

// Disque d'état de chaque genre : centre et rayon, dans la boîte du genre.
const DISQUE: Partial<Record<Genre, { cx: number; cy: number; r: number }>> = {
  centre: { cx: 0, cy: -10, r: 20 },
  agent: { cx: 0, cy: -12, r: 8 },
  contribue: { cx: -40, cy: 0, r: 4 },
};

function Disque({ n }: { n: Noeud }) {
  const d = DISQUE[n.genre];
  if (!d || (!n.forme && n.genre !== 'centre')) return null; // un centre neutre garde son disque
  return (
    <>
      {n.forme === 'plein-pulse' ? <circle className="gv-pulse" cx={d.cx} cy={d.cy} r={d.r} /> : null}
      <circle className="gv-forme" cx={d.cx} cy={d.cy} r={d.r} />
      {n.forme === 'plein-marque' ? <circle className="gv-marque" cx={d.cx} cy={d.cy} r={Math.max(2, d.r / 3)} /> : null}
    </>
  );
}

// Libellé tronqué à l'ellipse (le texte complet reste dans l'étiquette accessible, la bulle et le panneau).
function Texte({ n }: { n: Noeud }) {
  const g = n.genre;
  if (g === 'bead' || g === 'contribue') {
    const place = NB_CAR_PASTILLE - (g === 'contribue' && n.forme ? 3 : 0);
    const tk = n.ticket ? ` ${n.ticket}` : '';
    return (
      <text className="gv-nom" x={g === 'contribue' && n.forme ? -32 : 0} y={4} textAnchor={g === 'contribue' && n.forme ? 'start' : 'middle'}>
        {tronquer(n.libelle, Math.max(4, place - tk.length))}
        {tk ? <tspan className="gv-ticket">{tk}</tspan> : null}
      </text>
    );
  }
  const { y, etatY } = g === 'centre' ? { y: 22, etatY: 31 } : g === 'agent' ? { y: 7, etatY: 18 } : { y: -1, etatY: 13 };
  return (
    <>
      <text className="gv-nom" x={0} y={y} textAnchor="middle">
        {tronquer(g === 'agent' ? nomCourt(n.libelle) : n.libelle, 10)}
      </text>
      {n.libelleEtat ? (
        <text className="gv-etat" x={0} y={etatY} textAnchor="middle">
          {n.libelleEtat}
        </text>
      ) : null}
    </>
  );
}

function Forme({ n }: { n: Noeud }) {
  const { l, h } = TAILLES[genreDe(n.id)];
  if (n.genre === 'rig' || n.genre === 'secteur') return <rect className="gv-forme-rig" x={-l / 2} y={-h / 2} width={l} height={h} rx={8} />;
  if (n.genre === 'bead' || n.genre === 'contribue') return <rect className="gv-pastille" x={-l / 2} y={-h / 2} width={l} height={h} rx={h / 2} />;
  return null;
}

const etiquette = (n: Noeud) => `${n.libelle}${n.ticket ? ` ${n.ticket}` : ''}, ${NOM_GENRE[n.genre]}${n.libelleEtat ? `, ${n.libelleEtat}` : ''}`;

function Panneau({ n, fermer }: { n: Noeud; fermer: () => void }) {
  const p = n.panneau;
  const lignes: [string, ReactNode][] = [];
  if (p.bead) lignes.push(['bead', <><span className="mono">{p.bead.id}</span> {p.bead.titre}</>]);
  if (p.ticket) lignes.push(['ticket', p.ticket]);
  if (p.workflow) {
    lignes.push(['workflow', [p.workflow.formule, p.workflow.etape].filter(Boolean).join(' › ')]);
    if (p.workflow.racine) lignes.push(['racine', p.workflow.racine]);
  }
  for (const [cle, nom] of CLES_SURVOL) if (n.survol[cle]) lignes.push([nom, cle === 'derniere_activite' ? <Heure a={n.survol[cle]} /> : n.survol[cle]]);
  return (
    <aside className="gv-panneau" aria-label={`Détail de ${n.libelle}`}>
      <header>
        <b>{n.libelle}</b>
        <button type="button" onClick={fermer} aria-label="Fermer le panneau">
          ✕ <span className="vide">Échap</span>
        </button>
      </header>
      <p className="vide">
        {NOM_GENRE[n.genre]}
        {n.libelleEtat ? ` · ${n.libelleEtat}` : ''}
      </p>
      <dl>
        {lignes.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {p.mails && p.mails.length > 0 ? (
        <>
          <h3>derniers mails</h3>
          <ul className="gv-mails">
            {p.mails.map((m) => (
              <li key={m.sujet}>
                <span className="t">{m.sujet}</span>
                {m.n > 1 ? <span className="badge">×{m.n}</span> : null}
                <span className="vide">
                  {' '}
                  {m.de} → {m.a}
                  {m.dernier ? (
                    <>
                      {' · '}
                      <Heure a={m.dernier} />
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </aside>
  );
}

export function GrapheVue({ graphe }: { graphe: Graphe }) {
  // Les positions ne dépendent que de la structure : on ne les recalcule que si elle change.
  const cle = graphe.structure.map((s) => `${s.id}>${s.parent ?? ''}`).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `cle` est la structure sérialisée
  const { positions, viewBox: vb } = useMemo(() => placer(graphe.structure), [cle]);
  const [selection, setSelection] = useState<string | null>(null);
  const [bulle, setBulle] = useState<{ id: string; x: number; y: number } | null>(null);
  const defile = useRef<HTMLDivElement>(null);
  const noeuds = useRef(new Map<string, SVGGElement>());

  const parId = new Map(graphe.noeuds.map((n) => [n.id, n]));
  const choisi = selection ? parId.get(selection) : undefined;
  const survole = bulle ? parId.get(bulle.id) : undefined;

  const poser = (e: { currentTarget: SVGGElement }, id: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    const c = defile.current;
    if (!c) return;
    const b = c.getBoundingClientRect();
    setBulle({ id, x: r.left - b.left + c.scrollLeft + r.width / 2, y: r.bottom - b.top + c.scrollTop + 6 });
  };
  const fermer = () => {
    if (selection) noeuds.current.get(selection)?.focus();
    setSelection(null);
  };
  const touche = (e: KeyboardEvent<SVGGElement>, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelection(selection === id ? null : id);
    }
  };

  const hierarchie = graphe.noeuds.filter((n) => n.genre === 'rig' || n.genre === 'secteur' || n.genre === 'agent');
  const trait = (de: string, vers: string, classe: string) => {
    const a = positions[de];
    const b = positions[vers];
    return a && b ? <line key={`${de}>${vers}`} className={classe} x1={a.x} y1={a.y} x2={b.x} y2={b.y} /> : null;
  };
  const larg = Math.round(vb.largeur);

  return (
    <div
      className="gv"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && selection) {
          e.stopPropagation();
          fermer();
        }
      }}
    >
      <div className="gv-defile" ref={defile}>
        <svg
          className="gv-svg"
          viewBox={`${vb.x} ${vb.y} ${vb.largeur} ${vb.hauteur}`}
          style={{ minWidth: Math.min(larg, 1100), maxWidth: Math.round(larg * 1.4) }}
          role="group"
          aria-label="Graphe de la city"
        >
          {hierarchie.map((n) => trait(n.parent ?? 'centre', n.id, 'gv-hier'))}
          {graphe.liens.map((l) => trait(l.de, l.vers, l.style === 'trait' ? 'gv-lien' : 'gv-lien gv-pointille'))}
          {graphe.noeuds.map((n) => {
            const p = positions[n.id];
            if (!p) return null;
            const t = TAILLES[genreDe(n.id)];
            return (
              <g
                key={n.id}
                ref={(el) => {
                  if (el) noeuds.current.set(n.id, el);
                  else noeuds.current.delete(n.id);
                }}
                className={`gv-n gv-${n.genre}${n.etat ? ` gv-${n.etat}` : ''}${selection === n.id ? ' gv-choisi' : ''}`}
                style={{ transform: `translate(${p.x}px, ${p.y}px)` }}
                role="button"
                tabIndex={0}
                aria-label={etiquette(n)}
                aria-pressed={selection === n.id}
                onClick={() => setSelection(selection === n.id ? null : n.id)}
                onKeyDown={(e) => touche(e, n.id)}
                onMouseEnter={(e) => poser(e, n.id)}
                onMouseLeave={() => setBulle(null)}
                onFocus={(e) => poser(e, n.id)}
                onBlur={() => setBulle(null)}
              >
                <rect className="gv-boite" x={-t.l / 2} y={-t.h / 2} width={t.l} height={t.h} rx={8} />
                <Forme n={n} />
                <Disque n={n} />
                <Texte n={n} />
              </g>
            );
          })}
        </svg>
        {bulle && survole ? (
          <div className="gv-bulle" role="tooltip" style={{ left: bulle.x, top: bulle.y }}>
            <b>
              {survole.libelle}
              {survole.ticket ? ` ${survole.ticket}` : ''}
            </b>
            <span className="vide">
              {NOM_GENRE[survole.genre]}
              {survole.libelleEtat ? ` · ${survole.libelleEtat}` : ''}
            </span>
            {CLES_SURVOL.filter(([k]) => survole.survol[k]).map(([k, nom]) => (
              <span key={k}>
                <span className="k">{nom}</span> {k === 'derniere_activite' ? <Heure a={survole.survol[k]} /> : survole.survol[k]}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      {choisi ? <Panneau n={choisi} fermer={fermer} /> : null}
    </div>
  );
}
