// Sundarbans layout. World units ~ metres. Water surface is y = 0.
// A winding tidal channel runs south -> north through mangrove mud banks,
// opening into a lagoon midway and into open water at the far north end.

export const WORLD_SIZE = 420; // extent of the ground data texture (-210..210)

/** Channel centreline, south (start) to north (open water). */
export const CHANNEL: [number, number][] = [
  [4, 120], [-6, 92], [-16, 66], [-4, 42], [12, 22], [6, 0], [-14, -22],
  [-20, -48], [-4, -70], [14, -92], [8, -120], [0, -160], [0, -220],
];
export const CHANNEL_WIDTH = 9;

/** Wider pools along the channel. */
export const LAGOONS = [
  { x: 2, z: 8, r: 24 },
  { x: -14, z: -58, r: 14 },
];

/** Side creeks branching off the channel. */
export const CREEKS: [number, number][][] = [
  [[-4, 42], [-30, 34], [-52, 40]],
  [[6, 0], [34, -8], [52, -26]],
  [[-20, -48], [-46, -60]],
];

export const SPOTS = {
  start: { x: -4, z: 36 }, // TODO(step 4): move back to the channel's south end
  blockedChannel: { x: -10, z: 54 }, // goal 1
  mistBank: { x: -8, z: -30 }, // goal 2
  winding: { x: 0, z: -80 }, // goal 3
  tigerBank: { x: 30, z: -96 }, // goal 4
};
