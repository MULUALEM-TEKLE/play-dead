"""Assemble the character in metres, +Z forward. See README for rebuild steps."""

import sys
from pathlib import Path
import numpy as np

from glb import Rig, normal_vectors
from face import face_parts, mouth, eyes

BONES = """Root Rump Pelvis SpineFront SpineMid SpineRear TailBase
HindToe_R HindPaw_R Hock_R Knee_R Hip_R
HindToe_L HindPaw_L Hock_L Knee_L Hip_L
Withers ForeToe_R ForePaw_R Elbow_R Shoulder_R Scapula_R Tail Belly
Head Poll Neck ForeToe_L ForePaw_L Elbow_L Shoulder_L
Jaw Eye_L Eye_R Ear_L Ear_R Brow_L Brow_R Nostril_L Nostril_R
LidTop_L LidTop_R LidBottom_L LidBottom_R""".split()


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def skeleton(data):
    new = [
        [0.014, 0.693, 0.51],
        *eyes,
        [0.139, 0.914, 0.385],
        [-0.111, 0.916, 0.39],
        [0.079, 0.843, 0.537],
        [-0.05, 0.843, 0.539],
        [0.032, 0.723, 0.661],
        [-0.003, 0.723, 0.662],
        *eyes,
        *eyes,
    ]
    points = np.concatenate([data["bones"], new])
    parents = np.r_[data["parents"], np.full(len(new), 25)]
    assert len(BONES) == len(points)
    return points, parents


def lip(z):
    return 0.6717 + 0.011 * smooth(0.60, 0.543, z) + 0.0018 * smooth(0.61, 0.635, z)


def cut_mouth(data):
    # Clip each crossing triangle against a curved lip line, keeping UVs
    # separate on each face. Double the new boundary so the jaw can swing.
    p, f, uv = data["p"], data["f"], data["uv"]
    # Relax two small folds in the original closed lip to obtain one clean
    # boundary. Keep the outer muzzle and nose untouched.
    patch = (p[:, 2] > 0.575) & (np.abs(p[:, 1] - lip(p[:, 2])) < 0.013)
    neighbours = np.roll(f, 1, axis=1).ravel()
    indices = f.ravel()
    valid = patch[indices]
    for _ in range(6):
        average = np.zeros_like(p)
        np.add.at(average, indices[valid], p[neighbours[valid]])
        average[patch] /= np.bincount(indices)[patch, None]
        p[patch] += 0.47 * (average[patch] - p[patch])
    d = p[:, 1] - lip(p[:, 2])
    cross = (d[f].min(1) < 0) & (d[f].max(1) >= 0) & (p[f, 2].mean(1) > 0.523)
    points = list(p)
    triangles, tex = list(f[~cross]), list(uv[~cross])
    cuts = {}
    edges = {}

    def edge(a, b, sign):
        key = (min(a, b), max(a, b), sign)
        t = d[a] / (d[a] - d[b])
        if key not in cuts:
            cuts[key] = len(points)
            points.append(p[a] + (p[b] - p[a]) * t)
        return cuts[key], t

    for face, texture in zip(f[cross], uv[cross]):
        for sign in (-1, 1):
            poly = []
            for k, b in enumerate(face):
                a = face[k - 1]
                if (d[a] >= 0) != (d[b] >= 0):
                    index, t = edge(a, b, sign)
                    poly.append((index, texture[k - 1] + (texture[k] - texture[k - 1]) * t))
                if (d[b] >= 0) == (sign == 1):
                    poly.append((b, texture[k]))
            if sign < 0:
                left, right = [i for i, _ in poly if i >= len(p)]
                edges.setdefault(left, []).append(right)
                edges.setdefault(right, []).append(left)
            for k in range(1, len(poly) - 1):
                tri, st = zip(poly[0], poly[k], poly[k + 1])
                triangles.append(tri)
                tex.append(st)
    lower = np.array([i for (*_, s), i in cuts.items() if s < 0])
    data["p"] = np.array(points)
    data["f"] = np.array(triangles)
    data["uv"] = np.array(tex)
    data["head"] = np.r_[data["head"][~cross], np.ones(len(tex) - (~cross).sum(), bool)]
    data["weights"] = np.pad(data["weights"], ((0, len(points) - len(p)), (0, len(BONES) - 32)))
    data["weights"][len(p) :, 25] = 1
    below = np.r_[d < 0, np.zeros(len(points) - len(p), bool)]
    below[lower] = True
    # Keep the actual edge order. The lip folds back on itself at the corners.
    ends = [i for i in edges if len(edges[i]) == 1]
    assert len(ends) == 2
    current = min(ends, key=lambda i: points[i][0])
    path = []
    while current is not None:
        path.append(current)
        current = next((i for i in edges[current] if i not in path), None)
    assert len(path) == len(lower), (len(path), len(lower))
    return below, data["p"][path]


