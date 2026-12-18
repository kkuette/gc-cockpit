// La rangée de puces de projet, sans état ni bus (#95) : ce que `PucesProjet` (puces-projet.tsx) rend une fois les groupes
// calculés. À part pour être rendue et testée sans connexion. Les libellés sont des nœuds texte React : le nom d'un projet
// (`<b>`, `&`) s'affiche tel quel, jamais en HTML.
import type { Groupe } from './filtre-projet.ts';

export function Puces({ groupes, choix, choisir }: { groupes: readonly Groupe[]; choix: string; choisir: (id: string) => void }) {
  return (
    <div className="puces-projet" role="group" aria-label="projets">
      {groupes.map((g) => (
        <button key={g.id} type="button" className={`puce-projet${g.id === choix ? ' on' : ''}`} aria-pressed={g.id === choix} onClick={() => choisir(g.id)}>
          {`${g.nom} (${g.compte})`}
        </button>
      ))}
    </div>
  );
}
