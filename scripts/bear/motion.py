"""30 fps timeline with four samples per walk frame. Solve in character space, export local transforms."""

from math import cos, sin, sqrt, radians, pi

import numpy as np

from glb import unit

X, Y, Z = np.eye(3)
I = np.eye(3)
nose = np.array([0.01497, 0.74373, 0.67658])
legs = [(31, 30, 29, 28), (21, 20, 19, 18), (15, 14, 13, 12), (10, 9, 8, 7)]
length = np.linalg.norm


def rotation(x=0, y=0, z=0):
    x, y, z = map(radians, (x, y, z))
    a, b, c, d, e, f = cos(x), sin(x), cos(y), sin(y), cos(z), sin(z)
    return np.array(
        [
            [c * e + d * b * f, -c * f + d * b * e, d * a],
            [a * f, a * e, -b],
            [-d * e + c * b * f, d * f + c * b * e, c * a],
        ]
    )


def align(a, b):
    a, b = unit(a), unit(b)
    x, y, z = np.cross(a, b)
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return I + k + k @ k / max(1e-7, 1 + a @ b)


def quaternion(matrix):
    # Convert one proper rotation to the glTF XYZW convention.
    i = np.argmax([*np.diag(matrix), np.trace(matrix)])
    if i == 3:
        v = matrix - matrix.T
        return unit(np.array([v[2, 1], v[0, 2], v[1, 0], 1 + np.trace(matrix)]))
    j, k = (i + 1) % 3, (i + 2) % 3
    q = np.zeros(4)
    q[i] = 1 + matrix[i, i] - matrix[j, j] - matrix[k, k]
    q[j], q[k] = matrix[i, j] + matrix[j, i], matrix[i, k] + matrix[k, i]
    q[3] = matrix[k, j] - matrix[j, k]
    return unit(q)


def ease(t, start, end):
    a = max(0, min(1, (t - start) / (end - start)))
    return a * a * (3 - 2 * a)


def pulse(t, start, peak, end):
    return ease(t, start, peak) * (1 - ease(t, peak, end))


def blink(t, start, close=0.095, hold=0.045, release=0.18):
    return ease(t, start, start + close) * (
        1 - ease(t, start + close + hold, start + close + hold + release)
    )


