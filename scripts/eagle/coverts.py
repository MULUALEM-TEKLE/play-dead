"""Bake the bird's own folded-wing coverts onto a cambered leading edge."""

import numpy as np
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bear"))
from raster import pixels, interp


def repair_throat(folder, p, ids, uv, f, tex):
    # Collapsing the original UV seams can put tiny corners of the white
    # throat on the brown shoulder island. Slide affected triangles to the
    # nearest clean patch of hackles, keeping their UV gradients intact.
    xyz = p[ids[f]].mean(1)
    throat = (xyz[:, 1] > 0.707) & (xyz[:, 1] < 0.802) & (xyz[:, 2] < 0.258)
    # Include the edges. Some of these triangles have a clean centroid.
    samples = np.array([(i, j, 10 - i - j) for i in range(11) for j in range(11 - i)]) / 10
    size = tex.shape[0]

    def white(tris):
        xy = samples @ tris
        x, y = np.moveaxis((xy * size).astype(int).clip(0, size - 1), -1, 0)
        return tex[y, x, 0].min(axis=-1) > 148

    repaired = []
    for i in np.flatnonzero(throat)[~white(uv[f[throat]])]:
        a = np.arange(16) * np.pi / 8
        delta = np.stack([np.cos(a), np.sin(a)], 1)
        offsets = (np.arange(4, 104, 4)[:, None, None] * delta[None, :, :]).reshape(-1, 1, 2)
        candidates = uv[f[i]] + offsets / size
        good = np.flatnonzero(white(candidates))
        if not len(good):
            continue
        repaired.append((i, candidates[good[0]]))
    if repaired:
        f = f.copy()
        idx = np.array([i for i, _ in repaired])
        ids = np.concatenate([ids, ids[f[idx]].ravel()])
        f[idx] = len(uv) + np.arange(3 * len(idx)).reshape(-1, 3)
        uv = np.concatenate([uv] + [u for _, u in repaired])
        np.savez(folder / "body.npz", p=p, ids=ids, uv=uv, f=f)
    print("Repaired", len(repaired), "throat UV triangles")


def bake(folder):
    raw = np.load(folder / "body.npz")
    p, ids, uv, f = [raw[k] for k in ("p", "ids", "uv", "f")]
    xyz = p[ids]
    x, y, z = xyz.T
    # The long axis of the swatch runs from the shoulder to the elbow.
    u = (0.096 - z) / 0.362
    v = (0.582 - u * 0.161 - y) / 0.167
    size = 1024
    ab = np.stack([u, v], 1) * size
    valid = (x[f] > 0.04).all(1) & (ab[f].min(1) < size).all(1) & (ab[f].max(1) > 0).all(1)
    f = f[valid]
    tex = subprocess.check_output(["magick", str(folder / "Mantle.jpg"), "-depth", "8", "rgb:-"])
    tex = np.frombuffer(tex, np.uint8).reshape(4608, 4608, 3)
    repair_throat(folder, p, ids, uv, raw["f"], tex)
    img = np.full((size, size, 3), [56, 38, 27], np.uint8)
    depth = np.zeros((size, size))
    for j, i, k, w in pixels(ab[f], size):
        d = interp(xyz[f], k, w)[:, 0]
        np.maximum.at(depth, (j, i), d)
        ok = d >= depth[j, i]
        a, b = (interp(uv[f], k[ok], w[ok]) * 4608).astype(int).clip(0, 4607).T
        img[j[ok], i[ok]] = tex[b, a]
    subprocess.run(
        [
            "magick",
            "-size",
            "1024x1024",
            "-depth",
            "8",
            "rgb:-",
            "-quality",
            "93",
            str(folder / "Coverts.jpg"),
        ],
        input=img.tobytes(),
        check=True,
    )


if __name__ == "__main__":
    bake(Path(sys.argv[-1]))
