# Play Dead bear

One unit is one metre. Y is up. The nose points along +Z. The fore wrists straddle z = 0. The paws rest on y = 0. The standing bear is 1.75 m from rump to nose and 1.014 m high. Its nose tip is near (0.015, 0.744, 0.677). L is the bear's left, on +X. The bind rotations are identity. Angles below are local degrees. Three.js takes radians.

## Coat

Grow shells only on **BodyCoat** and **HeadCoat**, with materials **Body** and **Head**. Use `geometry.attributes.color.getW(i)` for the fur mask. COLOR_0 is normalized RGBA. RGB is white and alpha is the fur length from 0 to 1. Both materials are opaque. Keep the coat opaque at zero fur. The nose, lip rims, pads and claws are bare. The muzzle has short fur. The neck and shoulders have the longest fur. Other meshes get no shells.

Body uses 2048 px colour and normal maps. Head uses a 3584 px colour atlas and 1792 px normal map. The other materials are Iris, Pupil, Catchlight, Cornea, Lids, Mouth, Tongue and Ivory. Cornea is a separate transparent dome. All images are inside the file.

## Bones

In paired names, replace `*` with L or R. Add translations to the bind position. For a blink, drive both lids with the same fraction of their ranges.

| Name | Useful range | Action |
|---|---|---|
| Jaw | X 0 to 25° | Lower the jaw, tongue and bottom teeth |
| `Eye_*` | Y ±15°, X ±10° | Look sideways or down |
| `LidTop_*` | X 0 to 31° | Sweep the upper lid down |
| `LidBottom_*` | X 0 to −17° | Lift the lower lid |
| `Brow_*` | Y −0.004 to +0.007 m | Lower or lift a brow |
| Nostril_L, Nostril_R | X 0 to +0.005 m on L, 0 to −0.005 m on R | Widen both nostrils |
| `Ear_*` | Y ±24°, Z ±14° | Turn or fold the ear |
| Head | X ±30°, Y ±22°, Z ±30° | Nod, turn and tilt the skull |
| Neck, Poll | X ±35°, Y ±20°, Z ±30° each | Carry the head |
| Rump, Pelvis | Translate Rump, pitch up to 53° | Shift weight and sit |
| SpineRear, SpineMid, SpineFront, Withers | X ±20° each | Bend the back or lower the chest |
| Belly, TailBase, Tail | ±0.015 m, ±12° | Breathe or flick the tail |
| Scapula_R, `Shoulder_*`, `Elbow_*`, `ForePaw_*`, `ForeToe_*` | Driven by clips | Front legs |
| `Hip_*`, `Knee_*`, `Hock_*`, `HindPaw_*`, `HindToe_*` | Driven by clips | Hind legs |

## Clips

All clips use 30 fps. Loop clips include the first pose again at the end.

- **breathe** loops in 5.2 s. The ribs lead the chin. The bear blinks once.
- **sniff** loops in 3 s. Four short sniffs come in two pairs. Starts standing.
- **lean-in** takes 2.6 s. Hold the end. The nose reaches (0.015, 0.300, 1.000) m.
- **ear-to-chest** takes 4.1 s. Start at the end of lean-in. The lower rim of the left ear settles near (0.14, 0.19, 0.86) m. The muzzle turns right and the far ear twitches once.
- **look** takes 4.2 s. The head tips left and right, then returns to stand with a slow blink.
- **offended** takes 4.4 s. The bear rocks back, steps under itself, sits and huffs once. Hold the final stare.
- **walk** loops in 40 frames. Move the model along +Z at **0.66 m/s** at normal playback speed. Each loop covers 0.88 m. Match movement to the animation time scale.
- **leave** takes 5.2 s. It has baked travel. Keep the model fixed while it turns 162° to its left and takes two steps away. Hold the end or remove the bear.

## Checks

59,640 triangles, 44 bones, 10.90 MB. A fresh Blender import passed all 909 keyed poses. Planted paws moved less than 0.001 mm between keys at 30 fps. At the midpoint between keys the worst drift was 0.239 mm. The lowest point was 0.225 mm below ground. The walk check includes the forward speed above. The three loops close and the end of lean-in matches the start of ear-to-chest.

The side views in [Nature Track](https://www.nature-track.com/Mar-8-25_Black_or_Grizzly_Bear.html) and [The Spokesman-Review](https://www.spokesman.com/stories/2016/aug/30/grizzly-bears-ranging-montanas-big-hole-valley/) helped set the stride and the order of paw lifts. The timing is hand keyed. The photos stay outside the project.

## Leg motion

The old solver let a leg nearly straighten before moving its shoulder or hip. The bend then collapsed in one frame. The stepping clips now move the shoulder or hip earlier and keep the bend direction independent of leg extension. The new paw paths ease into lift and landing. The seated knees are 0.34 m apart, down from 0.42 m.

Each spike is the change in a joint's displacement over two successive sample intervals. Blender sampled the imported file at about 48 Hz.

| Peak spike | Before | After |
|---|---:|---:|
| walk | 24.68 mm | 4.84 mm |
| walk across the loop boundary | 50.77 mm | 4.62 mm |
| offended | 34.48 mm | 4.25 mm |
| leave | 29.01 mm | 4.43 mm |

The right elbow's last step in walk fell from 59.16 mm to 8.63 mm. The other five clips are unchanged. The seated forepaws still hang quite stiffly.
