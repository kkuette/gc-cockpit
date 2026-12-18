Tâche `{{nom}}` ({{ticket}}) — étape **corriger**.

Ce bead n'est pas un item de convoy : exécute ce texte. Travaille dans `{{worktree}}`, sur la branche `{{branche}}`. Les règles de la consigne (`{{dossier}}/consigne.md`) valent toujours.

Lis d'abord `{{dossier}}/relecture.md`. Le verdict est en tête du fichier.

- **`Verdict : bon`.** Ajoute à `{{dossier}}/rapport.md` une section « Relecture » qui le dit, en une ligne, sans rien changer d'autre.
- **`Verdict : à corriger`.**
  - Écris d'abord `{{dossier}}/avancement.md` : une ligne `- [ ]` par point numéroté de la relecture, puis une dernière ligne `En ce moment : …`. Réécris-le en entier à chaque point corrigé (`- [x]`). Ni chemin de la machine ni secret dedans ; le contrôle ne l'exige pas.
  - Corrige chaque point numéroté. Fais un commit par point ou par groupe cohérent, préfixé `[#{{numero}}]`, avec la ligne de co-auteur de l'étape « faire ».
  - Relance les tests que chaque correction touche, puis les contrôles que la consigne nomme pour tout le dépôt.
  - Ajoute à `{{dossier}}/rapport.md` une section « Corrections après relecture » : pour chaque point, fait ou non, avec le commit et le test, ou la raison si tu ne le fais pas.
  - Les remarques mineures sont à ta discrétion. Dis lesquelles tu as prises.

Les interdits restent ceux de l'étape « faire » : ni push, ni MR, ni appel à la forge, ni ce que la consigne interdit.

**Le résultat** :

```bash
bd update "$GC_BEAD_ID" --set-metadata 'gc.outcome=pass' --set-metadata 'tache.corrections=<nombre de points corrigés>'
bd close "$GC_BEAD_ID"
```
