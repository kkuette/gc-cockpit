Couvre : tickets (jeton des forges, GET seulement) et relevé de mise à jour du cœur.
Recettes : serveur/test/tickets.test.ts, serveur/test/mise-a-jour.test.ts

## Tickets

Tickets lit ses forges (GitLab, GitHub) en GET seulement et n'y écrit rien. Le jeton de chaque source est lu dans un fichier et ne part que dans son en-tête (`PRIVATE-TOKEN` ou `Authorization`) vers l'URL de cette source, sans redirection ni page suivante hors de cette origine. Il ne figure ni dans la vue, ni dans un message d'erreur, ni dans le journal (recette : `serveur/test/tickets.test.ts`). Le corps des tickets ne part pas vers la page. Aucun défaut de config ne nomme une forge, un groupe ou un projet.

## Relevé de mise à jour du cœur

Le relevé de mise à jour du cœur (`serveur/src/mise-a-jour.ts`) lit GitLab en GET seulement ; le jeton, lu dans un fichier à chaque relevé, ne part qu'en `PRIVATE-TOKEN` vers l'origine de `mise_a_jour.url`, sans redirection, et ne figure ni dans la vue, ni dans une erreur, ni dans le journal (la raison d'un échec vient d'une liste fermée de textes) ; aucun défaut ne nomme une forge, un groupe ou un projet ; aucune route HTTP, aucune installation depuis l'interface ;

la comparaison n'arrive à la page qu'après le `bonjour` (recette : `serveur/test/mise-a-jour.test.ts`).
