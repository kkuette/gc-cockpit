Couvre : relance d'un maire (clé relance, commande, gardes, retour, état, journal, confirmation) et message d'office.
Recettes : modules/maire/test/relance.test.ts, modules/maire/test/relance-retour.test.ts, modules/maire/test/relance-gardes.test.ts, modules/maire/test/relance-page.test.ts, modules/maire/test/relance-prevenir.test.ts, modules/maire/test/relance-cle.test.ts, modules/maire/test/relance-cle-page.test.ts, modules/maire/test/relance-cle-garde.test.ts, serveur/test/seulement-page.test.ts, serveur/test/securite-relance.test.ts, serveur/test/securite-cle-relance.test.ts, serveur/test/securite-prevenir-relance.test.ts

## Relance d'un maire

### Clé `relance` par maire

**Relance d'un maire (#116, `maire` 0.21.0), gardée par la clé `relance` par maire (#119, `maire` 0.21.1), éteinte par défaut ; message d'office au maire relancé (#120, `maire` 0.22.0)** : éteinte, refus 403 (texte fermé, une ligne de journal fermée) **avant tout appel à la ville** (la garde passe avant `tenir` et `attendreSession` : zéro requête, pas même une lecture), rien dans l'état (ni `relance` ni `relance_permise`), pas de bouton ; allumée, `relance_permise: true` à chaque trame et tout le reste est #116.

La clé est de config d'instance seulement (`lireRelance`, comme `lireLiaison` : booléen ou refus au chargement qui nomme la clé et le maire, jamais la valeur), jamais dans `DEFAUTS`, jamais dans un exemple de `deploiement/`, jamais posée par la page, un message ou une commande ; **la reprise de la conversation après un `kill` est établie** (relevé sur une ville en service le 2026-12-14, essai sur une ville d'essai le 2026-12-15 avec la version de Gas City qui corrige la reprise, dix remplacements de pod ;

la clé est posée en service pour un seul maire) : V34 du guide n'est plus une condition de mise en service mais **l'essai conseillé avant d'étendre la clé à d'autres maires**. La commande `relancer` reste enregistrée (table fixe).

Recettes : `modules/maire/test/relance-cle.test.ts`, `relance-cle-page.test.ts`, `modules/maire/test/relance-cle-garde.test.ts` (la preuve qu'**aucune lecture de la ville ne part clé éteinte** : le vrai `serveur.ts`, `Maire.prototype.tenir` remplacé par un espion qui compte, la garde jugée avant `tenir`), `serveur/test/securite-cle-relance.test.ts` (**zéro écriture, refus sans attente de session** : clé éteinte, le faux superviseur strict ne reçoit aucune écriture et la session inconnue ne fait pas attendre la première lecture).

### Bouton et commande `relancer`

Le bouton « Relancer » de l'**onglet Maire** (colonnes comprises, **jamais le panneau latéral**, jamais l'onglet City) appelle la commande `relancer` : schéma fermé `{maire?}` (`{session}`, `{force}`, `{id}`, un champ en trop sont refusés par le cœur avant le module), maire rejugé par `avecMaire` (400, 404), aucun identifiant ni aucune route ne vient de la page.

