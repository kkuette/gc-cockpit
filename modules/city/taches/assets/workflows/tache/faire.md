Tâche `{{nom}}` ({{ticket}}) — étape **faire**.

Ce bead n'est pas un item de convoy : n'applique pas la procédure d'implémentation habituelle du pack. Exécute ce texte.

- **Le dossier** : `{{dossier}}`. Il contient la consigne (`consigne.md`) et, s'il y a lieu, le ticket (`ticket.md`) et les autres pièces que la consigne cite.
- **Le worktree** : `{{worktree}}`, sur la branche `{{branche}}`, partie de `{{base}}`. Travaille là : `cd {{worktree}}`.

1. **Lis `consigne.md` et suis-la entièrement.** Elle porte les règles du travail : le périmètre, ce qui ne bouge pas, les tests et les contrôles avant et après, les commits et le rapport.
2. **Si `plan.md` existe** dans le dossier, suis ce plan. Si `relecture-plan.md` existe aussi, ses points « à revoir » l'emportent sur le plan.
3. **Tiens `{{dossier}}/avancement.md`**, que le cockpit lit pendant que tu travailles.
   - Une ligne par point de la consigne (« Ce que tu fais »), `- [ ]` puis `- [x]` une fois le point fait, et une dernière ligne `En ce moment : …` qui dit en une phrase ce que tu fais.
   - Écris-le dès que tu as lu la consigne, puis réécris-le en entier à chaque point terminé ou changé. Ni chemin de la machine ni secret dedans.
   - Le contrôle de l'étape ne l'exige pas : sans fichier, le cockpit ne montre pas de barre, rien d'autre ne change.

   ```
   - [x] Lire la consigne et le plan
   - [ ] Écrire la lecture du journal
   - [ ] Les tests
   En ce moment : j'écris la lecture du journal.
   ```
4. **Les commits**, sur `{{branche}}` dans le worktree, sont préfixés `[#{{numero}}]`. Termine chaque message par la ligne de co-auteur que donne la consigne, ou à défaut par celle de ton modèle.
5. **Le rapport** va dans `{{dossier}}/rapport.md`, comme la consigne le demande.
6. **Interdits** : aucun push, aucune MR, aucun appel à la forge, et rien de ce que la consigne interdit en plus. Le maire reprend la branche.

**Le résultat.** Une fois le rapport écrit :

```bash
bd update "$GC_BEAD_ID" --set-metadata 'gc.outcome=pass' --set-metadata 'tache.rapport={{dossier}}/rapport.md'
bd close "$GC_BEAD_ID"
```

Si le travail est impossible (base introuvable, worktree cassé, consigne contradictoire), écris pourquoi dans le rapport. Pose ensuite `gc.outcome=fail` avec un `gc.failure_class` court, puis ferme le bead.
