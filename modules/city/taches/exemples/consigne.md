# Tâche `<nom>` : <titre>

> <qui a demandé quoi, et quand>
> - **Ta base** : `<sha>`. **Ta branche** : `<branche>`, dans le worktree `<worktree>`.
> - **Le crédit est compté** : va droit au but, sans relire deux fois les mêmes fichiers.

## Lis d'abord

1. **`ticket.md`**, dans le dossier de la tâche : le ticket et ses notes.
2. **`plan.md` et `relecture-plan.md`**, s'ils existent : le plan à suivre. Les points « à revoir » de la relecture l'emportent sur lui.
3. **Les règles du dépôt** : <le fichier de consignes des agents, le guide des tests…>.

## Ce que tu fais

<Point par point, avec les fichiers et la preuve attendue de chaque point. Une question que le ticket ne tranche pas reçoit ici la proposition par défaut du maire.>

## L'avancement

> À garder tel quel : l'agent en tire `avancement.md` (voir le SKILL, § Suivre).

Numérote les points de « Ce que tu fais », un par ligne, courts : l'étape « faire » en reprend la liste dans `avancement.md`, `- [ ]` puis `- [x]` une fois le point fait, avec une dernière ligne `En ce moment : …`. Le cockpit la montre sous la chaîne.

## Ce qui ne bouge pas

- **Le comportement**, sauf ce que le ticket demande.
- **Tu ne fais** ni push, ni MR, ni aucun appel à la forge. <Les autres interdits de la city : bases de données, services en production, parties du code réservées à quelqu'un d'autre…>
- <Les fichiers d'une autre tâche en vol, une décision qui attend.>

## Les tests

- **Avant tout changement**, lance les suites des paquets que tu vas toucher, sur ta base. Si une suite y échoue déjà, dis-le en tête du rapport.
- **Après**, relance-les, puis les contrôles de tout le dépôt : <la commande de lint, la limite de taille des fichiers…>. La relecture les rejoue. Donne les comptes avant et après.
- **Chaque point livré a son test**, ou dit pourquoi il n'en a pas.

## Les commits

- `[#<N>] ce que fait le commit`, un par point, dans la langue du dépôt.
- Chaque message finit par la ligne de co-auteur : <la ligne que veut la city, selon le modèle>.

## Le rapport

`rapport.md`, dans le dossier de la tâche :
1. **Pour chaque point** : fait ou pas, avec ses preuves (`fichier:ligne`, commit, test).
2. **Les tests** avant et après, avec leurs comptes.
3. **Ce qui reste**, et tes questions, chacune avec ta proposition par défaut.
4. **Une note prête à poster sur le ticket** : « Fermé : … » s'il est entièrement livré, sinon « Ce qui est fait / Ce qui reste ».

Aucun secret, et aucun chemin de la machine, dans le rapport. Les fichiers d'essai vont dans `tmp/` du dossier de la tâche, que le maire efface à la fin.
