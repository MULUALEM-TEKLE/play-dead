"""Visual keys in character space, converted to parent-local glTF channels.

The Mesh2Motion land study starts braking about a fifth of the way in.
The hocks pass under the breast at 16/40, touch at 19/40 and compress at
22/40. The thumb and outer flight feathers finish folding after 32/40.
The slower eagle exaggerates the arc, with its own wing and neck controls.
"""

from math import sin, cos, pi
import numpy as np
from anatomy import SIDES, WING, HEAD, PIVOT, FEET, fan, frame
from geometry import vec, rotation as R, quaternion, align, I


def ease(t, a, b):
    return 0.5 - 0.5 * cos(pi * max(0, min(1, (t - a) / (b - a))))


def pulse(t, a, b, c):
    return ease(t, a, b) - ease(t, b, c)


def keys(t, *points):
    for (a, u), (b, v) in zip(points, points[1:]):
        if t < b:
            return u + (v - u) * ease(t, a, b)
    return points[-1][1]


def pose(rig, name, t):
    turn = nod = roll = puff = lid = third = beak = breathe = 0
    lean = bow = crouch = strike = air = flare = tuck = rise = tail = 0
    spread = beat = twist = bank = 0
    slide = reach = stretch = 0
    walk = 0
    if name == "idle-breathe":
        breathe = sin(2 * pi * t / 3)
    if name == "look-around":
        turn = keys(
            t,
            (0, 0),
            (0.27, 29),
            (0.85, 29),
            (1.21, -55),
            (1.65, -55),
            (2.38, -170),
            (2.84, -170),
            (3.49, -34),
            (3.81, -34),
            (4.16, 0),
        )
        roll = keys(t, (0, 0), (0.26, -7), (0.85, -7), (1.21, 6), (1.69, 6), (2.39, 0))
        nod = pulse(t, 0.7, 1.19, 1.75) * 12 - 9 * pulse(t, 1.79, 2.4, 3.3)
    if name == "one-eye-stare":
        lean = ease(t, 0, 0.98) - ease(t, 2.74, 3.75)
        turn = keys(t, (0, 0), (0.69, -28), (1.1, -53), (1.61, -53), (2.17, 53), (2.72, 53), (3.42, 0))
        roll = keys(t, (0, 0), (1.1, 1.5), (1.63, 1.5), (2.17, -2), (2.72, -2), (3.5, 0))
    if name == "blink":
        lid = ease(t, 0, 0.112) - ease(t, 0.153, 0.32)
    if name == "third-lid-blink":
        third = ease(t, 0, 0.12) - ease(t, 0.14, 0.32)
    if name == "blush-ruff-puff":
        puff = ease(t, 0, 0.36) - ease(t, 0.55, 1.32)
        turn = keys(t, (0, 0), (0.39, 34), (0.56, 34), (0.98, -19), (1.15, -19), (1.5, 0))
        lid = pulse(t, 0.13, 0.32, 0.6)
        beak = puff * 3
        nod = puff * 14
    if name == "hop":
        crouch = pulse(t, 0, 0.22, 0.52) + 0.71 * pulse(t, 0.57, 0.84, 1.15)
        rise = 0.112 * pulse(t, 0.285, 0.535, 0.8)
        tuck = 0.3 * pulse(t, 0.32, 0.55, 0.75)
        spread = 0.36 * pulse(t, 0.15, 0.54, 0.99)
        beat = 18 * spread
        bow = 0.41 * crouch
    if name == "walk":
        walk = t * 2 * pi / 1.5
        slide = 0.019 * sin(walk)
        breathe = -0.82 * sin(2 * walk)
        nod = sin(2 * walk) * 1.8
    if name in ("glide-in", "slow-fly"):
        air = tuck = spread = 1
        tail = 0.47
        if name == "slow-fly":
            beat = 36 * sin(t * 2 * pi)
            twist = 10 * cos(t * 2 * pi)
        else:
            bank = -9 * sin(t * pi / 2) ** 2
            beat = 7 * sin(t * pi / 2) ** 2
    if name in ("slow-to-land", "flare-and-land"):
        air = 1 - ease(t, 0.27, 1.11)
        tuck = 1 - ease(t, 0.24, 0.89)
        flare = pulse(t, 0.19, 0.91, 1.59)
        crouch = 0.92 * pulse(t, 0.93, 1.27, 1.78)
        spread = 1 - ease(t, 1.15, 2.14)
        tail = 0.47 * air + 0.78 * flare
        beat = keys(t, (0, 0), (0.63, 39), (1.19, 16), (1.46, 3), (2.05, 0))
        twist = -52 * flare
        reach = pulse(t, 0.25, 0.79, 1.22)
        stretch = pulse(t, 0.19, 0.86, 1.24)
        puff = 0.52 * pulse(t, 1.14, 1.52, 2.18)
    if name == "take-off":
        air = ease(t, 0.57, 1.47)
        tuck = ease(t, 0.66, 1.32)
        crouch = pulse(t, 0, 0.49, 0.84)
        spread = ease(t, 0, 0.74)
        beat = keys(t, (0, 0), (0.65, 42), (1.23, -34), (1.77, 34), (2.3, -29), (2.76, 0))
        tail = 0.62 * spread
        twist = 8 * spread * sin(t * pi * 2)
    if name == "attack":
        strike = pulse(t, 0, 0.30, 0.78)
        lean = 1 - 0.77 * ease(t, 0.38, 1.22)
        spread = ease(t, 0, 0.473) - ease(t, 0.63, 1.55)
        beat = 24 * pulse(t, 0, 0.46, 1.11)
        twist = -11 * spread
        tail = 0.62 * spread
        beak = 2.3 * pulse(t, 0, 0.14, 0.3)
        puff = pulse(t, 0.36, 0.78, 1.49)
        nod = -11.65 * strike
        lid = pulse(t, 0.55, 0.67, 0.87)
        turn = 32 * pulse(t, 0.55, 0.99, 1.56)
    if name == "wing-ruffle":
        puff = pulse(t, 0, 0.52, 1.74)
        spread = 0.29 * puff
        beat = 12 * sin(2 * pi * t * 2) * puff
        twist = 7 * puff
        bow = 0.52 * puff
    if name == "bow":
        bow = pulse(t, 0, 0.54, 1.14)
        lid = pulse(t, 0.28, 0.4, 0.6)
    return solve(rig, locals())


