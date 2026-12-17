#!/bin/bash
# Run Blender, baking and verification in sequence. Publish by atomic rename.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source_glb=${1:?Pass the source rig GLB}
output=${2:?Pass the output directory}
sheets=${3:-}
blender=/Applications/Blender.app/Contents/MacOS/blender
python=/Applications/Blender.app/Contents/Resources/5.2/python/bin/python3.13
export PYTHONDONTWRITEBYTECODE=1
mkdir -p "$output"
work=$(mktemp -d "$output/.build.XXXXXXXX")
trap 'rm -rf "$work"' EXIT

run_blender() {
    "$blender" -b --factory-startup -noaudio --python-exit-code 1 -P "$here/$1.py" -- "${@:2}"
}

run_blender prepare "$source_glb" "$work"
"$python" -B "$here/bake.py" "$source_glb" "$work"
"$python" -B "$here/bear.py" "$work" 9
run_blender verify "$work/bear.glb"
if [[ -n "$sheets" ]]; then
    clips=(breathe sniff lean-in ear-to-chest look offended walk leave attack)
    run_blender render "$work/bear.glb" "$work/photos" face
    run_blender render "$work/bear.glb" "$work/photos" detail
    run_blender render "$work/bear.glb" "$work/photos" blink
    run_blender render "$work/bear.glb" "$work/photos" "$(IFS=,; echo "${clips[*]}")"
    "$python" -B "$here/sheets.py" "$work/photos" "$sheets" face detail blink "${clips[@]}"
fi
cp "$here/bear.md" "$work/bear.md"
mv "$work/bear.md" "$output/bear.md"
mv "$work/bear.glb" "$output/bear.glb"
