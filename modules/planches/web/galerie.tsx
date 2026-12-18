// Galerie de l'onglet Planches (gc-cockpit#51) : une carte par planche, dans l'ordre que le serveur
// donne (épinglées en tête, puis de la plus récente à la plus ancienne) : aperçu réduit, icône,
// titre, description, maire (plusieurs maires seulement), date de publication, révision et nombre de messages. Le titre est le lien
// (`#planches/<id>`), étiré sur toute la carte ; description et titre sont du texte React, jamais du HTML.
import { Heure } from '@gc-cockpit/coeur';
import { ICONES } from '../icones.ts';
import { Apercu } from './apercu.tsx';
import { etiquetteMaire } from './projet-coin.ts';

export interface PlancheCarte {
  id: string;
  titre: string;
  maj: number;
  rev: number;
  fil: unknown[];
  description?: string;
  icone?: string;
  epinglee?: boolean;
  maire?: string; // identité `<projet>/<maire>` : seulement avec plusieurs maires (#94)
  maireRetire?: boolean; // le maire de la planche n'est plus dans la config
}

export function Icone({ mot }: { mot: string }) {
  const d = Object.hasOwn(ICONES, mot) ? ICONES[mot] : undefined;
  if (!d) return null;
  return (
    <svg className="galerie-icone" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export function Galerie({ planches, ouverte }: { planches: PlancheCarte[]; ouverte?: string }) {
  return (
    <section className="carte large galerie" aria-label="galerie des planches">
      <h2>Planches ({planches.length})</h2>
      <ul className="galerie-grille">
        {planches.map((p) => {
          const n = p.fil.length;
          const maire = p.maireRetire === true ? 'maire retiré' : etiquetteMaire(p.maire); // jamais d'étiquette à un seul maire (BR-9)
          return (
            <li key={p.id} className={`galerie-carte${p.id === ouverte ? ' ouverte' : ''}${p.epinglee ? ' epinglee' : ''}`}>
              <Apercu id={p.id} rev={p.rev} titre={p.titre} />
              <div className="galerie-infos">
                <b className="galerie-titre">
                  {p.icone ? <Icone mot={p.icone} /> : null}
                  <a href={`#planches/${p.id}`} aria-current={p.id === ouverte ? 'true' : undefined}>
                    {p.titre}
                  </a>
                  {p.epinglee ? <span className="galerie-pastille">épinglée</span> : null}
                </b>
                {maire ? <span className="galerie-maire">{maire}</span> : null}
                {p.description ? <p className="galerie-desc">{p.description}</p> : null}
                <span className="galerie-s">
                  publiée <Heure a={p.maj * 1000} /> · rév. {p.rev} · {n} message{n > 1 ? 's' : ''}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
