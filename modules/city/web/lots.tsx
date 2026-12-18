// Section « Lots » de l'onglet Aujourd'hui (déclarée `sections` dans le manifeste de city, gc-cockpit#36) : le travail
// que la city fait hors de ses chaînes, lu dans le fichier d'état qu'elle tient. Rien ne part d'ici, et aucun chemin
// n'y arrive. Logique pure : lots.ts.
import { useEffect, useMemo, useState } from 'react';
import { useComptesProjet, useFiltreProjet, useSujet, type EtatSource } from '@gc-cockpit/coeur';
import type { Lot, VueLots } from '../lots.ts';
import { duree } from './chaines.ts';
import { age, lotsVisibles, MOT_ETAT, perime } from './lots.ts';

const SANS_LOTS: readonly unknown[] = [];

const BADGE: Record<Lot['etat'], string> = { en_cours: 'badge cours', fini: 'badge ok', tombe: 'badge ko' };

function LigneLot({ l, maintenant }: { l: Lot; maintenant: number }) {
  const details = [age(l, maintenant), l.modele].filter(Boolean).join(' · ');
  return (
    <li className="lots-ligne">
      <span className={BADGE[l.etat]}>{MOT_ETAT[l.etat]}</span> <b>{l.id}</b>
      {l.ticket ? <span className="vide"> · {l.ticket}</span> : null}
      {l.titre ? <span> — {l.titre}</span> : null}
      {details ? <span className="vide"> · {details}</span> : null}
      {l.resume ? <div className="vide lots-resume">{l.resume}</div> : null}
    </li>
  );
}

export function SectionLots() {
  const v = useSujet<VueLots>('city.lots');
  const source = useSujet<EtatSource[]>('coeur.sources')?.find((s) => s.nom === 'city.lots');
  const [tic, setTic] = useState(() => Date.now());
  // decal = horloge du serveur − horloge du navigateur, fixé à l'arrivée d'une vue ; le tic fait avancer les âges.
  const now = v?.now;
  const decal = useMemo(() => (now == null ? 0 : now - Date.now()), [now]); // eslint-disable-line react-hooks/purity
  useEffect(() => {
    const r = setInterval(() => setTic(Date.now()), 30_000);
    return () => clearInterval(r);
  }, []);
  // #95 : les comptes portent sur les lots que la section montrerait sans filtre (en cours, et finis des dernières 24 h)
  const { montre } = useFiltreProjet();
  const projets = useMemo(() => {
    if (!v?.configure) return SANS_LOTS;
    const tous = lotsVisibles(v, tic + decal);
    return [...tous.enCours, ...tous.finis].map((l) => l.projet);
  }, [v, tic, decal]);
  useComptesProjet('city.lots', projets);
  const erreur = source && source.etat !== 'ok' ? source.erreur : undefined;
  // Fichier absent dès le départ : pas encore de vue, la section ne montre que l'erreur.
  if (!v?.configure)
    return erreur && !v ? (
      <section className="chaines lots" aria-labelledby="lots-titre">
        <h2 id="lots-titre">Lots</h2>
        <p className="down">⚠ source injoignable : {erreur}</p>
      </section>
    ) : null;
  const maintenant = tic + decal;
  const { enCours, finis } = lotsVisibles({ ...v, lots: v.lots.filter((l) => montre(l.projet)) }, maintenant);
  return (
    <section className="chaines lots" aria-labelledby="lots-titre">
      <h2 id="lots-titre">Lots</h2>
      {erreur ? <p className="down">⚠ source injoignable : {erreur} — dernières données affichées</p> : null}
      {source?.rafraichit ? <p className="vide">en rafraîchissement : les lots affichés datent d'avant la reprise</p> : null}
      {perime(v, maintenant) ? <p className="down">⚠ l'état des lots n'a pas bougé depuis {duree(maintenant - (v.maj ?? maintenant))}</p> : null}
      {v.ecartes ? <p className="down">⚠ {v.ecartes} entrée{v.ecartes > 1 ? 's' : ''} invalide{v.ecartes > 1 ? 's' : ''}, écartée{v.ecartes > 1 ? 's' : ''}</p> : null}
      {!enCours.length && !finis.length ? <p className="vide">aucun lot en cours ni fini depuis 24 h</p> : null}
      {enCours.length ? (
        <ul className="lots-liste">
          {enCours.map((l, i) => (
            <LigneLot key={`${l.id}-${i}`} l={l} maintenant={maintenant} />
          ))}
        </ul>
      ) : null}
      {finis.length ? (
        <>
          <h3>Finis depuis 24 h</h3>
          <ul className="lots-liste">
            {finis.map((l, i) => (
              <LigneLot key={`${l.id}-${i}`} l={l} maintenant={maintenant} />
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
