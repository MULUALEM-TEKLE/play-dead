"""Corneal domes, radial irises, sliding lids, palate, teeth and tongue."""

import numpy as np

from glb import unit

eyes = [[0.073, 0.818, 0.5295], [-0.047, 0.819, 0.5315]]
tau = np.pi * 2


def grid(p, reverse=False, wrap=False):
    m, n = p.shape[:2]
    a = np.arange(m * n).reshape(m, n)
    if wrap:
        a = np.column_stack((a, a[:, 0]))
    i, j, k, l = [q.ravel() for q in (a[:-1, :-1], a[:-1, 1:], a[1:, 1:], a[1:, :-1])]
    faces = np.stack([i, j, k, i, k, l], 1).reshape(-1, 3)
    return faces[:, ::-1] if reverse else faces


def piece(rig, mat, p, f, bone, rgb=None, n=None, blend=None):
    p = p.reshape(-1, 3)
    w = np.zeros((len(p), len(rig.names)))
    w[:, bone] = 1
    if blend is not None:
        w[:, 32] = np.broadcast_to(blend, (len(p),))
        w[:, 25] = 1 - w[:, 32]
    obj = dict(material=mat, p=p, f=f, weights=w)
    if rgb is not None:
        obj["color"] = np.column_stack((rgb.reshape(-1, 3), np.ones(len(p))))
    if n is not None:
        obj["n"] = n.reshape(-1, 3)
    return obj


def merge(pieces):
    offset = 0
    faces = []
    for item in pieces:
        faces.append(item["f"] + offset)
        offset += len(item["p"])
    out = {
        k: np.concatenate([part[k] for part in pieces])
        for k in pieces[0]
        if k not in ["material", "f"]
    }
    return dict(**out, material=pieces[0]["material"], f=np.concatenate(faces))


def ellipsoid(rig, mat, center, radii, bone, segments=14, rows=8):
    a, b = np.meshgrid(
        np.arange(segments) * tau / segments, np.linspace(0.001, np.pi - 0.001, rows + 1)
    )
    d = np.stack([np.cos(a) * np.sin(b), np.sin(a) * np.sin(b), np.cos(b)], 2)
    return piece(rig, mat, d * radii + center, grid(d, True, True), bone, n=unit(d / radii))


