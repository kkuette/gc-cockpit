Couvre : les pièges connus du dépôt (instance d'essai, CLI et service, envoi, tmux, relance, tests, modules et page).
Recettes : serveur/test/aide-geste-tmux.ts, serveur/test/banc-plusieurs-maires.ts, serveur/test/garde-des-modules.test.ts, serveur/test/preuves-des-modules.test.ts, modules/maire/test/liaison.test.ts, modules/maire/test/gestes.test.ts, modules/maire/test/envoi-tmux.test.ts, modules/maire/test/ecran.test.ts, modules/maire/test/page-touches.test.ts, modules/maire/test/pause.test.ts, modules/maire/test/relance.test.ts, modules/maire/test/terminal.test.ts

## Instance d'essai

**Instance d'essai** : port libre autre que 8790 (le cockpit vivant du poste), et un `HOME` à part **sans les variables XDG** (`env -u XDG_CONFIG_HOME -u XDG_STATE_HOME -u XDG_DATA_HOME -u XDG_CACHE_HOME HOME=… outils/installer.sh essai --port 8791 --sans-service`) : sur le poste, `XDG_CONFIG_HOME` est posé et enverrait la config d'essai dans le vrai `~/.config`. Lancer l'instance détachée (`setsid nohup …`), la vérifier, l'arrêter par son pid.

Tout processus d'essai qui lance la CLI des planches ou un crochet (faux Gas City, script de mesure) part lui aussi sans les variables XDG : sinon il écrit dans les vrais dossiers d'état.

## CLI de module et XDG

**CLI de module (`planche.ts`, `question.ts`) et XDG** (#94) : une copie **installée** lit d'abord `instance.json` (`config`, `etat`, consignés à l'installation), donc `XDG_CONFIG_HOME` ou `XDG_STATE_HOME` ne la détournent plus : pour l'essayer sans toucher à une instance, la lancer depuis le dépôt (XDG, puis `~`) ou depuis la copie d'une instance d'essai. Les tests de la CLI posent `env` et `home` en argument, jamais dans le processus.

## Une instance ne démarre que par son service

**Une instance ne démarre que par son service** (unité systemd ou garde cron posée par `outils/installer.sh`, ou, en mode `--service conteneur`, l'image de son conteneur, dont elle est le processus principal) : jamais `npm start` ni `principal.ts` depuis une session d'agent, le processus mourrait avec elle (orphelin). `--service aucun` (`--sans-service`) est réservé aux instances d'essai, que l'on lance détachées à la main ; `conteneur` ne sert qu'à un déploiement réel, lancé par son image, jamais par un agent.

En `conteneur`, `mettre-a-jour` et `revenir` refusent de basculer tant qu'un cœur de l'instance tourne (pgrep) : on arrête le conteneur, on lance l'installeur depuis un conteneur ponctuel sur les mêmes volumes, on redémarre.

## Capture réutilisée de l'envoi

**Capture réutilisée de l'envoi (#106)** : une capture réutilisée ne desserre aucune garde, et toute frappe incrémente l'époque d'écran (`send-keys`, `paste-buffer`, `load-buffer`, lancement et règlement d'un `submit` ou d'un `respond`, début d'`expedier`, `reset`, changement de vue) ; ajouter un geste qui tape sans passer par `tmux()` ou `poster` revient à réutiliser un écran périmé.

Le guet est plus large (120 lignes d'historique toutes les 2 s) : revenir à `capture-pane -p` est un changement d'une ligne dans `captureGuet` si la mesure en service ne montre aucun gain.

## Le `session_name` de l'API Gas City n'est pas un nom de session tmux

**Le `session_name` de l'API Gas City n'est pas un nom de session tmux** (#113) : c'est un nom que Gas City donne, que tmux peut ignorer (session non créée par lui, ou créée sans les variables de session). Ne jamais le poser comme cible sans l'avoir trouvé dans `list-sessions`. Une cible lue après un `await` peut avoir changé : la lire avant (`execTmux`) et contrôler avec `frapper()` juste avant de taper ;

pour tmux, `-t ''` ne nomme aucune session (il retombe sur la session courante du serveur : lu, non joué contre un vrai tmux), donc aucune commande ne part avec une cible vide.

## Liaison tmux

**Liaison tmux (#108)** : `tmux -C` **sans commande** crée une session (c'est `attach-session -t =<cible>` qu'on lance : une cible absente donne un `%error`, aucune session créée). `=<nom>` n'est une cible que de **session** (`attach-session`, `show-environment`) : pour un panneau tmux 3.4 le refuse, les lignes de la liaison reprennent la forme d'`execTmux` (cible nue, `RE_ID`). `refresh-client -C` redimensionne la fenêtre **même pour un client `ignore-size`** : jamais dans une ligne.

Un écran peut imiter `%end <t> <n> 1` : c'est le témoin qui l'empêche de tronquer une réponse servie. **tmux abandonne le reste d'une liste `;` au premier `%error`** : un `%error` TERMINE la ligne, le témoin ne vient jamais après lui (ne jamais attendre « un bloc par commande, toujours ») et ce n'est ni une chute ni une ligne d'état. `%end` et `%error` hors bloc ne sont jamais des notifications : chute « ligne illisible » ;

hors bloc seules les notifications de `NOTIFICATIONS_TMUX` sont ignorées, un tmux plus récent qui en ajoute une fait tomber la liaison à l'attache (« ligne illisible », repli processus, recul) : ajouter son nom à la liste. **Un crochet tmux qui imprime sur le client de contrôle** (`set-hook … display-message -p`) donne une ligne nue hors de tout bloc à l'attache : chute « ligne illisible » à chaque tentative, la liaison n'est jamais tenue (repli processus, rien de faux servi) ;

la recette du cluster d'essai relève la ligne `tombée (ligne illisible)` avant d'allumer un second maire. `display-message -t <absente>` ne fait **pas** d'erreur (bloc vide) : dans G4 une cible disparue fait échouer la deuxième commande. Numéros de bloc : croissants, pas consécutifs. Une commande d'accès qui ne relaie pas le code de sortie de tmux donne un autre `code N` par la voie processus que `code 1` par la liaison (même classe).

Essais : le faux de mode contrôle (`test/fixtures/faux-tmux-controle.mjs`, appelé par `faux-tmux.sh` quand le 3ᵉ argument est `-C`, copié à côté du `tmux` du faux par `creerFauxTmux`) enregistre **un fichier par processus** (`controle/<pid>.recu`) : juger par contexte (le geste, la session visée), jamais par l'ordre global ; il se règle par `mode-controle.json` (dont `tomberSur`, `echec`, `lentMs`) ; un seul tmux jetable à la fois, tué par son pid, jamais le tmux d'un maire ; jamais deux `npm test` à la fois.

## Gestes de la barre

**Gestes de la barre (#110)** : corriger une forme déduite se fait en une ligne (`RE_FOND`, `ESPACE_RETOUR`, `GESTES` dans `maire.ts`) ; ne jamais rendre `ESPACE_RETOUR` réglable par la config ou la page (il entre dans `run-shell`) ; `send-keys C-b` ne passe pas par le préfixe de tmux (un seul `C-b`) ; `capture-pane` ignore le mode copie de tmux ; `touches` `Escape` est refusé dans les 3 s de tout Échap, `retour` compris ;

un écran inconnu n'ouvre la vue qu'après 2 s, un écran qui garde ses deux filets (autocomplétion au-dessus de la saisie) ne l'ouvre jamais ; ajouter un écouteur global de touche à `web/` fait échouer `page-touches.test.ts` tant qu'il n'est pas nommé là avec son rôle ; une forme d'invite nouvelle relevée entre dans `inviteTerminal` en une ligne (le prédicat l'exclut alors).

## Envoi par tmux d'abord

**Envoi par tmux d'abord (#109)** : `delete-buffer` est dans `SANS_CIBLE` (commande sans `-t`, voie processus : aucun gabarit de liaison pour un tampon) ; **ne jamais retirer un texte collé par des touches** (`C-u`, `BSpace`) : la saisie peut porter le texte d'un autre émetteur ; **ne jamais ajouter de repli après `paste-buffer`** (un second `paste-buffer` ou un `submit` double l'envoi) ;

le seuil de 800 caractères et les classes de caractères exclus sont relevés sur Claude Code **2.1.322**, à relever de nouveau quand le programme du maire change de version (une étiquette `[Pasted text …]` qui paraîtrait à l'écran donne le refus `forme inconnue`, jamais une validation) ; le faux tmux des essais montre le collage dans la saisie et la vide à Entrée, et se règle par `echecs`, `sansCollage`, `muetApresEntree` (`creerFauxTmux`) ;

un refus qui laisse un texte dans la saisie du faux se nettoie avant l'essai suivant (dossiers `collage` et `entree`), sinon le suivant voit « saisie occupée » et se replie.

## Reconnaissance d'un dialogue qui déborde

**Reconnaissance d'un dialogue qui déborde (#115)** : ne jamais chercher le pied « Enter to select » ni une marque dans l'historique (un texte resté plus haut ne prouve pas que le dialogue est ouvert) ; ne jamais ajouter `-J` à la ligne du guet (`argsCaptureLarge`) : la hauteur d'écran se compte en lignes d'écran, et la séparation visible / historique de `decouperCapture` en dépend ; ne jamais ajouter de touche de retour ni de reprise pour l'« autre volet » (refus seulement) ;

la capture `-J` d'avant reste la base de `poser`. Le dialogue réel n'a pas été relevé : ne rien écrire sur sa forme qui n'ait pas été vu sur le poste.

## Relance

**Relance (#116)** : **établi** (relevé sur une ville d'essai, jamais recopié ici) : `kill` rend `200`, l'identifiant et le nom de la session restent, le pod est remplacé, la suite des lectures est `active/running` → `asleep/killed` → `creating` → `active/running` en 42 à 68 s, une `Idempotency-Key` rejouée ne remplace qu'une fois, trois remplacements rapprochés font mettre la session à l'écart.

**Établi depuis** (#120) : la reprise de la conversation après un `kill` par l'API (ville en service le 2026-12-14, ville d'essai le 2026-12-15 avec la version de Gas City qui corrige la reprise, dix remplacements de pod). **Non établi** : un message encore en file chez le programme au moment de la relance, les questions côté programme, `suspended` et `creating`. V34 du guide est l'essai conseillé avant d'étendre la clé à d'autres maires. Ne **jamais** lire `last_output` pour juger un retour (il reste vide).

Le champ privé `relance` de `Maire` (booléen du **vidage** de la file) n'est pas l'état de relance : celui-ci est `relanceSession` (et `relanceDerniere`) ; ne pas les confondre. `RELANCE_MIN_MS` et `RETOUR_MS` sont deux constantes d'une ligne (180 s) : un délai jugé trop long ou trop court se change là, pas dans la page. Une écriture nouvelle vers un maire passe par `geste()`, `approuver`, `expedierSous` ou `pas()` : toute autre entrée contourne `gardeRelance` et fait échouer R-R8b.

Les essais de la relance attendent des états observés avec une borne et une horloge injectée (`m.horloge`), jamais un délai à battre ; le faux superviseur strict note dans `interdits` toute écriture autre que `kill` et chaque essai finit par `assert.deepEqual(faux.interdits, [])`. Le `kill` d'un essai est retenu par le faux jusqu'à `relacher()` pour juger deux commandes simultanées.

**Message d'office (#120)** : ne jamais armer sur une relance `incertaine` ni sur autre chose que la branche « revenue » de `lireRetour` ; ne jamais remettre le message « prêt » après « livré » ; ne jamais retirer le test de la file de l'attente (le message passerait devant un envoi du user) ; ne jamais interpoler un champ d'`etat()` dans `MESSAGE_RELANCE` ; toute reprise est bornée et aucune ne suit une classe d'échec où la livraison a pu partir.

Les six mutations de WI-1 (M1 à M6) sont rejouables dans un worktree jetable.

## `pkill -f` dans un shell composé

`pkill -f <motif>` dans un shell composé tue aussi ce shell, dont la ligne de commande contient le motif : arrêter par pid.

## Chrome sans tête et `import()` dynamique

Chrome sans tête avec `--virtual-time-budget` n'attend pas un `import()` dynamique : un onglet de module y reste sur « chargement… ». Vérifier en temps réel, par le protocole de débogage (le `node.exe` de Windows le joint sur `127.0.0.1`, WSL non).

## `NODE_TEST_CONTEXT` et `node --test` imbriqué

Un `node --test` parent exporte `NODE_TEST_CONTEXT` : un `node --test` enfant rend alors 0 même en échec. L'installation retire la variable ; tout nouveau lanceur de tests doit faire de même.

## Tester la pause

**Tester la pause (#111)** : jamais par délai fixe. Le cœur d'essai prend `regardMs` (grâce courte, en ms, sans plancher, qui l'emporte sur `regard.grace_s`), et on attend un **état observé avec une borne** : `regarde()` faux, `registre.lecturesEnVol` à 0, « suivi en pause » dans le journal du maire, puis une fenêtre de N tours de `tic` lue sur `registre.tours`, pendant laquelle le compteur du faux Gas City (par chemin) reste fixe.

Un test d'avant qui lisait une source après la fermeture de son client (15 min de grâce) prend un client ou `regard: { pause: false }` **dans sa propre config**, jamais dans `serveur/test/securite.test.ts`. Un maire d'essai reçoit `regarde` et le reste en option de construction ; sans, il se croit regardé. Les gros essais (`regard-instance.test.ts`, vrais modules `city` et `maire`) se jouent un à la fois, jamais avec un autre `npm test` (pod de 2 cœurs et 2 Gio).

## Attendre une relance ou une reprise après un plantage

Un test qui attend une relance (ou toute reprise après un plantage) attend un état observé, avec une borne, jamais un délai fixe ; fenêtre courte : `t.mock.timers` sur `Date`. Pour arrêter un module en essai : le suivi de chaque maire relance un tmux toutes les secondes, qui écrit au journal du faux après l'`abort` ;

retirer le regard (`ctx.regarde`, `ctx.surRegard`) et attendre la ligne « suivi en pause » de chaque maire (`serveur/test/banc-plusieurs-maires.ts`), jamais `abort` + délai fixe ni l'attente d'un seul suivi (#127). Un cœur arrêté tue tout chargement de module en vol : c'est le fichier de tests qui reste en vie, d'où le job de CI. C'est `npm test` qui borne chaque test (`--test-timeout`), la CI qui borne chaque job (15 min).

Jamais `--test-force-exit` : sous charge, il sort d'un fichier entre deux `describe` en rendant 0 : des tests disparaissent sans échec.

## Tests contre un faux tmux

**Tests contre un faux tmux (#112)** : juger les appels **du geste** (contexte `AsyncLocalStorage` posé autour du geste, sous-classe qui remplace `execTmux`), jamais l'ordre global du journal d'un faux que d'autres fils (vue, veilles) écrivent aussi ; écrire chaque ligne de journal d'un faux en **une** écriture ; tenir un geste ouvert par une **barrière** (`FauxTmux.tenir(socket[, 'display-message'])`), jamais par un délai ;

un geste non attendu aussitôt l'est dans un `finally` ou un `afterEach`, barrières relâchées ; « remis » n'est pas une fin : attendre l'issue ou le refus avant de régler le faux (#129). L'aide `serveur/test/aide-geste-tmux.ts` pose ce contexte `AsyncLocalStorage` autour du geste et un espion de `spawn` qui juge l'argv réellement lancé ; `HORS_GESTE` rend les appels du dehors.

Pour un module en processus séparé, le modèle est le module d'essai mince de `serveur/test/securite-reponse.test.ts` (`preparerModuleAppels`).

## `execArgv` vide d'un processus de module

Un processus de module part avec `execArgv` vide : sinon il hériterait de `--test` ou `--inspect` du cœur.

## Réinstaller un module redémarre son processus

Réinstaller un module redémarre son processus : son état en mémoire repart de zéro, ses journaux changent d'époque. Ce qui doit durer, le module l'écrit lui-même (dossier d'état de l'instance).

## Un module n'importe du cœur que des types

Un module n'importe du cœur que des types (`import type`) : installé, il vit loin du dépôt. Ses tests n'importent ni ne lisent que leurs propres fichiers ; un essai qui a besoin d'un fichier du cœur le lit dans un `it` qui saute, motif écrit, quand il est absent (motif « sources du cœur absentes : essai joué par npm test du dépôt »), ou vit dans `serveur/test` (exemple : `preuves-des-modules.test.ts`).

Gardé par `serveur/test/modules-isoles.garde.ts` (et `modules-isoles-maire-1/2/3.garde.ts`, `modules-isoles-documents.garde.ts`), qui rejoue les essais de chaque module dans une copie du module seul, hors du dépôt, par `copierEtEssayer`, comme à l'installation (#118) : **jouée par `npm run test:modules-isoles` et le job de CI `modules-isoles`, pas par `npm test`** (sa structure l'est : `garde-des-modules.test.ts`) ;

un fichier du cœur lu sous saut doit être dans `LECTEURS` de `preuves-des-modules.test.ts`, qui échoue sinon et quand le fichier est renommé. Sans cette règle, `outils/installer.sh mettre-a-jour` s'arrête avant la bascule hors conteneur.

## ReactDOM en CommonJS et le greffon `react-partage`

ReactDOM est publié en CommonJS : sans le greffon `react-partage` de `outils/construction.ts`, son `require("react")` resterait dans le bundle et casserait dans le navigateur (ou embarquerait une seconde copie de React).

## Hérités du cockpit d'origine

Hérités du cockpit d'origine (modules city, maire, planches) : le maire tourne sans demande de permission, un message envoyé est un ordre (jamais de test d'envoi sur l'instance vivante, maire factice ou instance d'essai) ; une réponse tapée dans tmux ne se tape que si le dialogue attendu est à l'écran ; ne jamais afficher sur une ligne les quatre options numérotées de l'enquête de Claude Code ; une planche ne doit jamais rediriger elle-même (aucune CSP n'empêche la navigation d'un cadre).
