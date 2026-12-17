"""A narrow glTF 2.0 writer for this skinned mesh. All coordinates are Y up."""

import json
import struct
from pathlib import Path

import numpy as np


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def normal_vectors(p, f):
    a, b, c = p[f].transpose(1, 0, 2)
    n = np.zeros_like(p)
    tri = np.cross(b - a, c - a)
    for i in f.T:
        np.add.at(n, i, tri)
    return unit(n)


class Rig:
    def __init__(self, folder, names, points, parents):
        self.folder = Path(folder)
        self.names = names
        self.points = np.array(points)
        self.binary = bytearray()
        self.doc = dict(
            asset={"version": "2.0", "generator": "Play Dead bear tools"},
            scene=0,
            scenes=[{"nodes": [0]}],
            nodes=[],
            meshes=[],
            skins=[],
            materials=[],
            images=[],
            textures=[],
            accessors=[],
            bufferViews=[],
        )
        nodes = self.doc["nodes"]
        nodes.append(dict(name="Bear", children=[]))
        for i, name in enumerate(names[1:], 1):
            parent = int(parents[i])
            nodes.append(
                dict(name=name, translation=(self.points[i] - self.points[parent]).tolist())
            )
        for i in range(1, len(names)):
            nodes[int(parents[i])].setdefault("children", []).append(i)
        matrices = np.tile(np.eye(4), (len(names) - 1, 1, 1))
        matrices[:, 3, :3] = -self.points[1:]
        self.doc["skins"].append(
            dict(
                name="Grizzly",
                joints=list(range(1, len(names))),
                skeleton=1,
                inverseBindMatrices=self.access(matrices.reshape(-1, 16)),
            )
        )
        self.tris = 0

    def view(self, raw):
        self.binary.extend(bytes(-len(self.binary) % 4))
        views = self.doc["bufferViews"]
        views.append(dict(buffer=0, byteOffset=len(self.binary), byteLength=len(raw)))
        self.binary.extend(raw)
        return len(views) - 1

    def access(self, arr, dtype="f", bounds=False, normalized=False):
        a = np.ascontiguousarray(arr, dtype=dtype)
        k = 1 if a.ndim == 1 else a.shape[1]
        desc = dict(
            bufferView=self.view(a.tobytes()),
            count=len(a),
            componentType={"f": 5126, "H": 5123, "B": 5121, "I": 5125}[dtype],
            type={1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}[k],
        )
        if bounds:
            desc["min"] = a.reshape(-1, k).min(0).tolist()
            desc["max"] = a.reshape(-1, k).max(0).tolist()
        if normalized:
            desc["normalized"] = True
        self.doc["accessors"].append(desc)
        return len(self.doc["accessors"]) - 1

    def texture(self, name):
        images = self.doc["images"]
        images.append(
            dict(
                name=name,
                bufferView=self.view((self.folder / (name + ".jpg")).read_bytes()),
                mimeType="image/jpeg",
            )
        )
        self.doc["textures"].append(dict(source=len(images) - 1))
        return dict(index=len(images) - 1)

    def material(self, name, rgb=(1, 1, 1), rough=0.72, alpha=1, coat=False, double=False):
        pbr = dict(metallicFactor=0, roughnessFactor=rough, baseColorFactor=[*rgb, alpha])
        mat = dict(name=name, pbrMetallicRoughness=pbr, doubleSided=double)
        if coat:
            pbr["baseColorTexture"] = self.texture(name)
            mat["normalTexture"] = dict(**self.texture(name + "Normal"), scale=0.88)
        if alpha < 1:
            mat["alphaMode"] = "BLEND"
        self.doc["materials"].append(mat)
        return len(self.doc["materials"]) - 1

    def mesh(self, name, parts):
        primitives = []
        for part in parts:
            p, f, material, weights = (part[k] for k in ["p", "f", "material", "weights"])
            assert np.isfinite(p).all() and f.max() < len(p) and f.min() >= 0
            self.tris += len(f)
            joints = np.argsort(-weights, axis=1)[:, :4]
            values = np.take_along_axis(weights, joints, axis=1)
            assert (values.sum(1) > 0.01).all()
            values = values / values.sum(1, keepdims=True)
            joints = np.maximum(0, joints - 1)
            attrs = dict(
                POSITION=self.access(p, bounds=True),
                NORMAL=self.access(part["n"] if "n" in part else normal_vectors(p, f)),
                JOINTS_0=self.access(joints, "B"),
                WEIGHTS_0=self.access(values),
            )
            colors = part.get("color")
            if name not in ("HeadCoat", "BodyCoat", "Corneas"):
                if colors is None:
                    colors = np.ones((len(p), 4))
                colors[:, 3] = 0
            if colors is not None:
                attrs["COLOR_0"] = self.access(
                    np.rint(colors.clip(0, 1) * 255), "B", normalized=True
                )
            if "uv" in part:
                attrs["TEXCOORD_0"] = self.access(part["uv"])
            idx = self.access(f.ravel(), "H" if len(p) < 65536 else "I")
            primitives.append(dict(attributes=attrs, indices=idx, material=material))
        self.doc["nodes"][0]["children"].append(len(self.doc["nodes"]))
        self.doc["nodes"].append(dict(name=name, mesh=len(self.doc["meshes"]), skin=0))
        self.doc["meshes"].append(dict(name=name, primitives=primitives))

    def animation(self, name, positions, rotations, fps=30):
        # Uniform frame samples. Omit constant rest channels.
        anim = dict(name=name, samplers=[], channels=[])
        times = self.access(np.arange(len(positions)) / fps, bounds=True)
        for j in range(1, len(self.names)):
            for path, data, base in [
                ("translation", positions[:, j], self.doc["nodes"][j]["translation"]),
                ("rotation", rotations[:, j], [0, 0, 0, 1]),
            ]:
                if np.max(np.abs(data - base)) < 1e-6:
                    continue
                anim["channels"].append(
                    dict(sampler=len(anim["samplers"]), target=dict(node=j, path=path))
                )
                anim["samplers"].append(
                    dict(input=times, output=self.access(data), interpolation="LINEAR")
                )
        self.doc.setdefault("animations", []).append(anim)

    def write(self, path):
        self.binary.extend(bytes(-len(self.binary) % 4))
        self.doc["buffers"] = [dict(byteLength=len(self.binary))]
        raw = json.dumps(self.doc, separators=(",", ":"), allow_nan=False).encode()
        raw += b" " * (-len(raw) % 4)
        size = 28 + len(raw) + len(self.binary)
        print(path, self.tris, "triangles", size, "bytes")
        assert self.tris <= 60000 and size <= 15000000
        with open(path, "wb") as f:
            f.write(struct.pack("<4sIII4s", b"glTF", 2, size, len(raw), b"JSON"))
            f.write(raw)
            f.write(struct.pack("<I4s", len(self.binary), b"BIN\0"))
            f.write(self.binary)
