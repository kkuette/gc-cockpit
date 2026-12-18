---
name: taches
description: Confier un ticket, ou une partie de ticket, à une chaîne courte de la city plutôt qu'à une formule de pack à 20 étapes ou plus. Les gabarits sont `tache` (1 étape), `tache-relue` (3) et `tache-planifiee` (5). Le skill couvre le choix du nombre d'étapes, la consigne, le lancement, le suivi, la fin, la relance et le changement des formules. À utiliser chaque fois que le maire fait faire du code ou des textes d'un dépôt par des agents (« lance », « fais faire », « mets en chaîne », « une tâche »), et pour suivre ou ranger une tâche lancée.
---

# Les tâches

Une **tâche** est une chaîne gc courte, dont le nombre d'étapes suit le travail. Par rapport à un agent lancé à part, elle apporte :
- le suivi dans le cockpit, section **Chaînes** d'Aujourd'hui, en phases Plan, Implémentation et Revue ;
- la relance d'une étape qui n'a pas laissé son livrable ;
- surtout, une relecture par un autre agent avant que le maire ne lise le rapport.

Le paquet vit dans le module city du cockpit, à côté de ce `SKILL.md`. Le dossier du skill n'en contient qu'un lien : pars donc du chemin réel.
```
P="$(dirname "$(realpath <dossier du skill>/SKILL.md)")"   # formulas/, assets/, scripts/tache.sh, exemples/
```
Le branchement se fait une fois par city, par la recette du README du cockpit (« Tâches du maire »). Ci-dessous, `tache.sh` désigne `$P/scripts/tache.sh`.

## 1. Choisir le gabarit

| Gabarit | Étapes | Quand |
|---|---|---|
| `tache` | faire | un changement mécanique, ou que la relecture n'éclairerait pas : montée de version, textes, déplacement de fichiers |
| `tache-relue` | faire → relire → corriger | **le cas courant** : un bug, un point de ticket, un refactor borné |
| `tache-planifiee` | planifier → relire le plan → faire → relire → corriger | un vrai choix de conception, plusieurs paquets touchés, ou un risque de compatibilité (données, services en place, autres lecteurs) |

Dans le doute, prends `tache-relue`. Les formules des packs restent pour un chantier qui part d'exigences floues.

**Les rôles de chaque étape**, ceux du pack gc :
- faire et corriger : `gc.implementation-worker` ;
- relire : `gc.implementation-reviewer` ;
- planifier : `gc.design-author` ;
- relire le plan : `gc.design-implementation-reviewer`.

Leur modèle et leur effort viennent de la configuration de la city.

## 2. Préparer le dossier

Une tâche, c'est un dossier sous `TACHES_DOSSIERS` (les réglages du lanceur, `exemples/taches.env`). Son nom est en minuscules, chiffres et tirets : il nomme aussi le worktree.

1. **La base** : rafraîchis la branche de base, puis prends sa tête.
2. **`consigne.md`**, obligatoire, est la seule source de l'agent. Pars de `exemples/consigne.md`. Elle porte :
   - ce qu'il faut faire, point par point, avec les fichiers et la preuve attendue ;
   - ce qui ne bouge pas : les fichiers d'une autre tâche en vol, une décision qui attend, et les interdits de la city ;
   - les tests avant et après, et les **contrôles de tout le dépôt**, ceux que la CI rejouera : la relecture et la correction les relancent ;
   - le format des commits et la ligne de co-auteur ;
   - le rapport attendu.

   Une question que le ticket ne tranche pas reçoit ta proposition par défaut, écrite dans la consigne.
3. **`ticket.md`**, facultatif : le ticket et ses notes, tels que la forge les donne. D'autres pièces peuvent s'y ajouter, si la consigne les cite.
4. **Relis `consigne.md` une fois.**

## 3. Lancer

```
tache.sh lance <gabarit> <dossier> <branche> <base> <N>
```

`<N>` est le numéro du ticket. `#N` passe aussi, mais entre guillemets : sans eux, le shell lit `#` comme un commentaire.

Le lanceur :
- crée le worktree `TACHES_TRAVAIL/<nom>`, sur `<branche>` partie de `<base>`, ou reprend celui qui existe ;
- lance le crochet `TACHES_PREPARER` dans ce worktree, s'il est réglé : dépendances, fichiers générés que git ignore ;
- crée le bead de la tâche dans le magasin du rig, puis la lance par `gc sling <rig>/gc.run-operator <bead> --on <gabarit>` ;
- écrit `.bead`, `.racine` et `.sling.txt` dans le dossier.
- passe `--var maire="$GC_AGENT"` quand `GC_AGENT` (le nom nu du maire qui lance) tient dans `^[A-Za-z0-9._/-]{1,64}$` : la racine de la chaîne le porte en `gc.var.maire`, et le cockpit adresse les questions de la chaîne à ce maire. Sinon rien n'est passé et le lancement continue : la question va au premier maire du projet du rig, comme pour les chaînes d'avant. Les trois gabarits déclarent la variable `maire`, facultative.

Le cockpit relie la chaîne au ticket `TACHES_TICKET#N`.

## 4. Suivre

