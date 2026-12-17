"""Build two flexible eyelid patches stitched to the source facial mesh."""

import subprocess

import numpy as np

from glb import normal_vectors, unit
from raster import pixels, interp

SIZE = 512
SPAN = 0.080


def smooth(lo, hi, x):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def project(p, center):
    return (p[..., :2] - center[:2]) * [1 / SPAN, -1 / SPAN] + 0.5


def image(path, array):
    h, w = array.shape[:2]
    subprocess.run(
        [
            "magick",
            "-size",
            f"{w}x{h}",
            "-depth",
            "8",
            "rgb:-",
            "-sampling-factor",
            "4:4:4",
            "-quality",
            "96",
            str(path),
        ],
        input=np.round(array).clip(0, 255).astype("uint8").tobytes(),
        check=True,
    )


def socket_map(data, center, side, atlas):
    # Reproject the actual muzzle albedo onto a small planar patch.
    # The new outer triangles and their neighbours share the source UV values.
    tri = data["p"][data["f"]]
    diff = tri.mean(1) - center
    keep = (abs(diff[:, 0]) < 0.06) & (abs(diff[:, 1]) < 0.06) & (diff[:, 2] > -0.05)
    tex = data["uv"][keep]
    coat = np.full((SIZE, SIZE, 3), [51, 32, 23], float)
    surface = np.zeros((SIZE, SIZE, 2))
    src = np.stack([data["p"][:, 2], data["weights"][:, 37 if side == 1 else 38]], axis=-1)
    samples = src[data["f"][keep]]
    for y, x, i, b in pixels(project(tri[keep], center) * SIZE, SIZE):
        u, v = (interp(tex, i, b) * len(atlas)).astype(int).T
        coat[y, x] = atlas[v, u]
        surface[y, x] = interp(samples, i, b)
    # Fine broken hair strokes follow the curve of the brow. Vary their
    # length and the grain near the lash line without adding shell fur.
    rng = np.random.default_rng(731 + side)

    def noise(u, v):
        table = rng.standard_normal((SIZE, SIZE))
        a, b = np.floor(u).astype(int), np.floor(v).astype(int)
        s, t = smooth(0, 1, u - a), smooth(0, 1, v - b)
        return sum(
            table[(b + j) % SIZE, (a + i) % SIZE] * (s if i else 1 - s) * (t if j else 1 - t)
            for i in (0, 1)
            for j in (0, 1)
        )

    y, x = np.indices((SIZE, SIZE), dtype=float)
    x = ((x + 0.5) / SIZE - 0.5) * SPAN * 1000 * side - 3
    y = (0.5 - (y + 0.5) / SIZE) * SPAN * 1000
    radius = np.hypot(x / 24, (y - 0.1*x) / 17)
    line = -2.2 + 0.115 * x + 0.011 * x * x
    v = y - line
    coarse = noise(x / 5, y / 4)
    u = x + 0.26 * noise(x / 2, y / 3)
    curl = y - 0.13 * x - 0.009 * x * x + 0.35 * noise(x / 3, y / 4)
    curl += smooth(3, 16, y) * (0.48 * x + 0.56 * coarse)
    fibers = noise(u / 1.9, curl / 0.23) + 0.58 * noise(u / 0.84, curl / 0.18)
    grain = noise(x / 0.35, y / 0.32) * 0.72 + noise(x / 0.18, y / 0.16) * 0.46
    grow = smooth(1.0, 7.0, abs(v) + coarse * 1.2)
    pigment = coarse * 0.075 + fibers * (0.028 + 0.15 * grow) + 0.087 * grain
    skin = (1 + pigment[..., None]) * np.array([52, 32, 24])
    skin += (grow * (11 + np.maximum(0, fibers - 1.2) * 14) + coarse * 1.1)[..., None]
    fade = smooth(0.45, 1.0, radius + 0.09 * coarse + 0.048 * fibers)[..., None]
    rgb = (1 - fade) * skin + fade * coat
    # Height gradients in the UV frame, including the skin grain.
    dy, dx = np.gradient(
        (0.15 * grain + (0.11 + 0.28 * grow) * fibers) * (0.95 - 0.86 * fade[..., 0])
    )
    normal = unit(np.stack([-dx, -dy, np.ones_like(dx)], axis=2))
    return rgb, (normal + 1) * 127.5, surface


