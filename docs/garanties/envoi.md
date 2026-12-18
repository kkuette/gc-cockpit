Couvre : envoi par tmux d'abord (voie tmux, repli Gas City, clé envoi, positions, mesure) et réponse tapée à une question.
Recettes : modules/maire/test/envoi-tmux.test.ts, modules/maire/test/envoi-positions.test.ts, modules/maire/test/envoi-bulle.test.ts, modules/maire/test/acces.test.ts, modules/maire/test/reponse-debord.test.ts, serveur/test/securite-envoi-tmux.test.ts, serveur/test/securite-liaison.test.ts, serveur/test/securite-gestes.test.ts, serveur/test/securite-reponse.test.ts

## Envoi par tmux d'abord

### Chemin de la voie tmux

**Envoi par tmux d'abord (#109, `maire` 0.20.0)**.

Un message du champ de saisie avec `suivi` (ni pièce, ni `!`, ni `/`, une ligne de 800 caractères au plus, sans caractère de contrôle, de format ni de combinaison, ni caractère hors du plan multilingue de base, ni `#` ou `&` en tête, ni forme `[Pasted text #N…]`) part **par tmux d'abord** (`voieTmux`, `formeAdmise`, `livrerTmux`, `sequenceTmux`) : toutes les gardes d'aujourd'hui sont jugées (autorisation, dialogue, vue ouverte, écran de commande reconnu : **refus 409, jamais de repli**), puis `load-buffer` sur l'entrée standard d'un processus (tampon `cockpit-<pid>-<identité>-<n>`, jamais un texte en argument ni sur la liaison), `paste-buffer -p -d` vers la cible jugée (cible changée avant le collage : refus 409 `CIBLE_CHANGEE`, tampon supprimé), puis **vérification du collage à l'écran** (`reconnaitreCollage` : `vu | en cours | absent | autre | forme inconnue`, la zone entière doit égaler le texte, blancs retirés) dans `VERIF_MS` (3 s) ;

**Entrée n'est tapée que sur `vu`** ; l'issue est lue ensuite (`ISSUE_MS`, une seule relance d'Entrée à mi-délai, jamais un nouveau collage). **Repli sur Gas City seulement quand rien n'a été tapé** (`forme hors liste`, `terminal injoignable`, `écran inconnu`, `saisie occupée`, `session autre`, `load-buffer` en échec) : la région `avant frappe` / `après frappe` passe à `après frappe` dans l'instruction qui précède le lancement de `paste-buffer`, sans `await` entre les deux ;

**dès lors aucun repli, jamais deux `paste-buffer` ni un `submit`** : l'envoi aboutit, ou il échoue par un texte fermé qui dit où est le message (`COLLAGE_NON_VU` 502, `COLLAGE_AUTRE` 409, `COLLAGE_FORME` 409, `COLLAGE_INCERTAIN` 502, `RESTE_SAISIE` 502). Un collage non validé est **laissé tel quel dans la saisie, jamais retiré par des touches** (il peut porter le texte d'un autre émetteur) ; la saisie doit être vide avant le collage (sinon repli).

**Issue inconnue** (capture illisible après Entrée) : rien dans `livraisons`, le texte n'est pas rendu au brouillon, `noter` est appelé, le `suivi` reste refusé (409 « cet envoi est déjà parti »).

### Clé `envoi` et ce qui change sous le défaut