- **`tache.sh etat <dossier>`** liste les étapes et leur issue. Il écrit `fini : …` quand la racine est fermée.
- **Le guet**, en arrière-plan : `tache.sh guette <dossier> [heures]`. Il rend la main dans trois cas :
  - la racine se ferme ;
  - rien ne bouge depuis 60 minutes (étapes, tête de branche, fichiers écrits) ;
  - l'échéance arrive (6 h par défaut).
- **Le contrôle de chaque étape** (`tache-livrable.sh`) exige son livrable dans le dossier :

  | Étape | Livrable exigé |
  |---|---|
  | faire | `rapport.md` |
  | relire | `relecture.md`, avec `Verdict : bon` ou `Verdict : à corriger` dans ses cinq premières lignes |
  | corriger | une section « Relecture » ou « Corrections après relecture » dans `rapport.md` |
  | planifier | `plan.md` |
  | relire le plan | `relecture-plan.md`, avec `Verdict : bon` ou `Verdict : à revoir` |

  Sans son livrable, gc relance l'étape une fois (`max_attempts = 2`).
- **`avancement.md`, tenu par l'agent.** Les étapes `faire` et `corriger` lui demandent de tenir `<dossier>/avancement.md` :
  - une ligne par point de la consigne, `- [ ]` puis `- [x]` une fois le point fait ;
  - une dernière ligne `En ce moment : …`, une phrase ;
  - réécrit en entier à chaque point, sans chemin de la machine ni secret (200 caractères par ligne et 50 points au plus sont lus).

  ```
  - [x] Lire la consigne et le plan
  - [ ] Écrire la lecture du journal
  - [ ] Les tests
  En ce moment : j'écris la lecture du journal.
  ```

  Le cockpit en tire, sous la chaîne (section Chaînes d'Aujourd'hui) : « étape · 1 point sur 3 · en cours : <point> » et la ligne « En ce moment ». Le contrôle des livrables ne l'exige pas : sans fichier, pas de barre. Il n'est montré que s'il a été écrit depuis le début de l'étape en cours.
- **Une étape sans preneur, ou sans mouvement**, remonte en alerte dans le cockpit. Regarde alors les sessions des rôles (`gc session list`). Le cockpit compte comme du mouvement, avec le même seuil que le guet (20 minutes par défaut, `seuil_min`) :
  - un bead de la chaîne qui change ;
  - une commande qui tourne dans la session de l'étape, au premier plan (60 minutes au plus) ou en arrière-plan (12 heures au plus) ;
  - une écriture du journal de la session ;
  - un commit sur la branche ;
  - un fichier écrit dans le dossier de la tâche ou dans son worktree.

## 5. Finir

1. **Lis `rapport.md` et `relecture.md`** : le verdict, les points, puis ce que « corriger » en a fait.
2. **Efface aussitôt `<dossier>/tmp`.** Les agents y posent leurs environnements, leurs binaires et leurs données d'essai, parfois des centaines de Mo.
3. **Reprends la branche** selon les règles de la city : une MR par tâche, ou plusieurs branches réunies dans une seule MR.
4. **Après la fusion**, retire le worktree (`git worktree remove --force`, puis ce qui en reste) et la branche. Le dossier de la tâche reste, car il garde les rapports.

## 6. Relancer ou arrêter

- **Relancer une tâche ratée** :
  1. arrête-la, `tache.sh arrete <dossier> '<motif>'` ;
  2. retire `.racine` du dossier ;
  3. corrige la consigne ;
  4. relance `tache.sh lance`. Le worktree et la branche existants sont repris tels quels.
- **Arrêter une tâche** : `tache.sh arrete <dossier> ['<motif>']`. Il ferme la racine et toutes ses étapes non fermées ; seule l'étape qu'un agent a en cours finit, et aucune étape suivante n'est prise. Ne ferme pas la racine seule : les étapes suivantes partiraient quand même.

## 7. Changer les formules

| Quoi | Où |
|---|---|
| Les formules | `$P/formulas/`, liées dans les formules de la city : `gc formula show <gabarit> --json` vérifie la compilation |
| Les textes des étapes | `$P/assets/workflows/tache/`, avec les variables `{{nom}}`, `{{dossier}}`, `{{worktree}}`, `{{branche}}`, `{{base}}`, `{{ticket}}` et `{{numero}}` |
| Le contrôle | `$P/assets/scripts/checks/tache-livrable.sh`, **copié** dans `<rig>/.gc/scripts/checks/` : recopie-le après chaque mise à jour du module |
| Les phases du cockpit | la table du module city (`TABLE_PHASES`) ; un gabarit nouveau prend les siennes dans `city.phases` |

Ces fichiers viennent du dépôt du cockpit. Un changement pour toutes les cities se fait par un ticket et une MR là-bas.

Pour un gabarit propre à une city, par exemple à deux étapes (faire puis relire, sans corriger), recopie un fichier de formule sous un autre nom dans les formules de la city. Les textes et le contrôle restent communs.

## Règles

- **Deux tâches ne touchent pas les mêmes fichiers en même temps.** Regarde les chaînes en vol avant de lancer.
- **Les gardes de la city vont dans la consigne** : domaines réservés, bases de données, secrets, services en production. Le texte des étapes n'en connaît aucune.
- **Une question d'agent dans le rapport** est tranchée par ta proposition par défaut, sauf si elle touche une garde de la city : celle-là va au user.
- **Ni push, ni MR, ni forge pour les agents.** C'est le maire qui reprend la branche.
