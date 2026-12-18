// Onglets Aujourd'hui et Contrôle de source (id `tickets`), portés du cockpit d'origine : mêmes
// cartes, mêmes règles, plusieurs forges. La vue arrive poussée par le cœur (`tickets.donnees`) ;
// l'état de `tickets.vue` dit le pire état des sources, celui de `tickets.<nom>` l'état de chacune :
// une forge en panne garde ses dernières données, sa puce le dit, la carte seulement si toutes le sont.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useState, type ReactNode } from 'react';
import { useComptesProjet, useFiltreProjet, useProjets, useSujet, type EtatSource, type OngletsModule } from '@gc-cockpit/coeur';
import { forgeEffective, projetsAujourdhui, projetsControle, TOUS, vueFiltree, type VueFiltree } from './filtre.ts';
import './tickets.css';

type J = any;

// Date relative (« il y a 3 h »), la date absolue au survol. t : ISO ou ms depuis l'epoch.
const toMs = (t: number | string) => (typeof t === 'number' ? t : Date.parse(t));
const rel = (t: number | string) => {
  const s = (Date.now() - toMs(t)) / 1000;
  return s < 60
    ? `il y a ${Math.max(0, Math.round(s))} s`
    : s < 5400
      ? `il y a ${Math.round(s / 60)} min`
      : s < 172800
        ? `il y a ${Math.round(s / 3600)} h`
        : `il y a ${Math.round(s / 86400)} j`;
};
function Ago({ t }: { t: number | string | null | undefined }) {
  if (t == null || t === '' || Number.isNaN(toMs(t))) return <span className="dim">—</span>;
  const d = new Date(toMs(t));
  return (
    <time dateTime={d.toISOString()} title={d.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'medium' })}>
      {rel(t)}
    </time>
  );
}
const jj = (d: number) => (d === 0 ? "aujourd'hui" : d > 0 ? `J+${d}` : `J${d}`);
const lien = (url: string, texte: ReactNode) => (
  <a href={url} target="_blank" rel="noopener noreferrer">
    {texte}
  </a>
);

// ── carte et état de la source ──────────────────────────────────────────────────

interface Src {
  ok: boolean;
  ts?: number; // ms, relevé bon
  error?: string;
  data?: J;
}
function useVue(): Src | undefined {
  const data = useSujet<J>('tickets.donnees');
  const etat = useSujet<EtatSource[]>('coeur.sources')?.find((s) => s.nom === 'tickets.vue');
  if (!etat && data === undefined) return undefined;
  return { ok: !etat || etat.etat === 'ok', ts: data?.releve, error: etat?.erreur, data };
}
// États `tickets.<nom>` des forges que la vue connaît.
function useForges(v: J): Record<string, EtatSource | undefined> {
  const etats = useSujet<EtatSource[]>('coeur.sources');
  return Object.fromEntries((v?.sources ?? []).map((s: J) => [s.nom, etats?.find((e) => e.nom === `tickets.${s.nom}`)]));
}

// La vue de la page pour le filtre de projet du cœur : sans rangée (`actif` faux), la vue fusionnée. Les comptes du filtre sont
// déclarés par chaque onglet (`useComptesProjet`), avant ce que l'onglet montre.
function useVueFiltree(v: J, valeurs: (donnees: J) => unknown[], contributeur: string): VueFiltree | undefined {
  const projets = useProjets(), f = useFiltreProjet();
  const choix = f.actif ? f.choix : TOUS;
  const comptes = useMemo(() => (v ? valeurs(v) : []), [v, valeurs]);
  useComptesProjet(contributeur, comptes);
  return useMemo(() => (v ? vueFiltree(v, choix, projets) : undefined), [v, choix, projets]);
}

// Forge choisie (puce), retenue par navigateur : le stockage peut manquer ou lever, la page marche sans.
const CLE_FORGE = 'gc-cockpit.tickets.forge';
const forgeRetenue = () => {
  try {
    return localStorage.getItem(CLE_FORGE) ?? '';
  } catch {
    return '';
  }
};
const retenir = (nom: string) => {
  try {
    localStorage.setItem(CLE_FORGE, nom);
  } catch {
    /* pas de stockage : le choix ne survit pas au rechargement */
  }
};
// Badge de forge (libellé de la source). Sur Aujourd'hui, seulement s'il y a plus d'une source.
const BadgeForge = ({ libelle }: { libelle?: string }) => (libelle ? <span className="badge-forge">{libelle}</span> : null);
const libelles = (v: J): Record<string, string> => Object.fromEntries((v.sources as J[]).map((s) => [s.nom, s.libelle]));

