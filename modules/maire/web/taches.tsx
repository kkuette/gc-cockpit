// Bloc « Tâches de fond » en tête de l'onglet Maire : commandes, surveillances, sous-agents et workflows lancés
// en arrière-plan par le maire, tirés de son transcript par le serveur du module (sujet `maire.taches`). Tout est
// rendu en nœuds React, jamais en HTML ; aucun chemin de fichier n'arrive jusqu'ici. « Demander l'arrêt » envoie un
// message au maire par `maire.envoyer` : le cockpit ne tue aucun processus. Textes sans DOM : fil.ts.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useChoisi, useCommandeMaire, useIdentite, useListe, useSujetMaire } from './choix.tsx';
import * as Reg from './reglages.ts';
import { adresseAgent, adresseMaire, analyser, visee } from './roster.ts';
import { ageTache, arbre, enCours, idSousAgent, libelleFinis, LIBELLE_SORTE, ligneAgent, lienSousAgent, messageArret, SERIE_SORTE, texteDetail, texteEtat, type NoeudTache, type TacheVue } from './fil.ts';

export interface VueTaches {
  now: number; // horloge du serveur, ms
  taches: TacheVue[];
  finis?: TacheVue[]; // sous-agents finis de la session, les plus récents (un serveur plus ancien ne les envoie pas)
  nFinis?: number; // leur total
}

const CONFIRMER_MS = 6000; // la confirmation retombe seule

type EtatArret = 'repos' | 'confirmer' | 'envoi' | 'envoye' | { erreur: string };

function Arret({ t }: { t: TacheVue }) {
  const commande = useCommandeMaire();
  const [etat, setEtat] = useState<EtatArret>('repos');
  const confirmer = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (etat !== 'confirmer') return;
    confirmer.current?.focus();
    const r = setTimeout(() => setEtat('repos'), CONFIRMER_MS);
    return () => clearTimeout(r);
  }, [etat]);
  const envoyer = () => {
    setEtat('envoi');
    commande('maire.envoyer', { message: messageArret(t) }).then(
      () => setEtat('envoye'),
      (e: Error) => setEtat({ erreur: e.message }),
    );
  };
  if (etat === 'confirmer' || etat === 'envoi')
    return (
      <span className="arret">
        Envoyer au maire ?
        <button type="button" ref={confirmer} disabled={etat === 'envoi'} onClick={envoyer}>
          Confirmer
        </button>
        <button type="button" className="ghost" disabled={etat === 'envoi'} onClick={() => setEtat('repos')}>
          Annuler
        </button>
      </span>
    );
  if (etat === 'envoye') return <span className="arret" role="status">demande envoyée</span>;
  return (
    <span className="arret">
      <button type="button" className="ghost" onClick={() => setEtat('confirmer')}>
        Demander l’arrêt
      </button>
      {typeof etat === 'object' ? <span className="erreur" role="alert">{etat.erreur}</span> : null}
    </span>
  );
}

// Côte à côte (#61) : la colonne tient la hauteur de la page et se replie en bande ; l'état replié est celui de la page
// (retenu par navigateur). En pile, rien de tout cela : le bloc s'ouvre à chaque chargement.
export interface CoteACote {
  droite: boolean; // colonne à droite de la conversation
  replie: boolean;
  setReplie: (r: boolean) => void;
  poignee: ReactNode;
}

// Poignée verticale entre les deux colonnes, sur le modèle de celle du panneau (web/src/largeur.ts, app.tsx) : souris
// (tirer), clavier (← →, 24 px, dans le sens où la colonne grandit), double clic = défaut. `page` = largeur de la page.
export function Poignee({ l, page, droite, poser, retenir, oublier }: { l: number; page: number; droite: boolean; poser: (l: number) => void; retenir: (l: number) => void; oublier: () => void }) {
  const depuis = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.parentElement!.getBoundingClientRect();
    return Reg.bornerTaches(droite ? r.right - e.clientX : e.clientX - r.left, r.width);
  };
  return (
    <div
      className="taches-poignee"
      role="separator"
      aria-orientation="vertical"
      aria-label="largeur des tâches de fond"
      aria-valuenow={l}
      aria-valuemin={Reg.TACHES.min}
      aria-valuemax={Reg.tachesMax(page)}
      tabIndex={0}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && poser(depuis(e))}
      onPointerUp={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        retenir(depuis(e)); // pas l'état : le dernier rendu peut retarder
      }}
      onKeyDown={(e) => {
        const sens = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!sens) return;
        e.preventDefault();
        retenir(Reg.bornerTaches(l + (droite ? -sens : sens) * Reg.TACHES.pas, page));
      }}
      onDoubleClick={oublier}
    />
  );
}

