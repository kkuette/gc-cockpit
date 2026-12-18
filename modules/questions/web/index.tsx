// Onglet Questions : les questions que le maire pose au user, comme l'écran F8, lues dans le même fichier (module questions, côté serveur).
// Tout vient du serveur (ordre, heures, lignes pâles) : la page rend, elle ne calcule rien. Aucun HTML : tout en nœuds React.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { commande, Markdown, useProjets, useSujet, type OngletsModule } from '@gc-cockpit/coeur';
import type { QuestionVue, VueListe } from '../donnees.ts';
import { decouper } from '../maires.ts';
import { effacer, ecrire, lire, purger, stockage, type Stockage } from './brouillons.ts';
import { envoyer as envoi, type Message, type Resultat, type Valider } from './envoi.ts';
import './questions.css';

interface Ecoute {
  connue: boolean;
  maireEcoute: boolean;
  aLire: number;
}
// Couleur fixe par origine connue (table fermée : jamais une classe bâtie sur la valeur du fichier) ; le reste est neutre.
const CLASSE_SOURCE: Record<string, string> = { maire: 'qs-maire', poste: 'qs-poste', ticket: 'qs-ticket', chaine: 'qs-chaine' };
export const classeSource = (s: string) => (Object.hasOwn(CLASSE_SOURCE, s) ? (CLASSE_SOURCE[s] as string) : 'qs-autre');

export function Etiquette({ source }: { source: string }) {
  return <span className={`q-source ${classeSource(source)}`}>{source}</span>;
}

// Les projets que la page connaît (`useProjets`) : leur id et leur nom, rien d'autre.
export type NomsProjets = readonly { readonly id: string; readonly nom: string }[];

// `<maire> · <nom du projet>` (BR-21) pour une identité publiée par le serveur ; le nom du projet vient de la config reçue, sinon son id.
// Une valeur qui n'a pas la forme d'une identité n'est jamais recopiée.
export function etiquetteMaire(identite: string, projets: NomsProjets): string {
  const d = decouper(identite);
  if (!d) return 'maire inconnu';
  return `${d.maire} · ${projets.find((p) => p.id === d.projet)?.nom ?? d.projet}`;
}

// L'étiquette du maire d'une carte : seulement quand le serveur a publié une identité (plusieurs maires) ; rien à un seul maire.
export function EtiquetteMaire({ maire, projets }: { maire: string | undefined; projets: NomsProjets }) {
  return maire ? <span className="q-maire">{etiquetteMaire(maire, projets)}</span> : null;
}

export function Tete({ questions, ecoute }: { questions: QuestionVue[]; ecoute: Ecoute | undefined }) {
  const presse = questions.filter((q) => q.presse).length;
  const ligne = questions.length ? `QUESTIONS EN ATTENTE · ${questions.length}${presse ? ` · dont ${presse} qui presse${presse > 1 ? 'nt' : ''}` : ''}` : '✔ aucune question';
  const [classe, texte] = !ecoute?.connue ? ['q-inconnue', 'écoute du maire inconnue'] : ecoute.maireEcoute ? ['q-ecoute', 'le maire écoute'] : ['q-sourd', "le maire n'écoute pas en ce moment"];
  return (
    <div className="q-tete">
      <h2 className={questions.length ? (presse ? 'q-presse' : '') : 'q-vide'}>{ligne}</h2>
      <span className={`q-etat ${classe}`}>{texte}</span>
      {ecoute?.aLire ? <span className="q-alire">{`${ecoute.aLire} réponse${ecoute.aLire > 1 ? 's' : ''} pas encore lue${ecoute.aLire > 1 ? 's' : ''} par le maire`}</span> : null}
    </div>
  );
}

export function Bandeaux({ v }: { v: VueListe }) {
  const { nombre, ns } = v.nonAffichees;
  return (
    <>
      {v.illisible ? (
        <p className="q-bandeau q-bandeau-alerte" role="alert">{`fichier illisible depuis ${v.illisible.depuis} : ${v.illisible.raison} — la liste ci-dessous peut être périmée`}</p>
      ) : null}
      {nombre ? (
        <p className="q-bandeau" role="status">{`${nombre} question${nombre > 1 ? 's' : ''} pas affichée${nombre > 1 ? 's' : ''} (mal formée${nombre > 1 ? 's' : ''} ou trop nombreuse${nombre > 1 ? 's' : ''}) : ${ns.join(', ')}${ns.length < nombre ? '…' : ''} — à lire dans F8`}</p>
      ) : null}
    </>
  );
}

