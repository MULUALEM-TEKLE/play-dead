"""Repack native head islands. Bake high-to-low detail in tangent space."""

import json
import struct
import subprocess
import sys
from pathlib import Path

from raster import np, interp, pixels

source, folder = map(Path, sys.argv[-2:])
low = dict(np.load(folder / "reduced.npz"))
high = dict(np.load(folder / "full.npz"))


def extract():
    with source.open("rb") as f:
        f.seek(12)
        length, tag = struct.unpack("<I4s", f.read(8))
        assert tag == b"JSON"
        gltf = json.loads(f.read(length))
        offset = f.tell() + 8
        for image in gltf["images"]:
            if image["name"] not in ["normal", "Image_0"]:
                continue
            view = gltf["bufferViews"][image["bufferView"]]
            f.seek(offset + view.get("byteOffset", 0))
            (folder / image["name"]).write_bytes(f.read(view["byteLength"]))


def read(name, size):
    raw = subprocess.check_output(
        ["magick", str(folder / name), "-resize", f"{size}x{size}", "-depth", "8", "rgb:-"]
    )
    return np.frombuffer(raw, np.uint8).reshape(size, size, 3).copy()


def save(name, data, quality):
    h, w, _ = data.shape
    path = folder / (name + ".jpg")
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
            str(quality),
            str(path),
        ],
        input=data.clip(0, 255).astype("uint8").tobytes(),
        check=True,
    )
    print(name, path.stat().st_size, flush=True)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-8)


def pack(uv, size):
    # Translate whole UV islands by even pixel offsets to keep both colour
    # and half-resolution tangent maps exactly on their original texels.
    ptr = np.arange(len(uv))
    lookup = {}

    def root(a):
        while a != ptr[a]:
            a = ptr[a]
        return a

    for i, face in enumerate((uv * 1e6).round().astype(int)):
        for q in face:
            k = tuple(q)
            if k in lookup:
                ptr[root(i)] = root(lookup[k])
            else:
                lookup[k] = i
    labels = np.array([root(a) for a in ptr])
    rects = []
    for i in np.unique(labels):
        a = uv[labels == i].reshape(-1, 2) * 8192
        x, y = np.maximum(0, np.floor(a.min(0) / 2) * 2 - 12).astype(int)
        w, h = np.minimum(8192, np.ceil(a.max(0) / 2) * 2 + 12).astype(int) - (x, y)
        rects.append((h, w, x, y, i))
    skyline = np.zeros(size, int)
    atlas = np.zeros((size, size, 3), np.uint8)
    atlas[:] = (78, 53, 38)
    normals = np.full((size // 2, size // 2, 3), [128, 128, 255], np.uint8)
    original, detail = read("Image_0", 8192), read("normal", 4096)
    remap = uv * 8192
    for h, w, x, y, i in sorted(rects, reverse=True):
        dy, dx = min((skyline[j : j + w].max(), j) for j in range(0, size - w + 1, 2))
        assert dy + h <= size
        skyline[dx : dx + w] = dy + h
        remap[labels == i] += [dx - x, dy - y]
        atlas[dy : dy + h, dx : dx + w] = original[y : y + h, x : x + w]
        normals[dy // 2 : (dy + h) // 2, dx // 2 : (dx + w) // 2] = detail[
            y // 2 : (y + h) // 2, x // 2 : (x + w) // 2
        ]
    print("Head atlas used", skyline.max(), flush=True)
    return atlas, normals, remap / size


def head_maps(mask):
    atlas, normals, uv = pack(low["uv"].reshape(-1, 3, 2)[mask], 3584)
    # The eyes have their own optics. Leave just a shaded socket in the fur.
    points = low["p"][low["f"][mask]]
    for y, x, i, b in pixels(uv * len(atlas), len(atlas)):
        px, py, pz = interp(points, i, b).T
        r = np.hypot((abs(px - 0.0127) - 0.063) / 0.019, (py - 0.818) / 0.013)
        blend = np.clip((1.24 - r) / 0.32, 0, 1) * (pz > 0.512)
        val = atlas[y, x].astype("f")
        dark = np.array([42, 26, 20]) + (val.mean(1, keepdims=True) - 75) * 0.08
        atlas[y, x] = val + (dark - val) * blend[:, None]
    save("Head", atlas, 90)
    save("HeadNormal", normals, 92)
    return uv


def bake_body(mask, size=2048):
    # The reducer locks the UV seams. For each low triangle texel sample
    # the dense skinned surface at the same UV, then change tangent frames.
    base = read("Image_0", size)
    normal = read("normal", size)
    high_n = np.zeros((size, size, 3), "f")
    where = high["p"][high["f"], 2].min(1) < 0.34
    tri = high["norm"][high["f"][where]]
    high_uv = high["uv"].reshape(-1, 3, 2)[where]
    for y, x, i, b in pixels(high_uv * size, size):
        high_n[y, x] = interp(tri, i, b)
    low_uv = low["uv"].reshape(-1, 3, 2)[mask]
    tri = low["norm"][low["f"][mask]]
    pos = low["p"][low["f"][mask]]
    tangent = low["tan"].reshape(-1, 3, 3)[mask]
    sign = low["sign"].reshape(-1, 3)[mask, 0]
    # Blend the elbow stripe's value toward nearby fur. Retain strand detail.
    blurred = subprocess.check_output(
        ["magick", "-size", f"{size}x{size}", "-depth", "8", "rgb:-", "-blur", "0x10", "rgb:-"],
        input=base.tobytes(),
    )
    blurred = np.frombuffer(blurred, np.uint8).reshape(size, size, 3)
    for y, x, i, b in pixels(low_uv * size, size):
        px, py, pz = interp(pos, i, b).T
        amount = np.exp(-(((py - 0.365) / 0.105) ** 2)) * np.clip((pz + 0.36) / 0.12, 0, 1)
        rgb = base[y, x].astype("f")
        avg = blurred[y, x].astype("f")
        delta = np.clip([85, 59, 42] - avg, -14, 27)
        base[y, x] = (rgb + delta * amount[:, None] * 0.72).clip(0, 255)
        n, t = unit(interp(tri, i, b)), unit(interp(tangent, i, b))
        bit = np.cross(n, t) * sign[i, None]
        delta = high_n[y, x] - n
        delta[np.linalg.norm(delta, axis=1) > 0.45] = 0
        nmap = normal[y, x] / 127.5 - 1
        nmap[:, 0] += (delta * t).sum(1)
        nmap[:, 1] += (delta * bit).sum(1)
        normal[y, x] = np.rint(127.5 * (1 + unit(nmap)))
    save("Body", base, 89)
    save("BodyNormal", normal, 91)


extract()
head = low["p"][low["f"], 2].mean(1) > 0.29
uv = low["uv"].reshape(-1, 3, 2)
uv[head] = head_maps(head)
np.savez(folder / "atlas.npz", head=head, uv=uv)
bake_body(~head)
