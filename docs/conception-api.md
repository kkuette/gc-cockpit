# Conception : un cockpit qui parle à Gas City par son API, déployé à part, sans tmux local

Tickets #84 (révision 1) et #85 (révision 2). Document de conception, **sans code** : il décide une architecture et un ordre d'étapes, il ne change rien au dépôt.

## Ce que la révision 2 change

La révision 1 posait neuf questions ; le user y a répondu le 2026-12-08 (§7.1). Cela change quatre choses, que cette révision instruit dans le code de `gc` :

1. **Le maire tourne dans un pod à part** (Q1). Presque tout ce que la révision 1 lisait par les fichiers du pod de la ville ou par tmux local passe par ce que `gc` sait d'une **session en pod** : une capture d'écran de 100 lignes relue toutes les 2 s, pas de permissions, pas de transcript (§2.3, §2.5). Pire : sans transcript visible du superviseur, le réconciliateur **efface la clé de conversation** du maire à chaque remplacement de son pod (§2.5, §3.6).
2. **Les gestes sont gardés** (Q2 : « non » au retrait). Un maire en pod exige donc un chemin de terminal dès la première étape. **Choix : un `exec` Kubernetes limité par `resourceNames` aux maires listés, tout de suite ; une route `keys` bornée à demander à l'amont, ensuite** (§5). Le code tmux du module `maire` ne disparaît pas : il change de porteur (local → `exec` → route de l'amont). La première étape ne retire **aucun** geste (§6).
3. **Plusieurs maires, créés et supprimés depuis le cockpit, endormis et réveillés** (planche entière). `gc` offre la création (`POST /sessions`), `close`, `suspend` et `wake` ; il n'offre **ni veille automatique utilisable sur un pod, ni volume par maire** (§3.6). Le cockpit décide donc de la veille, et la veille automatique reste éteinte tant que l'amont n'a pas livré la survie de la conversation (demande A1).
4. **Les étapes sont refaites** : plusieurs maires et la veille se font dès la production (v1.5.1) sur des maires locaux ; seule la mise en pod dépend de l'opérateur et de l'amont (§6). Les demandes à l'amont sont réordonnées (§2.6) ; les trois premières ont un brouillon de ticket (livrés avec le rapport, non publiés).

Ce qui est tranché sort de la section des questions (§7.1) ; il n'en reste que cinq (§7.3). Le complément du maire (runtimes déclarés par un pack, herdr) est intégré à §4.3 et §5.4.

## 0. Résumé et conventions

**Résumé en dix lignes.**

1. Le cockpit devient un Deployment à une réplique, avec son Service, son entrée et un volume à lui pour son état. Il ne partage plus ni pid, ni disque, ni socket avec la ville. Il tient lui-même la clé qui signe ses écritures (Q4) ; le palier sans signature n'est toléré que le temps de l'étape 1 (Q3).
2. Il ne joint la ville que par l'API HTTP du superviseur (Service interne, NetworkPolicy, jetons d'écriture signés), plus un `exec` Kubernetes borné vers les maires.
3. **Le maire est une session en pod** (Q1). Pour une session en pod, l'API rend : l'écran (`peek`, 100 lignes), l'envoi (`submit`, qui ne voit aucun dialogue), l'interruption (`interrupt_now` = Échap). Elle ne rend ni le transcript, ni l'activité, ni les permissions (`pending` : `supported:false`, `respond` : 501).
4. **Tous les gestes sont gardés** (Q2). Ils passent par `exec` vers le pod du maire : le même code tmux, un autre porteur, avec le même `-t main` pour tous les pods (`name.go:17`). Le droit `pods/exec` est limité par `resourceNames` : possible pour les maires **listés**, impossible pour des noms qu'on ne connaît pas d'avance (§5).
5. **Plusieurs maires** : création par `POST /sessions` (le cockpit nomme l'alias, lit ensuite le nom du pod), fermeture par `close`, veille par `suspend`, réveil par `wake`. Le cockpit décide de la veille (délai d'inactivité, gardes) ; `gc` ne peut pas la décider sur un pod (§3.6).
6. **Veille et conversation** : tant que la demande A1 n'est pas livrée, un maire en pod qui dort **perd sa conversation** (la sonde de reprise efface sa clé). La veille manuelle l'annonce ; la veille automatique reste éteinte. Avant la mise en pod (v1.5.1, maires locaux), la veille garde la conversation **si** Claude écrit dans le `~/.claude` du superviseur (condition de la sonde de V, §3.6.5) : à vérifier sur une ville d'essai à l'étape 3.
7. **Tableau de bord de `gc`** : on le double (Q5). **Modules** : posés par un conteneur ponctuel (Q6). **Un cockpit par personne** (Q8). **Stockage partagé** `ReadWriteMany` (Q9) : il porte les volumes de l'étape 1 et, plus tard, la lecture directe des transcripts.
8. **Première étape** (compatible v1.5.1, réversible, **sans retirer aucun geste**) : le cockpit à part dans le mode conteneur existant, avec les volumes partagés, `maire.acces` vers le pod de la ville par un Role `pods/exec` d'un seul nom, et `[supervisor]` réglé (`bind`, `allow_mutations`, `allowed_hosts`).
9. La migration se fait sans coupure : tant que le cockpit tourne dans le pod de la ville, rien ne change pour l'utilisateur.
10. Neuf demandes à l'amont, réordonnées (§2.6) ; trois brouillons de ticket écrits ; cinq questions restantes pour le user (§7.3).