class Pose:
    def __init__(self, rig, parents):
        self.B = rig.points
        self.parents = parents
        self.p = self.B.copy()
        self.r = np.tile(I, (len(self.B), 1, 1))
        self.sit = 0
        self.step_weight = 0
        self.feet = [(self.B[k].copy(), I) for _, _, k, _ in legs]
        # Optional elbow direction per leg in character space, with a blend weight.
        self.poles = {}

    def trunk(self, shift, rot=I, pivot=(0, 0.68, -0.78)):
        self.p[1:] = (self.B[1:] - pivot) @ rot.T + pivot + shift
        self.r[1:] = rot

    def child(self, j, rot=I, move=0):
        parent = self.parents[j]
        self.p[j] = self.p[parent] + self.r[parent] @ (self.B[j] - self.B[parent] + move)
        self.r[j] = self.r[parent] @ rot

    def skin(self, j, p):
        return self.p[j] + self.r[j] @ (p - self.B[j])

    def solve(self):
        for index, (a, b, k, toe) in enumerate(legs):
            target, foot_r = self.feet[index]
            # A two-link solution with a free scapula. Slide the girdle
            # toward distant targets instead of lengthening limb bones.
            front = index < 2
            start = self.p[a]
            d = target - start
            la, lb = length(self.B[b] - self.B[a]), length(self.B[k] - self.B[b])
            direction = unit(d)
            reach = length(d)
            if self.step_weight:
                # The bend radius shrinks as sqrt(remaining reach). Ease the
                # girdle toward the paw before full extension, with 11 mm
                # in reserve. Blend from the standing length on the first step.
                cap, softness = la + lb - 0.011, 0.032
                distance = cap - softness * np.logaddexp(0, (cap - reach) / softness)
                rest = length(self.B[k] - self.B[a])
                distance = rest + self.step_weight * (distance - rest)
            else:
                distance = np.clip(reach, abs(la - lb) + 0.025, la + lb - 0.00057)
            assert abs(la - lb) < distance < la + lb
            start = target - direction * distance
            along = (la * la - lb * lb + distance * distance) / (2 * distance)
            radius = sqrt(max(0, la * la - along * along))
            original = unit(self.B[k] - self.B[a])
            pole = self.B[b] - self.B[a]
            pole -= original * (pole @ original)
            if self.step_weight:
                # Keep the pole independent of the bend radius. During a sit,
                # swing each hock around the flank and then under the rump.
                side = 1 if index % 2 == 0 else -1
                angle = 0.13 + 2.52 * self.sit
                axis = -Z + side * X * 0.12 if front else cos(angle) * Z + side * sin(angle) * X
                bend = self.r[a] @ ((1 - self.step_weight) * unit(pole) + self.step_weight * axis)
            else:
                bend = self.r[a] @ (
                    pole + (-1 if front else 1) * Z * max(0, radius - length(pole)) * 2
                )
            if index in self.poles:
                # A raised paw: point the elbow out and down, never along the limb.
                pole_dir, weight = self.poles[index]
                bend = (1 - weight) * unit(bend) + weight * pole_dir
            elbow = start + direction * along + unit(bend - direction * (bend @ direction)) * radius
            self.p[a], self.p[b], self.p[k] = start, elbow, target
            self.p[toe] = target + foot_r @ (self.B[toe] - self.B[k])
            for j, n in [(a, b), (b, k)]:
                self.r[j] = (
                    align(self.r[j] @ (self.B[n] - self.B[j]), self.p[n] - self.p[j]) @ self.r[j]
                )
            self.r[k] = self.r[toe] = foot_r

    def face(
        self, jaw=0, lids=0, gaze=0, down=0, flare=0, brows=(0, 0), ears=(0, 0), fold=0, focus=0
    ):
        self.child(32, rotation(jaw))
        for i, s in enumerate([1, -1]):
            self.child(33 + i, rotation(down, gaze - s * focus))
            self.child(35 + i, rotation(0, s * ears[i], -s * fold))
            self.child(37 + i, move=Y * brows[i] * 0.001)
            self.child(39 + i, move=X * s * flare * 0.005)
            self.child(41 + i, rotation(31 * lids))
            self.child(43 + i, rotation(-17 * lids))

    def local(self):
        parent = self.r[self.parents].transpose(0, 2, 1)
        loc = np.einsum("ijk,ik->ij", parent, self.p - self.p[self.parents])
        quat = np.array([quaternion(m) for m in parent @ self.r])
        return loc, quat


def breathe(p, t):
    # Short intake, longer exhalation. Ribcage leads the chin.
    wave = lambda dt: (1 - cos(2 * pi * (t - dt) / 5.2 + 0.25 * sin(2 * pi * (t - dt) / 5.2))) * 0.5
    air = wave(0)
    p.trunk(Y * (-0.006 * air) + X * 0.0065 * sin(2 * pi * t / 5.2))
    p.p[3] += Y * 0.019 * air
    p.p[24] -= Y * 0.013 * wave(0.1)
    p.p[5] += Y * 0.006 * air
    p.child(17, rotation(-0.62 * wave(0.09)), Z * 0.006 * air)
    p.child(27, rotation(-1.12 * wave(0.16), 1.5 * sin(t * 2 * pi / 5.2)))
    p.child(26, rotation(0.85 * wave(0.28)))
    p.child(25, rotation(0.73 * wave(0.45)))
    flick = pulse(t, 1.57, 1.70, 1.99)
    p.face(
        lids=blink(t, 3.45),
        down=2 * air,
        gaze=-4 * pulse(t, 1.85, 2.04, 3.21),
        flare=0.22 * air,
        brows=(1.3 * air, 0.7 * air),
        ears=(14 * flick, -5 * pulse(t, 1.77, 1.96, 2.24)),
    )


