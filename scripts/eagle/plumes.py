"""Broad remiges and smaller coverts. Each vane is locked to one deform bone."""

from geometry import np, vec, Y, Z, unit, grid, rotation
from anatomy import SIDES, WING, plane, fan
from mathutils.bvhtree import BVHTree


def card(
    rig,
    mat,
    bone,
    root,
    d,
    across,
    wide,
    color,
    primary=False,
    short=False,
    bend=0.006,
    guide=None,
    flight=False,
):
    if short and guide is None:
        # Rounded overlapping rows of coverts are much wider than hackles.
        t = np.array([0, 0.41, 0.68, 0.84, 0.944, 0.985, 0.999])
        w = np.array([0.58, 0.98, 1, 0.91, 0.68, 0.41, 0.062])
    elif short:
        t = np.array([0, 0.52, 0.84, 0.999])
        w = np.array([0.57, 1, 0.61, 0.025])
    else:
        t = np.array([0, 0.19, 0.41, 0.62, 0.76, 0.88, 0.958, 0.984, 1])
        w = np.array([0.49, 0.89, 1, 0.94, 0.84, 0.7, 0.47, 0.29, 0.025])
        if primary:
            w *= [1, 1, 1, 0.92, 0.79, 0.69, 0.72, 0.68, 1]
    if flight:
        w[0] = 0.15
    across = unit(across)
    n = unit(np.cross(across, d))
    if guide is not None and n @ guide < 0:
        n = -n
    x = np.array([-1.0, 0.0, 1.0])
    c = root + d * t[:, None] + np.outer(t * (1 - t), n * 4 * bend)
    camber = 0.00019 if flight else wide * 0.14
    p = (
        c[:, None, :]
        + np.outer(w * wide, x)[:, :, None] * across
        + np.outer(w * camber, 1 - x * x)[:, :, None] * n
    )
    uv = np.stack(np.meshgrid(x * 0.498 + 0.5, t * 0.996 + 0.002), 2).reshape(-1, 2)
    # The second half of the atlas carries the dark flight feathers.
    uv[:, 0] = (uv[:, 0] + (color[0] < 0.25)) * 0.5
    normals = None
    if flight:
        # Keep the convex sheen at a sub-millimetre geometric thickness.
        normals = np.tile(unit(n + np.outer(x, across) * 0.24), (len(t), 1))
    if guide is not None:
        normals = unit(n * 0.24 + guide * 0.76 + np.outer(x, across) * 0.12)
        normals = np.tile(normals, (len(t), 1))
    rig.add(
        mat,
        p.reshape(-1, 3),
        grid(len(t), 3, n @ np.cross(across, d) < 0),
        bone,
        uv,
        color=color,
        normal=normals,
    )


