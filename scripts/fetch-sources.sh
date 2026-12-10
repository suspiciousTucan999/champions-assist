#!/usr/bin/env bash
# Downloads everything the weekly build reads. Usage: bash scripts/fetch-sources.sh <dir>
set -euo pipefail
DIR="${1:-.src}"
rm -rf "$DIR" && mkdir -p "$DIR" && cd "$DIR"
git clone --depth 1 https://github.com/smogon/pokemon-showdown.git ps
git clone --depth 1 https://github.com/smogon/damage-calc.git dcalc
git clone --depth 1 --filter=blob:none --sparse https://github.com/pkmn/smogon.git pkmn
(cd pkmn && git sparse-checkout set data/stats smogon)
mkdir -p pokeapi
base=https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv
for f in pokemon_species_names move_names moves item_names items ability_names abilities nature_names natures; do
  curl -fsSL --retry 3 -o "pokeapi/$f.csv" "$base/$f.csv"
done
echo "sources ready in $DIR"
