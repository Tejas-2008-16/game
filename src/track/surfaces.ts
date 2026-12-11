/**
 * Surface properties. Every number here feeds the tire model directly, so
 * tuning a surface means editing one table rather than hunting through code.
 */
export interface SurfaceProps {
  id: SurfaceId;
  label: string;
  /** Peak friction coefficient (mu) available to the tires. */
  grip: number;
  /** How sharply grip falls away once slip passes the peak (higher = snappier). */
  peakSharpness: number;
  /** Slip ratio at which peak longitudinal grip is reached. */
  peakSlipRatio: number;
  /** Slip angle (rad) at which peak lateral grip is reached. */
  peakSlipAngle: number;
  /** Rolling resistance force coefficient. */
  rollingResistance: number;
  /** Extra drag while sliding, scales with lateral slip. */
  slideDrag: number;
  /** Particle style thrown by the tires. */
  particle: 'dust' | 'mud' | 'snow' | 'spray' | 'none';
  /** RGB 0..1 tint used for particles and road vertex colouring. */
  tint: [number, number, number];
  /** Roughness applied to the road material (0 glossy .. 1 matte). */
  roughness: number;
}

export type SurfaceId = 'asphalt' | 'wetAsphalt' | 'gravel' | 'mud' | 'snow' | 'ice' | 'grass';

export const SURFACES: Record<SurfaceId, SurfaceProps> = {
  asphalt: {
    id: 'asphalt',
    label: 'Asphalt',
    grip: 1.55,
    peakSharpness: 1.35,
    peakSlipRatio: 0.11,
    peakSlipAngle: 0.13,
    rollingResistance: 0.014,
    slideDrag: 0.05,
    particle: 'none',
    tint: [0.2, 0.205, 0.215],
    roughness: 0.82,
  },
  wetAsphalt: {
    id: 'wetAsphalt',
    label: 'Wet asphalt',
    grip: 1.12,
    peakSharpness: 1.15,
    peakSlipRatio: 0.09,
    peakSlipAngle: 0.11,
    rollingResistance: 0.017,
    slideDrag: 0.09,
    particle: 'spray',
    tint: [0.17, 0.18, 0.2],
    roughness: 0.42,
  },
  gravel: {
    id: 'gravel',
    label: 'Gravel',
    grip: 1.0,
    peakSharpness: 0.85,
    peakSlipRatio: 0.16,
    peakSlipAngle: 0.2,
    rollingResistance: 0.032,
    slideDrag: 0.13,
    particle: 'dust',
    tint: [0.44, 0.39, 0.31],
    roughness: 0.96,
  },
  mud: {
    id: 'mud',
    label: 'Mud',
    grip: 0.72,
    peakSharpness: 0.7,
    peakSlipRatio: 0.2,
    peakSlipAngle: 0.26,
    rollingResistance: 0.075,
    slideDrag: 0.22,
    particle: 'mud',
    tint: [0.27, 0.21, 0.15],
    roughness: 1.0,
  },
  snow: {
    id: 'snow',
    label: 'Snow',
    grip: 0.66,
    peakSharpness: 0.62,
    peakSlipRatio: 0.15,
    peakSlipAngle: 0.19,
    rollingResistance: 0.05,
    slideDrag: 0.16,
    particle: 'snow',
    tint: [0.86, 0.89, 0.95],
    roughness: 0.9,
  },
  ice: {
    id: 'ice',
    label: 'Ice',
    grip: 0.3,
    peakSharpness: 0.5,
    peakSlipRatio: 0.08,
    peakSlipAngle: 0.1,
    rollingResistance: 0.012,
    slideDrag: 0.06,
    particle: 'snow',
    tint: [0.78, 0.85, 0.92],
    roughness: 0.18,
  },
  grass: {
    id: 'grass',
    label: 'Grass',
    grip: 0.78,
    peakSharpness: 0.72,
    peakSlipRatio: 0.17,
    peakSlipAngle: 0.22,
    rollingResistance: 0.06,
    slideDrag: 0.2,
    particle: 'dust',
    tint: [0.26, 0.36, 0.17],
    roughness: 0.98,
  },
};

export const SURFACE_IDS = Object.keys(SURFACES) as SurfaceId[];

/** Blend two surfaces — used where a track segment straddles a transition. */
export function blendSurface(a: SurfaceProps, b: SurfaceProps, t: number): SurfaceProps {
  const k = Math.max(0, Math.min(1, t));
  return {
    ...a,
    id: a.id,
    label: `${a.label}/${b.label}`,
    grip: a.grip + (b.grip - a.grip) * k,
    peakSharpness: a.peakSharpness + (b.peakSharpness - a.peakSharpness) * k,
    peakSlipRatio: a.peakSlipRatio + (b.peakSlipRatio - a.peakSlipRatio) * k,
    peakSlipAngle: a.peakSlipAngle + (b.peakSlipAngle - a.peakSlipAngle) * k,
    rollingResistance: a.rollingResistance + (b.rollingResistance - a.rollingResistance) * k,
    slideDrag: a.slideDrag + (b.slideDrag - a.slideDrag) * k,
    roughness: a.roughness + (b.roughness - a.roughness) * k,
    tint: [
      a.tint[0] + (b.tint[0] - a.tint[0]) * k,
      a.tint[1] + (b.tint[1] - a.tint[1]) * k,
      a.tint[2] + (b.tint[2] - a.tint[2]) * k,
    ],
    particle: k < 0.5 ? a.particle : b.particle,
  };
}
