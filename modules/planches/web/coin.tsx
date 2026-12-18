// Section « Coin du maire », rendue par la coque en tête de l'onglet Aujourd'hui (manifeste :
// sections, place tete) : la planche épinglée dans le même cadre isolé que l'onglet Planches, les
// notes rapides du maire, sa dernière réponse et la boîte de commentaire. Rien n'est rendu sans
// planche ni note : Aujourd'hui reste tel quel. Les notes sont du texte (pre-wrap), jamais du HTML
// ni du Markdown. Un seul maire : « Répondre » ouvre l'onglet Maire avec la citation, sans rien envoyer.
// Plusieurs maires (#94, WI-6) : un titre par projet, dessous un coin par maire (`CoinMaire`, sans état partagé) ; le lien de
// citation est retiré (D-8, H-3 : une citation ne tombe pas chez un autre maire) : le nom d'une note s'accroche au commentaire
// du coin, dont le relais va au maire de la planche, ou, sans planche, un lien mène à la conversation du maire du coin.
import { useEffect, useId, useMemo, useRef } from 'react';
import { Heure, Markdown, useComptesProjet, useFiltreProjet, useProjets, useSujet } from '@gc-cockpit/coeur';
import { lienRepondreNote, nomNote } from './cadre.ts';
import { BoiteCommentaire, CadrePlanche, useAccroche, useLot } from './planche.tsx';
import { comptesCoins, grouperCoins, lienConversationMaire, plusieursMaires, type CoinDuMaire, type GroupeCoins } from './projet-coin.ts';
import './planches.css';

interface Note {
  id: string;
  texte: string;
  ts: number;
}
interface VueCoin {
  rev?: number;
  erreur?: string;
  maire?: string; // identité `<projet>/<maire>` : seulement dans `coins`, avec plusieurs maires
  id?: string;
  planche?: { id: string; titre: string; maj: number; rev: number } | null;
  reponse?: { texte: string; ts: number };
  pastilles?: [string, string, string][]; // fils ouverts de la planche épinglée (fils.ts)
  notes?: Note[];
  autres?: number;
}

interface VueSujet {
  rev: number;
  erreur?: string;
  coins?: VueCoin[];
}

export function Coin() {
  const st = useSujet<VueSujet & VueCoin>('planches.coin');
  const projets = useProjets();
  const plusieurs = plusieursMaires(projets);
  // Les groupes ne changent qu'avec la valeur reçue ou la config (avant tout retour : les hooks gardent leur ordre).
  const groupes = useMemo<GroupeCoins<VueCoin>[]>(() => (st ? grouperCoins<VueCoin>(st, projets) : []), [st, projets]);
  // Filtre de projet (#95, BR-18) : un coin non vide compte pour 1 dans la puce de son projet (un seul maire : la planche épinglée).
  const comptes = useMemo(() => comptesCoins(groupes), [groupes]);
  useComptesProjet('planches.coin', comptes);
  const { montre } = useFiltreProjet();
  const titre = useId();
  if (!st) return null;
  if (st.erreur) {
    // Un seul maire : le coin se tait quand un autre projet est choisi, comme avant ; plusieurs : l'erreur n'a pas de projet.
    if (!plusieurs && groupes[0] && !montre(groupes[0].projet)) return null;
    return (
      <section className="planches coin">
        <p className="down">⚠ {st.erreur}</p>
      </section>
    );
  }
  const visibles = groupes.filter((g) => montre(g.projet));
  return (
    <>
      {visibles.map((g, i) =>
        g.titre ? (
          <section key={g.projet} className="planches coin coins-projet" aria-labelledby={`${titre}-${i}`}>
            <h2 id={`${titre}-${i}`} className="titre-projet-coin">
              {g.nom}
            </h2>
            {g.coins.map((c) => (
              <CoinMaire key={c.identite} c={c} plusieurs />
            ))}
          </section>
        ) : (
          g.coins.map((c) => <CoinMaire key="seul" c={c} plusieurs={false} />)
        ),
      )}
    </>
  );
}

