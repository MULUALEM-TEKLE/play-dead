"""Paired articulated orbital caps, lids, sweeping membrane and horn seam."""

from geometry import grid, vec, np, Y, unit
from anatomy import SIDES, orbit, frame
from detail import seam


def face(rig):
    iris = rig.material("Iris", rough=0.42)
    rig.doc["materials"][iris]["pbrMetallicRoughness"]["baseColorTexture"] = rig.texture("Iris")
    pupil = rig.material("Pupil", (0.003, 0.002, 0.0015), 0.44)
    cornea = rig.material("Cornea", (0.43, 0.62, 0.75), 0.075, alpha=0.12)
    lids = rig.material("OrbitalSkin", rough=0.59, double=True)
    third = rig.material("Nictitans", (0.6, 0.76, 0.82), 0.31, alpha=0.89, double=True)
    for side, s in SIDES:
        q = frame(side)
        # Recess the optical surface without moving the gaze landmarks.
        base = orbit(side) - q[:, 2] * 0.00135

        def cap(mat, bone, radius, lo, hi, rings, segments=36):
            a = np.arange(segments) * np.pi * 2 / segments
            t = np.linspace(lo, hi, rings)[:, None]
            x, y = np.sin(t) * np.cos(a), np.sin(t) * np.sin(a)
            normal = np.stack([x, y, np.cos(t) + x * 0], 2).reshape(-1, 3)
            uv = 0.5 + normal[:, :2] * [0.5, -0.5] / 0.752
            p = base + (normal * radius) @ q.T
            rig.add(
                mat,
                p,
                grid(rings, segments, reverse=True, wrap=True),
                bone + "_" + side,
                uv.clip(0.001, 0.999),
                normal=normal @ q.T,
            )

        cap(pupil, "Eye", 0.018, 0.0002, 0.318, 4)
        # Stop behind the canthi, before the cap can show inside the
        # open gape. Keep the same angular spacing on the exposed rings.
        iris_step = (1.84 - 0.306) / 11
        cap(iris, "Eye", 0.01798, 0.306, 0.306 + 8 * iris_step, 9)
        cap(cornea, "Eye", 0.01831, 0.0001, 1.56, 10)

        # Rotating about X preserves the distance to the cornea. The bottom
        # lid travels farther than the top, like a bird's quick blink.
        for top, key in [(1, "UpperLid"), (-1, "LowerLid")]:
            # Continue past the visible canthi to the equator of the
            # globe. The lids overlap there even in a grazing view.
            phi = np.linspace(-1.565, 1.565, 39)
            u = np.clip(s * phi, -1.13, 1.13)
            lat = np.array([0, 0.026, 0.049, 0.081, 0.115, 0.16, 0.24, 0.37, 0.56, 0.8, 1.11, 1.52])[
                :, None
            ]
            # The raised upper shelf shadows the pupil. Both margins turn
            # under the feathers at the canthi, enclosing the oblique view.
            edge = (0.36 if top == 1 else 0.727) - (0.344 if top == 1 else 0.656) * u**2
            edge += top * (0.122 * u + 0.022 * np.cos(6 * u + 0.59))
            edge += 0.009 * np.sin(u * 20 + 1) + 0.005 * np.cos(u * 32)
            edge -= 0.093 * np.clip((abs(u) - 0.68) / 0.35, 0, 1) ** 2
            edge -= 0.13 * np.clip((u - 0.67) / 0.28, 0, 1) ** 2
            a = (lat + edge) * top
            n = np.stack([np.sin(phi) + a * 0, np.sin(a) * np.cos(phi), np.cos(a) * np.cos(phi)], 2)
            # A narrow shaded upper lip tucks beneath the brow. On the
            # lower lid, the ridge broadens and curls up near the temple.
            taper = np.clip(1 - ((u - 0.09) / 1.04) ** 2, 0, 1)
            breadth = taper * (0.86 + 0.19 * np.sin(5 * u) + 0.07 * np.sin(19 * u))
            if top == 1:
                breadth *= 0.36 + 0.43 * np.clip(u + 0.2, 0, 1)
            crest = 0.045 + 0.071 * breadth
            roll = np.exp(-(((lat - crest) / (0.017 + 0.052 * breadth)) ** 2)) * breadth
            radii = (0.01877 if top == 1 else 0.01896) + 0.00031 * roll
            p = base + (n * radii[:, :, None]).reshape(-1, 3) @ q.T
            # A dark tear line, a roll of yellow skin, then the dull
            # palpebral fold. Let the gold fade into both corners.
            fleck = 1 + 0.18 * np.sin(45 * phi + 47 * lat) + 0.12 * np.cos(22 * phi - 39 * lat)
            # Feather-coloured skin returns at the canthi. Keep the
            # crease continuous into the covered portion of the lid.
            outer = np.clip((abs(phi) - 0.79) / 0.57, 0, 1)
            fold = np.clip((lat - 0.056) * 4.2 + outer**2, 0, 1)
            colors = [0.016, 0.007, 0.002] + fold[..., None] * [0.38, 0.237, 0.082]
            colors += roll[..., None] * [1.06, 0.59, 0.043]
            if top == 1:
                colors *= 0.75 + 0.16 * np.clip(u, 0, 1)[:, None]
            join = np.clip(lat * 2.3 + outer * 1.17 - 0.43, 0, 1)[..., None]
            scales = 1 + 0.26 * np.sin(67 * lat + 21 * u) * np.cos(35 * u - 2 * np.sin(18 * lat))
            colors += join * (scales[..., None] * [0.53, 0.36, 0.145] - colors)
            colors *= fleck[..., None]
            colors = colors.reshape(-1, 3)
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
    gap = seam(y, z)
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

    lining = rig.material("Gape", (0.066, 0.009, 0.006), 0.82, double=True)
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
