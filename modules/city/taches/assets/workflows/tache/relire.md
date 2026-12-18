Tâche `{{nom}}` ({{ticket}}) — étape **relire**.

Tu relis le travail de l'étape précédente, en lecteur indépendant : tu ne modifies aucun fichier du dépôt et tu ne fais aucun commit.

- **Le dossier** : `{{dossier}}`, avec la consigne (`consigne.md`), le ticket (`ticket.md`, s'il existe) et le rapport du travail (`rapport.md`).
- **Le travail** : `git -C {{worktree}} log --oneline {{base}}..{{branche}}`, puis le diff `{{base}}..{{branche}}`.

**Cherche :**
- ce que la consigne demandait et qui manque ;
- les erreurs : les bugs, les cas limites oubliés, la compatibilité (données, services en place, autres lecteurs) ;
- les tests absents, faibles, ou qui ne prouvent pas ce qu'ils annoncent ;
- ce qui sort du périmètre : ce que la consigne réserve ou interdit, un document changé sans accord ;
- les affirmations du rapport, fausses ou non vérifiées : vérifie les plus importantes dans le code.

Tu peux relancer des tests ciblés pour vérifier un doute. Dis lesquels, et ce qu'ils donnent. Relance toujours les contrôles que la consigne nomme pour tout le dépôt : ce sont eux que la CI rejouera.

**Écris `{{dossier}}/relecture.md` :**
1. **La première ligne** est exactement `Verdict : bon` ou `Verdict : à corriger`.
2. **Les points à corriger**, numérotés. Chacun donne `fichier:ligne`, ce qui ne va pas et ce qu'il faut faire.
3. **Les remarques mineures**, à part, sans effet sur le verdict.

« À corriger » ne vaut que pour un défaut réel, jamais pour une préférence de style.

**Le résultat** :

```bash
bd update "$GC_BEAD_ID" --set-metadata 'gc.outcome=pass' --set-metadata 'tache.verdict=<bon|a_corriger>' --set-metadata 'tache.relecture={{dossier}}/relecture.md'
bd close "$GC_BEAD_ID"
```