// En-tête commun : l'âge des données, et la panne en clair si le dernier relevé a échoué.
function Card({ title, src, wide, half, health, right, children }: {
  title: string; src?: Src; wide?: boolean; half?: boolean; health?: string; right?: ReactNode; children?: ReactNode;
}) {
  const down = src && !src.ok && src.error;
  const cls = 'card' + (wide ? ' wide' : half ? ' half' : '') + (down ? ' s-warn' : health ? ` s-${health}` : '');
  return (
    <section className={cls}>
      <h2>
        {title}
        <span className="sp">
          {right}
          {src?.ts ? <span className="dim"> · données <Ago t={src.ts} /></span> : ''}
        </span>
      </h2>
      {down && <p className="down">⚠ source injoignable : {src.error}{src.data ? ' — dernières données bonnes affichées' : ''}</p>}
      {children}
    </section>
  );
}

// ── Aujourd'hui ─────────────────────────────────────────────────────────────────

function Frise({ jalons }: { jalons: J[] }) {
  if (!jalons.length) return null;
  const t0 = Date.now(), last = Date.parse(jalons[jalons.length - 1].due); // eslint-disable-line react-hooks/purity
  const span = Math.max(last - t0, 7 * 86400e3) * 1.08;
  const x = (d: string) => Math.max(0, Math.min(100, 3 + (94 * (Date.parse(d) - t0)) / span));
  return (
    <div className="frise-jalons">
      <span className="now" style={{ left: '3%' }} title="maintenant" />
      {jalons.map((j, k) => (
        <span key={k} className={'j' + (j.user ? ' user' : '')} style={{ left: `${x(j.due)}%` }} title={`${j.titre} — ${j.n} tickets, ${j.user} sur toi`}>
          {j.due.slice(5)}
          <i style={{ height: `${12 + 6 * Math.min(j.n, 6)}px` }} />
        </span>
      ))}
    </div>
  );
}

