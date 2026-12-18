Couvre : pièces jointes d'un maire en pod (clé pieces, dossier partagé, liaison au maire, risque résiduel).
Recettes : modules/maire/test/pieces-cle.test.ts, modules/maire/test/pieces-partage.test.ts, modules/maire/test/pieces-partage-gardes.test.ts, modules/maire/test/pieces-purge.test.ts, modules/maire/test/pieces-page.test.ts, modules/maire/test/reference-114.test.ts, serveur/test/securite-pieces-partagees.test.ts, serveur/test/maire-schemas.test.ts, serveur/test/deploiement.test.ts

## Pièces jointes d'un maire en pod

### Clé `pieces` et refus d'un maire à `acces` sans clé

**Pièces jointes d'un maire en pod (#114, `maire` 0.21.3), clé `pieces` par maire, absente par défaut** : `pieces: { dossier, chez_le_maire, lecture? }`, **config de l'instance seulement** (`lirePieces`, comme `lireAcces` : refus au chargement qui nomme la clé et le maire ou le nom de champ attendu, **jamais la valeur** ; chemins absolus, sans `..`, sans caractère de contrôle ni de mise en forme), jamais dans `DEFAUTS`, jamais dans un exemple de `deploiement/`, jamais posée par la page, un message ou une commande.

**Un maire à `acces` sans clé est refusé** par un texte fermé (`PIECES_SANS_PARTAGE`, 503, ni maire ni clé ni chemin) à `piece_debut` **et** à `envoyer`, **avant tout appel** à la ville ou à tmux (le crochet `avant` de `avecMaire` passe avant `tenir` et `attendreSession`) ; rien n'est écrit ni compté.

### Dossier partagé et pièce liée à son maire

**Dossier partagé** : la racine n'est **jamais créée ni « chmodée »** (elle existe, ou la pièce est refusée, sans repli vers `<état>/pieces`) ; `pieces/` et le jour sont créés un niveau à la fois et **aucun lien n'est suivi** (`lstat` des dossiers, `O_NOFOLLOW` à l'ouverture, fichier ordinaire vérifié sur le descripteur, écriture, lecture et purge) ; le bit **setgid est gardé** ; droits **700/600** ou **750/640** (`lecture: "groupe"`), **jamais « autres »**, posés par le module et non par l'`umask`.

**Une pièce est liée à son maire** (jugée sur tout le lot avant de réserver quoi que ce soit ; l'identifiant d'un autre maire donne la même 404 qu'un identifiant inconnu) ; deux maires, deux dossiers, jamais égaux ni imbriqués, ni confondus avec `<état>/pieces` (refus au chargement) ; les chemins de la clé n'entrent jamais dans le texte « en ce moment », le journal, un refus, une réponse ni une adresse, seul `chez_le_maire` est dans le message remis.

Les champs `maire` de `piece_debut` et `piece_adresse` sont facultatifs et additifs (`piece_morceau`, `piece_fin`, `piece_annuler` n'en ont pas) ; **sans clé ni `acces`, tout est à l'octet** (références `reference-93`, `reference-94`, `reference-101` sans exception ajoutée, `reference-114` pour le reste).

### Risque résiduel, non établi, non vu dans un navigateur, recettes

**Risque résiduel nommé (R-1)** : Node n'a pas `openat`, un écrivain du volume pourrait poser un lien entre le contrôle d'un dossier et l'ouverture d'un fichier ; **le montage `readOnly` du volume côté maire est la seule fermeture** (guide §10.7, V35 le contrôle, N28 dit ce qui ne se voit qu'en cluster) : ne jamais le décrire comme optionnel. **Non établi sans cluster** : V35 (le maire lit la pièce par le chemin de son message), le `ro`, l'héritage de `fsGroup` et du setgid, `chmod` sur NFS.

**Non vu dans un navigateur** : le refus affiché dans la zone d'erreur de la saisie et la bulle d'un maire explicite. Ne pas mémoriser le refus côté page (un dossier configuré puis un module relancé doit être pris en compte sans recharger).

Recettes : `modules/maire/test/pieces-cle.test.ts`, `pieces-partage.test.ts`, `pieces-partage-gardes.test.ts`, `pieces-purge.test.ts`, `pieces-page.test.ts`, `reference-114.test.ts`, `serveur/test/securite-pieces-partagees.test.ts` (hors de `securite.test.ts`), `serveur/test/maire-schemas.test.ts`, `serveur/test/deploiement.test.ts` (bloc « clé `pieces` (#114) : ni défaut ni exemple »).
