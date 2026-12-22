"""Cut single firs out of a CC0 winter panorama.

Source: Stierberg Sunrise, Poly Haven (CC0), equirectangular .hdr or .jpg.
  blender-python firs.py stierberg_sunrise_16k.hdr out_dir
Needs numpy (Blender's Python has it), ffmpeg and cwebp.
"""
import subprocess
import sys

import numpy as np

W8 = 8192  # all marks below are in pixels of the 8k panorama
# name, left, right, apex x, apex y, base y, half width at the base, taper power
TREES = [
    ("t1", 6585, 6880, 6733, 1524, 1978, 118, 0.80),
    ("t2", 6780, 7075, 6925, 1548, 1966, 122, 0.78),
    ("t3", 7200, 7475, 7336, 1646, 1946, 108, 0.86),
    ("t4", 7425, 7770, 7590, 1586, 1938, 146, 0.62),
    ("t5", 5640, 5945, 5792, 1734, 2056, 124, 0.80),
    ("t6", 6185, 6450, 6316, 1552, 1996, 106, 0.72),
    ("t7", 6955, 7110, 7031, 1634, 1926, 62, 0.80),
    ("t8", 6415, 6580, 6495, 1708, 1960, 62, 0.80),
]
CELL = 1024


def load(path, box=None):
    """Decode a crop (x0, y0, x1, y1 in 8k marks) to linear RGB."""
    size = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
                          capture_output=True, text=True, check=True).stdout.strip().split(",")
    s = int(size[0]) // W8
    x0, y0, x1, y1 = (v * s for v in box)
    hdr = path.endswith(".hdr")
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vf", f"crop={x1-x0}:{y1-y0}:{x0}:{y0}", "-frames:v", "1",
                          "-f", "rawvideo", "-pix_fmt", "gbrpf32le" if hdr else "rgb24", "-"],
                         capture_output=True, check=True).stdout
    if hdr:
        g, b, r = np.frombuffer(raw, "<f4").reshape(3, y1 - y0, x1 - x0)
        return np.stack([r, g, b], -1), s
    a = np.frombuffer(raw, np.uint8).reshape(y1 - y0, x1 - x0, 3) / 255.0
    return (a ** 2.2).astype(np.float32), s


def blur(a, r):
    k = np.exp(-0.5 * (np.arange(-3 * r, 3 * r + 1) / r) ** 2)
    k /= k.sum()
    for ax in (0, 1):
        pad = [(0, 0)] * a.ndim
        pad[ax] = (3 * r, 3 * r)
        a = np.apply_along_axis(lambda v: np.convolve(v, k, "valid"), ax, np.pad(a, pad, mode="edge"))
    return a


