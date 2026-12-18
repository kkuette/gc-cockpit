// Bloc « Orders » de la vue Cartes de l'onglet City : une carte par order de la city (déclencheur, dernier et prochain
// passage, journal des prises de 24 h), puis l'entretien de Gas City replié en une ligne. Lecture seule : aucun
// bouton ne lance, suspend ou relance un order. Tout texte passe en enfant React, jamais en HTML ; aucun chemin ni
// `exec` n'arrive jusqu'ici. Toute la mise en forme est calculée par orders.ts (pur, testé sous node).
import { useEffect, useMemo, useState } from 'react';
import { useComptesProjet, useFiltreProjet, useSujet, type EtatSource } from '@gc-cockpit/coeur';
import { Carte } from './carte.tsx';
import type { VueChaines } from './chaines.ts';
import {
  declencheur,
  dernierPassage,
  entete,
  entretien,
  issue,
  journal,
  prochain,
  type ChaineOrders,
  type Entretien,
  type OrderVue,
  type TicketsOrders,
  type VueOrders,
} from './orders.ts';

const CLASSE = { ok: 'ok', echec: 'ko', aucune: 'off', off: 'off' } as const;

// Le signe accompagne toujours la couleur ; la valeur brute d'un échec est en infobulle.
function Signe({ o }: { o: OrderVue }) {
  const i = issue(o);
  return (
    <span className={CLASSE[i.etat]} title={i.bulle}>
      {i.signe} {i.mot}
    </span>
  );
}

function Journal({ o, chaines, tickets, maintenant }: { o: OrderVue; chaines: readonly ChaineOrders[]; tickets?: TicketsOrders; maintenant: number }) {
  const j = journal(o, chaines, tickets, maintenant);
  if (j.vide) return <p className="vide">{j.vide}</p>;
  return (
    <>
      <ol className="journal">
        {j.lignes.map((l) => (
          <li key={l.bead}>
            <span className="vide">{l.heure}</span>
            <b className="ref">{l.ref}</b>
            <span className="titre">{l.titre}</span>
            <span>{l.voie.voie ? `${l.voie.voie} ${l.voie.nom}` : l.voie.nom}</span>
            <span className="vide">{l.voie.resultat}</span>
            {l.nouveau ? <span className="badge">nouveau</span> : null}
          </li>
        ))}
      </ol>
      {j.reste > 0 ? <p className="vide">+ {j.reste} autres</p> : null}
    </>
  );
}

function CarteOrder({ o, controle, chaines, tickets, maintenant }: { o: OrderVue; controle: boolean; chaines: readonly ChaineOrders[]; tickets?: TicketsOrders; maintenant: number }) {
  return (
    <article className="order">
      <b>{o.nom}</b>
      {o.description ? <p className="vide">{o.description}</p> : null}
      <p className="stats">
        <span>{declencheur(o)}</span>
        {controle ? (
          <span>
            dernier {dernierPassage(o, maintenant)} <Signe o={o} />
          </span>
        ) : null}
        <span>prochain {prochain(o, maintenant, controle)}</span>
      </p>
      <Journal o={o} chaines={chaines} tickets={tickets} maintenant={maintenant} />
    </article>
  );
}

// `ouvert` n'est que l'état de départ ; le bouton natif bascule (Entrée et Espace), sans piège de focus.
export function LigneEntretien({ e, controle, maintenant, ouvert = false }: { e: Entretien; controle: boolean; maintenant: number; ouvert?: boolean }) {
  const [deplie, setDeplie] = useState(ouvert);
  return (
    <div className={e.rouge ? 'entretien rouge' : 'entretien'}>
      <button type="button" aria-expanded={deplie} aria-controls="orders-entretien" onClick={() => setDeplie(!deplie)}>
        <span aria-hidden="true">{deplie ? '▾' : '▸'}</span> {e.rouge ? '✗ ' : ''}
        {e.libelle}
      </button>
      <div id="orders-entretien" hidden={!deplie}>
        {e.groupes.map((g) => (
          <section key={g.role}>
            <h4>{g.libelle}</h4>
            <ul>
              {g.orders.map((o) => (
                <li key={o.scoped}>
                  <b>{o.nom}</b>
                  <span className="vide">{declencheur(o)}</span>
                  <span className="vide">{controle ? dernierPassage(o, maintenant) : 'passages inconnus'}</span>
                  <Signe o={o} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

export function BlocOrdersVue({
  v,
  chaines,
  tickets,
  source,
  maintenant,
  entretienOuvert,
}: {
  v: VueOrders | undefined;
  chaines: readonly ChaineOrders[];
  tickets?: TicketsOrders;
  source?: EtatSource;
  maintenant: number;
  entretienOuvert?: boolean;
}) {
  const t = v ? entete(v.orders) : null;
  const ent = v ? entretien(v.orders) : null;
  const controle = v?.controle ?? false;
  const dehors = v?.orders.filter((o) => o.famille === 'city') ?? [];
  return (
    <Carte
      titre="Orders"
      source={source}
      droite={t ? <span className={t.echecs ? 'ko' : undefined}>{t.echecs ? `✗ ${t.texte}` : t.texte}</span> : undefined}
    >
      <div className="orders">
        {!v ? <p className="vide">en attente des orders…</p> : null}
        {v?.lacunes?.length ? <p className="vide">lectures incomplètes : {v.lacunes.join(', ')}</p> : null}
        {dehors.map((o) => (
          <CarteOrder key={o.scoped} o={o} controle={controle} chaines={chaines} tickets={tickets} maintenant={maintenant} />
        ))}
        {ent ? <LigneEntretien e={ent} controle={controle} maintenant={maintenant} ouvert={entretienOuvert} /> : null}
      </div>
    </Carte>
  );
}

// L'horloge du navigateur : la vue des orders ne porte pas celle du serveur, et les âges se lisent à la minute.
function useMaintenant(): number {
  const [tic, setTic] = useState(() => Date.now());
  useEffect(() => {
    const r = setInterval(() => setTic(Date.now()), 15_000);
    return () => clearInterval(r);
  }, []);
  return tic;
}

export function BlocOrders() {
  const v = useSujet<VueOrders>('city.orders');
  const c = useSujet<VueChaines>('city.chaines');
  const tickets = useSujet<TicketsOrders>(c?.tickets ?? undefined);
  const source = useSujet<EtatSource[]>('coeur.sources')?.find((s) => s.nom === 'city.orders');
  const maintenant = useMaintenant();
  // #95 : le filtre de projet ne porte que sur les orders de la city (les cartes) ; l'entretien de Gas City (le pack) reste
  // entier et ne compte pas dans les puces.
  const { montre } = useFiltreProjet();
  const projets = useMemo(() => (v?.orders ?? []).filter((o) => o.famille === 'city').map((o) => o.projet), [v]);
  useComptesProjet('city.orders', projets);
  const filtree = useMemo(() => (v ? { ...v, orders: v.orders.filter((o) => o.famille !== 'city' || montre(o.projet)) } : v), [v, montre]);
  // Module city sans la source orders (ancienne version) : pas de bloc plutôt qu'une attente sans fin.
  if (!v && !source) return null;
  return <BlocOrdersVue v={filtree} chaines={c?.chaines ?? []} tickets={tickets} source={source} maintenant={maintenant} />;
}
