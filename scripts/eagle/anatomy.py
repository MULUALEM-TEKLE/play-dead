"""Landmarks fitted to Meshy 01a283be. +Y up, +Z anterior, L is +X."""

from geometry import vec, rotation, np, Y

SIDES = (("L", 1), ("R", -1))
PIVOT = vec(0, 0.38, -0.008)
HEAD = vec(0, 0.795, 0.176)
EYES = {"L": vec(0.0517, 0.838, 0.2603), "R": vec(-0.0509, 0.835, 0.2618)}
FEET = {"L": vec(0.081, 0.026, 0.014), "R": vec(-0.064, 0.026, 0.032)}
TOES = [(0.064, 0.084), (0.012, 0.126), (-0.046, 0.088), (-0.005, -0.093)]
SHOULDER = vec(0.088, 0.552, 0.088)
# Span and fore-aft coordinates in the two end poses, then sweep in degrees.
# The same span stations drive the skin over the arm and the attached quills.
STATIONS = {
    "Tertial1": (0.078, -0.034, 0.094, -0.042, 6, 1),
    "Secondary1": (0.085, -0.047, 0.151, -0.069, 6, 4),
    "Secondary2": (0.091, -0.050, 0.240, -0.064, 5, 6),
    "Secondary3": (0.116, -0.047, 0.320, -0.031, 6, 7),
    "Primary1": (0.133, -0.062, 0.386, -0.033, 0, 12),
    "Primary2": (0.144, -0.079, 0.427, -0.012, -3, 30),
    "Primary3": (0.155, -0.100, 0.468, 0.002, -5, 48),
    "Primary4": (0.166, -0.112, 0.509, 0.017, -6, 69),
    "Primary5": (0.177, -0.125, 0.550, 0.025, -8, 87),
    "Alula1": (0.151, -0.044, 0.407, 0.031, 6, 108),
}
WING = {"Shoulder": None, "Elbow": "Secondary2", "Wrist": "Primary1", "Digit": "Primary5"}


def plane(s, spread):
    # The folded fan lies along the flank, tapering toward the tail. All
    # the quills share its normal even as the leading edge rolls open.
    fold = 1 - spread
    # The hand settles outside the breast and a little lower on the
    # bird's near side. Both stations converge in the open pose.
    origin = vec(s * (0.178 + 0.011 * fold), 0.566 - (0.008 + s * 0.005) * fold, 0.088)
    # Roll follows the projected span of the hand. Its folded drop is
    # 0.177 m for 0.550 m extended, with a small inward cant at rest.
    roll = np.degrees(np.arctan2((0.177 / 0.550) * fold, spread - 0.017 * fold))
    return origin, rotation(-24 * fold, s * 9 * fold, -s * roll)


def fan(s, station, spread, sweep=None):
    origin, basis = plane(s, spread)
    x, z, u, v, closed, opened = STATIONS[station]
    span = np.hypot(x * (1 - spread), u * spread)
    point = origin + basis @ vec(s * span, 0, z + (v - z) * spread)
    angle = closed + (opened - closed) * (spread if sweep is None else sweep)
    return point, basis @ rotation(0, -s * angle)


def frame(side):
    sign = 1 if side == "L" else -1
    return rotation(-2, sign * 59, sign * 8)


def orbit(side):
    return EYES[side] - frame(side)[:, 2] * 0.0126


def toe(side, j):
    sign = 1 if side == "L" else -1
    dx, dz = TOES[j]
    foot = FEET[side]
    base = foot + vec(sign * dx * 0.12, -0.005, dz * 0.085)
    end = foot + vec(sign * dx, -0.010, dz)
    mid = base * 0.42 + end * 0.58 - Y * 0.003
    return base, mid, end


def layout():
    bones = {"Eagle": ("Eagle", vec(0, 0, 0)), "Hips": ("Eagle", PIVOT)}

    def add(name, parent, p):
        bones[name] = (parent, np.array(p))

    add("Spine1", "Hips", (0, 0.401, 0.014))
    add("Spine2", "Spine1", (0, 0.465, 0.06))
    add("Spine3", "Spine2", (0, 0.543, 0.105))
    for j in range(6):
        add(f"Neck{j+1}", f"Neck{j}" if j else "Spine3", (0, 0.581 + 0.034 * j, 0.138 + 0.006 * j))
    add("Head", "Neck6", HEAD)
    add("UpperBill", "Head", (0, 0.814, 0.263))
    add("LowerBill", "Head", (0, 0.798, 0.26))
    add("Ruff", "Neck3", (0, 0.677, 0.15))
    for j in range(8):
        a = j * np.pi / 4
        add(f"Hackle{j}", "Ruff", (0.081 * np.sin(a), 0.699, 0.15 + 0.09 * np.cos(a)))
    for j in range(3):
        add("Tail" + str(j + 1), "Spine1", ((j - 1) * 0.032, 0.257, -0.272))
    for side, s in SIDES:

        def pair(name, parent, p):
            add(name + "_" + side, parent if parent in bones else parent + "_" + side, p)

        for key in ["Eye", "UpperLid", "LowerLid", "ThirdLid"]:
            pair(key, "Head", orbit(side))
        pair("Thigh", "Hips", (s * 0.072, 0.36, -0.038))
        pair("Shin", "Thigh", (s * 0.078, 0.241, 0.025))
        pair("Tarsus", "Shin", (s * 0.074, 0.15, -0.068))
        pair("Foot", "Tarsus", FEET[side])
        for j in range(4):
            a, b, _ = toe(side, j)
            pair(f"Toe{j+1}", "Foot", a)
            pair(f"Claw{j+1}", f"Toe{j+1}", b)
        parent = "Spine3"
        for key, station in WING.items():
            joint = fan(s, station, 0)[0] if station else SHOULDER * [s, 1, 1]
            pair(key, parent, joint)
            parent = key
        # Keep the exported joint order stable for existing consumers.
        for group, joint in [
            ("Primary", "Wrist"),
            ("Secondary", "Elbow"),
            ("Tertial", "Shoulder"),
            ("Alula", "Digit"),
        ]:
            for key in STATIONS:
                if key.startswith(group):
                    pair(key, joint, fan(s, key, 0)[0])
    return bones
