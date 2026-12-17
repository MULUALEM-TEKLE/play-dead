"""Lay out the unaltered review frames with their pose names."""

from pathlib import Path
import subprocess
import sys

out = Path(sys.argv[-1])
font = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"


def sheet(name, title, labels, cols, size):
    args = [
        "magick",
        "montage",
        "-background",
        "#192735",
        "-fill",
        "#edf3f7",
        "-font",
        font,
        "-pointsize",
        "24",
        "-geometry",
        f"{size}x+5+7",
        "-tile",
        f"{cols}x",
    ]
    for file, label in labels:
        args += ["-label", label, str(out / file)]
    path = str(out / (name + ".jpg"))
    subprocess.run(args + ["-quality", "96", path], check=True)
    subprocess.run(
        [
            "magick",
            path,
            "-gravity",
            "north",
            "-background",
            "#192735",
            "-splice",
            "0x74",
            "-font",
            font,
            "-fill",
            "#ffdb87",
            "-pointsize",
            "32",
            "-annotate",
            "+0+22",
            title,
            "-quality",
            "94",
            path,
        ],
        check=True,
    )


sheet(
    "turntable",
    "PLAY DEAD     /     BALD EAGLE     /     45° STEPS",
    [(f"turn-{i:03}.png", f"{i}°") for i in range(0, 360, 45)],
    4,
    768,
)
sheet(
    "poses",
    "PLAY DEAD     /     BALD EAGLE     /     EXPORTED POSES",
    [
        (next(out.glob(f"{i:02}-*.png")).name, f"{i:02}    {label}")
        for i, label in enumerate(
            [
                "170° head turn",
                "Full span",
                "Folded wings",
                "Hop preparation",
                "Peck at 0.30 s",
                "Landing flare",
                "Raised hackles",
                "Closed lids",
                "Third eyelid",
                "Takeoff",
            ],
            1,
        )
    ],
    5,
    740,
)