def dress(data):
    # The face must move as one skull to keep new parts seated. Retain
    # the source neck blend, limb and trunk weights away from attachments.
    below, ring = cut_mouth(data)
    p, w = data["p"], data["weights"]
    x, y, z = p.T
    # Correct a 0.5 mm change at the rump from edge collapse.
    z[:] += (np.ptp(z) - 1.75) * smooth(-0.99, -1.07, z)
    lateral = abs(x - 0.014)
    side = x > 0.014

    def transfer(j, amount):
        w[:] *= 1 - amount[:, None]
        w[:, j] += amount

    transfer(25, smooth(0.227, 0.397, z) * smooth(0.42, 0.66, y))
    transfer(32, smooth(0.528, 0.573, z) * below)
    for i, sign in enumerate((1, -1)):
        ear = smooth(0.868, 0.949, y) * smooth(0.071, 0.128, lateral) * smooth(0.29, 0.355, z)
        transfer(35 + i, ear * (side == (sign == 1)))
        brow = np.exp(
            -(
                ((x - eyes[i][0]) / 0.037) ** 2
                + ((y - 0.845) / 0.017) ** 2
                + ((z - 0.538) / 0.033) ** 2
            )
        )
        transfer(37 + i, brow * 0.96)
        nostril = smooth(0.006, 0.024, lateral) * smooth(0.053, 0.029, lateral)
        transfer(
            39 + i,
            nostril
            * smooth(0.64, 0.659, z)
            * smooth(0.756, 0.731, y)
            * smooth(0.692, 0.711, y)
            * (side == (sign == 1)),
        )
        # Sink the painted sockets into the skull. Leave a natural brow ridge.
        dx, dy = x - eyes[i][0] - 0.004 * sign, y - eyes[i][1]
        socket = np.hypot(dx / 0.021, dy / 0.015)
        z[:] -= 0.006 * smooth(0.88, 0.32, socket) * smooth(0.50, 0.526, z)
    # Contact plane and ankle lock. No paint from a calf into a planted sole.
    for s, front, ankle, toe in [
        (1, True, 29, 28),
        (-1, True, 19, 18),
        (1, False, 13, 12),
        (-1, False, 8, 7),
    ]:
        paw = (s * x > 0) & ((z > -0.4) == front)
        y[paw] -= y[paw].min() * smooth(0.10, 0.008, y[paw])
        toe_mix = smooth(data["bones"][toe, 2] - 0.035, data["bones"][toe, 2] + 0.036, z)
        a = smooth(0.165, 0.07, y) * paw
        w *= 1 - a[:, None]
        w[:, ankle] += a * (1 - toe_mix)
        w[:, toe] += a * toe_mix
    # A continuous fur mask across the atlas boundary. The alpha channel
    # does not modulate albedo in the glTF OPAQUE mode.
    fur = 0.66 + 0.34 * np.exp(-(((z - 0.085) / 0.32) ** 2))
    fur *= 0.62 + 0.38 * smooth(0.12, 0.6, y)
    fur *= smooth(0.033, 0.118, y)
    fur *= 1 - 0.85 * smooth(0.255, 0.55, z)
    fur *= 1 - smooth(0.619, 0.636, z) * smooth(0.060, 0.045, lateral) * smooth(0.784, 0.765, y)
    fur *= 1 - smooth(0.515, 0.537, z) * smooth(0.021, 0.009, abs(y - lip(z)))
    fur *= 1 - smooth(0.48, 0.502, z) * smooth(0.033, 0.019, np.hypot(lateral - 0.063, y - 0.818))
    fur *= 1 - smooth(0.49, 0.536, z) * smooth(0.89, 0.848, y) * 0.48
    fur *= 1 - smooth(0.36, 0.4, z) * smooth(0.89, 0.958, y) * 0.4
    fur[(y < 0.06) & ((z > 0.105) | ((z < -0.4) & (z > -0.715)))] = 0
    data["fur"] = fur
    return ring


def coat(rig, data, head):
    name = "Head" if head else "Body"
    material = rig.material(name, rough=0.77 if head else 0.87, coat=True)
    mask = data["head"] == head
    # Split at UV seams only. Smooth normals are shared with the other atlas.
    ids = data["f"][mask].ravel()
    uv = data["uv"][mask].reshape(-1, 2)
    _, first, reverse = np.unique(
        np.column_stack((ids, uv)), axis=0, return_index=True, return_inverse=True
    )
    ix = ids[first]
    colors = np.ones((len(ix), 4))
    colors[:, 3] = data["fur"][ix]
    rig.mesh(
        name + "Coat",
        [
            dict(
                material=material,
                p=data["p"][ix],
                f=reverse.reshape(-1, 3),
                uv=uv[first],
                n=data["norm"][ix],
                weights=data["weights"][ix],
                color=colors,
            )
        ],
    )


def build(folder, count):
    data = dict(np.load(folder / "reduced.npz"))
    data.update(np.load(folder / "atlas.npz"))
    points, parents = skeleton(data)
    rig = Rig(folder, BONES, points, parents)
    ring = dress(data)
    data["norm"] = normal_vectors(data["p"], data["f"])
    coat(rig, data, False)
    coat(rig, data, True)
    face_parts(rig)
    mouth(rig, ring, smooth)
    if count:
        from motion import clips

        clips(rig, parents, count)
    rig.write(folder / "bear.glb")


if __name__ == "__main__":
    build(Path(sys.argv[1]), int(sys.argv[2]) if len(sys.argv) > 2 else 0)