**Clé `envoi`** par maire (`"tmux"` par défaut, `"gascity"` pour revenir à Gas City d'abord sans redéployer ;

`lireEnvoi`, config de l'instance seulement, jamais dans `DEFAUTS`, valeur fautive refusée au chargement par un texte qui nomme la clé et pas la valeur) : sous `gascity` le chemin d'avant, à l'octet, une seule exception nommée : la vérification du collage et la suppression du tampon de `taper` (voie de secours, enquête, superviseur arrêté), décidées pour les deux valeurs (#78, point 2 : un collage vide passé pour un succès devient un refus 502).

**Ce qui change sous le défaut** : un texte hors forme (plusieurs lignes, plus de 800 caractères) envoyé depuis le champ avec `suivi` est refusé devant un dialogue ou un écran de commande (409) alors qu'il partait chez Gas City ; les planches, questions, chaînes (sans `suivi`), pièces, `!`, `/` et la file du panneau gardent leur voie.

### Positions et gestes de la bulle

**Positions** : `maire.etat` gagne `positions` (`[{id, ou, element?}]`, **champ omis quand vide**, ni texte, ni longueur, ni écran), `ou` ∈ `collé | en file | pris | issue inconnue`, déduit de la file de Claude Code rejouée (`file.ts`) : `en file` seulement s'il y a **un seul** candidat de même texte, sinon rien ; `pris` est une inférence, jamais vue à l'écran.

La bulle du message porte les gestes qui existent déjà : « Reprendre » (`annuler_claude`) et « Modifier » (`modifier_claude`) tant que le serveur la dit `en file` avec un `element`, « Interrompre » (`interrompre`, même confirmation en deux temps que la barre, il interrompt **le tour du maire**, pas « le message ») une fois `pris` ; aucune commande nouvelle, aucune touche nouvelle (`Up`, `C-u`, `BSpace`, `Escape` seulement), aucun raccourci. `VERSION_CONTRAT` et `VERSION_PROTOCOLE` ne bougent pas.

### Mesure

**Mesure** (#106 étendue, `RE_LIGNE_MESURE_109` dans `test/reference-93.ts`) : `tmux <N> ms · collage <N> ms · <verdict>`, `repli gc (<raison>)`, issues `refusé : dialogue | cible changée | collage non vu | collage autre | forme inconnue`, `échec : collage incertain | resté dans la saisie`, `issue inconnue` ; jamais de texte, de longueur, d'écran ni de session.

### Risque résiduel

**Risque résiduel, écrit et non fermable** : Gas City efface la saisie (`C-u C-k`) avant de coller et colle sous son propre verrou, que le cockpit ne peut pas prendre.

Entre la capture qui dit `vu` et Entrée s'écoule au moins un aller-retour tmux (mesuré par `collage <N> ms`) : un collage d'un autre émetteur dans cet intervalle ferait valider deux textes ensemble, un effacement par un autre émetteur ferait lire une saisie vide comme « livré » (la bulle dit alors « reçu ✓ » pour un message perdu : la lecture d'aujourd'hui dans `taper`, devenue principale).

### Non établi et non vu dans un navigateur

**Non établi** : la forme à l'écran de l'étiquette de collage (jamais reconnue : refus), la largeur des caractères hors plan de base (exclus de la voie), la fréquence du texte grisé dans une saisie vide (repli sûr `saisie occupée`), le seuil de 800 et la règle des invisibles (relevés dans le code embarqué de 2.1.322, **sans exécution**), la durée d'un `submit` en service et le gain réel (à mesurer sur le poste, jamais dans le pod).

« Non vu dans un navigateur » : l'état local de désactivation des boutons de la bulle, le focus après « Modifier », la confirmation d'« Interrompre ».

### Recettes

Recettes : `modules/maire/test/envoi-tmux.test.ts`, `envoi-positions.test.ts`, `envoi-bulle.test.ts`, `acces.test.ts`, `serveur/test/securite-envoi-tmux.test.ts` (hors de `securite.test.ts`, proche de la borne de 120 s), `securite-liaison.test.ts` (e), `securite-gestes.test.ts` (R-G11 à R-G13) ; références : `reference-93` rejouée sous les deux clés et `sansEnvoiTmux` (`plusieurs.test.ts`), JSON non régénérés.

## Réponse tapée à une question

### Voie d'avant et lecture ajoutée

**Réponse tapée à une question (#115, `maire` 0.20.1)**. `repondreSous` garde sa voie d'avant : capture `capture-pane -p -J`, `dialogueOuvert` (« Enter to select » et les 40 premiers caractères de la première question) ; début visible sans pied : refus tout de suite, **sans lecture de plus**.

**Ajouté** : quand le début de la première question n'est pas dans l'écran visible (dialogue plus haut que le terminal, 80 × 24 par défaut), **une** lecture de plus, la ligne composée du guet (`argsCaptureLarge`, gabarit déjà fermé de `ligneLiaison`, aucun gabarit ajouté, 120 lignes d'historique), jugée par `reconnaitreDialogue` : `reconnu` seulement si, **ensemble**, le pied « Enter to select » est dans la partie **visible**, aucune invite d'autorisation n'y est, l'écran n'est pas celui de la revue, une marque distinctive de la première question (12 caractères au moins, absente des textes des autres volets) est visible sans marque d'un autre volet, et le début de la question est dans la lecture entière ;

question et cible sont rejugées après la lecture, avant toute touche. **Le pied et les marques ne comptent que dans la partie visible : l'historique ne reconnaît jamais seul.** Autre volet ou écran de revue : refus 409 `DIALOGUE_AUTRE_VOLET`, **sans reprise** (aucune touche de retour) ; tout le reste : 409 `DIALOGUE_INTROUVABLE` ; un doute refuse, un échec de lecture n'est jamais une reconnaissance. Touches (`touchesReponse`), attente écran par écran, écran de revue, fermeture vérifiée et 502 **inchangés** ;

aucune touche ajoutée ; refus fermés, sans texte d'écran, de question, d'option ni de session, rien de nouveau dans le journal.

### Non établi, risque résiduel et recettes

`VERSION_CONTRAT` et `VERSION_PROTOCOLE` ne bougent pas, la page non plus (elle affiche le texte du serveur tel quel). **Non établi** (à relever sur le poste, jamais dans un pod) : la forme du redessin réel de Claude Code pour un dialogue plus haut que l'écran (haut poussé dans l'historique, copies multiples, bas coupé) ; qu'un chiffre tapé atteigne la bonne option dans un dialogue qui déborde (une mauvaise option peut être soumise : l'écran de revue n'est pas relu, comportement d'avant) ;

l'effet d'une taille de terminal. **Risque résiduel, écrit** : un autre dialogue qui porterait à la fois le début de cette question dans l'historique et une marque de ses options dans la partie visible (un résumé « réponse donnée » au-dessus d'un autre sélecteur, pendant que le module tient la question pour ouverte) ; la nouvelle voie ne l'élargit qu'aux écrans dont le début est sorti de l'écran. Une question sans libellé ni description de 12 caractères au moins n'a pas de marque : refus.

Taille du terminal des maires : réglage de la ville, guide §10.1. Recettes : `modules/maire/test/reponse-debord.test.ts`, `serveur/test/securite-reponse.test.ts` (hors de `securite.test.ts`) ; `securite.test.ts` et `securite-liaison.test.ts` non modifiés.
