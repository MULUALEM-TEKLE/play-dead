"""Shared Y-up geometry in metres. The eagle uses the bear's glTF serializer."""

from collections import defaultdict
from pathlib import Path
import sys
import numpy as np

sys.path.insert(1, str(Path(__file__).resolve().parents[1] / "bear"))
from glb import Rig, unit, normal_vectors
from motion import rotation, quaternion, align, X, Y, Z, I


def vec(x, y, z):
    return np.array([x, y, z], float)


class Eagle(Rig):
    def __init__(self, path, layout):
        names = list(layout)
        points = [layout[n][1] for n in names]
        self.index = {name: j for j, name in enumerate(names)}
        self.parents = np.array([self.index[layout[n][0]] for n in names])
        super().__init__(path, names, points, self.parents)
        self.doc["asset"]["generator"] = "Play Dead • eagle tools"
        self.doc["skins"][0]["name"] = "Haliaeetus"
        self.doc["nodes"][0]["name"] = "Eagle"
        self.pts = dict(zip(names, self.points))
        self.parts = defaultdict(list)

    def access(self, arr, dtype="f", bounds=False, normalized=False):
        if bounds and arr.ndim == 1:
            arr = arr * 0.5  # 60 Hz here, 30 Hz in the shared writer
        # The bear writer zeroes alpha for its coat shader. Keep the four-byte
        # vertex stride and restore opaque alpha for the eagle's own materials.
        if normalized and dtype == "B":
            arr[:, 3] = 255
        return super().access(arr, dtype, bounds, normalized)

    def finish(self):
        for name, tiles in self.parts.items():
            first, faces = 0, []
            for part in tiles:
                faces.append(part["f"] + first)
                first += len(part["p"])
            merged = {
                k: np.concatenate([t[k] for t in tiles]) for k in ("p", "n", "color", "uv", "weights")
            }
            self.mesh(name, [dict(**merged, f=np.concatenate(faces), material=tiles[0]["material"])])

    def add(self, mat, p, f, bone, uv=None, color=(1, 1, 1), normal=None):
        p, f = np.array(p), np.array(f)
        name = self.doc["materials"][mat]["name"]
        if isinstance(bone, str):
            bone = {bone: 1}
        if isinstance(bone, dict):
            weights = np.zeros((len(p), len(self.names)), "f")
            for key, w in bone.items():
                weights[:, self.index[key]] = w
        else:
            weights = bone
        if uv is None:
            uv = np.zeros((len(p), 2))
        rgb = np.ones((len(p), 4))
        rgb[:, :3] *= color
        n = normal_vectors(p, f) if normal is None else normal
        self.parts[name].append(dict(p=p, f=f, material=mat, weights=weights, uv=uv, n=n, color=rgb))


def grid(rows, cols, reverse=False, wrap=False):
    faces = []
    for r in range(rows - 1):
        for j in range(cols if wrap else cols - 1):
            a = r * cols + j
            b = r * cols + (j + 1) % cols
            faces += [(a, b, a + cols), (a + cols, b, b + cols)]
    return np.array(faces)[:, :: -1 if reverse else 1]


def tube(rig, mat, points, radii, bone, n=10, axis=X, color=(1, 1, 1)):
    """Swept rings with independent radii. axis controls the bill / claw cross section."""
    points = np.array(points)
    tangent = unit(np.gradient(points, axis=0))
    v = unit(np.cross(tangent, axis))
    u = np.cross(v, tangent)
    r = np.array(radii)
    if r.ndim == 1:
        r = np.stack([r, r], 1)
    a = np.arange(n) * np.pi * 2 / n
    p = (
        points[:, None]
        + u[:, None] * (r[:, 0:1] * np.cos(a))[:, :, None]
        + v[:, None] * (r[:, 1:2] * np.sin(a))[:, :, None]
    )
    if isinstance(bone, dict):
        bone = {k: np.repeat(w, n) for k, w in bone.items()}
    rig.add(mat, p.reshape(-1, 3), grid(len(points), n, wrap=True), bone, color=color)