// Le coin d'un maire : crochets propres (accroche, lot, notes retirées), aucun état partagé avec un autre coin.
function CoinMaire({ c, plusieurs }: { c: CoinDuMaire<VueCoin>; plusieurs: boolean }) {
  const st = c.coin;
  const titre = useId();
  const { saisie, ancres, setAncres, surAncre } = useAccroche();
  const lot = useLot(st.planche?.id ?? ''); // avant tout retour : les hooks gardent leur ordre
  // une note retirée sort de la sélection (son nom, tant qu'aucune autre note ne le porte)
  const noms = useRef<Set<string>>(new Set());
  const recues = st.notes;
  useEffect(() => {
    const courants = new Set((recues ?? []).map((n) => nomNote(n.ts)));
    const partis = new Set([...noms.current].filter((x) => !courants.has(x)));
    noms.current = courants;
    if (partis.size) setAncres((s) => (s.some((a) => partis.has(a)) ? s.filter((a) => !partis.has(a)) : s));
  }, [recues, setAncres]);
  const p = st.planche ?? null;
  const notes = st.notes ?? [];
  if (!p && !notes.length) return null;
  const conversation = plusieurs ? lienConversationMaire(c.identite) : null;
  const contenu = (
    <article className="carte large planche">
      {plusieurs ? (
        <h3 id={titre} className="titre-coin-maire">
          {c.etiquette}
          {p ? (
            <span className="sp vide">
              {p.titre} · révision {p.rev} · mise à jour <Heure a={p.maj * 1000} />
            </span>
          ) : null}
        </h3>
      ) : (
        <h2 id={titre}>
          Coin du maire
          {p ? (
            <span className="sp vide">
              {p.titre} · révision {p.rev} · mise à jour <Heure a={p.maj * 1000} />
            </span>
          ) : null}
        </h2>
      )}
      {p ? <CadrePlanche p={p} ancres={ancres} lot={lot.lot} surAncre={surAncre} fils={st.pastilles} surFil={(f) => void (location.hash = `#planches/${encodeURIComponent(p.id)}/${f}`)} /> : null}
      {notes.length ? (
        <ol className="notes" aria-label="notes du maire">
          {notes.map((n) => {
            const nom = nomNote(n.ts);
            const pris = ancres.includes(nom);
            return (
              <li key={n.id}>
                <time dateTime={new Date(n.ts * 1000).toISOString()}>{nom.replace(/^note /, '')}</time>
                <span className="texte-note">{n.texte}</span>
                <span className="actions-note">
                  {p ? (
                    <button type="button" className="ghost" aria-pressed={pris} onClick={() => surAncre(nom)}>
                      {nom}
                    </button>
                  ) : null}
                  {!plusieurs ? (
                    <a href={lienRepondreNote(n)}>Répondre</a>
                  ) : !p && conversation ? (
                    <a href={conversation}>conversation de {c.etiquette}</a>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}
      {st.autres ? <p className="vide">et {st.autres} {st.autres > 1 ? 'notes plus anciennes' : 'note plus ancienne'}</p> : null}
      {p && st.reponse ? (
        <div className="fil-planche" aria-label="dernière réponse du maire">
          <div className="bulle maire">
            <p className="qui">maire</p>
            <Markdown texte={st.reponse.texte} />
            <span className="h">
              <Heure a={st.reponse.ts * 1000} />
            </span>
          </div>
          <a href={`#planches/${encodeURIComponent(p.id)}`}>fil complet ▸</a>
        </div>
      ) : null}
      {p ? <BoiteCommentaire p={p} ancres={ancres} setAncres={setAncres} saisie={saisie} lot={lot} /> : null}
    </article>
  );
  if (plusieurs) {
    return (
      <div className="coin-maire" role="group" aria-labelledby={titre}>
        {contenu}
      </div>
    );
  }
  return (
    <section className="planches coin" aria-labelledby={titre}>
      {contenu}
    </section>
  );
}
