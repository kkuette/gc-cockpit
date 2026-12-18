// Widgets du cœur : couleurs et tailles prises dans les jetons de theme.css, jamais en dur.
import type { ReactNode } from 'react';
import type { EtatSource } from '../../../serveur/src/protocole.ts';
import { extraire } from './etat-bus.ts';
import { heureDe, SIGNE } from '../pouls.ts';

export function Carte({ titre, large, children }: { titre: string; large?: boolean; children?: ReactNode }) {
  return (
    <section className={large ? 'carte large' : 'carte'}>
      <h2>{titre}</h2>
      <div className="carte-corps">{children}</div>
    </section>
  );
}

export function Vide({ children = 'en attente de données…' }: { children?: ReactNode }) {
  return <p className="vide">{children}</p>;
}

const nombre = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) : String(v));

export function Chiffre({ valeur, unite }: { valeur: unknown; unite?: string }) {
  if (valeur === undefined || valeur === null) return <Vide />;
  return (
    <p className="chiffre">
      {nombre(valeur)}
      {unite ? <span className="unite"> {unite}</span> : null}
    </p>
  );
}

export function Tableau({ lignes, colonnes }: { lignes: unknown; colonnes: { cle: string; titre: string }[] }) {
  if (!Array.isArray(lignes)) return <Vide />;
  if (!lignes.length) return <Vide>aucune ligne</Vide>;
  return (
    <div className="defile">
      <table className="tableau">
        <thead>
          <tr>
            {colonnes.map((c) => (
              <th key={c.cle}>{c.titre}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => (
            <tr key={i}>
              {colonnes.map((c) => {
                const v = extraire(l, c.cle);
                return <td key={c.cle}>{v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : nombre(v)}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Heure({ a }: { a: number | string }) {
  const d = new Date(a);
  if (Number.isNaN(d.getTime())) return <span>{String(a)}</span>;
  return <time dateTime={d.toISOString()} title={d.toLocaleString('fr-FR')}>{depuis(d.getTime())}</time>;
}

export function depuis(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 5) return 'à l’instant';
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86_400) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86_400)} j`;
}

// Frise : événements {a, titre}, du plus récent au plus ancien, 50 au plus.
export function Frise({ items }: { items: unknown }) {
  if (!Array.isArray(items)) return <Vide />;
  const evs = items
    .filter((x): x is { a: number | string; titre: string } => !!x && typeof x === 'object' && 'a' in x && 'titre' in x)
    .map((x) => ({ ...x, t: new Date(x.a).getTime() }))
    .sort((a, b) => b.t - a.t)
    .slice(0, 50);
  if (!evs.length) return <Vide>rien pour l’instant</Vide>;
  return (
    <ol className="frise defile">
      {evs.map((e, i) => (
        <li key={i}>
          <Heure a={e.a} /> <span>{String(e.titre)}</span>
        </li>
      ))}
    </ol>
  );
}

const SENS: Record<EtatSource['etat'], string> = { ok: 'à jour', erreur: 'en erreur, dernières données gardées', jamais: 'jamais répondu' };

export function Pastille({ source }: { source: EtatSource }) {
  // #111 : « en rafraîchissement » (reprise du regard, lecture pas encore revenue) : dit en mots, jamais par la seule couleur.
  const sens = source.rafraichit ? `en rafraîchissement${source.a ? `, données de ${heureDe(source.a)}` : ''}` : SENS[source.etat];
  const titre = [sens, source.a ? `dernière réponse : ${new Date(source.a).toLocaleString('fr-FR')}` : '', source.erreur ?? '']
    .filter(Boolean)
    .join(' — ');
  return (
    <span className={`pastille ${source.etat}`} title={titre} role="status">
      <span aria-hidden="true">{SIGNE[source.etat]}</span> {source.libelle}
      {source.rafraichit ? ' · en rafraîchissement' : ''}
    </span>
  );
}
