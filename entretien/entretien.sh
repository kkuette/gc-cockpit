#!/usr/bin/env bash
# npm run entretien : les comptes du dépôt ne montent pas (règle 9). Mesure les fonctions par eslint, puis lance le cliquet, qui mesure les
# tailles, compare à entretien/comptes.json et sort avec son code (0 rien ne monte, 1 un compte monte, 2 contrôle impossible).
# Sans garde (--base) : c'est l'affaire du job de CI.
set -euo pipefail
cd "$(dirname "$0")/.."
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
V="$(node entretien/fonctions.ts "$T/fonctions.json")"
python3 entretien/cliquet.py --comptes "fonctions=$T/fonctions.json" --version-outil "fonctions=$V"
