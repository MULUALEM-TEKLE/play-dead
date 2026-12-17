"""Import the owned quadruped, align it and reduce with a protected face."""

from pathlib import Path
import sys
import bpy
import numpy as np

source, folder = map(Path, sys.argv[-2:])
folder.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(source.resolve()))
for obj in list(bpy.data.objects):
    if obj.name.startswith("Icosphere"):
        bpy.data.objects.remove(obj, do_unlink=True)
    elif obj.type == "ARMATURE":
        arm = obj
    elif obj.type == "MESH" and obj.vertex_groups:
        bear = obj

# The vector across the two fore wrists is perpendicular to the stride.
bones = np.zeros((32, 3))
parents = np.zeros(32, int)
for b in arm.data.bones:
    n = int(b.name[-2:])
    bones[n] = arm.matrix_world @ b.head_local
    if b.parent:
        parents[n] = int(b.parent.name[-2:])
right = bones[29] - bones[19]
right[2] = 0
right /= np.linalg.norm(right)
axes = np.stack([right, [0, 0, 1], np.cross(right, [0, 0, 1])], axis=1)
points = np.array([bear.matrix_world @ v.co for v in bear.data.vertices]) @ axes
origin = (bones[29] + bones[19]) @ axes * 0.5
origin[1] = points[:, 1].min()


# Split the turn between the chest and poll. The original bind looks right.
def straighten(data):
    x, y, z = ((data - origin) * 0.894).T
    yaw = np.clip((z - 0.065) / 0.26, 0, 1)
    yaw = 0.075 + (0.386 - 0.075) * yaw * yaw * (3 - 2 * yaw)
    c, s = np.cos(yaw), np.sin(yaw)
    return np.stack(
        [c * (x + 0.019) + s * (z - 0.19) - 0.005, y, 0.19 + c * (z - 0.19) - s * (x + 0.019)],
        axis=1,
    )


points = straighten(points)
scale = 1.75 / np.ptp(points[:, 2])
points *= scale
bones = straighten(bones @ axes) * scale
bones[0] = 0
print("Bind (metres), fore wrists at z=0", bones.round(4), flush=True)
mesh = bear.data
for v, p in zip(mesh.vertices, points):
    v.co = p
bear.modifiers.clear()
bear.parent = None
bear.matrix_world.identity()
mesh.update()
bpy.context.view_layer.objects.active = bear
bear.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.mesh.remove_doubles(threshold=0.000002)
bpy.ops.object.mode_set(mode="OBJECT")
mesh.update()


def snapshot(name):
    mesh = bear.data
    mesh.calc_tangents()

    def get(seq, attr, k, dtype=np.float32):
        a = np.empty(k * len(seq), dtype)
        seq.foreach_get(attr, a)
        return a.reshape(-1, k)

    p = get(mesh.vertices, "co", 3)
    f = get(mesh.loops, "vertex_index", 1, np.int32).reshape(-1, 3)
    uv = get(mesh.uv_layers.active.data, "uv", 2)
    uv[:, 1] = 1 - uv[:, 1]
    norm = get(mesh.vertices, "normal", 3)
    tan = get(mesh.loops, "tangent", 3)
    sign = -get(mesh.loops, "bitangent_sign", 1)
    weights = np.zeros((len(p), 32), np.float32)
    indices = [int(g.name[-2:]) if "joint_" in g.name else 0 for g in bear.vertex_groups]
    for v in mesh.vertices:
        for g in v.groups:
            weights[v.index, indices[g.group]] = g.weight
    weights[:, 0] = 0
    print(name, len(p), len(f), p.min(0), p.max(0), weights.sum(0).round(1))
    for z in (0.25, 0.32, 0.40, 0.48, 0.56):
        mask = p[f.ravel(), 2] > z
        print(z, mask.sum() // 3, uv[mask].min(0), uv[mask].max(0))
    np.savez(
        folder / (name + ".npz"),
        p=p,
        f=f,
        uv=uv,
        norm=norm,
        tan=tan,
        sign=sign,
        weights=weights,
        bones=bones,
        parents=parents,
    )
    return p


p = snapshot("full")
bpy.context.view_layer.objects.active = bear
protect = bear.vertex_groups.new(name="Body")
level = np.rint(np.clip((0.48 - p[:, 2]) / 0.22, 0, 1) * 10)
for i in range(11):
    ids = np.flatnonzero(level == i).tolist()
    if ids:
        protect.add(ids, i / 10, "REPLACE")
mod = bear.modifiers.new("Keep muzzle and eyes", "DECIMATE")
# Reserve the close-up triangle budget for the nose, pads and horn.
mod.ratio = 0.219
mod.vertex_group = protect.name
mod.vertex_group_factor = 1
mod.use_collapse_triangulate = True
bpy.ops.object.modifier_apply(modifier=mod.name)
snapshot("reduced")