def sky_model(img):
    """Fit the smooth evening sky from its own clean pixels."""
    h, w, _ = img.shape
    y, x = np.mgrid[0:h, 0:w]
    u, v = x / w * 2 - 1, y / h * 2 - 1
    basis = np.stack([u * 0 + 1, u, v, u * v, u * u, v * v, v ** 3, u * v * v], -1)
    top = np.zeros((h, w), bool)
    top[: max(8, h // 12)] = True
    blue = img[..., 2] > 1.25 * img[..., 0]
    ok = top & blue
    for _ in range(9):
        step = max(1, ok.sum() // 40000)
        c = np.linalg.lstsq(basis[ok][::step], img[ok][::step], rcond=None)[0]
        fit = basis @ c
        err = np.abs(img - fit).max(-1) / np.maximum(fit.max(-1), 1e-4)
        ok = err < 0.055
        ok[int(h * 0.80):] = False
    return np.maximum(fit, 1e-4), err


def reach(mask):
    """Grow from the top edge through connected sky pixels."""
    seen = np.zeros_like(mask)
    seen[0] = mask[0]
    while True:
        n = seen.copy()
        n[1:] |= seen[:-1]
        n[:-1] |= seen[1:]
        n[:, 1:] |= seen[:, :-1]
        n[:, :-1] |= seen[:, 1:]
        n &= mask
        if (n == seen).all():
            return seen
        seen = n


def matte(img, s):
    sky, err = sky_model(img)
    lum = img.mean(-1) / sky.mean(-1)
    # Needles are far darker than the sky. Lit snow is brighter or redder.
    ratio = img / sky
    hue = np.abs(ratio - ratio.mean(-1, keepdims=True)).max(-1)
    alpha = np.clip(np.maximum(np.maximum((0.93 - lum) / 0.42, (hue - 0.045) / 0.10), (lum - 1.10) / 0.2), 0, 1)
    # Clean sky is smooth even where a bough shuts it off from the top.
    open_sky = reach(err < 0.17) | (blur(err, 2 * s) < 0.075)
    near = blur(open_sky.astype(np.float32), 5 * s)
    # A gap deep in the crown stays closed. Snow has the colour of the sky.
    alpha = np.maximum(alpha, np.clip((0.10 - near) / 0.08, 0, 1))
    colour = np.clip((img - (1 - alpha[..., None]) * sky) / np.maximum(alpha[..., None], 0.25), 0, None)
    return alpha, colour


def attached(alpha, gap=2):
    """Keep only what hangs on the crown. Crumbs of the matte float in the air."""
    solid = alpha > 0.15
    for _ in range(gap):
        solid = grow(solid)
    seen = np.zeros_like(solid)
    h, w = solid.shape
    seen[int(h * 0.55):int(h * 0.9), int(w * 0.45):int(w * 0.55)] = True
    seen &= solid
    while True:
        n = grow(grow(grow(seen) & solid) & solid) & solid
        if (n == seen).all():
            return alpha * seen
        seen = n


def grow(m):
    n = m.copy()
    n[1:] |= m[:-1]
    n[:-1] |= m[1:]
    n[:, 1:] |= m[:, :-1]
    n[:, :-1] |= m[:, 1:]
    return n


def bleed(colour, alpha):
    """Fill clear texels with nearby foliage so the mips have no fringe."""
    c, a = colour * alpha[..., None], alpha.copy()
    out = np.zeros_like(c)
    done = np.zeros_like(a)
    for r in (2, 6, 18):
        bc, ba = blur(c, r), blur(a, r)
        w = np.clip(ba * 8, 0, 1) * (1 - done)
        out += w[..., None] * bc / np.maximum(ba[..., None], 1e-4)
        done += w
    out += (1 - done)[..., None] * (c.sum((0, 1)) / a.sum())
    return colour * alpha[..., None] + out * (1 - alpha[..., None])


def resize(a, w, h):
    raw = np.ascontiguousarray(a, "<f4").tobytes()
    out = subprocess.run(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "gbrapf32le", "-s", f"{a.shape[2]}x{a.shape[1]}", "-i", "-",
                          "-vf", f"scale={w}:{h}:flags=lanczos", "-f", "rawvideo", "-pix_fmt", "gbrapf32le", "-"],
                         input=raw, capture_output=True, check=True).stdout
    return np.frombuffer(out, "<f4").reshape(4, h, w)


def scale_rgba(rgb, alpha, w, h):
    p = np.stack([rgb[..., 1], rgb[..., 2], rgb[..., 0], alpha])
    g, b, r, a = resize(p, w, h)
    return np.stack([r, g, b], -1), np.clip(a, 0, 1)


def save(path, rgb, alpha, gain, quality=88):
    srgb = np.clip(rgb * gain, 0, 1) ** (1 / 2.2)
    a = (np.clip(np.concatenate([srgb, alpha[..., None]], -1), 0, 1) * 255 + 0.5).astype(np.uint8)
    png = path + ".png"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{a.shape[1]}x{a.shape[0]}", "-i", "-", png],
                   input=a.tobytes(), check=True)
    subprocess.run(["cwebp", "-quiet", "-exact", "-q", str(quality), "-alpha_q", "95", png, "-o", path + ".webp"], check=True)


def main(source, out):
    rng = np.random.default_rng(7)
    atlas = np.zeros((2 * CELL, 4 * CELL, 3), np.float32)
    cover = np.zeros((2 * CELL, 4 * CELL), np.float32)
    exposure = None
    for i, (name, x0, x1, ax, ay, by, half, power) in enumerate(TREES):
        top = min(ay - 26, 1500 if ay < 1600 else ay - 26)
        img, s = load(source, (x0, top, x1, by + 8))
        alpha, colour = matte(img, s)
        h, w = alpha.shape
        y, x = np.mgrid[0:h, 0:w]
        t = np.clip((y - (ay - top) * s) / ((by - ay) * s), 0, 1)
        limit = (6 + half * t ** power) * s
        # Neighbouring crowns overlap. Follow lit boughs outwards and the
        # dark gaps between them inwards, so the cut keeps the tree's own edge.
        lum = np.log(colour.mean(-1) + 0.004)
        bough = blur(lum, s) - blur(lum, 7 * s)
        fine = blur(rng.standard_normal((h, w)).astype(np.float32), s)
        rough = np.clip(bough / bough.std(), -2, 2) * 11 * s + fine / fine.std() * 3 * s
        edge = np.clip((limit + rough * np.minimum(1, 3 * t) - np.abs(x - (ax - x0) * s)) / (3.5 * s), 0, 1)
        foot = np.clip(((by - top) * s - y + rough * 0.4) / (5 * s), 0, 1)
        alpha = alpha * edge * foot
        colour = bleed(colour, alpha)
        if exposure is None:
            exposure = 0.55 / np.percentile(colour[alpha > 0.9], 98)
        k = min((CELL - 24) / h, (CELL - 24) / w)
        nw, nh = int(w * k), int(h * k)
        c, a = scale_rgba(colour, alpha, nw, nh)
        a = attached(a)
        ox, oy = (i % 4) * CELL + (CELL - nw) // 2, (i // 4) * CELL + CELL - nh
        cell = np.s_[(i // 4) * CELL:(i // 4 + 1) * CELL, (i % 4) * CELL:(i % 4 + 1) * CELL]
        atlas[cell] = (c * a[..., None]).sum((0, 1)) / a.sum()
        atlas[oy:oy + nh, ox:ox + nw] = c
        cover[oy:oy + nh, ox:ox + nw] = a
        print(name, (w, h), "scale %.2f" % k, "aspect %.3f" % (w / h), "cover %.2f" % a.mean(), flush=True)
    save(f"{out}/firs", atlas, cover, exposure)


if __name__ == "__main__":
    main(*sys.argv[1:3])
