"""Landmarks fitted to Meshy 01a283be. +Y up, +Z anterior, L is +X."""

from geometry import vec, rotation, np, Y

SIDES = (("L", 1), ("R", -1))
PIVOT = vec(0, 0.38, -0.008)
HEAD = vec(0, 0.795, 0.176)
EYES = {"L": vec(0.0517, 0.838, 0.2603), "R": vec(-0.0509, 0.835, 0.2618)}
FEET = {"L": vec(0.081, 0.026, 0.014), "R": vec(-0.064, 0.026, 0.032)}
TOES = [(0.064, 0.084), (0.012, 0.126), (-0.046, 0.088), (-0.005, -0.093)]
WING = {
    "Shoulder": (0.088, 0.552, 0.088),
    "Elbow": (0.339, 0.566, 0.003),
    "Wrist": (0.557, 0.566, 0.122),
    "Digit": (0.72, 0.566, 0.105),
}
FOLD = {
    "Shoulder": (0.088, 0.552, 0.088),
    "Elbow": (0.118, 0.443, -0.105),
    "Wrist": (0.12, 0.421, 0.123),
    "Digit": (0.133, 0.353, -0.025),
}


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
        for k, parent in zip(WING, ["Spine3", "Shoulder", "Elbow", "Wrist"]):
            pair(k, parent, np.array(FOLD[k]) * [s, 1, 1])
        for group, count, parent in [
            ("Primary", 5, "Wrist"),
            ("Secondary", 3, "Elbow"),
            ("Tertial", 1, "Shoulder"),
            ("Alula", 1, "Digit"),
        ]:
            for j in range(count):
                key = group + str(j + 1)
                pair(key, parent, fan(s, group, j, 0)[0])
    return bones


def fan(s, group, j, spread):
    """Card group frame. X across the vane, Y dorsal, -Z along the rachis.
    The coverts overlap like shingles on the folded hand. The outermost
    primaries open the full arc and the tertials use only its inner third.
    """
    if group == "Primary":
        start = vec(0.096 + 0.003 * j, 0.425 + 0.011 * j, 0.039 - 0.036 * j)
        end = vec(0.566 + 0.041 * j, 0.565 + 0.002 * j, 0.057 + 0.016 * j)
        angle = [12, 30, 48, 70, 89][j]
        tilt = 29 + j * 1.1
        roll = 55 - 7 * j
    elif group == "Secondary":
        start = vec(0.088 + 0.005 * j, 0.461 + 0.014 * j, -0.068 + 0.076 * j)
        end = vec(0.339 + 0.082 * j, 0.561, 0.006 + 0.041 * j)
        angle = 6 + 2 * j
        tilt = 30 + 1 * j
        roll = 62
    elif group == "Tertial":
        start = vec(0.063, 0.509, 0.035)
        end = vec(0.209, 0.558, 0.034)
        angle, tilt, roll = 2, 29, 60
    else:
        start = vec(0.106, 0.45, 0.104)
        end = vec(0.585, 0.585, 0.135)
        angle, tilt, roll = 112, 33, 66
    p = start + (end - start) * spread
    p[0] *= s
    rot = rotation(
        -tilt * (1 - spread), s * (9 * (1 - spread) - angle * spread), -s * roll * (1 - spread)
    )
    return p, rot
