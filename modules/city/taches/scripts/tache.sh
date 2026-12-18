#!/usr/bin/env bash
# Lanceur des tâches : formules tache, tache-relue et tache-planifiee du module city du cockpit (skill « taches »).
#   tache.sh lance <gabarit> <dossier> <branche> <base> <N>   gabarit : tache | tache-relue | tache-planifiee ;
#                                                              N : numéro du ticket (#N admis, entre guillemets)
#   tache.sh etat <dossier>                                    la racine et ses étapes ; « fini : … » quand elle est fermée
#   tache.sh guette <dossier> [heures]                         attend « fini », ou rend la main si rien ne bouge depuis
#                                                              60 min (étapes, tête de branche, fichiers) ; échéance 6 h
#   tache.sh arrete <dossier> [motif]                          ferme la racine et toutes ses étapes non fermées ; seul le
#                                                              travail en cours d'un agent est laissé finir
# Réglages : le fichier $TACHES_ENV (par défaut ~/.config/gc-taches/taches.env), lu par bash ; modèle dans
# exemples/taches.env. Le worktree d'une tâche est $TACHES_TRAVAIL/<nom du dossier>.
set -u
CONF="${TACHES_ENV:-$HOME/.config/gc-taches/taches.env}"
[ -r "$CONF" ] || { echo "réglages introuvables : $CONF (modèle : exemples/taches.env)" >&2; exit 2; }
# shellcheck source=/dev/null
. "$CONF"
for v in TACHES_RIG TACHES_DEPOT TACHES_DOSSIERS TACHES_TRAVAIL TACHES_TICKET; do
  [ -n "${!v:-}" ] || { echo "$v manque dans $CONF" >&2; exit 2; }
done
D=$TACHES_DEPOT
case "${1:-}" in
lance)
  [ $# -eq 6 ] || { echo "usage : tache.sh lance <gabarit> <dossier> <branche> <base> <N>" >&2; exit 2; }
  GAB="$2"; L=$(cd "$3" && pwd) || exit 2; B="$4"; BASE="$5"; T="${6#\#}"; N=$(basename "$L"); W=$TACHES_TRAVAIL/$N
  case "$GAB" in tache|tache-relue|tache-planifiee) ;; *) echo "gabarit inconnu : $GAB" >&2; exit 2 ;; esac
  [[ $L == "$(cd "$TACHES_DOSSIERS" && pwd)"/* ]] || { echo "le dossier doit être sous $TACHES_DOSSIERS" >&2; exit 2; }
  [ -s "$L/consigne.md" ] || { echo "consigne.md manque dans $L" >&2; exit 2; }
  [[ $T =~ ^[0-9]+$ ]] || { echo "ticket attendu : son numéro, N ou #N" >&2; exit 2; }
  [ -e "$L/.racine" ] && { echo "déjà lancée (racine $(cat "$L/.racine")) : retire $L/.racine pour relancer" >&2; exit 2; }
  if [ -n "${TACHES_DISTANT:-}" ] && [ -n "${TACHES_BRANCHE:-}" ]; then
    timeout 120 git -C "$D" fetch -q "$TACHES_DISTANT" "$TACHES_BRANCHE" || echo "fetch de $TACHES_DISTANT $TACHES_BRANCHE impossible : dépôt tel quel" >&2
  fi
  S=$(git -C "$D" rev-parse -q --verify "$BASE^{commit}") || { echo "base $BASE introuvable dans $D" >&2; exit 1; }
  if [ ! -e "$W" ]; then
    if git -C "$D" rev-parse -q --verify "refs/heads/$B" >/dev/null; then git -C "$D" worktree add -q "$W" "$B"
    else git -C "$D" worktree add -q -b "$B" "$W" "$S"; fi || exit 1
  fi
  # à chaque lancement, worktree neuf ou repris : ce que la city y prépare (dépendances, fichiers générés que git ignore)
  if [ -n "${TACHES_PREPARER:-}" ]; then "$TACHES_PREPARER" "$W" || echo "préparation du worktree en échec : $TACHES_PREPARER" >&2; fi
  cd "$D" || exit 1  # le bead va dans le magasin du rig, pas dans celui de la city
  BEAD=$(timeout 120 gc bd create "Tâche $N (#$T)" -t task -d "Tâche, gabarit $GAB : la consigne est dans $L/consigne.md." --silent) || exit 1
  # le maire qui lance : $GC_AGENT, nom nu, passé en variable de lancement (gc.var.maire sur la racine) pour que la question
  # de la chaîne lui revienne ; absent ou hors motif, rien n'est passé et le lancement continue (la question va au repli)
  MAIRE=()
  ( LC_ALL=C; [[ ${GC_AGENT:-} =~ ^[A-Za-z0-9._/-]{1,64}$ ]] ) && MAIRE=(--var "maire=$GC_AGENT") # LC_ALL=C : [A-Za-z] ne dépend pas de la locale
  OUT=$(timeout 300 gc sling "${TACHES_CIBLE:-$TACHES_RIG/gc.run-operator}" "$BEAD" --on "$GAB" --var nom="$N" --var dossier="$L" \
    --var worktree="$W" --var branche="$B" --var base="$S" --var ticket="$TACHES_TICKET#$T" --var numero="$T" ${MAIRE[@]+"${MAIRE[@]}"} 2>&1) ||
    { echo "$OUT" >&2; exit 1; }
  # gc sling écrit « Attached workflow <racine> (formula "<gabarit>") to … »
  R=$(printf '%s\n' "$OUT" | sed -n 's/.*Attached workflow \([a-z0-9]*-[a-z0-9]*\).*/\1/p' | head -1)
  printf '%s\n' "$BEAD" > "$L/.bead"; printf '%s\n' "${R:-?}" > "$L/.racine"; printf '%s\n' "$OUT" > "$L/.sling.txt"
  echo "lancé : $GAB sur $BEAD, racine ${R:-? (voir $L/.sling.txt)}, branche $B depuis ${S:0:8}"
  ;;
etat)
  L=$(cd "$2" && pwd) || exit 2; R=$(cat "$L/.racine" 2>/dev/null)
  [ -n "$R" ] && [ "$R" != "?" ] || { echo "pas de racine connue pour $L" >&2; exit 1; }
  cd "$D" && timeout 120 bd list --json --all --limit 0 --metadata-field "gc.root_bead_id=$R" 2>/dev/null | python3 -c '
import json, sys
for x in sorted(json.load(sys.stdin), key=lambda x: x.get("created_at", "")):
    m = x.get("metadata") or {}
    if m.get("gc.kind") == "spec":
        continue
    print("  %-11s %-44s %s" % (x["status"], m.get("gc.step_ref") or x["title"], m.get("gc.outcome", "")))'
  S=$(cd "$D" && timeout 60 bd show "$R" --json 2>/dev/null | python3 -c 'import json,sys; d=json.load(sys.stdin); d=d[0] if isinstance(d,list) else d; print(d.get("status",""))')
  if [ "$S" = closed ]; then
    echo "fini : $(basename "$L") racine $R fermée, rapport=$([ -s "$L/rapport.md" ] && echo oui || echo non), tête=$(git -C "$TACHES_TRAVAIL/$(basename "$L")" log --oneline -1 2>/dev/null | cut -c1-70)"
  fi
  ;;
guette)
  L=$(cd "$2" && pwd) || exit 2; W=$TACHES_TRAVAIL/$(basename "$L"); fin=$(( $(date +%s) + ${3:-6} * 3600 ))
  dernier=$(date +%s); avant=""
  while [ "$(date +%s)" -lt $fin ]; do
    e=$("$0" etat "$L" 2>/dev/null); printf '%s\n' "$e" | grep -q '^fini' && break
    # un fichier écrit dans les 3 dernières minutes (rapport, code, cache des tests) compte comme du mouvement
    f=$(find "$L" "$W" -path "$W/.git" -prune -o -type f -newermt "-3 minutes" -print -quit 2>/dev/null)
    s="$e|$(git -C "$W" rev-parse HEAD 2>/dev/null)"
    if [ -n "$f" ] || [ "$s" != "$avant" ]; then avant=$s; dernier=$(date +%s)
    elif [ $(( $(date +%s) - dernier )) -gt 3600 ]; then echo "immobile depuis 60 min"; break; fi
    sleep 120
  done
  date -u +%H:%MZ; "$0" etat "$L"
  ;;
