Couvre : mode appel (clé voix, marque, étape 1, micro étape 2, jamais hors de l'appareil, en-têtes, risques).
Recettes : serveur/test/securite-appel-vocal.test.ts, serveur/test/securite-appel-distantes.test.ts, serveur/test/securite-micro.test.ts, modules/maire/test/appel-cle.test.ts, modules/maire/test/appel-garde.test.ts, modules/maire/test/appel-marque.test.ts, modules/maire/test/appel-envoi.test.ts, modules/maire/test/appel-etat.test.ts, modules/maire/test/appel-page.test.ts, modules/maire/test/micro-cle.test.ts, modules/maire/test/micro-garde.test.ts, modules/maire/test/micro-etat.test.ts, modules/maire/test/micro-page.test.ts, modules/maire/test/micro-sorties.test.ts, modules/maire/test/fin-de-tour.test.ts, modules/maire/test/voix-lecteur.test.ts, modules/maire/test/voix-nettoyage.test.ts, modules/maire/test/voix-parole.test.ts, modules/maire/test/voix-separation.test.ts

## Mode appel

### Clé `voix` et configuration

**Mode appel (#121 étapes 1 et 2, `maire` 0.24.0), clé `voix` par maire, absente par défaut ; guide complet : `docs/mode-appel.md`** : `voix: { gabarit, distantes?, micro? }`, **config de l'instance seulement** (`lireVoix`, `voix-cle.ts` : refus au chargement qui nomme la clé et le maire, **jamais la valeur** ;

`gabarit` = chemin absolu **vu du maire** de 300 caractères au plus (`MAX_GABARIT`), sans `..`, sans caractère de contrôle, de mise en forme ou de combinaison, sans saut de ligne, sans caractère hors du plan multilingue de base, sans crochet), jamais dans `DEFAUTS`, jamais dans un exemple de `deploiement/` (seul le gabarit, `deploiement/gabarit-vocal.exemple.md`, est livré), jamais posée par la page, un message ou une commande. Le cockpit ne lit pas le gabarit : il cite le chemin.

### Éteinte, marque et journal

**Éteinte** : `envoyer` avec `vocal: true` = **403** à texte fermé (`APPEL_ETEINT`) **avant tout appel à la ville** (`garderAppel`, crochet `avant` de `avecMaire`, avant `tenir` et `attendreSession`), ni `appel_permis` ni bouton ; sans `vocal`, `envoyer` ne change pas. **La marque est posée par le serveur** (`MARQUE_APPEL`, constante, seul le chemin varie) ;

un texte qui commence comme elle (`imiteMarque`) est refusé 400, avec ou sans `vocal`, aussi par `modifier` et les relais des planches et des questions, **jamais retiré en silence** ; planches, questions, chaînes et message d'office de la relance ne posent jamais `vocal` ; `/` et `!` partent sans marque, pièces avec `vocal` : 400 ; marque retirée aux seules sorties (`demarquer`). **Chemin : pas un secret** : la vue du terminal du maire le montre telle quelle (E-16b) et le maire peut le citer.

**Piège** : la marque (76 caractères + le chemin) compte dans les 800 de la voie tmux (#109) ; au-delà, repli sur Gas City avant toute frappe. Journal : trois lignes `appel : refusé (…)`, le mot `vocal` dans `envoi :`, jamais le texte ni le chemin.

### Étape 1 (page)

**Étape 1 (page)** : bouton d'onde dans l'onglet Maire seulement, voix française **locale** par défaut (`distantes: true` : toute voix française, la page le dit), ce qui est entre `<ecran>` et `</ecran>` s'affiche sans être prononcé (éviter le mot `ecran` dans les noms nouveaux), mesure **en mémoire de la page, rien n'en part**.

### Étape 2, micro

**Étape 2, micro (#135)** : sous-clé `voix.micro` (`true` ou `{ fin_tour_ms }`, entier de 500 à 5 000, défaut 1 500, hors bornes refusé ; `regles-micro.ts` ; exige `gabarit`) ; vue : `appel_micro`, **omis clé absente** (vue, trames et page identiques à l'octet à 0.23.2).

### Jamais hors de l'appareil

**Jamais hors de l'appareil** : la reconnaissance ne démarre que si, dans cet ordre, le constructeur existe, `processLocally` est sur son **prototype**, `available` existe et répond `available` sous une borne ; alors `processLocally = true` (littéral) puis `start()`. Un navigateur qui ignore `processLocally` accepte l'affectation et enverrait le son chez son éditeur : poser la propriété ne prouve rien ; dans le doute on n'écoute pas, **aucun repli, même après une erreur réseau**.

Un seul endroit (`garder`), **un seul fichier** nomme l'interface du navigateur (`reconnaissance-navigateur.ts`), un seul `demarrer(` (`micro-etat.ts`).

### La page ne capte pas le son et le texte reconnu

**La page ne capte pas le son** (ni `getUserMedia` ni flux audio : pas de chevron). Le texte reconnu **n'a aucun privilège** : il part par `envoyer` avec `vocal`, mêmes gardes ; hors mode appel il ne part **jamais d'office** (dictée : ajout au champ) ; un tour, un envoi, jamais de blancs ; devant question, invite, approbation, dialogue, téléversement ou commande il revient au champ.

L'écoute se suspend pendant la voix et s'arrête, tour jeté, à la fermeture de l'appel, au changement de maire, au démontage, page cachée ou réglage retiré (elle ne reprend pas seule).

### En-têtes

**En-têtes** : `Permissions-Policy: microphone=(self), on-device-speech-recognition=(self)` sur toute réponse admise, la valeur de refus `microphone=(), on-device-speech-recognition=()` sur toute réponse de `/cadre/` (aucun `allow` sur un `<iframe>`) ; `cspPage` et `cspCadre` **n'ont pas bougé d'un octet** ; E-29 fige la valeur exacte au lieu de l'absence (seule recette existante déplacée).

### Risque écrit, non fermé

**Risque écrit, NON fermé** : un message envoyé est un ordre ; une phrase mal reconnue ou la voix d'un tiers part comme un ordre à la fin du tour ; parades : affichage de ce qui est reconnu, bouton qui coupe l'écoute, arrêt page cachée.

### Non vu dans un navigateur et à vérifier en service

**Non vu dans un navigateur** (liste : guide §11) : tout le comportement réel du micro, de la reconnaissance et de l'en-tête ; **à vérifier en service** : que le texte reçu par Claude Code est identique à la ligne envoyée (R-3).

### Recettes

Recettes : `serveur/test/securite-appel-vocal.test.ts`, `securite-appel-distantes.test.ts`, `securite-micro.test.ts`, `modules/maire/test/{appel,micro,voix}-*.test.ts`, `fin-de-tour.test.ts` ; références `reference-93`, `-101`, `-114` non régénérées.
