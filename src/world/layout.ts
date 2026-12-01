// Sundarbans layout. World units ~ metres. Water surface is y = 0.
// A winding tidal channel runs south -> north through mangrove mud banks,
// opening into a lagoon midway and into open water at the far north end.

export const WORLD_SIZE = 420; // extent of the ground data texture (-210..210)

/** Channel centreline, south (start) to north (open water). */
export const CHANNEL: [number, number][] = [
  [4, 124], [-6, 92], [-16, 66], [-4, 42], [12, 22], [6, 0], [-14, -22],
  [-20, -46],
  // the winding stretch (goal 3): tight S-bends
  [-6, -60], [8, -68], [4, -80], [-10, -88], [-4, -100],
  [10, -110], [8, -126], [0, -160], [0, -220],
];
export const CHANNEL_WIDTH = 9;

/** Wider pools along the channel. */
export const LAGOONS = [
  { x: 2, z: 8, r: 24 },
];

/** Side creeks branching off the channel. */
export const CREEKS: [number, number][][] = [
  [[-4, 42], [-30, 34], [-52, 40]],
  [[6, 0], [34, -8], [52, -26]],
  [[-20, -46], [-46, -58]],
];

export const SPOTS = {
  start: { x: 4, z: 118 }, // the boat sets off from the south end
  plug: { x: -11, z: 60, r: 9 }, // goal 1: duckweed plug blocking the channel
  mistBank: { x: -15, z: -26, r: 16 }, // goal 2: thick mist hiding the way home
  windingFrom: -56, // goal 3: z where the winding stretch begins...
  windingTo: -102, // ...and ends
  tigerPool: { x: -10, z: -113, r: 6.5 }, // goal 4: light pool on the west bank
  rustle: { x: 23, z: -121 }, // far-side tree (on the east islet) to rustle
  openWater: -150, // z where the ending begins
  endPool: { x: -18, z: -132, r: 7 }, // tiger crosses this light pool at the end
};