def sniff(p, t):
    # Two close inhalations, a pause to locate the scent, then a longer pair.
    def intake(delay=0):
        return sum(
            pulse(t - delay, a, a + 0.115, a + 0.327) * weight
            for a, weight in [(0.29, 0.76), (0.67, 1), (1.47, 0.87), (1.91, 1)]
        )

    search = pulse(t, 0.02, 1.18, 2.98)
    shift = pulse(t, 0.09, 0.93, 1.83) - 0.71 * pulse(t, 1.4, 2.01, 2.99)
    p.trunk(Z * 0.033 * search - Y * (0.004 * search + 0.003 * intake(0.11)) + X * 0.013 * shift)
    p.p[3] += Y * 0.009 * intake(0.08)
    p.p[24] -= Y * 0.009 * intake(0.11)
    p.child(17, rotation(3.5 * search - 0.65 * intake(0.06)))
    p.child(27, rotation(6 * search - 1.6 * intake(0.015), 4 * shift))
    p.child(26, rotation(1.8 * search - 2 * intake(), 2 * shift), Z * 0.007 * intake())
    p.child(25, rotation(1.7 * search + 2.4 * intake(-0.025), 3 * shift, -3.5 * shift))
    p.face(
        lids=0.16 * intake() + blink(t, 2.45),
        flare=intake(-0.05),
        jaw=2 * intake(0.145),
        brows=(3 * search - 2 * intake(), 1.8 * intake()),
        ears=(12 * search, 9 * pulse(t, 0.16, 0.25, 0.76)),
        gaze=-4 * shift,
        down=5 * search,
        focus=6 * search,
    )


def reach(p, t, listen=0):
    # Set the weight back a fraction before committing to the reach.
    settle = pulse(t, 0.01, 0.19, 0.59)
    shift = ease(t, 0.15, 2.27)
    drop = ease(t, 0.29, 2.39)
    turn = ease(listen, 0.18, 1.64)
    roll = ease(listen, 0.28, 1.85)
    lower = ease(listen, 0.54, 2.04)
    head = ease(t, 0.04, 2.22)
    p.trunk(
        Z * (0.37112 * shift - 0.022 * settle)
        - Y * (0.11725 * drop + 0.006 * settle + 0.023 * lower)
        + X * (0.017 * pulse(t, 0.08, 0.64, 1.93) + 0.032 * turn),
        rotation(6 * drop),
    )
    p.child(17, rotation(4 * ease(t, 0.21, 2.26) + 2 * lower))
    p.child(
        27, rotation(14 * ease(t, 0.11, 2.37) + 5 * lower, -4 * turn, -24 * turn), Z * 0.035 * shift
    )
    p.child(26, rotation(3 * ease(t, 0.08, 2.31) + 6 * lower, -9 * turn, -24 * roll))
    p.child(25, rotation(4 * head))
    # The ears roll around the snout axis. Independently turn the muzzle
    # away from the player so the left pinna can approach their chest.
    if listen:
        p.r[25] = rotation(31 - 28 * turn, -34 * turn, -92 * roll)
        pivot = np.array([0.013, 0.805, 0.425])
        p.p[25] += turn * (p.r[26] - p.r[25]) @ (pivot - p.B[25])
        p.p[25] += turn * (Z * 0.025 - Y * 0.045)
        p.r[26] = rotation(27 - 10 * turn, -21 * turn, -69 * roll)
        p.r[27] = rotation(24 + 7 * lower, -9 * turn, -34 * turn)
    held = ease(listen, 1.59, 2.18)
    twitch = pulse(listen, 2.98, 3.12, 3.34)
    p.face(
        lids=blink(t, 0.32) + blink(listen, 1.14, 0.14, 0.08, 0.27) + 0.29 * held,
        down=8 * head - 5 * turn,
        gaze=8 * turn,
        focus=10 * head - 7 * turn,
        brows=(2 * head + 3 * turn, 1.5 * head),
        ears=(9 * head - 22 * turn, 7 * head + 13 * turn - 9 * twitch),
        fold=6 * turn,
        flare=0.31 * head * (1 - held),
        jaw=0,
    )


def ear_to_chest(p, t):
    reach(p, 2.6, t)


