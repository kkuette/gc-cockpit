// Onglet City : le graphe radial de la city par défaut (graphe-vue.tsx), et la vue en cartes derrière
// une bascule : la city en tuiles, une carte par agent (activité, bead de travail = celui qui
// lui est assigné, contexte, modèle), les beads en cours sans session, les mails regroupés par
// sujet (jamais le corps), les orders de la city (orders.tsx) et les alertes système dans un bloc replié.
import { useEffect, useMemo, useState } from 'react';
import { Heure, useComptesProjet, useFiltreProjet, useSujet, type EtatSource, type OngletsModule, type SectionsModule } from '@gc-cockpit/coeur';
import type { GrapheAgrege } from '../../../serveur/src/protocole.ts';
import { Carte } from './carte.tsx';
import { SectionChaines } from './chaines.tsx';
import type { VueChaines } from './chaines.ts';
import { lignesSession, type SessionVue } from './suivi.ts';
import { SectionLots } from './lots.tsx';
import { GrapheVue } from './graphe-vue.tsx';
import { BlocOrders } from './orders.tsx';
import { construire, type VueGraphe } from './graphe.ts';
import type { VueJournal } from '../suivi.ts';
import './city.css';

interface Groupe {
  subject: string;
  from: string | null;
  to: string | null;
  last: string | null;
  n: number;
  read: boolean;
}
interface Session {
  id: string;
  alias?: string | null;
  template?: string | null;
  projet?: string | null; // #95
  suivi?: VueJournal | null; // ce que la transcription de la session dit de ce qu'elle fait (null : autre fournisseur, introuvable)
  title: string;
  state: string | null;
  activity: string | null;
  active_bead: string | null;
  last_active: string | null;
  context_pct: number | null;
  model: string | null;
}
interface Bead {
  id: string;
  title?: string | null;
  assignee?: string | null;
  updated_at?: string | null;
}
interface VueCity {
  city: string | null;
  uptime_s: number | null;
  agents: { running?: number; total?: number } | null;
  work: { in_progress?: number; ready?: number; open?: number } | null;
  sessions: Session[];
  beads: Bead[];
  etapes?: { id: string; step: string | null; title: string | null; titre_racine: string | null }[];
  mail: Groupe[];
  alertes: Groupe[];
  n_alertes: number;
  dashboard: string;
}

const dur = (s: number | null) =>
  s == null
    ? '—'
    : s < 90
      ? `${Math.round(s)} s`
      : s < 5400
        ? `${Math.round(s / 60)} min`
        : s < 172800
          ? `${Math.floor(s / 3600)} h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`
          : `${Math.round(s / 86400)} j`;

const Quand = ({ t }: { t: string | null | undefined }) => (t ? <Heure a={t} /> : <span className="vide">—</span>);

// Jauge neutre sous ses seuils, ambre puis rouge au-delà.
function Barre({ v, max, warn = 0.75, bad = 0.9 }: { v: number; max: number; warn?: number; bad?: number }) {
  const r = Math.max(0, Math.min(1, v / max));
  return (
    <span className={`barbox${r >= bad ? ' bad' : r >= warn ? ' warn' : ''}`} aria-hidden="true">
      <i style={{ width: `${r * 100}%` }} />
    </span>
  );
}

