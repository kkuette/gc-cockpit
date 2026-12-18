// Les lecteurs stricts de la vue d'un maire pour le mode appel (gc-cockpit#121, #126, #135) : le serveur publie des champs additifs, la page ne les
// relit que sous leur forme exacte. Toute autre valeur, ou le champ absent : rien n'est offert.
import { finTourAdmis } from '../regles-micro.ts';

// #121 : le mode appel n'est offert que si le serveur publie `appel_permis: true` (clé `voix` de ce maire).
export const appelPermis = (m: { appel_permis?: unknown }): boolean => m.appel_permis === true;
// #126 : les voix distantes du navigateur ne sont admises que si le serveur publie `appel_distantes: true` avec `appel_permis: true` (config de l'instance,
// jamais de la page).
export const appelDistantes = (m: { appel_permis?: unknown; appel_distantes?: unknown }): boolean => m.appel_permis === true && m.appel_distantes === true;
// #135 : le micro est offert si le serveur publie, avec `appel_permis: true`, un délai de fin de tour entier dans les bornes (celui de CE maire) ;
// `null` sinon. Les bornes sont celles du serveur (`regles-micro.ts`).
export const appelMicro = (m: { appel_permis?: unknown; appel_micro?: unknown }): number | null => (m.appel_permis === true && finTourAdmis(m.appel_micro) ? m.appel_micro : null);
