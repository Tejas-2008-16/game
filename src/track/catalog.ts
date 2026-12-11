import { ENVIRONMENTS } from './environments';
import { Track, type TrackEnv } from './track';
import type { ControlPoint } from './spline';
import type { SurfaceId } from './surfaces';

/** [x, y, z, halfWidth, surface] — bank is derived from the geometry. */
type LayoutPoint = [number, number, number, number, SurfaceId];

const LAYOUTS: Record<string, LayoutPoint[]> = {
  // South straight runs east; the lap climbs through the woods and returns
  // down a tarmac section on the western edge.
  forest: [
    [-50, 0.0, -25, 6.5, 'gravel'],
    [-35, 0.0, -45, 6.5, 'gravel'],
    [10, 0.2, -48, 6.5, 'gravel'],
    [60, 1.0, -45, 6.0, 'gravel'],
    [105, 3.0, -35, 5.5, 'gravel'],
    [140, 5.5, -10, 5.5, 'gravel'],
    [160, 8.0, 30, 6.0, 'gravel'],
    [165, 11.0, 75, 6.5, 'gravel'],
    [150, 14.0, 115, 5.5, 'mud'],
    [120, 16.0, 145, 5.0, 'mud'],
    [80, 17.0, 158, 5.5, 'mud'],
    [40, 16.0, 155, 6.0, 'gravel'],
    [5, 14.0, 140, 5.0, 'gravel'],
    [-30, 11.0, 118, 4.8, 'gravel'],
    [-55, 8.0, 88, 4.5, 'gravel'],
    [-65, 5.0, 50, 6.0, 'asphalt'],
    [-60, 2.0, 10, 6.5, 'asphalt'],
  ],

  // A steady climb to a high plateau with icy crests, then a long descent.
  snow: [
    [-40, 0.0, -50, 6.0, 'snow'],
    [5, 1.0, -58, 6.0, 'snow'],
    [55, 4.0, -55, 5.5, 'ice'],
    [100, 8.0, -40, 5.0, 'snow'],
    [135, 13.0, -12, 5.0, 'snow'],
    [152, 18.0, 28, 5.5, 'ice'],
    [150, 23.0, 72, 5.5, 'snow'],
    [128, 27.0, 110, 5.0, 'snow'],
    [92, 29.0, 136, 4.8, 'snow'],
    [50, 28.0, 148, 5.5, 'ice'],
    [10, 25.0, 142, 5.5, 'snow'],
    [-28, 21.0, 124, 5.0, 'snow'],
    [-60, 16.0, 96, 4.8, 'snow'],
    [-78, 11.0, 60, 5.5, 'snow'],
    [-80, 6.0, 18, 5.5, 'ice'],
    [-65, 2.0, -20, 6.0, 'snow'],
  ],

  // Long straights between canyon walls, with a big elevation sweep.
  desert: [
    [-70, 0.0, -40, 7.0, 'gravel'],
    [-10, 0.0, -60, 7.0, 'gravel'],
    [55, 2.0, -62, 6.5, 'gravel'],
    [115, 6.0, -45, 6.0, 'gravel'],
    [155, 11.0, -12, 5.5, 'gravel'],
    [172, 16.0, 35, 5.5, 'gravel'],
    [168, 20.0, 85, 6.0, 'gravel'],
    [140, 22.0, 125, 5.0, 'gravel'],
    [98, 21.0, 150, 5.5, 'gravel'],
    [52, 18.0, 155, 6.5, 'gravel'],
    [8, 14.0, 140, 6.0, 'gravel'],
    [-32, 10.0, 115, 5.5, 'gravel'],
    [-62, 6.0, 80, 5.0, 'gravel'],
    [-80, 3.0, 35, 5.5, 'gravel'],
    [-85, 1.0, -10, 6.5, 'gravel'],
  ],

  // Fast tarmac sweepers with a wet valley section.
  alpine: [
    [-60, 4.0, -55, 6.5, 'asphalt'],
    [-5, 5.0, -70, 6.5, 'asphalt'],
    [55, 7.0, -68, 6.0, 'asphalt'],
    [110, 10.0, -50, 5.5, 'asphalt'],
    [150, 14.0, -18, 5.0, 'wetAsphalt'],
    [170, 18.0, 28, 5.5, 'wetAsphalt'],
    [166, 23.0, 78, 6.0, 'asphalt'],
    [142, 27.0, 120, 5.5, 'asphalt'],
    [105, 30.0, 150, 5.0, 'asphalt'],
    [60, 31.0, 162, 5.5, 'asphalt'],
    [15, 29.0, 156, 6.0, 'wetAsphalt'],
    [-25, 25.0, 138, 5.5, 'wetAsphalt'],
    [-58, 20.0, 108, 5.0, 'asphalt'],
    [-80, 15.0, 68, 5.5, 'asphalt'],
    [-88, 10.0, 22, 6.0, 'asphalt'],
    [-80, 6.0, -25, 6.5, 'asphalt'],
  ],

  // Flowing green lanes alternating gravel and tarmac.
  countryside: [
    [-55, 0.0, -35, 6.5, 'gravel'],
    [-5, 1.0, -52, 6.5, 'gravel'],
    [48, 3.0, -50, 6.0, 'gravel'],
    [95, 5.0, -34, 5.5, 'asphalt'],
    [130, 7.0, -6, 5.5, 'asphalt'],
    [146, 9.0, 34, 6.0, 'gravel'],
    [142, 11.0, 78, 6.0, 'gravel'],
    [120, 12.0, 114, 5.5, 'gravel'],
    [85, 12.0, 138, 5.5, 'asphalt'],
    [45, 11.0, 148, 6.0, 'asphalt'],
    [6, 10.0, 140, 5.5, 'gravel'],
    [-30, 8.0, 120, 5.5, 'gravel'],
    [-58, 6.0, 92, 5.0, 'gravel'],
    [-74, 4.0, 54, 5.5, 'gravel'],
    [-78, 2.0, 10, 6.0, 'gravel'],
    [-70, 1.0, -20, 6.5, 'gravel'],
  ],
};

