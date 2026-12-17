"""Visual keys in character space, converted to parent-local glTF channels.

The Mesh2Motion land study starts braking about a fifth of the way in.
The hocks pass under the breast at 16/40, touch at 19/40 and compress at
22/40. The thumb and outer flight feathers finish folding after 32/40.
The slower eagle exaggerates the arc, with its own wing and neck controls.
"""

from math import sin, cos, pi
import numpy as np
from anatomy import SIDES, WING, STATIONS, HEAD, PIVOT, FEET, fan, frame, plane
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


def stroke(name, t):
    """Span, elevation, pitch and extra spread on the outer primaries."""
    if name == "hop":
        spread = 0.36 * pulse(t, 0.12, 0.54, 0.99)
        return spread, 18 * spread, 0, 0
    if name == "glide-in":
        return 1, 7 * sin(t * pi / 2) ** 2, 0, 0
    if name == "slow-fly":
        return 1, 36 * sin(t * 2 * pi), 10 * cos(t * 2 * pi), -4 * cos(t * 2 * pi)
    # Elevation keys include the wrist's change in depth under pitch.
    # Average L/R wrist maxima stay on the original sound cue ticks.
    if name in ("slow-to-land", "flare-and-land"):
        spread = 1 - ease(t, 1.15, 2.12)
        beat = keys(t, (0, 0), (0.684, 39), (1.19, 16), (1.46, 3), (2.05, 0))
        return spread, beat, -52 * pulse(t, 0.19, 0.91, 1.59), 4 * pulse(t, 0.38, 0.96, 1.46)
    if name == "take-off":
        spread = ease(t, 0, 0.74)
        beat = keys(t, (0, 0), (0.663, 42), (1.23, -34), (1.77, 34), (2.3, -29), (2.76, 0))
        return spread, beat, 8 * spread * sin(t * 2 * pi), -4 * spread * sin((t - 0.08) * pi * 1.8)
    if name == "attack":
        spread = ease(t, 0, 0.473) - ease(t, 0.63, 1.48)
        return spread, 24 * pulse(t, 0, 0.46, 1.11), -11 * spread, 0
    if name == "wing-ruffle":
        puff = pulse(t, 0, 0.52, 1.71)
        return 0.29 * puff, 12 * sin(2 * pi * t * 2) * puff, 7 * puff, 0
    return 0, 0, 0, 0


def wing_pose(name, t, s, pitch, bank, flare):
    # The left wing leads the brake. The bird checks its roll on contact,
    # then yields to the right as it pushes off. Keep the two foot tracks
    # and the nominal wingbeat clock independent of these adjustments.
    correction = 0
    if name in ("slow-to-land", "flare-and-land"):
        correction = 3.4 * pulse(t, 0.81, 1.14, 1.39) - 2.6 * pulse(t, 1.26, 1.5, 1.96)
    elif name == "hop":
        correction = -4.4 * pulse(t, 0.18, 0.48, 0.73) + 3.2 * pulse(t, 0.63, 0.8, 1.01)
    lead = {"hop": -0.024, "take-off": -0.016, "attack": 0.011}.get(name, 0.018)
    # Ease time offsets to zero at non-looping clip seams.
    envelope = 1
    if name not in ("slow-fly", "glide-in"):
        envelope = ease(t, 0, 0.22) * (1 - ease(t, CLIPS[name] - 0.21, CLIPS[name]))
    time = t + s * lead * envelope
    spread, beat, twist, _ = stroke(name, time)
    beat = beat * (1 + s * 0.042) + s * correction
    gain = 1 - 0.068 * s if name in ("hop", "wing-ruffle") else 1
    spread *= gain
    brake = pulse(time, 0.61, 0.99, 1.45) if flare else 0
    wing = R(pitch * (1 - spread) + twist, s * (brake * 8 - flare * 12), s * beat + bank)
    return time, spread, gain, wing


def feather_sweep(name, time, s, key, gain):
    # The bases follow the arm. Air loads the trailing edge a little later
    # at each successive primary, especially on the recovery stroke.
    tip = int(key[-1]) / 5 if key.startswith("Primary") else 0
    delay = 0.018 + 0.036 * tip
    if name in ("slow-to-land", "flare-and-land"):
        delay += 0.08 * tip * pulse(time, 0.35, 0.94, 1.51)
    past, _, _, splay = stroke(name, time - delay)
    return gain * past + tip * splay * (1 - 0.05 * s) / 90