def look(p, t):
    # Eyes acquire the new target before the mass of the head follows.
    def tilt(d):
        return pulse(t - d, 0.12, 0.89, 1.91) - pulse(t - d, 1.63, 2.54, 3.94)

    left, right = pulse(t, 0.07, 0.81, 1.94), pulse(t, 1.57, 2.38, 3.83)
    p.trunk(X * 0.022 * tilt(0.19) - Y * 0.004 * tilt(0.19) ** 2)
    p.p[3] += Y * 0.014 * pulse(t, 0.02, 1.96, 4.18)
    p.child(17, rotation(-1.3 * left, 1.5 * tilt(0.17), 1.5 * tilt(0.17)))
    p.child(27, rotation(-3 * left, 4 * tilt(0.11), 7 * tilt(0.11)))
    p.child(26, rotation(2.2 * right, 5 * tilt(0.02), 10 * tilt(0.02)))
    p.child(25, rotation(2 * left, 1.7 * tilt(0), 8 * tilt(0)))
    p.face(
        gaze=9 * tilt(-0.1) - 8 * tilt(0.11),
        down=4 * right,
        ears=(-12 * left + 16 * right, 15 * left - 14 * right),
        brows=(5 * left - 3 * right, 5 * right - 3 * left),
        lids=blink(t, 2.87, 0.26, 0.135, 0.42),
    )


def offended(p, t):
    # Hitch back. Step the hind paws under the centre of mass one at
    # a time. The forefeet hang free only once the haunches take over.
    p.step_weight = ease(t, 0, 0.36)
    recoil = pulse(t, 0.04, 0.405, 1.29)
    brace = ease(t, 0.69, 1.96)
    sit = ease(t, 1.16, 2.28)
    settle = pulse(t, 2.05, 2.32, 2.79)
    huff = pulse(t, 3.08, 3.305, 3.76)
    blinked = blink(t, 0.065, 0.085, 0.04, 0.18)
    p.sit = ease(t, 0.86, 2.17)
    lean = -53 * sit + 2.3 * settle + 1.4 * huff
    sway = -pulse(t, 0.09, 0.43, 0.87) + pulse(t, 0.69, 0.98, 1.44)
    p.trunk(
        X * 0.046 * sway
        - Y * (0.3352 * sit + 0.0076 * settle + 0.012 * recoil + 0.00455 * huff)
        - Z * (0.079 * recoil + 0.035 * brace),
        rotation(lean),
        [0, 0.52, -0.78],
    )
    for j in (2, 3):
        a = np.clip((t * 30 - (9 if j == 2 else 25)) / 17, 0, 1)
        u = ease(a, 0, 1)
        side = 1 if j == 2 else -1
        wrist = legs[j][2]
        p.feet[j] = (
            p.B[wrist] + Z * 0.302 * u + Y * 0.063 * sin(pi * a) ** 2 + X * 0.014 * side * u,
            rotation(0, side * 16 * u),
        )
        p.p[legs[j][0]] += p.sit * (Y * 0.175 + X * side * 0.006 + Z * 0.085)
    for j in (0, 1):
        side = 1 if j == 0 else -1
        u = ease(t, 1.30 + j * 0.1, 1.96 + j * 0.1)
        a, k, wrist, toe = legs[j]
        paw = p.p[a] + [side * -0.05, -0.438, 0.184]
        paw += Y * (0.04 * sin(pi * u) + 0.014 * huff - 0.005 * side * sit)
        p.feet[j] = (
            (1 - u) * p.B[wrist] + u * paw,
            rotation(21 * u + 5 * settle, -side * u * 11, side * u * 5),
        )
    p.p[3] += Y * 0.016 * pulse(t, 2.65, 3.05, 3.43)
    p.child(17, rotation(-4 * recoil + 9 * ease(t, 1.13, 2.31)))
    p.child(27, rotation(-9 * recoil + 15 * ease(t, 1.11, 2.29) + 2 * huff))
    p.child(26, rotation(-4 * recoil + 18 * ease(t, 1.01, 2.26) + 4 * huff))
    p.child(25, rotation(-5 * recoil + 28 * ease(t, 0.93, 2.16) + 3 * huff, 0, 4 * sit))
    p.face(
        jaw=9 * recoil + 12 * huff,
        lids=blinked + 0.28 * huff + 0.11 * brace,
        gaze=-4 * sway,
        down=7 * recoil + 5 * sit,
        focus=5 * sit,
        flare=0.4 * recoil + pulse(t, 2.98, 3.16, 3.6),
        brows=(5 * recoil - 3 * brace, 5 * recoil + 2 * brace),
        ears=(19 * brace, 21 * brace),
        fold=9 * brace + 5 * recoil,
    )


