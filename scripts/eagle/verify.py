"""Re-open the delivery with Blender. Sample each action at 48 and 60 Hz."""

import bpy
import sys
import json
import struct
import numpy as np
from pathlib import Path
from mathutils import Matrix
from mathutils.bvhtree import BVHTree

path = Path(sys.argv[-1]).resolve()
data = path.read_bytes()
(n,) = struct.unpack_from("<I", data, 12)
doc = json.loads(data[20 : 20 + n])
assert not any("uri" in d for d in doc["images"] + doc["buffers"])
triangles = sum(
    doc["accessors"][p["indices"]]["count"] // 3 for m in doc["meshes"] for p in m["primitives"]
)
assert triangles <= 45500
print(len(data), "bytes", triangles, "triangles")
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 60
bpy.ops.import_scene.gltf(filepath=str(path))
arm = next(x for x in scene.objects if x.type == "ARMATURE")
assert len(arm.pose.bones) == 85
expected = {a["name"] for a in doc["animations"]}
assert len(expected) == 16 and expected == set(bpy.data.actions.keys())
for obj in scene.objects:
    if obj.type != "MESH" or obj.name.startswith("Icosphere"):
        continue
    for v in obj.data.vertices:
        weights = [g.weight for g in v.groups if g.weight > 0]
        assert abs(sum(weights) - 1) < 1e-4 and len(weights) <= 4, (obj.name, weights)
        if obj.name == "Vanes" and len(weights) > 1:
            # The wing quills remain rigid. Only the fine contour feathers
            # and interpolated tail controls may share weights.
            names = [obj.vertex_groups[g.group].name for g in v.groups if g.weight > 0]
            if names[0].startswith("Tail"):
                assert set(names) in ({"Tail1", "Tail2"}, {"Tail2", "Tail3"})
            else:
                assert all(n.startswith(("Head", "Neck", "Hackle", "UpperBill")) for n in names)


def check_tail():
    # Each rectrix has one mix from root to tip, with twelve distinct
    # span positions. A rigid group of neighbouring blades fails here.
    vanes = scene.objects["Vanes"]
    span = {}
    for v in vanes.data.vertices:
        groups = {vanes.vertex_groups[g.group].name: g.weight for g in v.groups if g.weight > 0}
        if any(k.startswith("Tail") for k in groups):
            span[v.index] = groups.get("Tail3", 0) - groups.get("Tail1", 0)
    assert len(set(span.values())) == 12
    for edge in vanes.data.edges:
        a, b = edge.vertices
        if a in span or b in span:
            assert span[a] == span[b]


check_tail()


def wing_probe():
    """Probe the actual post-skinning surfaces, including between baked keys."""
    graph = bpy.context.evaluated_depsgraph_get()
    vanes = scene.objects["Vanes"]
    body, leading = scene.objects["Mantle"], scene.objects["Coverts"]
    assert vanes.matrix_world == body.matrix_world == leading.matrix_world
    xyz = np.empty((len(vanes.data.vertices), 3), "f")
    flight, other = [], []
    for face in vanes.data.polygons:
        vertex = vanes.data.vertices[face.vertices[0]]
        group = next(g.group for g in vertex.groups if g.weight > 0)
        bone = vanes.vertex_groups[group].name
        wing = bone.startswith(("Primary", "Secondary", "Tertial", "Alula"))
        (flight if wing else other).append(face.vertices[:])
    assert flight and other
    print("Wing triangles", len(flight), "other vanes", len(other))

    def probe():
        # The sleeve contains the quill roots. Its own skin must not fold
        # through itself. Test the flight cards against all other plumage.
        vanes.evaluated_get(graph).data.vertices.foreach_get("co", xyz.ravel())
        vertices = xyz.tolist()
        fan = BVHTree.FromPolygons(vertices, flight, all_triangles=True)
        rest = BVHTree.FromPolygons(vertices, other, all_triangles=True)
        sleeve = BVHTree.FromObject(leading, graph)
        return [
            len(fan.overlap(fan)) // 2,
            len(fan.overlap(BVHTree.FromObject(body, graph))),
            len(fan.overlap(rest)),
            len(sleeve.overlap(sleeve)) // 2,
        ]

    return probe


probe = wing_probe() if "--wings" in sys.argv else None
intersections = 0
loops = ["walk", "glide-in", "slow-fly", "idle-breathe"]
peaks = []
for action in bpy.data.actions:
    arm.animation_data.action = None
    for b in arm.pose.bones:
        b.matrix_basis = Matrix.Identity(4)
    arm.animation_data.action = action
    arm.animation_data.action_slot = action.slots[0]
    duration = round(action.frame_range[1]) / 60
    for hz in [48, 60]:
        samples, crossings = [], []
        for i in range(round(duration * hz) + 1):
            t = min(i * 60 / hz, duration * 60)
            scene.frame_set(int(t), subframe=t % 1)
            samples.append([tuple(b.matrix.translation) for b in arm.pose.bones])
            if probe:
                crossings.append(probe())
        if probe:
            worst = np.argmax(np.sum(crossings, axis=1))
            intersections += np.sum(crossings)
            print(
                "Wing check",
                action.name,
                hz,
                len(crossings),
                "frames, worst sample",
                worst,
                "fan/body/other/sleeve",
                crossings[worst],
                flush=True,
            )
        if action.name in loops:
            assert np.max(np.abs(np.array(samples[-1]) - samples[0])) < 0.00005
            samples.append(samples[1])
        jerk = np.linalg.norm(np.diff(samples, axis=0, n=2), axis=2) * 1000
        i, j = np.unravel_index(jerk.argmax(), jerk.shape)
        name = arm.pose.bones[int(j)].name
        print(action.name, hz, len(samples), f"{jerk.max():.4f}", name, f"{(i+1)/hz:.3f}")
        peaks.append(jerk.max())
assert max(peaks) < 10, max(peaks)
assert intersections == 0, intersections
if "--save" in sys.argv:
    arm.animation_data.action = None
    for b in arm.pose.bones:
        b.matrix_basis = Matrix.Identity(4)
    for action in bpy.data.actions:
        action.use_fake_user = True
    arm.animation_data.action = bpy.data.actions["idle-breathe"]
    arm.animation_data.action_slot = arm.animation_data.action.slots[0]
    scene.frame_start, scene.frame_end = 0, 180
    scene.frame_set(0)
    bpy.ops.wm.save_as_mainfile(filepath=str(path.with_suffix(".blend")), compress=True)
