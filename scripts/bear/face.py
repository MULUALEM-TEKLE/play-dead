"""Corneal domes, radial irises, sliding lids, palate, teeth and tongue."""

import numpy as np

from glb import unit

eyes = [[0.073, 0.818, 0.5255], [-0.047, 0.819, 0.5275]]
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


def face_parts(rig, lids):
    iris = rig.material("Iris", rough=0.26)
    pupil = rig.material("Pupil", (0.002, 0.0013, 0.001), rough=0.19)
    cornea = rig.material("Cornea", (0.115, 0.158, 0.185), rough=0.08, alpha=0.045)
    material = rig.material("Lids", rough=0.82, coat=True, double=True)
    for patch in lids:
        patch["material"] = material
    glint = rig.material("Catchlight", (0.78, 0.85, 0.84), rough=0.11)
    parts = {mat: [] for mat in (iris, pupil, cornea, glint)}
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
    rig.mesh("Eyes", [merge(parts[k]) for k in (iris, pupil, glint)])
    rig.mesh("Lids", [merge(lids)])
    rig.mesh("Corneas", [merge(parts[cornea])])


def mouth(rig, ring, smooth):
    lining = rig.material("Mouth", rough=0.55, double=True)
    tongue = rig.material("Tongue", rough=0.39, double=True)
    tooth = rig.material("Ivory", (0.63, 0.48, 0.28), rough=0.38, double=True)
    # Walk around the actual split in the source mesh and pull two sets
    # of lips inwards. Seal the soft palate to a shared point in the throat.
    center = [0.014, 0.675, 0.529]
    pieces, throat, throat_weights = [], [], []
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
        # A shared back wall seals the two arches, including the cheeks
        # seen obliquely just as the jaw drops.
        # Return down the two open side seams all the way to the corners.
        throat.append(np.vstack([rows[:5, 0], rows[5], rows[4::-1, -1]]))
        throat_weights.append(np.r_[jaw_mix[:5, 0], jaw_mix[5], jaw_mix[4::-1, -1]])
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
    wall = np.array(throat)
    pieces.append(piece(rig, lining, wall, grid(wall), 25,
                        np.full_like(wall, [0.011, 0.001, 0.002]),
                        blend=np.ravel(throat_weights)))
    # A low gum ridge follows each arcade, dipping around each incisor.
    # The gum moves with the bone that carries the teeth.
    for lower in (True, False):
        s = 1 if lower else -1
        x, a = np.meshgrid(np.linspace(-0.032, 0.032, 43), np.linspace(0, np.pi, 6))
        scallop = -0.00072 * np.cos(2 * np.pi * x / 0.0063)
        rise = (0.0042 + scallop + 0.00038 * np.sin(x * 190)) * smooth(0.032, 0.027, abs(x))
        z = (
            (0.613 if lower else 0.620)
            - 0.011 * (x / 0.025) ** 2
            + (0.0049 + 0.0028 * smooth(0.016, 0.025, abs(x))) * np.cos(a) * smooth(0.032, 0.028, abs(x))
        )
        y = (0.6709 if lower else 0.6762) + s * (
            rise * np.sin(a) - 0.0018 * smooth(0.018, 0.028, abs(x))
        )
        p = np.stack([0.014 + x, y, z], axis=2)
        shade = (0.27 + 0.57 * np.sin(a) + 0.08 * np.cos(380 * x)) * smooth(0.033,0.022,abs(x))
        rgb = np.array([0.152, 0.038, 0.033]) * shade[:, :, None]
        pieces.append(piece(rig, lining, p, grid(p, not lower), 32 if lower else 25, rgb))
    rig.mesh("Lips", [merge(pieces)])
    # Tongue has a centre groove and a dark root. Flatten and curl the tip.
    a, t = np.meshgrid(np.linspace(-1, 1, 19), np.linspace(0, 1, 17))
    width = 0.024 * (1 - 0.27 * t**6)
    x = 0.014 + width * a
    y = 0.67 + 0.011 * (1 - a * a) - 0.0027 * np.exp(-a * a * 24) + 0.005 * t**4
    z = 0.538 + 0.072 * t - 0.009 * a * a
    top = np.stack([x, y, z], 2)
    bottom = top.copy()
    bottom[:, :, 1] -= 0.008 * (1 - a * a) * (1 - t**6)
    surface = np.concatenate([top, bottom[::-1]])
    color = (0.49 + 0.50 * t - 0.1 * np.exp(-a * a * 35))[:, :, None] * np.array(
        [0.265, 0.048, 0.045]
    )
    color = np.concatenate([color, color[::-1] * 0.5])
    rig.mesh("Tongue", [piece(rig, tongue, surface, grid(surface, True), 32, color)])
    teeth = []
    for lower in (False, True):
        # Vary the height, rake, spacing and tint on each side of the midline.
        for s in (-1, 1):
            rng = np.random.default_rng(735 + 10 * lower + s)
            for k in range(4):
                fang = k == 3
                dx = (0.0215 if lower else 0.0265) if fang else (
                    (0.0031, 0.0093, 0.0162)[k] + rng.uniform(-0.00045, 0.00045)
                )
                cx = 0.014 + s * dx
                cz = (
                    (0.601 if lower else 0.6065)
                    if fang
                    else (
                        (0.613 if lower else 0.620)
                        - 0.011 * (dx / 0.025) ** 2
                        + rng.uniform(-0.0004, 0.0004)
                    )
                )
                base_y = (0.664 if lower else 0.683) if fang else (0.667 if lower else 0.68)
                length = (
                    (0.018 if lower else 0.023)
                    if fang
                    else ((0.0113, 0.0115, 0.0123)[k] + rng.uniform(-0.00065, 0.00065))
                )
                width = (0.0046 if lower else 0.00535) if fang else (0.00266, 0.00279, 0.003)[k] * rng.uniform(0.94, 1.05)
                a, t = np.meshgrid(np.arange(8) * tau / 8, [0, 0.27, 0.56, 0.81, 0.95, 1])
                radius = width * (1 - t ** (1.46 if fang else 6)) ** (0.74 if fang else 0.42)
                rake = -s * (0.00055 if lower else 0.0024) if fang else rng.uniform(-0.00066, 0.00066)
                p = np.stack(
                    [
                        cx + radius * np.cos(a) + rake * t**1.5,
                        base_y + length * t * (1 if lower else -1),
                        cz + radius * np.sin(a) - (0.0045 if fang else 0.00065) * t * t,
                    ],
                    axis=2,
                )
                root = smooth(0.35, 0.96, t)[:, :, None]
                tint = (np.array([0.107, 0.043, 0.024]) + root * [0.72, 0.75, 0.8])
                tint *= rng.uniform(0.86, 1.0) * (0.92 + 0.08 * np.cos(2 * a[:, :, None]))
                teeth.append(piece(rig, tooth, p, grid(p, lower, True), 32 if lower else 25, tint))
    rig.mesh("Teeth", [merge(teeth)])