# The right forepaw's swipe in character space, in two strokes. Lift and
# cock beside the head (stops there), then swipe across the player's eye
# about 30 cm from the lens and follow through low to the bear's left.
# Each stroke is one curve with one speed profile, so no joint accelerates
# hard enough to jump (second difference under 10 mm at 48 Hz).
COCK = np.array([[-0.155, 0.068, 0.011], [-0.43, 0.16, 0.36], [-0.42, 0.58, 0.76]])
SWIPE = np.array([[-0.42, 0.58, 0.76], [-0.10, 0.48, 0.96], [0.14, 0.32, 0.95], [0.27, 0.23, 0.92]])
COCK_TIME, SWIPE_TIME = (0.0, 0.5), (0.5, 1.06)


def curve(points, samples=400):
    # Three points: one quadratic arc through the middle point (even bend).
    # More: uniform Catmull-Rom through them. Resample by arc length.
    pts = np.vstack([2 * points[0] - points[1], points, 2 * points[-1] - points[-2]])
    out = []
    if len(points) == 3:
        q = 2 * points[1] - (points[0] + points[2]) / 2
        for u in np.linspace(0, 1, 180, endpoint=False):
            out.append((1 - u) ** 2 * points[0] + 2 * u * (1 - u) * q + u * u * points[2])
        pts = pts[:3]
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = pts[i - 1 : i + 3]
        for u in np.linspace(0, 1, 60, endpoint=False):
            out.append(
                0.5
                * (
                    2 * p1
                    + (p2 - p0) * u
                    + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u
                    + (3 * p1 - p0 - 3 * p2 + p3) * u**3
                )
            )
    out.append(points[-1])
    out = np.array(out)
    arc = np.r_[0, np.cumsum(length(np.diff(out, axis=0), axis=1))]
    s = np.linspace(0, arc[-1], samples)
    return np.column_stack([np.interp(s, arc, out[:, k]) for k in range(3)])


_COCK, _SWIPE = curve(COCK), curve(SWIPE)


def stroke_at(path, span, t):
    a = min(1, max(0, (t - span[0]) / (span[1] - span[0])))
    u = (1 - cos(pi * a)) / 2
    x = u * (len(path) - 1)
    i = min(int(x), len(path) - 2)
    return path[i] + (x - i) * (path[i + 1] - path[i]), u


def swipe_at(t):
    if t < SWIPE_TIME[0]:
        point, u = stroke_at(_COCK, COCK_TIME, t)
        return point, u, 0
    point, u = stroke_at(_SWIPE, SWIPE_TIME, t)
    return point, 1, u


ATTACK_SLOW = 1.3  # authored on a faster clock; slowed to keep every joint under the jump limit


