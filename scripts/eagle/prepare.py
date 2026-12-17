"""Reduce the approved Meshy bind in Blender and retain the original UV seams."""

import bpy
import hashlib
import json
import numpy as np
from pathlib import Path
import struct
import subprocess
import sys

source, folder = map(Path, sys.argv[-2:])
data = source.read_bytes()
assert (
    hashlib.sha256(data).hexdigest() == "c97dbd40fd364d21f57684e116c08bdd78382bb13ceac9bbcc6733076b0d1cdf"
)
(n,) = struct.unpack_from("<I", data, 12)
doc = json.loads(data[20 : 20 + n])


def block(i):
    b = doc["bufferViews"][i]
    start = b.get("byteOffset", 0) + 28 + n
    return data[start : start + b["byteLength"]]


def accessor(i):
    a = doc["accessors"][i]
    return np.frombuffer(
        block(a["bufferView"]), {5126: "f", 5125: "I", 5123: "H"}[a["componentType"]]
    ).reshape(a["count"], -1)


def straighten(p):
    x, y, z = p.T
    t = np.clip((y - 0.26) / 0.24, 0, 1)
    t = t * t * (3 - 2 * t)
    a = np.deg2rad(-10 + 37 * t)
    dz = z - (0.28 + 0.31 * t)
    dx = x - (0.012 + 0.014 * t)
    return (
        np.stack(
            [dx * np.cos(a) + dz * np.sin(a), (y + 0.818), -dx * np.sin(a) + dz * np.cos(a) + 0.31 * t],
            axis=1,
        )
        * 0.554
    )


bpy.ops.wm.read_factory_settings(use_empty=True)
m = doc["meshes"][0]["primitives"][0]
points = straighten(accessor(m["attributes"]["POSITION"]))
uv = accessor(m["attributes"]["TEXCOORD_0"])
faces = accessor(m["indices"]).reshape(-1, 3)
# Remove the fused toes. The overlapping shank on each foot is re-built below the trousers.
x, y, z = points.T
keep = ((y > 0.072) | (z < -0.15))[faces].all(1)
faces = faces[keep]
mesh = bpy.data.meshes.new("Plumage")
mesh.from_pydata(points.tolist(), [], faces.tolist())
mesh.uv_layers.new().data.foreach_set("uv", uv[faces].ravel())
mesh.update()
obj = bpy.data.objects.new("Plumage", mesh)
bpy.context.collection.objects.link(obj)
bpy.context.view_layer.objects.active = obj
obj.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.mesh.remove_doubles(threshold=0.000002)
bpy.ops.mesh.delete_loose()
bpy.ops.object.mode_set(mode="OBJECT")
mesh.update()
group = obj.vertex_groups.new(name="Body")
p = np.array([v.co[:] for v in mesh.vertices])
level = np.rint(np.clip((0.815 - p[:, 1]) / 0.118, 0, 1) * 10)
for j in range(11):
    ids = np.flatnonzero(level == j).tolist()
    if ids:
        group.add(ids, j / 10, "REPLACE")
mod = obj.modifiers.new("Protect orbital rings and tomia", "DECIMATE")
mod.ratio = 20900 / len(mesh.polygons)
mod.vertex_group = group.name
mod.vertex_group_factor = 0.00001
mod.use_collapse_triangulate = True
bpy.ops.object.modifier_apply(modifier=mod.name)
mesh = obj.data
mesh.update()
p = np.array([v.co[:] for v in mesh.vertices])
idx = np.array([l.vertex_index for l in mesh.loops])
uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data])
# One vertex per distinct (mesh vertex, loop UV) pair.
pairs, inv = np.unique(np.column_stack([idx, uv.round(7)]), axis=0, return_inverse=True)
np.savez(folder / "body.npz", p=p, ids=pairs[:, 0].astype(int), uv=pairs[:, 1:], f=inv.reshape(-1, 3))
print(len(p), len(inv) // 3, "base triangles", (p[:, 1] > 0.73).sum(), "facial vertices")
for i, name, size, quality in [(1, "Mantle", 4608, 90), (0, "MantleNormal", 2048, 91)]:
    path = folder / (name + ".jpg")
    if not path.exists():
        subprocess.run(
            [
                "magick",
                "-",
                "-resize",
                str(size),
                "-strip",
                "-sampling-factor",
                "4:4:4",
                "-quality",
                str(quality),
                str(path),
            ],
            input=block(doc["images"][i]["bufferView"]),
            check=True,
        )
    print(path, path.stat().st_size)
