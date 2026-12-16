"""Reload a GLB in factory Blender. Check the actual skinned vertices at 30 Hz."""

import json
from pathlib import Path
import struct
import sys

import bpy
from mathutils import Matrix
import numpy as np

path = Path(sys.argv[-1]).resolve()
raw = path.read_bytes()
magic, version, size, n, chunk = struct.unpack_from("<4sIII4s", raw)
assert magic == b"glTF" and version == 2 and chunk == b"JSON" and size == len(raw) <= 15_000_000
doc = json.loads(raw[20 : 20 + n])
assert not any("uri" in item for item in doc["images"] + doc["buffers"])
triangles = sum(
    doc["accessors"][part["indices"]]["count"] // 3
    for mesh in doc["meshes"]
    for part in mesh["primitives"]
)
assert triangles <= 60000
print("GLB", len(raw), "bytes", triangles, "triangles")
for clip in doc["animations"]:
    for sampler in clip["samplers"]:
        times = doc["accessors"][sampler["input"]]
        assert times["min"] == [0] and abs(times["max"][0] * 30 + 1 - times["count"]) < 0.001

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 30
bpy.ops.import_scene.gltf(filepath=str(path))
objects = bpy.data.objects
for obj in list(objects):
    if obj.name.startswith("Icosphere"):
        bpy.data.objects.remove(obj, do_unlink=True)
arm = objects["Bear"]
assert len(arm.pose.bones) == 44
expected = ["breathe", "sniff", "lean-in", "ear-to-chest", "look", "offended", "walk", "leave"]
assert set(bpy.data.actions.keys()) == set(expected)
depg = bpy.context.evaluated_depsgraph_get()


def coordinates(obj):
    verts = obj.data.vertices
    points = np.empty(3 * len(verts), np.float32)
    verts.foreach_get("co", points)
    return points.reshape(-1, 3)[:, [0, 2, 1]] * [1, 1, -1]


body, head = objects["BodyCoat"], objects["HeadCoat"]
rest = coordinates(body)
skull = coordinates(head)
# The lid patch and coat have separate materials but one shared border.
# Match bind coordinates, then check every sampled pose for split edges.
lids = objects["Lids"]
socket_ids = {tuple(p): i for i, p in enumerate(skull)}
border = [
    (i, socket_ids[tuple(p)]) for i, p in enumerate(coordinates(lids)) if tuple(p) in socket_ids
]
assert len(border) >= 24
lid_edge, head_edge = np.array(border).T
length = np.ptp(np.vstack([rest, skull])[:, 2])
print("Standing length", length)
assert abs(length - 1.75) < 0.00001
sole = [
    (s * rest[:, 0] > 0) & (rest[:, 1] < 0.008) & ((rest[:, 2] > -0.4) == front)
    for s in (1, -1)
    for front in (False, True)
]
for name in expected:
    action = bpy.data.actions[name]
    arm.animation_data.action = None
    for bone in arm.pose.bones:
        bone.matrix_basis = Matrix.Identity(4)
    arm.animation_data.action = action
    arm.animation_data.action_slot = action.slots[0]
    frames = round(action.frame_range[1])
    floor, drift = 1, 0
    prev = [None] * 4
    for frame in range(frames + 1):
        scene.frame_set(frame)
        mesh = coordinates(body.evaluated_get(depg))
        face = coordinates(head.evaluated_get(depg))
        patch = coordinates(lids.evaluated_get(depg))
        assert np.max(abs(patch[lid_edge] - face[head_edge])) < 0.000002, (
            name,
            frame,
            "lid border",
        )
        floor = min(floor, mesh[:, 1].min(), face[:, 1].min())
        supports = 0
        for index, mask in enumerate(sole):
            pad = mesh[mask]
            if name == "walk":
                pad[:, 2] += 0.66 * frame / 30
            if abs(pad[:, 1].min()) > 0.00005:
                prev[index] = None
                continue
            supports += 1
            if prev[index] is not None:
                drift = max(drift, np.linalg.norm(pad - prev[index], axis=1).max())
            prev[index] = pad
        assert supports > 0, (name, frame)
        if frame == 0:
            first = np.vstack([mesh, face])
            if name == "ear-to-chest":
                assert np.max(abs(first - lean_end)) < 0.0001
    last = np.vstack([mesh, face])
    print(
        name,
        frames,
        "steps, lowest point %.6f m, worst planted drift %.6f m" % (floor, drift),
        flush=True,
    )
    assert floor > -0.0005 and drift < 0.0005, (name, floor, drift)
    if name in ("breathe", "sniff", "walk"):
        assert np.max(abs(last - first)) < 0.0001
    if name == "lean-in":
        lean_end = last
        nose = face[skull[:, 2].argmax()]
        print("End of reach at nose surface", nose, flush=True)
        assert abs(nose[2] - 1) < 0.01 and abs(nose[1] - 0.30) < 0.01
print("PASS")
