Couvre : commande d'accès au tmux du maire, liaison tmux, terminal du maire introuvable.
Recettes : modules/maire/test/acces.test.ts, modules/maire/test/liaison.test.ts, modules/maire/test/liaison-tmux-reel.test.ts, modules/maire/test/liaison-maire.test.ts, modules/maire/test/terminal.test.ts, serveur/test/securite-liaison.test.ts

## Commande d'accès au tmux du maire (`maire.acces`)

Commande d'accès au tmux du maire (`maire.acces`, #76, maire dans un autre conteneur) : éteinte par défaut (aucun défaut, aucun exemple qui l'allume), elle ne vient que de la config de l'instance, jamais de la page ni d'un message ; une liste de 16 chaînes au plus (256 caractères chacune, sans caractère de contrôle, la première absolue), placée devant `tmux` et lancée sans shell ; un shell, `ssh`, `env`, `busybox`, `su` ou `runuser` n'importe où dans la liste est refusé au chargement ;

son échec ne rend qu'un texte fermé (`commande d’accès : code N` ou `lancement impossible`), jamais son stderr ni son chemin. Elle est propre à chaque maire (`acces` par maire, refus au chargement qui nomme `<projet>/<maire>` et jamais la valeur) : l'accès d'un maire n'enveloppe jamais un appel destiné à un autre. Toutes les gardes des gestes au clavier restent, à travers elle comme sans elle. Le droit qu'un déploiement lui donne reste une décision du user.

## Liaison tmux

### Clé `liaison` et ligne de contrôle

**Liaison tmux (#108, `maire` 0.18.0)** : par maire dont la config porte `liaison: true` (éteinte par défaut, **config de l'instance seulement**, jamais dans `DEFAUTS`, jamais un exemple de `deploiement/` ;

`lireLiaison` refuse tout autre type que le booléen, au chargement, en nommant la clé et le maire, jamais la valeur), le module tient **un** processus `tmux -S <socket> -C attach-session -t =<cible> -f ignore-size,no-output` (`modules/maire/liaison.ts`), derrière l'`acces` de ce maire s'il en a un, sans shell, sans pty, sans délai, **jamais** `-d`, `-x`, `-X`, `new-session` ni `-C` sans commande.

**Aucun texte venu de la page n'est écrit sur une ligne de contrôle** : `ligneLiaison` est le SEUL constructeur de `LigneFermee` (type non constructible ailleurs) et `Liaison.envoyer` n'accepte que lui ; sept gabarits fermés (G1 à G7 : `capture-pane -p [-J | -S -120]`, la ligne composée du guet, `list-sessions`, `show-environment` de `GC_SESSION_ID` ou `GC_TEMPLATE`, `send-keys` d'une touche de `TOUCHES_LIAISON`), comparés élément par élément aux `args` de `tmux()` ;

la cible et le nom sont jugés `RE_ID` au moment de construire la ligne ; la touche écrite est la constante du module, jamais la chaîne reçue ; `load-buffer`, `paste-buffer`, tout `send-keys -l`, `refresh-client` et toute autre commande restent sur la voie processus (le constructeur rend `null`). Chaque ligne porte un **témoin** aléatoire (` ; display-message -p '<32 hex>'`) que seul le processus connaît : un écran qui imite `%end` ne peut pas le deviner, la lecture est alors refaite par processus et rien de tronqué n'est servi.

Une seule liaison **par maire** (champ de l'instance, aucun état de module : deux maires, deux processus, aucune ligne de l'un sur l'entrée de l'autre ni dans son accès).

### Taille et voie

**Taille** : `ignore-size` ne change jamais la taille de la fenêtre du maire (prouvé sur tmux jetable) ; `refresh-client -C` la changerait même avec lui : la commande n'est jamais écrite (recette : `serveur/test/securite-liaison.test.ts`).

Voie : dans `tmux()`, après les contrôles d'avant, la commande part par la liaison **seulement** si elle est tenue **pour la cible du moment**, sans entrée standard et si elle se range dans un gabarit, sans `await` entre ce jugement et l'écriture (`frapper()` garde donc son sens) ; sinon `execTmux`, inchangée. **Une écriture en vol n'est JAMAIS rejouée** : `%error` de tmux = l'erreur fermée de la voie processus (avec `acces` : `commande d’accès : code 1`, identique à l'octet ;

sans : `tmux send-keys : erreur`, jamais le texte de tmux) ; coupure = `tmux send-keys : liaison coupée pendant la frappe`. Une **lecture** en vol coupée est refaite par processus si la cible n'a pas changé.

### Cycle, journal et non établi

Cycle : jugé par `jugerLiaison()` (veille `majInvite`, `reveiller`) ; `corrigerCible` et `reset` ferment d'abord la liaison, de façon synchrone, et la réouverture sur la nouvelle cible a lieu à la veille suivante (au plus `INVITE_MS`, les gestes passant d'ici là par la voie processus) ; **fermée** après `INVITE_MS` sans regard ni rétention (aucune tentative en pause), sans cible, ou quand la cible change (fermeture synchrone avant le changement) ;

