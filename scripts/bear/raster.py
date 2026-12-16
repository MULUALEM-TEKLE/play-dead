"""Small UV rasterizer using Blender's bundled NumPy."""

import numpy as np


def pixels(tris, size, batch=500000):
    # Sample at pixel centres. Skip degenerate UV triangles.
    lo = np.maximum(np.ceil(tris.min(1) - 0.5).astype(int), 0)
    hi = np.minimum(np.floor(tris.max(1) - 0.5).astype(int) + 1, size)
    spans = (hi - lo).clip(min=0)
    count = spans.prod(1)
    ends = count.cumsum()
    for start in range(0, ends[-1], batch):
        offsets = np.arange(start, min(start + batch, ends[-1]))
        ids = np.searchsorted(ends, offsets, side="right")
        local = offsets + count[ids] - ends[ids]
        x = lo[ids, 0] + local % spans[ids, 0]
        y = lo[ids, 1] + local // spans[ids, 0]
        a, b, c = tris[ids].transpose(1, 2, 0)
        cx, cy = c - a
        bx, by = b - a
        dx, dy = x + 0.5 - a[0], y + 0.5 - a[1]
        det = bx * cy - cx * by
        det[abs(det) < 1e-9] = np.nan
        u = (dx * cy - dy * cx) / det
        v = (dy * bx - dx * by) / det
        w = 1 - u - v
        hit = (u >= -1e-6) & (v >= -1e-6) & (w >= -1e-6)
        yield y[hit], x[hit], ids[hit], np.stack([w[hit], u[hit], v[hit]], 1).astype("f")


def interp(values, ids, bary):
    return np.einsum("ijk,ij->ik", values[ids], bary)
