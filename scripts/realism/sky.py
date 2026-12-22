"""Fit a CC0 photographic sky to the sun of the game and pack it as LDR.

Source: Kloofendal 38d Partly Cloudy (pure sky), Poly Haven (CC0), 4k .hdr.
  blender-python sky.py kloofendal_38d_partly_cloudy_puresky_4k.hdr out_dir
Output: sky.webp, azimuth from the sun (centre) by elevation 0..90 (top = 90).
The shader decodes linear = 0.6 * t / (1 - t), t = texel squared.
"""
import subprocess
import sys

import numpy as np

SUN_AZ, SUN_EL, GAME_EL = 215.89, 38.0, 28.7
W, H = 4096, 1024

src, out = sys.argv[1:3]
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", src, "-f", "rawvideo", "-pix_fmt", "gbrpf32le", "-"],
                     capture_output=True, check=True).stdout
g, b, r = np.frombuffer(raw, "<f4").reshape(3, 2048, 4096)
pano = np.stack([r, g, b], -1)
# Lower the sun: the horizon and the zenith keep their place.
el = (1 - (np.arange(H) + 0.5) / H) * 90
el = np.interp(el, [0, GAME_EL, 90], [1.2, SUN_EL, 90])
y = (0.5 - el / 180) * 2048 - 0.5
x = (SUN_AZ / 360 * 4096 - W / 2 + np.arange(W) + 0.5) % 4096
y0 = np.floor(y).astype(int)
fy = (y - y0)[:, None, None]
xi = x.astype(int)
sky = pano[np.clip(y0, 0, 2047)][:, xi] * (1 - fy) + pano[np.clip(y0 + 1, 0, 2047)][:, xi] * fy
t = np.sqrt(sky / (sky + 0.6))
noise = np.random.default_rng(7).random(t.shape) - 0.5
px = np.clip(t * 255 + 0.5 + noise * 0.8, 0, 255).astype(np.uint8)
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-i", "-",
                f"{out}/sky.png"], input=px.tobytes(), check=True)
subprocess.run(["cwebp", "-quiet", "-q", "95", "-m", "6", f"{out}/sky.png", "-o", f"{out}/sky.webp"], check=True)
