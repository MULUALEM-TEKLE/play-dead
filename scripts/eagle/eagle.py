"""Build, bind and animate in Blender. No drivers or IK required at playback."""

import sys

sys.dont_write_bytecode = True
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from anatomy import layout, SIDES, FEET, toe, orbit, frame, plane
from geometry import Eagle, tube, unit, normal_vectors, Y
from face import face, gape
from detail import refine, relief
from maps import feathers
from plumes import ruff, wings


def smooth(a, b, t):
    t = np.clip((t - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def body(rig):
    raw = np.load(rig.folder / "body.npz")
    p, ids, uv, f = [raw[k] for k in ("p", "ids", "uv", "f")]
    p, ids, uv, f = refine(p, ids, uv, f)
    relief(p)
    x, y, z = p.T
    # Shorten the generated quills under the new, freely articulated fan.
    tail = smooth(0.212, 0.52, -z)
    x[:] *= 1 - 0.47 * tail
    y[:] += 0.124 * tail
    z[:] += 0.72 * np.maximum(0, -z - 0.31)
    # Round the keel down between the thighs, keeping the mantle clear
    # of the folded wing. Full trousers hide the upper tarsus.
    breast = smooth(0.15, 0.24, y) * (1 - smooth(0.38, 0.59, y)) * smooth(-0.11, 0.072, z)
    y[:] -= 0.041 * breast
    x[:] *= 1 + 0.095 * breast
    leg = smooth(0.076, 0.139, y) * (1 - smooth(0.19, 0.273, y)) * smooth(-0.16, -0.089, z)
    x[:] += 0.18 * leg * (x - np.sign(x) * 0.078)
    z[:] += 0.14 * leg * (z + 0.038)
    # The standing source includes both folded wings. Recess that mass
    # under the articulated plumage, keeping the breast and legs intact.
    for _, s in SIDES:
        origin, basis = plane(s, 0)
        _, height, chord = ((p - origin) @ basis).T
        apron = 1 - smooth(-0.027, 0.041, chord)
        # A soft minimum in the wing's normal direction leaves room
        # behind the deepest row without a hard seam on the breast.
        x[:] -= s * apron * 0.009 * np.logaddexp(0, (height + 0.027) / 0.009)
    # Centre the throat (source head was turned) and recess the painted
    # irises behind the new spherical sockets, preserving the supraorbital ridge.
    x[:] -= 0.015 * np.exp(-(((y - 0.691) / 0.045) ** 2))
    for side, s in SIDES:
        q = frame(side)
        u, v, w = ((p - orbit(side)) @ q).T
        radius = np.hypot(u, (v - s * u * 0.12) * 1.1)
        mask = (1 - smooth(0.010, 0.017, radius)) * smooth(-0.003, 0.005, w)
        p[:] -= np.outer(mask * np.maximum(0, w - 0.008), q[:, 2])
        shelf = np.exp(-((v - 0.011 - s * 0.19 * u) / 0.006) ** 2 - (u / 0.019) ** 4)
        p[:] += np.outer(shelf * smooth(0.004, 0.013, w), q @ [0, -0.0037, 0.0043])
        # Bring the feathered skin forward to meet the lid's nasal fold.
        corner = np.exp(-((s * u + 0.015) / 0.005) ** 2 - ((v - 0.001) / 0.008) ** 2)
        p[:] += np.outer(corner * smooth(0.003, 0.011, w), q @ [s * 0.0016, -0.0004, 0.0035])
    weights = np.zeros((len(p), len(rig.names)), "f")
    joints = ["Hips", "Spine1", "Spine2", "Spine3"] + [f"Neck{j+1}" for j in range(6)] + ["Head"]
    h = y + 0.17 * np.minimum(0, z + 0.02)
    levels = [0.281, 0.379, 0.473, 0.551, 0.58, 0.61, 0.64, 0.67, 0.70, 0.73, 0.763]
    for j, key in enumerate(joints):
        left = smooth(levels[j - 1], levels[j], h) if j else 1
        right = smooth(levels[j], levels[j + 1], h) if j + 1 < len(joints) else 0
        weights[:, rig.index[key]] = left - right
    for side, s in SIDES:
        leg = (1 - smooth(0.185, 0.34, y)) * smooth(-0.163, -0.071, z) * smooth(-0.01, 0.023, s * x)
        weights *= 1 - leg[:, None]
        tarsus = 1 - smooth(0.102, 0.194, y)
        thigh = smooth(0.182, 0.259, y)
        for k, w in [("Thigh", thigh), ("Shin", 1 - tarsus - thigh), ("Tarsus", tarsus)]:
            weights[:, rig.index[k + "_" + side]] += leg * w
    # Anchor the ruff to the throat itself. The two nearest radial
    # controls raise the skin and its fine fringe together on a puff.
    angle = np.arctan2(x, z - 0.15) * (4 / np.pi)
    amount = 0.36 * smooth(0.58, 0.65, y) * (1 - smooth(0.66, 0.724, y))
    weights *= 1 - amount[:, None]
    for j in range(8):
        distance = abs((angle - j + 4) % 8 - 4)
        weights[:, rig.index[f"Hackle{j}"]] = amount * np.maximum(0, 1 - distance)
    mat = rig.material("Mantle", rough=0.78, coat=True, double=True)
    spec = rig.doc["materials"][mat]
    spec["normalTexture"]["scale"] = 0.57
    # Split the tomial seam, keeping the hinge under the cheek.
    n = normal_vectors(p, ids[f])
    bill = smooth(0.253, 0.297, z) * smooth(0.72, 0.76, y)
    weights *= 1 - bill[:, None]
    weights[:, rig.index["UpperBill"]] += bill
    jaw = bill * smooth(0.265, 0.302, z) * (1 - smooth(0.326, 0.353, z)) * smooth(0.745, 0.774, y)
    gape(rig, mat, p, ids, f, uv, n, weights, jaw)
    return p, ids[f], n, weights


def feet(rig):
    scale = rig.material("Scutes", (0.96, 0.478, 0.042), 0.58)
    horn = rig.material("Talon", (0.014, 0.011, 0.009), 0.3)
    for side, s in SIDES:
        foot = FEET[side]
        k = "Foot_" + side
        ankle = "Tarsus_" + side
        tube(
            rig,
            scale,
            [rig.pts[ankle] * (1 - t) + foot * t for t in (0, 0.28, 0.59, 0.78, 0.9, 1, 1.08, 1.16)],
            [0.018, 0.019, 0.016, 0.018, 0.02, 0.026, 0.021, 0.005],
            {ankle: [1, 1, 1, 0.96, 0.59, 0.15, 0, 0], k: [0, 0, 0, 0.04, 0.41, 0.85, 1, 1]},
            12,
        )
        for j in range(4):
            a, b, c = toe(side, j)
            d = unit((c - a) * [1, 0, 1])
            toe_key, claw_key = f"Toe{j+1}_" + side, f"Claw{j+1}_" + side
            steps = np.linspace(0, 1, 14)
            radii = 0.014 - 0.005 * steps + 0.0014 * np.sin(steps * 43) + 0.0016 * np.cos(steps * 12)
            w = smooth(0.38, 0.72, steps)
            tube(
                rig,
                scale,
                [a + (c - a) * t - Y * (0.002 * np.sin(3 * t)) for t in steps],
                radii,
                {toe_key: 1 - w, claw_key: w},
                8,
                color=(1, 1 - 0.045 * j, 1),
            )
            length = [0.034, 0.031, 0.039, 0.043][j]
            pts = [
                c + d * (length * t) + Y * h
                for t, h in [
                    (-0.19, 0),
                    (0.04, 0.002),
                    (0.25, 0.004),
                    (0.5, 0.003),
                    (0.74, -0.001),
                    (0.9, -0.006),
                    (0.98, -0.012),
                    (1, -0.016),
                ]
            ]
            tube(
                rig, horn, pts, [0.01, 0.0098, 0.009, 0.0075, 0.0056, 0.0039, 0.002, 0.00027], claw_key, 9
            )


def build(folder):
    rig = Eagle(folder, layout())
    mantle = body(rig)
    face(rig)
    feet(rig)
    rng = np.random.default_rng(413)
    mat = feathers(rig)
    wings(rig, mat, rng)
    ruff(rig, mat, rng, *mantle)
    rig.finish()
    print(len(rig.names) - 1, "bones", {k: sum(len(t["f"]) for t in ts) for k, ts in rig.parts.items()})
    return rig


if __name__ == "__main__":
    folder = Path(sys.argv[-1])
    rig = build(folder)
    if "--bind" not in sys.argv:
        from actions import animate

        animate(rig)
    rig.write(folder / "eagle.glb")