def face_parts(rig):
    iris = rig.material("Iris", rough=0.26)
    pupil = rig.material("Pupil", (0.002, 0.0013, 0.001), rough=0.19)
    cornea = rig.material("Cornea", (0.115, 0.158, 0.185), rough=0.08, alpha=0.045)
    eyelid = rig.material("Lids", rough=0.63, double=True)
    glint = rig.material("Catchlight", (0.78, 0.85, 0.84), rough=0.11)
    parts = {mat: [] for mat in (iris, pupil, cornea, eyelid, glint)}
    for i, center in enumerate(eyes):
        sign = 1 if i == 0 else -1
        bone = 33 + i
        # Slightly divergent visual axes, as on the source. Glaze is a
        # second, steeper cap, just clear of the pupil and iris beneath it.
        gaze = unit(np.array([sign * 0.065, -0.087, 1.0]))
        horizontal = unit(np.cross([0, 1, 0], gaze))
        frame = np.stack([horizontal, np.cross(gaze, horizontal), gaze])
        for mat, angles in [
            (
                iris,
                [
                    0.368,
                    0.395,
                    0.48,
                    0.56,
                    0.63,
                    0.683,
                    0.72,
                    0.76,
                    0.84,
                    1,
                    1.3,
                    1.7,
                    2.2,
                    2.7,
                    3.1415,
                ],
            ),
            (pupil, [0.0001, 0.12, 0.25, 0.372]),
            (cornea, [0.0001, 0.16, 0.32, 0.47, 0.6, 0.71, 0.83, 0.92]),
        ]:
            a, b = np.meshgrid(np.arange(36) * tau / 36, angles)
            d = np.stack([np.cos(a) * np.sin(b), np.sin(a) * np.sin(b), np.cos(b)], 2) @ frame
            radius = 0.01695 + (0.00025 + 0.00077 * (1 - b / 0.94) ** 1.4 if mat == cornea else 0)
            pos = d * np.broadcast_to(radius, b.shape)[:, :, None] + center
            color = None
            if mat == iris:
                # Burnt amber at the pupil, dark limbal ring and warm sclera.
                palette = [
                    [0.024, 0.008, 0.004],
                    [0.135, 0.05, 0.012],
                    [0.216, 0.084, 0.022],
                    [0.184, 0.071, 0.018],
                    [0.123, 0.038, 0.007],
                    [0.043, 0.011, 0.004],
                    [0.011, 0.005, 0.002],
                    [0.019, 0.009, 0.005],
                    [0.039, 0.021, 0.014],
                    [0.052, 0.027, 0.016],
                    [0.044, 0.021, 0.013],
                ] + [[0.095, 0.061, 0.048]] * 4
                fiber = 1 + 0.18 * np.sin(a * 13) + 0.105 * np.cos(a * 17) - 0.24 * np.sin(a)
                color = np.array(palette)[:, None, :] * fiber[:, :, None]
            parts[mat].append(piece(rig, mat, pos, grid(pos, True, True), bone, color, n=d))
        for x, y, r in [(-0.0038, 0.0036, 0.00125), (-0.0012, 0.004, 0.00057)]:
            z = np.sqrt(0.01768**2 - x * x - y * y)
            parts[glint].append(
                ellipsoid(
                    rig, glint, np.array([x, y, z]) @ frame + center, [r, r, r * 0.4], bone, 8, 4
                )
            )
        for upper in (True, False):
            # Both rims have the same curved seam at full closure. Unlike
            # a linear morph they sweep around the ball, even at half blink.
            s = 1 if upper else -1
            offsets = [-0.016, 0, 0.041, 0.087, 0.133, 0.23, 0.40, 0.59, 0.86, 1.18, 1.6, 2.0]
            widths = [
                0.0179,
                0.01854,
                0.01878,
                0.01873,
                0.0185,
                0.01856,
                0.0189,
                0.0193,
                0.0197,
                0.02,
                0.019,
                0.018,
            ]
            x, t = np.meshgrid(np.linspace(-1.54, 1.54, 23), offsets)
            phi = -0.139 + 0.085 * sign * np.sin(x) + s * t + np.radians(31 if upper else -17)
            rho = np.array(widths)[:, None]
            p = (
                np.stack([np.sin(x), np.cos(x) * np.sin(phi), np.cos(x) * np.cos(phi)], 2)
                * rho[:, :, None]
            )
            col = [
                [0.014, 0.006, 0.004],
                [0.009, 0.004, 0.002],
                [0.013, 0.005, 0.004],
                [0.028, 0.011, 0.005],
                [0.026, 0.011, 0.006],
                [0.035, 0.013, 0.006],
                [0.039, 0.014, 0.007],
                [0.054, 0.021, 0.009],
            ]
            col += [col[-1]] * 4
            color = np.array(col)[:, None, :] * (1 + 0.085 * np.cos(x * 23 + t * 3))[:, :, None]
            parts[eyelid].append(
                piece(rig, eyelid, p + center, grid(p, not upper), (41 if upper else 43) + i, color)
            )
    rig.mesh("Eyes", [merge(parts[k]) for k in (iris, pupil, glint)])
    rig.mesh("Lids", [merge(parts[eyelid])])
    rig.mesh("Corneas", [merge(parts[cornea])])


