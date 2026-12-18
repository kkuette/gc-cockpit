Couvre : garde des modules isolés, jobs d'image, recettes de sécurité.
Recettes : serveur/test/garde-des-modules.test.ts, serveur/test/preuves-des-modules.test.ts, serveur/test/ci-image.test.ts, serveur/test/securite.test.ts, serveur/test/securite-liaison.test.ts

## Garde des modules isolés

**La garde des modules isolés n'est plus jouée par `npm test`** (reprise de #118, R-1) : `serveur/test/modules-isoles*.garde.ts` (hors du motif `*.test.ts`) rejouent les essais de chaque module dans une copie du module seul (plus de 2 Gio, plusieurs minutes).

Elle se joue par `npm run test:modules-isoles` (`--test-concurrency=1` : un fichier à la fois, `--test-timeout=120000` par fichier, jamais `--test-force-exit`), et la CI la joue dans **un job à part, `modules-isoles`** (stage `verifier`, ni manuel, ni `allow_failure`, borne de 10 minutes pour 192 s mesurées au pipeline 7246 ; `needs: [tests]` : elle part après les essais ordinaires, jamais avec eux), qu'une fusion exige vert.

`npm test` seul, l'installeur hors conteneur (`outils/instance.ts`) et la construction de l'image ne la paient plus : `installerModule` rejoue les mêmes essais dans la même copie. Avant de pousser un changement qui touche un module ou le chargement des essais, la jouer quand le poste le permet (**jamais dans le pod**, 2 Gio et 2 cœurs) ;

`npm test` joue sa structure (`serveur/test/garde-des-modules.test.ts` : un fichier de garde que la commande ne joue pas, un `modules-isoles*.test.ts` nommé comme un essai, une commande sans `--test-concurrency=1` ni borne, un job manuel, `allow_failure`, éteint par `rules` ou absent font échouer `npm test`) et `serveur/test/preuves-des-modules.test.ts` affirme que les fichiers du cœur lus sous saut existent.

## Jobs d'image

Le job `image-publiee` (kaniko, pousse `$CI_REGISTRY_IMAGE:<commit court>`) ne tourne que sur `main` protégée après la vérification ; `image-essai` (`--no-push`) dans la pipeline d'une MR qui touche l'image ; ni l'un ni l'autre n'a `allow_failure` ; `serveur/test/ci-image.test.ts` les garde, le reste au §11 de `docs/deploiement-k8s.md`.

## Recettes de sécurité

Les recettes de sécurité (`serveur/test/securite.test.ts`, `serveur/test/securite-liaison.test.ts` et tout `serveur/test/securite-*.test.ts` à venir) ne se suppriment pas et ne s'assouplissent pas : un refus qui passe à 200 est une régression. Tout changement de l'interface se vérifie aussi dans un navigateur, sur une instance d'essai (plus bas).
