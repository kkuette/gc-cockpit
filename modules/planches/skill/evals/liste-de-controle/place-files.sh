#!/usr/bin/env bash
# La planche d'essai va dans le dossier que planche.ts prendra : state/gc-cockpit/<instance>/planches,
# pour chaque instance installée (« dev » hors instance).
set -eu
src="$(dirname "$0")/files/planches"
for i in dev $(ls "${XDG_DATA_HOME:-$HOME/.local/share}/gc-cockpit" 2>/dev/null); do
  mkdir -p "state/gc-cockpit/$i"
  cp -R "$src" "state/gc-cockpit/$i/"
done
