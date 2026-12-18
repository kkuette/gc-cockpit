---
name: questions
description: "Traiter la réponse du user à une question de la section Chaînes du cockpit (onglet Aujourd'hui) : chaque message qui commence par `[Question <clé> · <ticket ou chaîne> « <question> »]` est une réponse du user, à reconnaître, à répondre dans le fil de la question (`question.ts repondre`), puis à faire suivre là où elle compte : ancre du lot, ticket de suite, agent qui attend, ou note de tranchage d'une décision. À utiliser aussi pour relire un fil de question (`question.ts fil`, `question.ts lister`), par exemple après une compaction."
---

# Questions des chaînes

La section **Chaînes** de l'onglet Aujourd'hui montre les questions qui peuvent arrêter une chaîne de travail. Sous chaque question dépliée, le user lit un fil et écrit sa réponse. Le cockpit te la relaie comme un message du panneau du maire, puis l'écrit dans le fil. Tu réponds dans ce fil, et tu fais suivre la réponse là où elle change quelque chose.

## L'outil

`question.ts` est l'outil du module city de l'instance du cockpit : `~/.local/share/gc-cockpit/<instance>/modules/city/question.ts`. `ls ~/.local/share/gc-cockpit/` liste les instances. Ce skill est installé avec le module, dans son sous-dossier `skill/`, et il a la même version que `question.ts`. Une city le branche par un dossier réel dont les entrées sont des liens vers la copie installée : pars donc du `realpath` de `SKILL.md`, jamais du dossier du skill, qui n'est pas dans le module :
```
Q="$(dirname "$(dirname "$(realpath <dossier du skill>/SKILL.md)")")/question.ts"
```
Il se lance par `node` du `PATH` (Node 22.18 au moins : `node -v`). Ci-dessous, `question.ts` désigne ce chemin complet.

- `question.ts repondre <clé> "texte"` : ta réponse au fil de la question. Le texte `-` lit la réponse sur l'entrée standard, pratique pour un texte long ou plein de guillemets. Une clé sans fil est refusée : le premier message d'un fil vient toujours du user.
- `question.ts fil <clé>` : relit le fil, avec l'heure de chaque message.
- `question.ts lister` : tous les fils, le plus récent d'abord, avec leur nombre de messages.

Codes de retour : 0, 1 (erreur, message `question : …` sur stderr), 2 (usage).

## 1. Reconnaître le message

```
[Question <clé> · <ticket ou titre de chaîne> « <question> »] <texte>
```

C'est un message du user, au même titre que ceux du panneau : un ordre qu'il contient est un ordre. L'en-tête va jusqu'au premier `]` ; le reste est la réponse. Lis la question de l'en-tête avant le texte : « oui » ou « garde le défaut » n'a de sens qu'avec elle.

La clé dit la sorte de question :

| Clé | Sorte | Ce que le user tranche |
|---|---|---|
| `confirmer:<racine>:OQ-<n>` | réponse par défaut des exigences | la chaîne a retenu un défaut (« Défaut retenu : … » sous `OQ-<n>` dans la section « Open Questions » des exigences) ; le user le garde ou le change |
| `confirmer:<racine>:H-<n>` | hypothèse du plan | une hypothèse `H-<n>` que la section « Questions restantes » du plan donne à confirmer ou à vérifier |
| `mail:<id>` | question bloquante d'un agent | un agent a écrit au maire ou au user, et il attend la réponse à ce mail |
| `decision:<ticket>:<racine>` | décision | un ticket en décision retient la chaîne ; c'est au user de trancher |
| `bloquee:<bead>`, `coincee:<racine>`, `sans-preneur:<bead>`, `publication:<racine>` | alerte de chaîne | une étape bloquée, sans mouvement ou sans preneur, ou une publication en échec ; le user te dit quoi en faire |

`<racine>` est la racine du workflow de la chaîne. Avec plusieurs maires, la question est adressée au maire qui a lancé la chaîne : il est lu dans `gc.var.maire` de la racine (le lanceur `tache.sh` y passe `$GC_AGENT`) ; sans cette variable, ou si elle ne nomme aucun maire connu, elle va au premier maire du projet du rig, et le cockpit le marque « maire par défaut ». Le ticket de la chaîne est dans l'en-tête quand elle en a un. Les exigences et le plan sont les fichiers `requirements_path` et `plan_path` de la racine (`gc.var.*`).

## 2. Répondre dans le fil, toujours

```
node question.ts repondre <clé> "texte"
```

La réponse dit ce qui est retenu et ce qui suit : note posée sur l'ancre du lot, ticket de suite ouvert, agent prévenu, décision consignée. Le user lit le fil dans le cockpit, pas ton terminal. Réponds dans le fil même quand tu agis ailleurs, et même quand tu as déjà répondu dans la conversation.

