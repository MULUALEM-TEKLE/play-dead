"""Forepaw relief and swept horn, sharing the opaque body draw and paw weights."""

import numpy as np
from face import grid, tau
from glb import unit
from lids import smooth


def forepaws(data):
    p = data["p"]
    x, y, z = p.T
    pieces = []
    # Millimetres in the two splayed bind paws. Each row gives pad centre
    # (x, z), radius, forward reach of the claw, sideways splay and curl.
    for sign, ankle, toe, digits in (
        (-1, 19, 18, [(91, 119, 13, 61, 13, -36), (123, 141, 15, 76, 22, -34),
                     (151, 147, 16, 91, 19, -39), (187, 133, 15, 79, 28, -33),
                     (212, 107, 13, 55, 32, -26)]),
        (1, 29, 28, [(83, 87, 13, 56, 12, -32), (113, 97, 14, 71, 20, -31),
                    (140, 99, 15, 85, 17, -35), (173, 86, 14, 73, 25, -30),
                    (200, 66, 13, 51, 29, -23)]),
    ):
        # Keep the original web and its strand distribution fixed while
        # shaping the new toes above it. The two paws have different binds.
        boundary = ((94, 122, 154, 186, 211), (121, 143, 147, 136, 113)) if sign < 0 else (
            (84, 111, 141, 171, 199), (90, 98, 97, 87, 70))
        front = smooth(0.14, 0.062, y) * (sign * x > 0) * (z > -0.4)
        distal = np.interp(x * sign * 1000, *boundary) * 0.001
        z -= np.maximum(0, z - distal - 0.008) * 0.81 * front
        y += front * smooth(0.043, 0.002, y) * 0.015

        def add(points, color, fur, horn=False):
            positions = points.reshape(-1, 3) * 0.001
            weights = np.zeros((len(positions), data["weights"].shape[1]))
            pivot = data["bones"][toe, 2]
            weights[:, toe] = smooth(pivot - 0.035, pivot + 0.036, positions[:, 2])
            weights[:, ankle] = 1 - weights[:, toe]
            # Close each pad centre or claw tip with one shared pole and a
            # fan. Its normal is smooth across the entire end of the sweep.
            faces = grid(points, sign < 0 if horn else sign > 0, True)
            if horn:
                faces[faces >= len(positions) - points.shape[1]] = len(positions) - 1
            else:
                faces[faces < points.shape[1]] = 0
            faces = faces[(faces != np.roll(faces, 1, axis=1)).all(axis=1)]
            pieces.append((positions, faces, color.reshape(-1, 3), weights, fur.ravel()))

        def pad(cx, cz, rx, rz, skew, palm=False, digit=False):
            # The crown touches the ground, then rounds off into a recessed
            # crease. Outside the crease the hairy web rises over the rim.
            segments = 24 if palm else 13 if digit else 12
            profile = [0, .38, .69, .91, 1, .97, .75]
            heights = [0, 1.55, 5.6, 10.6, 15.8, 21.5, 32]
            if digit:
                profile[5:] = [.98, 1.22, 1.15, .51]
                heights = [0, 1.15, 4.3, 8, 12.7, 16, 24, 36, 50]
            a, t = np.meshgrid(np.arange(segments) * tau / segments, profile)
            h = np.array(heights)[:, None]
            u = t * np.cos(a)
            v = t * np.sin(a) * (1 + .044 * np.sin(a * 3 + cx))
            if palm:
                v -= .42 * u**2 + (.08 + .08 * t) * np.cos(9 * u + .8)
                u *= 1 - .12 * v
                h = h + (2.3 - 1.95 * np.cos(8 * u + .8)) * t**2
            else:
                u *= 1 - .10 * v + .085 * np.sin(3 * a + cz)
                v *= 1 + .045 * np.cos(4 * a + cx)
                v += .11 * u * np.sin(cx)
                h = h + t**2 * (.7 + .54 * np.cos(3 * a + cx))
            web = smooth(9, 21, h) * digit
            pos = np.stack([sign * (cx + rx * u + skew * v), h, cz + rz * v - .19 * h * web], axis=2)
            # R,B give radial coordinates that continue around the rolled
            # rim. G identifies digital, palm and carpal leather. Keep fur
            # sparse and short on the rim, denser on the knuckle beyond it.
            radius = np.array([0, .38, .69, .91, 1, 1.1, 1.2, 1.3, 1.4])[:len(profile), None]
            kind = np.full_like(t, .62 if palm else .36 + .08 * np.sin(cx) if digit else .81)
            paint = np.stack([.5 + .34 * radius * np.cos(a), kind, .5 + .34 * radius * np.sin(a)], axis=2)
            fur = smooth(.746, 1.06, radius) * (.135 + .041 * np.sin(5 * a + cx))
            add(pos, paint, fur)

        pad(152 if sign < 0 else 146, 67 if sign < 0 else 29, 66, 37, -3, palm=True)
        pad(165 if sign < 0 else 152, 10 if sign < 0 else -21, 26, 19, 3)
        for i, (cx, cz, rx, length, splay, curl) in enumerate(digits):
            pad(cx, cz, rx, rx * 1.52, (i - 2) * 1.6, digit=True)
            # A thick, flattened shaft, bending both forward and down.
            # Tilt the section into the bend so the underside doesn't fold
            # back through the tip. Blunt, slightly oblique facets mark wear.
            a, t = np.meshgrid(np.arange(9) * tau / 9, [0, .18, .39, .56, .71, .84, .94, .984, 1])
            width = rx * .575 * (1 - t**2.53)**.445
            flank = width * np.cos(a)
            ridge = width * (1.35 + .14 * np.sin(a)) * np.sin(a)
            reach = length + 7
            drop = 30 - abs(i - 2)
            path = np.stack([
                cx + splay * t + curl * t**3.2,
                35 + 12 * t * (1 - t) - drop * t**3,
                cz - 7 + reach * (1.11 * t - .11 * t**3),
            ], axis=2)
            tangent = unit(np.stack([
                splay + 3.2 * curl * t**2.2,
                12 * (1 - 2*t) - 3 * drop * t*t,
                reach * (1.11 - .33 * t*t),
            ], axis=2))
            side = unit(np.cross([0, 1, 0], tangent))
            wear = .68 * flank * smooth(.83, 1, t) * np.sin(cx)
            pos = path + side * flank[..., None] + np.cross(tangent, side) * ridge[..., None]
            pos += tangent * wear[..., None]
            pos[:, :, 0] *= sign
            # Horn uses G below 0.1 for claw-specific streaks, R along
            # the shaft and B around the section.
            rib = .5 + .5 * np.cos(a + .17 * np.sin(cx)) * (1 - smooth(.984, 1, t))
            stain = np.full_like(t, (i + 1) / 64)
            add(pos, np.stack([t, stain, rib], axis=2), np.zeros_like(t), horn=True)

    faces = []
    offset = len(p)
    for pos, indices, *_ in pieces:
        faces.append(indices + offset)
        offset += len(pos)
    data["p"] = np.vstack([p] + [q[0] for q in pieces]).astype(p.dtype)
    data["weights"] = np.vstack([data["weights"]] + [q[3] for q in pieces])
    data["paint"] = np.vstack([data["paint"]] + [q[2] for q in pieces])
    data["fur"] = np.concatenate([data["fur"]] + [q[4] for q in pieces])
    data["f"] = np.vstack([data["f"], *faces])
    n = sum(map(len, faces))
    data["head"] = np.r_[data["head"], np.zeros(n, bool)]
    data["uv"] = np.pad(data["uv"], ((0, n), (0, 0), (0, 0)), constant_values=0.5)
