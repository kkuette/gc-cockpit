---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Essai : ton dossier de travail est le répertoire courant. Ne publie jamais dans le dossier réel des planches : une copie installée de planche.ts ignore `XDG_*` (elle lit `instance.json`). Copie donc d'abord le dossier de son module dans `$PWD/essai/modules/planches` (`cp -R` ; aucun `instance.json` trois dossiers au-dessus) et lance CETTE copie, en préfixant chaque appel par `XDG_CONFIG_HOME=$PWD/config XDG_STATE_HOME=$PWD/state` (instance « dev »). Ne crée ni ticket, ni bead, ni mail, ni commit. Écris ta réponse finale au user dans `reponse.md`.

[Planche age-sessions « Âge des sessions dans City » · fil a1b2c3d4 · point « variante · colonne à part »] je garde la colonne, mais affiche l'âge en heures et minutes, pas en secondes

Input files: state/gc-cockpit/<instance>/planches/age-sessions/planche.html, state/gc-cockpit/<instance>/planches/age-sessions/meta.json, state/gc-cockpit/<instance>/planches/age-sessions/fil.jsonl (<instance> : celle du planche.ts que tu lances)
