Couvre : écritures vers la ville (commandes nommées, touches, gestes, run-shell), projets, plusieurs maires, colonne, envois gardés et mesurés, copies à l'octet, CLI installée.
Recettes : serveur/test/securite.test.ts, serveur/test/securite-gestes.test.ts, serveur/test/securite-relance.test.ts, serveur/test/projets.test.ts, serveur/test/reference-94.test.ts, serveur/test/maires-copies.test.ts, modules/maire/test/plusieurs.test.ts, modules/maire/test/gestes.test.ts, serveur/test/securite-tampons.test.ts

## Écritures vers la ville

### Commandes nommées

City lit Gas City en GET seulement ; les seules écritures vers la city sont les commandes du module maire, nommées une à une : `envoyer`, `repondre`, `approuver`, `annuler_claude`, `modifier_claude`, `interrompre`, `touches`, `geste` et `relancer` (`retirer` et `modifier` ne touchent que la file du panneau, état du module).

### `envoyer` : message d'office et message vocal

**`envoyer` couvre aussi le message d'office de la relance** (#120, `maire` 0.22.0) : ce message n'est pas une commande, il part par la voie d'envoi existante (`expedier`, origine `relance`), aucune commande nouvelle, aucun chemin d'écriture nouveau vers la ville. **`envoyer` couvre aussi le message vocal** (#121 étape 1, `maire` 0.23.0) : un champ booléen `vocal` de plus dans son schéma fermé, aucune commande nouvelle, aucun chemin d'écriture nouveau (la voie reste `expedier`, avec toutes ses gardes).

### Planches et relance

Les planches n'empruntent que `envoyer`, `repondre` et `approuver` par `ctx.commande` : jamais `touches` ni `geste` (#110 ; `serveur/test/securite-gestes.test.ts`).

`relancer` (#116) n'est acceptée que si la clé `relance` est allumée pour ce maire (#119 : sinon 403 avant tout appel à la ville) et n'appelle que `POST …/session/<sid>/kill` du superviseur, sans requête ni corps (jamais `?force`, jamais `reset`, `wake`, `stop`, `suspend`, `close`), sur la session que le module suit pour ce maire (`state.sid`, validé par `RE_ID`, l'adresse revérifiée avant l'appel), avec `X-GC-Request` et une `Idempotency-Key` tirée par le serveur ;

une relance par maire à la fois, 180 s au moins entre deux (`RELANCE_MIN_MS`) ; pendant la relance, toute écriture vers ce maire est refusée ; jamais appelée par une planche, une question ou une chaîne : la commande porte `seulementPage` et le registre refuse `ctx.commande` (`serveur/test/securite-relance.test.ts`).

### Par maire

**Par maire (#93)** : avec `projets`, chaque maire est une instance à part (`<projet>/<maire>`) ; les seize commandes qui visent un maire portent un champ `maire`, clé de recherche dans la table construite depuis la config, jamais un morceau de chemin, de commande ou d'argument tmux ; sans `maire` : l'identité d'origine `principal/maire` si elle est configurée, sinon le maire unique, sinon `400` (plusieurs maires sans identité d'origine) ; jamais un autre maire (#104, 0.16.1) ; identité inconnue : `404` ;

rien d'exécuté, aucune valeur recopiée ; aucune commande n'accepte une liste de maires ni ne diffuse.

### Touches, gestes et `run-shell`

Annuler, modifier et interrompre ne tapent dans le terminal du maire que des touches fixes (`Up`, `C-u`, `BSpace`, `Escape` : aucun texte venu de la page), seulement si la session est celle du maire, que la saisie est vide et qu'aucun dialogue, question, approbation ou invite n'est à l'écran ; **jamais deux Échap dans `interruptionMs` (3 s), de quelque origine qu'ils viennent (`interrompre`, `touches` `Escape`, `geste`), sauf les deux de `retour`** (#110 ;

gardes évaluées sur le terminal du maire visé, délai de 3 s par maire). `touches` ne tape dans le terminal du maire que des touches d'une liste fermée (`Up`, `Down`, `Left`, `Right`, `Enter`, `Escape`, `Tab`, `BTab`, `BSpace`, `Space`, les dix mêmes depuis #74) **sur tout écran de commande affiché au user** (prédicat `ecranCommande`, #110 : ni la saisie normale, ni une invite, ni une enquête, ni un tour ;

re-vérifié par une capture juste avant de taper) ou un texte littéral borné (4 096 caractères, `send-keys -l --`) sans caractère de contrôle, **seulement sur un écran à pied d'aide reconnu** (jamais sur une forme inconnue) ; `geste` ne tape que les touches de la table fermée `GESTES` (`fond` : `C-b` ; `retour` : deux `Escape` en une invocation constante `send-keys Escape ; run-shell 'sleep 0.2' ; send-keys Escape`, par processus, jamais par la liaison, saisie vide, au repos), jugées sur une capture de contrôle juste avant de taper ;

jamais `C-c` ; **le seul `run-shell` du module est cette ligne constante** (aucune valeur reçue n'y entre ; `Maire.tmux()` refuse tout élément `run-shell` qui n'est pas cette ligne ; le module ne construit aucune autre liste à `;`, et la garde ne cherche ni l'alias `run` ni les préfixes, pour ne pas refuser un texte tapé) ; aucune frappe libre ; ce qui est tapé n'est écrit dans aucun journal du cockpit (le journal ne note que « touche <nom> » ou « texte (N caractères) », l'écran capturé n'est pas journalisé).

## Projets

Projets (#96, `serveur/src/projets.ts`) : le cœur lit, valide et normalise la clé `projets` ; ses erreurs viennent d'une liste fermée de textes (`ERREURS`) qui nomment la clé et jamais la valeur ; `projets` fautif est refusé au démarrage (clé ignorée, erreur affichée) et à chaud (l'ancienne config reste) ; `maire`, `tickets.sources` et `documents.racines` avec `projets` sont refusés. `Contexte.projets` est gelé en profondeur ;

`coeur.config.projets` ne porte que ids, noms, rigs et ids des maires, **jamais** une valeur de config d'un maire (socket, accès, chemins), une source ni une racine (recettes : `serveur/test/securite.test.ts`, `serveur/test/projets.test.ts`). Le filtre de projet des vues communes (#95 : City, Tickets, Documents, coin d'Aujourd'hui) est un affichage, jamais une frontière : il ne décide d'aucun refus ni d'aucune commande, et « sans projet » n'est jamais caché.

## Plusieurs maires

### État de garde par maire

Plusieurs maires (#93, `modules/maire`) : aucun état de garde au niveau du module (session suivie, verrou des frappes, délai du second Échap, écran vu, saisie, images, file du panneau : champs de l'instance de chaque maire) ; deux maires d'une même city partagent le serveur tmux, donc le tampon de collage est nommé par identité (`cockpit-<pid>-<projet>.<maire>-<n>`, recette 12) ; le cache du catalogue de `file.ts` est par couple (maison, racine) ;

La recette 12 vit dans `serveur/test/securite-tampons.test.ts`.

`maire.maires` ne porte ni chemin, ni socket, ni clé de config, ni accès ; le journal préfixe chaque ligne de l'identité. Une config à `maire` seule reste identique à l'octet (recette 11, `modules/maire/test/fixtures/reference-93.json`).

### Planches, questions et chaînes

Planches, questions et chaînes (#94) : les trois modules qui écrivent par `maire.envoyer` disent à quel maire, **toujours une identité rejugée contre `ctx.projets`**, jamais une valeur de la page (schémas fermés) ; sans identité exploitable ils s'arrêtent avant d'appeler le module maire (ne jamais contourner par un repli « tous » ou « premier maire » tiré de rien : les seuls replis, documentés, vont au **premier maire** : méta de planche absente ou mal formée ;

question sans maire, ou dont le maire a été retiré de la config (BR-20) ; chaîne sans `gc.var.maire` ou dont la valeur est inconnue, vide, trop longue ou ambiguë, vers le premier maire **du projet du rig** (BR-26, BR-28). Le `409` ne vaut **que pour les planches** : la planche d'un maire retiré de la config est refusée avant tout débit (BR-36, D-6)).

### Réponse à une décision de ticket

Une réponse à une décision de ticket (clé `decision:<ref>:<chaîne>`, fabriquée par la page) va au maire de la chaîne retenue, par une table `id de chaîne → maire` que le serveur remplace à chaque lecture (`409` si la page en désigne un autre ; chaîne inconnue : `400`).

### Ordre des maires et notes du coin

Quand l'ordre des maires change, la planche du coin `planches.aujourdhui` est masquée si son maire n'est plus le premier ; ses **notes**, qui ne portent pas de maire, passent au nouveau premier maire, qui peut les lister et les retirer. À éviter : ne pas réordonner les maires d'un projet sans vider les notes du coin.

### Un seul maire

Un seul maire : aucun champ d'identité nouveau, publié ou envoyé (`suivi` et `livraisons` sont omis tant que la page ne les emploie pas).

### Colonne des maires

Colonne des maires (#101, 0.16.0) : `maire.maires` porte aussi `activite` (texte « en ce moment » : une ligne, au plus 120 caractères, **sans chemin, socket ni session**, nettoyé par `nettoyerTexte`), `dernier` et `messages`, publié au plus une fois par seconde (`regulateur.ts`) ; l'onglet sans colonne reste identique à l'octet (`modules/maire/test/fixtures/reference-101.json`) ; la colonne n'envoie rien ; `colonne.css` ne contient que des sélecteurs sous `.maires-page` ou `.col-maires`, `maire.css` ne change pas.

### Envoi gardé par maire

Envoi gardé par maire (#105, 0.16.2) : l'état d'un envoi de la page (bulles, réponse en vol, erreur, texte à rendre) vit dans `modules/maire/web/envois.ts`, par maire et hors de `Chat` (monté avec `key={id}`, il se démonte au changement de maire ou d'onglet) ; le magasin lance la commande une fois par clic, avec l'identité du clic, et ne renvoie jamais rien de lui-même ; un échec rend le texte au brouillon de ce maire, par ajout, sans rien écraser ;

la colonne le dit par le mot « envoi échoué » (jamais la couleur seule) et n'envoie rien ; un rechargement de la page oublie un envoi en vol.

### Envoi mesuré

Envoi mesuré (#106, 0.16.3) : chaque envoi écrit **une** ligne dans `sortie.journal` (`envoi : <origine> · capture <N> ms | capture réutilisée (âge <N> ms) | capture illisible <N> ms · [attente <N> ms ·] <voie> <N> ms · total <N> ms · <issue>`, coupée à 300 caractères ; **ni texte, ni longueur, ni écran, ni nom de pièce, ni session, ni terminal**, seulement des nombres et des mots d'une grammaire fermée) ;

la capture du guet (`display-message` + `capture-pane -p -S -120`, une seule invocation) est **réutilisée** par un envoi seulement pour un maire derrière une commande d'accès (`maire.acces` ; en local une capture neuve coûte quelques millisecondes et la réutiliser n'élargirait que la fenêtre d'une invite spontanée, R-4) et si elle a au plus `AGE_CAPTURE_MS` (1 000 ms), si l'époque d'écran n'a pas bougé, si la session et le terminal sont ceux de l'état et si aucune vue interactive n'est ouverte ;

sinon capture neuve comme avant, et les gardes jugent le même type de texte dans les deux cas.

### `envoyer` avec `suivi` et livraisons

`envoyer` accepte un `suivi` facultatif (8 caractères hexadécimaux, motif fermé) : avec lui la commande répond `{status: 'remis', id}` : **par la voie Gas City** (clé `envoi: "gascity"`, ou texte hors de la forme de la voie tmux, pièce, `!`, `/`, #109) **dès que les gardes sont passées et la livraison lancée** (« remis » ne veut **pas** dire « Gas City a accepté » : son `submit` ne répond qu'une fois le message livré ; un refus rapide arrive donc **après** « remis », en échec, jamais en rejet) ;

**par tmux d'abord** (puce #109 plus bas) **dès que le collage est vu à l'écran**, juste avant Entrée (un refus avant ce point est un rejet de la commande : la page rend le texte au brouillon) et l'issue (`livre` ou `echec`) est publiée dans `livraisons` de `maire.etat`, **champ omis quand il est vide** (180 s, vingt au plus) ;

**sans `suivi`, la commande attend la fin et répond comme avant** (planches, questions, chaînes, recette 11) **mais ne se met jamais en file derrière un envoi en vol** : elle est refusée tout de suite (409 « un envoi est en cours : rien n’est parti, renvoie dans un instant », issue `refusé : envoi en cours`), car l'attente s'ajouterait aux 30 s du cœur et le renvoi ferait un double envoi (R-3) ; la file du panneau, qui tourne dans le guet hors commande, garde l'attente.

Les envois d'un maire partent l'un après l'autre dans l'ordre des clics (au plus `MAX_EN_ATTENTE` = 3 en attente : le suivant reçoit 409 avant « remis »). La session et la question ouverte sont **rejugées au tour de l'envoi**, juste avant la livraison (R-1) : un envoi déjà « remis » dont le maire pose une question pendant l'attente échoue (409, ligne `refusé : question ouverte`) sans rien taper ni soumettre ; ne jamais retirer ce second jugement, il est la garde du ticket.

La page dit « remis » en mot (nom accessible « remis, livraison en cours »), suit l'issue même quand le maire n'est plus affiché, et passe à « issue inconnue » après `BORNE_SUIVI_MS` (150 s) **sans jamais en faire un échec** ; la bulle reste suivie et un échec tardif rend encore le texte. Une page qui quitte l'onglet Maire plus de `GARDE_ISSUE_MS` ne reçoit plus l'issue : le texte d'un échec manqué n'est plus rendu.

### Recette 11 et copies à l'octet

Seul écart voulu de la recette 11 : la ligne de mesure, retirée **en entier** par une exception nommée et étroite (`sansEvolutions` dans `modules/maire/test/reference-93.ts`) ; `reference-93.json` n'est pas régénéré. `maires.ts` (3 copies) et `lieu.ts` (2 copies) sont identiques à l'octet, gardées égales par `serveur/test/maires-copies.test.ts` : toute modification se fait dans toutes les copies.

### CLI de copie installée et `instance.json`

Une CLI de copie installée lit `instance.json` (`{ instance, config, etat }`) avant `$XDG_*`, mais ne garde les dossiers consignés que s'ils existent là où elle tourne (sinon `$XDG_*`, puis `~`) ; celui que le Job k8s écrit pour le pod du maire consigne `config` et `etat` tels que ce pod les voit (`$MONTAGE_VILLE_MAIRE/.cockpit/xdg-config|xdg-etat/gc-cockpit/<instance>`, #100).

### Racine d'une chaîne

La racine d'une chaîne n'a pas d'auteur : le maire se lit dans `gc.var.maire` (jamais `created_by`).

### Recettes

Recettes : `serveur/test/securite.test.ts`, blocs « plusieurs maires (#93) » et « plusieurs maires (#94) : recette 10 », `modules/maire/test/plusieurs.test.ts`, `serveur/test/reference-94.test.ts` (comparaison à la config d'un maire d'avant), bloc « plusieurs maires (#104) » (l'identité d'origine sans champ `maire`).
