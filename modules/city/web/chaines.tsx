// Section « Chaînes » de l'onglet Aujourd'hui (déclarée `sections` dans le manifeste de city) : les questions (celles
// qui t'attendent, les réponses par défaut groupées par chaîne, chacune avec son fil et sa boîte de réponse), la file
// qu'elle débloque, une ligne par ticket avec la barre de ses phases, le workflow déplié.
// Tout est rendu en nœuds React, jamais en HTML ; aucun chemin brut n'arrive jusqu'ici (seuls les liens `#documents/…` que
// le lecteur de documents a retenus, pour les livrables d'une chaîne). Une réponse part par la seule
// commande `city.repondre` (relayée au maire par le serveur) ; rien d'autre ne part d'ici. Logique pure : chaines.ts.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject, type SyntheticEvent } from 'react';
import { commande, Markdown, useComptesProjet, useFiltreProjet, useSujet } from '@gc-cockpit/coeur';
import type { Etape, Question, VuePhase } from '../chaines.ts';
import { puce, type OrderVue, type VueOrders } from './orders.ts';
import { barreSuivi, fraction, journalPrincipal, ligneEnCeMoment, lignesJournal } from './suivi.ts';
import {
  adresse,
  barre,
  contexteRelais,
  decisions,
  detail,
  disposer,
  duree,
  grapheFile,
  groupes,
  heure,
  http,
  ligneHypotheses,
  ligneQuestion,
  messageErreur,
  MOT,
  NOEUDS_MAX,
  ouvertParDefaut,
  parTicket,
  passees,
  refChaine,
  resoudre,
  SIGNE,
  titreBloc,
  toutesQuestions,
  visibles,
  type ChaineVue,
  type LienGraphe,
  type MessageFil,
  type NoeudGraphe,
  type Tickets,
  type VueChaines,
  type VueFils,
} from './chaines.ts';

const heureOu = (ms: number | null) => (ms == null ? '—' : heure(ms));
const MARQUE = { bloquante: '⛔ attend ta réponse', coincee: '⚠ coincée' } as const;
const ETAPE: Record<Etape['etat'], [string, string]> = {
  faite: ['✓', 'faite'],
  en_cours: ['●', 'en cours'],
  prete: ['▷', 'prête'],
  a_venir: ['○', 'à venir'],
  bloquee: ['⛔', 'bloquée'],
  echec: ['✗', 'en échec'],
};
const MOTIF: Record<LienGraphe['motif'], string> = { fusion: 'fusion', 'meme-depot': 'même dépôt', fin: 'fin', decision: 'ton choix' };
const ETAT_LIEN: Record<LienGraphe['etat'], [string, string]> = { attente: ['⏸', 'en attente'], levee: ['✓', 'levée'] };
const couper = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);

// Un lien vers l'extérieur de la page : nouvel onglet, sans référent.
const Externe = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
);

// L'état ouvert/replié des <details> par clé stable : il survit aux relectures de la vue (BR-007).
function useOuverts() {
  const [etat, setEtat] = useState<Record<string, boolean>>({});
  return (cle: string, defaut: boolean) => ({
    open: etat[cle] ?? defaut,
    onToggle: (e: SyntheticEvent<HTMLDetailsElement>) => {
      const open = e.currentTarget.open;
      setEtat((x) => (x[cle] === open ? x : { ...x, [cle]: open }));
    },
  });
}

const refDe = (q: Question, chaines: ChaineVue[], t: Tickets | undefined): string =>
  refChaine(
    chaines.find((x) => x.id === q.chaine),
    q.ticket,
    t,
  ) || q.chaine;

// Ce que les questions lisent hors de leur propre arbre : les fils, les tickets, les chaînes visibles, les questions
// passées (rangées sous la phase de leur chaîne).
interface ContexteQuestions {
  fils: Record<string, MessageFil[]>;
  t: Tickets | undefined;
  chaines: ChaineVue[];
  passees: Question[];
}
const Contexte = createContext<ContexteQuestions>({ fils: {}, t: undefined, chaines: [], passees: [] });

