"""Inspect a fresh glTF import, never the build mesh."""

import bpy
from mathutils import Vector, Quaternion
from math import radians
from pathlib import Path
import sys

path, dest, which = sys.argv[-3:]
out = Path(dest).resolve()
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 30
bpy.ops.import_scene.gltf(filepath=str(Path(path).resolve()), bone_heuristic="BLENDER")
for o in list(bpy.data.objects):
    if o.name.startswith("Icosphere"):
        bpy.data.objects.remove(o, do_unlink=True)
    elif o.type == "ARMATURE":
        arm = o

scene.render.engine = "CYCLES"
scene.cycles.samples = 5
scene.cycles.max_bounces = 3
scene.cycles.use_denoising = True
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world = bpy.data.worlds.new("Winter")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.53, 0.63, 0.76, 1)


def light(name, loc, watts, size, rgb):
    o = bpy.data.objects.new(name, bpy.data.lights.new(name, "AREA"))
    scene.collection.objects.link(o)
    o.data.energy = watts
    o.data.size = size
    o.data.color = rgb
    o.location = loc
    o.rotation_euler = (Vector((0, -0.25, 0.65)) - o.location).to_track_quat("-Z", "Y").to_euler()


light("Sun through cloud", (-2, -2.5, 3.5), 185, 2, (1, 0.845, 0.69))
light("Snow", (2, -1, 0.65), 40, 2, (0.66, 0.8, 1))
light("Sky", (1, 1.7, 2.25), 160, 1.25, (0.9, 0.93, 1))
cam = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
scene.collection.objects.link(cam)
scene.camera = cam
cam.data.clip_start = 0.01


def render(file, at, direction, distance, lens=33, res=(640, 544), ortho=None):
    cam.location = Vector(at) + Vector(direction).normalized() * distance
    cam.rotation_euler = (-Vector(direction)).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO" if ortho else "PERSP"
    if ortho:
        cam.data.ortho_scale = ortho
    cam.data.lens = lens
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.filepath = str(out / (file + ".png"))
    bpy.ops.render.render(write_still=True)


def pose(blink, opening):
    for bone in arm.pose.bones:
        bone.matrix_basis.identity()
    for side in ["L", "R"]:
        for lid, degrees in [("LidTop_", 31), ("LidBottom_", -17)]:
            arm.pose.bones[lid + side].rotation_quaternion = Quaternion(
                (1, 0, 0), radians(degrees * blink)
            )
    arm.pose.bones["Jaw"].rotation_quaternion = Quaternion((1, 0, 0), radians(opening))
    bpy.context.view_layer.update()


if which in ("face", "eye"):
    for ad in bpy.data.objects:
        ad.animation_data_clear()
    for name, blink, opening in [
        ("open", 0, 0),
        ("half", 0.5, 0),
        ("closed", 1, 0),
        ("jaw", 0, 25),
    ]:
        pose(blink, opening)
        if name in ("closed", "jaw") or which == "eye":
            if name != "jaw":
                scene.cycles.samples = 10
                render(
                    name + "-tight",
                    (0.075, -0.544, 0.818),
                    (0.31, -1, 0.025),
                    0.30,
                    155,
                    (800, 520),
                )
            else:
                render("jaw-tight", (0.014, -0.61, 0.652), (0.12, -1, -0.46), 0.33, 75, (800, 520))
            scene.cycles.samples = 5
        if which == "eye":
            continue
        target = (0.014, -0.53, 0.783)
        render(name + "-front", target, (0, -1, 0.005), 0.447)
        render(name + "-q", target, (0.73, -1, -0.08), 0.46)
        render(name + "-side", (0.015, -0.485, 0.782), (1, -0.035, 0), 0.47, 35)

if which == "blink":
    arm.animation_data.action = bpy.data.actions["look"]
    arm.animation_data.action_slot = arm.animation_data.action.slots[0]
    for frame in (85, 90, 94, 97, 103, 111):
        scene.frame_set(frame)
        bpy.context.view_layer.update()
        bone = arm.pose.bones["Head"]
        focus = bone.matrix @ Vector((0.066, 0.083, 0.028))
        render("blink-" + str(frame), focus, (0.17, -1, -0.08), 0.30, 99, (528, 330))

if which not in ("face", "detail", "eye", "blink"):
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -0.001))
    mat = bpy.data.materials.new("Ground")
    mat.diffuse_color = (0.37, 0.447, 0.49, 1)
    bpy.context.object.data.materials.append(mat)
    scene.cycles.samples = 3
    scene.render.use_persistent_data = True
    for name in which.split(","):
        arm.animation_data.action = None
        for bone in arm.pose.bones:
            bone.matrix_basis.identity()
        action = bpy.data.actions[name]
        arm.animation_data.action = action
        arm.animation_data.action_slot = action.slots[0]
        frames = round(action.frame_range[1])
        samples = {
            "breathe": [0, 24, 50, 74, 90, 107, 125, 146],
            "sniff": [0, 13, 24, 38, 48, 61, 76, 90],
            "offended": [0, 9, 26, 46, 57, 71, 98, 132],
            "look": [0, 17, 29, 49, 61, 77, 95, 126],
            "walk": [0, 5, 10, 15, 20, 25, 30, 35],
        }.get(name, [round(i * frames / 7) for i in range(8)])
        assert max(samples) <= frames
        print(name, frames, samples, flush=True)
        for j, frame in enumerate(samples):
            scene.frame_set(frame)
            bpy.context.view_layer.update()
            wide = name in ("lean-in", "ear-to-chest", "leave")
            high = name == "offended"
            z = 0.737 if high else 0.525
            for view, vec in [("side", (1, 0, 0.04)), ("front", (0, -1, 0.04))]:
                width = (
                    (2.45 if wide else (2.33 if name == "walk" else 2.06))
                    if view == "side"
                    else 1.54
                )
                if high or name == "leave":
                    width = max(2.45, width)
                centre = 0.04 if wide else 0.197
                if name == "leave":
                    centre = 0.56
                    width = 3.1
                render(
                    f"{name}_{view}_{j}_{frame}",
                    (0, centre, z),
                    vec,
                    4,
                    res=(432, 300) if view == "side" else (320, 300),
                    ortho=width,
                )

if which == "detail":
    for name, frame in [("lean-in", 78), ("ear-to-chest", 95), ("sniff", 24), ("offended", 98)]:
        arm.animation_data.action = None
        for bone in arm.pose.bones:
            bone.matrix_basis.identity()
        action = bpy.data.actions[name]
        arm.animation_data.action = action
        arm.animation_data.action_slot = action.slots[0]
        scene.frame_set(frame)
        bpy.context.view_layer.update()
        focus = arm.pose.bones["Head"].head
        delta = (
            Vector((0, -0.403, -0.276))
            if name in ["lean-in", "ear-to-chest"]
            else Vector((0, -0.52, -0.117))
        )
        render(f"{name}_{frame}_player", focus, delta, delta.length, 34, (640, 556))
