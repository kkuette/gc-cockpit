# gc-cockpit — consignes pour les agents

## Rôle
Cœur générique du cockpit local d'une city Gas City : un serveur Node + TypeScript (Fastify) qui pousse l'état de la city à une page React par une WebSocket, et que des **modules** étendent à chaud (installer, mettre à jour, retirer sans reconstruire ni redémarrer le cœur). Une instance par city, sur sa machine. Le code reprend le cockpit d'origine du projet fractale, réécrit sur cette base. Conception, protocole et sécurité : wiki du dépôt, page « Conception » ; écrire un module : page « Écrire un module ».

## Environnement
- **Node 22.23.2** exactement (`.nvmrc`, `engines`), npm 10.9.8. Le serveur tourne depuis ses sources `.ts` (typage retiré par Node) : pas de compilation, `tsc` ne fait que vérifier. D'où `erasableSyntaxOnly` : ni `enum`, ni `namespace`, ni paramètres de constructeur promus, ni décorateurs.
- Versions exactes dans `package.json` (aucun `^`) : TypeScript 6.0.3 (Angular et typescript-eslint refusent la 7), Fastify 5, ws 8, Ajv 8, React 19, Vite 8, ESLint 10.
- `npm ci` à la racine ; aucun env conda, aucune autre dépendance système (`flock` pour l'unité).

## Gates (tous verts avant push)
```bash
npm run lint     # eslint, tsc serveur, tsc web
npm test         # node --test : serveur/test, web/test, modules/*/test (PAS la garde des modules isolés : voir ci-dessous)
npm run build    # coque/ : app.js, partage/*.js, index.html avec l'import map
npm run test:modules-isoles  # la garde « un essai de module ne lit que le module » (#118), jouée par le job de CI `modules-isoles` ; jamais dans le pod (2 Gio)
npm run entretien  # le cliquet d'entretien (#123), ~35 s sans essais ni construction : un compte qui monte sort en 1, avec le compte et l'écart
```
La garde des modules isolés : `npm run test:modules-isoles` et le job `modules-isoles`, jamais `npm test` ; jobs d'image et recettes de sécurité jamais assouplis. Tout changement de l'interface se vérifie aussi dans un navigateur, sur une instance d'essai (voir Pièges). `docs/garanties/gates-et-ci.md`.

## Exceptions aux règles de code propre
### Exceptions du cliquet
- `npm run entretien` joue `entretien/cliquet.py` (copie du script d'un autre dépôt : elle ne se modifie pas ici, son empreinte est épinglée par `serveur/test/entretien.test.ts`) contre `entretien/comptes.json`. Il compte la taille des fichiers de code (lignes, seuil 800) et des documents `*.md` (octets, seuil 40 000), et par eslint, avec `entretien/eslint.config.js` et non `eslint.config.js`, les fonctions de plus de 100 lignes ou de complexité plus de 20.
- Un fichier au-dessus d'un seuil ne grossit plus ; seule une MR `type::entretien` modifie `entretien/comptes.json`, et à la baisse (`python3 entretien/cliquet.py --ecrire`). Ne sont pas comptés : `entretien/cliquet.py` (copie), et pour les fonctions les fichiers que `npm run lint` ignore (`coque/` généré, `outils/modele/` gabarit).
- Les fichiers d'essais sont comptés comme les autres. Le script ne lit que les fichiers suivis par git : indexer un fichier neuf avant de lancer la commande. Le job de CI `entretien` la joue sur chaque MR et sur `main` : `docs/entretien.md`.
### Clés, références et copies
- **Clés par maire éteintes par défaut** : `liaison`, `relance`, `pieces` et `voix` ne sont jamais dans `DEFAUTS` ni dans un exemple de `deploiement/` ; config de l'instance seulement (`modules/maire/maire.ts`, `docs/deploiement-k8s.md`, `docs/mode-appel.md`).
- **Références à l'octet non régénérées** : `reference-93`, `reference-101` et `reference-114` ne sont pas régénérées quand la clé est absente (`docs/mode-appel.md`).
- **Copies gardées égales par un essai** : `maires.ts` (3 copies : planches, questions, city) et `lieu.ts` (2 copies) égales à l'octet ; `serveur/test/maires-copies.test.ts`, `serveur/test/instance.test.ts`.

## Workflow : ticket → branche → MR → CI → fusion
1. **Début de session** : lire ce fichier, l'accueil du wiki du dépôt, puis les tickets ouverts de `kkuette/gc-cockpit` (`glab issue list -R kkuette/gc-cockpit`).
2. **Un ticket par travail**, labels `statut::…`, `owner::…`, `type::…`. Pas de travail sans ticket.
3. **Branche** : `git fetch origin && git status -sb`, puis `git worktree add -b <iid>-<slug> <dossier> origin/main` (un worktree par agent ; jamais de travail dans la copie du user). Jamais de commit sur `main` (protégée).
4. **Travail + gates** ; `git add <chemin>` fichier par fichier, jamais `-A` ni `-a`.
5. **Wiki** : toute page rendue périmée par le changement est mise à jour dans la même session (gate de confidentialité G1 du kit wikis du poste, liens, pied de page de source), push direct sur `main` du wiki.
6. **MR** : `git push -u origin <iid>-<slug>`, `glab mr create -R kkuette/gc-cockpit --source-branch <iid>-<slug> --target-branch main --title … --description "… Closes #<iid>" --yes` (lancé hors d'un clone), CI verte (`glab ci status -R kkuette/gc-cockpit -b <iid>-<slug>`), puis fusion (`glab mr merge <iid> -R kkuette/gc-cockpit --sha <sha de tête> --yes` : la forge refuse une fusion sans `--sha`).
7. **Fin de session** : ticket encore ouvert = une note datée (fait, reste, blocage). Une décision tranchée par le user se consigne par une note qui commence par `**AAAA-MM-JJ — Tranché : <choix> — <motif>**`.
8. **Décision hors plan** → ticket `statut::décision` avec options, recommandation et retour arrière ; on continue sur ce qui n'en dépend pas.

## Confidentialité (bloquante)
- Aucune logistique de calcul ici ni dans le wiki : identifiant, chemin de site, nom de cluster.
- Le dépôt ne nomme ni les autres projets du user ni leurs cities ; il ne cite fractale que comme origine du code ; les modules d'une city vivent chez elle.
- Capture d'instance réelle peut montrer des données de la city : elle reste sur la machine, hors des dépôts ; essais sur données factices.
- L'arbre de `main` est publié tel quel : tout ce qui entre dans le dépôt (fichiers, noms d'exemple, essais) est public.

## Garanties à ne pas casser
**Règle de lecture** : avant de toucher à un domaine, lire son fichier de détail en entier ; ce résumé ne suffit pas pour modifier.

- **Écoute et accès à la page** : jamais `0.0.0.0` ni `::` ; autre adresse seulement avec la liste de relais complète, sans jeton de navigateur (`X-Relais-Jeton` et identité d'un relais listé seulement). `serveur/test/securite.test.ts`. `docs/garanties/reseau-et-page.md`.
- **Ressources externes** : aucune à l'exécution ; seul script en ligne : l'import map, admis par son empreinte dans la CSP. `serveur/test/securite.test.ts`. `docs/garanties/reseau-et-page.md`.
- **Module installé seulement** : le cœur ne charge qu'un module installé par `node outils/module.ts installer`, jamais une copie de travail ni une adresse distante. `serveur/test/contrat.test.ts`. `docs/garanties/modules-et-cadre.md`.
- **Un processus par module** : chaque module tourne dans son propre processus ; une panne n'atteint ni le cœur ni les autres modules, une version cassée ne remplace pas celle qui tourne. `serveur/test/principal.test.ts`. `docs/garanties/modules-et-cadre.md`.
- **Markdown** : rendu en nœuds React, jamais en HTML. `web/test/markdown.test.ts`. `docs/garanties/reseau-et-page.md`.
- **Document de module (les planches)** : servi par `/cadre/` à une adresse signée, sous CSP `sandbox allow-scripts` sans `allow-same-origin`, `default-src 'none'` ; le parent n'accepte que cinq messages exactement. `serveur/test/securite.test.ts`. `docs/garanties/modules-et-cadre.md`.
- **Écritures vers la ville** (`docs/garanties/ecritures-vers-la-ville-et-plusieurs-maires.md`) :
  - **Commandes nommées** : City lit Gas City en GET seulement ; seules écritures : les commandes du module maire, nommées une à une. `serveur/test/securite.test.ts`.
  - **`envoyer`** : porte aussi le message d'office de la relance et le message vocal (`vocal`), sans commande ni chemin nouveaux ; les planches n'empruntent que `envoyer`, `repondre`, `approuver`. `serveur/test/securite-gestes.test.ts`.
  - **`relancer`** : `POST …/session/<sid>/kill` seul ; clé et gardes : voir Relance. `serveur/test/securite-relance.test.ts`.
  - **Par maire** : avec `projets`, chaque maire est une instance à part ; les seize commandes portent un champ `maire`, clé de recherche dans la table de la config, jamais un morceau de chemin ou d'argument tmux. `serveur/test/securite.test.ts`.
  - **Touches et gestes** : annuler, modifier, interrompre : touches fixes seulement, saisie vide, ni dialogue ni invite ; jamais deux Échap dans `interruptionMs` (3 s), sauf `retour` ; `touches` : liste fermée sur écran de commande affiché ou texte borné seulement sur pied d'aide reconnu ; `geste` : table fermée `GESTES` ; seul `run-shell` : la ligne constante de `retour`. `serveur/test/securite-gestes.test.ts`.
- **Commande d'accès au tmux du maire (`maire.acces`)** : éteinte par défaut, config de l'instance seulement ; liste de 16 chaînes au plus devant `tmux`, sans shell ; échec : texte fermé, jamais stderr ni chemin. `modules/maire/test/acces.test.ts`. `docs/garanties/liaison-tmux.md`.
- **Projets** : `projets` lu, validé et normalisé par le cœur ; `projets` fautif refusé au démarrage et à chaud. `serveur/test/projets.test.ts`. `docs/garanties/ecritures-vers-la-ville-et-plusieurs-maires.md`.
- **Plusieurs maires** (`docs/garanties/ecritures-vers-la-ville-et-plusieurs-maires.md`) :
  - **État par maire** : aucun état de garde du module ; tampon de collage nommé par identité (`serveur/test/securite-tampons.test.ts`) ; `maire.maires` sans chemin, socket, clé de config ni accès. `serveur/test/securite.test.ts`.
  - **Planches, questions et chaînes** : identité rejugée contre `ctx.projets`, jamais une valeur de la page ; le 409 ne vaut que pour les planches ; décision de ticket par table `id de chaîne → maire`. `modules/maire/test/plusieurs.test.ts`.
  - **Ordre des maires et notes du coin d'Aujourd'hui** : la planche du coin `planches.aujourdhui` est masquée si son maire n'est plus le premier ; ses notes passent au nouveau premier maire ; ne pas réordonner sans vider les notes du coin. `modules/maire/test/plusieurs.test.ts`.
  - **Colonne et envois** : colonne des maires : `activite` (« en ce moment », une ligne, 120 caractères au plus, sans chemin, socket ni session), `dernier`, `messages` ; la colonne n'envoie rien ; envoi gardé par maire dans `modules/maire/web/envois.ts` ; chaque envoi écrit une ligne `envoi : …` dans `sortie.journal`. `serveur/test/securite.test.ts`.
  - **`envoyer` avec `suivi`** : `{status: 'remis', id}` par Gas City ou par tmux d'abord dès collage vu à l'écran ; issue dans `livraisons` de `maire.etat` (omis quand vide, 180 s, vingt au plus) ; sans `suivi`, attend la fin, jamais en file derrière un envoi en vol (409) ; session et question ouverte rejugées au tour de l'envoi : ne jamais retirer ce second jugement. `modules/maire/test/envoi-remis.test.ts`.
  - **Copies, CLI installée et racine de chaîne** : copies : voir Exceptions ; CLI installée lit `instance.json` avant `$XDG_*` ; le maire d'une chaîne se lit dans `gc.var.maire`, jamais `created_by`.
- **Liaison tmux** : par maire à `liaison: true` (éteinte par défaut), un processus `tmux -C attach-session` ; aucun texte de la page sur une ligne de contrôle ; `refresh-client -C` jamais écrite ; une écriture en vol n'est jamais rejouée. `modules/maire/test/liaison.test.ts`. `docs/garanties/liaison-tmux.md`.
- **Écrans de commande et barre de gestes** : la vue du terminal s'ouvre sur tout écran de commande (`ecranCommande`, un doute vaut non) ; trois boutons et eux seuls, inactifs et non cachés quand non offerts ; `geste` rejugé par `refusGeste`. `modules/maire/test/gestes.test.ts`. `docs/garanties/ecrans-et-gestes.md`.
- **Envoi par tmux d'abord** : sous la clé `envoi` par défaut (`tmux`), un message avec `suivi` de forme admise part par tmux d'abord (gardes jugées, refus 409 jamais de repli), collage vérifié à l'écran, Entrée seulement sur `vu` ; repli Gas City seulement quand rien n'a été tapé, ensuite aucun repli ni second `paste-buffer` ni `submit`. `modules/maire/test/envoi-tmux.test.ts`. `docs/garanties/envoi.md`.
- **Réponse tapée à une question** : si le début de la question n'est pas visible, une lecture de plus jugée par `reconnaitreDialogue` : pied et marques ne comptent que dans la partie visible ; autre volet ou écran de revue : 409 `DIALOGUE_AUTRE_VOLET` ; tout le reste : 409 `DIALOGUE_INTROUVABLE`. `modules/maire/test/reponse-debord.test.ts`. `docs/garanties/envoi.md`.
- **Tickets** : GET seulement ; le jeton, lu dans un fichier, ne part que dans son en-tête vers l'URL de cette source, sans redirection ni page suivante hors de cette origine. `serveur/test/tickets.test.ts`. `docs/garanties/tickets-et-mise-a-jour.md`.
- **Relevé de mise à jour du cœur** : lit GitLab en GET seulement ; le jeton, lu dans un fichier à chaque relevé, ne part qu'en `PRIVATE-TOKEN` vers l'origine de `mise_a_jour.url`. `serveur/test/mise-a-jour.test.ts`. `docs/garanties/tickets-et-mise-a-jour.md`.
- **Pause des lectures** : aucune lecture de Gas City sans regard au-delà du délai de grâce ; « regardé » décidé à un seul endroit (`Cockpit.regarde()`) ; le cœur ne lance plus aucune source déclarée sans regard. `serveur/test/regard.test.ts`. `docs/garanties/pause-des-lectures.md`.
- **Terminal du maire introuvable** : la cible tmux n'est jamais un nom que tmux ne liste pas ni une cible vide ; aucune commande tmux ciblée sans cible (503). `modules/maire/test/terminal.test.ts`. `docs/garanties/liaison-tmux.md`.
- **Relance** (`docs/garanties/relance.md`) :
  - **Clé `relance`** : éteinte par défaut (voir Exceptions) ; éteinte, `relancer` refusée 403 avant tout appel à la ville (zéro requête) ; allumée, `relance_permise: true` à chaque trame. `modules/maire/test/relance-cle.test.ts`.
  - **Commande `relancer`** : bouton de l'onglet Maire seulement, schéma fermé `{maire?}` ; `POST <base>/session/<sid>/kill` seul, jamais de réémission ; une à la fois par maire (l'autre 409), 180 s au moins entre deux ; pendant la relance, toute écriture vers ce maire est refusée. `modules/maire/test/relance.test.ts`.
  - **Issues, retour et état** : issues en textes fermés ; retour jugé par une lecture `GET …/session/<sid>` au plus toutes les `LECTURE_RETOUR_MS` (5 s), jamais par `last_output` : « revenue » après avoir vu la session partir puis revenir `active` et `running`. `modules/maire/test/relance-retour.test.ts`.
  - **Message d'office** : un seul message à texte constant (`MESSAGE_RELANCE`) si et seulement si clé `relance` allumée, relance acceptée par ce module (`demandée`), retour vu (« revenue ») ; voie `expedier` d'origine `relance`, Gas City, jamais tmux d'abord ; jamais un second envoi. `modules/maire/test/relance-prevenir.test.ts`.
- **Pièces jointes d'un maire en pod** : clé `pieces`, éteinte par défaut (voir Exceptions) ; un maire à `acces` sans clé est refusé 503 avant tout appel ; pièce liée à son maire ; le montage `readOnly` côté maire est la seule fermeture. `modules/maire/test/pieces-partage.test.ts`. `docs/garanties/pieces.md`.
- **Mode appel** (`docs/garanties/mode-appel.md`) :
  - **Clé `voix`** : absente par défaut, config de l'instance seulement (`lireVoix`, refus qui nomme la clé et le maire, jamais la valeur ; `gabarit` = chemin absolu vu du maire, 300 caractères au plus) ; éteinte, `envoyer` avec `vocal: true` = 403 (`APPEL_ETEINT`). `modules/maire/test/appel-cle.test.ts`.
  - **Marque** : posée par le serveur (`MARQUE_APPEL`, seul le chemin varie) ; un texte qui commence comme elle (`imiteMarque`) est refusé 400 ; planches, questions, chaînes et message d'office ne posent jamais `vocal` ; `/` et `!` partent sans marque, pièces avec `vocal` : 400. `modules/maire/test/appel-marque.test.ts`.
  - **Étape 1 (page)** : bouton d'onde dans l'onglet Maire seulement, voix française locale par défaut (`distantes: true` : toute voix française), ce qui est entre `<ecran>` et `</ecran>` s'affiche sans être prononcé. `modules/maire/test/appel-page.test.ts`.
  - **Étape 2, micro** : `voix.micro` (`true` ou `{ fin_tour_ms }`, 500 à 5 000, défaut 1 500, exige `gabarit`) ; jamais hors de l'appareil : reconnaissance seulement si le constructeur existe, `processLocally` sur son prototype, `available` répond `available` ; alors `processLocally = true` puis `start()`, aucun repli ; la page ne capte pas le son. `serveur/test/securite-micro.test.ts`.

## Pièges
Chaque piège a son détail, à lire avant d'y toucher, dans `docs/pieges.md`.

- **Instance d'essai** : port libre autre que 8790, `HOME` à part sans XDG, détachée, arrêtée par son pid.
- **CLI de module et XDG** : une copie installée lit d'abord `instance.json`.
- **Une instance ne démarre que par son service** : jamais `npm start` ni `principal.ts` depuis une session d'agent.
- **Capture réutilisée de l'envoi** : ne desserre aucune garde ; toute frappe incrémente l'époque d'écran.
- **Le `session_name` de l'API n'est pas un nom de session tmux** : ne le poser comme cible qu'après l'avoir trouvé dans `list-sessions`.
- **Liaison tmux** : `tmux -C` sans commande crée une session ; jamais `refresh-client -C` ; un `%error` termine la ligne.
- **Gestes de la barre** : `ESPACE_RETOUR` jamais réglable ; `touches` `Escape` refusé dans les 3 s de tout Échap.
- **Envoi par tmux d'abord** : ne jamais retirer un texte collé par des touches ; ne jamais ajouter de repli après `paste-buffer`.
- **Reconnaissance d'un dialogue qui déborde** : jamais le pied ni une marque dans l'historique ; jamais `-J` à la ligne du guet.
- **Relance** : ne jamais lire `last_output` pour juger un retour ; toute écriture passe par `geste()`, `approuver`, `expedierSous` ou `pas()`.
- `pkill -f <motif>` dans un shell composé tue aussi ce shell : arrêter par pid.
- **Chrome sans tête et `import()` dynamique** : `--virtual-time-budget` n'attend pas un `import()` dynamique : vérifier en temps réel.
- **`NODE_TEST_CONTEXT` et `node --test` imbriqué** : un enfant rend 0 même en échec ; retirer la variable.
- **Tester la pause** : jamais par délai fixe ; `regardMs` et état observé avec une borne.
- **Attendre une relance ou une reprise** : état observé avec une borne ; un cœur arrêté tue tout chargement en vol : c'est le fichier de tests qui reste en vie, d'où le job ; jamais `--test-force-exit`.
- **Tests contre un faux tmux (piège #112)** : juger les appels du geste (`AsyncLocalStorage`) ; barrière, jamais délai ; aide `serveur/test/aide-geste-tmux.ts`, `serveur/test/securite-reponse.test.ts` (`preparerModuleAppels`).
- **`execArgv` vide d'un processus de module** : sinon il hériterait de `--test` ou `--inspect`.
- **Réinstaller un module redémarre son processus** : état en mémoire reparti de zéro.
- **Un module n'importe du cœur que des types** : `import type` seulement ; garde jouée par `npm run test:modules-isoles`, pas `npm test`.
- **ReactDOM en CommonJS** : sans le greffon `react-partage` de `outils/construction.ts`, son `require("react")` resterait dans le bundle.
- **Hérités du cockpit d'origine** : le maire tourne sans demande de permission, un message envoyé est un ordre : jamais de test d'envoi sur l'instance vivante (maire factice ou instance d'essai).

## Où lire quoi
- `README.md` : lancer, installer, commandes.
- Wiki du dépôt : « Conception » (pile, protocole, modules, tableaux, sécurité, config, portage), « Écrire un module ».
- `serveur/src/protocole.ts` : messages de la WebSocket ; `serveur/src/contrat.ts` : contrat d'un module ; `serveur/src/modules.ts` : test de contrat et schéma des tableaux.
