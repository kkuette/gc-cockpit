// Les racines de l'arbre, groupées par projet (#95). Pur : sans React ni cœur (le cœur ne s'importe pas sous node ; les deux
// jetons ci-dessous sont ceux du filtre commun, `web/src/coeur/filtre-projet.ts`, que web.test.ts compare quand il le trouve).
// Le filtre n'est qu'un affichage : le serveur garde et juge sur l'union des racines de tous les projets.
export const TOUS = '*';
export const SANS_PROJET = '-';

export interface RacineVue {
  indice: number;
  nom: string;
  chemin: string;
  projet?: unknown; // absent chez un serveur d'avant #95 : la racine est alors « sans projet »
}
export interface GroupeRacines {
  id: string; // id du projet, ou SANS_PROJET
  nom: string;
  racines: RacineVue[];
}
export interface ArbreRacines {
  groupes: GroupeRacines[];
  vide: boolean; // un projet est choisi et n'a aucune racine : la page dit « aucune racine pour ce projet »
}

// Les racines de chaque projet (dans l'ordre de la config, puis « sans projet »), restreintes au choix, dans l'ordre du
// serveur ; un groupe sans racine n'est pas rendu. `choix` : TOUS ou un id de groupe (celui que `useFiltreProjet` rend ;
// la page donne TOUS quand la rangée n'est pas active).
export function grouperRacines(racines: readonly RacineVue[], projets: readonly { id: string; nom: string }[], choix: string): ArbreRacines {
  const connu = (r: RacineVue) => (typeof r.projet === 'string' && projets.some((p) => p.id === r.projet) ? r.projet : SANS_PROJET);
  const tous: GroupeRacines[] = [...projets.map((p) => ({ id: p.id, nom: p.nom })), { id: SANS_PROJET, nom: 'sans projet' }].map((g) => ({ ...g, racines: racines.filter((r) => connu(r) === g.id) }));
  const groupes = tous.filter((g) => g.racines.length > 0 && (choix === TOUS || g.id === choix));
  return { groupes, vide: choix !== TOUS && groupes.length === 0 };
}
