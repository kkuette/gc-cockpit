// La colonne des maires de l'onglet Maire (#101) : un titre par projet, une ligne par maire (état, ce qu'il fait ou demande, tâches de
// fond, non lus), à gauche du fil. Hors de `Chat` : changer de maire ne la remonte pas, le focus reste sur son radio. Sous ETROIT, elle
// se replie sur le maire choisi (réducteur pur `reduireReplie`, lignes.ts). Les règles pures sont dans lignes.ts et roster.ts, testées
// sous node ; ce fichier ne fait que les poser sur React.
//
// Elle lit aussi le magasin d'envois (`envois.ts`, #105) pour dire « envoi échoué » sur la ligne d'un maire dont un envoi a échoué sans
// qu'on y soit revenu ; elle n'écrit jamais dedans.
// Aucune commande, aucun bouton d'envoi, aucun « tous » (BR-022) : choisir un maire passe par `choisirDepuisSelecteur`, comme le
// sélecteur du panneau (même adresse, même choix mémorisé, remontage du chat par sa clé).
import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { choisirDepuisSelecteur } from './choix.tsx';
import { envois } from './envois.ts';
import {
  REPLIE_INITIAL,
  bilanVus,
  etatDe,
  initiale,
  ligneDe,
  lireVu,
  marquerLu,
  nomAccessible,
  plurielNonLus,
  plurielTaches,
  reduireReplie,
  resume,
  ecrireVu,
  type MemoireVus,
} from './lignes.ts';
import { avecSelecteur, explicite, groupes, pastilles, tous, type ListeMaires } from './roster.ts';
import './colonne.css';

const stockage = (): Storage | undefined => {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
};
// Quand le stockage refuse, les `vu` de cette page se tiennent ici, comptés depuis le chargement (EX-014).
const memoire: MemoireVus = new Map();

// ── Page visible ? (D-6) ────────────────────────────────────────────────────────────────────────────
const estVisible = (): boolean => typeof document === 'undefined' || document.visibilityState === 'visible';
const suivreVisible = (f: () => void) => {
  document.addEventListener('visibilitychange', f);
  return () => document.removeEventListener('visibilitychange', f);
};
const useVisible = (): boolean => useSyncExternalStore(suivreVisible, estVisible, () => true);

// D-6 : appelé dans `Chat`, page ou panneau. Le maire dont le fil est monté, page visible, a son `vu` remis au compteur publié à chaque
// publication et au retour de visibilité. Le panneau n'a pas de colonne mais écrit cette clé aussi (le choix est partagé : même fil).
// Sans deux maires, aucun effet (BR-003). La colonne, elle, force 0 pour le choisi (PRÉCISION 2) : ce hook n'écrit que le stockage.
export function useMarquerLu(liste: ListeMaires | null, id: string | null): void {
  const maires = useMemo(() => tous(liste), [liste]);
  useEffect(() => {
    if (id === null) return;
    const marquer = () => void marquerLu(stockage(), maires, id, estVisible(), memoire);
    marquer();
    return suivreVisible(marquer);
  }, [maires, id]);
}

// Les non lus de chaque maire (D-5) et les écritures à faire (bilan pur de lignes.ts). Le choisi vaut 0 quand la page est visible ;
// les autres se comptent depuis le dernier vu retenu.
function useNonLus(liste: ListeMaires | null, choisi: string | null): (identite: string) => number {
  const visible = useVisible();
  const bilan = useMemo(
    () => bilanVus(tous(liste), (identite) => lireVu(stockage(), identite, memoire), choisi, visible),
    [liste, choisi, visible],
  );
  useEffect(() => {
    for (const w of bilan.ecritures) ecrireVu(stockage(), w.id, w.vu, memoire);
  }, [bilan]);
  return (identite) => bilan.nonLus.get(identite) ?? 0;
}

// Les durées (« il y a 2 h ») avancent d'une minute à l'autre, dans la colonne seule (BR-008). Secondes, horloge du navigateur (OQ-006).
function useMaintenant(): number {
  const [t, setT] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const i = setInterval(() => setT(Math.floor(Date.now() / 1000)), 60_000);
    return () => clearInterval(i);
  }, []);
  return t;
}

const sansBarre = (identite: string): string => identite.replace('/', '.');

