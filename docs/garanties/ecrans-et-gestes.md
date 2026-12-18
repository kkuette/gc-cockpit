Couvre : écrans de commande et barre de gestes.
Recettes : modules/maire/test/gestes.test.ts, modules/maire/test/ecran.test.ts, modules/maire/test/page-touches.test.ts, serveur/test/securite-gestes.test.ts, serveur/test/securite-liaison.test.ts

## Écrans de commande et barre de gestes

### Écrans

**Écrans de commande et barre de gestes (#110, `maire` 0.19.0)**. *Écrans* : la vue du terminal (#74) s'ouvre sur tout écran de commande, plus seulement sur un pied d'aide reconnu. `ecranCommande(ecran)` rend `'reconnue'` (pied `RE_PIED` dans les 4 dernières lignes utiles), `'inconnue'` ou `null` (saisie normale = deux filets `───` à l'écran, invite, enquête, « esc to interrupt » : un doute vaut non).

Une forme reconnue s'ouvre après la double capture d'accord (`confirmeMs`), une forme **inconnue** doit tenir `STABLE_MS` (2 s) ; la vue se ferme dès qu'une capture juge `null`. La vue ouverte porte `forme` (mot fermé). Les touches nommées de `touches` marchent sur les deux formes, **le texte seulement sur la reconnue** (un écran inconnu peut être une autorisation de forme nouvelle ou un shell) ; la page grise le champ texte sur `forme: 'inconnue'`.

### Gestes

*Gestes* : trois boutons et eux seuls, dans l'ordre « Interrompre », « Passer en tâche de fond », « Revenir en arrière » (`web/gestes.tsx`), rendus dès qu'un maire est choisi, **inactifs et non cachés** quand le serveur ne les offre pas ; le serveur publie `gestes` (noms possibles, d'après la capture du guet, aucune capture de plus) dans `maire.etat`, **champ omis quand la liste est vide** (`VERSION_PROTOCOLE` et `VERSION_CONTRAT` ne bougent pas ; un serveur d'avant = trois boutons inactifs).

`fond` et `retour` passent par la commande `geste` (`{nom: 'fond' | 'retour', maire?}`, schéma fermé) ; « Interrompre » garde sa commande et sa confirmation à deux clics. Chaque geste est rejugé par `refusGeste` sur une capture de contrôle juste avant de taper (409 par un texte fermé qui ne cite ni écran ni valeur reçue) ; journal `geste : fond` / `geste : retour`, rien sur un refus. `C-b` n'entre ni dans `TOUCHES` ni dans `TOUCHES_LIAISON` ; `LIGNE_RETOUR` ne se range dans aucun gabarit de la liaison.

La page ne pose **aucun** écouteur de touche pour la barre : le seul écouteur global de `web/` est celui du menu « + » (liste nommée gardée par `modules/maire/test/page-touches.test.ts`) ; le `<pre>` de la vue n'agit que s'il a lui-même le focus, jamais sur une combinaison Ctrl/Alt/Méta, et ignore une touche tenue (`e.repeat`).

### Non établi et recettes

**Non établi** : l'arrêt réel d'une tâche de fond (issue BR-19 : la forme des lignes et de la vue de détail de `/tasks` n'est pas relevée ; « Demander l'arrêt » reste) ; `RE_FOND` (forme de l'indication de mise en fond **déduite du code embarqué, non relevée à l'écran** : un écart ne peut que laisser le bouton inactif) ; `ESPACE_RETOUR` (0,2 s, **non établi côté programme** : un écart donne deux Échap isolés sur saisie vide, sans effet).

Effet de la règle des deux Échap : deux clics rapides sur le bouton « Échap » de la vue n'envoient qu'un Échap (le second rend un refus affiché). Recettes : `modules/maire/test/gestes.test.ts`, `ecran.test.ts`, `page-touches.test.ts`, `serveur/test/securite-gestes.test.ts` (hors de `securite.test.ts`, proche de la borne de 120 s), `securite-liaison.test.ts` (R-L1) ; références `reference-93` (`sansGestes`) et `reference-101` (`sansBarre`), JSON non régénérés.