def border(data, center, sign):
    p, f = data["p"], data["f"]
    rel = (p - center) * 1000
    x, y = (rel[:, 0] - sign * 3) / 25, rel[:, 1] / 20
    inside = (np.hypot(x, y) < 1) & (rel[:, 2] > -25)
    remove = inside[f].any(1)
    tri = f[remove]
    edges = np.concatenate([tri[:, [j, (j + 1) % 3]] for j in range(3)])
    pairs, count = np.unique(np.sort(edges, 1), axis=0, return_counts=True)
    rim = pairs[count == 1]
    ids = np.unique(rim)
    ids = ids[np.argsort(np.arctan2(y[ids], x[ids]))]
    assert all(sorted(e) in rim.tolist() for e in zip(ids, np.roll(ids, -1)))
    return remove, ids


def lid(center, sign, upper, index, surface, bone_count):
    # Specify the closed surface first, with a matching lash line. Blend
    # the moving rim into the skull at the corners and at the outer ring.
    # Invert that skin transform for the open bind pose. The existing X
    # rotations then close the lid exactly, even near the tear ducts.
    s = 1 if upper else -1
    arc, t = np.meshgrid(
        np.linspace(-np.pi / 2, np.pi / 2, 25),
        [0, 0.022, 0.056, 0.092, 0.15, 0.225, 0.30, 0.38, 0.47, 0.57, 0.69, 0.82, 1.0],
    )
    u, v = np.sin(arc), np.maximum(0, np.cos(arc))
    x = 3 * sign + (14.7 + 6.3 * t) * u
    line = -2.2 + 0.115 * (x - 3 * sign) * sign + 0.011 * (x - 3 * sign) ** 2
    y = (1 - t) * line + s * (16 * t - 0.09 * (1 - t) * v) * v
    # Flatten the centre of the lid and roll it into two soft folds.
    crest = 19.7 - 0.24 * sign * x - 0.014 * x * x
    edge = 18.3 - 0.63 * sign * x - 0.006 * x * x + s * 1.6 * v
    fold = (
        0.48 * np.exp(-(((t - 0.062) / 0.047) ** 2))
        - 0.39 * np.exp(-(((t - 0.16) / 0.046) ** 2))
        + 0.39 * np.exp(-(((t - 0.24) / 0.066) ** 2))
        - 0.48 * np.exp(-(((t - 0.38) / 0.069) ** 2))
        + 0.32 * np.exp(-(((t - 0.50) / 0.08) ** 2))
    )
    z = crest + (edge - crest) * smooth(0.18, 1, t) + v * (fold - 0.6 * np.exp(-((t / 0.023) ** 2)))
    closed = np.stack([x, y, z], axis=2) / 1000
    theta = np.radians(31 if upper else -17)
    # Invert the same closed seam with a heavier upper overhang. The
    # lower rim thins out before the corners and meets the tear duct.
    weight = (0.705 if upper else 0.84) * v**(1.48 if upper else 1.91) * (1 - t) ** 1.18
    a, b = 1 - weight * (1 - np.cos(theta)), weight * np.sin(theta)
    denom = a * a + b * b
    py, pz = (a * y + b * z) / denom, (a * z - b * y) / denom
    points = center + np.stack([x, py, pz], axis=2) / 1000
    # Let the brow carry the wide end of each fold. Restore the actual
    # facial relief outside the orbit so the patch meets the brow smoothly.
    u0, v0 = (project(points, center) * SIZE).astype(int).transpose(2, 0, 1)
    skin_z, brow = surface[v0, u0].transpose(2, 0, 1)
    assert np.all(skin_z > 0)
    outer = smooth(0.44, 1, t)
    points[:, :, 2] += outer * (skin_z - points[:, :, 2])
    weights = np.zeros((*t.shape, bone_count))
    weights[:, :, 37 + index] = outer * brow
    weights[:, :, 25] = 1 - weight - outer * brow
    weights[:, :, (41 if upper else 43) + index] = weight
    # Darken the paired rolled rims and the soft troughs of the folds.
    value = np.interp(
        t,
        [0, 0.022, 0.056, 0.092, 0.15, 0.225, 0.30, 0.38, 0.47, 0.57, 0.69, 0.82, 1],
        [0.015, 0.043, 0.093, 0.71, 0.41, 1, 0.83, 0.48, 0.94, 1, 1, 1, 1],
    )
    value = 1 + (value - 1) * smooth(0, 0.46 if upper else 0.88, v)
    if not upper:
        value += (1 - value) * 0.31 * smooth(0.02, 0.16, t)
    colors = np.stack([value, value, value, np.zeros_like(t)], axis=2)
    # Continue the wet inner edge back into the globe. This seals the
    # corners in profile where the globe is narrower than the aperture.
    uv = project(center + closed, center)
    lining = center + 0.016 * unit(points[:1] - center)
    inner = np.full_like(colors[:1], [0.13, 0.073, 0.064, 0])
    return (
        np.vstack([lining, points]),
        np.vstack([weights[:1], weights]),
        np.vstack([inner, colors]),
        np.vstack([project(lining, center), uv]),
    )


