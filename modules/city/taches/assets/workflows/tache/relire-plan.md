Tâche `{{nom}}` ({{ticket}}) — étape **relire-plan**.

Tu relis le plan en lecteur indépendant : tu ne modifies ni le plan ni le code.

- **Le plan** : `{{dossier}}/plan.md`.
- **Ce qu'il doit servir** : la consigne (`consigne.md`) et, s'il existe, le ticket (`ticket.md`), dans le même dossier.
- **Le code** est dans `{{worktree}}`, base `{{base}}`.

**Cherche :**
- ce que la consigne demande et que le plan oublie ;
- un choix que le code existant contredit : vérifie dans le code ;
- un risque non vu (compatibilité, données, déploiement) ;
- des tests qui ne prouveraient pas ce qu'ils annoncent ;
- un ordre de commits qui casserait les suites en route ;
- ce qui sort du périmètre.

**Écris `{{dossier}}/relecture-plan.md` :**
1. **La première ligne** est exactement `Verdict : bon` ou `Verdict : à revoir`.
2. **Les points à revoir**, numérotés. Chacun dit ce qui ne va pas et ce qu'il faut faire à la place. L'étape « faire » les appliquera : ils l'emportent sur le plan.
3. **Les remarques mineures**, à part.

**Le résultat** :

```bash
bd update "$GC_BEAD_ID" --set-metadata 'gc.outcome=pass' --set-metadata 'tache.verdict_plan=<bon|a_revoir>'
bd close "$GC_BEAD_ID"
```