tombée : repli processus, recul 1 s doublé jusqu'à 60 s, remis à zéro après 60 s de liaison tenue ; `fermerLiaison()` à l'`abort`. Aucun geste n'attend l'ouverture. Liaison tenue, `captureReutilisable()` rend `null` : la capture d'avant envoi est toujours neuve (un resserrement, aucune garde desserrée).

**Journal** (clé allumée seulement, mots fermés, jamais de texte, de touche, d'écran, de nom, de chemin ni de stderr) : `liaison tmux : ouverte | tombée (<raison>) | fermée (<raison>)`, une ligne par changement d'état, et `geste : <nom> · liaison <n> · processus <m> · <N> ms` pour `envoi`, `interrompre`, `touches`, `annuler`, `modifier`, `réponse` ; la ligne d'envoi de #106 ne change pas, clé allumée ou non (recette 11). L'état de la liaison n'est pas publié : la page est identique à l'octet.

`VERSION_CONTRAT` et `VERSION_PROTOCOLE` ne bougent pas. **Non établi** (à constater sur un cluster d'essai avant d'allumer la clé en service) : la tenue à travers `kubectl exec -i`, la reprise après redémarrage du pod du maire, l'effet de `session_attached` = 1 sur Gas City, la taille derrière une vraie commande d'accès.

Recettes : `modules/maire/test/liaison.test.ts`, `liaison-tmux-reel.test.ts`, `liaison-maire.test.ts`, `serveur/test/securite-liaison.test.ts` (hors de `securite.test.ts`, que `npm test` borne à 120 s par fichier et qui en prend déjà une centaine).

## Terminal du maire introuvable

**Terminal du maire introuvable (#113, `maire` 0.17.1)** : la cible tmux d'un maire (`state.tmux`) n'est jamais un nom que tmux ne liste pas ni une cible vide. Le `session_name` de l'API Gas City donne la session (`sid`), pas une cible : il n'est retenu que s'il figure dans la liste que `list-sessions` vient de rendre (même passage, aucun appel de plus) ; sinon la cible est `null`. Aucune commande tmux ciblée ne part sans cible (`tmux()` refuse, 503 « terminal du maire injoignable », aucun processus) ;

la cible est lue avant tout `await` dans `execTmux`, et toute frappe (`send-keys` comme `paste-buffer`) passe par `frapper()`, qui refuse (409) si la cible n'est plus celle que le geste a jugée. Une session n'est reconnue qu'à `GC_TEMPLATE` et `GC_SESSION_ID`, lus un à un dans l'environnement **de session** (jamais l'environnement global du serveur tmux).

Une cible qui change de nom pour un même identifiant est corrigée **sans `reset`** (`corrigerCible`) par `follow` ou par la **réévaluation** de `majInvite` (au plus une exploration par `REEVALUATION_MS` = 10 s, un seul vol, sans Gas City, seulement quand le suivi est actif) ; un geste ne corrige jamais la cible, il refuse et demande la réévaluation.

L'état est publié par le champ additif `terminal` de `maire.etat` (un des trois mots `variables-absentes`, `aucune-session`, `acces-en-echec`, omis quand la session est reconnue) : un seul message de journal par changement d'état, jamais par envoi ni par geste, jamais un nom de session, un chemin ni un stderr (l'erreur de tmux est classée en interne par un booléen).

Sans cible, un envoi ne capture rien et passe par Gas City (la ligne de mesure de #106 remplace le segment de capture par le mot fermé `sans terminal`, seule extension de sa grammaire). **Limite dite** : pendant la pause (#111) la réévaluation ne tourne pas ; des variables posées à chaud, ou un nom changé pendant la pause, ne sont pris qu'à la reprise (le passage de `follow` explore au début) ou, suivi actif, au plus 10 s après : « sans relance », pas « à l'instant ».

Recettes : `modules/maire/test/terminal.test.ts`.