export function Filtre({ sources, choisi, choisir, libelle = 'Filtrer par origine', nom = (s) => s, tout = 'toutes' }: {
  sources: string[];
  choisi: string;
  choisir: (s: string) => void;
  libelle?: string;
  nom?: (s: string) => string;
  tout?: string; // libellé de la puce « sans filtre », accordé au nom filtré (« toutes » les origines, « tous » les maires)
}) {
  if (sources.length < 2) return null; // une seule valeur : rien à filtrer
  return (
    <div className="q-filtre" role="group" aria-label={libelle}>
      {['', ...sources].map((s) => (
        <button key={s} type="button" aria-pressed={choisi === s} className={choisi === s ? 'sel' : ''} onClick={() => choisir(s)}>
          {s ? nom(s) : tout}
        </button>
      ))}
    </div>
  );
}

export function Propositions({ q, lettre, choisir, desactive }: { q: QuestionVue; lettre: string; choisir: (l: string) => void; desactive: boolean }) {
  if (!q.choix.length) return null;
  return (
    <ul className="q-choix">
      {q.choix.map(([l, t]) => (
        <li key={l} className={q.avis === l ? 'q-avis' : ''}>
          <label>
            <input type="checkbox" checked={lettre === l} disabled={desactive} onChange={() => choisir(lettre === l ? '' : l)} />
            <span className="q-lettre">{l}</span> — <span>{t}</span>
            {q.avis === l ? <b className="q-conseil-marque"> ◂ conseil du maire</b> : null}
          </label>
        </li>
      ))}
    </ul>
  );
}

interface PropsCarte {
  q: QuestionVue;
  projets: NomsProjets;
  instance: string;
  stock: Stockage | undefined;
  enCours: boolean;
  message: Message | undefined;
  envoyer: (q: QuestionVue, lettre: string, commentaire: string) => void;
}
export function CarteQuestion({ q, projets, instance, stock, enCours, message, envoyer }: PropsCarte) {
  // Le brouillon de cette question (même `posee`, lettre encore proposée) ; la proposition conseillée est seulement mise en avant, jamais cochée.
  const [b, setB] = useState(() => lire(stock, instance, q) ?? { lettre: '', commentaire: '' });
  const change = (suite: Partial<typeof b>) => {
    const nouveau = { ...b, ...suite };
    setB(nouveau);
    ecrire(stock, instance, q, nouveau);
  };
  return (
    <article className={`q-carte${q.presse ? ' q-carte-presse' : ''}`} data-n={q.n}>
      <header>
        <span className="q-n">{q.n}</span>
        <Etiquette source={q.source} />
        <EtiquetteMaire maire={q.maire} projets={projets} />
        {q.sujet ? <span className="q-sujet">{q.sujet}</span> : null}
      </header>
      <h3>{q.titre}</h3>
      {q.ligne ? <p className="q-ligne">{q.ligne}</p> : null}
      {q.bloque ? <p className="q-bloque">{`Presse : ${q.bloque}`}</p> : null}
      {q.texte ? <Markdown texte={q.texte} /> : null}
      <Propositions q={q} lettre={b.lettre} choisir={(lettre) => change({ lettre })} desactive={enCours} />
      {q.conseilLigne ? <p className="q-conseil">{q.conseilLigne}</p> : null}
      <textarea
        className="q-commentaire"
        rows={2}
        maxLength={4000}
        placeholder={q.choix.length ? 'Commentaire (facultatif)' : 'Votre réponse'}
        aria-label={`Commentaire de la question ${q.n}`}
        value={b.commentaire}
        disabled={enCours}
        onChange={(e) => change({ commentaire: e.target.value })}
      />
      <div className="q-actions">
        <button type="button" className="q-valider" disabled={enCours} onClick={() => envoyer(q, b.lettre, b.commentaire)}>
          {enCours ? 'Envoi…' : 'Valider'}
        </button>
        {message ? <span className={`q-message ${message.bon ? 'q-bon' : 'q-mauvais'}`} role="status">{message.texte}</span> : null}
      </div>
    </article>
  );
}