// ---------------------------------------------------------------------------------------------- questions

// saisie extensible, comme le panneau du maire
const etendre = (el: HTMLTextAreaElement | null) => {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
};
const heureMessage = (ts: number) => heure(ts * 1000);
const completeMessage = (ts: number) => new Date(ts * 1000).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'medium' });

// Le fil d'une question : les bulles, le texte rendu par Markdown (nœuds React).
function Fil({ q }: { q: Question }) {
  const fil = useContext(Contexte).fils[q.cle] ?? [];
  if (!fil.length) return null;
  return (
    <section className="ch-fil" aria-label="Échanges sur cette question">
      {fil.map((m, i) => (
        <div key={i} className={`ch-bulle ${m.auteur === 'maire' ? 'maire' : 'toi'}`}>
          <p className="qui">{m.auteur}</p>
          <Markdown texte={m.texte} />
          {m.ts ? (
            <time className="h" title={completeMessage(m.ts)}>
              {heureMessage(m.ts)}
            </time>
          ) : null}
        </div>
      ))}
    </section>
  );
}

// La boîte : Entrée envoie, Maj+Entrée va à la ligne, un texte vide est refusé. Sur une erreur le texte reste dans la
// boîte et le message s'affiche ; sur un succès, la réponse arrive dans le fil par `city.fils`.
function Boite({ q }: { q: Question }) {
  const { t, chaines } = useContext(Contexte);
  const saisie = useRef<HTMLTextAreaElement>(null);
  const [texte, setTexte] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useLayoutEffect(() => etendre(saisie.current), [texte]);
  const ticket = q.repondre.genre === 'ticket' ? resoudre(q.repondre.ref, t).url : null;
  const envoyer = () => {
    const x = texte.trim();
    if (!x || busy) return;
    setBusy(true);
    commande('city.repondre', { cle: q.cle, texte: x, ...contexteRelais(q, chaines, t) })
      .then(() => {
        setTexte('');
        setErr(null);
      })
      .catch((e: Error) => setErr(messageErreur(e.message)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="ch-boite">
      {err ? <p className="down">⚠ {err}</p> : null}
      <div className="saisie">
        <textarea
          rows={1}
          ref={saisie}
          value={texte}
          disabled={busy}
          aria-label={`réponse à la question « ${q.question.slice(0, 80)} »`}
          placeholder="ta réponse, relayée au maire (Entrée envoie, Maj+Entrée va à la ligne)"
          onChange={(e) => setTexte(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              envoyer();
            }
          }}
        />
        <button type="button" className="principal" disabled={busy || !texte.trim()} onClick={envoyer}>
          {busy ? 'envoi…' : 'envoyer'}
        </button>
      </div>
      {http(ticket) ? (
        <p className="ch-actions">
          <Externe href={ticket}>Ouvrir le ticket ↗</Externe>
        </p>
      ) : null}
    </div>
  );
}

// #94 : « <maire> · <projet> » et, pour un repli, la pastille « maire par défaut » (texte visible et title). Rien quand la
// question ne porte pas de maire (un seul maire, décision de ticket).
function Adresse({ q }: { q: Question }) {
  const a = adresse(q);
  if (!a) return null;
  return (
    <span className="ch-adresse">
      <span className="ch-maire">{a.libelle}</span>
      {a.parDefaut ? (
        <span className="ch-pastille" title={a.parDefaut.title}>
          {a.parDefaut.texte}
        </span>
      ) : null}
    </span>
  );
}

// Le détail déplié d'une question : champs, source en petit, fil, boîte (pas de boîte sous une question passée, H-5).
function Detail({ q, boite }: { q: Question; boite: boolean }) {
  const { t, chaines } = useContext(Contexte);
  const c = chaines.find((x) => x.id === q.chaine);
  const d = detail(q, refDe(q, chaines, t));
  const etape = http(c?.lien) ? c.lien : null;
  return (
    <>
      {q.sorte === 'confirmer' ? <Adresse q={q} /> : null}
      {d.champs.length ? (
        <dl>
          {d.champs.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {d.source || etape ? (
        <p className="ch-source">
          <small>
            {d.source}
            {d.source && etape ? ' · ' : ''}
            {etape ? <Externe href={etape}>Voir l’étape ↗</Externe> : null}
          </small>
        </p>
      ) : null}
      <Fil q={q} />
      {boite ? <Boite q={q} /> : null}
    </>
  );
}

// Une réponse par défaut (ou une hypothèse) : « question → réponse », repliée.
function Defaut({ q, ouvert, boite = true }: { q: Question; ouvert: ReturnType<typeof useOuverts>; boite?: boolean }) {
  const l = ligneQuestion(q);
  return (
    <details className="ch-question ch-defaut k-confirmer" {...ouvert(`q:${q.cle}`, false)}>
      <summary>
        <span className="ch-q">{l.question}</span> <span aria-hidden="true">→</span>
        <span className="visually-hidden"> réponse par défaut : </span> <span className="ch-r">{l.reponse}</span> <span className="marque">{l.marque}</span>
        {l.echeance ? <span className="ech"> · {l.echeance}</span> : null}
      </summary>
      <Detail q={q} boite={boite} />
    </details>
  );
}

function Questions({ qs, chaines, t, ouvert }: { qs: Question[]; chaines: ChaineVue[]; t: Tickets | undefined; ouvert: ReturnType<typeof useOuverts> }) {
  const attendues = qs.filter((q): q is Question & { sorte: keyof typeof MARQUE } => q.sorte !== 'confirmer');
  return (
    <div className="ch-questions">
      <h3>{titreBloc(qs)}</h3>
      {attendues.map((q) => (
        <details key={q.cle} className={`ch-question k-${q.sorte}`} {...ouvert(`q:${q.cle}`, ouvertParDefaut(q))}>
          <summary>
            <span className="sorte">{MARQUE[q.sorte]}</span> <b>{refDe(q, chaines, t)}</b> · {q.titre} <Adresse q={q} />
          </summary>
          <Detail q={q} boite />
        </details>
      ))}
      {groupes(qs, chaines, t).map((g) => {
        const hyp = ligneHypotheses(g);
        return (
          <section key={g.chaine} className="ch-groupe">
            <h4>{g.entete}</h4>
            {g.defauts.map((q) => (
              <Defaut key={q.cle} q={q} ouvert={ouvert} />
            ))}
            {hyp ? (
              <details className="ch-hypotheses" {...ouvert(`h:${g.chaine}`, false)}>
                <summary>{hyp}</summary>
                {g.hypotheses.map((q) => (
                  <Defaut key={q.cle} q={q} ouvert={ouvert} />
                ))}
              </details>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- file d'attente

function useLargeur(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [l, setL] = useState(720);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const o = new ResizeObserver(([e]) => setL(Math.round(e.contentRect.width) || 720));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, l];
}

function Lien({ l, a, b }: { l: LienGraphe; a: { x: number; y: number; w: number; h: number }; b: { x: number; y: number; w: number; h: number } }) {
  const droit = a.y === b.y;
  const d = droit
    ? a.x < b.x
      ? `M${a.x + a.w / 2},${a.y} L${b.x - b.w / 2},${b.y}`
      : `M${a.x - a.w / 2},${a.y} L${b.x + b.w / 2},${b.y}`
    : `M${a.x},${a.y + a.h / 2} C${a.x},${(a.y + b.y) / 2} ${b.x},${(a.y + b.y) / 2} ${b.x},${b.y - b.h / 2}`;
  const [signe] = ETAT_LIEN[l.etat];
  return (
    <g className={`ch-lien e-${l.etat}`}>
      <path d={d} fill="none" markerEnd="url(#ch-fleche)" />
      <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 3} textAnchor="middle">
        {signe} {MOTIF[l.motif]}
      </text>
    </g>
  );
}

function File({ noeuds, liens }: { noeuds: NoeudGraphe[]; liens: LienGraphe[] }) {
  const [ref, largeur] = useLargeur();
  const disp = useMemo(() => disposer(noeuds, liens, largeur), [noeuds, liens, largeur]);
  const nom = (id: string) => noeuds.find((n) => n.id === id)?.libelle ?? id;
  const phrase = (l: LienGraphe) => `${nom(l.de)} → ${nom(l.vers)} : ${MOTIF[l.motif]}, ${ETAT_LIEN[l.etat][1]}`;
  return (
    <div className="ch-file" ref={ref}>
      <h3>File d’attente</h3>
      {disp.liste ? null : (
        <svg
          className="ch-svg"
          viewBox={`0 0 ${disp.largeur} ${disp.hauteur}`}
          role="img"
          aria-label={`File d’attente : ${liens.map(phrase).join(' ; ')}`}
        >
          <defs>
            <marker id="ch-fleche" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0,0 L8,4 L0,8 z" />
            </marker>
          </defs>
          {liens.map((l) =>
            disp.places[l.de] && disp.places[l.vers] ? <Lien key={`${l.de}>${l.vers}`} l={l} a={disp.places[l.de]} b={disp.places[l.vers]} /> : null,
          )}
          {noeuds.map((n) => {
            const p = disp.places[n.id];
            return p ? (
              <g key={n.id} className={`ch-noeud s-${n.sorte}`}>
                <title>{n.libelle}</title>
                <rect x={p.x - p.w / 2} y={p.y - p.h / 2} width={p.w} height={p.h} rx="6" />
                <text x={p.x} y={p.y + 4} textAnchor="middle">
                  {couper(n.libelle, Math.floor(p.w / 6.5))}
                </text>
              </g>
            ) : null;
          })}
        </svg>
      )}
      <ul className={disp.liste ? 'ch-liste' : 'visually-hidden'} aria-label={`File d’attente, ${noeuds.length} nœuds (plus de ${NOEUDS_MAX} : en liste)`}>
        {liens.map((l) => (
          <li key={`${l.de}>${l.vers}`}>{phrase(l)}</li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- lignes

function Barre({ c }: { c: ChaineVue }) {
  const b = barre(c);
  if (!b.length) return <span className="vide">hors table de phases</span>;
  return (
    <ol className="ch-barre">
      {b.map((p) => (
        <li key={p.nom} className={`ph e-${p.etat}`}>
          <span aria-hidden="true">{p.signe}</span> {p.nom}
          {p.note ? <span className="note"> ({p.note})</span> : null}
          <span className="mot"> {p.mot}</span>
        </li>
      ))}
    </ol>
  );
}

// Sous la ligne d'une chaîne ouverte (#40) : la barre « étape · n points sur N · en cours : … » et la ligne « En ce moment ».
// Sans liste ni journal (autre fournisseur, première lecture), rien : la ligne d'état de la chaîne reste seule.
function Suivi({ c, maintenant }: { c: ChaineVue; maintenant: number }) {
  const texte = barreSuivi(c);
  const moment = ligneEnCeMoment(c.suivi?.avancement, journalPrincipal(c.suivi?.sessions.map((x) => x.journal) ?? []), maintenant);
  if (!texte && !moment) return null;
  return (
    <span className="ch-suivi">
      {texte ? (
        <span className="ch-avance">
          <span className="barbox" aria-hidden="true">
            <i style={{ width: `${Math.round(fraction(c.suivi?.avancement) * 100)}%` }} />
          </span>
          {texte}
        </span>
      ) : null}
      {moment ? <span className="ch-moment">{moment}</span> : null}
    </span>
  );
}

// Au clic : la liste des points (✓ fait, ○ à faire, ● en cours) et les lignes retenues du journal de chaque session.
function DetailSuivi({ c, maintenant }: { c: ChaineVue; maintenant: number }) {
  const a = c.suivi?.avancement;
  const journaux = (c.suivi?.sessions ?? []).map((x) => lignesJournal(x.journal, maintenant)).filter((l) => l.length);
  if (!a?.points.length && !journaux.length) return null;
  return (
    <div className="ch-detail-suivi">
      {a?.points.length ? (
        <ul className="ch-points" aria-label="Points de l'étape">
          {a.points.map((p, i) => (
            <li key={i} className={p.fait ? 'e-faite' : i === a.courant ? 'e-en_cours' : 'e-a_venir'}>
              <span aria-hidden="true">{p.fait ? '✓' : i === a.courant ? '●' : '○'}</span> {p.texte}
            </li>
          ))}
        </ul>
      ) : null}
      {journaux.map((l, i) => (
        <ul key={i} className="ch-journal vide" aria-label="Dernières lignes du journal de la session">
          {l.map((x, k) => (
            <li key={k}>{x}</li>
          ))}
        </ul>
      ))}
    </div>
  );
}

function Etapes({ etapes }: { etapes: Etape[] }) {
  return (
    <ul className="ch-etapes">
      {etapes.map((e) => (
        <li key={e.id} className={`e-${e.etat}`}>
          <span aria-hidden="true">{ETAPE[e.etat][0]}</span> <span className="mot">{ETAPE[e.etat][1]}</span> <b>{e.step}</b>
          {e.agent ? <span className="vide"> · {e.agent}</span> : null}
          <span className="vide">
            {' '}
            · {heureOu(e.debut)} → {heureOu(e.fin)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Phase({ p, c, file, ouvert }: { p: VuePhase; c: ChaineVue; file: VueChaines['file']; ouvert: ReturnType<typeof useOuverts> }) {
  const pas = passees(useContext(Contexte).passees, c.id).find((x) => x.phase === p.nom);
  const suite = p.nom === 'Installation' ? file.liens.filter((l) => l.de === c.id) : [];
  const nom = (id: string) => file.noeuds.find((n) => n.id === id)?.libelle ?? id;
  return (
    <section className={`ch-phase e-${p.etat}`}>
      <h4>
        <span aria-hidden="true">{SIGNE[p.etat]}</span> {p.nom} <span className="mot">{MOT[p.etat]}</span>
        <span className="vide">
          {' '}
          · {heureOu(p.debut)} → {heureOu(p.fin)}
          {p.note ? ` · ${p.note}` : ''}
        </span>
      </h4>
      {pas ? (
        <details className="ch-passees" {...ouvert(`p:${c.id}:${p.nom}`, false)}>
          <summary>{pas.libelle}</summary>
          {pas.questions.map((q) => (
            <Defaut key={q.cle} q={q} ouvert={ouvert} boite={false} />
          ))}
        </details>
      ) : null}
      {p.lots?.length ? (
        <ul className="ch-lots">
          {p.lots.map((l) => (
            <li key={l.id}>
              lot <b>{l.membre}</b> · {MOT[l.etat]}
              <span className="vide"> · fin {heureOu(l.fin)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {p.nom === 'Publication' && c.publication ? (
        <dl className="ch-publication">
          {(
            [
              ['statut', c.publication.statut],
              ['action', c.publication.action],
              ['raison', c.publication.raison],
              ...c.publication.extras.map((x): [string, string] => [x.cle, x.valeur]),
            ] as [string, string][]
          )
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v.startsWith('https://') ? <Externe href={v}>{v}</Externe> : v}</dd>
              </div>
            ))}
        </dl>
      ) : null}
      {suite.length ? (
        <ul className="ch-suite">
          {suite.map((l) => (
            <li key={l.vers}>
              {ETAT_LIEN[l.etat][0]} {nom(l.vers)} <span className="vide">· {MOTIF[l.motif]}, {ETAT_LIEN[l.etat][1]}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <Etapes etapes={p.etapes} />
    </section>
  );
}

// Le workflow d'une chaîne, déplié (BR-003) : une section par phase ; formule hors table, ses étapes à plat.
function Workflow({ c, file, maintenant, ouvert }: { c: ChaineVue; file: VueChaines['file']; maintenant: number; ouvert: ReturnType<typeof useOuverts> }) {
  const fin = c.fin ?? (c.ouverte ? maintenant : null);
  return (
    <div className="ch-workflow">
      {c.objet ? <p className="ch-objet">{c.objet}</p> : null}
      <p className="vide">
        {c.formule}
        {c.rig ? ` · ${c.rig}` : ''} · lancée {heureOu(c.debut)}
        {c.debut != null && fin != null ? ` · ${duree(fin - c.debut)}` : ''}
        {!c.ouverte ? (c.issue === 'fail' ? ' · fermée en échec' : ' · fermée') : ''}
        {http(c.lien) ? (
          <>
            {' · '}
            <Externe href={c.lien}>graphe brut ▸</Externe>
          </>
        ) : null}
      </p>
      {c.ouverte ? <DetailSuivi c={c} maintenant={maintenant} /> : null}
      {c.livrables?.length ? (
        <p className="ch-livrables">
          Livrables :{' '}
          {c.livrables.map((l, i) => (
            <span key={l.lien}>
              {i > 0 ? ' · ' : ''}
              <a href={l.lien}>{l.nom}</a>
            </span>
          ))}
        </p>
      ) : null}
      {c.phases ? c.phases.filter((p) => p.etat !== 'absente').map((p) => <Phase key={p.nom} p={p} c={c} file={file} ouvert={ouvert} />) : <Etapes etapes={c.etapes} />}
    </div>
  );
}

function Ligne({ cle, ticket, chaines, t, file, maintenant, ouvert, orders }: { cle: string; ticket: string | null; chaines: ChaineVue[]; t: Tickets | undefined; file: VueChaines['file']; maintenant: number; ouvert: ReturnType<typeof useOuverts>; orders: readonly OrderVue[] }) {
  const [c, ...anciennes] = chaines;
  const prise = puce(c, orders);
  const r = ticket ? resoudre(ticket, t) : null;
  const en = c.enCours;
  const suivante = c.phases?.find((p) => p.etat !== 'faite' && p.etat !== 'absente')?.nom; // ce qui attend quand rien ne tourne
  return (
    <details className="ch-ligne" {...ouvert(`l:${cle}`, false)}>
      <summary>
        <b className="ref">{r ? (r.url && http(r.url) ? <Externe href={r.url}>{r.ref}</Externe> : r.ref) : c.titre}</b>
        {r?.titre ? <span className="ch-titre">{r.titre}</span> : null}
        <Barre c={c} />
        {prise ? <span className="badge">{prise}</span> : null}
        <span className="vide ch-etat">
          {en ? (
            <>
              {en.phase ?? en.etape}
              {en.agent ? ` · ${en.agent}` : ''}
              {en.depuis != null ? ` · depuis ${duree(maintenant - en.depuis)}` : ''}
            </>
          ) : c.ouverte ? (
            `${suivante ? `${suivante} · ` : ''}en attente de prise`
          ) : c.issue === 'fail' ? (
            'fermée en échec'
          ) : (
            'fermée'
          )}
          {' · lancée '}
          {heureOu(c.debut)}
        </span>
        {c.ouverte ? <Suivi c={c} maintenant={maintenant} /> : null}
      </summary>
      <Workflow c={c} file={file} maintenant={maintenant} ouvert={ouvert} />
      {anciennes.map((a) => (
        <details key={a.id} className="ch-ancienne" {...ouvert(`a:${a.id}`, false)}>
          <summary>
            plus ancienne · {a.titre} · lancée {heureOu(a.debut)}
          </summary>
          <Barre c={a} />
          <Workflow c={a} file={file} maintenant={maintenant} ouvert={ouvert} />
        </details>
      ))}
    </details>
  );
}

// ---------------------------------------------------------------------------------------------- section

const SANS_ORDERS: readonly OrderVue[] = [];
const SANS_PROJETS: readonly unknown[] = [];

export function SectionChaines() {
  const v = useSujet<VueChaines>('city.chaines');
  const t = useSujet<Tickets>(v?.tickets ?? undefined);
  const fils = useSujet<VueFils>('city.fils');
  const orders = useSujet<VueOrders>('city.orders')?.orders ?? SANS_ORDERS; // absent (module ancien, source en erreur) : zéro puce
  const [tic, setTic] = useState(() => Date.now());
  const ouvert = useOuverts();
  const { montre } = useFiltreProjet(); // #95 : le filtre de projet de la page ; les chaînes d'un autre projet ne sont ni listées ni comptées
  // decal = horloge du serveur − horloge du navigateur, fixé à l'arrivée d'une vue ; le tic fait avancer les âges.
  const now = v?.now;
  const decal = useMemo(() => (now == null ? 0 : now - Date.now()), [now]); // eslint-disable-line react-hooks/purity
  useEffect(() => {
    const r = setInterval(() => setTic(Date.now()), 1000);
    return () => clearInterval(r);
  }, []);
  const calcul = useMemo(() => {
    if (!v) return null;
    const toutes0 = visibles(v.chaines, t, v.fermees_heures ?? null, v.now);
    const vis = toutes0.filter((c) => montre(c.projet));
    const ids = new Set(vis.map((c) => c.id));
    const dec = decisions(t, vis, v.file);
    const toutes = toutesQuestions(
      v.questions.filter((q) => ids.has(q.chaine)),
      dec,
    );
    return {
      projets: toutes0.map((c) => c.projet), // avant filtre : ce que la section pourrait montrer
      vis,
      lignes: parTicket(vis),
      questions: toutes.filter((q) => !q.passee), // le bloc ; les passées se lisent sous la phase de leur chaîne
      passees: toutes.filter((q) => q.passee),
      graphe: grapheFile(v.file, dec, vis),
    };
  }, [v, t, montre]);
  useComptesProjet('city.chaines', calcul?.projets ?? SANS_PROJETS);
  const lesFils = fils?.fils;
  const contexte = useMemo<ContexteQuestions | null>(
    () => (calcul ? { fils: lesFils ?? {}, t, chaines: calcul.vis, passees: calcul.passees } : null),
    [calcul, lesFils, t],
  );
  if (!v || !calcul || !contexte) return null;
  const maintenant = tic + decal;
  const { lignes, questions, graphe, vis } = calcul;
  return (
    <Contexte.Provider value={contexte}>
      <section className="chaines" aria-labelledby="chaines-titre">
        <h2 id="chaines-titre">Chaînes</h2>
        {v.lacunes?.length ? <p className="down">⚠ lecture partielle de Gas City : {v.lacunes.join(', ')}</p> : null}
        {fils?.erreur ? <p className="down">⚠ fils des questions illisibles : {fils.erreur}</p> : null}
        {!lignes.length && !questions.length ? <p className="vide">aucune chaîne en cours</p> : null}
        {questions.length ? <Questions qs={questions} chaines={vis} t={t} ouvert={ouvert} /> : null}
        {graphe.noeuds.length ? <File noeuds={graphe.noeuds} liens={graphe.liens} /> : null}
        {lignes.map((l) => (
          <Ligne key={l.cle} cle={l.cle} ticket={l.ticket} chaines={l.chaines} t={t} file={v.file} maintenant={maintenant} ouvert={ouvert} orders={orders} />
        ))}
      </section>
    </Contexte.Provider>
  );
}