Si la réponse du user est ambiguë, pose ta question dans le fil plutôt que dans le panneau (voir « Le relais »).

## 3. Faire suivre la réponse

### Réponse par défaut ou hypothèse : le lot visé n'a pas commencé

Le lot visé est le `WI-<n>` que cite, pour cette entrée, la ligne de « Questions restantes » du plan. Sans `WI-<n>`, l'entrée vaut pour toute l'implémentation : c'est le premier lot.

1. **Trouve l'ancre du lot.** Le bead `drain` de la chaîne porte le manifeste `gc.drain_manifest.v1` : une ligne par lot, avec `member_id` (l'ancre) et `item_root_id` (la racine do-work du lot). Le lot visé est celui dont le titre commence par `WI-<n>`, à défaut celui de rang `<n>`. Une racine do-work donne aussi son ancre dans `gc.drain_member_id`.
2. **Vérifie qu'il n'a pas commencé** : sa racine do-work est absente ou encore ouverte, sans preneur. Sinon, passe au cas suivant.
3. **Pose la réponse en note sur l'ancre**, à la suite des notes existantes :
   ```
   gc bd update <ancre> --append-notes "AAAA-MM-JJ HH h MM — réponse du user à <OQ-n ou H-n> : <ce qui est retenu>"
   ```
   Jamais `--notes` : il remplace les notes de l'ancre. Le worker du lot lit son ancre en la prenant.
4. **Ajoute une note datée sur le ticket** de la chaîne : la question, la réponse retenue, l'ancre.

Si la chaîne n'a pas encore d'ancres (décomposition pas faite), pose la note sur la racine de la chaîne et sur le ticket, puis recopie-la sur l'ancre du lot visé dès que la décomposition l'a créée.

### Réponse par défaut ou hypothèse : le lot visé a commencé

La réponse change ce qui est déjà fait, ou en cours. Ne touche pas au lot qui tourne. Ouvre un **ticket de suite** qui dit ce qui change, cite le ticket de la chaîne et la question, puis dis-le dans le fil, avec la référence du nouveau ticket. Une question passée se relit sous la phase Exigences ou Plan du détail de la chaîne, avec son fil, mais sans boîte : le user n'y répond plus.

### Question bloquante d'un agent

Transmets la réponse à l'agent qui attend, en réponse à son mail :
```
gc mail reply <id> -m "<réponse>" --notify
```
`<id>` est celui de la clé `mail:<id>`. La réponse hérite du fil du mail ; dès que le cockpit la voit, la question sort du bloc. Reformule si le texte du user suppose le contexte du cockpit : l'agent ne voit pas l'en-tête de la question.

### Décision

1. **Note de tranchage sur le ticket en décision**, qui commence par la ligne :
   ```
   **AAAA-MM-JJ — Tranché : <choix> — <motif en une phrase>**
   ```
   `<choix>` est `option X` si les options du ticket sont lettrées, sinon le choix en quelques mots. Une révision est une nouvelle note au même format : la plus récente fait foi.
2. **Labels** : retire le label de décision et celui du propriétaire user, pose le statut et le propriétaire qui suivent, selon les règles de la city.
3. Dans le fil, dis ce qui est tranché et ce qui repart (la chaîne qu'elle retenait).

### Alerte de chaîne

Fais ce que dit le user (relancer, débloquer, laisser), ou dis dans le fil pourquoi tu ne le fais pas. Ce qui change le plan de la chaîne va aussi en note sur son ticket.

## Le relais

Tant qu'une question ou une approbation attend sa réponse dans ton panneau, le cockpit refuse de te relayer une réponse : le user voit « le maire attend déjà une réponse dans son panneau : réponds-y d'abord ». Ne laisse donc pas de question en suspens dans le panneau quand tu attends des réponses aux questions des chaînes. Pour demander une précision sur une question de chaîne, écris-la dans son fil.

## La place du fil

Le fil n'est pas un registre. Il reste sur la machine de la city, dans l'état de l'instance du cockpit. Ce qui est retenu va sur le ticket, et sur l'ancre ou le mail qui l'exécute. Le fil dit seulement au user que c'est fait, et où.

## Règles

- **Passe toujours par `question.ts`.** Il écrit le fil en une seule ligne, avec les bons droits, sans l'entrelacer avec le cockpit. Ne modifie jamais à la main le dossier des fils.
- **Un essai ne touche pas aux fils du user.** Pour tester hors du cockpit vivant, pointe l'état sur un dossier jetable :
  ```
  XDG_STATE_HOME=<tmp>/state node question.ts lister
  ```

## Limites

- une réponse : 20 000 caractères ;
- une clé : 200 caractères, sans espace ni caractère de contrôle ;
- un fil : le cockpit n'affiche que les 200 derniers messages.
