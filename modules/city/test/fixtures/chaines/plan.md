# Plan : module factice

## Summary

Texte quelconque.

## Proposed Implementation

### WI-1 — Premier lot

Contenu.

### WI-2 — Second lot

Contenu.

### Hypothèses

- **H-1 — Mécanisme.** Le manifeste nomme l'onglet visé. Une surcharge n'est pas prévue.
- **H-2 — État lu côté page.** La page lit un sujet publié, sans dépendre d'un module. Si le sujet manque, les références s'affichent sans lien.
- **H-3 — Heures.** Les heures viennent des événements d'étape.
- **H-4 — Visibilité.** Une chaîne reste visible jusqu'à la fin de sa racine. Si la racine tarde à se fermer, la chaîne reste affichée.

### Risques

- **R-1 — Format.** Relevé sur une version, lecture défensive.

## Questions restantes

- **OQ-001** (où vit la vue) : mécanisme générique, en WI-1.
- **OQ-002** (seuil) : 20 min, configurable, en WI-2.
- H-2 et H-4 sont à confirmer avant WI-2.
- H-1 et H-3 sont tranchées.