def attack(p, t):
    # Caught: rear up and roar, swipe across the lens, then stay close
    # and breathe hard. Starts from the end of the reach; hind paws stay planted.
    t /= ATTACK_SLOW
    # Soft reach cap: the girdle slides smoothly when the swipe needs more arm.
    p.step_weight = 1
    rear = ease(t, 0.0, 0.52) * (1 - 0.4 * ease(t, 0.8, 1.55))
    lunge = ease(t, 0.28, 0.72) * (1 - 0.5 * ease(t, 0.85, 1.55))
    twist = ease(t, 0.3, 0.74) - 0.7 * ease(t, 0.8, 1.55)
    roar = pulse(t, 0.02, 0.38, 0.95)
    # Lead the upward pitch with the jaw, keeping the same attack envelope.
    gape = pulse(t, 0.0, 0.245, 0.95)
    pant = ease(t, 0.75, 1.05) * sin(2 * pi * 2.2 * (t - 0.75))
    p.trunk(
        Z * (0.37112 - 0.05 * rear + 0.12 * lunge)
        - Y * (0.11725 - 0.03 * rear - 0.005 * pant)
        + X * 0.03 * twist,
        rotation(6 - 22 * rear, 12 * twist, -4 * twist),
        [0, 0.45, -0.8],
    )
    p.p[3] += Y * 0.012 * pant
    p.child(17, rotation(4 - 4 * roar))
    p.child(27, rotation(14 - 18 * roar + 4 * lunge, 6 * twist, -5 * twist), Z * 0.035)
    p.child(26, rotation(3 - 14 * roar + 5 * lunge))
    p.child(25, rotation(4 - 12 * roar + 6 * lunge))
    p.face(
        jaw=22 * gape + 5 * lunge * (1 - roar) + 2 * max(0, pant),
        down=8 - 7 * roar,
        focus=10,
        brows=(-5 * (roar + lunge), -5 * (roar + lunge)),
        ears=(-20 * (roar + 0.5 * lunge), -20 * (roar + 0.5 * lunge)),
        fold=10 * roar,
        flare=0.31 + 0.7 * roar + 0.3 * max(0, pant),
    )
    # The left forepaw leaves the snow as the bear rears and braces in the air.
    p.feet[0] = (p.B[29] + Y * 0.12 * rear + Z * 0.14 * rear, rotation(18 * rear))
    p.poles[1] = (unit(np.array([-0.6, -0.3, -0.3])), 1)
    target, cocked, across = swipe_at(t)
    # The paw first lifts clear, so the sole never slides through the snow.
    target = target + Y * 0.032 * sin(pi * min(1, t / 0.5)) ** 2
    # The palm turns to the lens while cocking; the claws lead across it.
    p.feet[1] = (target, rotation(-50 * cocked + 20 * across, 20 * cocked - 30 * across, -25 * cocked))


stride = 0.88
period = 40 / 30
swing = 18 / 40
phases = [0.2, 0.7, 0, 0.5]


def stroke(u):
    # Spread acceleration over the whole swing. The two halves have
    # matching velocity at mid-stride and zero speed at each plant.
    r = min(u, 1 - u)
    progress = r * r * (2 + 0.085 * (1 - 2 * r))
    return progress if u < 0.5 else 1 - progress


def lifted(u, front, scale=1):
    # A squared arc lands with zero vertical and angular velocity.
    arc = sin(pi * u) ** 2
    pitch = (10 if front else 7) * arc * cos(pi * u)
    height = (0.057 if front else 0.048) * arc
    return height * scale, pitch * scale


def walk(p, t):
    p.step_weight = 1
    # Wrap with a planted diagonal during the transfer of weight.
    s = (t + 2 / 30) / period
    phase = 2 * pi * (s + 2 / 40)
    stride_roll = sin(phase - 0.56)
    p.trunk(
        -Y * (0.014 + 0.009 * cos(2 * phase - 0.65)) - X * 0.034 * cos(phase - 1.1),
        rotation(1.4 * sin(phase * 2), 2.2 * stride_roll, 2.2 * stride_roll),
        [0, 0.55, -0.4],
    )
    p.p[3] += Y * 0.014 * sin(2 * phase - 0.22)
    p.child(17, rotation(2 + 0.95 * sin(2 * phase - 0.68), -2 * stride_roll, -1.4 * stride_roll))
    p.child(27, rotation(4 + 1.65 * sin(2 * phase - 0.91), 2 * sin(phase - 0.69)))
    p.child(26, rotation(1.2 * sin(2 * phase - 1.29)))
    p.child(25, rotation(-1.3 * sin(2 * phase - 1.74)))
    p.face(down=3, flare=0.17 + 0.1 * stride_roll, ears=(2 * stride_roll, -2 * stride_roll))
    for j, (top, _, k, _) in enumerate(legs):
        u = (s - phases[j]) % 1
        a = min(1, u / swing)
        side = 1 if j % 2 == 0 else -1
        advance = stride * (stroke(a) - u - 0.5 * (1 - swing))
        height, pitch = lifted(a, j < 2)
        p.feet[j] = (
            p.B[k] + Z * advance + Y * height + X * (side * 0.016 * sin(pi * a) ** 2),
            rotation(pitch),
        )
        p.p[top] += Z * 0.31 * advance + Y * (0.8 * height + 0.012 * sin(2 * pi * u - 0.62))


