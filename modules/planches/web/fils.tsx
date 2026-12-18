// Les commentaires d'une planche, regroupés en fils (#52) : le fil « général » (les messages sans fil,
// dont toutes les lignes d'avant les fils), puis un fil par commentaire du user avec les réponses du
// maire. Un fil ouvert montre son bouton « résoudre » ; un fil résolu se replie et se rouvre. La
// pastille d'un fil dans le cadre le désigne (`ouvert`) : il est amené à l'écran. Le texte est rendu
// par Markdown (nœuds React, jamais du HTML).
import { useEffect, useRef, useState } from 'react';
import { commande, Markdown } from '@gc-cockpit/coeur';
import { nommer } from '../commentaire.ts';
import type { FilGroupe } from '../fils.ts';

export interface MessageVue {
  auteur: 'user' | 'maire';
  texte: string;
  ts: number;
  ancres?: string[];
  lot?: { rang: number; taille: number };
  fil?: string;
  rev?: number;
}

const heure = (s: number) => new Date(s * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const complete = (s: number) => new Date(s * 1000).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'medium' });

function Bulle({ m }: { m: MessageVue }) {
  return (
    <div className={`bulle ${m.auteur === 'maire' ? 'maire' : 'toi'}`}>
      <p className="qui">
        {m.auteur}
        {m.lot ? ` · ${m.lot.rang}/${m.lot.taille}` : null}
        {m.ancres ? (
          <>
            {' · '}
            <span className="ancre">{nommer(m.ancres)}</span>
          </>
        ) : null}
      </p>
      <Markdown texte={m.texte} />
      <time className="h" title={complete(m.ts)}>
        {heure(m.ts)}
      </time>
    </div>
  );
}

// Titre d'un fil : « #2 · révision 3 · point « a » », ou « fil #2 » seul.
const titreFil = (f: FilGroupe<MessageVue>) => [`fil #${f.rang}`, f.rev ? `révision ${f.rev}` : '', f.ancres.length ? nommer(f.ancres) : 'planche entière'].filter(Boolean).join(' · ');

export function FilsPlanche({
  p,
  general,
  fils,
  ouvert,
}: {
  p: { id: string; titre: string; fil: MessageVue[] };
  general: MessageVue[];
  fils: FilGroupe<MessageVue>[];
  ouvert: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const noeuds = useRef(new Map<string, HTMLElement>());
  // le fil désigné par sa pastille vient à l'écran
  useEffect(() => {
    const el = ouvert ? noeuds.current.get(ouvert) : undefined;
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      el.focus({ preventScroll: true });
    }
  }, [ouvert]);
  const basculer = (fil: string, resolu: boolean) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    commande('planches.resoudre', { id: p.id, fil, resolu })
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  const ref = (id: string) => (el: HTMLElement | null) => {
    if (el) noeuds.current.set(id, el);
    else noeuds.current.delete(id);
  };
  const bouton = (f: FilGroupe<MessageVue>) => (
    <button type="button" className="ghost" disabled={busy} onClick={() => basculer(f.id, !f.resolu)} aria-label={`${f.resolu ? 'rouvrir' : 'résoudre'} le fil #${f.rang}`}>
      {f.resolu ? 'rouvrir' : 'résoudre'}
    </button>
  );
  return (
    <div className="fil-planche" aria-label={`commentaires de la planche ${p.titre}`}>
      {err ? <p className="down">⚠ {err}</p> : null}
      {p.fil.length ? null : (
        <p className="vide">
          Aucun commentaire. Un clic sur un élément nommé de la planche s’y accroche ; plusieurs clics, plusieurs éléments
          pour un même commentaire.
        </p>
      )}
      {general.length ? (
        <section className="un-fil" aria-label="fil général">
          {fils.length ? <h3 className="titre-fil">général</h3> : null}
          {general.map((m, i) => (
            <Bulle key={i} m={m} />
          ))}
        </section>
      ) : null}
      {fils
        .filter((f) => !f.resolu)
        .map((f) => (
          <section key={f.id} ref={ref(f.id)} tabIndex={-1} className={f.id === ouvert ? 'un-fil choisi' : 'un-fil'} aria-label={titreFil(f)}>
            <h3 className="titre-fil">
              {titreFil(f)} {bouton(f)}
            </h3>
            {f.messages.map((m, i) => (
              <Bulle key={i} m={m} />
            ))}
          </section>
        ))}
      {fils
        .filter((f) => f.resolu)
        .map((f) => (
          <details key={f.id} className="un-fil resolu">
            <summary>
              {titreFil(f)} · résolu · {f.messages.length} message{f.messages.length > 1 ? 's' : ''}
            </summary>
            {bouton(f)}
            {f.messages.map((m, i) => (
              <Bulle key={i} m={m} />
            ))}
          </details>
        ))}
    </div>
  );
}