const IssueRows = ({ rows, col, forges }: { rows: J[]; col: (i: J) => ReactNode; forges?: Record<string, string> }) => (
  <div className="scroll">
    <table>
      <tbody>
        {rows.map((i) => (
          <tr key={`${i.source}:${i.ref}`}>
            <td>{col(i)}</td>
            <td><BadgeForge libelle={forges?.[i.source]} />{lien(i.url, i.ref)}</td>
            <td className="t">{i.title}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const urgence = (i: J): string => [i.due, i.defaut].filter(Boolean).sort()[0] || '9999'; // comme regles.ts
const jours = (d: string, today: string) => Math.round((Date.parse(d) - Date.parse(today)) / 86400e3);
const genre = (i: J) =>
  i.engageante ? <span className="badge warn">engageante</span> : i.defaut ? <span className="badge">défaut {i.defaut.slice(5)}</span> : <span className="badge">{i.statut}</span>;
const enAttente = (titre: string, src: Src | undefined) => (
  <div className="tk">
    <Card title={titre} src={src}>
      <p className="dim">en attente de la source de tickets…</p>
    </Card>
  </div>
);

function Aujourdhui() {
  const g = useVue(), donnees = g?.data;
  const filtree = useVueFiltree(donnees, projetsAujourdhui, 'tickets.aujourdhui');
  const v = filtree?.revue;
  if (!v) return enAttente("Aujourd'hui", g);
  const quand = (i: J) => {
    const d = urgence(i);
    if (d === '9999') return <span className="num dim">parking</span>;
    const n = jours(d, v.today);
    return <span className={'num ' + (n < 0 ? 'bad' : n <= 3 ? 'warn' : 'dim')} title={d}>{jj(n)}</span>;
  };
  const top: J[] = v.a_faire, reste: J[] = v.reste;
  const forges = v.sources.length > 1 ? libelles(v) : undefined; // badge de forge seulement avec plusieurs sources
  const parJalon: Record<string, J[]> = {};
  for (const i of reste) (parJalon[i.due ? i.due + '\u0000' + i.jalon : '￿'] ||= []).push(i);
  const prochain = v.jalons.find((j: J) => j.j >= 0) || v.jalons[0];
  const engag = v.user.filter((i: J) => i.engageante).length;
  return (
    <div className="tk">
      <Card title="Aujourd'hui" src={g} wide right={<span className="dim">{v.parking} au parking</span>}>
        <div className="tiles">
          <div className="tile"><span className="k">tickets ouverts</span><b>{v.n_open}</b></div>
          <div className="tile"><span className="k">sur toi</span><b>{v.user.length}</b></div>
          <div className={'tile' + (engag ? ' alerte' : '')}>
            <span className="k">décisions engageantes</span><b>{engag}</b>
            {engag ? <span className="k"> ! sans défaut</span> : ''}
          </div>
          <div className="tile"><span className="k">défauts sous {v.horizon} j</span><b>{v.defauts.length}</b></div>
          <div className="tile"><span className="k">en vol</span><b>{v.en_vol.length}</b></div>
          {prochain && (
            <div className="tile">
              <span className="k">prochain jalon</span><b>{jj(prochain.j)}</b>
              <span className="k spk" title={prochain.titre}>{prochain.due} · {prochain.n} tickets</span>
            </div>
          )}
        </div>
        <Frise jalons={v.jalons} />
      </Card>
      <Card title="À faire d'abord" src={g} half health={top.some((i) => i.engageante || urgence(i) < v.today) ? 'warn' : ''}>
        <p className="note">Les {top.length} plus urgents de ta file et des défauts qui vont tomber : échéance la plus proche d'abord.</p>
        <table className="top">
          <tbody>
            {top.map((i, k) => (
              <tr key={`${i.source}:${i.ref}`}>
                <td className="rang num">{k + 1}</td>
                <td>{quand(i)}</td>
                <td>{genre(i)}</td>
                <td><BadgeForge libelle={forges?.[i.source]} />{lien(i.url, i.ref)}</td>
                <td className="t">{i.title}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title={`Le reste, par jalon — ${reste.length}`} src={g} half>
        <p className="note">Ta file, les défauts et les tickets en vol, hors des cinq ci-contre.</p>
        {Object.keys(parJalon).sort().map((k) => {
          const rows = parJalon[k], j = rows[0];
          return (
            <details className="jalon" key={k}>
              <summary>
                <span className="num">{j.due ? j.due : 'parking'}</span>
                {j.due ? <span className="dim"> {jj(jours(j.due, v.today))}</span> : ''}
                {j.jalon ? ' · ' + j.jalon.replace(/^\d{4}-\d\d-\d\d\s*·\s*/, '') : ''} <span className="badge">{rows.length}</span>
              </summary>
              <IssueRows rows={rows} forges={forges} col={(i) => <>{genre(i)} <span className="dim">{i.owners.join(', ')}</span></>} />
            </details>
          );
        })}
      </Card>
    </div>
  );
}

// ── Contrôle de source ──────────────────────────────────────────────────────────

// Puce d'une forge : « <libellé> · N ». En avertissement si le dernier relevé a échoué, est en
// retard ou suspendu ; l'info-bulle dit pourquoi et depuis quand.
function infoPuce(s: J, erreur: string | undefined, n: number): string {
  const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const morceaux = [`${s.libelle} : ${n} ouvert${n > 1 ? 's' : ''}`];
  if (s.limite) morceaux.push(`suspendue jusqu'à ${hhmm(s.limite)} (limite de débit)`);
  if (erreur) morceaux.push(`erreur : ${erreur}`);
  else if (s.ancien && !s.limite) morceaux.push('relevé en retard');
  if (s.tronque) morceaux.push('liste tronquée');
  morceaux.push(s.releve ? `relevé ${rel(s.releve)}` : 'jamais relevée');
  return morceaux.join(' · ');
}

// Carte de chaleur statut × dépôt (une ligne par `<source>:<dépôt>`), liste des éléments ouverts
// (tickets, MR, PR) et activité des 24 h. La puce de forge filtre les trois ; chaque case de la
// carte ouvre la liste filtrée chez la forge de sa ligne.
function ControleSource() {
  const [owner, setOwner] = useState(''), [masques, setMasques] = useState<string[]>([]), [cherche, setCherche] = useState('');
  const [choix, setChoix] = useState(forgeRetenue);
  const g = useVue(), donnees = g?.data;
  const filtree = useVueFiltree(donnees, projetsControle, 'tickets.controle');
  const v = filtree?.revue;
  const etats = useForges(donnees);
  if (!v || !g) return enAttente('Contrôle de source', g);
  const srcs: J[] = v.sources; // les forges du projet choisi : la puce n'en propose pas d'autres
  const forge = forgeEffective(choix, srcs); // hors du groupe ou inconnue : « toutes »
  const choisir = (nom: string) => { setChoix(nom); retenir(nom); };
  const choisies = srcs.filter((s) => !forge || s.nom === forge);
  const erreurDe = (s: J): string | undefined => s.erreur ?? etats[s.nom]?.erreur;
  const pannes = choisies.flatMap((s) => (erreurDe(s) ? [`${s.libelle} : ${erreurDe(s)}`] : []));
  // la carte ne signale la panne que si toutes les forges du filtre sont en échec ; les autres se lisent sur leur puce
  const src: Src = { ok: !choisies.length || pannes.length < choisies.length, ts: g.ts, error: pannes.join(' · '), data: v };
  const dansForge = (source: string) => !forge || source === forge;
  const elements: J[] = v.elements.filter((i: J) => dansForge(i.source));
  const nParForge = (nom: string) => v.elements.filter((i: J) => i.source === nom).length;
  const cle = (r: string) => r.slice(0, r.indexOf(':')), depot = (r: string) => r.slice(r.indexOf(':') + 1);
  const toutes: Record<string, Record<string, number>> = owner ? (v.grille_owner || {})[owner] || {} : v.grille;
  const grille: Record<string, Record<string, number>> = Object.fromEntries(Object.entries(toutes).filter(([r]) => dansForge(cle(r))));
  const owners = Object.keys(v.grille_owner || {}).sort();
  const present = (v.statuts as string[]).filter((st) => Object.entries(v.grille as Record<string, Record<string, number>>).some(([r, l]) => dansForge(cle(r)) && l[st]));
  const cols = present.filter((st) => !masques.includes(st));
  const repos = Object.keys(grille).filter((r) => depot(r).includes(cherche.trim()) && cols.some((c) => grille[r][c])).sort();
  const n = (r: string, c: string) => grille[r][c] || 0;
  const max = Math.max(1, ...repos.flatMap((r) => cols.map((c) => n(r, c))));
  const lvl = (x: number) => (x ? 1 + Math.min(4, Math.floor((4 * (x - 1)) / Math.max(1, max - 1))) : 0);
  const filtre = (liste: J, label: string) => liste.label.replace('{label}', encodeURIComponent(label));
  // un statut filtre sur son label : celui de la table s'il est seul à le donner, aucun s'ils sont
  // plusieurs (la forge ne sait pas « l'un ou l'autre »), sinon le label à préfixe
  const filtreStatut = (liste: J, st: string) => {
    const t = Object.keys(v.regles.statut_etiquettes).filter((l) => v.regles.statut_etiquettes[l] === st);
    return t.length > 1 ? '' : filtre(liste, t[0] ?? v.regles.statut + st);
  };
  // un owner qu'aucun élément ne porte en label vient des assignés : filtre par assigné, si la forge le sait
  const filtreOwner = (liste: J) =>
    !owner || owner === '—' ? '' : elements.some((i) => i.owner === owner) ? filtre(liste, v.regles.owner + owner) : (liste.assigne ?? '').replace('{u}', encodeURIComponent(owner));
  const url = (r: string, st: string) => {
    const src = srcs.find((s) => s.nom === cle(r)), liste = src?.liste;
    if (!liste?.base) return '';
    // « ouvert » est synthétique sur GitHub (pas de label statut::ouvert) : pas de filtre, comme pour « — »
    return liste.base.replace('{repo}', depot(r)) + (st === '—' || (src?.type === 'github' && st === 'ouvert') ? '' : filtreStatut(liste, st)) + filtreOwner(liste);
  };
  const libelle = (nom: string) => srcs.find((s) => s.nom === nom)?.libelle ?? nom;
  const tot = (c: string) => repos.reduce((a, r) => a + n(r, c), 0);
  const totR = (r: string) => cols.reduce((a, c) => a + n(r, c), 0);
  const bascule = (st: string) => setMasques((m) => (m.includes(st) ? m.filter((x) => x !== st) : [...m, st]));
  const ouverts = elements.filter((i) => !masques.includes(i.statut) && (!owner || (i.owners.length ? i.owners : ['—']).includes(owner)) && i.repo.includes(cherche.trim()));
  const activite: J[] = v.activite.filter((a: J) => dansForge(a.source));
  return (
    <div className="tk">
      <Card title="Statut × dépôt" src={src} wide right={<span className="dim">{elements.length} ouverts</span>}>
        <div className="filtres puces" role="group" aria-label="forges">
          <button type="button" className={'puce' + (forge ? '' : ' on')} aria-pressed={!forge} onClick={() => choisir('')}>
            toutes · {v.elements.length}
          </button>
          {srcs.map((s) => {
            const erreur = erreurDe(s), warn = !!erreur || s.ancien || (etats[s.nom] && etats[s.nom]!.etat !== 'ok');
            return (
              <button type="button" key={s.nom} className={'puce' + (forge === s.nom ? ' on' : '') + (warn ? ' s-warn' : '')} aria-pressed={forge === s.nom}
                title={infoPuce(s, erreur, nParForge(s.nom))} onClick={() => choisir(s.nom)}>
                {warn ? '⚠ ' : ''}{s.libelle} · {nParForge(s.nom)}
              </button>
            );
          })}
        </div>
        <div className="filtres" role="group" aria-label="filtres de la carte">
          <label>
            owner{' '}
            <select value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">tous</option>
              {owners.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          <span className="k">statuts</span>
          {present.map((st) => (
            <button type="button" key={st} className={'filtre' + (masques.includes(st) ? '' : ' on')} aria-pressed={!masques.includes(st)} onClick={() => bascule(st)}>
              {st}
            </button>
          ))}
          <label>
            dépôt <input type="search" value={cherche} placeholder="filtrer" onChange={(e) => setCherche(e.target.value)} />
          </label>
        </div>
        {repos.length ? (
          <>
            <div className="heat" role="table" aria-label="éléments ouverts par statut et par dépôt"
              style={{ gridTemplateColumns: `minmax(16ch, max-content) repeat(${cols.length}, minmax(64px, 1fr)) minmax(56px, max-content)` }}>
              <span className="hd" role="columnheader">dépôt</span>
              {cols.map((c) => <span key={c} className="hd c" role="columnheader">{c}</span>)}
              <span className="hd c" role="columnheader">total</span>
              {repos.map((r) => {
                const nat = v.grille_nature?.[r];
                return (
                  <Ligne key={r}>
                    <span className="rep" role="rowheader" title={nat ? `${nat.tickets} ticket${nat.tickets > 1 ? 's' : ''}, ${nat.mr} MR/PR` : undefined}>
                      <BadgeForge libelle={libelle(cle(r))} />{depot(r)}
                    </span>
                    {cols.map((c) =>
                      n(r, c) && url(r, c) ? (
                        <a key={c} className={'hm l' + lvl(n(r, c))} role="cell" href={url(r, c)} target="_blank" rel="noopener noreferrer"
                          title={`${depot(r)} · ${c} : ${n(r, c)} élément${n(r, c) > 1 ? 's' : ''}`}>
                          {n(r, c)}
                        </a>
                      ) : n(r, c) ? (
                        <span key={c} className={'hm l' + lvl(n(r, c))} role="cell">{n(r, c)}</span>
                      ) : (
                        <span key={c} className="hm l0" role="cell" aria-label="aucun">·</span>
                      ),
                    )}
                    <span className="tot num" role="cell">{totR(r)}</span>
                  </Ligne>
                );
              })}
              <span className="rep dim" role="rowheader">total</span>
              {cols.map((c) => <span key={c} className="tot num" role="cell">{tot(c)}</span>)}
              <span className="tot num" role="cell">{repos.reduce((a, r) => a + totR(r), 0)}</span>
            </div>
            <div className="legend heat-leg">
              <span>moins</span>
              {[1, 2, 3, 4, 5].map((k) => <i key={k} className={'hm l' + k} />)}
              <span>plus (max {max})</span>
            </div>
          </>
        ) : (
          <p className="dim">aucun élément pour ces filtres.</p>
        )}
      </Card>
      <Card title={`Ouverts — ${ouverts.length}`} src={src} wide>
        <div className="scroll long">
          <table>
            <tbody>
              {ouverts.map((i) => (
                <tr key={`${i.source}:${i.ref}`}>
                  <td><BadgeForge libelle={libelle(i.source)} /></td>
                  <td><span className="nature">{i.nature}</span></td>
                  <td>{lien(i.url, i.ref)}</td>
                  <td className="t">{i.title}</td>
                  <td><span className="badge">{i.statut}</span></td>
                  <td className="dim"><Ago t={i.updated} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={`Activité des 24 h — ${activite.length}`} src={src} wide>
        <div className="scroll long">
          <table>
            <tbody>
              {activite.map((a: J) => (
                <tr key={`${a.source}:${a.ref}`}>
                  <td className="dim"><Ago t={a.updated} /></td>
                  <td><BadgeForge libelle={libelle(a.source)} /></td>
                  <td className="dim">{a.kind}</td>
                  <td>{lien(a.url, a.ref)}</td>
                  <td><span className={'badge' + (a.state === 'merged' || a.state === 'closed' ? ' ok' : '')}>{a.state}</span></td>
                  <td className="t">{a.title}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
// Une rangée de la grille : ses cases restent des enfants directs de la grille.
const Ligne = ({ children }: { children: ReactNode }) => <>{children}</>;

export const onglets: OngletsModule = { aujourdhui: Aujourdhui, tickets: ControleSource };