def bridge(inner, outer, xy):
    # Merge sorted polar samples. Each segment of both rings gets one
    # triangle. Reusing the border positions and weights prevents cracks.
    def order(ring):
        angles = np.arctan2(xy[ring, 1], xy[ring, 0])
        permutation = np.argsort(angles)
        ring = np.array(ring)[permutation]
        angles = angles[permutation]
        mids = angles - np.mod(angles - np.roll(angles, 1), 2 * np.pi) / 2
        return sorted(zip(np.mod(mids, 2 * np.pi), ring))

    a, b = order(inner), order(outer)
    ia, ib = a[-1][1], b[-1][1]
    events = sorted([(t, i, True) for t, i in a] + [(t, i, False) for t, i in b])
    for _, i, inside in events:
        yield [ia, ib, i]
        if inside:
            ia = i
        else:
            ib = i


def sockets(rig, data, eyes):
    # Construct the coat and lid normals together before splitting materials.
    raw = subprocess.check_output(["magick", str(rig.folder / "Head.jpg"), "-depth", "8", "rgb:-"])
    atlas = np.frombuffer(raw, np.uint8).reshape(3584, 3584, 3)
    colors, normal_maps, patches = [], [], []
    remove = np.zeros(len(data["f"]), bool)
    n = len(data["p"])
    for i, eye in enumerate(eyes):
        sign = 1 - 2 * i
        center = np.array(eye)
        rgb, normal, surface = socket_map(data, center, sign, atlas)
        colors.append(rgb)
        normal_maps.append(normal)
        hit, ids = border(data, center, sign)
        remove |= hit
        p, w = data["p"][ids], data["weights"][ids]
        uv = project(p, center)
        c = np.ones((len(p), 4))
        faces = []
        rims = []
        for upper in (True, False):
            pt, wt, col, st = lid(center, sign, upper, i, surface, w.shape[1])
            # Upper and lower arcs share the two corners and side edges.
            ix = np.arange(pt.shape[0] * pt.shape[1]).reshape(pt.shape[:2])
            mask = np.ones(ix.shape, bool)
            if not upper:
                mask[:, [0, -1]] = False
                ix[:, [0, -1]] = corners
            ix[mask] = np.arange(mask.sum()) + len(p)
            corners = ix[:, [0, -1]]
            p = np.vstack([p, pt[mask]])
            w = np.vstack([w, wt[mask]])
            c = np.vstack([c, col[mask]])
            uv = np.vstack([uv, st[mask]])
            rims.extend(ix[-1, mask[-1]])
            for row, nxt in zip(ix[:-1], ix[1:]):
                for a, b, d, e in zip(row, row[1:], nxt, nxt[1:]):
                    faces.extend([[a, b, e], [a, e, d]] if upper else [[a, e, b], [a, d, e]])
        xy = (p - center)[:, :2] - [0.003 * sign, 0]
        faces.extend(bridge(rims, np.arange(len(ids)), xy / [0.024, 0.018]))
        faces = np.array(faces)
        uv[:, 0] = (uv[:, 0] + i) / 2
        lookup = np.r_[ids, np.arange(n, n + len(p) - len(ids))]
        n += len(p) - len(ids)
        patches.append((dict(p=p, weights=w, color=c, uv=uv, f=faces), lookup))
    for key in ("f", "uv", "head"):
        data[key] = data[key][~remove]
    vertices = np.vstack(
        [data["p"]] + [patch["p"][lookup >= len(data["p"])] for patch, lookup in patches]
    )
    triangles = np.vstack([data["f"]] + [lookup[patch["f"]] for patch, lookup in patches])
    normals = normal_vectors(vertices.astype(data["p"].dtype), triangles)
    data["norm"] = normals[: len(data["p"])]
    image(rig.folder / "Lids.jpg", np.hstack(colors))
    image(rig.folder / "LidsNormal.jpg", np.hstack(normal_maps))
    for patch, lookup in patches:
        patch["n"] = normals[lookup]
    return [patch for patch, _ in patches]
