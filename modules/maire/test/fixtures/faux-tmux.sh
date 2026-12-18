#!/bin/bash
# argv : -S <socket> <commande> [-t <session>] …
# Mode contrôle (#108) : `-S <socket> -C attach-session …` est un processus au long cours, géré par faux-tmux-controle.mjs.
if [ "$3" = "-C" ]; then exec node "$(dirname "$0")/faux-tmux-controle.mjs" "$@"; fi
sock="$2"; cmd="$3"; shift 3
etat="$FAUX_ETAT"
sk=$(printf '%s' "$sock" | cksum | cut -d' ' -f1)
ligne="tmux"$'\x1f'"-S"$'\x1f'"$sock"$'\x1f'"$cmd"
for a in "$@"; do ligne+=$'\x1f'"$a"; done
printf '%s\n' "$ligne" >> "$etat/journal"
# #109 : le collage est VISIBLE dans la saisie, comme dans le vrai programme : `paste-buffer` écrit le texte dans `collage/<session>` ;
# `capture-pane` le montre dans la zone entre les deux derniers filets de l'écran (un écran sans zone reste tel quel) ; Entrée (`send-keys
# … Enter`) vide la saisie. Sans cela, un collage ne serait jamais « vu » et la voie tmux d'abord (vérifiée à l'écran) refuserait tout.
rendre_collage() { # $1 fichier d'écran, $2 texte collé
  local L=() idx=() i l t n a b
  mapfile -t L < "$1"
  for i in "${!L[@]}"; do l="${L[$i]}"; t="${l//─/}"; t="${t//│/}"; t="${t// /}"; if [ -z "$t" ] && [[ "$l" == *───* ]]; then idx+=("$i"); fi; done
  n=${#idx[@]}
  if [ "$n" -lt 2 ]; then cat "$1"; return; fi
  a=${idx[$((n-2))]}; b=${idx[$((n-1))]}
  for i in "${!L[@]}"; do
    if [ "$i" -le "$a" ] || [ "$i" -ge "$b" ]; then printf '%s\n' "${L[$i]}"; elif [ "$i" -eq $((a+1)) ]; then printf '❯ %s\n' "$2"; fi
  done
}
session=""; tampon=""; supprimer=0; prev=""; dernier=""
for a in "$@"; do
  [ "$prev" = "-t" ] && session="${a#=}"
  [ "$prev" = "-b" ] && tampon="$a"
  [ "$a" = "-d" ] && supprimer=1
  prev="$a"; dernier="$a"
done
# Barrière (#112, #131) : tant que le test tient le fichier de CE socket (suffixe : `.display-message` pour la lecture large du guet et de la
# réponse), la commande reste ouverte, sa ligne de journal déjà écrite. Borne de sécurité de 30 s : un test mort ne laisse pas un processus pendu.
tenue() { local b="$etat/barrieres/${sock//\//_}$1" n=0; while [ -e "$b" ] && [ "$n" -lt 3000 ]; do sleep 0.01; n=$((n+1)); done; }
# #109 (recettes de sécurité) : pannes réglables par le test. `echecs` : une commande par ligne, qui sort en erreur (après la ligne du journal,
# avant tout effet) ; `sans-collage` : `paste-buffer` réussit mais rien n'apparaît dans la saisie ; `muet-apres-entree` : après une Entrée,
# `capture-pane` échoue (écran illisible).
if [ -f "$etat/echecs" ] && grep -qx -- "$cmd" "$etat/echecs"; then echo "$cmd: erreur factice" >&2; exit 1; fi
case "$cmd" in
  capture-pane)
    if [ -f "$etat/muet-apres-entree" ] && [ -f "$etat/entree/$session" ]; then echo "capture illisible" >&2; exit 1; fi
    if [ -f "$etat/ecrans/$session" ]; then ecran="$etat/ecrans/$session"; else ecran="$etat/ecran-defaut"; fi
    if [ -f "$etat/collage/$session" ]; then rendre_collage "$ecran" "$(cat "$etat/collage/$session")"; else cat "$ecran"; fi ;;
  send-keys)
    for a in "$@"; do [ "$a" = "Enter" ] && { rm -f "$etat/collage/$session"; mkdir -p "$etat/entree"; : > "$etat/entree/$session"; }; done
    # #131 : l'écran avance porté par la frappe (option additive : `ecrans-frappe/<session>/<n>` posé par l'essai ; n = après n frappes)
    if [ -d "$etat/ecrans-frappe/$session" ]; then
      mkdir -p "$etat/frappes" "$etat/ecrans"
      f="$etat/frappes/$session"; n=0; [ -f "$f" ] && n=$(cat "$f"); n=$((n+1)); printf '%s' "$n" > "$f"
      dernier=$(ls "$etat/ecrans-frappe/$session" | sort -n | tail -1)
      if [ -n "$dernier" ] && [ "$n" -gt "$dernier" ]; then n="$dernier"; fi
      if [ -f "$etat/ecrans-frappe/$session/$n" ]; then cp "$etat/ecrans-frappe/$session/$n" "$etat/.ecran-frappe-$$" && mv "$etat/.ecran-frappe-$$" "$etat/ecrans/$session"; fi
    fi ;;
  # #115 : `display-message` (première commande de la ligne composée du guet et de la lecture d'une réponse) rend le contenu de
  # `large/<session>` (la hauteur sur la première ligne, puis la capture avec historique) SEULEMENT si le test l'a posé ; sinon muet, comme avant.
  display-message) tenue ".display-message"; [ -f "$etat/large/$session" ] && cat "$etat/large/$session" ;;
  delete-buffer) rm -f "$etat/tampons/$sk/$tampon" ;;
  list-buffers) ls "$etat/tampons/$sk" 2>/dev/null ;;
  list-sessions) cat "$etat/sessions" 2>/dev/null ;;
  show-environment)
    if [ -f "$etat/env/$session/$dernier" ]; then echo "$dernier=$(cat "$etat/env/$session/$dernier")"; else echo "-$dernier"; fi ;;
  load-buffer)
    tenue "" # barrière (#112) : le collage reste ouvert tant que le test tient ce socket
    sleep "${FAUX_LOAD_BUFFER_S:-0.2}"
    mkdir -p "$etat/tampons/$sk"
    cat > "$etat/tampons/$sk/$tampon" ;;
  paste-buffer)
    f="$etat/tampons/$sk/$tampon"
    if [ ! -f "$f" ]; then echo "no buffer $tampon" >&2; exit 1; fi
    mkdir -p "$etat/recu"
    printf '%s\x1e' "$(cat "$f")" >> "$etat/recu/$session"
    mkdir -p "$etat/collage"; [ -f "$etat/sans-collage" ] || printf '%s' "$(cat "$f")" >> "$etat/collage/$session"
    [ "$supprimer" = 1 ] && rm -f "$f" ;;
esac
exit 0