def wings(rig, mat, rng):
    brown = vec(0.072, 0.041, 0.027)
    black = vec(0.028, 0.017, 0.013)
    mantle = rig.material("Coverts", rough=0.84, double=True)
    rig.doc["materials"][mantle]["pbrMetallicRoughness"]["baseColorTexture"] = rig.texture(
        "Coverts"
    )
    lengths = {
        "Primary": [0.398, 0.456, 0.492, 0.479, 0.381],
        "Secondary": [0.328, 0.356, 0.382],
        "Tertial": [0.3],
        "Alula": [0.141],
    }
    for side, s in SIDES:
        leading_edge(rig, mantle, side, s)
        # One shingle order across the entire fan. The 22 long feathers
        # and both rows of coverts on either side each have their own
        # depth band. A yaw about their shared normal cannot invert them.
        for group, start in [("Primary", 12), ("Secondary", 3), ("Tertial", 0), ("Alula", 22)]:
            for j, L in enumerate(lengths[group]):
                name = group + str(j + 1)
                key = name + "_" + side
                root, q = fan(s, name, 0)
                primary = group == "Primary"
                alula = group == "Alula"
                num = 2 if primary else 3
                for m in range(num):
                    k = m - (num - 1) * 0.5
                    dy = s * k * (7.8 if primary else 3.5)
                    rank = start + num * j + m
                    depth = (10.5 - rank) * 0.00038
                    if alula:
                        depth += 0.028
                    offset = vec(s * k * (0.012 if primary else 0.024), depth, 0)
                    length = (
                        L
                        + rng.uniform(-0.009, 0.009)
                        + (k * [0.025, 0.028, 0.007, -0.047, -0.117][j] if primary else 0)
                    )
                    vane = q @ rotation(0, -dy)
                    width = 0.057 if primary else 0.053
                    if alula:
                        width = 0.023
                    a = root + q @ offset
                    card(
                        rig,
                        mat,
                        key,
                        a,
                        -vane[:, 2] * length,
                        vane[:, 0],
                        width,
                        black * rng.uniform(0.8, 1.4) if primary else brown * 0.71,
                        primary,
                        bend=0,
                        flight=True,
                    )
                    if alula:
                        continue
                    for row, (fraction, layer) in enumerate(
                        [(0.60, 1), (0.36, 2), (0.58, -1), (0.33, -2)]
                    ):
                        start_point = a + q @ vec(s * 0.004 * (row % 2), layer * 0.0086, 0.008)
                        card(
                            rig,
                            mat,
                            key,
                            start_point,
                            -vane[:, 2] * length * fraction,
                            vane[:, 0],
                            width * 1.1,
                            brown * rng.uniform(0.99, 1.67),
                            short=True,
                            bend=0,
                            flight=True,
                        )
    for j in range(12):
        k = j - 5.5
        a = vec(k * 0.007, 0.245 - 0.005 * abs(k), -0.235)
        q = rotation(-24 + rng.uniform(-1.5, 1.5), k * -1.38)
        card(
            rig,
            mat,
            "Tail" + str(j // 4 + 1),
            a,
            -q[:, 2] * (0.438 - 0.007 * abs(k)),
            q[:, 0],
            0.044,
            vec(1, 0.95, 0.84) * rng.uniform(0.83, 1),
            bend=0.016,
        )


def leading_edge(rig, mat, side, s):
    # A single cambered sleeve from the shoulder to the hand.
    # Position each rib between the same landmarks as the flight feathers.
    # Keep the full chord when the outboard stations gather in the fold.
    basis = plane(s, 0)[1]
    joints = [key + "_" + side for key in WING]
    steps = 24
    points, uv, colors, weights = [], [], [], []
    ribs = [
        # arm station, leading edge offset, chord, thickness radius
        (0.00, 0.048, 0.154, 0.029),
        (0.34, 0.082, 0.207, 0.041),
        (0.68, 0.101, 0.241, 0.043),
        (1.00, 0.115, 0.258, 0.044),
        (1.45, 0.118, 0.254, 0.044),
        (2.00, 0.114, 0.248, 0.044),
        (2.42, 0.110, 0.225, 0.043),
        (2.78, 0.094, 0.187, 0.041),
        (3.00, 0.079, 0.158, 0.038),
        (3.09, 0.079, 0.116, 0.029),
        (3.16, 0.045, 0.058, 0.016),
        (3.19, 0.022, 0.005, 0.002),
    ]
    for i, (station, z, chord, radius) in enumerate(ribs):
        w = np.maximum(0, 1 - abs(np.arange(4) - min(3, station)))
        origin = w @ np.array([rig.pts[key] for key in joints])
        dx = max(0, station - 3) * 0.35 - 0.035 * np.sin(min(1, station / 2.4) * np.pi)
        hollow = 0.017 * np.exp(-(((station - 0.92) / 0.42) ** 2))
        for k in range(steps):
            angle = 2 * np.pi * k / steps
            u = (1 - np.cos(angle)) * 0.5
            y = radius * np.sin(angle) * (1.22 - 0.46 * u) - hollow - 0.018 * (1 - u) ** 3
            points.append(origin + basis @ vec(s * dx, y, z - chord * u))
            weights.append(w)
            shade = 1.27 - 0.42 * u
            colors.append([shade] * 3)
            uv.append(
                [
                    0.04 + 0.78 * i / (len(ribs) - 1) + 0.15 * u,
                    0.08 + 0.88 * min(k, steps - k) * 2 / steps,
                ]
            )
    key = dict(zip(joints, np.array(weights).T))
    rig.add(mat, points, grid(len(ribs), steps, s < 0, True), key, uv, colors)


def ruff(rig, mat, rng, points, faces):
    # Only the small crown feathers move rigidly with the skull. The
    # throat fringe grows from the weighted mantle in the game.
    bvh = BVHTree.FromPolygons(points.tolist(), faces.tolist(), all_triangles=True)
    for row, (y, n, length, width) in enumerate(
        [
            (0.775, 47, 0.043, 0.012),
            (0.803, 45, 0.037, 0.011),
            (0.833, 38, 0.037, 0.011),
            (0.858, 35, 0.031, 0.011),
            (0.878, 35, 0.028, 0.011),
        ]
    ):
        for j in range(n):
            angle = (j + rng.uniform(-0.26, 0.26) + row * 0.47) * np.pi * 2 / n
            a = vec(np.sin(angle), 0, np.cos(angle))
            h = y + rng.uniform(-0.009, 0.009)
            if a[2] > 0.23:
                continue
            origin = vec(0, h, 0.158 + max(0, h - 0.762) * 0.24)
            hit, normal, _, _ = bvh.ray_cast(origin, a, 0.165)
            if not hit:
                continue
            pos = np.array(hit)
            guide = unit(np.array(normal) * 0.3 + a * 0.7)
            guide = unit(guide + Y * max(0, (h - 0.8) * 9))
            side = unit(np.cross(Y, guide))
            d = -Y - Z * (0.28 + max(0, (h - 0.752) * 11)) + side * rng.uniform(-0.3, 0.3)
            d = unit(d - guide * (d @ guide) + guide * rng.uniform(0.03, 0.24))
            base = vec(0.99, 0.967, 0.92) * rng.uniform(0.72, 1.04)
            card(
                rig,
                mat,
                "Head",
                pos - 0.015 * guide,
                d * length * 0.86 * rng.uniform(0.77, 1.25),
                side,
                width * rng.uniform(0.44, 0.8),
                base,
                short=True,
                bend=0.002,
                guide=guide,
            )