**Une route, une session** : `POST <base>/session/<sid>/kill`, `sid` = `state.sid` (hors de `RE_ID`, ou si le superviseur lit pour cette session un `template` différent de `cfg.modele` : 503, rien n'est appelé) ; la route est une constante, il n'y a **aucune autre méthode d'appel** vers la ville dans `relancer` ; **jamais de réémission**, quelle que soit l'issue (réponse perdue, borne, retour vu).

**Une à la fois par maire**, posée avant le premier `await` (deux onglets, double clic : un seul `kill`, l'autre `409`) ; **180 s au moins entre deux relances** d'un même maire (`RELANCE_MIN_MS`, depuis le `kill` qui a pu partir : `200`, réponse perdue, `5xx` ; un refus avant l'appel, une connexion refusée ou un `4xx` ne le font pas partir).

### Pendant la relance : écritures refusées

**Pendant la relance** (`en vol`, `demandée`, `incertaine`) **toute écriture vers ce maire est refusée** par un texte fermé (« relance en cours : attends le retour du maire (rien n’est parti) » : `envoyer`, `repondre`, `approuver`, `annuler_claude`, `modifier_claude`, `interrompre`, `touches`, `geste`) ; la file du panneau attend **sans erreur** (`pas()` rend faux) ; un envoi accepté avant la relance qui attendait sa place est refusé **à son tour** (`expedierSous`) et n'est jamais renvoyé ;

`gestes` est publié vide. Les points d'appel de `gardeRelance` / `relanceBloque` sont la liste fermée des entrées d'écriture (`geste()` en première instruction, `approuver`, `expedierSous`, `pas()`), relue dans les sources de `maire.ts` par R-R8b : `poster(` n'est appelé que par `expedierSous` et `approuver` (`taperSansSuperviseur` que par `poster`), et les seuls `POST` du module sont `poster` et `relancer`.

### Issues et textes fermés

**Issues, textes fermés, jamais le corps** : `200` → « demandée » ; connexion refusée → `502` « la relance n’est pas partie » ; sans réponse, `ECONNRESET`, `5xx` → « incertaine » (« la relance est peut-être partie ; vérifie le terminal (rien n’est renvoyé) ») ; `409` → `502` « une relance est déjà en cours côté ville : rien de plus n’est relancé » (#120 ; le bouton ne peut pas y arriver, le superviseur le rend pendant la recréation ;

ni statut ni ligne de journal ne changent, et un 409 n'arme aucun message d'office) ; `404`, `403`, `422` et autre `4xx` → `502` (le code, d'une liste fermée, n'est qu'au journal).

### Lecture d'avant et retour

**Lecture d'avant** (`GET …/session/<sid>`, bornée) : `suspended` ou `creating` → `409` ; `asleep` accepté ; lecture en échec acceptée ; **ne refusent pas** : un envoi en vol, une question, une approbation, un tour en cours, un maire bloqué (c'est justement celui qu'on relance).

**Retour** jugé par une **lecture** `GET …/session/<sid>` au plus toutes les `LECTURE_RETOUR_MS` (5 s), seulement quand le suivi est actif (pause de #111 respectée), jamais par `last_output` : « revenue » après avoir vu la session partir puis revenir `active` et `running` ; à `RETOUR_MS` (180 s) « pas revenue dans le délai » ou « pas vue repartir », **sans relance d'office**.

### État publié, journal, état en mémoire

**État publié** : champ additif `relance` de `maire.etat` (`etat` ∈ `demandée | incertaine | revenue | pas revenue | pas partie | attente`, `depuis`, `offert_a`), **omis au repos** et quand le délai minimal est écoulé ; `VERSION_CONTRAT` et `VERSION_PROTOCOLE` ne bougent pas. **Journal** : une ligne par issue, d'une liste fermée (`MOTS_RELANCE`, `relance : …`), **jamais** un identifiant ou un nom de session, un nom de pod, un corps, une adresse ni la clé ;

les écritures refusées pendant la relance ne font pas de ligne. **État en mémoire** : une réinstallation du module remet le délai à zéro.

### Cœur : commande `seulementPage`

**Cœur** : un champ facultatif `seulementPage` sur une commande de module (`contrat.ts`, `hote-module.ts`, `registre.ts`, `modules.ts`) fait refuser `ctx.commande` d'un autre module et du même (`403 commande réservée à la page`, avant validation et avant le module) ; `relancer` est la seule commande marquée (`serveur/test/seulement-page.test.ts`).

### Page et confirmation

**Page** : bouton « Relancer » hors de la barre de gestes, inactif et non caché quand le serveur ne l'offre pas, **deux clics**, confirmation qui retombe seule (`CONFIRMER_MS`), aucun raccourci.

**Confirmation (#120)** : `TEXTE_CONFIRMER_RELANCE` (`web/fil.ts`) dit que le tour en cours est coupé, que **tout ce qui tourne chez le maire est perdu** (tâches de fond, guets de workflow, commandes en arrière-plan), que la reprise de la conversation est établie, qu'un message encore en file chez le maire au moment de la relance peut être perdu et qu'un message automatique suivra la session revenue ; elle ne dit plus « si la ville la retrouve », ni « garanti », ni « toujours », ni une durée.

`texteConfirmerRelance(compte?)` y ajoute « (dont N tâches de fond connues du cockpit) » pour un entier sûr ≥ 1 seulement (le `taches` déjà publié de `MaireVue`, aucune nouvelle lecture ; 0, absent ou illisible : le texte sans nombre).

### Établi, non établi, mise en service, non vu dans un navigateur

**Établi** (jamais recopié ici) : la reprise de la conversation après un `kill` par l'API (voir plus haut). **Non établi** : un message encore en file chez le programme au moment de la relance (une file ou une question ouverte côté programme) ; `kill` sur une session `suspended` ou `creating` (refusé) et `asleep` (accepté, non joué) ; le seuil de « remplacements rapprochés » de la ville. **Mise en service** : la clé est posée pour un seul maire ;

V34 (guide, `docs/deploiement-k8s.md`) est l'essai conseillé avant de l'étendre à d'autres. **Non vu dans un navigateur** (le pod n'en a pas) : la confirmation affichée, sa retombée au bout de 6 s, le clic et l'état « prévenu ».

### Message d'office

**Message d'office (#120, garantie à ne pas casser)** : le cockpit envoie au maire relancé **un seul message, à texte constant** (`MESSAGE_RELANCE`, `messageRelance(depuis)` : `{heure}`, l'heure UTC `HH:MM` de l'acceptation de la relance, est la seule partie variable ; rien de la page, d'un message, d'une planche, d'une question, d'une chaîne, de la config ni de l'état n'y entre) **si et seulement si** la clé `relance` est allumée pour ce maire, la relance a été **acceptée par ce module** (`demandée` ;

jamais `incertaine`, jamais un 409, jamais une relance d'un autre outil ou d'un redémarrage), le **retour a été vu** (« revenue » après avoir vu la session partir ; jamais « pas revenue dans le délai » ni « pas vue repartir »), et **une fois par relance acceptée**. Voie : `expedier` d'origine `relance`, voie Gas City, jamais tmux d'abord, avec **toutes** ses gardes (relance, file de chaînage, invite, dialogue, question ouverte, session rejugée) ;

il ne passe jamais devant un envoi du user (envoi en vol, file du panneau, vidage ou reprise : le message attend, sans tentative consommée). Bornes : `PREVENIR_ESSAIS` = 5 refus avant départ au plus (un par tour du guet), `PREVENIR_FENETRE_MS` = 300 s depuis le retour vu, puis l'abandon dit en mots (`MOTIFS_PREVENIR`, liste fermée) ; une classe d'échec où la livraison a pu partir : « échec d’envoi, vérifie le terminal », **jamais un second envoi**.

État en mémoire seulement : un redémarrage du module entre l'acceptation et le retour n'arme rien et **n'envoie rien** (dans le doute, rien). État publié : champ additif `prevenu` `{etat, motif?}` (`en attente | envoi en cours | prévenu | non prévenu`), **dans la branche clé allumée seulement** (clé éteinte : trames octet pour octet d'avant), conservé `FIN_MESSAGE_MS` (60 s) après son état final, indépendant du champ `relance` ; la page le dit en mots (`prevenuPublie` relit strictement, tout le reste → rien ;

`texteEtatPrevenu`). Journal : dix mots fermés de plus dans `MOTS_RELANCE` (`relance : maire prévenu`, `relance : prévenir reporté`, huit `relance : maire non prévenu (<motif>)`) et la ligne de mesure `envoi : relance · …` ; **jamais** le texte, l'heure ni un identifiant.

### Recettes

Recettes : `modules/maire/test/relance-prevenir.test.ts` (chemin normal, une fois, jamais, redémarrage, ordre, gardes, reprises, publication, journal, clé éteinte) et `serveur/test/securite-prevenir-relance.test.ts` (hors de `securite-relance.test.ts` et `securite-cle-relance.test.ts` : le vrai cœur, un faux superviseur strict et un faux tmux qui comptent chaque requête ; sources du message, un seul appelant d'`expedier` d'origine `relance`, texte piégé qui n'arme rien, deux maires).

Recettes : `modules/maire/test/relance.test.ts`, `relance-retour.test.ts`, `relance-gardes.test.ts`, `relance-page.test.ts`, `relance-prevenir.test.ts`, `serveur/test/seulement-page.test.ts`, `serveur/test/securite-relance.test.ts` (hors de `securite.test.ts`, proche de la borne de 120 s) ; références `reference-93` (`sansRelance`) et `reference-101` (`sansRelance`), JSON non régénérés.
