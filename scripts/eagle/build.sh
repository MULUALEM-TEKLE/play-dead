#!/bin/bash
# From the repository root. Never fetch or spend credits as part of a build.
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
source_mesh=${1:-_/eagle/source.mesh}
blender=${BLENDER:-/Applications/Blender.app/Contents/MacOS/blender}
python=${BLENDER_PYTHON:-/Applications/Blender.app/Contents/Resources/5.2/python/bin/python3.13}
tools=scripts/eagle
mkdir -p _/eagle assets/own
work=$(mktemp -d _/eagle/build.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
run_blender() {
    "$blender" --background --factory-startup -noaudio --python-exit-code 1 -P "$tools/$1.py" -- "${@:2}"
}
run_blender prepare "$source_mesh" "$work"
"$python" -B "$tools/maps.py" "$work"
"$python" -B "$tools/coverts.py" "$work"
"$python" -B "$tools/detail.py" "$work"
run_blender eagle "$work"
run_blender verify --wings --save "$work/eagle.glb"
zip -qj "$work/editable.zip" "$work/eagle.blend"
mv "$work/editable.zip" _/eagle/editable.zip
mv "$work/eagle.glb" assets/own/eagle.glb
cp "$tools/EAGLE-SOURCES.md" assets/own/
zip -q "$work/eagle-runtime.zip" assets/own/{eagle.glb,EAGLE-SOURCES.md}
mv "$work/eagle-runtime.zip" _/eagle/eagle-runtime.zip
node scripts/eagle/contact.mjs
shasum -a 256 assets/own/eagle.glb
