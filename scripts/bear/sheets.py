"""Caption side and front pairs with the actual source frame numbers."""

import subprocess
import sys
from pathlib import Path


source, dest = map(Path, sys.argv[1:3])
dest.mkdir(parents=True, exist_ok=True)
font = "/System/Library/Fonts/HelveticaNeue.ttc"


def sheet(name, title, caption, rows, width, height):
    cols = len(rows[0])
    w, h = cols * (width + 12) + 20, len(rows) * (height + 45) + 102
    args = [
        "magick",
        "-size",
        f"{w}x{h}",
        "xc:#17232c",
        "-font",
        font,
        "-fill",
        "#fbf6e7",
        "-pointsize",
        "36",
        "-annotate",
        "+16+45",
        title,
        "-fill",
        "#adcbc9",
        "-pointsize",
        "22",
        "-annotate",
        "+16+78",
        caption,
    ]
    for j, row in enumerate(rows):
        for i, (label, files) in enumerate(row):
            x, y = 16 + i * (width + 12), 99 + j * (height + 45)
            args += [
                "(",
                *map(str, files),
                "+append",
                ")",
                "-geometry",
                f"+{x}+{y}",
                "-composite",
                "-pointsize",
                "20",
                "-fill",
                "#e1edf0",
                "-annotate",
                f"+{x}+{y+height+27}",
                label,
            ]
    subprocess.run(args + ["-quality", "93", str(dest / (name + ".jpg"))], check=True)


for name in sys.argv[3:]:
    if name == "blink":
        frames = [85, 90, 94, 97, 103, 111]
        cells = [
            (f"Frame {frame}   /   {frame/30:.2f} s", [source / f"blink-{frame}.png"])
            for frame in frames
        ]
        sheet(
            name,
            "Play Dead   /   Slow blink",
            "look   /   30 fps   /   30 cm from the eye",
            [cells[i : i + 2] for i in range(0, len(cells), 2)],
            528,
            330,
        )
    elif name == "detail":
        events = [("sniff", 24), ("lean-in", 78), ("ear-to-chest", 95), ("offended", 98)]
        cells = [
            (f"{clip}   /   Frame {frame}", [source / f"{clip}_{frame}_player.png"])
            for clip, frame in events
        ]
        sheet(
            name,
            "Play Dead   /   Expressions",
            "Low camera   /   Fresh GLB import in Blender",
            [cells[:2], cells[2:]],
            640,
            556,
        )
    elif name == "face":
        poses = [
            ("open", "Open"),
            ("half", "Half blink"),
            ("closed", "Closed"),
            ("jaw", "Jaw at 25 degrees"),
        ]
        views = [("front", "Front"), ("q", "Three-quarter"), ("side", "Profile")]
        rows = [
            [(f"{label}   /   {angle}", [source / f"{pose}-{view}.png"]) for view, angle in views]
            for pose, label in poses
        ]
        sheet(
            name,
            "Play Dead   /   Face at 30 cm",
            "Fresh GLB import in Blender   /   No shell fur",
            rows,
            640,
            544,
        )
        for stem, title, caption in [
            ("closed", "Closed eye", "Upper and lower lids   /   30 cm with a long lens"),
            ("jaw", "Incisors and gums", "Jaw at 25 degrees   /   View from below"),
        ]:
            sheet(
                stem + "-tight",
                "Play Dead   /   " + title,
                "Fresh GLB import in Blender",
                [[(caption, [source / (stem + "-tight.png")])]],
                800,
                520,
            )
    else:
        cells = []
        for j in range(8):
            side = max(
                source.glob(f"{name}_side_{j}_*.png"), key=lambda path: path.stat().st_mtime_ns
            )
            front = source / side.name.replace("_side_", "_front_")
            frame = int(side.stem.split("_")[-1])
            cells.append((f"Frame {frame:03d}    /    {frame/30:.2f} s", [side, front]))
        rows = [cells[i : i + 2] for i in range(0, 8, 2)]
        sheet(
            name,
            "Play Dead   /   " + name,
            "30 fps   /   Side and front at the same frame   /   Fresh GLB import",
            rows,
            752,
            300,
        )
