Tâche `{{nom}}` ({{ticket}}) — étape **planifier**.

Tu écris le plan du travail, sans toucher au code : ni modification du dépôt, ni commit.

- **Le dossier** : `{{dossier}}`, avec la consigne (`consigne.md`) et, s'il y a lieu, le ticket (`ticket.md`) et les autres pièces que la consigne cite.
- **Le code** est dans `{{worktree}}`, sur la branche `{{branche}}`, partie de `{{base}}`. Lis ce qu'il faut pour fonder chaque choix sur l'existant.

**Écris `{{dossier}}/plan.md` :**
1. **L'approche retenue**, en quelques phrases. Donne aussi les variantes écartées, une ligne chacune, avec la raison.
2. **Les fichiers touchés**, avec pour chacun ce qui change.
3. **L'ordre des commits** : chacun doit laisser les suites vertes.
4. **Les tests** : les nouveaux, avec ce que chacun prouve, et les suites existantes à relancer.
5. **Les risques** : la compatibilité (données, services en place, autres lecteurs), le déploiement, et ce qui pourrait casser ailleurs.
6. **Hors périmètre** : ce que le plan ne fait pas, et pourquoi.

Reste dans le périmètre de la consigne. Une question qu'elle ne tranche pas va dans le plan, avec ta proposition par défaut.

**Le résultat** :

```bash
bd update "$GC_BEAD_ID" --set-metadata 'gc.outcome=pass' --set-metadata 'tache.plan={{dossier}}/plan.md'
bd close "$GC_BEAD_ID"
```
