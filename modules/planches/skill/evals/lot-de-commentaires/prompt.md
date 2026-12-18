---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Essai : ton dossier de travail est le répertoire courant. Ne publie jamais dans le dossier réel des planches : une copie installée de planche.ts ignore `XDG_*` (elle lit `instance.json`). Copie donc d'abord le dossier de son module dans `$PWD/essai/modules/planches` (`cp -R` ; aucun `instance.json` trois dossiers au-dessus) et lance CETTE copie, en préfixant chaque appel par `XDG_CONFIG_HOME=$PWD/config XDG_STATE_HOME=$PWD/state` (instance « dev »). Ne crée ni ticket, ni bead, ni mail, ni commit. Écris ta réponse finale au user dans `reponse.md`.

[Planche seuils-alertes « Seuils des alertes » · lot de 3 commentaires]
1. fil 3f9a0c11 · point « variante · seuil à 80 % » : je garde celle-ci
2. fil 7be24d05 · points « maquette · liste des alertes », « maquette · pastille » : la pastille doit être rouge seulement au-dessus de 90 %,
   orange entre 80 et 90 %
3. fil c0de5a9e · planche entière : ajoute une section sur la façon de couper une alerte une heure

Input files: state/gc-cockpit/<instance>/planches/seuils-alertes/planche.html, state/gc-cockpit/<instance>/planches/seuils-alertes/meta.json, state/gc-cockpit/<instance>/planches/seuils-alertes/fil.jsonl (<instance> : celle du planche.ts que tu lances)