export type TimeOfDay = 'day' | 'sunset' | 'night';

export interface StageConfig {
  id: string;
  location: string;
  /** 1-based stage number within the location. */
  stage: number;
  name: string;
  env: TrackEnv;
  weather: TrackEnv['weather'];
  timeOfDay: TimeOfDay;
  reverse: boolean;
  seed: number;
  /** 0 = authored layout, higher = more geometric variation. */
  variation: number;
}

export interface LocationInfo {
  id: string;
  name: string;
  place: string;
  env: TrackEnv;
  stages: number;
}

export const LOCATIONS: LocationInfo[] = Object.values(ENVIRONMENTS).map((env) => ({
  id: env.id,
  name: env.name,
  place: env.location,
  env,
  stages: 4,
}));

const STAGE_SUFFIX = ['Opening Loop', 'Reverse Run', 'Technical', 'Long Circuit'];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WEATHER_BY_STAGE: TrackEnv['weather'][] = ['none', 'none', 'rain', 'snow'];
const TIME_BY_STAGE: TimeOfDay[] = ['day', 'sunset', 'day', 'night'];

export function stageConfigs(locationId: string): StageConfig[] {
  const env = ENVIRONMENTS[locationId];
  if (!env) throw new Error(`Unknown location: ${locationId}`);
  return STAGE_SUFFIX.map((suffix, i) => ({
    id: `${locationId}-s${i + 1}`,
    location: locationId,
    stage: i + 1,
    name: `${env.name} — Stage ${i + 1}: ${suffix}`,
    env,
    // Snow location keeps snowfall; rain suits the tarmac stages.
    weather: locationId === 'snow' ? 'snow' : WEATHER_BY_STAGE[i],
    timeOfDay: TIME_BY_STAGE[i],
    reverse: i === 1,
    seed: 1337 + i * 7919 + locationId.length * 31,
    variation: i >= 2 ? 1 : 0,
  }));
}