export function Historique({ v }: { v: VueListe }) {
  if (!v.historique.length) return null;
  return (
    <details className="q-historique">
      <summary>{`Historique · ${v.historique.length} dernière${v.historique.length > 1 ? 's' : ''} réponse${v.historique.length > 1 ? 's' : ''}`}</summary>
      <ul>
        {v.historique.map((h) => (
          <li key={`${h.n}-${h.quand}`}>
            <span>{h.reponse}</span>
            <span className="q-histo-quand">{[h.quand, h.dOu].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

// La page sans le bus : `v` et `ecoute` viennent des sujets (Questions, plus bas), ou d'un test.
export function PageQuestions({ v, ecoute, projets = [], filtreInitial = '', filtreMaireInitial = '', stock = stockage(), valider = (a) => commande<Resultat>('questions.valider', a) }: {
  v: VueListe;
  ecoute?: Ecoute;
  projets?: NomsProjets;
  filtreInitial?: string;
  filtreMaireInitial?: string;
  stock?: Stockage | undefined;
  valider?: Valider;
}) {
  const [filtre, setFiltre] = useState(filtreInitial);
  const [filtreMaire, setFiltreMaire] = useState(filtreMaireInitial);
  const [enCours, setEnCours] = useState<number[]>([]);
  const [messages, setMessages] = useState<Record<number, Message>>({});
  const [dernier, setDernier] = useState<Message | null>(null);
  const vivant = useRef(true);
  useEffect(() => {
    vivant.current = true;
    return () => void (vivant.current = false);
  }, []);
  const enAttente = v.questions.map((q) => q.n);
  // Les brouillons des questions rangées ailleurs (F8) sont purgés ; fichier illisible : on ne sait rien, on garde tout.
  const suivi = enAttente.join(',');
  useEffect(() => {
    if (!v.illisible) purger(stock, v.instance, suivi ? suivi.split(',').map(Number) : []);
  }, [stock, v.instance, v.illisible, suivi]);
  const sources = [...new Set(v.questions.map((q) => q.source))];
  const choisi = sources.includes(filtre) ? filtre : '';
  // Même règle que l'origine : une puce par maire parmi les questions en attente, seulement s'il y en a au moins deux (jamais à un seul maire).
  const maires = [...new Set(v.questions.flatMap((q) => (q.maire ? [q.maire] : [])))];
  const choisiMaire = maires.includes(filtreMaire) ? filtreMaire : '';
  const vues = v.questions.filter((q) => (!choisi || q.source === choisi) && (!choisiMaire || q.maire === choisiMaire));

  const envoyer = (q: QuestionVue, lettre: string, commentaire: string) => {
    setEnCours((e) => [...e, q.n]);
    const fin = (m: Message, efface: boolean) => {
      if (efface) effacer(stock, v.instance, q.n); // même si l'onglet est parti entre-temps : la question n'est plus en attente
      if (!vivant.current) return;
      setDernier(m);
      setMessages((x) => ({ ...x, [q.n]: m })); // sur la carte tant qu'elle existe (même un code 3 : le fichier peut la lister encore une relecture), puis sous la liste
      setEnCours((e) => e.filter((n) => n !== q.n));
    };
    void envoi(valider, q.n, lettre, commentaire).then(({ message, efface: sortie }) => fin(message, sortie));
  };

  return (
    <div className="q">
      <Tete questions={v.questions} ecoute={ecoute} />
      <Bandeaux v={v} />
      <Filtre sources={sources} choisi={choisi} choisir={setFiltre} />
      <Filtre sources={maires} choisi={choisiMaire} choisir={setFiltreMaire} libelle="Filtrer par maire" tout="tous" nom={(m) => etiquetteMaire(m, projets)} />
      <div className="q-liste">
        {vues.map((q) => (
          <CarteQuestion key={`${q.n}-${q.posee}`} q={q} projets={projets} instance={v.instance} stock={stock} enCours={enCours.includes(q.n)} message={messages[q.n]} envoyer={envoyer} />
        ))}
      </div>
      {dernier && !v.questions.some((q) => q.n === dernier.n) ? <p className={`q-message q-dernier ${dernier.bon ? 'q-bon' : 'q-mauvais'}`} role="status">{dernier.texte}</p> : null}
      <Historique v={v} />
    </div>
  );
}

function Questions(): ReactNode {
  const v = useSujet<VueListe>('questions.liste');
  const ecoute = useSujet<Ecoute>('questions.ecoute');
  const projets = useProjets();
  if (!v) return <p className="vide">en attente de données…</p>;
  return <PageQuestions v={v} ecoute={ecoute} projets={projets} />;
}

export const onglets: OngletsModule = { questions: Questions };
