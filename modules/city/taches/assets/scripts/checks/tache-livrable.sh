#!/usr/bin/env bash
# Contrôle des étapes des formules `tache`, `tache-relue` et `tache-planifiee` (module city du cockpit). Chaque étape
# doit laisser son livrable dans le dossier de la tâche (gc.var.dossier) ; sans lui, gc relance l'étape.
# Sortie 0 si le livrable est là, 1 sinon (le message dit lequel). Demande `bd` et `jq`.
set -euo pipefail
ID="${GC_BEAD_ID:-}"
[ -n "$ID" ] || { echo "tache : GC_BEAD_ID manque" >&2; exit 1; }
J="$(bd show "$ID" --json 2>/dev/null || true)"
val() { printf '%s\n' "$J" | jq -r --arg k "$1" '(if type == "array" then (.[0] // {}) else . end) | .metadata[$k] // empty' 2>/dev/null; }
D="$(val gc.var.dossier)"
if [ -z "$D" ]; then  # les variables peuvent ne vivre que sur la racine du workflow
  R="$(val gc.root_bead_id)"; [ -n "$R" ] && J="$(bd show "$R" --json 2>/dev/null || true)" && D="$(val gc.var.dossier)"
  J="$(bd show "$ID" --json 2>/dev/null || true)"
fi
ETAPE="$(val gc.step_id)"; [ -n "$ETAPE" ] || ETAPE="$(val gc.step_ref)"
[ -n "$D" ] && [ -d "$D" ] || { echo "tache : dossier introuvable ($D)" >&2; exit 1; }
non_vide() { [ -s "$D/$1" ] || { echo "tache : $1 manque ou est vide dans $D" >&2; exit 1; }; }
# la première ligne « Verdict » des cinq premières non vides ; espaces insécables, gras et titre tolérés
# (« # Relecture » puis « **Verdict : à corriger** » passe). Pas de lecteur qui ferme tôt derrière un écrivain : sous
# pipefail, le SIGPIPE (141) de l'écrivain faisait échouer le contrôle selon la course (vu sous C.UTF-8).
verdict() {
  local l
  l=$(awk 'NF && n++ < 5' "$D/$1" | sed -e 's/\xc2\xa0/ /g' -e 's/\xe2\x80\xaf/ /g' -e 's/[*#_]//g' | grep -i "^ *Verdict" || true)
  printf '%s\n' "${l%%$'\n'*}" | grep -qiE "^ *Verdict *: *($2)[ .]*$" ||
    { echo "tache : aucune ligne « Verdict : $2 » en tête de $1" >&2; exit 1; }
}
case "$ETAPE" in
  *relire-plan*) non_vide relecture-plan.md; verdict relecture-plan.md "bon|à revoir" ;;
  *planifier*) non_vide plan.md ;;
  *corriger*) non_vide rapport.md; grep -qE "^#+ .*(Relecture|Corrections après relecture)" "$D/rapport.md" || { echo "tache : rapport.md n'a ni section « Relecture » ni « Corrections après relecture »" >&2; exit 1; } ;;
  *relire*) non_vide relecture.md; verdict relecture.md "bon|à corriger" ;;
  *faire*) non_vide rapport.md ;;
  *) echo "tache : étape inconnue ($ETAPE)" >&2; exit 1 ;;
esac
echo "tache : livrable de « $ETAPE » présent"
