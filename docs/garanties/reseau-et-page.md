Couvre : écoute réseau, relais et accès à la page ; ressources externes ; rendu du markdown en nœuds React.
Recettes : serveur/test/ecoute.test.ts, serveur/test/reseau.test.ts, serveur/test/securite.test.ts, web/test/markdown.test.ts

## Écoute, relais et accès à la page

Écoute sur 127.0.0.1 par défaut ; une autre adresse seulement avec une liste de relais (`relais`, `noms`, `relais_jeton_fichier` et `utilisateurs` ensemble, tous obligatoires), jamais `0.0.0.0` ni `::` ; `clients` n'existe plus (refusé au démarrage). **Pas de jeton de navigateur** (#88) : en bouclage, l'adresse et Host/Origin ;

derrière un relais de confiance, l'authentification faite à l'entrée web : requête venue d'une adresse de `relais`, jeton du relais (`X-Relais-Jeton`) et identité de `utilisateurs` dans l'en-tête d'identité (`Remote-User`, réglable), sinon refus journalisé sans secret. L'en-tête d'identité n'est lu que dans ce mode et que d'un relais listé ; aucun autre en-tête de relais n'est lu (`X-Forwarded-*`, `Forwarded`…) ;

un nom d'hôte n'est admis que présenté par un relais authentifié (la classe d'une requête vient de l'adresse de sa socket) ; Host et Origin vérifiés (Origin exigée à l'ouverture de la WebSocket) ; aucune donnée avant le `bonjour` (version du protocole) ; trames de 64 Kio au plus, enveloppe et arguments de commande validés par schéma ; aucun en-tête CORS.

## Aucune ressource externe à l'exécution

Aucune ressource externe à l'exécution : pas de CDN, polices système ; le seul script en ligne est l'import map, admis par son empreinte dans la CSP.

## Markdown rendu en nœuds React

Le markdown se rend en nœuds React, jamais en HTML.
