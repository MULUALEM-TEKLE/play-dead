"""Replace the coarse nostrils with a continuous rolled leather and recessed lining."""

import numpy as np
from face import grid
from lids import bridge, smooth


def refine(loop):
    # Periodic cubic midpoints around the opening, including the curved alar slit.
    a = np.array(loop, float)
    b = np.roll(a, -1, axis=0)
    mids = (9 * (a + b) - np.roll(a, 1, axis=0) - np.roll(b, -1, axis=0)) / 16
    return np.stack([a, mids], 1).reshape(-1, 3)


def rhinarium(data):
    p, f = data["p"], data["f"]
    mm = p * 1000 - [14.5, 0, 0]
    x, y, z = mm.T
    # Cut on the dense, protected part of the source, retaining the outer
    # transition to hair. The two wings share a midline from bridge to lip.
    interior = (np.hypot(x / 41, (y - 725) / 36) < 1) & (z > 635)
    remove = interior[f].any(1)
    tri = f[remove]
    edges = np.concatenate([tri[:, [j, (j + 1) % 3]] for j in range(3)])
    pairs, count = np.unique(np.sort(edges, 1), axis=0, return_counts=True)
    rim = np.unique(pairs[count == 1])
    assert len(rim) == 30
    # XYZ in millimetres on the left side, travelling from the outer
    # commissure over the roof, around the septum and under the nostril.
    opening = refine([
        [35,719,658], [32,721,662], [29,725,666], [25,729,669],
        [20,731,671], [15,731,672], [11,729,672], [9,726,670],
        [9,722,668], [11,718,666], [15,715,664], [20,714,663],
        [24,715,663], [27,717,663], [31,718,661], [34,718,659],
    ])
    roll = refine([
        [38,718,657], [37,724,664], [32,730,670], [26,734,674],
        [20,736,675], [14,736,676], [9,734,676], [5,728,674],
        [5,721,671], [8,715,668], [13,711,667], [19,709,666],
        [25,710,666], [29,714,664], [33,716,661], [36,716,659],
    ])
    outer = np.array([
        [39,718,653], [40,724,658], [39,730,661], [37,735,664],
        [34,740,666], [30,745,669], [25,749,671], [20,752,672],
        [15,754,672], [10,755,672], [5,756,672], [0,756,672],
        [0,748,675], [0,741,676.58], [0,733,675], [0,726,672],
        [0,718,667], [0,711,662], [0,703,658], [0,696,654],
        [0,689,651], [5,690,655], [11,692,657], [17,695,658],
        [23,698,658], [27,701,657], [30,703,656], [33,706,655],
        [35,709,653], [37,711,652], [38,713,652], [39,715,652],
    ], float)
    # Preserve the contact landmark. Small offsets in the lateral creases
    # avoid a mirrored highlight without changing the flare control range.
    roof = opening[:, 1] > 722
    deep = opening * [0.74, 0.68, 0.12] + [5, 231, 566]
    wall = opening * [0.94, 0.91, 1] + [1, 65, -5.6]
    bevel = opening * 0.62 + roll * 0.38
    bevel[:, 2] += np.where(roof, 1.65, 0.8)
    bevel[:, 2] = np.minimum(bevel[:, 2], 676)
    fold = roll * 0.48 + outer * 0.52
    fold[:, 2] += np.interp(np.arange(32), [0,3,8,14,18,22,26,30,31],
                            [-1.6,0.6,1.2,0.9,2.1,1.8,0.4,-2.2,-1.9])
    fold[:, 2] = np.minimum(fold[:, 2], 676)
    rings = np.stack([deep, wall, opening, bevel, roll, fold, outer])
    light = np.array([0.021, 0.17, 0.46, 0.83, 1, 0.95, 0.93])
    wet = np.array([0, 0.05, 0.32, 0.72, 0.39, 0.11, 0.05])
    faces, border = [], []
    pts, paint = [], []
    shared = {}
    for sign in (1, -1):
        loops = rings.copy()
        loops[:, :, 0] *= sign
        if sign < 0:
            loops[:, :, 1] += smooth(0, 32, -loops[:, :, 0]) * 0.72
        ids = []
        for j, row in enumerate(loops):
            for i, point in enumerate(row):
                if point[0] == 0 and i in shared:
                    ids.append(shared[i])
                    continue
                idx = len(p) + len(pts)
                ids.append(idx)
                if point[0] == 0:
                    shared[i] = idx
                elif j == len(loops) - 1:
                    border.append(idx)
                pts.append(point)
                gloss = wet[j] * (1 if i >= 16 else 0.48) * (0.8 + 0.2 * np.cos(i * 0.8 + sign))
                paint.append([light[j], gloss, 0])
        ids = np.array(ids)
        faces.extend(ids[grid(loops, sign > 0, True)])
        for i in range(1, 31):
            faces.append(ids[[0, i, i + 1] if sign > 0 else [0, i + 1, i]])
    border.extend([shared[11], shared[20]])
    extra = (np.array(pts) + [14.5, 0, 0]) * 0.001
    data["p"] = np.vstack([p, extra]).astype(p.dtype)
    xy = (data["p"][:, :2] - [0.0145, 0.725]) / [0.041, 0.036]
    faces.extend(bridge(border, rim, xy))
    faces = np.array(faces)
    # The material uses rest-space pores here. Match the original UVs on
    # the entire perimeter so that only the leather replaces the atlas.
    uv = np.zeros((len(data["p"]), 2))
    uv[f[remove]] = data["uv"][remove]
    uv[len(p):] = uv[rim[np.argmin(np.linalg.norm(
        xy[len(p):, None] - xy[rim], axis=2), axis=1)]]
    data["f"] = np.vstack([f[~remove], faces])
    data["head"] = np.r_[data["head"][~remove], np.ones(len(faces), bool)]
    data["uv"] = np.vstack([data["uv"][~remove], uv[faces]])
    data["weights"] = np.pad(data["weights"], ((0, len(pts)), (0, 0)))
    data["weights"][len(p):, 25] = 1
    data["paint"] = np.vstack([np.ones_like(p), paint])
