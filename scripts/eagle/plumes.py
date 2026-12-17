"""Rigid wing feathers, overlapping rectrices and contour plumage."""

from geometry import np, vec, Y, Z, unit, grid, rotation
from anatomy import SIDES, WING, plane, fan
from mathutils.bvhtree import BVHTree


class Mantle:
    """Bind the fine head feathers to the same triangles as the short down."""

    def __init__(self, points, faces, normals, weights):
        self.bvh = BVHTree.FromPolygons(points.tolist(), faces.tolist(), all_triangles=True)
        self.points, self.faces = points, faces
        self.normals, self.weights = normals, weights

    def comb(self, p, direction, wide):
        # Project each rib independently. One rigid head joint would pull
        # the roots clear of the neck when the skull yaws during a stare.
        hits = [self.bvh.find_nearest(point) for point in p.reshape(-1, 3)]
        surface = np.array([h[0] for h in hits])
        tri = self.faces[[h[2] for h in hits]]
        d = self.points[tri] - surface[:, None]
        areas = np.linalg.norm(np.cross(np.roll(d, 1, 1), np.roll(d, -1, 1)), axis=2)
        bary = areas / areas.sum(1, keepdims=True)
        weights = np.einsum("ij,ijk->ik", bary, self.weights[tri])
        normal = unit(np.einsum("ij,ijk->ik", bary, self.normals[tri]))
        # The root is buried, the folded sides sit below the shaft, and
        # the narrow last row lifts just clear of the underlying mantle.
        lift = np.array([-0.005, -0.0014, 0.0008, 0.0029]) * (0.46 + 85 * wide)
        height = lift[:, None] - np.array([0.0007, 0, 0.0007])
        points = surface + normal * height.reshape(-1, 1)
        normals = unit(normal + np.tile(np.outer([-0.09, 0, 0.09], direction), (4, 1)))
        return points, normals, weights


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
    mantle=None,
    rectrix=False,
):
    if short and guide is None:
        # Rounded overlapping rows of coverts are much wider than hackles.
        t = np.array([0, 0.41, 0.68, 0.84, 0.944, 0.985, 0.999])
        w = np.array([0.58, 0.98, 1, 0.91, 0.68, 0.41, 0.062])
    elif mantle:
        t = np.array([0, 0.45, 0.76, 0.999])
        w = np.array([0.48, 1, 0.60, 0.036])
    elif short:
        t = np.array([0, 0.52, 0.84, 0.999])
        w = np.array([0.57, 1, 0.61, 0.025])
    else:
        t = np.array([0, 0.19, 0.41, 0.62, 0.76, 0.88, 0.958, 0.984, 1])
        w = np.array([0.49, 0.89, 1, 0.94, 0.84, 0.7, 0.47, 0.29, 0.025])
        if primary:
            # Broad bases seal the fan. The outer fingers narrow abruptly
            # beyond the greater coverts, then sweep back to fine points.
            w *= [1, 1.07, 1.04, 0.83, 0.56, 0.46, 0.39, 0.33, 0.35]
        if rectrix:
            w[-4:] = [0.61, 0.35, 0.21, 0.035]
    if flight:
        w[0] = 0.15
    across = unit(across)
    n = unit(np.cross(across, d))
    if guide is not None and n @ guide < 0:
        n = -n
    x = np.array([-1.0, 0.0, 1.0])
    c = root + d * t[:, None] + np.outer(t * (1 - t), n * 4 * bend)
    if primary:
        sign = 1 if bone.endswith("_L") else -1
        c -= np.outer(np.maximum(t - 0.44, 0) ** 2, sign * across * 0.081)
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
    if rectrix:
        # Darken the buried edges and vary the phase of the fine barbs.
        uv[:, 1] = 0.995 - (0.995 - uv[:, 1]) * (0.95 + 0.045 * np.sin(root[0] * 825))
        shade = (0.75 + 0.25 * t[:, None]) * np.array([0.68, 1, 0.81])
        color = shade.reshape(-1, 1) * color
    if flight:
        # Local occlusion at the overlap persists when the vane is small.
        shade = 0.74 + 0.26 * np.clip(t * 1.75, 0, 1)
        color = np.repeat(shade, 3)[:, None] * color
        # Keep the convex sheen at a sub-millimetre geometric thickness.
        normals = np.tile(unit(n + np.outer(x, across) * 0.24), (len(t), 1))
    if mantle:
        p, normals, bone = mantle.comb(p, across, wide)
        # Short feathers meeting the dark breast sit in the shadow of
        # the ruff. Let their edges pick up some of that falloff.
        collar = np.clip((0.671 - p[:, 1]) / 0.035, 0, 1)
        shade = 1 - collar * np.tile([0.52, 0.25, 0.43], len(t))
        color = shade[:, None] * color
    elif guide is not None:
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
    rig.doc["materials"][mantle]["pbrMetallicRoughness"]["baseColorTexture"] = rig.texture("Coverts")
    lengths = {
        "Primary": [0.398, 0.457, 0.516, 0.529, 0.412],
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
                    dy = s * k * ([7.4, 8.1, 9.4, 9.6, 8.7][j] if primary else 3.5)
                    rank = start + num * j + m
                    depth = (10.5 - rank) * 0.00038
                    if alula:
                        depth += 0.028
                    offset = vec(s * k * (0.012 if primary else 0.024), depth, 0)
                    length = (
                        L
                        + rng.uniform(-0.009, 0.009)
                        + (
                            k * [0.025, 0.044, 0.028, -0.042, -0.128][j]
                            if primary
                            else 0.009 * np.sin(rank * 2.17)
                        )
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
                        primary and j >= 1,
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
                            -vane[:, 2] * length * (fraction + 0.021 * np.sin(rank * 1.71 + row * 2.9)),
                            vane[:, 0],
                            width * 1.1,
                            brown * rng.uniform(0.99, 1.67),
                            short=True,
                            bend=0,
                            flight=True,
                        )
    for j in range(12):
        k = j - 5.5
        # A constant mix along each shaft keeps it straight. Blend the
        # yaw across neighbours so no pair splits at the control seams.
        span = k / 5.5
        tail = {"Tail2": 1 - abs(span), "Tail1" if k < 0 else "Tail3": abs(span)}
        a = vec(k * 0.0055, 0.245 - 0.005 * abs(k), -0.235)
        q = rotation(-24 + rng.uniform(-0.43, 0.43), k * -0.96)
        length = 0.444 - 0.066 * span**2 + 0.006 * np.sin(4.2 * j)
        card(
            rig,
            mat,
            tail,
            a,
            -q[:, 2] * length,
            q[:, 0],
            0.039 - 0.004 * abs(span),
            vec(1, 0.95, 0.84) * rng.uniform(0.83, 1),
            bend=0.016,
            rectrix=True,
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


def ruff(rig, mat, rng, points, faces, normals, weights):
    mantle = Mantle(points, faces, normals, weights)
    throat(rig, mat, rng, mantle)
    trousers(rig, mat, rng, mantle.bvh)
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
            hit, normal, _, _ = mantle.bvh.ray_cast(origin, a, 0.165)
            if not hit:
                continue
            pos = np.array(hit)
            guide = unit(np.array(normal) * 0.3 + a * 0.7)
            guide = unit(guide + Y * max(0, (h - 0.8) * 9))
            side = unit(np.cross(Y, guide))
            d = -Y - Z * (0.28 + max(0, (h - 0.752) * 11)) + side * rng.uniform(-0.3, 0.3)
            d = unit(d - guide * (d @ guide) + guide * rng.uniform(0.03, 0.24))
            base = vec(1, 0.98, 0.92) * rng.uniform(0.88, 1.02)
            card(
                rig,
                mat,
                None,
                pos,
                d * length * 0.79 * rng.uniform(0.77, 1.25),
                np.cross(guide, d),
                width * rng.uniform(0.24, 0.54),
                base,
                short=True,
                bend=0.002,
                guide=guide,
                mantle=mantle,
            )


def throat(rig, mat, rng, mantle):
    # Roots disappear into the white mantle. Stagger the exposed tips
    # between rows and comb the cheek tufts back from the commissure.
    for row, (y, count, length, size) in enumerate(
        [
            (0.675, 39, 0.043, 0.008),
            (0.701, 42, 0.055, 0.013),
            (0.733, 46, 0.049, 0.012),
            (0.765, 51, 0.038, 0.011),
        ]
    ):
        for j in range(count):
            a = (j + rng.uniform(-0.28, 0.28) + row * 0.48) * np.pi * 2 / count
            radial = vec(np.sin(a), 0, np.cos(a))
            if radial[2] < -0.49 or (row >= 1 and radial[2] > 0.63):
                continue
            root = vec(0, y + rng.uniform(-0.009, 0.009), 0.15)
            hit, normal, _, _ = mantle.bvh.ray_cast(root, radial, 0.176)
            if hit is None:
                continue
            guide = unit(0.36 * np.array(normal) + 0.64 * radial)
            side = unit(np.cross(Y, guide))
            comb = -Y + side * (np.sin(a) * (0.32 + 0.09 * row) + rng.uniform(-0.31, 0.31))
            d = unit(comb - guide * (comb @ guide) + guide * rng.uniform(0.11, 0.18))
            card(
                rig,
                mat,
                None,
                np.array(hit),
                d * length * rng.uniform(0.53, 1.02),
                np.cross(guide, d),
                size * rng.uniform(0.22, 0.55),
                vec(1, 0.95, 0.81) * rng.uniform(0.81, 1.01),
                short=True,
                bend=0.001,
                guide=guide,
                mantle=mantle,
            )


def trousers(rig, mat, rng, bvh):
    for side, s in SIDES:
        for y, count, bone in [(0.139, 19, "Tarsus"), (0.178, 22, "Shin")]:
            for j in range(count):
                angle = (j + rng.uniform(-0.27, 0.27)) * 2 * np.pi / count
                guide = vec(np.sin(angle), 0, np.cos(angle))
                base = vec(s * 0.077, y + rng.uniform(-0.013, 0.013), -0.041 + s * 0.005)
                hit, _, _, _ = bvh.ray_cast(base, guide, 0.109)
                if hit is None:
                    continue
                d = -Y + guide * rng.uniform(-0.075, 0.093) - Z * rng.uniform(0.04, 0.25)
                card(
                    rig,
                    mat,
                    bone + "_" + side,
                    np.array(hit) - 0.009 * guide,
                    d * rng.uniform(0.035, 0.059),
                    np.cross(Y, guide),
                    rng.uniform(0.008, 0.014),
                    vec(0.071, 0.042, 0.026) * rng.uniform(0.75, 1.24),
                    short=True,
                    bend=0.003,
                    guide=guide,
                )
