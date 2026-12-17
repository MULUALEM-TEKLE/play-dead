# Play Dead bear

One unit is one metre. Y is up. The nose points along +Z. The fore wrists straddle z = 0. The paws rest on y = 0. The standing bear is 1.75 m from rump to nose and 1.088 m high. Its nose tip is near (0.015, 0.741, 0.677). L is the bear's left, on +X. The bind rotations are identity. Angles below are local degrees. Three.js takes radians.

## Coat

Grow shells only on **BodyCoat** and **HeadCoat**, with materials **Body** and **Head**. Use `geometry.attributes.color.getW(i)` for the fur mask. COLOR_0 is normalized RGBA. Alpha is the fur length from 0 to 1. White RGB marks ordinary coat. On the nose, RGB stores cavity light, wetness and the transition to coat. On the forepaws, G below 0.1 identifies individual claws, with R along the shaft and B across its ridges. Pads use G for leather type, with R and B as coordinates across the crown and rolled rim. Both materials are opaque. Keep the coat opaque at zero fur. The nose, lip rims, pads and claws are bare. The muzzle has short fur. The neck and shoulders have the longest fur. Other meshes get no shells.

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

Frame numbers refer to 30 fps. The walk has 120 keys per second for the faster paw swings. Loop clips include the first pose again at the end.

- **breathe** loops in 5.2 s. The ribs lead the chin. The bear blinks once.
- **sniff** loops in 3 s. Four short sniffs come in two pairs. Starts standing.
- **lean-in** takes 2.6 s. Hold the end. The nose reaches (0.015, 0.300, 1.000) m.
- **ear-to-chest** takes 4.1 s. Start at the end of lean-in. The lower rim of the left ear settles near (0.14, 0.19, 0.86) m. The muzzle turns right and the far ear twitches once.
- **look** takes 4.2 s. The head tips left and right, then returns to stand with a slow blink.
- **offended** takes 4.4 s. The bear rocks back, steps under itself, sits and huffs once. Hold the final stare.
- **walk** loops in 40 frames. Move the model along +Z at **0.66 m/s** at normal playback speed. Each loop covers 0.88 m. Match movement to the animation time scale. Each foot bears weight for 22 frames. See `src/scene/bear-walk-contacts.json` for lift and touchdown times.
- **leave** takes 5.2 s. It has baked travel. Keep the model fixed while it turns 162° to its left and takes two steps away. Hold the end or remove the bear.
- **attack** takes 2 s. The jaw opens before the head pitches up. The right forepaw sweeps across the camera.

## Checks

The finished model contains 59,956 triangles, 44 bones and nine actions in 10,986,992 bytes. Blender checks planted contacts on the 30 fps timeline and at intervening half frames. Maximum planted drift across all clips was 0.237 mm. The lowest point was 0.228 mm below the ground. The walk check includes forward motion at 0.66 m/s.

Blender also checks the change in joint displacement between successive samples, including the loop boundary. The walk peaks at 4.711 mm at 48 Hz and 3.164 mm at 60 Hz. The threshold is 5 mm for every clip except the 2 s attack, which uses 10 mm. The seated fallback still has stiff forepaws.

The side views in [Nature Track](https://www.nature-track.com/Mar-8-25_Black_or_Grizzly_Bear.html) and [The Spokesman-Review](https://www.spokesman.com/stories/2016/aug/30/grizzly-bears-ranging-montanas-big-hole-valley/) helped set the stride and the order of paw lifts. The timing is hand keyed. The photos stay outside the project.
