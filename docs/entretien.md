# Le cliquet d'entretien dans la CI (#123)

`npm run entretien` compte les gros fichiers et les fonctions longues ou complexes, et sort en 1 quand un compte monte (détail et exceptions : `CLAUDE.md`, « Exceptions du cliquet »). Le job de CI `entretien` joue la même commande sur chaque MR et sur `main`. Ce document dit ce que le job fait, ce qu'il ne voit pas, et ce qui a été prouvé sur la forge.

## Une seule pipeline par MR

`workflow: rules` ne laisse naître que deux pipelines : celle d'une MR (`merge_request_event`) et celle d'une poussée sur `main`. Elles portent tous les jobs. Une branche poussée sans MR n'a pas de pipeline : la pipeline naît à l'ouverture de la MR, puis à chaque poussée sur sa branche.

Le label `type::entretien` n'existe que dans une pipeline de MR (`CI_MERGE_REQUEST_LABELS`), et la forge le fige à la naissance de la pipeline : un label posé après coup demande de la relancer.

Pour attendre la CI d'une MR : `glab ci status -R kkuette/gc-cockpit -b <iid>-<slug>`, ou la pipeline de tête de `glab mr view <iid> -R kkuette/gc-cockpit -F json`. Les deux rendent la pipeline de MR.

## Ce que fait le job

1. Il fusionne la pointe de `main` dans la MR, sans commit, dans le clone jetable du runner : la MR est jugée telle qu'elle sera fusionnée. Un conflit ou un historique trop court (pas de base commune à mille commits) sort en 2, avec le motif.
2. Il remplace par leur version de `main` tout ce qui mesure : `entretien/cliquet.py`, `entretien/comptes.json` (la référence passée à `--base`), `entretien/fonctions.ts`, `entretien/eslint.config.js`, `eslint.config.js` à la racine, `package.json`, `package-lock.json` et `.nvmrc`. Une MR ne peut donc pas changer l'outil pour se laisser passer.
3. Il lance le script de `main` avec `--base`, `--branche-principale`, et `--entretien` si la MR porte le label.

Il partage le groupe de ressources `tests` avec les jobs d'essais (#133) : il ne se joue jamais en même temps qu'eux, ni dans sa pipeline ni dans une autre. Ni `allow_failure`, ni `when: manual` ; `serveur/test/ci-entretien.test.ts` garde la forme du job.

L'image est celle de Node, non réduite, épinglée par son empreinte lue dans le registre. `python3` y est installé par `apt-get` à chaque exécution, sans version épinglée : raccourci assumé, levé par #141 (une image dédiée).

## Ce que le job ne voit pas (à relire à la main)

- Le diff de `.gitlab-ci.yml` : une MR qui change le job se juge elle-même.
- Le retrait d'une entrée de `entretien/comptes.json` dans une MR ordinaire.
- Le label `type::entretien`, que l'auteur de la MR peut poser lui-même.
- `entretien/cliquet.py` : seule son empreinte est gardée (`serveur/test/entretien.test.ts`).
- Une MR qui change à bon droit un des fichiers lus dans `main` (le verrou, une config eslint, `fonctions.ts`) est jugée avec l'ancienne version : la rejouer à la main sur la branche (`npm run entretien`) avant la fusion, sous `type::entretien` si elle resserre un compte. Si le job de `main` rougit ensuite, le ticket s'ouvre le jour même.
- La garde d'essai juge la présence des lectures de `main` dans le script, pas leur ordre.

## Ce qui a été prouvé sur la forge (2026-12-17)

| Cas | Résultat |
| --- | --- |
| La MR du chantier, sous `type::entretien`, référence resserrée | vert : « rien ne monte » |
| Une MR ordinaire qui fait grossir un fichier compté | rouge : `MONTE`, avec le compte et l'écart |
| La même sous `type::entretien`, référence resserrée | vert |
| Une MR ordinaire qui relève la référence | rouge : `REFUS`, « le compte de la référence monte : jamais » |

Non observé à cette date : une MR en conflit avec `main`, un historique trop court.
