#!/usr/bin/env bash
# Kit d'instance du cockpit : garde de la version de Node, puis outils/instance.ts (page wiki « Nouvelle instance »).
#   outils/installer.sh [creer|mettre-a-jour|revenir|arreter|retirer|tunnel|version] <instance> [options]   (sans sous-commande : creer)
#   outils/installer.sh essai --port 8791 --sans-service                      (usage historique, inchangé)
# Un Node trop vieux ne lit pas le .ts : la version est contrôlée ici, avant tout effet.
set -euo pipefail

DEPOT=$(cd "$(dirname "$0")/.." && pwd)
voulu="v$(cat "$DEPOT/.nvmrc")"
reel=$(node -v 2>/dev/null) || { echo "installer.sh : node introuvable, Node $voulu attendu" >&2; exit 1; }
[ "$reel" = "$voulu" ] || { echo "installer.sh : Node $voulu attendu, $reel trouvé" >&2; exit 1; }

exec node "$DEPOT/outils/instance.ts" "$@"