**Branches lues.** `V` = `ville/v1.5.1` (591ab6771, la production). `M` = `origin/ville/main` à `e3fcb0f99` (la cible ; elle porte `[session.k8s] volume_mounts`, absent de V) : **instantané sur lequel les numéros de ligne `M:` ont été pris**. **La cible a avancé** : `origin/ville/main` est maintenant à `0d3671262` (fusion `integration-9-10`, 17 commits plus loin, avant le commit de cette révision). Ce qui en change la conception est cité `M':` (sur `0d3671262`) : `GC_K8S_OWNER_REFERENCE` ([#9]) et les variables de `secret_env` gardées hors de la définition du pod ([#10]). Depuis `e3fcb0f99`, les numéros de `k8s/provider.go` ont glissé d'environ 47 lignes et ceux de `k8s/pod.go` d'environ 6 ; les autres fichiers cités sont inchangés, à quelques lignes près pour `internal/config/config.go` (3 lignes ajoutées) et `internal/api/` (réponse 503 réessayable pour une ville en démarrage, #9871). `U` = `upstream/main` (772a47ff5), lue pour les runtimes déclarés par un pack et pour herdr. La branche locale `ville/main` a 68 commits de retard sur `origin/ville/main` : c'est l'origine qui fait foi. `GC_K8S_OWNER_REFERENCE` est dans `M'` seulement (ni dans `M` à `e3fcb0f99`, ni dans `U`, ni dans V). La conception de l'opérateur Kubernetes de Gas City (`OP:`, `docs/design.md` de son dépôt) : ce qu'elle affirme de `gc` est recoupé dans le code quand la conception en dépend. Les chemins `fichier:ligne` du cockpit sont relatifs à la racine du dépôt, sur `a562bab` (révision 1) ; seuls `Maire.tmux()` (`maire.ts:1651-1672`) et `lireAcces` (`:717-730`) ont été relus sur `ec0a3f8`, les autres numéros de ligne n'ont pas été recontrôlés. Ce qui n'a pas été établi est dit **(non vérifié)**.

---

## 1. Inventaire du couplage actuel

### 1.1 Vue d'ensemble

| Module | tmux | Fichiers de la ville | API de `gc` | Commandes lancées |
|---|---|---|---|---|
| `maire` | **oui** (85 occurrences) | crochets, transcriptions, sessions de Claude, historique, catalogue des `/` | oui, GET et POST | `tmux` |
| `city` | non | transcriptions, racines des rigs, avancement des tâches, `lots_fichier` | oui, GET seulement | aucune |
| `planches` | non | aucun (état propre) | non (passe par `maire.envoyer`) | aucune |
| `tickets` | non | jetons de forge | non (forges en GET) | aucune |
| `documents` | non | racines configurées | non | aucune |
| `questions` | non | fichier des questions du maire | non | `execFile` d'une commande de la ville |
| `usage` | non | relevé d'usage de Claude | non | aucune |
| serveur | non | état propre seulement | non | `fork` des modules |

### 1.2 `maire` (le seul module qui touche tmux)

**Un seul point d'entrée tmux** : `Maire.tmux()` (`modules/maire/maire.ts:1651-1672`). Il lance `spawn('tmux', ['-S', <socket>, cmd, '-t', <session>, …])` sans shell, délai de 10 s. Le socket vient de `cfg.tmux`, sinon de `/tmp/tmux-<uid>/<nom de la city>` (`:1652`). Si `cfg.acces` est posée, la commande devient `acces[0] acces[1..] tmux …` (`:1657-1659`), validée par `lireAcces` (`:717-730`, chemin absolu exigé, shells et `ssh` refusés). `maire.acces` n'est pas un détail du point d'entrée : c'est **la seconde voie documentée d'un maire dans un autre conteneur** (`README.md`, « Instance en conteneur », point 5), un droit `exec` borné côté ville, par exemple `kubectl exec -i … --`. Elle est la version déjà écrite, et limitée à tmux, du moyen (a) du §5.2.

**Les gestes tmux** :

| Geste | Commandes tmux | Fonction (ligne) | Ce que fait la fonction |
|---|---|---|---|
| Trouver la session du maire | `show-environment`, `list-sessions` | `sessionTmux` (`:1496`, `:1499`, `:1509`) | lit `GC_SESSION_ID` et `GC_TEMPLATE`, balaye 50 sessions au plus (`:1514`), garde celles du gabarit (`:1516`), départage par la date de `etat-<id>.json` (`:1519-1528`) |
| Lire l'écran | `capture-pane -p [-J] [-S -120]` | `repondre` (`:1687`), `majInvite` (`:1833`, toutes les 2 s), `expedier` (`:2058`), `avantTouche` (`:2180`), `touchesEcran` (`:1941`) | reconnaît dialogue, invite, saisie vide, enquête (§1.2.1) |
| Envoyer un message | `load-buffer`, `paste-buffer -p -d`, `send-keys Enter` | `taper` (`:1727`, `:1731-1741`) | collage, puis relance si la saisie ne s'est pas vidée (`:1737`) |
| Répondre à une question | `send-keys <touches>`, `-l 1` | `repondre` (`:1678`, `:1701`, `:1709`) | touches d'une réponse, écran de revue, vérification de fermeture (`:1708-1711`) |
| Interrompre | `send-keys Escape` | `interrompre` (`:2294`, `:2301`) | une fois par 3 s au plus |
| Annuler ou modifier le dernier envoi | `send-keys Up`, `C-u`, `BSpace` | `reprendre`/`reprendreSous` (`:2218`, `:2237`, `:2251`), `effacerSaisie` (`:2191`, `:2197`) | rappelle le message dans la saisie, preuve par le transcript (`popAll`), efface |
| Touches brutes | `send-keys <touche>` ou `send-keys -l -- <texte>` | `touchesEcran` (`:1921`, `:1949-1950`) | liste fermée de touches, ou texte borné à 4 096 caractères |

Les commandes exposées au module (`modules/maire/serveur.ts`) : `envoyer` (`:67-76` → `maire.ts:1969`), `repondre` (`:120-128` → `:1678`), `approuver` (`:129-141` → `:2309`, **API seule, sans tmux**), `annuler_claude` (`:160-163`), `modifier_claude` (`:164-167`), `interrompre` (`:169-172`), `touches` (`:175-187`). `modifier` et `retirer` ne touchent que la file du panneau.

#### 1.2.1 Ce que le cockpit déduit de l'écran

Fonctions pures de `maire.ts`, toutes fondées sur le texte de l'interface de Claude Code (donc fragiles à une mise à jour de celle-ci) :

- `dialogueOuvert` (`:661`) : « Enter to select » et les 40 premiers caractères de la question, sur **l'écran visible** (`capture-pane -p -J`) ; c'est la voie de `repondreSous` quand le début de la question est à l'écran (inchangée par #115) ;
- `reconnaitreDialogue` (`:672`, #115, 0.20.1) : verdict à trois valeurs `reconnu | autre volet | introuvable`, jugé seulement quand le début de la première question n'est **pas** dans l'écran visible (dialogue plus haut que le terminal). « Enter to select » et les marques (début de 40 caractères d'au moins `SEUIL_MARQUE` = 12 caractères, d'un libellé ou d'une description de la première question, absent des textes des autres volets) ne comptent que dans la partie **visible** ; le début de la question se cherche dans l'historique et l'écran ensemble ; une invite d'autorisation visible donne `introuvable`, l'écran de revue ou une marque d'un autre volet donne `autre volet`. L'historique ne reconnaît jamais seul ; un doute refuse. La lecture vient de `argsCaptureLarge` (`:695`, la ligne composée du guet, 120 lignes d'historique : `LIGNES_HISTORIQUE`) découpée par `decouperCapture` et `historiqueDe` (`:3594`), une seule invocation, seulement dans ce cas ;
- `ligneEnquete` (`:606-607`) : l'enquête de Claude Code ; si elle est à l'écran, `expedier` colle dans tmux au lieu d'appeler `submit` (`:2064`) ;
- `inviteTerminal` (`:611-615`) : « Do you want to … » suivi de `❯ 1. Yes` dans les 12 dernières lignes ;
- `saisie`, `zoneSaisie`, `saisieVide` (`:618-649`) : le texte entre les deux derniers filets `───` ; zone inconnue = non vide ;
- `dialogueEcran` (`:652`), `ecranInteractif` (`:659-664`), `vueDe` (`:674-679`) : écrans interactifs de Claude (sélecteurs, `/config`…), rendus à la page.

#### 1.2.2 Fichiers de la ville lus par `maire`

| Fichier | Rôle | Lieu du code |
|---|---|---|
| `<crochets>/etat-<sid>.json`, `question-<sid>.json` (défaut `~/.cache/gc-cockpit/crochets`) | état de la session et question en cours, écrits **dans** la session par des crochets de Claude Code ; veillés toutes les 50 ms | `maire.ts:988`, `:1102-1121` ; `serveur.ts:59`, `:234-240` ; écrivains `crochets/etat.mjs:30-52`, `crochets/question.mjs:19-21` |
| transcription de Claude (`transcript_path` donné par le crochet) | le fil ; confinée sous `cfg.transcripts` par `realpath` | `maire.ts:1123`, `:1137-1139`, `:1158-1175` ; défaut `~/.claude/projects` (`serveur.ts:60`) |
| `<dossier du transcript>/<session>/subagents/agent-<id>.jsonl`, `…/tasks/<id>.output` | sous-agents et tâches de fond | `maire.ts:1230-1235`, `:1377` ; `taches.ts:333-345` |
| `~/.claude/sessions/<pid>.json` plus `process.kill(pid, 0)` | tâches de fond vivantes (**exige le même espace de pid**) | `taches.ts:575-608` ; défaut `serveur.ts:63` ; `README.md:252` |
| `~/.claude/history.jsonl` | historique de saisie | `maire.ts:2045` ; `serveur.ts:62` |
| `~/.claude/{skills,commands}` et `<racine>/.claude/{skills,commands}` | catalogue des `/` | `file.ts:88-125` ; `maire.ts:1477` |

Le README demande déjà de monter au **même chemin** `crochets`, `transcripts`, `racine` et `historique` dans les deux conteneurs (`README.md:252`) : c'est le couplage par volumes que la cible supprime.

#### 1.2.3 API de `gc` appelée par `maire`

Base `cfg.api` (défaut `http://127.0.0.1:8372`, `serveur.ts:55`) puis `/v0/city/<nom>` (`maire.ts:1480-1482`), sans authentification. GET : `/v0/cities` (`:1454`, `:1467`), `session/<sid>` (`:1540`), `sessions?template=<modele>` (`:1546`), `session/<sid>/pending` (`:1570`, `:1812`), `session/<sid>/stream?format=raw` en SSE (`:1584` ; événements `message`, `turn`, `activity`, `pending`, `pending_cleared`, `:1076-1094` ; flux jugé mort après 40 s de silence, `:63`), `session/<sid>/transcript?format=raw&tail=1&before=` (`:1485`). POST avec l'en-tête `X-GC-Request: cockpit` (`:1756-1761`) : `submit` `{message}` (`:2064`), `respond` `{action, request_id?, text?}` (`:2314`, action traduite du libellé du bouton par `actionApprobation`, `:2321-2330`). **Repli** : si la connexion est refusée sur `submit`, collage dans tmux (`:1764-1765`, `:1789-1799`).

### 1.3 `city`

- **tmux** : aucun (`modules/city/serveur.ts` n'importe pas `child_process`).
- **API de `gc`, GET seulement**, base `${api}/v0/city/<nom>` : `/v0/cities` (`:329`, `:628`, `:887`) ; `/status` (`:144-200`, `:332`, `:634`, `:928` : `name`, `uptime_sec`, `agents`, `work`, `rig_details[].path`, `path`) ; `/sessions` (`:333` : `id`, `alias`, `session_name`, `template`, `activity`, `active_bead`, `work_dir`, `provider`, `model`, `context_pct`) ; `/beads` (`:334`, `:517`, `:936`), `/beads/graph/<id>` (`:678`), `/bead/<id>` (`:714`, `:977`) ; `/mail` (`:335`, `:787`) ; `/runs` (`:667`) ; `/events?type=execution.step_*` (`:532`) ; `/orders`, `/orders/check`, `/orders/history` (`:902-917`). Lien vers le tableau de bord de `gc` : `${dashboard}city/<nom>/runs/<id>` (`:810`).
- **Fichiers de la ville** :
  - les transcriptions de **toutes** les sessions (`journaux_dossier`, sinon `$CLAUDE_CONFIG_DIR/projects`, sinon `~/.claude/projects`, `:259-262`), retrouvées par le `work_dir` de la session (`:267-284`), 4 Mio de fin puis par décalage (`:225-256`) ;
  - les racines des rigs, tirées de `status.rig_details[].path` et `status.path` (`:638-651`), plus `suivi_racines` (`:653-660`) ; dessous : `<gc.var.dossier>/avancement.md` (`:771`), exigences et plan par `gc.var.requirements_path`, `plan_path`, `artifact_root` (`:794-799`), `.git` et `logs/HEAD` du worktree (`:444-468`), parcours de 5 000 entrées au plus (`:474-510`) ;
  - `lots_fichier` (`:1048-1066`).
- **État propre** : `<etat>/orders/prises.json` (`:845-871`), `<etat>/questions/*.jsonl` (`:1008-1039`).
- **Commandes** : aucune lancée par le cockpit. `taches/scripts/tache.sh` est un outil du maire, branché dans la ville (`README.md:120-131`) : `git fetch`/`worktree add`, `gc bd create`, `gc sling`, `bd list|show|close` (`tache.sh:30-91`).
- **Config et environnement** : `api`, `dashboard` (défaut `http://localhost:8372/`), `city`, `journaux_dossier`, `suivi_racines`, `lots_fichier` (`:1070-1093`) ; `CLAUDE_CONFIG_DIR` (`:262`), `XDG_STATE_HOME` (`question.ts:172`).

### 1.4 `planches`, `tickets`, `documents`, `questions`, `usage`, serveur

- **`planches`** : aucun tmux, aucune API de `gc`, aucun fichier de la ville. Elle n'agit sur la ville que par `ctx.commande('maire.envoyer')` (`modules/planches/serveur.ts:92`, `:160`). Son état est dans `<etat>/planches` (`:25-30`). La CLI `planche.ts`, lancée **par le maire dans la ville**, écrit dans ce dossier et lit `<XDG_CONFIG_HOME>/gc-cockpit/<instance>/config.json` (`planche.ts:584-604`) : c'est un couplage par disque partagé entre la session du maire et le cockpit.
- **`tickets`** : aucun couplage avec la ville. Lit des jetons (`~/.config/gitlab/token`, `~/.config/github/token`, `serveur.ts:21-25`) et les forges en GET (`gitlab.ts:48-85`, `github.ts:56-118`). Dans la cible, les jetons deviennent des Secrets montés.
- **`documents`** : lecture seule sous `racines` (défaut `[]`, `serveur.ts:330`, `racines.ts:47-64`), refus des secrets (`secrets.ts:5-25`). Les racines peuvent viser des dossiers de la ville : rien dans le code ne l'impose.
- **`questions`** : lit `questions.fichier` (fichier du maire, côté ville), veillé par `fs.watch` et relu toutes les 3 s (`serveur.ts:84-140`) ; lance `execFile(questions.commande, …)` (`:31-43`) : `etat --json` toutes les 15 s (`:157`), `valider <n> …` avec le commentaire sur stdin (`:206`), environnement `QUESTIONS_DONNEES` (`:144`). **Couplage le plus dur après `maire`** : une commande de la ville exécutée par le cockpit, sur un fichier de la ville.
- **`usage`** : lit `usage.fichier` (défaut `~/.cache/gc-cockpit/usage-claude.json`, `releve.ts:23-25`) toutes les 30 s ; écrit par `outils/ligne-etat-usage.ts` branché comme `statusLine` de Claude Code. Dans quelle session il est branché : (non vérifié).
- **Serveur** (`serveur/src`) : aucune mention de `gc` ni de tmux. État propre sous les dossiers XDG (`chemins.ts:19-33`), `fork(hote-module.ts)` avec `execArgv: []` (`registre.ts:355`), écoute en `127.0.0.1` par défaut (`ecoute.ts:17`), port 8790 (`principal.ts:39`). Le service d'installation (`outils/service.ts`) pose systemd, cron ou un mode `conteneur` qui ne lance rien (`:13-14`, `:229`).

### 1.5 Ce qu'il faut retenir

Le couplage est **concentré** : `maire.ts` pour tmux, les crochets et transcriptions pour les fichiers, `city` pour les transcriptions et les racines de rigs, `questions` pour une commande et un fichier. Les autres modules ne dépendent de la ville que par configuration.

### 1.6 Ce que le dépôt fait déjà : le mode « instance en conteneur » (#76)

Le dépôt livre déjà un cockpit dans son propre conteneur (`README.md`, « Instance en conteneur », points 1 à 7 ; recettes `modules/maire/test/distant.test.ts`). La conception part de lui, elle ne le refait pas :

- **Installation et lancement** : `outils/installer.sh creer <instance> --service conteneur` (rien n'est lancé) ; processus principal du conteneur sous un init, `principal.ts --instance <i> --ecoute "$ADRESSE"` (points 1 et 2). **`--ecoute`** donne l'adresse au démarrage, celle d'un pod n'étant connue qu'alors : elle suit les règles de la clé `ecoute` (jamais `0.0.0.0` ni `::`, `clients` ou `relais` hors boucle locale).
- **Entrée** (point 3) : `relais` n'admet **ni plage ni nom**, et l'adresse du relais inverse change à chaque redémarrage. Le montage conseillé est donc un **relais local dans le même pod**, qui joint le cockpit par la boucle locale, avec `noms`, `relais_jeton_fichier` et `utilisateurs` ; le relais inverse du réseau ne parle qu'à lui.
- **Mode « API seule »** (point 5, défaut sans `maire.acces`) : la session se trouve par l'API (`maire.ts:1494-1495`, `:1538-1548`), le fil se lit par le transcript (volume partagé) ou par le flux de Gas City, l'envoi passe par `submit`, les approbations par `respond`. **Le README liste déjà ce que ce mode perd** : interrompre, annuler et modifier un message en file, les touches de l'écran interactif, les réponses tapées aux questions du maire, l'envoi de secours quand le superviseur refuse la connexion, le collage pendant l'enquête de Claude Code.
- **Seconde voie, `maire.acces`** (même point) : tmux joint par une commande d'accès (`kubectl exec -i …`), avec toutes les gardes ; le cockpit tient alors un droit d'exécution dans le conteneur du maire.
- **Volumes** (points 6 et 7) : `maire.crochets` et `maire.transcripts` au même chemin dans les deux conteneurs ; `maire.sessions` vide ; pour `city`, `suivi_racines` et `journaux_dossier` sur un partage, sinon le suivi des tâches, les documents des chaînes, les worktrees et les journaux de session disparaissent sans erreur.
- **Mise à jour** (point 4) : `mettre-a-jour` et `revenir` refusent tant qu'un cœur de l'instance tourne dans leur espace de pid ; on arrête le conteneur, on lance l'installeur depuis un conteneur ponctuel monté sur les mêmes volumes, puis on redémarre.
- **Retour arrière** (fin de section) : redéployer hors conteneur, retirer `--ecoute`, `relais`, `noms`, `relais_jeton_fichier`, `utilisateurs` et `maire.acces`.

La conception ajoute ce que ce mode **ne fait pas** : l'écriture signée, la liste des villes, plusieurs maires, les pods, un `exec` borné par maire. Elle **garde** le code tmux, qui change de porteur (§5.3).

---

## 2. Correspondance avec l'API de `gc`

Source : `internal/api/openapi.json` de chaque branche (164 opérations dans V, 176 dans M) et les fichiers cités. Les routes sont sous `/v0/city/{cityName}` sauf mention.

### 2.1 Les besoins courants

| Besoin du cockpit | V (v1.5.1) | M (main) |
|---|---|---|
| Villes, état, santé | `GET /v0/cities`, `…/status`, `/health`, `/v0/readiness`, `…/readiness`, `…/health` | idem, plus `…/health/store` |
| Lister les sessions | `GET …/sessions` (`state`, `template`, `peek`) | idem, plus `wake_reasons` |
| Lire une session | `GET …/session/{id}` : `template`, `state`, `session_name`, `attached`, `running`, `last_output`, `activity`, `submission_capabilities` (`internal/api/handler_sessions.go:26-66`) | idem, plus `agent_name`, `transport` (tmux/acp), `worker_dir`, `activity_source`, `program_status`, `wake_reasons`, `turn` (`handler_sessions.go:27-104`) |
| Fil | `GET …/transcript?format=conversation|raw|structured&tail&before&after` ; `GET …/stream` en SSE | idem ; flux plus un événement `program_status` |
| Envoyer | `POST …/submit {message, intent}`, `POST …/messages {message}` : 202 `{request_id, event_cursor}` | idem, plus `resume`, en-tête `Idempotency-Key`, et `POST …/ops` (message, interrupt, respond, politique `when`) |
| Demande en attente | `GET …/session/{id}/pending` ; agrégat `GET …/pending` | idem |
| Répondre | `POST …/respond {request_id?, action, text?}` | idem, plus idempotence |
| Interrompre | `POST …/stop` (sans corps) ; **`POST …/submit {intent:"interrupt_now"}`** existe aussi (enum `default|follow_up|interrupt_now`, `V:openapi.json`) | `POST …/stop {turn?}` ; `submit interrupt_now` |
| Mode de permission | `POST …/session/{id}/permission-mode {permission_mode}` : refusé en 409 si la session tourne, effet au prochain lancement (`V:internal/api/huma_handlers_sessions_command.go:629`) | idem (`M:…:694`) |
| Tuer, fermer, réveiller, suspendre | `kill`, `close`, `wake`, `suspend` | idem, plus `kill?force`, `pin`, `unpin`, `reset` |
| Courrier | `GET|POST /mail`, `/mail/{id}`, `read`, `mark-unread`, `archive`, `reply`, `thread`, `count` | identique |
| Beads | `GET|POST /beads`, `/beads/ready`, `/beads/graph/{root}`, `GET|PATCH|DELETE /bead/{id}`, `update`, `close`, `reopen`, `assign`, `deps` | identique, plus `GET /work/ready`, `/work/active-step` |
| Ordres, formules, runs, convois, workflows | `GET /orders`, `/orders/history`, `POST /order/{name}/run`, `/formulas…`, `/runs…`, convois, `/workflow/{id}` | identique |
| Événements | `GET …/events`, `GET …/events/stream` (SSE, reprise `after_seq` ou `Last-Event-ID`), `GET /v0/events/stream` global | identique |

Preuves : `V:internal/api/openapi.json`, `M:internal/api/openapi.json` ; sessions `M:internal/api/huma_types_sessions.go:23-265` ; flux `V:internal/api/supervisor_city_routes.go:17-24, 418` et `M:…:535` ; événements `M:internal/api/huma_types_events.go:84-87`.

**Différences V → M qui comptent pour le cockpit** :

- `…/ops` (M seulement) : opérations de « lane » avec politique `when: boundary|after_turn|interrupt|if_idle|now|steer`, annulation d'une opération non commencée par `…/ops/{op}/cancel` ; une opération non listée dans `[ops] authoritative` est refusée en 409 (`M:internal/config/ops.go:125-144`).
- `…/turn` (M seulement) : `source`, `capabilities`, `observation`, `current{id, started_at}`, `recent[]` (`M:internal/api/session_turn.go:35-60`) ; n'est renseigné que si l'hôte de lane `[ops] authoritative` tourne.
- Détection d'interaction : V ne reconnaît que l'**approbation de Claude Code** sur 40 lignes (`V:internal/runtime/tmux/interaction.go:599-640`) ; M reconnaît aussi l'overlay Codex et **AskUserQuestion** (`kind:"question"`) (`M:internal/runtime/tmux/interaction.go:720-786`).
- `transport` dans la session (M) : le cockpit saurait si une session est tmux ou ACP.

### 2.2 « Le maire travaille-t-il ? »

- `activity` : `idle`, `in-turn` ou absent (inconnu). Il est tiré de la **queue du transcript** et seulement si `running` est vrai (`V:internal/api/handler_sessions.go:731` ; `M:…:745-781`).
- `running` ne dit **pas** si l'agent travaille : seulement si le panneau tmux vit (`M:handler_sessions.go:66`).
- « En attente d'une réponse » n'est pas dans la session : c'est `GET …/pending`, ou l'événement `pending` du flux de la session.
- Le cockpit sait déjà s'en servir : événement `activity` (`maire.ts:1076-1094`). Aujourd'hui il y ajoute le crochet `etat-<sid>.json` ; l'API suffit si le transcript est lisible par le superviseur (cas du maire, voir §2.3).

### 2.3 Le fil, selon l'endroit où tourne la session

- Le transcript est cherché sur **le disque du superviseur** : `~/.claude/projects` plus `[daemon] observe_paths` (`M:internal/api/session_runtime.go:137-145`, `M:internal/sessionlog/reader.go:668-689`). Le nom du sous-dossier est calculé depuis le `work_dir` de la session tel que le **superviseur** le connaît (`M:reader.go:657-665, 1657-1700`).
- **Session tmux locale au superviseur** (le cas actuel du maire en v1.5.1) : le JSONL est sur le disque du superviseur ; `transcript` et `stream` marchent pleinement, avec curseurs.
- **Session en pod** : Claude écrit son JSONL **dans le pod**, sous `CLAUDE_CONFIG_DIR=/home/gcagent/.claude` (`M:internal/runtime/k8s/hostenv.go:65-73`, `M:pod.go:903`), avec un dossier de travail `/workspace/<rel>` (`M:pod.go:120-147`) : autre machine, autre nom de dossier. Ni `internal/runtime/k8s` ni `internal/runtime/hybrid` ne lisent de transcript. Ce qui reste, c'est `Peek` : `tmux capture-pane -p -S -100` par `exec` (`M:internal/runtime/carrier.go:124-134`) ; une erreur d'exécution est **avalée** et rend `""` (`M:k8s/provider.go:1063-1067`). La même chose dans V (`V:huma_handlers_sessions_query.go:307`).
- Rien n'**interdit** à `transcript`, `stream` et `History` de lire un fichier qui correspondrait par hasard sur le disque du superviseur ; seule la route `turn` le refuse (`M:internal/worker/turn.go:298`, `M:internal/runtime/turn_identity.go:255-276`). C'est la piste de la lecture par volume (§3.6, §6 étape 4).
- Reprise du flux : `Last-Event-ID` ou `after_cursor`, curseur opaque, **format `structured` seulement** (`huma_types_sessions.go:97-104` dans V, `:144-151` dans M). Le cockpit lit aujourd'hui `format=raw` (`maire.ts:1584`).

### 2.4 Ce que le cockpit fait par tmux, et ce que l'API sait faire

| Geste du cockpit | Ce que fait l'API | Session locale | Session en pod |
|---|---|---|---|
| Trouver la session du maire (`show-environment`, `list-sessions`) | `GET …/sessions?template=` (déjà appelé, `maire.ts:1546`) ; le pod : `session_name` de la session (§3.6) | **remplaçable** | **remplaçable** ; dans le pod la session tmux s'appelle toujours `main` (`M:k8s/name.go:17`) |
| Lire le fil | `transcript`, `stream` | **remplaçable** | **non** : capture de 100 lignes (§2.5) ; ou lecture directe par volume partagé (§3.6) |
| Savoir si le maire travaille | `activity` de la session, événements `activity` | **remplaçable** (réserve du §2.2) | **non** : `activity` absente ; à déduire de l'écran lu par `peek` |
| Lire l'écran (dialogue, saisie vide, enquête) | `GET …/session/{id}?peek=true&peek_lines=N` (capture, sans `-J`) | **remplaçable** | **remplaçable, sans droit d'`exec`** : les fonctions pures du §1.2.1 lisent du texte, d'où qu'il vienne. Fidélité de la capture sans `-J` : **(non vérifié)** |
| Envoyer un message (collage) | `submit` / `messages` | **remplaçable** | **remplaçable**, mais gc ne voit aucun dialogue (`pending` rend toujours rien) : un message peut partir devant une demande de permission. Le cockpit lit l'écran **avant** (`peek`) et refuse si un dialogue est ouvert |
| Répondre à une approbation | `respond` | **remplacé** (`maire.ts:2314`) | **non** : 501 `unsupported` (`M:session/chat.go:2256-2264`) → touches (`exec`) |
| Répondre à une question de Claude (touches) | `respond` si `pending kind:question` (M seulement) | M seulement | **non** → touches (`exec`) |
| Interrompre (`Escape`) | `submit intent:interrupt_now` : pour un pod, le mode « touches » envoie Échap ; `stop` envoie C-c | **remplaçable avec un risque** (R2) | `interrupt_now` : **Échap par l'API**, sans `exec` ; mais l'attente du retour au repos rend aussitôt (hybrid : « non supporté », traité comme `nil`, `M:hybrid.go:208-213`, `M:session/submit.go:506-537`), donc le message qui suit part sans attendre (déduit, non exécuté) |
| Annuler ou modifier le dernier message dans la file de Claude (`Up`, `C-u`) | rien | **non** | **non** → `exec` |
| Touches brutes, écrans interactifs (`touches`) | **aucune route** dans V, M ni U (`git grep SendKeys` vide dans `internal/api` ; aucune route `keys`, `attach`, `exec`, `terminal` dans les trois `openapi.json`) | **non** | **non** → `exec` |

Les routes qui manquent à l'API existent **dans le provider** : `SendKeys` est une méthode du porteur tmux de `gc` (`M:internal/runtime/carrier.go:114`, `U:carrier.go:114`), appelée par ses propres chemins (nudge, interrupt, dialogues). Une route `keys` n'est donc que la colle HTTP d'une fonction qui existe (demande A2).

### 2.5 Une session en pod, route par route

Routage : une session part dans un pod si le fournisseur de la ville est `k8s`, ou, en `hybrid`, si son **nom de session** contient `remote_match` (`M:cmd/gc/providers.go:1417-1423`). En `hybrid`, un maire créé par l'API (nom `s-<id>` ou `<base>-adhoc-<hex>`, §3.6) ne porterait pas ce motif : les maires multiples supposent `provider = "k8s"` pour toute la ville **(le réglage que l'opérateur pose : non vérifié)**.

| Route | Pour une session en pod | Preuve (`M:`) |
|---|---|---|
| `GET session/{id}` | `running` : `tmux has-session` par `exec` ; `attached` : `display-message` par `exec` ; `activity` : **absente** ; `transport` : `tmux` ou `acp`, aucune valeur ne dit « pod » ; `supports_interrupt_now` vrai, `supports_steer` faux | `k8s/provider.go:736-746, 808-820` ; `handler_sessions.go:671, 745-781, 261` |
| `GET transcript` (`conversation`) | **un seul tour** `role:"output"`, `format:"text"` : la capture de 100 lignes | `huma_handlers_sessions_query.go:362-381` |
| `GET transcript` (`raw` / `structured`) | `raw` : `messages` vide ; `structured` : un message `fallback:<id>:1`, partiel, `activity:"unknown"` | `:349-359, 345-346, 400-424` |
| `GET transcript` avec `before` ou `after` | **409** `transcript-cursor-invalidated` ; `tail` est ignoré | `:236-239` ; `apierr/catalog.go:88` |
| `GET stream` | boucle `Peek(100)` **toutes les 2 s**, écran **entier** à chaque changement (pas de différence), battement toutes les 15 s ; l'identifiant d'événement repart de 1 à chaque connexion et `Last-Event-ID` est ignoré (sauf `structured`) ; ce qui défile entre deux captures est perdu ; ni `activity`, ni `program_status`, ni `pending` | `handler_session_stream.go:1520-1806` ; `handler_agent_output_stream.go:18` ; `sse.go:17` |
| `GET pending` | 200 `{supported:false}` | `hybrid/hybrid.go:323-328` ; `session/chat.go:2200-2209` |
| `POST respond` | **501** `unsupported` | `session/chat.go:2256-2264` |
| `POST submit` | envoi `send-keys -l <texte>` puis `Enter` par `exec` ; **le contrôle « un dialogue est-il ouvert ? » ne trouve jamais rien** ; `follow_up` mis en file ; `interrupt_now` : Échap | `runtime/carrier.go:97-112` ; `session/submit.go:166-227` |
| `POST messages` | 202 puis livraison asynchrone, sans délai propre : peut rester en attente sans événement final | `huma_handlers_sessions_command.go:1010-1018, 1092-1096` |
| `GET turn` | `source:"none"`, `observation:"unsupported"` | `api/session_turn.go:110-114` |
| `POST stop` | sans `turn` : interruption par touches ; avec `turn` : 501 | `session_control_ops.go:535-541, 676-692` |
| `GET session/{id}?peek=true&peek_lines=N` | la capture (5 lignes par défaut) ; `peek_strict` (M) échoue au lieu de rendre du vide | `huma_handlers_sessions_query.go:173-189` |

La branche `5-g29-session-pod-hybride` (déjà dans `M`) ne change rien de cela : elle donne une identité de stockage à une session `tmux` routée vers un pod.

**Ce qui survit, et ce qui s'efface.**

| Événement | Ce qui se passe | Preuve |
|---|---|---|
| Redémarrage du superviseur, arrêt gracieux | sessions et pods **gardés** si `GC_SUPERVISOR_PRESERVE_SESSIONS_ON_SIGNAL=1` ; sinon l'arrêt est destructif et supprime les pods. Cette variable est posée par l'unité systemd que `gc` génère ; pour un superviseur en pod, par son manifeste (l'opérateur la pose, `OP:1247` : conception, non vérifié dans un manifeste réel) | `M:cmd/gc/cmd_supervisor.go:325, 449-458` ; `M:city_runtime.go:5361-5465` |
| Redémarrage du superviseur, arrêt brutal (OOM) | les pods existent encore ; que la réadoption les traite comme le cas gracieux : **(non vérifié)** (`OP:1642`, U5) | `M:k8s/provider.go:969-1037` |
| Propriétaire des pods de session (`M'` seulement) | si `GC_K8S_OWNER_REFERENCE` est posée (objet JSON `apiVersion`, `kind`, `name`, `uid`), chaque pod de session porte `metadata.ownerReferences` et le ramasse-miettes de Kubernetes le supprime quand le propriétaire disparaît. Le propriétaire est un objet stable, **jamais le pod du superviseur** : un redémarrage du superviseur ne les ramasse pas. **Un propriétaire absent, d'`uid` faux (faute de frappe, ville recréée sous le même nom) ou d'un autre namespace supprime les pods des maires, sans erreur de `gc`**, qui ne le vérifie pas et les recrée. Les pods restent retrouvés par leur label, jamais par leur propriétaire ; les pods terminés ne sont pas ramassés par ce mécanisme | `M':k8s/provider.go:68, 321-351` ; `M':k8s/AGENTS.md`, « Session pod owner reference » |
| Remplacement du pod du maire (suspend puis wake, nœud perdu, pod mort) | **nouveau pod, même nom** (`SanitizeName(session_name)`, `Start` supprime l'ancien puis recrée) ; `RestartPolicy: Never` ; `/home/gcagent` vient de l'image et **disparaît** ; `/workspace` est un `emptyDir` | `M:k8s/provider.go:396-409` ; `M:pod.go:594-601, 680` |
| La conversation Claude Code | `--resume <clé>` si `gc` croit le transcript présent. **Avant chaque démarrage préparé, la sonde cherche `<racine>/<dossier du work_dir superviseur>/<clé>.jsonl` sur le disque du superviseur** ; pour un pod elle lit « absent », **efface la clé**, et le pod repart sur une conversation neuve (événement `session.conversation_reset{reason:stale-key}`). V fait de même, et efface même une clé jamais validée (relu dans le code : `M:cmd/gc/session_lifecycle_parallel.go:1496-1531`) | `M:session_lifecycle_parallel.go:1480-1531, 3534-3543` ; `V:…:1107-1128` ; `M:session/REQUIREMENTS.md:87` |
| Le départ par l'API (worker) | un démarrage déjà validé lance `--resume` **sans** regarder la sonde ; si le transcript manque, la reprise échoue : 409 `conversation_retained`. Quelle voie suit un `wake` : le réconciliateur (contrôleur) : **(non vérifié en détail)** | `M:worker/handle_lifecycle.go:811-883` ; `M:session/REQUIREMENTS.md:87-88` |

**`volume_mounts` (M seulement)** : `[[session.k8s.volume_mounts]]` avec `claim` et `mount_path`, `sub_path` et `read_only` facultatifs ; la variable `GC_K8S_VOLUME_MOUNTS` (tableau JSON) remplace la liste (`M:internal/config/k8s_volume_mounts.go:43-89`, `M:k8s/provider.go:190-219`). Il monte des PVC **existants** (gc n'en crée aucun), dans le conteneur `agent` de **tous** les pods de session : le nom du claim est le même pour toutes (l'expression régulière interdit les accolades, `:22, 50`), donc **un volume par maire n'est pas exprimable**. Rien n'interdit un PVC sur `/home/gcagent/.claude` ou sur son seul `projects` (`sub_path`) ; mais à chaque démarrage le pod recopie dans `~/.claude` les identifiants Claude (`cp -rL /tmp/claude-secret/. ~/.claude/`) et réécrit `.claude.json` (`M:pod.go:239-263`) : monter tout `~/.claude` mettrait les identifiants en clair sur le volume. **Monter `projects` seul** (`mount_path=/home/gcagent/.claude/projects`) garde les conversations sans les identifiants. Un volume `ReadWriteMany` monté dans le pod du cockpit en lecture seule lui donnerait le fil complet, sans l'API (§3.6). La sonde de reprise lit « le `projects` d'un `CLAUDE_CONFIG_DIR` absolu de l'environnement de lancement » (`M:session/REQUIREMENTS.md:88`) : monter le même volume au même chemin dans le pod du superviseur pourrait la satisfaire, **mais** le nom du sous-dossier dérive du `work_dir` (superviseur d'un côté, `/workspace/<rel>` de l'autre) et rien ne traduit l'un en l'autre (`M:reader.go:1657-1700`, `M:pod.go:120-147`) : **(non vérifié, à essayer sur une ville d'essai)**. La conclusion reste : la survie de la conversation demande un changement de `gc` (demande A1).

### 2.6 Ce que l'API ne sait pas faire : les demandes à l'amont, réordonnées

Ordre fixé par les réponses du user : un maire en pod (Q1) qui s'endort et se réveille sans perdre sa conversation, des gestes gardés (Q2), le fil et les permissions ensuite. Les labels A1 à A9 remplacent les numéros de la révision 1. Chaque demande est un ticket à part ; **la voie de l'amont (Q7 : « oui »)** n'est prise que par le user : les trois premiers brouillons sont dans le dossier de la tâche, non publiés.

| # | Demande | Pourquoi dans cet ordre | Ce qui la remplace en attendant |
|---|---|---|---|
| **A1** | **La conversation d'une session en pod survit au remplacement de son pod** : un foyer persistant **par session** (volume dérivé du nom de session), et une sonde de reprise qui ne lit pas « absent » pour un runtime dont les transcripts ne sont pas sur le disque du superviseur | sans elle, la veille et tout remplacement de pod effacent la conversation du maire (§2.5) ; la veille demandée par le user n'a pas de sens | rien : la veille automatique reste **éteinte**, la veille manuelle l'annonce ; le fil complet par volume partagé, sans la reprise |
| **A2** | **Des touches bornées** : `POST …/session/{id}/keys`, liste fermée, empreinte d'écran vérifiée juste avant, journal sans contenu | garder les gestes (Q2) sans donner `pods/exec` au cockpit ; seul moyen d'en offrir aux maires créés à la demande (§5) | `exec` borné par `resourceNames`, pour les maires listés |
| **A3** | **Le fil et les interactions d'une session en pod** : transcript et activité lus depuis le pod (ou du volume), `pending` et `respond` par un `InteractionProvider` du provider k8s | un fil complet et des permissions répondables sans écran | `peek` toutes les 2 s ; lecture directe du volume partagé ; réponses par touches (`exec`) |
| A4 | Veille d'une session en pod : `SnapshotIdle` du provider k8s, `sleep_after_idle` honoré sur un runtime `timed_only` si le propriétaire le pose. Le réveil sur `submit` d'une session sans verrou **existe déjà** (M et `upstream/main`, §3.6.3) : ne pas le redemander ; ce qui manque pour un pod, c'est de savoir si une session en pod endormie sans verrou peut exister et se réveiller ainsi (à mesurer, étape 3) | `gc` déciderait de la veille et le cockpit n'aurait plus à la piloter | le cockpit décide (§3.6) |
| A5 | Le lien session → pod (nom du pod, état du conteneur), `pending` dans la réponse de session, `transport` qui dit « pod » | le cockpit lit `session_name` et en tire le nom du pod par la règle publique de `SanitizeName` | calcul côté cockpit |
| A6 | Rappeler le dernier message de la file de Claude (annuler, modifier) | geste distinct des touches : un état de Claude Code | `Up`/`C-u` par `exec` |
| A7 | Une attache de terminal humain (pty, WebSocket) ; `tty.attach` est « réservé » dans le protocole des runtimes (`U:docs/reference/exec-session-provider.md`, tableau des capacités) | un terminal dans la page | la commande `kubectl exec -it … tmux attach -t main`, avec les droits de l'humain |
| A8 | Une lecture signée qui couvre `/v0/cities`, `/v0/events*`, `/api/*`, `/health` (`M:internal/config/config.go:2857-2872`) | rempart de la lecture | NetworkPolicy |
| A9 | Une lecture bornée de fichiers du workspace (rapports, `avancement.md`, catalogue des `/`) | les volumes partagés de l'étape 1 s'éteignent | volumes partagés en lecture seule |

L'opérateur porte déjà A1, A4 sous les noms G13, G21, G27, G28 (`OP` §11.4 et §15 : « chaque point est un ticket à part ») : la demande A1 recouvre G13 (volume par session) et G21 (sonde) ; elle ne doit pas en doubler le ticket. Que l'opérateur et ce cockpit demandent la même chose est un point à faire connaître au user avant de publier (§7.3, Q11).

---

## 3. Architecture cible

### 3.1 Le cockpit comme déploiement

- **Deployment**, une réplique, stratégie `Recreate` : l'état est sur un volume en lecture-écriture unique, deux répliques se le disputeraient. L'instance est unique par conception (files, bus en mémoire).
- **Volume** : un PVC pour les dossiers XDG de l'instance (config, état, modules installés, sources de modules). Il remplace `~/.config`, `~/.local/state`, `~/.cache` de `chemins.ts:19-33`. Rien d'autre n'y est écrit.
- **Service** `ClusterIP` vers le port du cockpit ; **entrée** (Ingress ou Gateway) avec TLS et authentification de l'utilisateur **devant** le cockpit.
- **Le cœur du cockpit ne change pas ses garanties** (`CLAUDE.md`) : il n'écoute pas sur `0.0.0.0`, n'admet un autre nom d'hôte que présenté par un relais **listé**, et ne lit que deux en-têtes de relais, **dans ce mode seulement et d'un relais listé** : `X-Relais-Jeton` et l'en-tête d'identité (`Remote-User`, ou `identite_entete`) ; aucun `X-Forwarded-*`, aucun `Forwarded` (#88 : plus de jeton de navigateur, l'authentification est celle de l'entrée web). Le mode conteneur du dépôt (§1.6) règle déjà la question : `relais` n'admet ni plage ni nom, et l'adresse du relais inverse change à chaque redémarrage ; on place donc **dans le même pod un relais local** qui joint le cockpit par la boucle locale (`ecoute: 127.0.0.1`, `relais: ["127.0.0.1"]`), avec `noms` (le nom public), `relais_jeton_fichier` (Secret monté, `X-Relais-Jeton` **exigé**) et `utilisateurs` (l'identité admise, posée par l'entrée web après authentification) ; seul ce relais est joint par le relais inverse du réseau. L'adresse d'écoute passe par `--ecoute` au lancement. Conséquence connue : `localhost:<port>` reçoit 403 dans ce montage et l'adresse s'obtient par `principal.ts --lien` (`https://<nom public>/`, sans fragment : `README.md`, point 3).
- **Modules** : l'installation d'un module exige `node outils/module.ts installer` sur une source sous `sources_modules`. Le mode conteneur règle la mise à jour par un conteneur ponctuel monté sur les mêmes volumes (`README.md`, point 4, §1.6) : le cockpit s'arrête, l'installeur passe les gates, le cockpit repart. Le user a choisi le conteneur ponctuel (Q6) ; la variante « modules construits dans l'image » est écartée : elle changerait la règle « jamais depuis une copie de travail ».
- **Secrets** : les jetons de forge et de mise à jour, la clé de signature des écritures (§3.2), montés en Secrets Kubernetes en fichiers ; le code lit déjà ses jetons dans des fichiers.
- **Droits Kubernetes du cockpit** : un **ServiceAccount à lui**, dont le jeton ne sert qu'à `kubectl` (§5.3), et un Role `get` sur `pods` et `create` sur `pods/exec` limité par `resourceNames` aux pods des maires listés (§5.2). Il n'a **aucun** droit sur les PVC, les Secrets ni les Roles. **Condition sur `get` : la définition d'un pod est lisible par quiconque peut le `get`.** En `M'`, une variable déclarée dans `secret_env` n'y figure que comme `secretKeyRef`, jamais comme `value` (`M':k8s/pod.go:872-878`, `AGENTS.md`, « Credentials in the pod definition ») ; **en V ce n'est pas acquis** (V ne projette par référence que `GITHUB_TOKEN`), et en `M'` les identifiants de la base de beads passent encore tels quels tant qu'ils ne sont pas déclarés en `secret_env` (`M':pod.go:847`, « intentionally pass through »). Avant d'accorder `get`, on lit la définition du pod visé pour y chercher une valeur littérale d'identifiant. **Constaté sur le premier cockpit à part (maire en pod) : la condition n'est pas remplie** (`GC_INSTANCE_TOKEN` et `BEADS_HOLDER_TOKEN` en clair) et `resourceNames` **est honoré** par `pods/exec` ; si `get` sur `pods` est nécessaire à `kubectl exec` reste à établir (`docs/deploiement-k8s.md`, V1, V3 bis).

### 3.2 Joindre l'API du superviseur : trois moyens, un choix

Contexte : le cockpit parle au **superviseur** (routes `/v0/cities`, `/v0/city/{cityName}/…`), et l'opérateur ne lance que lui. Le superviseur lit ses réglages réseau dans la table **`[supervisor]` de `supervisor.toml`** (`~/.gc/supervisor.toml` ou `$GC_HOME/supervisor.toml`) : `bind`, `port`, `allow_mutations`, `allowed_origins`, **`allowed_hosts`**, `write_auth_verify_key`, `write_auth_required` (`V:internal/supervisor/config.go:41-55`, `M:…:41-55`). **`[api]` de `city.toml` est la configuration du contrôleur de ville autonome** (`V:cmd/gc/controller.go:1464`) : y poser ces clés resterait **sans effet** sur le superviseur et laisserait le palier A en place sans qu'on le voie. Si une ville tourne un jour en contrôleur autonome, elle se règle par `[api]` (mêmes clés) ; le reste de ce document suppose le superviseur.

Par défaut le superviseur écoute sur la boucle locale ; une adresse non-loopback sans `allow_mutations` le met **en lecture seule** (`V:cmd/gc/cmd_supervisor.go:1475-1478`, `M:…:1667-1668`) ; toute mutation exige l'en-tête `X-GC-Request` (`city_scope.go:89`). **Toute requête dont le Host n'est ni une boucle locale ni listé dans `[supervisor] allowed_hosts` est refusée** (421) : `withHostAllowing` compare le nom **sans le port, en minuscules, sans joker** (`V:internal/api/middleware.go:167-172, 258-285`, branché par `V:cmd/gc/cmd_supervisor.go:1491-1493`, contrôle à `M:internal/api/middleware.go:175`) ; le runbook le dit (« public hostname in `[supervisor] allowed_hosts` or every request dies 421 », `V:docs/runbooks/remote-hardened-city.md:108`). Un cockpit qui joint le superviseur par le nom de son Service est donc refusé, **même en GET**, tant que ce nom n'est pas listé. Le cockpit lit déjà en GET et écrit en POST (`submit`, `respond`) ; l'étape 3 y ajoute `POST /sessions`, `close`, `suspend`, `wake` et `kill` (§3.6).

| Moyen | Ce que c'est | Pour | Contre |
|---|---|---|---|
| A. Rien de plus que l'adresse : `[supervisor] bind` non-loopback, `allow_mutations`, `allowed_hosts` (nom du Service), NetworkPolicy | seul le pod du cockpit peut joindre le Service du superviseur | aucun code, aucune clé ; exact tant que la NetworkPolicy tient | un bind non-loopback avec `allow_mutations` et sans clé **fait échouer le démarrage** sauf l'acquittement `write_auth_allow_unverified` (le garde G10, `V:cmd/gc/cmd_supervisor.go:1496-1501`) : le palier A **exige** donc ce réglage explicite ; tout pod admis peut tout écrire |
| B. Lecture seule | `[supervisor] bind` non-loopback, `allowed_hosts`, `allow_mutations` faux | aucune écriture possible, sûr | le cockpit ne peut ni envoyer ni répondre : cela supprime son rôle de pilotage |
| C. **Écriture signée** | `[supervisor] write_auth_verify_key` (ed25519, `kid:clé`) ; chaque mutation porte `X-GC-City-Write`, jeton **à usage unique, lié au digest de la requête**, audience `gc-city-write.v2` (`M:internal/api/writeauth.go:20-44, 172-255`) ; présent aussi dans V (`V:internal/api/writeauth.go`, `docs/runbooks/remote-hardened-city.md`) | une écriture volée ne se rejoue pas ; le superviseur ne tient que la clé publique ; combiné à la NetworkPolicy, deux verrous indépendants | le cockpit doit **signer** : il tient la clé privée (Secret) et doit produire le jeton à chaque POST. Le format exact des revendications (paquet `citywriteauth`) est **(non vérifié)** ici ; `gc context … --grant-command` est le client de référence |

La lecture signée (`read_auth_verify_key`, en-tête `X-GC-City-Read`) existe aussi, mais ne couvre pas `/v0/cities`, `/v0/events*`, `/api/*`, `/health` (demande A8, §2.6), et le runbook de `gc` dit que le plan de lecture est sinon **sans authentification** et exige un front réseau/TLS (`M:docs/runbooks/remote-hardened-city.md:23-44`).

**Choix : C, avec la NetworkPolicy en plus.** Raison : le cockpit pilote un maire qui tourne sans demande de permission ; une écriture sur cette API est un ordre. La NetworkPolicy dit *qui peut parler*, la signature dit *ce qui a été voulu*. Le user a tranché : le moyen A est toléré **le temps de l'étape 1** (Q3 : oui) et exige l'acquittement `write_auth_allow_unverified` ; l'étape 2 pose la signature, et **le cockpit tient la clé privée** (Q4 : oui, une clé par ville). Pour la lecture : NetworkPolicy seule, plus la clé de lecture quand l'amont couvrira `/v0/cities` et les événements.

Cet ensemble pose une exigence à l'opérateur, que le user a voulu simple : un **Service** pour l'API du superviseur, le `supervisor.toml` du superviseur (`[supervisor]` : `bind`, `allow_mutations`, **`allowed_hosts` = le nom du Service tel que le cockpit le présente**, clé publique), et la NetworkPolicy. L'opérateur ne lance toujours que le superviseur ; il doit seulement poser ce `supervisor.toml` avec le reste, tout le reste est déclaré à part. Les clés `[supervisor]` de `V` et de `M` portent le même nom (`V:internal/supervisor/config.go:41-55`, `M:…:41-55`) ; en `M`, `gc supervisor reload` change les clés d'écriture sans redémarrage, le reste étant lu au démarrage (`M:internal/supervisor/config.go:53-55, 66`) ; ce rechargement en `V` : **(non vérifié)**.

### 3.3 Ce qui reste de fichiers partagés avec la ville

| Couplage actuel | Dans la cible | Moyen |
|---|---|---|
| crochets `etat-`, `question-` | disparaissent | `activity`, `pending`, flux de session (V : activité seule ; la question demande M) |
| transcription du maire | disparaît **pour un maire local** ; pour un maire en pod : §2.5 | `transcript`, `stream` ; en pod, `peek` ou volume partagé |
| transcriptions des autres sessions (`city`) | **tant que les sessions sont dans le superviseur** : `transcript` ; **en pod** : demande A3 | à défaut, `peek`, ou lecture directe d'un volume partagé (§3.6.5) |
| racines des rigs, `avancement.md`, plan, `.git` du worktree (`city`) | **volume partagé en lecture seule** monté dans le cockpit (le cockpit ne l'écrit pas) | repli : la vue de suivi dégrade en « données indisponibles » sans volume |
| catalogue des `/` (skills, commandes) | volume partagé en lecture seule, ou liste dans la config du cockpit | demande A9 si l'on veut une route |
| `~/.claude/sessions/<pid>.json` (`taches.ts`) | **supprimé** : exige le même espace de pid, impossible dans un autre pod | tâches de fond lues dans le fil ; routes `session/{id}/agents` des deux branches **(contenu non vérifié)** |
| historique de saisie (`history.jsonl`) | remplacé par l'historique du cockpit lui-même (`<etat>/maire/envois.jsonl` existe déjà, `maire.ts:2023-2035`) | purement interne |
| `questions.fichier`, `questions.commande` | **à repenser** | voir ci-dessous |
| `usage` (relevé de Claude) | écrit par un crochet **dans** la session ; à remplacer par l'activité `context_pct` des sessions, ou par un volume | (non vérifié : ce que le relevé contient de plus) |
| CLI `planche.ts` et `question.ts` lancées par le maire | **couplage inverse** : la session du maire écrit dans l'état du cockpit | à remplacer par une route HTTP du cockpit, authentifiée par jeton propre à la ville ; sinon volume en écriture partagé |

`questions` est la seule exécution de commande de la ville par le cockpit. Dans un pod à part, ni le fichier ni la commande n'existent. Proposition : la ville **pousse** ses questions par une route du cockpit (module `questions`), et la validation revient par une commande `maire.envoyer`/mail. Ce n'est pas un changement du cœur, mais d'un module de la ville.

### 3.4 Plusieurs villes, plusieurs maires

- **Villes** : `GET /v0/cities` (`items[]{name, path, running, status}`, `V:openapi.json:26666`) donne la liste ; le cockpit choisit déjà « la city qui tourne » (`cityQuiTourne`, `city/serveur.ts:329`). La cible remplace le choix implicite par une **liste de villes** en config : `{nom, api, jeton d'écriture, gabarits de maire}`. Aucun défaut ne nomme une ville (garantie du dépôt).
- **Maires** : un maire est **une session de `gc`** (Q1 : en pod à part), créée à partir d'un gabarit ; §3.6 dit comment elle naît, dort, se réveille et meurt. Dans une ville, des maires **déclarés** (sessions nommées du pack, `mode = "always"` ou `"on_demand"`) et des maires **créés par le cockpit** (par l'API) coexistent ; les premiers ne se ferment pas (409, `huma_handlers_sessions_command.go:1418-1423`).
- **Interface** : le module `maire` devient un panneau **par maire**, avec des onglets (ville, maire) ; la file, l'historique et les pièces ont leur état par maire (`<etat>/maire/<ville>/<maire>/…`). Aujourd'hui l'état de la file est unique (`<etat>/maire/file.json`, `maire.ts:855-877`) : c'est le principal changement de données, avec une migration (l'ancien fichier devient celui du premier maire de la première ville). La liste des maires que le **cockpit** a créés est tenue dans son état (`<etat>/maire/maires.json`) : en M la création n'accepte pour `metadata` que des clés `real_world_app_*` (V n'a pas ce champ) (`M:internal/api/huma_types_sessions.go:52-63`), on ne peut pas y marquer l'origine.
- **Un cockpit par personne** (Q8, tranché) : le cockpit est déjà par personne ; une personne = un cockpit = plusieurs villes et plusieurs maires. Faire servir un seul cockpit à plusieurs personnes serait une authentification des utilisateurs : hors de cette conception.

### 3.5 Cockpit ou tableau de bord de `gc`

Le tableau de bord de `gc` est compilé dans le superviseur, servi sur la même origine, désactivable (`GC_SUPERVISOR_DASHBOARD=0`) (`V` et `M:cmd/gc/supervisor_dashboard.go:43-46`) ; il affiche agents, sessions, beads, courrier, runs, santé (`M:docs/getting-started/dashboard.md:34-39`). Il ne tourne pas à part : `gc dashboard` ouvre l'adresse du superviseur (`cmd_dashboard.go:20-60`). Il **répond** aux demandes (`respondSession`) mais **n'envoie aucun message à une session** : ses écritures sont `createBead`, `sendMail`, `replyMail`, `respondSession`, plus les écritures du courrier `archive`, `read`, `mark-unread` et **`sling`** (`M:internal/api/dashboardspa/web/frontend/src/supervisor/client.ts:25-35, 502-510`). Il **distribue donc du travail** (`sling`), sans parler à une session.

| Choix | Pour | Contre |
|---|---|---|
| Réutiliser, renvoyer | zéro code, suit la version de `gc` | ne pilote pas le maire ; autre origine, autre authentification ; pas de planches, de file, de pièces, de tickets, de documents |
| Doubler | garde ce qui fait le cockpit : maire, file, planches, tickets, documents ; lecture seule du reste | deux interfaces sur les mêmes données |
| Fondre | une seule | dépend du superviseur, pas de modules à chaud |

**Choix : doubler, et renvoyer** (Q5 : « il le double », tranché). Le cockpit ne refait ni le courrier, ni les beads, ni les runs, ni la santé : il garde ses vues de suivi (déjà écrites, `city`) mais les liens « voir dans Gas City » mènent au tableau de bord (c'est déjà le cas pour les runs, `city/serveur.ts:810`), via l'adresse publique de celui-ci en config. Le cockpit garde le pilotage du maire, les planches, la file, les tickets et les documents. Si l'amont donne l'envoi de message au tableau de bord, la question se reposera.

### 3.6 Plusieurs maires : naissance, veille, réveil, volume

Le user veut que le cockpit puisse **créer et supprimer des maires**, qu'ils soient **mis en veille quand on ne s'en sert pas** et **réveillés quand on s'en sert**. Voici ce que `gc` offre (lu dans `M`), ce qui manque, et ce que le cockpit en fait.

#### 3.6.1 Naître

- **Route** : `POST /v0/city/{cityName}/sessions`, réponse **202** `{status:"accepted", request_id, event_cursor}` (`M:internal/api/supervisor_city_routes.go:388-396`, `huma_types_sessions.go:73-88`). Corps : `kind:"agent"`, `name` = le gabarit `[[agent]]`, `alias` (facultatif), `title`, `options`, `message`, `project_id` ; l'ancien `session_name` est refusé (`huma_handlers_sessions_command.go:93-95`). **En M** l'en-tête `Idempotency-Key` est admis (création, `close`, `suspend`, `wake`, `M:openapi.json`) et le cockpit en pose un par geste. **En V il n'existe pas** : `POST /sessions` n'a pour paramètres que `X-GC-Request` et `cityName` (`V:internal/api/openapi.json`), `humaHandleSessionCreate` ne lit aucun en-tête d'idempotence (`V:huma_handlers_sessions_command.go:39-300`) ; seule l'ancienne route `/v0/sessions` en lit un (`V:handler_session_create.go:65`). **En V l'unicité vient de l'alias**, que le cockpit pose toujours : `gc` le réserve sous un verrou d'identifiant puis refuse un alias déjà pris (`session.WithCitySessionIdentifierLocks`, `EnsureAliasAvailableWithConfig`, `V:huma_handlers_sessions_command.go:175-183`). S'y ajoute un **verrou de création en vol côté cockpit** (une création par alias à la fois ; le bouton reste inactif jusqu'au résultat). Un double clic ne fait donc pas deux maires, en V comme en M ; après une réponse perdue, le cockpit relit `GET …/sessions` par alias avant de recréer. Le dossier de travail n'est pas choisi par l'appelant (déduit du gabarit, `session_create_agent.go:79-105`).
- **Le gabarit doit admettre plusieurs sessions** : `max_active_sessions` absent ou différent de 1 ; sinon 400 `demand-only-singleton` (`:156-161`, `internal/config/session_capacity.go:52-61`). C'est un réglage du **pack** de la ville, pas du cockpit.
- **Le résultat arrive plus tard** : l'id de la session n'est pas dans la réponse ; il vient de l'événement `request.result.session.create` ou de `GET …/request/{requestId}` (`supervisor_city_routes.go:426-437`). La création est « différée » : la session est confiée au contrôleur, qui démarre le pod aussitôt ; l'API attend jusqu'à 120 s qu'elle accepte des commandes (`huma_handlers_sessions_command.go:220-259`). États : `start-pending` → `creating` → `active` (`M:internal/session/state_machine.go:44-55`).
- **Nom** : l'appelant ne nomme que l'`alias` (64 caractères au plus, sans préfixe `s-`, ni `human`, unicité vérifiée sous verrou, `names.go:148-171`, `huma_handlers_sessions_command.go:230-245`). Le **nom de session**, lui, est choisi par `gc` : `<base>-adhoc-<10 hexadécimaux aléatoires>` pour un gabarit multi-session sans alias (`internal/session/names.go:93-115`), sinon `s-<id du bead>` (**usage à la création : non vérifié**). Renommer : `POST …/rename {title}` ne change que le titre ; `PATCH …/session/{id}` change `alias` et `title` (`huma_types_sessions.go:166-173`) ; l'alias d'une session nommée configurée est immuable.
- **Le nom du pod** = `SanitizeName(session_name)` : minuscules, tout caractère hors `[a-z0-9-]` devient `-`, 63 caractères au plus, aucun suffixe aléatoire (`M:internal/runtime/k8s/name.go:29-57`, `pod.go:446`). **Le cockpit ne le calcule jamais d'avance : il lit `session_name` dans `GET session/{id}`** puis applique la règle publique. **Le nom est stable** : il vient du bead, `Start` supprime un pod mort puis recrée le même nom (`provider.go:396-409`) ; seul l'UID change. Deux noms qui s'assainissent pareil entrent en collision (`a_b`/`a-b`, majuscules, troncature à 63) : le cockpit refuse un alias dont l'assainissement en rencontre un autre.
- **Ce que le pod porte** : label `gc-session=<session_name>` (assaini, 63 caractères), `gc-agent`, annotation `gc-session-name` ; `gc` retrouve ses pods **par le label**, jamais par leur nom (`pod.go:662-674`, `provider.go:1273-1298`).
- **Mémoire** : un pod demande 500m de CPU et 1 Gi, plafonne à 2 CPU et 4 Gi, la même valeur pour tous (`provider.go:165-168`, `config.go:2196-2203`). Un maire en a tenu environ 300 Mo (`OP:1079`, essai local). N maires éveillés = N × 1 Gi **demandés**.

#### 3.6.2 Mourir

| Geste | Le pod | La ligne de session | Preuve |
|---|---|---|---|
| `POST …/session/{id}/close` | supprimé | fermée pour toujours ; ses attentes annulées, ses identifiants d'une session nommée libérés | `supervisor_city_routes.go:462-466` ; `manager.go:1964-1984` |
| `close?delete=true` | supprimé | fermée puis **effacée** | `huma_types_sessions.go:200` ; `huma_handlers_sessions_command.go:1444-1456` |
| `POST …/session/{id}/kill` (`?force`) | supprimé | reste ouverte, `asleep`, `sleep_reason=killed` ; relancée par le contrôleur selon son cycle (pour une session de l'API : non vérifié) ; 409 s'il reste un sous-agent vivant, sauf `force` | `supervisor_city_routes.go:443-446` ; `manager.go:2020-2022` |
| `close` d'un maire déclaré `mode="always"` | — | **refusé** (409) | `huma_handlers_sessions_command.go:1418-1423` |

Aucun chemin lu (`close`, `kill`, `Stop`) n'efface un volume ou un PVC : `gc` n'en crée ni n'en supprime (`M:internal/config/config.go:2231-2234`). Il n'existe pas de route `DELETE` de session.

#### 3.6.3 Dormir : qui décide

**`gc` ne le peut pas sur un pod.** La veille par inactivité repose sur `detached_at`, écrit seulement si la classe est interactive **et** que le runtime déclare la capacité de veille `Full` ; le provider k8s déclare `TimedOnly` (`M:k8s/provider.go:1130-1144`, relu) et une session interactive sur un runtime non `Full` voit sa politique forcée à `off` (`M:cmd/gc/session_sleep.go:101-109`, relu). `sleep_after_idle` n'a donc **aucun effet** sur un maire en pod (conclusion tirée du code, **non observée**). Il reste `[chat_sessions] idle_timeout` : global à la ville, il suspend « doucement » (sans verrou) toute session `active` non attachée dont `LastActive` est ancien (`M:cmd/gc/chat_autosuspend.go:21-71`, relu) ; l'opérateur note que l'horloge d'activité d'un Claude qui redessine sa ligne d'état reste « perpétuellement fraîche » (`OP:1099`, **non vérifié**). Ni l'un ni l'autre ne donne un réglage **par maire**, et les réglages de gabarit (`sleep_after_idle`, `idle_timeout`) valent pour toutes les sessions du gabarit.

**Le cockpit décide, par un délai d'inactivité par maire** (clé de config du maire, **éteinte par défaut pour un maire en pod** tant que A1 n'est pas livrée, §3.6.5 ; 30 minutes proposées pour un maire local, **une fois la vérification de l'étape 3 réussie**, §3.6.5). Il suspend (`POST …/suspend`) **seulement si toutes ces gardes tiennent** :

1. aucun message du user ni du maire depuis le délai (le cockpit les voit tous : file, `submit`, fil) ;
2. l'écran lu par `peek` est au repos **à trois lectures de suite** : saisie vide, aucun dialogue, aucun tour en cours (les fonctions du §1.2.1) ;
3. aucun message en file dans le panneau, aucune planche en attente de réponse, aucune question ouverte ;
4. aucune tâche réclamée par ce maire (lecture des beads ; le filtre exact : **non vérifié**) ;
5. la session n'est pas épinglée (`pin`) et n'est pas `creating` ou `draining` (le suspend y est refusé en 409, `manager.go:1713-1740`).

**Ce que `suspend` fait** : un verrou d'opérateur est écrit (`state = suspended`), puis le runtime est abattu : en k8s **le pod est supprimé** (`manager.go:1749-1775, 1874-1887` ; `provider.go:706-727`). **Le verrou passe avant tout** : l'étape finale du calcul des sessions éveillées écrase toute autre raison de réveil par `held` (`M:cmd/gc/compute_awake_set.go:742-746`, et l'étape 5 de l'algorithme, `:245`) ; seul `wake` le lève (`OP:1111`).

**Ce qui réveille une session, selon qu'elle est tenue ou non, en M (`M:cmd/gc/compute_awake_set.go`, `M:internal/session/resume.go:86-104`, `M:cmd/gc/cmd_mail.go:1878-1885`) ; ce tableau décrit M et `upstream/main`, pas la v1.5.1 : la ligne `submit` y est fausse en V, voir le paragraphe qui le suit** :

| Cause | Session **suspendue** (verrou) | Session **endormie sans verrou** (`asleep` ou `drained`) |
|---|---|---|
| `POST …/wake` (réveil explicite durable, `explicit-wake`) | **réveille** (lève le verrou) | réveille |
| `POST …/submit` ou `messages` | refusé : `will_start=false` ; avec `resume:true` l'acteur devient opérateur et le verrou est consommé | **enregistre un réveil explicite** (`WakeRecorded`, `resume.go:97-104`) et sollicite le contrôleur : **c'est « réveillé quand on s'en sert »** |
| bead assigné à la session (`assigned-work` : en cours, ou ouvert et prêt) | **ne réveille pas** | **réveille** (`:471-541`) |
| travail routé vers le gabarit (`routed-demand`), `work_query` (`work-query`), demande nommée (`named-demand`) : **sessions nommées `mode = "on_demand"` seulement** (`:349-393`) | ne réveille pas | réveille un maire **déclaré** `on_demand` ; sans effet sur un maire créé par l'API (non nommé) |
| courrier, **par l'API HTTP** | ne réveille pas | **ne réveille pas** : `POST /mail` n'a pour corps que `body`, `from`, `rig`, `subject`, `to`, **aucun `notify`** (`M:openapi.json`) ; « unread mail alone does not request a wake » ; seul `gc mail send --notify` (CLI) demande un réveil |
| session épinglée (`pin`), terminal attaché, interaction en attente, attente durable prête | ne réveille pas (le verrou passe avant) | réveille ; **sans objet** pour un pod (attachement non détecté, interaction non gérée, §2.5) |
| `mode = "always"` (maire déclaré) | **ne réveille pas** (`suspend` l'emporte, `close` est refusé) | toujours désiré |

**`submit` en V (v1.5.1, la production et la version que vise l'étape 3) : il démarre la session lui-même, verrou ignoré.** V n'a ni `deferToController` ni `RequestWakeUnlessHeld` dans `internal/api` (`git grep` sur `ville/v1.5.1` : aucune occurrence), donc ni refus `will_start=false`, ni réveil confié au contrôleur. Le `submit` passe par `handle.Message` (`V:internal/worker/handle_lifecycle.go:291-313`), puis `Manager.Submit` (`V:internal/session/submit.go:86, 95`). Pour une session `suspended` **ou** dont le runtime ne tourne pas, la branche par défaut appelle `sendLocked(…, resumeCommand, …)` (`V:submit.go:153-154` ; de même pour `follow_up`, `:107-108`), qui commence par `ensureRunning` (`V:internal/session/chat.go:975-977`). `ensureRunning` ne regarde pas le verrou : pour un état `suspended` il passe tout droit au démarrage avec la commande de reprise (`V:chat.go:533-557`, seul un `kill` en cours le refuse, `ErrSessionKillPending`). Le démarrage se fait donc **dans le processus de l'API**, sans passer par le contrôleur. Trois conséquences : (a) en V, **tout client de l'API qui fait un `submit` réveille un maire suspendu** (un autre cockpit pendant le recouvrement, un agent, un script) ; le verrou de `suspend` ne protège que des réveils du contrôleur (bead, travail routé) ; (b) la mesure de la veille de l'étape 3 ne vaut que pour la version sur laquelle elle est faite : la refaire en M, et ne pas conclure de l'une à l'autre ; (c) ce départ par l'API est la voie qui lance `--resume` sans passer par la sonde (ligne « Le départ par l'API » du tableau du §2.5), ce qui touche la question ouverte « la veille garde-t-elle la conversation en V » (§3.6.5). Ce que le cockpit en retient : il n'envoie jamais à un maire endormi (sa propre règle, §3.6.4) et **ne compte pas sur le verrou pour bloquer un `submit` d'un autre client** en V.

**Deux veilles comparées** (en M ; en V, un `submit` réveille dans les deux cas, voir ci-dessus).

| | `suspend` (avec verrou) | veille **sans verrou** (`kill` : `asleep`, `sleep_reason=killed`, ligne ouverte) |
|---|---|---|
| Établi dans le code | tout le tableau ci-dessus ; levée par `wake` seul | l'état résultant ; le réveil par `submit` et par bead assigné (tableau) |
| Réveil quand on s'en sert (message) | **par le cockpit** : `wake`, puis `submit` | **par `gc`** : le `submit` enregistre le réveil |
| Réveil pour un bead assigné | **non** : le cockpit le fait (flux d'événements) | **oui**, par `gc` |
| Réveil par courrier HTTP | non, dans les deux cas : le cockpit le fait si on le veut | non |
| Reprise immédiate par le contrôleur après `kill` | sans objet (le verrou l'empêche) | **non établi** : une session créée par l'API a l'origine `ephemeral` ; l'état voulu de la ville la classe « manuelle héritée » (`isManualSessionInfoForAgent`, `M:cmd/gc/build_desired_state.go:3872, 3893`) alors que le pont du calcul d'éveil ne lit que l'origine brute `manual` (`M:cmd/gc/compute_awake_bridge.go:238`, `isManualSessionInfo`) : la session peut être relancée aussitôt, ou ne jamais être voulue |
| Ce qui garde un maire créé par l'API éveillé une fois démarré | — | **non établi**, même cause : à mesurer |
| Maire déclaré `on_demand` | `suspend` s'applique ; verrou comme ci-dessus | démarre sur demande ; **sur un pod il ne s'endort jamais de lui-même** (la veille par inactivité est forcée à `off`, §3.6.3 plus haut) |

**Choix provisoire : `suspend`**, parce que sa sémantique est entièrement lue dans le code et sans cas inconnu, alors que la veille sans verrou dépend d'une classification contradictoire entre l'état voulu et le calcul d'éveil, dont l'issue (relance immédiate, ou jamais voulue) n'est **pas établie**. Son coût est que le cockpit réveille lui-même un maire endormi pour un message (cas courant, déjà prévu, §3.6.4) **et** pour un bead qui lui est assigné ou un courrier qui lui est adressé. **À réviser par une mesure à l'étape 3**, sur une ville d'essai : après `kill`, un maire créé par l'API (a) reste-t-il endormi, (b) est-il relancé aussitôt, (c) se réveille-t-il sur un `submit`, (d) sur un bead assigné, (e) reste-t-il éveillé sans travail une fois démarré ? Si (a), (c) et (d) tiennent, la veille sans verrou donne exactement ce que le user demande (« wake up lorsqu'ils le sont ») sans règle de réveil côté cockpit, et c'est elle qu'il faut préférer ; le réveil sur `submit` d'une session sans verrou existe déjà dans `gc` (M et `upstream/main`) : la demande A4 ne le réclame pas, elle ne porte que la veille automatique d'un pod. **La mesure se fait sur la version visée** (M pour la cible, V pour la production) : en V un `submit` réveille de toute façon, verrou compris, et la mesure (c) n'y départage rien.

**Règle de réveil du cockpit pour un maire suspendu** : il lit le flux d'événements de la ville et réveille le maire quand un bead lui est assigné ou qu'un courrier lui est adressé (quels événements portent le destinataire : **non vérifié**). Tant que cette règle n'est pas écrite (étape 6), le panneau d'un maire endormi dit « endormi : rien ne lui parviendra tant qu'il dort ».

#### 3.6.4 Se réveiller : ce que voit le user

- **Réveil** : `POST …/wake` lève le verrou, annule les attentes ouvertes, confie la session au contrôleur ; **l'API ne démarre jamais le runtime elle-même** (`huma_handlers_sessions_command.go:1552-1558`) ; refus 409 `wake-will-not-start` avec la cause (agent ou rig suspendu, coupe-circuit, quarantaine).
- **Durée** : 15 à 20 s mesurées par le user. Bornes du code : pod `Running` au plus 120 s, tmux prêt au plus 60 s, pause de 3 s, image tirée à chaque démarrage (`PullAlways`), aucune sonde de disponibilité dans la spécification du pod ; un pod jeune est protégé 360 s (`M:k8s/provider.go:435, 513, 172, 533-542` ; `pod.go:684` ; `name.go:24`). Le chiffre de 15 à 20 s n'est écrit nulle part dans le dépôt de `gc` (aucun test ni runbook ne chiffre un réveil).
- **`submit` sur un maire endormi, en M** (en V il **démarre** le maire dans le processus de l'API, verrou ignoré, §3.6.3 : le cockpit n'en tire aucune protection) : refusé, `will_start=false` « an operator holds the session; resend with resume: true » (`M:internal/api/session_resolution.go:969-978`) ; avec `resume:true` l'acteur devient opérateur et le démarrage se fait dans ce processus (`M:internal/session/resume.go:41-56`). Le cockpit n'envoie donc **jamais** à un maire endormi : il réveille d'abord.
- **Ce que voit le user** : l'onglet du maire passe à « réveil… » avec le temps écoulé, lu sur l'état de la session (`start-pending`, `creating`, `active`) et sur `running` ; le message qu'il tape pendant le réveil **reste dans la file du panneau** (qui existe déjà et qu'il peut modifier ou retirer) et part quand l'état est `active` **et** que `peek` montre l'invite prête ; au-delà de 3 minutes, « le réveil échoue » avec la cause (le 409 ou l'état) et un bouton pour réessayer. Le fil d'un maire endormi reste affiché : en local, depuis le disque du superviseur ; en pod, depuis le volume partagé lu par le cockpit s'il y en a un (§3.6.5), sinon la fin du fil que le cockpit a vue en dernier (nouvelle donnée de son état, bornée : **proposition**).

#### 3.6.5 Où vit ce qu'un maire doit garder en dormant

| Cas | Conversation | Configuration et fichiers du maire |
|---|---|---|
| **Maire local** (v1.5.1, tmux dans le pod de la ville) | **conditionnelle.** La sonde de V ne cherche que dans le `~/.claude/projects` **du superviseur** (`staleResumeKeyProbe` → `HasKeyedTranscript(worker.DefaultSearchPaths(), …)`, `V:cmd/gc/session_lifecycle_parallel.go:2273-2275` ; `DefaultSearchPaths` = `$HOME/.claude/projects`, `V:internal/sessionlog/reader.go:1455-1461`) et efface la clé d'une conversation qu'elle ne trouve pas, **sans** le garde « clé validée » (`V:…:1109-1127`). Les correctifs qui lui font lire le `CLAUDE_CONFIG_DIR` du lancement (#7720), `observe_paths` (#7699), un dossier de configuration transmis (#8346), l'exigence « un suspend conserve la clé » (SESSION-START-019, `M:session/REQUIREMENTS.md:139`, **absente de V**) et le garde (#7708) sont **postérieurs à V** (hash cités par le relecteur : `74fa35a93`, `7814dc135`, `b38eda7d4`, non recontrôlés). **La veille garde donc la conversation d'un maire local seulement si Claude écrit dans le `~/.claude` du superviseur** : le dossier de configuration de Claude du maire en production est-il celui du superviseur ? **(non vérifié)**. Si non, un maire local perd sa clé à chaque réveil, en production | celle de la ville |
| **Maire en pod, aujourd'hui** | **perdue** à chaque remplacement du pod : le dossier personnel est celui de l'image et la sonde efface la clé (§2.5) | la ville est recopiée par `tar` dans le pod à chaque démarrage et **rien n'est recopié en retour** (`M:k8s/staging.go:28-91`, `OP:1208-1214`) : ce que le maire écrit dans son dossier de travail meurt avec le pod |
| **Maire en pod, avec `volume_mounts`** (M, un seul volume pour tous les pods) | les transcripts survivent sur le volume (monter **`projects` seul**, §2.5), la clé est **encore effacée** par la sonde ; le fil complet est lisible par le cockpit (volume `ReadWriteMany` en lecture seule) | idem |
| **Maire en pod, cible (A1)** | **un volume par maire**, nom dérivé du nom de session, 2 Gi par défaut (`OP:1014`), classe `ReadWriteMany` si le cockpit doit en lire le fil (la classe partagée du cluster existe, Q9), sinon `ReadWriteOnce` ; la sonde ne lit plus « absent » : la conversation reprend | idem |

**Cycle de vie du volume par maire** (cible), face à la règle du propriétaire (§2.5) : le pod d'un maire est ramassé avec son propriétaire, **le volume ne doit pas l'être** ; si `gc` crée le claim, il ne doit **pas** hériter de la référence de propriétaire des pods (sinon la suppression ou la recréation du propriétaire supprimerait les conversations avec les pods) ; ce point est à écrire dans A1 côté fork, la référence n'existant pas en amont. Cycle : créé avec le maire par `gc` (variante : par l'opérateur pour les maires déclarés, seule voie de l'opérateur, qui ne voit pas les sessions créées par l'API : `OP:952-999`) ; **conservé** à la fermeture (`close`), au `suspend` et au `kill` ; supprimé **seulement** avec `close?delete=true` demandé explicitement, ou par la politique d'orphelins de l'opérateur (`OP:1043-1048`, par défaut `Retain`, 24 h de grâce). Le cockpit **n'a aucun droit sur les PVC** : un volume orphelin se supprime par un geste d'administrateur ; le panneau liste les maires fermés qui ont laissé un volume et en donne le nom. Le droit `persistentvolumeclaims` que `gc` aurait à recevoir si **le provider** crée le volume (variante A1) est à dire dans le ticket (l'opérateur garde cette variante en repli, `OP:1032-1035` : elle donnerait au superviseur le droit de créer des claims) : choix à faire avec le user, §7.3 Q12.

**Rien à garder dans le dossier de travail** : ce qui doit durer passe par un bead, un courrier, une planche (route du cockpit, étape 6) ou un volume monté pour cela (`planches.dossier` sur le stockage partagé, monté dans **tous** les pods par `volume_mounts`, global).

#### 3.6.6 Garde-fous

- **Nombre** : `maires.max` (proposition : 8 maires au total, 4 éveillés à la fois) ; le cockpit refuse une création au-delà. `gc` ne borne pas les sessions créées par l'API (`max_active_sessions` n'est pas vérifié par le gestionnaire de création ; si le contrôleur le fait respecter à ces sessions : **non vérifié**, `huma_handlers_sessions_command.go:86-281`).
- **Gabarits** : une **liste fermée** dans la config (`maires.gabarits`), jamais un nom libre venu de la page ; l'alias suit l'expression de `gc` plus celle du cockpit (minuscules, chiffres, tiret).
- **Suppression** : `close` par défaut ; `close?delete=true` seulement sur confirmation en toutes lettres du nom ; refusée si le maire a une tâche réclamée, un message en file, une question ouverte ; jamais sur un maire déclaré (409 de `gc`).
- **Écritures** : création, `close`, `suspend`, `wake`, `kill` sont des **écritures de plus** : signées (étape 2), journalisées sans contenu, jamais essayées sur la ville vivante (essai sur une ville factice).
- **Confiance** : tous les maires partagent les mêmes secrets projetés dans leur pod (`secret_env`, `secret_mounts`, identifiants Claude) ; un maire de plus n'élargit pas ces secrets, mais élargit le nombre de shells possibles (§5, risque R4).

---

## 4. Se passer de tmux

### 4.1 Dans le cockpit : la lecture par l'API, les gestes par un porteur

**Les réponses du user changent la question.** La révision 1 proposait le mode « API seule » (qui retire les gestes) ; le user garde les gestes (Q2). Le dépôt sépare déjà les deux : sans `maire.acces`, la session se trouve par `sessions?template=`, le fil vient du transcript ou du flux, l'envoi passe par `submit` et les approbations par `respond` (`maire.ts:1494-1495`, `:1538-1548`, `:2064`, `:2314`) ; avec `maire.acces`, tmux est joint par une commande d'accès (§1.6). La conception retient donc :

| Fonction | Porteur | Pourquoi |
|---|---|---|
| Trouver la session, l'état de la session, l'envoi d'un message, l'approbation, l'interruption (`interrupt_now`) | **l'API** (déjà là) | aucune frappe d'écran ; pas de droit supplémentaire |
| Lire l'écran (dialogue, saisie vide, enquête, activité d'un pod) | **l'API** : `GET …/session/{id}?peek=true` | les fonctions pures du §1.2.1 lisent un texte ; une capture par l'API n'exige aucun droit d'`exec` |
| Gestes qui tapent : annuler et modifier un message dans la file de Claude, touches brutes, réponses tapées aux questions, collage secours | **`exec`** vers le pod du maire (tmux, `-t main`) ; **route `keys` de l'amont** ensuite (A2) | aucune route ne tape des touches, ni dans V, ni dans M, ni dans U (§2.4) |

Aucune interface `Transport` n'est écrite : la ligne « exec » est la commande d'accès qui existe, rendue **par maire** (§5.3).

**Ce qui change de portée** (la file retenue de la révision 1 est abandonnée : elle remplaçait `annuler` et `modifier` ; ils sont gardés) : le cockpit garde sa file de panneau pour les messages tapés pendant un tour (comme aujourd'hui pour `!` et `/`) **et** garde « annuler » et « modifier » **dans la file de Claude** par `exec`. `touches` et les écrans interactifs restent. Les recettes de sécurité (`serveur/test/securite.test.ts`) **ne se suppriment ni ne s'assouplissent**.

**Ce qu'on perd en mode pod, et ce qu'on y gagne** : voir §2.4 (colonne « en pod »). On gagne la fin du socket tmux partagé, des crochets d'état et du pid partagé (§3.3) ; on garde le couplage au texte de l'interface de Claude Code (R9), tant que les gestes tapent.

### 4.2 Dans les sessions : ACP à la place de tmux

**Recommandation : non, on garde tmux comme transport des sessions.**

- Position de l'amont : tmux est « le transport universel » : chaque opération est un `Exec` ponctuel, la session **survit au redémarrage du contrôleur** ; ACP est « premium » : le processus **est** la session (JSON-RPC sur stdio), il exige un lieu qui tient un flux, il n'a **aucune attache humaine**, et un flux ACP **ne survit pas** à un redémarrage (`acp.Open` rend `(nil,false,nil)` puis relance) (`M:engdocs/design/worker-runtime-transport-v0.md:346-373`, identique dans V).
- Ce que fait le code : le processus ACP est un **enfant du processus `gc`**, sur sa machine, avec stdin/stdout en pipes (`M:internal/runtime/acp/acp.go:300-330`) ; `IsAttached` est toujours faux (`:875`). Une session `transport=acp` est routée vers le fournisseur ACP **même si la base est k8s** (`M:cmd/gc/providers.go:340-356`) : sous Kubernetes **elle tourne en processus local du superviseur, pas en pod** : donc **pas un maire en pod à part** (Q1).
- **À faire à la place** : demander à l'amont que le fil et les permissions d'une session en pod soient servis (A3), ce qui donne au pod les capacités d'une session locale sans changer de transport.

### 4.3 Une troisième voie : les runtimes déclarés par un pack, et herdr

Le user a relevé sur le canal de l'amont : « Runtime packs allow you to replace Gas City's default tmux backend. […] You can reuse GC's existing tmux interaction logic by implementing the exec operation and running tmux within your execution environment (such as Kubernetes). Alternatively, you could use something like Herdr, but your runtime provider would need to implement GC's session interaction operations (such as nudge, peek, and attach […]). » Le code de `U` le confirme.

**Les runtimes déclarés par un pack** (`U:docs/reference/exec-session-provider.md:27-65`, `U:engdocs/design/runtime-provider-packs.md`) : un pack déclare `[runtimes.<nom>] command = "…", protocol = 0` dans `pack.toml` ; la ville le sélectionne par `[session] provider = "<nom>"`. Le protocole (RPP v0) est le contrat `exec` : **une opération par appel** (`script <op> <args>`), JSON sur l'entrée standard, codes 0/1/2, une poignée de main `protocol` qui déclare des capacités. Deux voies : (i) **porteur tmux par `exec`** (par défaut) : `gc` réutilise sa logique tmux et n'exige du pack que l'opération `exec` ; (ii) **`carrier.ops`** : le pack implémente les cinq opérations `nudge`, `peek`, `send-keys`, `interrupt`, `clear-scrollback`, sans tmux. Les capacités `tty.attach` et `proc.stream` sont **réservées, non implémentées** (tableau des capacités). Les trois documents sont présents dans `V` et dans `M` ; que le code de `V` accepte `[runtimes.<nom>]` : **non vérifié**. La distribution par pack est celle qui évite une nouvelle version de `gc`.

**herdr** (`U:docs/reference/herdr-provider.md`, `U:internal/runtime/herdr-provider-design.md`) : un gestionnaire d'espaces de terminal pour agents ; un serveur par ville, un espace par rig, un onglet par agent ; fournisseur **natif** (`herdr`), à choisir pour **toute la ville** (`[session] provider = "herdr"` ou `GC_SESSION`) : **pas par agent** (`session = "herdr"` n'est pas un transport valide).

| | herdr |
|---|---|
| Lire | `pane read` (`Peek`), état d'agent natif `working/idle/done/blocked`, événements poussés (`events.subscribe`) : mieux que tmux pour l'activité |
| Envoyer | `agent prompt` (frappe et valide), repli collage ; `pane.send_keys` existe (`SendKeys`) |
| S'attacher | `herdr --session <nom>` / `terminal attach` |
| Où | un serveur **local à l'hôte du superviseur**, socket Unix **sans authentification** (`herdr-provider-design.md`, « herdr surface ») ; le doc ne dit **rien** des pods |
| Maturité | adaptateur cassé quatre fois par des versions de herdr (0.7.4, 0.7.5, 0.8.0), version à épingler, « treat rig dispatch on herdr as unvalidated » (#8934) ; `gc` v1.5.1 **échoue** au parcours de lancement avec herdr 0.9.5 (`herdr-provider.md`) |
| Avec `hybrid` | non : `hybrid` ne compose que tmux (local) et k8s (distant) (`M:cmd/gc/providers.go`, `newHybridProvider`) |

**Ce que herdr changerait pour le cockpit** : *rien de ce qui manque*. Les gestes qui tapent n'ont toujours aucune route HTTP (herdr est derrière `gc`, comme tmux) ; son socket n'est pas joignable d'un autre pod ; et choisir herdr pour la ville **exclut les pods** (fournisseur de toute la ville, non composable avec k8s), donc contredit Q1. Il rendrait le transcript lisible du superviseur (processus locaux) et l'activité native : c'est le gain d'un maire **local**, pas d'un maire en pod.

**Recommandation : herdr n'est pas retenu pour cette ville.** À revoir seulement si le user abandonne les pods pour les maires. Rien n'est perdu à attendre : le fournisseur est opt-in, et la version de production (v1.5.1) ne le soutient pas avec les versions récentes de herdr. **Non établi** : herdr dans un conteneur ou un pod (rien dans la doc) ; la composition herdr + k8s autrement que par un pack ; la tenue d'une ville réelle sur herdr (aucun enregistrement de production dans le dépôt).

---

## 5. L'accès aux pods et le chemin de terminal

Objectif : depuis le cockpit, un humain voit et pilote chaque maire (et, en lecture, les autres sessions) **sans passer par le pod de la ville**, et **tous les gestes sont gardés** (Q2).

### 5.1 Par l'API : voir et envoyer

- **Voir** : `GET …/sessions` (toutes les sessions : `template`, `state`, `session_name`) ; l'écran par `peek` ; le fil complet **seulement** par volume partagé (§3.6.5) tant que A3 n'est pas livrée (§2.5).
- **Envoyer** : `submit` fonctionne pour toute session, y compris en pod (`send-keys -l` puis Entrée par `exec`, `M:internal/runtime/carrier.go:97-112`). **Réserve** : gc ne voit aucun dialogue sur un pod ; le cockpit lit l'écran **avant** (§2.4).
- **Répondre** : `respond` rend 501 pour un pod ; la réponse passe par les touches (§5.3).

### 5.2 Le chemin de terminal vers le pod d'un maire : quatre moyens, un choix

Faits qui décident (lus dans `M`) :

- `gc` entre dans un pod par client-go (SPDY) : `POST pods/<nom>/exec`, conteneur **`agent`**, sans terminal ; l'attache seule lance `kubectl exec -it <pod> -- tmux attach -t main` (`M:k8s/exec.go:62-99`, `provider.go:822-842`).
- La session tmux d'un pod s'appelle **`main`** ; **aucun `-S` ni `-L`** : c'est le socket par défaut de l'utilisateur de l'`exec` (chemin exact et uid : **non établis**) (`name.go:17`, `pod.go:565-570`). tmux est dans l'image de base (`contrib/k8s/Dockerfile.base:170`).
- Le droit d'`exec` est `create` sur `pods/exec` ; `kubectl exec` lit d'abord le pod (`get` sur `pods`). Kubernetes admet `resourceNames` sur ces deux ressources (**deux règles de Kubernetes et de `kubectl`, non vérifiées ici : à mesurer sur le cluster d'essai**). `gc` n'emploie `resourceNames` nulle part ; l'opérateur ne s'en sert que pour `bind` sur des ClusterRoles (`OP:1328`). **Aucun ServiceAccount ni Role pour un client externe n'existe** ni dans `gc` ni dans l'opérateur.
- **Nom du pod** : stable, sans suffixe aléatoire pour un maire **déclaré** (`SanitizeName(session_name)`, ex. `<ville>-<maire>` avec le `session_template` que l'opérateur pose, `OP:1013`, non vérifié dans le code) ; **inconnu d'avance** pour un maire **créé par l'API** (§3.6.1, lu après création). Un Role à `resourceNames` doit donc **lister** les noms.
- **Qui peut écrire ce Role** : pas le cockpit (il ne peut pas se donner des droits), pas l'opérateur (il ne détient ni `pods/exec` ni de verbe sur les Roles : la règle d'escalade de RBAC l'obligerait à porter tous les droits des Roles qu'il crée, `OP:1324-1329`). C'est le déploiement : l'administrateur ou le dépôt de manifestes.
- **Un `exec` n'est pas limité à tmux** : c'est un shell dans le pod, avec les secrets projetés (`GITHUB_TOKEN` ou `secret_env` : par référence dans la définition du pod en `M'`, mais **lisibles dans l'environnement du processus**, donc par un `exec`, identifiants Claude recopiés dans `~/.claude`, identifiants de la base de beads `GC_DOLT_*`, le jeton du ServiceAccount s'il est monté) (`M:pod.go:603-624, 829-830, 905-918`). `gc` n'ajoute **aucun garde-fou** à l'`exec` (ni journal, ni délai sur la saisie, ni lecture d'écran avant d'envoyer pour k8s : `M:k8s/exec.go`, `provider.go:731-915`).

| Moyen | Ce que c'est | Pour | Contre |
|---|---|---|---|
| **(a) `exec` du cockpit, borné par `resourceNames`** | un Role `pods get` et `pods/exec create` sur la liste des pods des maires **listés** ; le cockpit pilote tmux par `exec` comme aujourd'hui en local | aucun changement de `gc` ; le code est écrit (`maire.acces`, `lireAcces`, `distant.test.ts`, `acces.test.ts`) ; tous les gestes | un shell dans le pod du maire, prêté à un serveur qui rend des jetons de page ; **inutilisable pour un nom qu'on ne connaît pas d'avance** : un maire créé par le cockpit n'a pas de gestes clavier tant que son nom n'est pas dans le Role |
| **(b) Des routes à demander à l'amont** | `POST …/keys` (liste fermée, empreinte d'écran, journal sans contenu) ; une attache pty ou WebSocket | aucun droit d'`exec` pour le cockpit ; vaut pour tout maire, créé ou déclaré ; `gc` journalise | **n'existent pas** (§2.4) ; le délai est celui de l'amont ; l'attache pty n'est que « réservée » (`tty.attach`) |
| **(c) (a) maintenant, (b) ensuite** | (a) pour les maires listés dès la mise en pod ; (b) livrée, le Role disparaît | tous les gestes gardés dès la première étape (Q2), sans attendre ; le droit fort est retiré quand on peut | deux porteurs à entretenir un temps ; les maires créés sans nom listé n'ont pas les gestes clavier avant (b) |
| (d) Un petit relais, déployé à part | un pod avec `pods/exec` sur le namespace, qui n'expose au cockpit que des opérations tmux fixes (liste fermée, journal), après avoir lu les labels du pod | le cockpit ne détient jamais le droit large ; vaut pour les maires créés | **un composant de plus à écrire et à tenir** ; il concentre le droit le plus fort ; refait hors de `gc` ce que (b) donnera ; laisse de côté le RBAC de Kubernetes, que le chantier veut employer au maximum |

**Choix : (c).** Raison : le user garde les gestes (Q2) et veut les avoir à la première étape ; (a) les donne sans attendre, avec un droit borné au pod ; (b) est la bonne fin (un droit en moins, un journal en plus, des maires créés à la demande servis) ; (d) coûte un composant pour un résultat que l'amont peut donner. Le droit d'`exec` reste le plus fort du dispositif (R4) : on le limite à des **noms**, jamais au namespace.

**Conséquence assumée pour les maires créés par le cockpit** : tant que (b) n'est pas livrée, ils ont **tous les gestes de l'API** (lecture de l'écran, envoi, interruption par `interrupt_now`) et **pas les gestes clavier** (annuler, modifier, touches, réponses aux questions) ; pour en avoir, le user ajoute le nom de leur pod au Role (un changement de manifeste d'une ligne). C'est la question Q10 du §7.3.

### 5.3 Ce que devient le module `maire`

Son code tmux **ne disparaît pas, il change de porteur** : local (`spawn('tmux', …)`) → `exec` (`acces[0] acces[1..] tmux …`) → route de l'amont, une étape à la fois (§6). Ce qui change dans le code :

- `maire.acces` devient **par maire**, construite par le cockpit à partir d'un **modèle de config** (`maire.acces_modele`, par exemple `["/usr/local/bin/kubectl","exec","-i","-n","{espace}","{pod}","-c","agent","--"]`) dans lequel `{pod}` est le nom lu de la session, validé par `^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$` ; toutes les gardes de `lireAcces` restent (chemin absolu, aucun shell, aucun caractère de contrôle : `maire.ts:716-729`). **`lireAcces` ne contrôle pas `-i`** : c'est une exigence du README (`README.md:251` : sans entrée standard transmise, un message collé part vide) ; comme le cockpit construit désormais l'argv lui-même, **le contrôle de `-i` s'écrit à l'étape 3** (refus au chargement d'un modèle sans `-i`). Aucun nom ne vient de la page.
- Sans `-S` : en pod le socket est celui par défaut ; `Maire.tmux()` pose aujourd'hui `-S` (`maire.ts:1652`) : un mode « socket par défaut » est à ajouter. La cible `-t` est `main` ; la découverte par `list-sessions` et `show-environment` ne sert plus (une session par pod).
- **Ce que le cockpit lit avant de taper** : la capture juste avant la frappe (`avantTouche`, `maire.ts:2180`) se fait dans le **même** `exec` que la frappe quand c'est possible ; l'allongement de la fenêtre entre capture et frappe, signalé par le README, reste à mesurer.
- **L'image du cockpit embarque `kubectl`** (épinglé) plutôt qu'un client natif : aucun code de protocole `exec` à écrire dans le cœur ; ses droits sont ceux du ServiceAccount du cockpit, qui est **l'unique** borne. Un client natif (WebSocket `v4.channel.k8s.io`) est une variante à garder pour plus tard (**non évalué**).
- Le délai de 10 s par commande tue la commande d'accès, pas forcément le `tmux` distant (`README.md`, point 5) : à mesurer sur un cluster d'essai.

**Pour un vrai terminal** (écran interactif complet dans la page) : rien dans le cockpit ; il donne la commande `kubectl exec -it <pod> -c agent -- tmux attach -t main` et le nom du pod, que l'humain lance avec **ses** droits (moyen C de la révision 1, conservé). Une attache pty est la demande A7.

### 5.4 Les protocoles des runtimes donnent-ils un moyen propre, par `gc` ?

Les opérations `nudge`, `peek`, `attach` (et `send-keys`, `interrupt`) du protocole des runtimes sont **ce que `gc` demande à son runtime**, pas ce que `gc` expose à un client. Ce que l'API de `gc` en publie :

- `nudge` → `submit` / `messages` : **du texte suivi d'Entrée**, rien d'autre ;
- `peek` → `GET session/{id}?peek=true` : une capture ;
- `interrupt` → `stop`, `submit interrupt_now` ;
- `send-keys` → **aucune route** ;
- `attach` → **aucune route** : c'est `gc session attach` (ou `kubectl exec -it`) sur la machine de `gc` ; `tty.attach` n'est que « réservé » dans la poignée de main.

**Un runtime déclaré par un pack ne donne donc pas au cockpit un chemin propre** : il change ce qui se passe *derrière* ces routes (un autre porteur, un autre lieu d'exécution), il n'en ajoute aucune. Pour les touches, il faut la route `keys` de l'amont (A2) ; elle serait la colle d'une fonction qui existe déjà (`SendKeys`, `§2.4`). Le pack ne dispense ni d'un `exec` du cockpit (moyen (a)) ni de la demande A2. **Non établi** : si une opération de pack, du côté `gc`, pourrait être appelée par une route générique (aucune route `exec` ou `ops` ne le fait dans `U`) ; le comportement de `gc runtime conformance` sur un runtime de pod.

---

## 6. Les étapes

Chaque étape : livrable seule, réversible (une clé de config, un déploiement qu'on retire ou un revert), vérifiable. **L'étape 1 est compatible avec la production en v1.5.1 et ne retire aucun geste** (Q2) : elle n'emploie que des routes présentes dans V et un `exec` borné au seul pod de la ville.

**Ce qui se fait avant la migration de la ville sous l'opérateur, et ce qui en dépend**

| Étape | Avant la migration (V, maires locaux) | Dépend de l'opérateur ou de l'amont |
|---|---|---|
| 1 Le cockpit à part | **oui**, entièrement | le Service, la NetworkPolicy, le ServiceAccount et le Role, les volumes `ReadWriteMany` : le déploiement de la ville |
| 2 Écriture signée | **oui** (`[supervisor] write_auth_verify_key`) | — |
| 3 Plusieurs maires et veille par le cockpit | **oui** : création, fermeture, `suspend`, `wake` existent dans V ; un maire local **garde sa conversation** à la veille **si** Claude écrit dans le `~/.claude` du superviseur (§3.6.5 ; à vérifier à l'étape 3) | un gabarit de maire à plusieurs sessions dans le pack de la ville |
| 4 La ville sous l'opérateur : maire en pod | non | l'opérateur (ville migrée, `provider = "k8s"`), le manifeste du superviseur, les volumes ; fil dégradé et conversation perdue à la veille tant que A1 et A3 manquent |
| 5 La conversation survit | non | A1 (amont) |
| 6 Gestes par l'API, fil et permissions des pods | non | A2, A3 (amont) |
| 7 Retrait du code devenu mort | non | accord du user |

### Étape 1 : le cockpit à part, dans le mode conteneur, tous les gestes gardés (V, sans code)
- **Change** : image du cockpit (avec `kubectl` épinglé) installée par `creer --service conteneur`, Deployment à une réplique (`Recreate`), PVC, Service, relais local et relais inverse (§3.1), NetworkPolicy ; le superviseur est réglé par `[supervisor]` : `bind` non-loopback, `allow_mutations`, **`allowed_hosts` = le nom du Service**, et l'acquittement `write_auth_allow_unverified` du palier A (§3.2, Q3 : oui, le temps de cette étape). Le cockpit du pod de la ville continue de tourner pendant ce temps. Modules installés par un **conteneur ponctuel** sur les mêmes volumes (Q6).
- **Les gestes sont gardés** : `maire.acces` = `kubectl exec -i -n <espace> <pod de la ville> -c <conteneur> --` et `tmux` = le socket du maire tel que vu dans ce pod ; un **ServiceAccount du cockpit** avec un Role `get` sur `pods` et `create` sur `pods/exec`, `resourceNames` = **ce seul pod** (§5.2). Le nom du pod de la ville en v1.5.1 et son conteneur : **non vérifiés** (déploiement). C'est le code qui existe (§1.6), sans modification.
- **Volumes partagés avec la ville** (`README.md`, points 6 et 7, §1.6) : **ils font partie de l'étape** ; sans eux, le nouveau cockpit éteint en silence des modules. La classe de stockage partagée du cluster existe (Q9 : « oui », volumes `ReadWriteMany`, instantanés) :

  | Volume | Chemin de config | Accès du cockpit | Accès du côté de la ville | Ce qui meurt sans lui |
  |---|---|---|---|---|
  | crochets et transcriptions du maire (et `racine`, `historique` si utilisés) | `maire.crochets`, `maire.transcripts` | lecture | écriture (crochet `etat.mjs`, Claude Code), **au même chemin** dans les deux pods | fil complet du maire (l'API reprend, §2.3), état et questions déduits des crochets |
  | planches | `planches.dossier` (à poser explicitement) | lecture-écriture | écriture par la CLI `planche.ts` lancée **par le maire** | les planches publiées par le maire n'arrivent pas au cockpit |
  | questions du maire | dossier `questions` sous `XDG_STATE_HOME/gc-cockpit/<instance>/` (écrit par `question.ts` du maire, **et par le module `city` du cockpit** : `modules/city/serveur.ts:1039`, `modules/city/question.ts:56-71`) | **lecture-écriture** | écriture par `question.ts` du maire | les questions du maire ne sont pas visibles |
  | la ville et ses racines | montage de la city au même chemin, ou `suivi_racines` et `journaux_dossier` | **lecture seule** | propriétaire | suivi des tâches (`avancement.md`), documents des chaînes, worktrees, journaux de session de `city`, relevé `usage` si son fichier y vit |

  `maire.sessions` reste vide (des pids d'un autre pod donneraient de fausses tâches perdues). Le conteneur du maire ne reçoit jamais le dossier de config du cockpit (jeton, jeton du relais) : au plus une copie de `config.json` en lecture seule.
  **Accès entre deux pods** : stockage partagé (`ReadWriteMany`) ; la veille lit par `stat` toutes les 50 ms, un cache d'attributs court (`actimeo`) évite le retard (`README.md`, point 6). Le PVC du cockpit (§3.1) reste, lui, en accès unique ; son sous-dossier `<etat>/questions` est monté **par-dessus**, depuis le stockage partagé (`modules/city/serveur.ts:1008-1011`) : monté en lecture seule, il ferait échouer l'écriture de la réponse du user (« 500 relayé au maire, mais pas écrit dans le fil », `serveur.ts:1040-1042`).
- **Ce qui ne passe pas dans le nouveau cockpit** : le module `questions` exécute `questions.commande` (une commande de la ville) sur `questions.fichier` ; ni l'un ni l'autre n'existent dans le pod du cockpit. **Il reste actif dans l'ancien cockpit** tant que l'étape 6 ne l'a pas remplacé par une route poussée ; dans le nouveau, il est éteint. Pendant le recouvrement, une seule des deux instances écrit dans un même dossier de planches ou de questions : `planches` ne fait que lire à la simple lecture (`modules/planches/serveur.ts:13, 94-95, 145-149`) ; pour les questions, on n'ouvre le dossier partagé qu'à l'instance qui a l'entrée et on le retire à l'autre avant de basculer.
- **Demande à `gc`** : rien dans son code ; le `supervisor.toml`, un Service, la NetworkPolicy, le ServiceAccount et le Role, les volumes : le déploiement de la ville. **Demande à l'opérateur** : rien (la ville n'est pas encore sous l'opérateur).
- **Vérifie** : la définition du pod de la ville, lue avec le droit `get` du Role, ne porte aucune valeur littérale d'identifiant (sinon on déclare l'identifiant en `secret_env` ou on n'accorde pas `get`) ; sur la ville, depuis le pod du cockpit, un GET `/v0/cities` répond (sans `allowed_hosts` il rend 421) ; **sur un maire factice** : un message passe par `submit`, une approbation par `respond`, **et chaque geste clavier** (annuler, modifier, touches, interruption, réponse à une question) passe par `exec` avec toutes ses gardes (liste fermée, capture juste avant, rien au journal) ; **le Role refuse un autre pod** (`create` sur `pods/exec` d'un nom non listé : refus ; `resourceNames` sur `pods/exec` : constaté honoré) ; une planche publiée par un maire factice apparaît dans le nouveau cockpit ; une question écrite par `question.ts` d'un maire factice y est visible, puis la réponse du user est écrite au fil et se lit côté ville ; le suivi de `city` montre un `avancement.md` posé sur le partage ; les gardes du cockpit tiennent derrière le relais local (403 de `localhost:<port>`, `X-Relais-Jeton`, l'identité de `utilisateurs`, Host et Origin) et l'entrée web efface l'identité venue du client (docs/deploiement-k8s.md, V14 et V22 à V27).
- **Retour** : on remet l'entrée sur l'ancien cockpit ; le `supervisor.toml` revient en boucle locale ; le Role et le ServiceAccount sont retirés ; les volumes partagés sont démontés du nouveau cockpit ; l'ancien, resté sur le disque de la ville, n'a jamais cessé de lire.

### Étape 2 : écriture signée (V et M)
- **Change** (code) : le cockpit signe ses POST (`X-GC-City-Write`) avec une clé de Secret, qu'il tient (Q4) ; une clé par ville.
- **Demande à `gc`** : `[supervisor] write_auth_verify_key` (et non `[api]`), l'acquittement du palier A retiré. Aucun changement de code de `gc`. **Demande à l'opérateur** : rien avant la migration ; après elle, le `supervisor.toml` qu'il pose porte la clé publique (la clé privée reste un Secret du cockpit).
- **Vérifie** : un POST sans jeton, ou rejoué, est refusé en 401 ; l'envoi par le cockpit réussit **sur un maire factice** (jamais sur le vivant : un message est un ordre) ; le format des revendications (annexe) est établi **avant** d'écrire le code ; création, `close`, `suspend` et `wake` (étape 3) passent par la même signature.
- **Retour** : la clé retirée, retour au palier A.

### Étape 3 : plusieurs maires, et la veille pilotée par le cockpit (V, code)
- **Change** (code) : liste de villes en config ; onglets par maire ; état de file par maire avec migration de `file.json` (§3.4) ; création par `POST /sessions` (alias toujours posé, verrou de création en vol côté cockpit ; `Idempotency-Key` seulement quand la ville le connaît, c'est-à-dire en M), `close`, `suspend`, `wake` (§3.6) ; `maire.acces_modele` par maire, avec contrôle de `-i` au chargement (§5.3) ; veille par délai d'inactivité et ses gardes (§3.6.3), **activable** pour un maire local **après la vérification de la reprise** (ci-dessous) ; refus d'envoi à un maire endormi, réveil d'abord ; plafonds, liste fermée de gabarits ; `peek` pour lire l'écran avant d'envoyer.
- **Demande à `gc`** : rien en code ; **le pack de la ville** déclare un gabarit de maire à plusieurs sessions (`max_active_sessions` ≠ 1). **Demande à l'opérateur** : rien.
- **Vérifie** : sur une ville **factice**, deux maires factices côte à côte, états séparés, un message ne part que vers son maire ; **vérification explicite sur une ville d'essai en v1.5.1** : `suspend` puis `wake` d'un maire local, la conversation **reprend** (même `session_key`, aucun événement `session.conversation_reset`) ; si elle ne reprend pas, la veille automatique d'un maire local reste éteinte comme celle d'un maire en pod (R8) et le panneau avertit ; un `submit` sur un maire endormi n'est jamais envoyé **par le cockpit** (en V un `submit` d'un autre client réveillerait ce maire malgré le verrou : le cockpit ne compte pas sur lui) ; `close` d'un maire déclaré est refusé (409) ; double clic sur « créer » : un seul maire **en v1.5.1** (alias et verrou du cockpit, sans `Idempotency-Key`), et en M avec l'en-tête ; **mesure de la veille sans verrou** (§3.6.3), **faite sur une ville d'essai en v1.5.1 pour la production, puis refaite sur la cible M** (le `submit` n'y a pas le même effet) : après `kill`, un maire créé par l'API reste-t-il endormi, est-il relancé aussitôt, se réveille-t-il sur `submit` et sur un bead assigné, reste-t-il éveillé sans travail une fois démarré ; `securite.test.ts` intact.
- **Retour** : une seule ville et un seul maire dans la liste ; les routes de création ne sont plus appelées.

### Étape 4 : la ville sous l'opérateur, le maire en pod (M ; dépend de l'opérateur)
- **Change** : la ville est migrée ; son fournisseur de session est `k8s` pour toute la ville (§2.5) ; les maires sont des pods. Le Role du cockpit liste **les pods des maires voulus** (écrit par le déploiement, §5.2) ; `maire.acces_modele` avec `{pod}` ; mode « socket par défaut » de `Maire.tmux()` ; le fil vient de `peek` (100 lignes, 2 s) **et**, si un volume `ReadWriteMany` portant `projects` est monté au même chemin dans le pod du cockpit en lecture seule, du transcript lu directement ; `volume_mounts` pose ce volume (`projects` seul, jamais tout `~/.claude`, §2.5) et celui des planches ; **la veille automatique reste éteinte** ; la veille manuelle dit « la conversation sera perdue » (R8).
- **Demande à l'opérateur** : le ServiceAccount et le Role du cockpit, `GC_SUPERVISOR_PRESERVE_SESSIONS_ON_SIGNAL=1` dans le manifeste du superviseur (le pod du superviseur peut redémarrer sans tuer les maires, §2.5), les volumes. **Demande à `gc`** : A1, A2, A3 déposées ; elles ne bloquent pas cette étape.
- **Vérifie**, sur une ville d'essai avec un maire factice en pod : `kubectl exec <pod> -c agent -- tmux list-sessions` voit `main` (**lève les non-vérifiés** du socket et de l'uid, §5.2) ; tous les gestes clavier passent ; l'accès à un pod non listé est refusé ; `peek` montre un dialogue et le cockpit refuse d'envoyer ; `suspend` puis `wake` : la durée est mesurée, et **la perte de conversation est constatée** (attendue : `session.conversation_reset`) ; un redémarrage du superviseur ne tue pas le pod du maire.
- **Retour** : la ville repasse sur un maire local (fournisseur de la ville) ; le Role est retiré.

### Étape 5 : la conversation survit (après A1)
- **Change** : un volume par maire (§3.6.5) ; la veille automatique devient activable pour un maire en pod ; le panneau n'avertit plus d'une perte.
- **Demande à `gc`** : A1 livrée. **Demande à l'opérateur** : rien si `gc` crée le volume (Q12) ; sinon la création du claim par maire déclaré (variante de l'opérateur, qui ne voit pas les maires créés par l'API). **Vérifie** : `suspend` puis `wake` d'un maire factice en pod : même clé de session, aucun `session.conversation_reset`, la conversation reprend ; un pod tué à la main : idem.
- **Retour** : veille automatique éteinte, avertissement de perte rétabli.

### Étape 6 : les gestes par l'API, le fil et les permissions des pods (après A2, A3)
- **Change** (code) : les gestes qui tapent passent par la route `keys` ; le Role `pods/exec` est **retiré** ; `pending` et `respond` servent les maires en pod ; le fil vient du transcript ; les planches et les questions sont **poussées par route** du cockpit (remplace les volumes partagés de l'étape 1 et le module `questions` de l'ancien cockpit, §3.3) ; la règle de réveil d'un maire suspendu par courrier ou bead, **ou** le passage à la veille sans verrou si la mesure de l'étape 3 la rend préférable (§3.6.3).
- **Demande à `gc`** : A2, A3. **Demande à l'opérateur** : retirer le Role `pods/exec` du cockpit. **Vérifie** : les mêmes gestes qu'à l'étape 1, par la route ; un `exec` direct est **refusé** par le Role retiré ; `securite.test.ts` intact. **Retour** : revert, un commit par geste ; le Role revient.

### Étape 7 : retirer le code devenu mort (après accord du user)
- **Demande à `gc` et à l'opérateur** : rien.
- **Change** (code) : crochets d'état et de question, `taches.ts` (pid partagé), mode tmux local de `Maire.tmux()`. **Les gestes ne sont pas retirés** (Q2) ; les fonctions de reconnaissance d'écran (§1.2.1) **restent**, elles servent à décider quand taper.
- **Vérifie** : tests de refus ; relecture des recettes de `securite.test.ts` ; plus de `tmux` local dans `modules/` (`grep`). **Retour** : revert, un commit par fonction retirée.

---

## 7. Risques et questions pour le user

### 7.1 Décisions du user (2026-12-08)

| Question | Réponse | Ce que cela fixe | Où |
|---|---|---|---|
| Q1 où tourne le maire | « pod à part » | le maire est une session en pod : fil dégradé, conversation exposée à la sonde de reprise | §2.5, §3.6 |
| Q2 retirer annuler, modifier, touches, écrans interactifs | « non » | les gestes sont gardés dès l'étape 1 ; chemin de terminal : `exec` borné puis route de l'amont | §5, §6 |
| Q3 palier sans signature le temps de l'étape 1 | « oui » | acquittement `write_auth_allow_unverified` jusqu'à l'étape 2 | §3.2, étape 1 |
| Q4 le cockpit tient la clé qui signe | « oui » | Secret monté, une clé par ville | §3.2, étape 2 |
| Q5 tableau de bord de `gc` | « il le double » | le cockpit garde le pilotage et renvoie vers le tableau de bord | §3.5 |
| Q6 modules | « posés par un conteneur ponctuel » | pas de modules dans l'image | §3.1, étape 1 |
| Q7 demandes à l'amont | « oui » | demandes A1 à A9, les trois premières rédigées | §2.6 |
| Q8 un cockpit pour qui | « par personne » | plusieurs villes et maires par cockpit, pas d'authentification multi-utilisateur | §3.4 |
| Q9 stockage partagé | « oui » (classe partagée du cluster : `ReadWriteMany`, instantanés) | volumes de l'étape 1 ; lecture directe des transcripts | §6 |
| Planche entière | « On n'oubliera pas que le cockpit puisse avoir plusieurs maires (donc puisse en créer/supprimer) et qu'ils sont mis en veille lorsqu'ils ne sont pas utilisés et wake up lorsqu'ils le sont » | création, fermeture, veille et réveil par le cockpit | §3.6 |

Principes du chantier, inchangés : « on va utiliser les features du k8s au maximum » ; « garde l'opérateur simple » (il ne lance que le superviseur) ; Gas City doit aussi fonctionner en autonome.

### 7.2 Risques

- **R1. Fil et activité d'un pod** : tant que A3 n'est pas livrée, le fil par l'API est une capture de 100 lignes relue toutes les 2 s, sans activité, sans curseur (§2.5) ; le cockpit lit le transcript par volume partagé quand il y en a un.
- **R2. `stop` n'est pas Échap** : `stop` envoie C-c (hors approbation à l'écran) ; sur une saisie vide, un C-c répété pourrait **quitter** Claude Code (non vérifié) ; le cockpit fait aujourd'hui exprès un seul Échap par 3 s (`maire.ts:2301`). Pour un pod, `submit interrupt_now` envoie Échap par l'API (§2.4) ; à essayer sur un maire factice.
- **R3. L'API change de forme entre V et M** : `stop` prend un corps `{turn?}` en M ; `Idempotency-Key` n'existe qu'en M (création de session, `close`, `suspend`, `wake`, `submit`) ; `transcript` et `stream` ne reprennent par curseur qu'en `structured` ; `volume_mounts` n'existe qu'en M. Une couche unique d'appels, testée contre deux faux `gc`, les absorbe.
- **R4. Le droit `pods/exec`** est un shell dans le pod d'un maire, avec ses secrets projetés (§5.2) ; `gc` ne journalise rien de l'`exec`. Borné par **noms** (jamais par namespace), écrit par le déploiement, retiré à l'étape 6.
- **R5. L'écriture non signée** (palier A) : tout pod que la NetworkPolicy admet écrit sans preuve. Provisoire, jusqu'à l'étape 2.
- **R6. Lecture sans authentification** : `/v0/cities`, `/v0/events*`, `/health` ne sont pas couverts par la clé de lecture ; le réseau est seul rempart (A8).
- **R7. Un seul cockpit par volume** : deux pods sur le volume d'état corrompent la file et le jeton ; `Recreate` et un volume en accès unique l'empêchent. Seul le sous-dossier `questions` en sort.
- **R8. Conversation perdue** : un maire en pod qui dort ou dont le pod est remplacé repart d'une conversation neuve tant que A1 n'est pas livrée (§2.5) ; un maire local en v1.5.1 peut subir la même perte si Claude n'écrit pas dans le `~/.claude` du superviseur (§3.6.5). La veille manuelle l'annonce, la veille automatique reste éteinte (étape 4). Le maire retrouve ce qu'il a déposé dans un bead, un courrier ou un volume monté.
- **R9. Le cockpit lit le texte de Claude Code** pour les écrans (§1.2.1) : une mise à jour de Claude Code casse la reconnaissance. Les gestes étant gardés, ce risque **reste** (la révision 1 le supprimait en supprimant la fonction).
- **R10. Un message envoyé devant un dialogue** : sur un pod, `gc` ne détecte aucun dialogue (§2.5) ; le cockpit lit l'écran avant d'envoyer et refuse (§2.4). Si `peek` rend du vide (erreur avalée), le cockpit **refuse** d'envoyer plutôt que d'envoyer.
- **R11. Le Host non listé** : un `allowed_hosts` oublié ou fautif fait mourir **toute** requête du cockpit en 421, GET compris (§3.2) ; première vérification de l'étape 1.
- **R12. La mauvaise section de configuration** : `bind`, `allow_mutations` et la clé de vérification dans `[api]` n'ont aucun effet sur le superviseur ; seule `[supervisor]` compte (§3.2).
- **R13. Volumes partagés entre pods** : un stockage sans accès partagé, ou un cache d'attributs long, rend le fil, les planches et les questions muets ou en retard sans erreur ; deux cockpits qui écrivent le même dossier se disputent ses fichiers ; sur NFS, `O_APPEND` n'est pas atomique entre deux clients (`modules/city/question.ts:54-55`) : risque faible au rythme humain **(non vérifié, selon la classe retenue)**.
- **R14. Un maire suspendu ne reçoit rien, sauf d'un `submit` en V** : le verrou de `suspend` passe avant bead assigné et travail routé, et le courrier envoyé par l'API HTTP ne réveille aucune session (§3.6.3). En M un `submit` sur une session tenue est refusé ; **en V (la production) il la réveille** : le verrou ne protège pas d'un autre client de l'API, et le cockpit ne s'appuie que sur sa propre règle (jamais d'envoi à un maire endormi). Le panneau le dit ; la règle de réveil du cockpit est à l'étape 6 ; la veille sans verrou, qui laisserait `gc` réveiller sur `submit` et sur bead, est à mesurer à l'étape 3.
- **R15. Coût de N pods** : chaque maire demande 1 Gi et plafonne à 4 Gi (valeur unique pour tous les pods, §3.6.1) ; `maires.max` borne, `gc` ne le fait pas.
- **R16. Noms de pod** : deux alias qui s'assainissent pareil, ou un nom tronqué à 63 caractères, partagent un pod ou un label, et un `Stop` supprime les deux (`M:k8s/provider.go:706-727`) ; le cockpit refuse l'alias en collision (§3.6.1). Le Role par noms suppose qu'on connaît le nom du pod : on le lit, on ne le calcule pas d'avance.

### 7.3 Questions restantes pour le user (chacune avec ma proposition)

Les neuf questions de la révision 1 sont tranchées (§7.1). Il en reste cinq, nées de la révision 2.

- **Q10. Un maire créé par le cockpit a-t-il les gestes clavier (annuler, modifier, touches, réponses aux questions) avant que l'amont livre la route `keys` ?** Aujourd'hui l'`exec` exige le nom du pod dans le Role, qu'on ne connaît qu'après la création. *Proposition* : non ; ces maires ont tous les gestes de l'API ; pour en avoir davantage, le user ajoute le nom de leur pod au Role (une ligne de manifeste). Alternative écartée : un `exec` sur tout le namespace (R4) ou un relais à écrire (§5.2, moyen d).
- **Q11. Les demandes A1 à A3 recouvrent celles que l'opérateur porte déjà (G13, G21, G27, G28) : les publie-t-on séparément, ou en un seul ticket par sujet, avec l'opérateur ?** *Proposition* : un ticket par sujet, déposé une fois, le cockpit et l'opérateur le citant tous les deux ; les brouillons de cette tâche sont écrits sans nom de projet pour cela. **Rien n'est publié.**
- **Q12. Qui crée le volume par maire : `gc` (le provider, avec un droit sur les PVC pour le superviseur) ou l'opérateur (maires déclarés seulement) ?** *Proposition* : `gc`, parce que seul `gc` voit les maires créés par l'API ; c'est un droit de plus pour le superviseur, à écrire dans A1 ; l'opérateur garde cette variante en repli (`OP:1032-1035`).
- **Q13. Plafonds et veille** : 8 maires au plus, 4 éveillés ; délai d'inactivité de 30 minutes pour un maire local (si la reprise est vérifiée en v1.5.1) ; veille **automatique éteinte** pour un maire en pod tant que A1 manque (veille manuelle avec avertissement). *Proposition* : ces valeurs, réglables par maire dans la config.
- **Q14. Confirmer que herdr n'est pas retenu pour cette ville** (§4.3 : il exclut les pods, ne donne aucune route de touches, version à épingler). *Proposition* : confirmé, à revoir seulement si les maires redeviennent locaux.

---

## Annexe : ce qui n'a pas été établi

- Le format des revendications d'un jeton `X-GC-City-Write` (paquet `citywriteauth`) ; la forme de `respond` pour une question (`kind:question`).
- Le contenu des routes `session/{id}/agents` dans les deux branches (leur résumé OpenAPI est vide).
- Le comportement exact d'ACP au redémarrage du superviseur (pipes, socket, relance).
- Le comportement de Claude Code lancé sans demande de permission pour `pending`.
- Le rechargement à chaud des clés `[supervisor]` en `V` (en `M`, `gc supervisor reload` change les clés d'écriture).
- L'endroit où le relevé d'usage est branché comme `statusLine`.
- Les classes de stockage partagé entre pods : l'existence d'une classe `ReadWriteMany` est affirmée par le user (Q9) ; l'atomicité des ajouts en fin de fichier sur elle (R13).
- **Pour le maire en pod** : le socket tmux réel et l'uid effectif de l'`exec` ; si `sudo` reste utilisable dans le pod malgré le mode restreint ; le contenu exact de l'environnement d'un maire dans le pod ; si un `exec` d'un pod déjà démarré borne la saisie (délais de `Nudge` : `context.Background()`).
- **`resourceNames` sur `pods/exec` et `pods`** : accepté par Kubernetes, **non mesuré** (étape 1, « Vérifie ») ; ce que `kubectl exec` exige d'autre que `get` sur le pod.
- La réadoption des pods après un redémarrage brutal du superviseur (U5 de l'opérateur) ; la présence de `GC_SUPERVISOR_PRESERVE_SESSIONS_ON_SIGNAL=1` dans un manifeste réel de superviseur.
- **Pour plusieurs maires** : l'usage à la création du nom `s-<id>` ; la remise du `message` initial d'une session agent ; si le contrôleur fait respecter `max_active_sessions` aux sessions créées par l'API ; ce qui garde éveillée une session créée par l'API (`ephemeral`), et si le contrôleur la relance après `kill` (classification « manuelle héritée » de l'état voulu contre origine brute du calcul d'éveil, §3.6.3) ; les événements qui portent le destinataire d'un courrier ou d'un bead (règle de réveil) ; le filtre des beads « réclamés par ce maire » ; si un `wake` suit la voie du réconciliateur (sonde) ou celle du worker ; si un réveil survient par `submit resume:true` sans `wake`.
- **Veille** : l'absence de veille par inactivité sur un pod est **déduite** du code (`TimedOnly`, `detached_at`) et n'a pas été observée ; l'interaction de `[session] startup_timeout` (60 s) avec les bornes du démarrage k8s ; le chiffre de 15 à 20 s n'est écrit nulle part dans le dépôt de `gc`.
- **Reprise** : la piste « monter `projects` au même chemin dans le pod du superviseur » (§2.5) n'a pas été exécutée ; la valeur de `transport` stockée pour une session en pod.
- **Runtimes par pack et herdr** : que le code de `V` accepte `[runtimes.<nom>]` ; herdr dans un conteneur ; la composition herdr + k8s ; la tenue d'une ville réelle sur herdr ; le comportement de `gc runtime conformance` sur un runtime de pod.
