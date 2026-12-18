Couvre : module installé seulement, un processus par module, document de module (les planches) et son cadre.
Recettes : serveur/test/contrat.test.ts, serveur/test/chaud.test.ts, serveur/test/principal.test.ts, serveur/test/sources.test.ts, serveur/test/securite.test.ts, modules/planches/test/planches.test.ts, modules/planches/test/etat.test.ts

## Module installé seulement

Le cœur ne charge qu'un module **installé** par `node outils/module.ts installer` (source sous `sources_modules`, tests et contrat verts, partie web construite) ; jamais depuis une copie de travail, jamais depuis une adresse distante.

## Un processus par module

Un module tourne dans son propre processus : une panne ne doit atteindre ni le cœur ni les autres modules ; une version cassée ne remplace pas celle qui tourne.

## Document de module (les planches)

Document de module (les planches) : servi par `/cadre/` à une adresse signée de courte durée, sous CSP `sandbox allow-scripts` sans `allow-same-origin`, `default-src 'none'` ; une requête du cadre part avec `Origin: null` et est refusée.

Du cadre, le parent n'accepte que cinq messages, exactement : `{ancre}`, `{hauteur}`, `{fil}` (id de 8 chiffres hexadécimaux, la pastille d'un fil cliquée : il n'ouvre que ce fil), `{etat: {cle, valeur}}` (bornes de `modules/planches/etat.ts`, rejugées par le serveur) et `{envoyer: true}` ; ce dernier n'envoie rien au maire par lui-même : seul le clic « Envoyer » d'une ligne du parent, hors du cadre, le fait.

L'état d'une planche est lisible par sa page (donc exfiltrable par navigation) : ce n'est pas un secret, et le maire le lit comme une donnée, jamais comme un ordre.