def pose(rig, name, t):
    turn = nod = roll = puff = lid = third = beak = breathe = 0
    lean = bow = crouch = strike = air = flare = tuck = rise = tail = 0
    bank = 0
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
        bow = 0.41 * crouch
    if name == "walk":
        walk = t * 2 * pi / 1.5
        slide = 0.019 * sin(walk)
        breathe = -0.82 * sin(2 * walk)
        nod = sin(2 * walk) * 1.8
    if name in ("glide-in", "slow-fly"):
        air = tuck = 1
        tail = 0.47
        if name == "glide-in":
            bank = -9 * sin(t * pi / 2) ** 2
    if name in ("slow-to-land", "flare-and-land"):
        air = 1 - ease(t, 0.27, 1.11)
        tuck = 1 - ease(t, 0.24, 0.89)
        flare = pulse(t, 0.19, 0.91, 1.59)
        crouch = 0.92 * pulse(t, 0.93, 1.27, 1.78)
        tail = 0.47 * air + 1.12 * flare
        reach = pulse(t, 0.25, 0.79, 1.24)
        stretch = pulse(t, 0.19, 0.86, 1.24)
        puff = 0.52 * pulse(t, 1.14, 1.52, 2.18)
    if name == "take-off":
        air = ease(t, 0.57, 1.47)
        tuck = ease(t, 0.66, 1.32)
        crouch = pulse(t, 0, 0.49, 0.84)
        tail = 0.62 * ease(t, 0, 0.74)
    if name == "attack":
        strike = pulse(t, 0, 0.30, 0.78)
        lean = 1 - 0.77 * ease(t, 0.38, 1.22)
        tail = 0.62 * (ease(t, 0, 0.473) - ease(t, 0.63, 1.55))
        beak = 2.3 * pulse(t, 0, 0.14, 0.3)
        puff = pulse(t, 0.36, 0.78, 1.49)
        nod = -11.65 * strike
        lid = pulse(t, 0.55, 0.67, 0.87)
        turn = 32 * pulse(t, 0.55, 0.99, 1.56)
    if name == "wing-ruffle":
        puff = pulse(t, 0, 0.52, 1.74)
        bow = 0.52 * puff
    if name == "bow":
        bow = pulse(t, 0, 0.54, 1.14)
        # The director runs the lids in real time over the stretched bow.
    return solve(rig, locals())


def solve(rig, controls):
    c = controls
    lean, air, flare, crouch, puff, strike = [
        c[k] for k in ("lean", "air", "flare", "crouch", "puff", "strike")
    ]
    bow, turn, roll, breathe = [c[k] for k in ("bow", "turn", "roll", "breathe")]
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
    child("Ruff", R(-2 * puff))
    for j in range(8):
        angle = j * pi / 4
        d = vec(sin(angle), 0, cos(angle))
        child(
            f"Hackle{j}",
            R(0, angle * 180 / pi) @ R(-6 * puff) @ R(0, -angle * 180 / pi),
            d * (0.009 * puff),
        )
    for j in range(3):
        key = f"Tail{j+1}"
        pt = pivot + trunk @ (b[key] - PIVOT)
        pitch_tail = 26 * air + max(pitch - 55 * air, 0) * 0.62 - 7 * crouch
        if flare:
            pitch_tail -= 32 * pulse(c["t"], 0.17, 0.57, 1.08)
        set_joint(key, pt, R(pitch_tail, -(j - 1) * 19 * c["tail"]))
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
        # Uncurl and level the pads just before the toes take weight.
        reach = flare * (1 - ease(c["t"], 0.92, 1.175))
        set_joint("Foot" + suffix, foot, R(55 * tuck - 17 * reach))
        for j in range(4):
            direction = -1 if j == 3 else 1
            curl = flare * (1 - ease(c["t"], 0.935 + 0.012 * j, 1.135 + 0.01 * j))
            flex = 18 * tuck + [15, 8, 18, 24][j] * curl
            child(f"Toe{j+1}" + suffix, R(direction * flex, s * (1 - j) * 7 * reach))
            child(f"Claw{j+1}" + suffix, R(direction * (39 * tuck + [29, 23, 33, 18][j] * curl)))
        # Retarget the arm chain and the rigid vane frames in shoulder space.
        shoulder = b["Shoulder" + suffix]
        anchor = pivot + trunk @ (shoulder - PIVOT)
        time, spread, gain, wing = wing_pose(c["name"], c["t"], s, pitch, c["bank"], flare)
        basis = wing @ plane(s, spread)[1] @ plane(s, 0)[1].T
        for key, station in WING.items():
            point = fan(s, station, spread)[0] if station else shoulder
            set_joint(key + suffix, anchor + wing @ (point - shoulder), basis)
        for key in STATIONS:
            sweep = feather_sweep(c["name"], time, s, key, gain)
            point, q = fan(s, key, spread, sweep)
            rest = fan(s, key, 0)[1]
            set_joint(key + suffix, anchor + wing @ (point - shoulder), wing @ q @ rest.T)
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
        if name in ("blink", "third-lid-blink"):
            # These are overlays. Exclude the standing IK solution even
            # for a consumer playing the tracks without a runtime mask.
            for j, key in enumerate(rig.names):
                if "Lid" not in key:
                    p[:, j] = rig.points[j] - rig.points[rig.parents[j]]
                    q[:, j] = [0, 0, 0, 1]
        rig.animation(name, p, q)
    # Backwards compatibility for callers using the old landing name.
    landing = next(a for a in rig.doc["animations"] if a["name"] == "flare-and-land")
    rig.doc["animations"].append(dict(landing, name="slow-to-land"))