/**
 * Turn a compact layout into full control points.
 *
 * Bank is derived from the turn geometry rather than hand-authored: the sign
 * comes from the cross product of successive tangents, so it always lifts the
 * outside of the corner regardless of which way the track runs.
 */
function buildControlPoints(layout: LayoutPoint[], cfg: StageConfig): ControlPoint[] {
  const rand = mulberry32(cfg.seed);
  const n = layout.length;

  // Smooth lateral/elevation jitter so a variant changes the driving without
  // tearing the ring apart.
  const jitterX = new Float64Array(n);
  const jitterZ = new Float64Array(n);
  const jitterY = new Float64Array(n);
  if (cfg.variation > 0) {
    const amp = 7 * cfg.variation;
    for (let i = 0; i < n; i++) {
      jitterX[i] = (rand() * 2 - 1) * amp;
      jitterZ[i] = (rand() * 2 - 1) * amp;
      jitterY[i] = (rand() * 2 - 1) * 2.5 * cfg.variation;
    }
    // One smoothing pass keeps neighbouring points from diverging.
    for (let i = 0; i < n; i++) {
      const p = (i + 1) % n;
      const m = (i - 1 + n) % n;
      jitterX[i] = (jitterX[m] + jitterX[i] * 2 + jitterX[p]) / 4;
      jitterZ[i] = (jitterZ[m] + jitterZ[i] * 2 + jitterZ[p]) / 4;
      jitterY[i] = (jitterY[m] + jitterY[i] * 2 + jitterY[p]) / 4;
    }
  }

  const pts: ControlPoint[] = [];
  for (let i = 0; i < n; i++) {
    const [x, y, z, w, surface] = layout[i];
    pts.push({
      x: x + jitterX[i],
      y: y + jitterY[i],
      z: z + jitterZ[i],
      width: w,
      bank: 0,
      surface,
    });
  }

  if (cfg.reverse) pts.reverse();

  // Signed turn: cross(tPrev, tNext).y > 0 means a right-hand turn.
  const banks = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n];
    const b = pts[i];
    const c = pts[(i + 1) % n];
    const t1x = b.x - a.x;
    const t1z = b.z - a.z;
    const t2x = c.x - b.x;
    const t2z = c.z - b.z;
    const len = Math.hypot(t1x, t1z) * Math.hypot(t2x, t2z);
    const sin = len > 1e-6 ? (t1x * t2z - t1z * t2x) / len : 0;
    // Positive bank lifts the driver's right; a right-hand turn needs the
    // left side lifted, hence the sign flip.
    banks[i] = -sin * 0.1;
  }
  // Smooth so the banking transitions instead of stepping.
  const smoothed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    smoothed[i] =
      (banks[(i - 2 + n) % n] + banks[(i - 1 + n) % n] * 2 + banks[i] * 3 + banks[(i + 1) % n] * 2 + banks[(i + 2) % n]) / 9;
  }
  for (let i = 0; i < n; i++) pts[i].bank = smoothed[i];

  return pts;
}

const trackCache = new Map<string, Track>();

export function buildTrack(cfg: StageConfig): Track {
  const cached = trackCache.get(cfg.id);
  if (cached) return cached;

  const layout = LAYOUTS[cfg.location];
  if (!layout) throw new Error(`No layout for location: ${cfg.location}`);

  const control = buildControlPoints(layout, cfg);
  const track = new Track(control, cfg.env, true);
  trackCache.set(cfg.id, track);
  return track;
}

export function getStage(locationId: string, stage: number): StageConfig {
  const list = stageConfigs(locationId);
  return list[Math.max(0, Math.min(list.length - 1, stage - 1))];
}