// L'horloge du serveur ramenée à celle du navigateur, au tic d'une seconde : `decal` est fixé à l'arrivée d'une vue
// (BR-009). Sert aux âges des lignes et à l'en-tête d'une conversation de sous-agent.
export function useHorloge(now: number | undefined): number {
  const [tic, setTic] = useState(() => Date.now());
  const decal = useMemo(() => (now == null ? 0 : now - Date.now()), [now]); // eslint-disable-line react-hooks/purity
  useEffect(() => {
    const t = setInterval(() => setTic(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return tic + decal;
}

// Une ligne du bloc. Un sous-agent mène à sa conversation (`#maire-agent/<id>`, lecture seule, à côté du maire) : sa
// description en est le lien ; type, modèle et nombre d'actions suivent sous la ligne.
function LigneTache({ n, maintenant, noms }: { n: NoeudTache; maintenant: number; noms: Map<string, string> }) {
  const { t, enfants } = n;
  const identite = useIdentite();
  const parent = t.parent ? noms.get(t.parent) : undefined; // à la racine d'une liste alors que son parent est dans l'autre
  const detail = texteDetail(t);
  const age = ageTache(t, maintenant);
  const agent = t.sorte === 'sous-agent' ? ligneAgent(t) : '';
  const lien = t.sorte === 'sous-agent' && idSousAgent(lienSousAgent(t.id)) !== null;
  return (
    <li className={`tache k-${SERIE_SORTE[t.sorte] ?? 's1'}`}>
      <span className="sorte">{LIBELLE_SORTE[t.sorte] ?? t.sorte}</span>
      <span className="desc" title={t.description}>
        {lien ? <a href={adresseAgent(identite, t.id)}>{t.description}</a> : t.description}
      </span>
      <span className={`etat ${t.etat}`}>
        {texteEtat(t)}
        {age ? <span className="age"> · {age}</span> : null}
      </span>
      {agent ? <span className="detail agent">{agent}</span> : null}
      {parent ? <span className="detail">lancé par « {parent} »</span> : null}
      {detail ? <span className="detail">{detail}</span> : null}
      {t.sortie?.length ? (
        <details className="sortie">
          <summary>sortie ({t.sortie.length} ligne{t.sortie.length > 1 ? 's' : ''})</summary>
          <pre>{t.sortie.join('\n')}</pre>
        </details>
      ) : null}
      {t.etat === 'en_cours' ? <Arret t={t} /> : null}
      {enfants.length ? (
        <ul className="enfants">
          {enfants.map((e) => (
            <LigneTache key={e.t.id} n={e} maintenant={maintenant} noms={noms} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function TachesDeFond({ cote }: { cote?: CoteACote }) {
  const vue = useSujetMaire<VueTaches>('maire.taches');
  const { liste } = useListe();
  const id = useChoisi(liste); // le maire de ce bloc : seule l'adresse qui le vise ouvre le bloc
  const [ouvertPile, setOuvert] = useState(true);
  const ouvert = cote ? !cote.replie : ouvertPile;
  const setReplie = cote?.setReplie;
  const [ancre, setAncre] = useState(0);
  const section = useRef<HTMLElement>(null);
  const titre = useRef<HTMLHeadingElement>(null);
  const taches = useMemo(() => vue?.taches ?? [], [vue]);
  const finis = useMemo(() => vue?.finis ?? [], [vue]);
  const visible = taches.length > 0 || finis.length > 0;
  const maintenant = useHorloge(vue?.now); // le tic fait avancer les âges
  const noms = useMemo(() => new Map([...taches, ...finis].map((t) => [t.id, t.description])), [taches, finis]);
  const arbreTaches = useMemo(() => arbre(taches), [taches]);
  const arbreFinis = useMemo(() => arbre(finis), [finis]);

  // `#maire/taches` (le bouton du bandeau) ou `#maire/<projet>/<maire>/taches` ouvre le bloc du maire visé et l'amène à
  // l'écran ; l'adresse revient ensuite à celle du maire (`#maire` pour le maire d'origine), pour qu'un nouveau clic sur le
  // bouton change de nouveau l'adresse. `useAncre` du cœur ne lit que le premier segment : l'onglet ne change pas. Le bloc
  // d'un autre maire laisse l'adresse en place : celui qu'elle vise la consomme (D-6 : `#maire/taches` vise le maire choisi
  // s'il a des tâches, sinon le premier qui en a). Sans tâche à montrer, l'ancre reste en attente.
  useEffect(() => {
    if (!visible) return;
    const suivre = () => {
      const a = analyser(location.hash, liste);
      if (a?.genre !== 'taches' || visee(a, id, liste) !== id) return;
      setOuvert(true);
      setReplie?.(false); // côte à côte : la bande se déplie ; montrée au rendu suivant (l'effet ci-dessous)
      setAncre((n) => n + 1);
      history.replaceState(null, '', adresseMaire(id));
    };
    suivre();
    addEventListener('hashchange', suivre);
    return () => removeEventListener('hashchange', suivre);
  }, [visible, setReplie, liste, id]);
  useEffect(() => {
    if (!ancre) return;
    section.current?.scrollIntoView({ block: 'nearest' });
    titre.current?.focus();
  }, [ancre]);

  if (!vue || !visible) return null;
  if (cote?.replie)
    return (
      <button type="button" className="taches-bande" aria-expanded={false} onClick={() => cote.setReplie(false)}>
        Tâches de fond · {enCours(taches)} en cours
      </button>
    );
  const bloc = (
    <section className={cote ? 'taches cote' : 'taches'} ref={section} aria-labelledby="taches-titre">
      <h2 id="taches-titre" tabIndex={-1} ref={titre}>
        <button type="button" aria-expanded={ouvert} aria-controls="taches-liste" onClick={() => (cote ? cote.setReplie(true) : setOuvert((o) => !o))}>
          Tâches de fond · {enCours(taches)} en cours
        </button>
      </h2>
      <ul id="taches-liste" hidden={!ouvert}>
        {arbreTaches.map((n) => (
          <LigneTache key={n.t.id} n={n} maintenant={maintenant} noms={noms} />
        ))}
      </ul>
      {finis.length ? (
        // Les sous-agents finis restent visibles tant que vit la session du maire : repliés, hors du compte des tâches en cours.
        <details className="finis" hidden={!ouvert}>
          <summary>{libelleFinis(vue?.nFinis ?? finis.length, finis.length)}</summary>
          <ul>
            {arbreFinis.map((n) => (
              <LigneTache key={n.t.id} n={n} maintenant={maintenant} noms={noms} />
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
  if (!cote) return bloc;
  return cote.droite ? (
    <>
      {cote.poignee}
      {bloc}
    </>
  ) : (
    <>
      {bloc}
      {cote.poignee}
    </>
  );
}
