"""Sole relief and swept keratin, sharing the body draw and planted paw weights."""

import numpy as np
from face import grid, tau
from lids import smooth


def forepaws(data):
    p = data["p"]
    x, y, z = p.T
    pieces = []
    # Centres and sizes are in mm. The two bind paws are splayed and the
    # right toe is further forward, so each arcade follows its own outline.
    for sign, ankle, toe, digits in (
        (-1, 19, 18, [(94, 121, 13, 68), (122, 143, 15, 79), (154, 147, 16, 84),
                     (186, 136, 15, 79), (211, 113, 13, 66)]),
        (1, 29, 28, [(84, 90, 13, 60), (111, 98, 14, 68), (141, 97, 15, 75),
                    (171, 87, 14, 70), (199, 70, 13, 61)]),
    ):
        # Retract the painted spikes into the hairy toes. Lift the webbing
        # above the contact plane to expose the channels around the pads.
        front = smooth(0.14, 0.062, y) * (sign * x > 0) * (z > -0.4)
        distal = np.interp(x * sign * 1000, *np.array(digits).T[:2]) * 0.001
        z -= np.maximum(0, z - distal - 0.008) * 0.81 * front
        y += front * smooth(0.043, 0.002, y) * 0.015

        def add(points, color, reverse):
            positions = points.reshape(-1, 3) * 0.001
            weights = np.zeros((len(positions), data["weights"].shape[1]))
            pivot = data["bones"][toe, 2]
            weights[:, toe] = smooth(pivot - 0.035, pivot + 0.036, positions[:, 2])
            weights[:, ankle] = 1 - weights[:, toe]
            pieces.append((positions, grid(points, reverse, True), color.reshape(-1, 3), weights))

        def pad(cx, cz, rx, rz, skew, palm=False, digit=False):
            # Flatten the bearing surface and turn the creased rim back
            # into the web. The large metacarpal pad arches behind the toes.
            segments = 20 if palm else 12
            profile = [0, 0.31, 0.62, 0.85, 1.0, 0.93, 0.65]
            heights = [0, 0.4, 1.8, 3.8, 8, 14, 27]
            if digit:
                # The hairy knuckle widens again over the pad and wraps
                # around the horn root, then dives back into the mitt.
                profile[5:] = [1.02, 1.27, 1.13, 0.51]
                heights[5:] = [11.5, 21, 36, 49]
            a, t = np.meshgrid(np.arange(segments) * tau / segments, profile)
            h = np.array(heights)[:, None]
            u = t * np.cos(a)
            v = t * np.sin(a) * (1 + 0.055 * np.sin(a * 3 + cx))
            if palm:
                v -= 0.53 * u**2 + (0.08 + 0.075 * t) * np.cos(9 * u + .8)
                u *= 1 - 0.13 * v
            else:
                u *= 1 - 0.14 * v + 0.13 * np.sin(3 * a + cz)
                v *= 1 + 0.065 * np.cos(4 * a + cx)
                v += 0.095 * u * np.sin(cx)
            web = smooth(8, 16, h) * digit + np.zeros_like(t)
            pos = np.stack([sign * (cx + rx * u + skew * v), h + 0.25 * u * u,
                            cz + rz * v - 0.19 * h * web], axis=2)
            value = (1 - 0.73 * smooth(2, 17, h)) * (0.88 + 0.095 * np.sin(3 * a + cz) * t)
            value *= 0.93 + 0.07 * np.cos(2 * u - 3 * v + cx)
            add(pos, np.stack([value, np.ones_like(t), web], axis=2), sign > 0)

        pad(152 if sign < 0 else 146, 67 if sign < 0 else 29, 66, 37, -3, True)
        pad(165 if sign < 0 else 152, 10 if sign < 0 else -21, 26, 19, 3)
        for i, (cx, cz, rx, length) in enumerate(digits):
            spread = (i - 2) * 1.6
            pad(cx, cz, rx, rx * 1.52, spread, digit=True)
            # Flattened sides, a thick dorsal ridge and a hooked, worn end.
            a, t = np.meshgrid(np.arange(10) * tau / 10, [0, .13, .29, .49, .68, .83, .96, 1])
            width = rx * 0.66 * (1 - t**1.25)**0.64
            height = width * (1.42 + 0.13 * np.sin(a))
            pos = np.stack([
                sign * (cx + 1.7 * spread * t - 5.7 * t*t + width * np.cos(a)),
                29 + 12 * t - (37 - abs(i-2)) * t**2.9 + height * np.sin(a),
                cz - 6 + length * (0.99 * t - 0.17 * t**4) + height * np.sin(a) * t,
            ], axis=2)
            # G encodes horn vs pad. B stores the longitudinal ridging
            # coordinate on horn and zero on pads. R darkens the roots.
            value = smooth(.26, .95, t) * (0.84 + 0.16 * np.sin(a))
            add(pos, np.stack([value, np.zeros_like(t), 0.5 + 0.5 * np.sin(a)], axis=2), sign < 0)

    faces = []
    offset = len(p)
    for pos, indices, _, _ in pieces:
        faces.append(indices + offset)
        offset += len(pos)
    data["p"] = np.vstack([p] + [q[0] for q in pieces]).astype(p.dtype)
    data["weights"] = np.vstack([data["weights"]] + [q[3] for q in pieces])
    data["paint"] = np.vstack([data["paint"]] + [q[2] for q in pieces])
    fur = data["paint"][len(p):, 1:].prod(axis=1)
    data["fur"] = np.r_[data["fur"], fur * 0.098]
    data["f"] = np.vstack([data["f"], *faces])
    n = sum(map(len, faces))
    data["head"] = np.r_[data["head"], np.zeros(n, bool)]
    data["uv"] = np.pad(data["uv"], ((0, n), (0, 0), (0, 0)), constant_values=0.5)
