"""Close-up relief and albedo in the original mantle's UV islands."""

import numpy as np
from pathlib import Path
import subprocess
import sys

sys.path.insert(1, str(Path(__file__).resolve().parents[1] / "bear"))
from raster import pixels, interp
from glb import normal_vectors


def fade(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def seam(y, z):
    return y - np.interp(
        z, [0.266, 0.287, 0.31, 0.33, 0.36, 0.38], [0.799, 0.801, 0.798, 0.794, 0.786, 0.782]
    )


def aperture(y, z):
    # The slit rises toward the bridge and pinches toward the cheek.
    u = (z - 0.3365) / 0.0089
    v = (y - 0.826 - 0.0044 * u + 0.00065 * u**2) / 0.0033
    return np.hypot(u, v / np.clip(1 + 0.21 * u, 0.7, 1.3))


def refine(p, ids, uv, f):
    # Split both faces sharing a long edge, keeping one midpoint in
    # space but a separate UV midpoint for each side of an island seam.
    for _ in range(2):
        edges = np.sort(np.stack([f, np.roll(f, -1, axis=1)], 2), 2)
        pairs, inv = np.unique(edges.reshape(-1, 2), axis=0, return_inverse=True)
        a, b = p[ids[pairs]].transpose(1, 0, 2)
        x, y, z = ((a + b) * 0.5).T
        length = np.linalg.norm(a - b, axis=1)
        close = (z > 0.255) & (y > 0.748) & (y < 0.856)
        limit = np.where(aperture(y, z) < 2.25, 0.0025, 0.012)
        limit = np.where((z > 0.36) | (abs(seam(y, z)) < 0.011), 0.007, limit)
        split = close & (length > limit)
        lut = np.full(len(pairs), -1)
        lut[split] = len(ids) + np.arange(split.sum())
        mid = lut[inv].reshape(-1, 3)
        marked = (mid >= 0).any(1)
        tris = []
        for tri, row in zip(f[marked], mid[marked]):
            k = next(j for j in range(3) if row[j] >= 0)
            i, j, h = np.roll(tri, -k)
            m, n, l = np.roll(row, -k)
            if n >= 0 and l >= 0:
                tris.extend([(i, m, l), (m, j, n), (l, n, h), (m, n, l)])
            else:
                tris.extend([(m, j, n), (m, n, h)] if n >= 0 else [(m, j, h)])
                tris.extend([(m, h, l), (m, l, i)] if l >= 0 else [(m, h, i)])
        ij, weld = np.unique(np.sort(ids[pairs[split]], 1), axis=0, return_inverse=True)
        a, b = p[ij].transpose(1, 0, 2)
        na, nb = normal_vectors(p, ids[f])[ij].transpose(1, 0, 2)
        # Hermite midpoint on the two tangent planes. Limit the correction
        # near the cutting edge so the terminal hook keeps its landmark.
        d = ((b - a) * (nb - na)).sum(1).clip(-0.006, 0.006)
        pts = (a + b) * 0.5 + (na + nb) * d[:, None] * 0.052
        f = np.concatenate([f[~marked], tris])
        uv = np.concatenate([uv, uv[pairs[split]].mean(1)])
        ids = np.concatenate([ids, len(p) + weld.ravel()])
        p = np.concatenate([p, pts])
    return p, ids, uv, f


def relief(p):
    x, y, z = p.T
    r = aperture(y, z)
    # Roll the soft cere over a deep, compressed opening on each side.
    s = np.sign(x - 0.0014)
    flank = 0.0134 - 0.33 * (y - 0.826) - 0.12 * (z - 0.3365)
    lip = 0.0016 * np.exp(-(((r - 1.22) / 0.37) ** 2))
    cavity = 0.0068 * fade(1.03, 0.49, r)
    x += (0.0014 + s * (flank + lip - cavity) - x) * fade(2, 1.35, r)
    # The two keratin ridges taper into the hinge under the feather line.
    h = seam(y, z)
    roll = np.exp(-(((h + 0.0036) / 0.0034) ** 2)) + 0.74 * np.exp(-(((h - 0.0028) / 0.003) ** 2))
    x += (
        s
        * (0.0017 * roll - 0.00085 * np.exp(-((h / 0.0017) ** 2)))
        * fade(0.254, 0.27, z)
        * fade(0.364, 0.331, z)
    )


def horn(rgb, p):
    x, y, z = p.T
    h = seam(y, z)
    r = aperture(y, z)
    # Feathered corners, soft lemon cere, then translucent amber horn.
    fold = fade(0.261, 0.272, z) * fade(0.010, 0.004, abs(h))
    bill = fade(0.293, 0.32, z) * fade(0.86, 0.836, y) * fade(0.768, 0.788, y)
    bill = np.maximum(bill, fade(0.32, 0.347, z) * fade(0.72, 0.75, y))
    cere = fade(0.011, 0.023, h) * fade(0.355, 0.349, z - 0.49 * (y - 0.829))
    line = np.exp(-(((h + 0.00012) / 0.00082) ** 2)) * fade(0.359, 0.339, z)
    striae = np.sin(h * 3200 + 0.91 * np.sin(z * 251) + x * 190) * np.cos(z * 321 + h * 521)
    wear = np.sin(x * 1320 + z * 1502) * np.cos(y * 2156 - x * 2100)
    glaze = 0.95 + 0.032 * striae + 0.033 * wear
    # A shallow groove marks the transition from living cere to horn.
    shoulder = z - 0.49 * (y - 0.829) - 0.352
    groove = np.exp(-((shoulder / 0.0013) ** 2)) * fade(0.012, 0.021, h)
    glaze -= 0.17 * groove
    color = [1, 0.627, 0.128] + cere[:, None] * [0.015, 0.144, -0.066]
    color += fold[:, None] * [0, 0.077, -0.04]
    color += fade(0.786, 0.747, y)[:, None] * [0, 0.13, 0.19]
    color *= (glaze - 0.73 * line - 0.16 * np.exp(-(((h + 0.007) / 0.004) ** 2)))[:, None]
    color *= (1 + 0.12 * np.exp(-(((r - 1.28) / 0.19) ** 2)))[:, None]
    color *= 1 - fade(1.07, 0.81, r)[:, None] * [0.86, 0.94, 0.97]
    mask = np.maximum(fold, bill)[:, None]
    # Retain the original fine scute grain but suppress the long, stretched
    # texture triangles that were painted across the articulated mouth.
    pale = fade(0.275, 0.29, z) * fade(0.334, 0.316, z) * fade(0.764, 0.782, y) * fade(0.796, 0.775, y)
    rgb += pale[:, None] * 0.66 * ([0.913, 0.897, 0.849] - rgb)
    return rgb + mask * (color * (0.69 + 0.31 * rgb[:, :1]) - rgb)


def bleed(img, valid):
    # Extend the paint beyond each UV island so bilinear filtering and
    # mipmaps never pull the original yellow pixels across the naris.
    for _ in range(4):
        y, x = np.nonzero(
            valid[1:-1, 1:-1]
            & ~(valid[2:, 1:-1] & valid[:-2, 1:-1] & valid[1:-1, 2:] & valid[1:-1, :-2])
        )
        y += 1
        x += 1
        for j, i in [(y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)]:
            outside = ~valid[j, i]
            img[j[outside], i[outside]] = img[y[outside], x[outside]]
            valid[j, i] = True


def vanes(p):
    # Project rows around the throat in bind space. Lanes drift apart
    # from the jaw down the breast and taper at uneven lengths.
    x, y, z = p.T
    a = np.arctan2(x, z - 0.15)
    v = (0.809 - y) / 0.048 + 0.15 * np.sin(a * 4 + 0.7)
    u = a * (34 / (2 * np.pi)) + 0.17 * np.sin(7 * a + 1.2 * v) + 0.08 * np.sin(13 * a - v)
    row = np.floor(v)
    field = np.zeros_like(x)
    for k in (row, row - 1):
        t = v - k
        lane = u + 0.483 * k + 0.13 * np.sin(9 * k + a * 11)
        j = np.round(lane)
        phase = 7.71 * j + 2.34 * k
        mid = lane - j
        edge = abs(mid) * 2
        length = 1.22 + 0.22 * np.sin(phase) + 0.13 * np.cos(5.3 * phase)
        barbs = t - (0.29 + 0.09 * np.cos(phase)) * edge + 0.16 * mid**2
        veins = np.sin(117 * barbs + np.sin(phase + 17 * mid)) + 0.67 * np.cos(212 * barbs)
        end = length - 0.62 * edge**2 - t + 0.028 * veins
        relief = 0.16 * np.exp(-((mid / 0.046) ** 2)) + 0.42 * (1 - edge**2)
        relief += 0.116 * veins + 0.14 * np.cos(phase) + 0.16 * np.sin(2 * mid + phase + t)
        relief -= 0.65 * np.exp(-(((end + 0.06) / 0.11) ** 2))
        field += (relief - field) * fade(-0.18, 0.12, end) * fade(1.0, 0.61, edge) * fade(0, 0.32, t)
    return field


def bake(folder):
    raw = np.load(folder / "body.npz")
    xyz, uv, f = raw["p"][raw["ids"]], raw["uv"], raw["f"]
    f = f[xyz[f, 1].max(1) > 0.58]
    for name, size, quality in [("Mantle", 4608, 90), ("MantleNormal", 2048, 91)]:
        path = folder / (name + ".jpg")
        data = subprocess.check_output(["magick", str(path), "-depth", "8", "rgb:-"])
        img = np.frombuffer(data, np.uint8).reshape(size, size, 3).copy()
        height = np.zeros((size, size), "f")
        valid = np.zeros((size, size), bool)
        for j, i, k, w in pixels(uv[f] * size, size):
            valid[j, i] = True
            p = interp(xyz[f], k, w)
            x, y, z = p.T
            mask = fade(0.606, 0.659, y) * fade(0.805, 0.78, y) * fade(0.31, 0.262, z)
            field = vanes(p)
            if name == "Mantle":
                rgb = img[j, i] / 255.0
                light = fade(0.46, 0.81, rgb[:, 0])
                rgb *= (1 + mask * light * (0.33 * field - 0.101))[:, None]
                img[j, i] = np.clip(horn(rgb, p) * 255, 0, 255).astype(np.uint8)
            else:
                height[j, i] = mask * field
        if name == "Mantle":
            bleed(img, valid)
        if name == "MantleNormal":
            # Differentiate after projection so even mirrored UV islands
            # have the same raised vane and recessed overlap in tangent space.
            dv, du = np.gradient(height)
            xy = img[:, :, :2] / 127.5 - 1 - np.stack([du, -dv], 2) * 0.63
            zz = np.sqrt(np.maximum(0, 1 - (xy * xy).sum(2)))
            img = (np.dstack([xy, zz]) * 127.5 + 127.5).clip(0, 255).astype(np.uint8)
        subprocess.run(
            [
                "magick",
                "-size",
                f"{size}x{size}",
                "-depth",
                "8",
                "rgb:-",
                "-sampling-factor",
                "4:4:4",
                "-quality",
                str(quality),
                str(path),
            ],
            input=img.tobytes(),
            check=True,
        )


if __name__ == "__main__":
    bake(Path(sys.argv[-1]))
