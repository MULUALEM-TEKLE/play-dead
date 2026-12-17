"""Broad remiges and smaller coverts. Each vane is locked to one deform bone."""

from geometry import np, vec, Y, Z, unit, grid, rotation, tube
from anatomy import SIDES, WING, FOLD, fan
from mathutils.bvhtree import BVHTree


def card(
    rig, mat, bone, root, d, across, wide, color, primary=False, short=False, bend=0.006, guide=None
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
    across = unit(across)
    n = unit(np.cross(across, d))
    if guide is not None and n @ guide < 0:
        n = -n
    x = np.array([-1.0, 0.0, 1.0])
    c = root + d * t[:, None] + np.outer(t * (1 - t), n * 4 * bend)
    p = (
        c[:, None, :]
        + np.outer(w * wide, x)[:, :, None] * across
        + np.outer(w * wide * 0.14, 1 - x * x)[:, :, None] * n
    )
    uv = np.stack(np.meshgrid(x * 0.498 + 0.5, t * 0.996 + 0.002), 2).reshape(-1, 2)
    # The second half of the atlas carries the dark flight feathers.
    flight = color[0] < 0.25
    uv[:, 0] = (uv[:, 0] + flight) * 0.5
    normals = None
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
    arm = rig.material("LeadingEdge", (0.037, 0.022, 0.015), 0.85)
    mantle = rig.material("Coverts", rough=0.84, double=True)
    rig.doc["materials"][mantle]["pbrMetallicRoughness"]["baseColorTexture"] = rig.texture("Coverts")
    for side, s in SIDES:
        leading_edge(rig, mantle, side, s)
        for i, k in enumerate(["Shoulder", "Elbow", "Wrist"]):
            nxt = list(WING)[i + 1]
            a, b = [np.array(FOLD[key]) * [s, 1, 1] for key in [k, nxt]]
            r = [0.039, 0.035, 0.026][i]
            tube(
                rig,
                arm,
                [a + (b - a) * t for t in [-0.09, 0, 0.4, 0.9, 1, 1.08]],
                np.array([0.002, 0.87, 1, 0.79, 0.7, 0.002]) * r,
                k + "_" + side,
                n=10,
                axis=Y,
            )
        for group, count in [("Primary", 5), ("Secondary", 3), ("Tertial", 1), ("Alula", 1)]:
            for j in range(count):
                key = group + str(j + 1) + "_" + side
                root, q = fan(s, group, j, 0)
                primary = group == "Primary"
                alula = group == "Alula"
                L = {
                    "Primary": [0.398, 0.456, 0.492, 0.479, 0.381],
                    "Secondary": [0.328, 0.356, 0.382],
                    "Tertial": [0.3],
                    "Alula": [0.141],
                }[group][j]
                num = 2 if primary else 3
                for m in range(num):
                    k = m - (num - 1) * 0.5
                    dy = s * k * (9 if primary else 4)
                    offset = vec(s * k * (0.015 if primary else 0.034), k * 0.004, 0)
                    length = (
                        L
                        + rng.uniform(-0.009, 0.009)
                        + (k * [0.025, 0.028, 0.007, -0.047, -0.117][j] if primary else 0)
                    )
                    d = rotation(0, -dy) @ (-Z * length)
                    width = 0.057 if primary else 0.053
                    if alula:
                        width = 0.023
                    a = root + q @ offset
                    card(
                        rig,
                        mat,
                        key,
                        a,
                        q @ d,
                        q @ rotation(0, -dy)[:, 0],
                        width,
                        black * rng.uniform(0.8, 1.4) if primary else brown * 0.71,
                        primary,
                        bend=0.015,
                    )
                    # Stagger the upper and underwing coverts. Their roots are
                    # buried in the leading edge and the short row overlaps the long.
                    if alula:
                        continue
                    for row, (fraction, height) in enumerate(
                        [(0.66, 0.011), (0.43, 0.023), (0.62, -0.016), (0.36, -0.029)]
                    ):
                        start = a + q @ vec(s * 0.004 * (row % 2), height, 0.034 - 0.012 * (row % 2))
                        card(
                            rig,
                            mat,
                            key,
                            start,
                            q @ d * fraction,
                            q[:, 0],
                            width * 1.1,
                            brown * rng.uniform(0.99, 1.67),
                            short=True,
                            bend=0.013 * np.sign(height),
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
    # Cambered sleeve across the arm. Anchor each section to the same fan
    # as the underlying quills, then bring it back into folded bind space.
    ribs = [
        ("Tertial", 0, 0.136, 0.101, 0.179, 0.033),
        ("Tertial", 0, 0.214, 0.122, 0.263, 0.052),
        ("Secondary", 0, 0.325, 0.098, 0.245, 0.054),
        ("Secondary", 1, 0.422, 0.118, 0.254, 0.05),
        ("Secondary", 2, 0.50, 0.153, 0.262, 0.044),
        ("Primary", 0, 0.554, 0.165, 0.247, 0.043),
        ("Primary", 1, 0.615, 0.169, 0.212, 0.04),
        ("Primary", 2, 0.675, 0.158, 0.183, 0.034),
        ("Primary", 3, 0.725, 0.15, 0.13, 0.025),
        ("Primary", 4, 0.795, 0.12, 0.038, 0.007),
    ]
    pts, uv, colors, names = [], [], [], []
    steps = 18
    for i, (group, j, x, z, chord, radius) in enumerate(ribs):
        a, f = fan(s, group, j, 0)
        b, g = fan(s, group, j, 1)
        for k in range(steps):
            angle = 2 * np.pi * k / steps
            u = (1 - np.cos(angle)) * 0.5
            y = 0.566 + radius * np.sin(angle) * (1.32 - 0.75 * u) + 0.014 * np.sin(np.pi * u)
            point = vec(s * x, y, z - chord * u)
            pts.append(a + f @ g.T @ (point - b))
            names.append(group + str(j + 1) + "_" + side)
            shade = 1.27 - 0.42 * u
            colors.append([shade] * 3)
            uv.append([0.02 + 0.96 * i / (len(ribs) - 1), 0.01 + 0.98 * u])
    key = {name: (np.array(names) == name) for name in set(names)}
    rig.add(mat, pts, grid(len(ribs), steps, s < 0, True), key, uv, colors)


def ruff(rig, mat, rng, points, faces):
    bvh = BVHTree.FromPolygons(points.tolist(), faces.tolist(), all_triangles=True)
    for row, (y, n, length, width) in enumerate(
        [
            (0.66, 41, 0.067, 0.017),
            (0.688, 46, 0.081, 0.017),
            (0.716, 44, 0.075, 0.016),
            (0.746, 50, 0.061, 0.014),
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
            if h > 0.764 and a[2] > 0.23:
                continue
            origin = vec(0, h, 0.158 + max(0, h - 0.762) * 0.24)
            hit, normal, _, _ = bvh.ray_cast(origin, a, 0.165)
            if not hit:
                continue
            pos = np.array(hit)
            guide = unit(np.array(normal) * 0.3 + a * 0.7)
            if row >= 4:
                guide = unit(guide + Y * max(0, (h - 0.8) * 9))
            side = unit(np.cross(Y, guide))
            d = -Y - Z * (0.28 + max(0, (h - 0.752) * 11)) + side * rng.uniform(-0.3, 0.3)
            d = unit(d - guide * (d @ guide) + guide * rng.uniform(0.03, 0.24))
            bone = "Head" if row >= 4 else f"Hackle{round(angle*4/np.pi)%8}"
            base = vec(0.99, 0.967, 0.92) * rng.uniform(0.72, 1.04)
            card(
                rig,
                mat,
                bone,
                pos - (0.015 if row > 2 else 0.009) * guide,
                d * length * 0.86 * rng.uniform(0.77, 1.25),
                side,
                width * rng.uniform(0.44, 0.8),
                base,
                short=True,
                bend=0.002,
                guide=guide,
            )
