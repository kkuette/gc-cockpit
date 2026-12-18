// Mode appel, étape 2 (gc-cockpit#135) : les bornes du délai de fin de tour, partagées par le serveur (`voix-cle.ts`, refus au chargement) et la page (`web/`),
// sans import de `node:`. À la racine du module et non sous `web/` : l'installation ne copie pas les sources web, le serveur doit pouvoir les importer.
// Sous 500 ms une respiration coupe la phrase ; au-delà de 5 s la réponse traîne plus que la cible de l'envoi à la voix ; 1 500 ms laisse une hésitation courte.
export const FIN_TOUR_DEFAUT_MS = 1500;
export const FIN_TOUR_MIN_MS = 500;
export const FIN_TOUR_MAX_MS = 5000;

export const finTourAdmis = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= FIN_TOUR_MIN_MS && (v as number) <= FIN_TOUR_MAX_MS;
