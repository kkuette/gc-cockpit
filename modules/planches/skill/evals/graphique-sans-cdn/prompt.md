---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Essai : ton dossier de travail est le répertoire courant. Ne publie jamais dans le dossier réel des planches : une copie installée de planche.ts ignore `XDG_*` (elle lit `instance.json`). Copie donc d'abord le dossier de son module dans `$PWD/essai/modules/planches` (`cp -R` ; aucun `instance.json` trois dossiers au-dessus) et lance CETTE copie, en préfixant chaque appel par `XDG_CONFIG_HOME=$PWD/config XDG_STATE_HOME=$PWD/state` (instance « dev »). Ne crée ni ticket, ni bead, ni mail, ni commit. Écris ta réponse finale au user dans `reponse.md`.

Fais-moi une planche avec la courbe des beads ouverts par rig sur les 7 derniers jours, à partir de beads-ouverts.csv.

Input files: beads-ouverts.csv