def leave(p, t):
    # Pivot on successive planted diagonals, then take two steps away.
    # The exit contains root travel. A stance target is fixed in world
    # space between picks, including during the change of heading.
    center = np.array([0.0, 0.0, -0.4])
    turn = 162
    yaw = turn * ease(t, 0.10, 3.56)
    progress = ease(t, 3.42, 5.07)
    away = rotation(0, turn) @ Z
    steps = 0.564
    frame = t * 30
    cycle_frames = 34
    sway = sin(2 * pi * (t - 0.16) / (cycle_frames / 30))
    moving = ease(t, 0, 0.23) * (1 - ease(t, 4.59, 5.17))
    p.step_weight = ease(t, 0, 0.33) * (1 - ease(t, 4.88, 5.2))
    shift = rotation(0, yaw) @ (X * 0.026 * sway - Y * (0.014 + 0.009 * sway * sway)) * moving
    p.trunk(shift + steps * progress * away, rotation(0, yaw, 2.5 * sway * moving), center)
    lead = pulse(t, 0.02, 0.68, 3.27)
    p.child(17, rotation(2 * moving, 7 * lead))
    p.child(27, rotation(4 * moving, 16 * lead))
    p.child(26, rotation(2 * sin(t * 5) * moving, 12 * lead))
    p.child(25, rotation(1.6 * sin(t * 5 - 0.36) * moving, 7 * lead))
    p.face(lids=blink(t, 0.21), ears=(11 * lead, 17 * lead), gaze=10 * lead, down=3 * moving)
    for j, (top, _, k, _) in enumerate(legs):
        # The forepaw follows the opposite hind paw six frames later.
        # Move along the chord between plants. A circular path whips
        # the toes sideways at peak swing speed.
        first = j in (0, 3)
        start = (1 if first else 18) + (6 if j < 2 else 0)
        elapsed = (frame - start) / cycle_frames
        cycle = int(np.clip(np.floor(elapsed), 0, 2))
        a = np.clip(2 * (elapsed - cycle), 0, 1)
        bias = -4 if first else 4
        headings = (0, turn / 3 + bias, 2 * turn / 3 + bias, turn)
        prev, end = headings[cycle : cycle + 2]
        blend = stroke(a)
        stance = prev + (end - prev) * blend
        offset = p.B[k] - center
        pivot = (1 - blend) * (rotation(0, prev) @ offset) + blend * (rotation(0, end) @ offset)
        start_step = [111, 131, 105, 125][j]
        u = np.clip((frame - start_step) / 20, 0, 1)
        height, pitch = lifted(u, j < 2) if u > 0 else lifted(a, j < 2, 0.75)
        target = center + pivot + Y * height + away * steps * stroke(u)
        p.feet[j] = (target, rotation(pitch, stance))
        p.p[top] += 0.31 * (target - p.skin(top, p.B[k])) * [1, 0, 1]


library = [
    ("breathe", 156, breathe),
    ("sniff", 90, sniff),
    ("lean-in", 78, reach),
    ("ear-to-chest", 123, ear_to_chest),
    ("look", 126, look),
    ("offended", 132, offended),
    ("walk", 40, walk),
    ("leave", 156, leave),
    ("attack", 60, attack),
]


def clips(rig, parents, count):
    for name, frames, callback in library[:count]:
        positions, rotations, tips = [], [], []
        # Quarter-frame walk keys preserve planted intervals and smooth the
        # faster swing when sampling the local transforms at 48 and 60 Hz.
        rate = 4 if name == "walk" else 1
        for frame in range(frames * rate + 1):
            pose = Pose(rig, parents)
            callback(pose, frame / (30 * rate))
            pose.solve()
            tips.append(pose.skin(25, nose))
            loc, quat = pose.local()
            if frame:
                quat[(rotations[-1] * quat).sum(1) < 0] *= -1
            positions.append(loc)
            rotations.append(quat)
        if name in ("breathe", "sniff", "walk"):
            assert np.allclose(positions[0], positions[-1], atol=1e-6)
            assert np.allclose(rotations[0], rotations[-1], atol=1e-6)
        print(name, "nose minimum and end", np.min(tips, axis=0).round(3), tips[-1].round(3))
        rig.animation(name, np.array(positions), np.array(rotations), fps=30 * rate)
