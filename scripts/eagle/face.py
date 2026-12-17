"""Paired articulated orbital caps, lids, sweeping membrane and horn seam."""

from geometry import grid, vec, np, Y, unit
from anatomy import SIDES, orbit, frame


def face(rig):
    iris = rig.material("Iris", rough=0.42)
    rig.doc["materials"][iris]["pbrMetallicRoughness"]["baseColorTexture"] = rig.texture("Iris")
    pupil = rig.material("Pupil", (0.003, 0.002, 0.0015), 0.44)
    cornea = rig.material("Cornea", (0.43, 0.62, 0.75), 0.075, alpha=0.12)
    lids = rig.material("OrbitalSkin", rough=0.59, double=True)
    third = rig.material("Nictitans", (0.6, 0.76, 0.82), 0.31, alpha=0.89, double=True)
    glint = rig.material("Glint", rough=0.14)
    rig.doc["materials"][glint]["emissiveFactor"] = [1, 0.98, 0.89]
    for side, s in SIDES:
        base = orbit(side)
        q = frame(side)

        def cap(mat, bone, radius, lo, hi, rings, segments=32, offset=0):
            a = np.arange(segments) * np.pi * 2 / segments
            t = np.linspace(lo, hi, rings)[:, None]
            x, y = np.sin(t) * np.cos(a), np.sin(t) * np.sin(a)
            normal = np.stack([x, y, np.cos(t) + x * 0], 2).reshape(-1, 3)
            uv = 0.5 + normal[:, :2] * [0.5, -0.5] / 0.724
            p = base + (normal * radius + offset) @ q.T
            rig.add(
                mat,
                p,
                grid(rings, segments, reverse=True, wrap=True),
                bone + "_" + side,
                uv.clip(0.001, 0.999),
                normal=normal @ q.T,
            )

        cap(pupil, "Eye", 0.018, 0.0002, 0.318, 4)
        cap(iris, "Eye", 0.01798, 0.306, 1.84, 12)
        cap(cornea, "Eye", 0.01831, 0.0001, 1.56, 10)
        for x, y, r in [(-0.0038, 0.0041, 0.00081), (-0.0022, 0.0046, 0.00034)]:
            v = vec(x, y, np.sqrt(0.01834**2 - x * x - y * y))
            cap(glint, "Eye", r, 0.001, 2.1, 4, 10, v)

        # Rotating about X preserves the distance to the cornea. The bottom
        # lid travels farther than the top, like a bird's quick blink.
        for top, key in [(1, "UpperLid"), (-1, "LowerLid")]:
            phi = np.linspace(-1.23, 1.23, 21)
            lat = np.array([0, 0.034, 0.071, 0.11, 0.18, 0.3, 0.49, 0.68, 0.94, 1.28, 1.61, 1.95])[
                :, None
            ]
            edge = (0.485 if top == 1 else 0.742) - 0.235 * phi**2 + s * top * 0.078 * phi
            a = (lat + edge) * top
            n = np.stack([np.sin(phi) + a * 0, np.sin(a) * np.cos(phi), np.cos(a) * np.cos(phi)], 2)
            radii = (
                0.0191 + 0.00033 * np.exp(-(((lat - 0.075) / 0.052) ** 2)) + (0.0001 if top == 1 else 0)
            )
            p = base + (n * radii[:, :, None]).reshape(-1, 3) @ q.T
            c = 0.16 + 0.84 * np.clip(lat * 6, 0, 1) + 0.53 * np.exp(-(((lat - 0.07) / 0.022) ** 2))
            colors = np.repeat(c, len(phi), axis=0) * [0.143, 0.082, 0.038]
            rig.add(lids, p, grid(len(lat), len(phi), top < 0), key + "_" + side, color=colors)
        phi = np.linspace(-1.21, 1.21, 17)
        lon = np.linspace(-1.46, -3.95, 16)[:, None] * s - s * 0.09 * phi
        p = np.stack([np.sin(lon) * np.cos(phi), np.sin(phi) + 0 * lon, np.cos(lon) * np.cos(phi)], 2)
        rig.add(third, base + 0.01872 * p.reshape(-1, 3) @ q.T, grid(16, 17, s > 0), "ThirdLid_" + side)


def gape(rig, mat, p, ids, f, uv, n, weights, jaw):
    """Intersect the textured shell with the curved cutting edge of the bill.

    A face-centre split makes steps in the mouth at full screen. Clip the
    straddling triangles in barycentric coordinates so UVs stay continuous
    and the dark lining follows the exact same weights as both cut edges.
    """
    _, y, z = p.T
    gap = y - np.interp(
        z, [0.266, 0.287, 0.31, 0.33, 0.36, 0.38], [0.799, 0.801, 0.798, 0.794, 0.786, 0.782]
    )
    d = gap[ids[f]]
    active = jaw[ids[f]].max(1) > 0
    low = (d.max(1) <= 0) & active
    cut = (d.min(1) < 0) & (d.max(1) > 0) & active
    lower = weights.copy()
    lower[:, rig.index["UpperBill"]] -= jaw
    lower[:, rig.index["LowerBill"]] += jaw
    for keep, w in [(~(low | cut), weights), (low, lower)]:
        idx, inv = np.unique(f[keep], return_inverse=True)
        j = ids[idx]
        rig.add(mat, p[j], inv.reshape(-1, 3), w[j], uv[idx], normal=n[j])

    lining = rig.material("Gape", (0.029, 0.007, 0.004), 0.82, double=True)
    # The recessed mouth stays in shadow even in the upward snow glare.
    rig.doc.setdefault("extensionsUsed", []).append("KHR_materials_unlit")
    rig.doc["materials"][lining]["extensions"] = {"KHR_materials_unlit": {}}
    corners = np.eye(3)
    for tri, distance in zip(f[cut], d[cut]):
        j = ids[tri]
        above, below, edge = [], [], []
        for i in range(3):
            a, c = distance[i - 1], distance[i]
            if (a < 0) != (c < 0):
                t = a / (a - c)
                point = corners[i - 1] * (1 - t) + corners[i] * t
                above.append(point)
                below.append(point)
                edge.append(point)
            (below if c < 0 else above).append(corners[i])
        for polygon, w in [(above, weights), (below, lower)]:
            B = np.array(polygon)
            faces = [(0, i, i + 1) for i in range(1, len(B) - 1)]
            rig.add(mat, B @ p[j], faces, B @ w[j], B @ uv[tri], normal=unit(B @ n[j]))
        B = np.repeat(edge, 2, axis=0)
        normal = unit(B @ n[j])
        pts = B @ p[j] - normal * 0.00009 + np.outer([1, -1, 1, -1], Y * 0.000035)
        influence = B @ weights[j]
        influence[1::2] = B[1::2] @ lower[j]
        rig.add(lining, pts, [(0, 1, 2), (2, 1, 3)], influence, normal=normal)
