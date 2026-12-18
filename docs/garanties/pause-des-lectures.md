Couvre : pause des lectures quand aucun onglet n'est ouvert (regard, reprise, maire, limites, ce qui ne se met pas en pause).
Recettes : serveur/test/regard.test.ts, serveur/test/regard-instance.test.ts, modules/maire/test/pause.test.ts, serveur/test/securite.test.ts

## Pause des lectures quand aucun onglet n'est ouvert

### Regard et réglage

**Pause des lectures quand aucun onglet n'est ouvert** (#111 ; cœur, `maire` 0.17.0, `city` 0.13.2). Aucune lecture de Gas City ne part sans regard au-delà du délai de grâce. « Regardé » se décide à **un seul endroit** (`Cockpit.regarde()`, `serveur/src/serveur.ts`) : au moins un client passé par le `bonjour`, ou le dernier parti depuis moins de la grâce ; une socket sans `bonjour`, ou refusée, ne compte pas ; au départ, personne ne regarde.

Réglage : clé du cœur `regard: { pause, grace_s }` à la racine de `config.json` (`reglageRegard`, `serveur/src/forme-config.ts`) : `pause` booléen, **vrai par défaut** (`false` = l'instance est toujours regardée, comme avant #111), `grace_s` entier de **5 à 3 600**, **30** par défaut (avant #111 la grâce était de 15 min) ; **une config sans la clé** se lit « pause active, grâce de 30 s » ;

une valeur fautive donne une erreur de liste fermée qui nomme la clé et jamais la valeur (au démarrage la sous-clé fautive est retirée et le défaut s'applique ; à chaud la config est refusée et l'ancienne reste) ; `coeur.config` ne publie pas la clé ; ne pas appeler un module `regard`.

### Les deux formes et la reprise

**Les deux formes** : le cœur ne lance plus aucune **source déclarée** quand personne ne regarde (`city.*`, `tickets.*`, `usage.releve`, `questions.etat`…), et il dit l'état aux modules pour leurs **boucles propres** (`ctx.regarde()`, `ctx.surRegard(f)`, facultatifs dans le type ; message IPC `regard` envoyé juste avant `demarrer` puis à chaque changement, donc connu aussi après un rechargement à chaud ; avant tout message, ou chez un cœur d'avant, le module se croit regardé) ;

**un module qui ignore le signal tourne comme avant**. Une lecture en vol à la pause finit ou échoue à sa borne, sans relance. **Reprise** : à la première connexion (avant le `bienvenue`), chaque source due part aussitôt et porte `EtatSource.rafraichit: true` jusqu'au retour de sa lecture ; la page dit « en rafraîchissement » **en mots** (pouls, `Pastille`, cartes et lots de City, panneau du maire : « fil en rafraîchissement ») et ne compte pas la source « à jour » ;

un rechargement de page dans la grâce ne change **rien** (ni pause, ni signal, ni ligne de journal). `VERSION_CONTRAT` = 1, `VERSION_PROTOCOLE` = 2 et `package.json` (0.1.0) **ne bougent pas** : le contrat gagne des champs additifs, et la version du cœur est son commit.

### Maire, limite dite et City

**Maire** : chaque maire suspend son suivi de Gas City (relecture de la session, `/pending`, flux `/stream`, reprise d'une seconde) quand personne ne regarde **et** que rien ne le retient ; sont retenus un élément de la file du panneau qui peut avancer (tête sans erreur), un envoi en vol, un vidage, une annulation ou une modification, une commande en vol ; la coupure du flux est volontaire (ni erreur ni « reconnexion ») ;

une commande d'écriture qui arrive pendant la pause sans session connue attend la première relecture (10 s au plus, puis 503 comme avant) ; la session suivie une fois connue, `GET /sessions` n'est jamais lu. **Limite dite** : la pause n'est pas garantie tant qu'un élément attend dans la file du panneau (maire jamais libre, question ouverte qui attend le user) : le suivi reste actif, « dans le doute, pas de pause ».

**City** : une table bornée des racines de lot (`etat.lots`, #97) évite de relire leur graphe à chaque cycle.

### Ce qui ne se met pas en pause

**Ce qui ne se met pas en pause, une à une** : (1) la file du panneau du maire et son vidage, un message en file doit partir sans onglet ; (2) les envois en vol et le suivi de leur livraison (#105, #106) ; (3) les commandes qui se terminent d'elles-mêmes, relais des questions (`city.repondre`) et des planches (`maire.envoyer`, `repondre`, `approuver`) ; (4) ce qu'attend un outil du maire (CLI des planches et des questions), écrit dans des fichiers lus par des veilles **locales** qui ne lisent pas Gas City ;

(5) les veilles locales du maire (`pollFiles`, capture tmux de `majInvite`, `majTaches`, ménage des pièces), qui tiennent les gardes d'envoi ; (6) le relevé de mise à jour du cœur (`mise-a-jour.ts`, forge, jamais Gas City). Aucune garantie ne s'assouplit : City lit en GET seulement, aucune donnée avant le `bonjour`, la pause n'ajoute ni écriture ni lecture.

Recettes : `serveur/test/regard.test.ts`, `serveur/test/regard-instance.test.ts`, `modules/maire/test/pause.test.ts`, ajouts de `serveur/test/securite.test.ts` (jamais d'assouplissement d'une recette).
