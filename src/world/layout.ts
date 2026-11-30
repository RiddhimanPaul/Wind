// Island layout. Everything is in world units (~1 unit = 1 metre).
// Sea level is y = 0. Island is centred on the origin.

export const WORLD_SIZE = 420; // extent of the ground data texture (-210..210)
export const ISLAND_RADIUS = 82;

export const SPOTS = {
  seedHill: { x: -34, z: -18, r: 25, h: 10 },
  bareField: { x: 2, z: -40, r: 17 },
  dryPatch: { x: 34, z: -6, r: 12 },
  harbour: { x: 30, z: 62, r: 22 }, // cove carved into the south-east shore
  birds: { x: -8, z: 22 },
  start: { x: 6, z: 46 },
};

export type Hill = { x: number; z: number; r: number; h: number };

export const HILLS: Hill[] = [
  SPOTS.seedHill,
  { x: -10, z: -58, r: 26, h: 7 },
  { x: 42, z: -36, r: 24, h: 8 },
  { x: -52, z: 22, r: 20, h: 6 },
  { x: 18, z: 8, r: 28, h: 3.5 },
  { x: -18, z: 40, r: 16, h: 2.5 },
];