// ── La colonne (D-7 à D-10) ─────────────────────────────────────────────────────────────────────────
export function ColonneMaires({ liste, id, etroit }: { liste: ListeMaires | null; id: string | null; etroit: boolean }) {
  const maintenant = useMaintenant();
  const nonLusDe = useNonLus(liste, id);
  const echoues = useSyncExternalStore(envois.abonner, envois.echecs, envois.echecs); // les maires dont un envoi a échoué sans retour (clé d'envois : `explicite(id) ?? ''`)
  const [repli, agir] = useReducer(reduireReplie, REPLIE_INITIAL);
  const bouton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (repli.focus === 'bouton') bouton.current?.focus();
  }, [repli]);
  if (!avecSelecteur(liste)) return null;
  const { projet: parProjet } = pastilles(liste);
  const projets = groupes(liste);
  const ouverte = !etroit || repli.ouvert;
  const idListe = 'col-maires-liste';
  const phrase = etroit && !repli.ouvert ? resume(projets, id, nonLusDe, (i) => echoues.has(explicite(i) ?? '')) : '';
  return (
    <nav
      className={etroit ? 'col-maires col-etroite' : 'col-maires'}
      aria-label="maires"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && etroit && repli.ouvert) {
          e.preventDefault();
          agir('echap');
        }
      }}
    >
      {etroit ? (
        <div className="col-repli">
          <button
            ref={bouton}
            type="button"
            className="col-changer"
            aria-expanded={repli.ouvert}
            aria-controls={idListe}
            onClick={() => agir(repli.ouvert ? 'echap' : 'ouvrir')}
          >
            Changer de maire
          </button>
          {phrase !== '' ? <span className="col-resume">{phrase}</span> : null}
        </div>
      ) : null}
      <div id={idListe} className="col-liste">
        {projets.map((p) => {
          const lignes = ouverte ? p.maires : p.maires.filter((m) => m.id === id);
          if (lignes.length === 0) return null;
          const n = parProjet.get(p.id) ?? 0;
          return (
            <div className="col-projet" key={p.id} role="group" aria-labelledby={`col-projet-${p.id}`}>
              <h3 id={`col-projet-${p.id}`} className="col-titre">
                {p.nom}
                {n > 0 ? (
                  <>
                    <span className="col-attente" aria-hidden="true">
                      {' '}
                      ●{n > 1 ? ` ${n}` : ''}
                    </span>
                    <span className="sr"> {n > 1 ? `${n} maires attendent une réponse` : 'un maire attend une réponse'}</span>
                  </>
                ) : null}
              </h3>
              <ul>
                {lignes.map((m) => {
                  const etat = etatDe(m);
                  const nl = nonLusDe(m.id);
                  const taches = plurielTaches(m.taches);
                  const lus = plurielNonLus(nl);
                  const echoue = m.id !== id && echoues.has(explicite(m.id) ?? ''); // le maire choisi est sous les yeux : pas de signal
                  const base = `col-${sansBarre(m.id)}`;
                  const decrit = [`${base}-sous`, taches !== '' ? `${base}-taches` : '', lus !== '' ? `${base}-nl` : '', echoue ? `${base}-echec` : ''].filter((x) => x !== '').join(' ');
                  return (
                    <li key={m.id} className={m.id === id ? 'choisi' : undefined}>
                      <label className="col-ligne">
                        <input
                          type="radio"
                          name="maire-colonne"
                          value={m.id}
                          checked={m.id === id}
                          aria-label={nomAccessible(m, p.nom, echoue)}
                          aria-describedby={decrit}
                          onChange={() => {
                            choisirDepuisSelecteur(m.id);
                            agir('choisir');
                          }}
                          onClick={() => {
                            if (m.id === id) agir('choisir'); // le maire déjà coché : pas de changement, mais la liste ouverte se replie
                          }}
                        />
                        <span className="col-av" aria-hidden="true">
                          {initiale(m.maire)}
                        </span>
                        <span className="col-nom">
                          {m.maire}
                          <span className={`col-etat ${etat.genre}`}>
                            {etat.signe} {etat.mot}
                          </span>
                        </span>
                        <span className="col-sous" id={`${base}-sous`}>
                          {ligneDe(m, maintenant)}
                        </span>
                        {taches !== '' || lus !== '' || echoue ? (
                          <span className="col-cpt">
                            {taches !== '' ? <span id={`${base}-taches`}>{taches}</span> : null}
                            {lus !== '' ? (
                              <span className="nl" id={`${base}-nl`}>
                                {lus}
                              </span>
                            ) : null}
                            {echoue ? (
                              <span className="echec" id={`${base}-echec`}>
                                envoi échoué
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </nav>
  );
}
