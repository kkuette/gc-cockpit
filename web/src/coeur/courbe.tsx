// Courbe à plusieurs séries, avec IC en bande (`bas`, `haut`) : toute la largeur de sa
// carte, trois repères d'ordonnée, réticule et infobulle au survol ou aux flèches du clavier.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Vide } from './widgets.tsx';

export interface Point {
  x: number;
  y: number;
  bas?: number;
  haut?: number;
}
export interface Serie {
  nom: string;
  points: Point[];
}

const H = 220;
const M = { g: 48, d: 12, h: 10, b: 26 };
const COULEURS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)'];
const f = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 2 });

function estSeries(v: unknown): v is Serie[] {
  return Array.isArray(v) && v.every((s) => s && typeof s === 'object' && Array.isArray((s as Serie).points));
}

export function Courbe({ series, noms }: { series: unknown; noms?: string[] }) {
  const boite = useRef<HTMLDivElement>(null);
  const [l, setL] = useState(600);
  const [i, setI] = useState<number | null>(null);
  useEffect(() => {
    const el = boite.current;
    if (!el) return;
    const o = new ResizeObserver(([e]) => setL(Math.max(200, e.contentRect.width)));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  // le conteneur est toujours rendu : l'observateur de taille s'y accroche dès le montage
  const ss = estSeries(series) ? series.filter((s) => !noms || noms.includes(s.nom)).slice(0, 8) : [];
  const tous = ss.flatMap((s) => s.points);
  if (!tous.length) {
    return (
      <div className="courbe" ref={boite}>
        <Vide />
      </div>
    );
  }
  const xs = [...new Set(tous.map((p) => p.x))].sort((a, b) => a - b);
  const ys = tous.flatMap((p) => [p.y, p.bas ?? p.y, p.haut ?? p.y]);
  let [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  if (y0 === y1) [y0, y1] = [y0 - 1, y1 + 1];
  const [x0, x1] = [xs[0], xs[xs.length - 1] === xs[0] ? xs[0] + 1 : xs[xs.length - 1]];
  const X = (x: number) => M.g + ((x - x0) / (x1 - x0)) * (l - M.g - M.d);
  const Y = (y: number) => M.h + (1 - (y - y0) / (y1 - y0)) * (H - M.h - M.b);
  const temps = x0 > 1e12;
  const ex = (x: number) => (temps ? new Date(x).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : f(x));
  const ligne = (ps: Point[]) => ps.map((p, k) => `${k ? 'L' : 'M'}${X(p.x)},${Y(p.y)}`).join('');
  const bande = (ps: Point[]) => {
    const b = ps.filter((p) => p.bas !== undefined && p.haut !== undefined);
    if (b.length < 2) return '';
    return `${b.map((p, k) => `${k ? 'L' : 'M'}${X(p.x)},${Y(p.haut as number)}`).join('')}${[...b]
      .reverse()
      .map((p) => `L${X(p.x)},${Y(p.bas as number)}`)
      .join('')}Z`;
  };
  const xi = i === null ? null : xs[Math.min(i, xs.length - 1)];
  const survol = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = x0 + ((e.clientX - r.left - M.g) / (l - M.g - M.d)) * (x1 - x0);
    let k = 0;
    for (let j = 1; j < xs.length; j++) if (Math.abs(xs[j] - x) < Math.abs(xs[k] - x)) k = j;
    setI(k);
  };
  const clavier = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') setI((v) => Math.max(0, (v ?? xs.length) - 1));
    else if (e.key === 'ArrowRight') setI((v) => Math.min(xs.length - 1, (v ?? -1) + 1));
    else if (e.key === 'Escape') setI(null);
  };
  return (
    <div className="courbe" ref={boite}>
      <svg
        width={l}
        height={H}
        role="img"
        aria-label={`courbe : ${ss.map((s) => s.nom).join(', ')}`}
        tabIndex={0}
        onPointerMove={survol}
        onPointerLeave={() => setI(null)}
        onKeyDown={clavier}
        onBlur={() => setI(null)}
      >
        {[y0, (y0 + y1) / 2, y1].map((y) => (
          <g key={y}>
            <line className="grille" x1={M.g} x2={l - M.d} y1={Y(y)} y2={Y(y)} />
            <text className="repere" x={M.g - 6} y={Y(y) + 4} textAnchor="end">
              {f(y)}
            </text>
          </g>
        ))}
        <text className="repere" x={M.g} y={H - 6}>
          {ex(x0)}
        </text>
        <text className="repere" x={l - M.d} y={H - 6} textAnchor="end">
          {ex(x1)}
        </text>
        {ss.map((s, k) => (
          <g key={s.nom}>
            <path d={bande(s.points)} fill={COULEURS[k % 4]} opacity={0.18} />
            <path d={ligne(s.points)} fill="none" stroke={COULEURS[k % 4]} strokeWidth={2} strokeDasharray={k >= 4 ? '5 3' : undefined} />
          </g>
        ))}
        {xi !== null ? <line className="reticule" x1={X(xi)} x2={X(xi)} y1={M.h} y2={H - M.b} /> : null}
      </svg>
      {ss.length > 1 ? (
        <ul className="legende">
          {ss.map((s, k) => (
            <li key={s.nom}>
              <span className="trait" style={{ background: COULEURS[k % 4] }} /> {s.nom}
            </li>
          ))}
        </ul>
      ) : null}
      {xi !== null ? (
        <div className="infobulle" role="status">
          <strong>{ex(xi)}</strong>
          {ss.map((s) => {
            const p = s.points.find((q) => q.x === xi);
            return p ? (
              <div key={s.nom}>
                {s.nom} : {f(p.y)}
                {p.bas !== undefined && p.haut !== undefined ? ` [${f(p.bas)} ; ${f(p.haut)}]` : ''}
              </div>
            ) : null;
          })}
        </div>
      ) : null}
    </div>
  );
}