// Mails de même sujet regroupés par le serveur : une ligne, le nombre, la date du dernier ; lus en gris.
const Mails = ({ lignes }: { lignes: Groupe[] }) => (
  <div className="defile">
    <table className="mails">
      <tbody>
        {lignes.map((m) => (
          <tr key={m.subject}>
            <td className="vide">
              <Quand t={m.last} />
            </td>
            <td className="vide">
              {m.from} → {m.to}
            </td>
            <td className={m.read ? 't vide' : 't'}>
              {m.subject}
              {m.n > 1 ? <span className="badge">×{m.n}</span> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

function Cartes() {
  const brut = useSujet<VueCity>('city.etat');
  const { montre } = useFiltreProjet();
  // #95 : les agents d'un autre projet ne sont ni listés ni comptés ; les tuiles de la city (agents actifs…) restent celles de la city
  const v = useMemo(() => (brut ? { ...brut, sessions: brut.sessions.filter((x) => montre(x.projet)) } : brut), [brut, montre]);
  const source = useSujet<EtatSource[]>('coeur.sources')?.find((s) => s.nom === 'city.etat');
  if (!v) {
    return (
      <div className="cartes">
        <Carte titre="City" source={source}>
          <p className="vide">en attente de la city…</p>
        </Carte>
      </div>
    );
  }
  const w = v.work ?? {};
  const a = v.agents ?? {};
  // Bead de travail d'un agent : celui qui lui est assigné, sinon son bead actif (souvent
  // l'enveloppe de la formule, que la liste des beads écarte).
  const travail = (x: Session): Bead | undefined =>
    v.beads.find((b) => b.assignee && b.assignee === x.id) ??
    (x.active_bead ? (v.beads.find((b) => b.id === x.active_bead) ?? { id: x.active_bead }) : undefined);
  const pris = new Set(v.sessions.map(travail).filter((b): b is Bead => !!b).map((b) => b.id));
  const orphelins = v.beads.filter((b) => !pris.has(b.id));
  return (
    <div className="cartes city">
      <Carte
        titre={`City ${v.city ?? ''}`}
        source={source}
        droite={
          <a href={v.dashboard} target="_blank" rel="noopener noreferrer">
            dashboard de Gas City ↗
          </a>
        }
      >
        <div className="tiles">
          <div className="tile">
            <span className="k">agents actifs</span>
            <b>{a.running ?? '—'}</b>
            <span className="vide"> / {a.total ?? '—'}</span>
          </div>
          <div className="tile">
            <span className="k">beads en cours</span>
            <b>{w.in_progress ?? '—'}</b>
          </div>
          <div className="tile">
            <span className="k">prêts</span>
            <b>{w.ready ?? '—'}</b>
          </div>
          <div className="tile">
            <span className="k">ouverts</span>
            <b>{w.open ?? '—'}</b>
          </div>
          <div className="tile">
            <span className="k">city levée depuis</span>
            <b>{dur(v.uptime_s)}</b>
          </div>
        </div>
      </Carte>
      <Carte titre={`Agents — ${v.sessions.length}`}>
        <div className="agents">
          {v.sessions.map((x) => {
            const actif = x.activity === 'in-turn';
            const b = travail(x);
            return (
              <article key={x.id} className={actif ? 'agent actif' : 'agent'}>
                <header>
                  <b>{x.title}</b>
                  <span className={actif ? 'badge ok' : 'badge'}>
                    <span aria-hidden="true">{actif ? '● ' : '○ '}</span>
                    {actif ? 'au travail' : x.activity || x.state}
                  </span>
                </header>
                <p className="bead">
                  {b ? (
                    <>
                      <span className="mono">{b.id}</span> {b.title ?? ''}
                    </>
                  ) : (
                    <span className="vide">aucun bead</span>
                  )}
                </p>
                <p className="stats">
                  {x.context_pct != null ? (
                    <span>
                      <span className="k">contexte</span> <Barre v={x.context_pct} max={100} />
                      <span className="num">{x.context_pct} %</span>
                    </span>
                  ) : null}
                  <span className="vide">{x.model ?? ''}</span>
                  <span className="vide">
                    vu <Quand t={x.last_active} />
                  </span>
                </p>
              </article>
            );
          })}
        </div>
        {orphelins.length > 0 ? (
          <>
            <h3>beads en cours sans session active</h3>
            <div className="defile">
              <table className="mails">
                <tbody>
                  {orphelins.map((b) => (
                    <tr key={b.id}>
                      <td className="mono">{b.id}</td>
                      <td className="t">{b.title}</td>
                      <td className="vide">
                        <Quand t={b.updated_at} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </Carte>
      <BlocOrders />
      <Carte titre={`Derniers mails — ${v.mail.length} sujets`}>
        <Mails lignes={v.mail} />
      </Carte>
      <Carte titre={`Alertes système — ${v.n_alertes || 0}`}>
        <details className="replie">
          <summary>
            {v.alertes.length} sujets, le dernier <Quand t={v.alertes[0]?.last} /> — escalades et rapports de Gas City
          </summary>
          <Mails lignes={v.alertes} />
        </details>
      </Carte>
    </div>
  );
}

// Une ligne par session active (#40), pour tout le travail — chaînes, orders, maire — avec ce qu'elle porte, son avancement
// et sa ligne « en ce moment ». Lit les sujets `city.etat` (sessions et leur journal) et `city.chaines` (la chaîne que
// chaque session tient) ; sans eux, rien.
export function SessionsActives() {
  const brut = useSujet<VueCity>('city.etat');
  const ch = useSujet<VueChaines>('city.chaines');
  const { montre } = useFiltreProjet();
  const v = useMemo(() => (brut ? { ...brut, sessions: brut.sessions.filter((s) => montre(s.projet)) } : brut), [brut, montre]);
  const [tic, setTic] = useState(() => Date.now());
  useEffect(() => {
    const r = setInterval(() => setTic(Date.now()), 15_000);
    return () => clearInterval(r);
  }, []);
  // l'horloge du serveur, comme la section Chaînes : les âges des journaux sont à son heure
  const now = ch?.now;
  const decal = useMemo(() => (now == null ? 0 : now - Date.now()), [now]); // eslint-disable-line react-hooks/purity
  if (!v) return null;
  const lignes = lignesSession(v.sessions as SessionVue[], ch?.chaines ?? [], v.beads, v.etapes ?? [], tic + decal);
  return (
    <section className="sessions-actives" aria-labelledby="sessions-actives-titre">
      <h3 id="sessions-actives-titre">Sessions actives — {lignes.length}</h3>
      {lignes.length ? (
        <ul>
          {lignes.map((l) => (
            <li key={l.id} className={l.actif ? 'actif' : undefined}>
              <span className="sa-tete">
                <b>{l.nom}</b> <span className="sa-porte">{l.porte}</span>
                {l.barre ? <span className="vide"> · {l.barre}</span> : null}
              </span>
              {l.moment ? (
                <span className="sa-moment vide" title={l.moment}>
                  {l.moment}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="vide">aucune session active</p>
      )}
    </section>
  );
}

type Choix = 'graphe' | 'cartes';
const CLE_CHOIX = 'city.vue';
// Confort par poste, pas un état durable : l'absence ou le refus du stockage ramène au graphe.
const choixGarde = (): Choix => {
  try {
    return localStorage.getItem(CLE_CHOIX) === 'cartes' ? 'cartes' : 'graphe';
  } catch {
    return 'graphe';
  }
};

function City() {
  const [choix, setChoix] = useState<Choix>(choixGarde);
  const [actifs, setActifs] = useState(false);
  const v = useSujet<VueGraphe>('city.etat');
  const contributions = useSujet<GrapheAgrege>('coeur.graphe');
  const source = useSujet<EtatSource[]>('coeur.sources')?.find((s) => s.nom === 'city.etat');
  // #95 : le filtre de projet. Le maire (session de la city sans rig) reste au graphe, qui s'ordonne autour de lui.
  const { montre } = useFiltreProjet();
  const projets = useMemo(() => (v?.sessions ?? []).map((s) => s.projet), [v]);
  useComptesProjet('city.agents', projets);
  const filtre = useMemo(
    () => (v ? { ...v, sessions: v.sessions.filter((s) => (s.rig === null && s.template === 'mayor') || montre(s.projet)), rigs: v.rigs?.filter((r) => montre(r.projet)) } : v),
    [v, montre],
  );
  const graphe = useMemo(() => (filtre ? construire(filtre, contributions, { actifsSeulement: actifs }) : null), [filtre, contributions, actifs]);
  const choisir = (c: Choix) => {
    setChoix(c);
    try {
      localStorage.setItem(CLE_CHOIX, c);
    } catch {
      /* stockage indisponible : le choix vaut pour cette page seulement */
    }
  };
  return (
    <div className="city-vue">
      <div className="gv-barre" role="toolbar" aria-label="Vue de la city">
        <span className="gv-bascule" role="group" aria-label="Vue">
          {(['graphe', 'cartes'] as const).map((c) => (
            <button key={c} type="button" aria-pressed={choix === c} onClick={() => choisir(c)}>
              {c === 'graphe' ? 'Graphe' : 'Cartes'}
            </button>
          ))}
        </span>
        {choix === 'graphe' ? (
          <>
            <label>
              <input type="checkbox" checked={actifs} onChange={(e) => setActifs(e.target.checked)} /> actifs seulement
            </label>
            <span className="vide gv-source">
              {source?.a ? (
                <>
                  données <Heure a={source.a} />
                  {source.rafraichit ? ' · en rafraîchissement' : ''}
                </>
              ) : null}
              {source && source.etat !== 'ok' && source.erreur ? <span className="down"> ⚠ source injoignable : {source.erreur}</span> : null}
            </span>
          </>
        ) : null}
      </div>
      <SessionsActives />
      {choix === 'cartes' ? <Cartes /> : graphe ? <GrapheVue graphe={graphe} /> : <p className="vide">en attente de la city…</p>}
    </div>
  );
}

export const onglets: OngletsModule = { city: City };
// Sections « Chaînes » et « Lots », rendues par la coque sous l'onglet Aujourd'hui (manifeste : sections).
export const sections: SectionsModule = { chaines: SectionChaines, lots: SectionLots };
