"""Original procedural barbs on a tapered vane and fibres around the pupil."""

from pathlib import Path
import subprocess
import numpy as np


def write(path, data):
    h, w, c = data.shape
    subprocess.run(
        [
            "magick",
            "-size",
            f"{w}x{h}",
            "-depth",
            "8",
            "rgba:-" if c == 4 else "rgb:-",
            "-strip",
            "-quality",
            "94",
            str(path),
        ],
        input=(data * 255).clip(0, 255).astype("uint8").tobytes(),
        check=True,
    )


def maps(folder):
    rng = np.random.default_rng(108)
    n = 512
    y, x = np.indices((n, n)) / n * 2 - 1
    r = np.hypot(x, y)
    a = np.arctan2(y, x)
    ray = a + 0.012 * np.sin(33 * a + r * 9) + 0.007 * np.sin(a * 49 - r * 7)
    noise = rng.normal(0, 0.027, r.shape)
    fibers = (
        0.062 * np.sin(ray * 143)
        + 0.043 * np.sin(ray * 82 + 7 * r)
        + 0.038 * np.sin(ray * 239 - 10 * r)
        + 0.02 * np.sin(ray * 317 + r * 19)
    )
    fleck = np.maximum(0, np.cos(a * 71 + np.sin(a * 43) * 2 + r * 9)) ** 6
    gold = np.exp(-(((r - 0.47) / 0.16) ** 2))
    iris = [1 - 0.04 * gold, 0.901 - 0.19 * gold, 0.547 - 0.29 * gold]
    iris = np.stack(iris, 2) * (0.93 + fibers + noise - 0.17 * fleck)[:, :, None]
    iris *= (0.53 + 0.47 * np.clip((r - 0.37) * 11, 0, 1))[:, :, None]
    iris *= (0.11 + 0.89 * np.clip((0.995 - r) * 9, 0, 1))[:, :, None]
    brow = np.clip((-y - 0.045 + 0.18 * x) / 0.53, 0, 1)
    iris *= (1 - 0.69 * brow**1.45)[:, :, None]
    lacuna = np.maximum(0, np.sin(a * 39 + 3.1 * np.sin(17 * a + r * 10)) - 0.55)
    iris *= (1 - lacuna * np.exp(-((r - 0.59) / 0.16) ** 2) * 0.54)[..., None]
    write(folder / "Iris.jpg", iris)

    # Root at v=0. Concave barbs, a raised central rachis, worn tips and
    # staggered splits on opposite sides. The boundary is cut with alpha test.
    y, x = np.indices((1024, 256)) / np.array([1023, 255])[:, None, None]
    x = x * 2 - 1
    s = np.abs(x)
    w = y - (0.13 - 0.085 * y) * (s + 0.25 * x + 0.21 * np.sin(3 * s))
    fringe = np.sin(w * 1278 + x * 4) + 0.43 * np.cos(w * 2441 + x * 7)
    fray = s + 0.015 * fringe + 0.026 * rng.normal(size=s.shape)
    alpha = fray < 1.025
    for side in (-1, 1):
        for i in range(37):
            t = rng.uniform(0.14, 0.98)
            length = rng.uniform(0.055, 0.65)
            alpha &= ~((x * side > 1 - length) & (np.abs(w - t) < 0.006 * (s - 1 + length)))
    shaft = np.exp(-(((x - 0.018 * np.sin(y * 6)) / (0.025 - 0.019 * y)) ** 2))
    grain = rng.normal(0, 0.027, s.shape)
    vane = (
        0.65
        + 0.073 * fringe
        + 1.28 * grain
        + 0.32 * shaft
        - 0.12 * (x < 0)
        + 0.23 * s**5
        + 0.21 * y
        - 0.21 * (1 - y) ** 2
        + 0.055 * np.sin(y * 6)
    )
    # Keep a soft shadow beside the pale shaft even when a white feather
    # spans only 10–20 pixels. Curved bundles open into ragged edge barbs.
    comb = y - (0.24 - 0.155 * y) * (s + 0.13 * x - 0.35 * s**2)
    floss = np.sin(159 * comb + 2 * x) + 0.54 * np.cos(271 * comb - x)
    bundles = np.cos(68 * comb + 0.7 * np.sin(123 * comb + 4 * x))
    hollow = np.exp(-(((x + 0.13) / 0.16) ** 2))
    white = 0.89 + 0.029 * fringe + 0.046 * floss + 0.035 * bundles + grain
    white += 0.1 * shaft + 0.067 * np.exp(-((x / 0.086) ** 2)) - 0.115 * hollow
    white += 0.06 * s**4 - 0.043 * (x < 0) + 0.046 * y
    fringe_limit = 0.91 + 0.056 * fringe + 0.06 * bundles + 0.085 * floss
    tips = alpha & (fray < fringe_limit)
    light = np.stack([white, white * 0.987, white * 0.958, tips], 2)
    # Retain low-frequency variation after the atlas is mipmapped down to
    # a couple of dozen pixels per feather. The scalloped tawny margin on
    # each covert continues the pattern of the original mantle.
    mottle = np.sin(78 * w + 4 * x) * np.sin(43 * w - 3 * x)
    barbs = np.sin(321 * w + 2 * x) + np.sin(217 * w - x)
    edge = 0.8 * s**6 + np.clip((y - 0.89) * 10, 0, 1) ** 2
    ochre = np.clip(edge + 0.062 * mottle, 0, 1)
    dark = (
        vane * 0.84
        + 0.045 * barbs
        + 0.074 * mottle
        - 0.09 * (1 - y)
        + 0.35 * np.exp(-((x / 0.036) ** 2))
        + 0.084 * np.cos(8 * x)
        + 0.03 * np.sin(w * 39)
    )
    dark = np.stack([dark + 0.39 * ochre, dark + 0.21 * ochre, dark + 0.08 * ochre, alpha], 2)
    write(folder / "Vane.png", np.concatenate([light, dark], 1))


def feathers(rig):
    mat = rig.material("Vanes", rough=0.79, double=True)
    spec = rig.doc["materials"][mat]
    spec.update(alphaMode="MASK", alphaCutoff=0.49)
    images = rig.doc["images"]
    images.append(
        dict(
            name="Vane", bufferView=rig.view((rig.folder / "Vane.png").read_bytes()), mimeType="image/png"
        )
    )
    spec["pbrMetallicRoughness"]["baseColorTexture"] = dict(index=len(rig.doc["textures"]))
    rig.doc["textures"].append(dict(source=len(images) - 1))
    return mat


if __name__ == "__main__":
    import sys

    maps(Path(sys.argv[-1]))