arrete)
  # Fermer la racine seule n'arrête rien (gc-cockpit#42) : chaque étape a déjà son bead de travail, bloqué par le bead de
  # contrôle (gc.kind ralph) de l'étape d'avant, et il devient prêt dès que ce contrôle se ferme. On ferme donc tout ce
  # qui n'est pas fermé, de force (bd refuse un bead bloqué), les beads de travail avant les contrôles qui les
  # débloqueraient, la racine en dernier. Seul un bead de travail en cours (in_progress, sans gc.kind) finit son étape :
  # son contrôle fermé, ni reprise ni étape suivante ne partent.
  L=$(cd "${2:?usage : tache.sh arrete <dossier> [motif]}" && pwd) || exit 2; R=$(cat "$L/.racine" 2>/dev/null)
  [ -n "$R" ] && [ "$R" != "?" ] || { echo "pas de racine connue pour $L" >&2; exit 1; }
  cd "$D" || exit 1
  J=$(timeout 120 bd list --json --all --limit 0 --metadata-field "gc.root_bead_id=$R") || { echo "étapes de $R illisibles" >&2; exit 1; }
  S=$(timeout 60 bd show "$R" --json | python3 -c 'import json,sys; d=json.load(sys.stdin); d=d[0] if isinstance(d,list) else d; print(d.get("status",""))') ||
    { echo "racine $R illisible" >&2; exit 1; }
  IDS=$(printf '%s' "$J" | python3 -c '
import json, sys
for x in sorted(json.load(sys.stdin), key=lambda x: (bool((x.get("metadata") or {}).get("gc.kind")), x.get("created_at", ""))):
    m = x.get("metadata") or {}
    if x["status"] == "closed":
        continue
    if x["status"] == "in_progress" and not m.get("gc.kind"):
        print("laissé finir : %s %s" % (x["id"], m.get("gc.step_ref") or x["title"]), file=sys.stderr)
    else:
        print(x["id"])') || exit 1
  [ "$S" = closed ] || IDS="$IDS${IDS:+
}$R"
  [ -n "$IDS" ] || { echo "rien à fermer : racine $R et ses étapes déjà fermées"; exit 0; }
  # shellcheck disable=SC2086
  timeout 120 bd close --force -r "${3:-arrêt de la tâche $(basename "$L") (tache.sh arrete)}" $IDS || exit 1
  echo "arrêtée : $(basename "$L"), $(printf '%s\n' "$IDS" | wc -l) beads fermés sous la racine $R"
  ;;
*) sed -n '2,11p' "$0"; exit 2 ;;
esac