def mouth(rig, ring, smooth):
    lining = rig.material("Mouth", rough=0.55, double=True)
    tongue = rig.material("Tongue", rough=0.39, double=True)
    tooth = rig.material("Ivory", (0.65, 0.51, 0.33), rough=0.31, double=True)
    # Walk around the actual split in the source mesh and pull two sets
    # of lips inwards. Seal the soft palate to a shared point in the throat.
    center = [0.014, 0.675, 0.529]
    pieces = []
    for lower in (False, True):
        s = -1 if lower else 1
        t = np.array([0, 0.025, 0.068, 0.145, 0.29, 0.54, 0.8, 1])[:, None, None]
        rows = ring[None, :, :] * (1 - t) + np.array(center) * t
        rows[:, :, 1] += s * np.array([0, 0.0017, 0.0027, 0.002, 0.001, 0.003, 0.004, 0])[:, None]
        rows[:, :, 1] += np.sin(np.pi * t[:, :, 0]) * 0.002
        jaw_mix = smooth(0.528, 0.573, rows[:, :, 2]) if lower else np.zeros(rows.shape[:2])
        # Bring both sets of weights back to the skull at the mouth corners.
        jaw_mix *= 1 - smooth(0.55, 1, t[:, :, 0])
        rgb = [
            [0.022, 0.009, 0.007],
            [0.018, 0.006, 0.005],
            [0.028, 0.009, 0.007],
            [0.039, 0.011, 0.009],
            [0.055, 0.012, 0.012],
            [0.024, 0.003, 0.004],
            [0.015, 0.002, 0.003],
            [0.006, 0.001, 0.001],
        ]
        count = rows.shape[1]
        apex = (len(rows) - 1) * count
        faces = grid(rows, lower)
        faces[faces >= apex] = apex
        faces = faces[(faces == apex).sum(1) < 2]
        colors = np.broadcast_to(np.array(rgb)[:, None, :], rows.shape)
        pieces.append(
            piece(
                rig,
                lining,
                rows.reshape(-1, 3)[: apex + 1],
                faces,
                25,
                colors.reshape(-1, 3)[: apex + 1],
                blend=jaw_mix.ravel()[: apex + 1],
            )
        )
    rig.mesh("Lips", [merge(pieces)])
    # Tongue has a centre groove and a dark root. Flatten and curl the tip.
    a, t = np.meshgrid(np.linspace(-1, 1, 19), np.linspace(0, 1, 17))
    width = 0.024 * np.sqrt(1 - t**6)
    x = 0.014 + width * a
    y = 0.67 + 0.0085 * (1 - a * a) - 0.002 * np.exp(-a * a * 24) + 0.003 * t**4
    z = 0.538 + 0.067 * t - 0.005 * a * a
    top = np.stack([x, y, z], 2)
    bottom = top.copy()
    bottom[:, :, 1] -= 0.008 * (1 - a * a) * (1 - t**6)
    surface = np.concatenate([top, bottom[::-1]])
    color = (0.49 + 0.50 * t - 0.1 * np.exp(-a * a * 35))[:, :, None] * np.array(
        [0.49, 0.103, 0.097]
    )
    color = np.concatenate([color, color[::-1] * 0.5])
    rig.mesh("Tongue", [piece(rig, tongue, surface, grid(surface, True), 32, color)])
    teeth = []
    for s in (-1, 1):
        for lower in (False, True):
            for k in range(5):
                fang = k == 4
                cx = 0.014 + s * (0.026 if fang else 0.0036 + 0.0061 * k)
                cz = (
                    (0.594 if lower else 0.603)
                    if fang
                    else (0.613 if lower else 0.62) - k * k * 0.00086
                )
                base_y = 0.664 if lower else 0.683
                length = (0.022 if lower else 0.024) if fang else 0.012
                a, t = np.meshgrid(np.arange(8) * tau / 8, [0, 0.27, 0.56, 0.81, 0.95, 1])
                radius = (0.0057 if fang else 0.00345) * (1 - t ** (1.4 if fang else 4)) ** 0.57
                p = np.stack(
                    [
                        cx + radius * np.cos(a) - s * 0.0019 * t,
                        base_y + length * t * (1 if lower else -1),
                        cz + radius * np.sin(a) - (0.003 if fang else 0.0006) * t**2,
                    ],
                    2,
                )
                teeth.append(piece(rig, tooth, p, grid(p, lower, True), 32 if lower else 25))
    rig.mesh("Teeth", [merge(teeth)])