def solve(rig, controls):
    c = controls
    lean, air, flare, crouch, puff, strike = [
        c[k] for k in ("lean", "air", "flare", "crouch", "puff", "strike")
    ]
    bow, twist, spread, turn, roll, breathe = [
        c[k] for k in ("bow", "twist", "spread", "turn", "roll", "breathe")
    ]
    b = rig.pts
    positions, rotations = {"Eagle": b["Eagle"]}, {"Eagle": I}

    def set_joint(k, p, r):
        positions[k], rotations[k] = p, r

    def child(k, q=I, offset=0):
        j = rig.names[rig.parents[rig.index[k]]]
        set_joint(k, positions[j] + rotations[j] @ (b[k] - b[j] + offset), rotations[j] @ q)

    pitch = 46 * lean + 55 * air + 18 * bow + 5 * crouch + 7 * strike
    trunk = R(pitch, 0, c["bank"])
    shift = vec(
        c["slide"],
        -0.073 * crouch - 0.046 * lean + 0.003 * breathe + c["rise"] + 0.022 * strike,
        0.086 * lean + 0.015 * bow + 0.136 * strike,
    )
    pivot = PIVOT + shift
    set_joint("Hips", pivot, trunk)
    for j in range(1, 4):
        child(f"Spine{j}", R(0.23 * breathe))
    # Target the skull independently of the respiratory motion and wing beat.
    # The six cervical controls travel along the line from breast to occiput.
    top = (
        pivot
        + trunk @ (HEAD - PIVOT)
        + vec(0, -0.003 * breathe - 0.064 * bow - 0.019 * lean, 0.024 * lean + 0.03 * strike)
    )
    nod = 44 * lean + 15 * air + 16 * bow + c["nod"]
    skull = R(nod) @ R(0, turn, roll)
    for i in range(6):
        key = f"Neck{i+1}"
        w = (i + 1) / 7
        pt = pivot + trunk @ (b[key] - PIVOT) + (top - pivot - trunk @ (HEAD - PIVOT)) * w
        q = R((1 - w) * pitch + w * nod) @ R(0, turn * w**2.5, roll * w)
        set_joint(key, pt, q)
    set_joint("Head", top, skull)
    child("LowerBill", R(c["beak"]))
    child("UpperBill", R(-0.12 * c["beak"]))
    # The upper hackles slide under the gorget as the bird looks back.
    rear = ease(abs(turn), 55, 155)
    child("Ruff", R(-6 * puff, 0.32 * turn * rear))
    for j in range(8):
        angle = j * pi / 4
        d = vec(sin(angle), 0, cos(angle))
        child(
            f"Hackle{j}",
            R(0, angle * 180 / pi) @ R(-25 * puff) @ R(0, -angle * 180 / pi),
            d * (0.019 * puff - 0.050 * rear),
        )
    for j in range(3):
        key = f"Tail{j+1}"
        pt = pivot + trunk @ (b[key] - PIVOT)
        set_joint(
            key, pt, R(26 * air + max(pitch - 55 * air, 0) * 0.62 - 7 * crouch, -(j - 1) * 19 * c["tail"])
        )
    for side, s in SIDES:
        suffix = "_" + side
        child("Eye" + suffix)
        basis = frame(side)
        for k, r in [
            ("UpperLid", R(24 * c["lid"])),
            ("LowerLid", R(-46 * c["lid"])),
            ("ThirdLid", R(0, s * 149 * c["third"])),
        ]:
            child(k + suffix, basis @ r @ basis.T)
        # Bend the knee toward the breast and the hock back. Preserve the
        # planted toe base even when the shoulders descend into a crouch.
        step = c["walk"] + (pi if s < 0 else 0)
        lift = max(0, sin(step)) ** 2 if c["name"] == "walk" else 0
        stride = -0.075 * cos(step) if c["name"] == "walk" else 0
        tuck = c["tuck"]
        foot = FEET[side] + vec(
            0.007 * flare * s,
            c["rise"] + 0.031 * lift + 0.264 * tuck + 0.078 * c["reach"],
            stride - 0.275 * tuck + 0.129 * c["stretch"],
        )
        hip = pivot + trunk @ (b["Thigh" + suffix] - PIVOT)
        knee = hip + R(20 * crouch + 5 * lean - 22 * flare + 49 * tuck - 8 * lift) @ (
            b["Shin" + suffix] - b["Thigh" + suffix]
        )
        hock = (knee + foot) * 0.5 + vec(0, 0.018 - 0.068 * tuck, -0.076 - 0.024 * crouch + 0.024 * tuck)
        for key, nxt, start, finish in [
            ("Thigh", "Shin", hip, knee),
            ("Shin", "Tarsus", knee, hock),
            ("Tarsus", "Foot", hock, foot),
        ]:
            k = key + suffix
            set_joint(k, start, align(b[nxt + suffix] - b[k], finish - start))
        set_joint("Foot" + suffix, foot, R(55 * tuck - 17 * flare))
        for j in range(4):
            direction = -1 if j == 3 else 1
            child(f"Toe{j+1}" + suffix, R(direction * (18 * tuck - 9 * flare), s * (1 - j) * 7 * flare))
            child(f"Claw{j+1}" + suffix, R(direction * (39 * tuck + 6 * flare)))
        # Retarget the arm chain and the rigid vane frames in shoulder space.
        shoulder = b["Shoulder" + suffix]
        anchor = pivot + trunk @ (shoulder - PIVOT)
        wing = R(pitch * (1 - spread) + twist, -s * flare * 12, s * c["beat"] + c["bank"])
        for j, k in enumerate(WING):
            key = k + suffix
            p0 = b[key]
            point = p0 + (np.array(WING[k]) * [s, 1, 1] - p0) * spread
            if j < 3:
                end = list(WING)[j + 1]
                rest = b[end + suffix] - p0
                direction = rest * (1 - spread) + (np.array(WING[end]) - WING[k]) * [s, 1, 1] * spread
                q = align(rest, direction)
            else:
                q = I
            set_joint(key, anchor + wing @ (point - shoulder), wing @ q)
        for group, count in [("Primary", 5), ("Secondary", 3), ("Tertial", 1), ("Alula", 1)]:
            for j in range(count):
                key = group + str(j + 1) + suffix
                _, rest = fan(s, group, j, 0)
                point, q = fan(s, group, j, spread)
                set_joint(key, anchor + wing @ (point - shoulder), wing @ q @ rest.T)
    pts = np.array([positions[k] for k in rig.names])
    rot = np.array([rotations[k] for k in rig.names])
    inv = rot[rig.parents].transpose(0, 2, 1)
    local = np.einsum("ijk,ik->ij", inv, pts - pts[rig.parents])
    return local, np.array([quaternion(m) for m in inv @ rot]), pts


CLIPS = {
    "idle-breathe": 3,
    "look-around": 4.25,
    "one-eye-stare": 3.75,
    "blink": 0.35,
    "third-lid-blink": 0.35,
    "blush-ruff-puff": 1.5,
    "hop": 1.2,
    "walk": 1.5,
    "glide-in": 2,
    "flare-and-land": 2.2,
    "take-off": 2.8,
    "attack": 1.6,
    "wing-ruffle": 1.8,
    "bow": 1.2,
    "slow-fly": 1,
}


def animate(rig):
    for name, duration in CLIPS.items():
        poses = [pose(rig, name, i / 60) for i in range(round(60 * duration) + 1)]
        p, q, world = map(np.array, zip(*poses))
        signs = np.where((q[1:] * q[:-1]).sum(2) < 0, -1.0, 1.0)
        q[1:] *= signs.cumprod(axis=0)[:, :, None]
        spikes = np.linalg.norm(np.diff(world, n=2, axis=0), axis=2)
        i, j = np.unravel_index(spikes.argmax(), spikes.shape)
        print(name, round(spikes.max() * 1000, 3), "mm at", round((i + 1) / 60, 3), rig.names[j])
        rig.animation(name, p, q)
    # Backwards compatibility for callers using the old landing name.
    landing = next(a for a in rig.doc["animations"] if a["name"] == "flare-and-land")
    rig.doc["animations"].append(dict(landing, name="slow-to-land"))
