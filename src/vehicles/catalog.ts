import type { VehicleSpec } from '../physics/vehicle';

/**
 * Silhouette controls for the procedural body builder.
 *
 * Every car is generated from these numbers, so two vehicles with different
 * profiles produce visibly different shapes — not one mesh recoloured.
 *
 * Longitudinal positions use `u2`, which runs from -1 at the rear bumper to
 * +1 at the front bumper, with 0 at the wheelbase centre.
 */
export interface BodyProfile {
  /** u2 of the windshield base (where the bonnet ends). */
  cabinFront: number;
  /** u2 of the rear of the cabin (where the rear screen meets the deck). */
  cabinRear: number;
  /** Roof height above ground, m. */
  roofHeight: number;
  /** Window sill / beltline height, m. */
  beltHeight: number;
  /** Bonnet height above ground, m. */
  bonnetHeight: number;
  /** Rear deck height above ground, m. */
  bootHeight: number;
  /** How far the nose tip drops below the bonnet, m. */
  noseDrop: number;
  /** How far the tail drops below the deck, m. */
  tailDrop: number;
  /** Ground clearance, m. */
  clearance: number;
  /** 0 = rounded and organic, 1 = angular and boxy. */
  boxy: number;
  /** Half-width at the nose, cabin and tail (multiplier of body width). */
  widthNose: number;
  widthCabin: number;
  widthTail: number;
  arch: 'flared' | 'subtle' | 'boxed';
  spoiler: 'none' | 'lip' | 'wing' | 'roof';
  roofRack: boolean;
  /** Windshield angle from horizontal in degrees — larger is more upright. */
  windshieldRake: number;
  /** Rear screen angle from horizontal in degrees. */
  rearRake: number;
  lightStyle: 'round' | 'slim' | 'angular' | 'pod';
  exhaust: 1 | 2;
}

export interface VehicleMeta {
  id: string;
  name: string;
  category: string;
  categoryLabel: string;
  description: string;
  price: number;
  unlockLevel: number;
  spec: VehicleSpec;
  profile: BodyProfile;
  /** Colour of the livery base. */
  color: number;
  accentColor: number;
}

/** Approximate peak power in hp, read off the torque curve. */
function peakPowerHp(spec: VehicleSpec): number {
  let best = 0;
  for (let r = spec.idleRpm; r <= spec.redlineRpm; r += 100) {
    let f = 0;
    const fr = r / spec.redlineRpm;
    const c = spec.torqueCurve;
    for (let i = 0; i < c.length - 1; i++) {
      if (fr >= c[i][0] && fr <= c[i + 1][0]) {
        const k = (fr - c[i][0]) / (c[i + 1][0] - c[i][0] || 1);
        f = c[i][1] + (c[i + 1][1] - c[i][1]) * k;
        break;
      }
    }
    const kw = (spec.peakTorque * f * r * 2 * Math.PI) / 60 / 1000;
    if (kw > best) best = kw;
  }
  return Math.round(best * 1.341);
}

export interface VehicleStats {
  power: number;
  torque: number;
  weight: number;
  topSpeed: number;
  acceleration: number;
  braking: number;
  grip: number;
  handling: number;
  suspension: number;
  offroad: number;
}

export function statsFor(meta: VehicleMeta): VehicleStats {
  const s = meta.spec;
  const p = meta.profile;
  const weightRatio = (peakPowerHp(s) * 1000) / s.mass;
  return {
    power: peakPowerHp(s),
    torque: Math.round(s.peakTorque),
    weight: Math.round(s.mass),
    topSpeed: estimatedTopSpeed(s),
    acceleration: clamp01(weightRatio / 320),
    braking: clamp01((s.brakeTorque / s.mass) * 0.9),
    grip: clamp01(s.tireGrip * 0.62),
    handling: clamp01((s.maxSteerAngle / 0.62) * 0.55 + (1 - p.boxy) * 0.2 + 0.25),
    suspension: clamp01((s.front.travel + s.rear.travel) * 1.6),
    offroad: clamp01(s.front.travel * 1.9 + s.tireGrip * 0.18 + (s.drivetrain === 'fwd' ? 0.05 : 0.2)),
  };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** gearing-limited top speed in km/h, before drag. */
function estimatedTopSpeed(s: VehicleSpec): number {
  const top = s.gears[s.gears.length - 1] * s.finalDrive;
  const omega = (s.redlineRpm * 2 * Math.PI) / 60;
  const v = (omega * s.wheelRadius) / top;
  return Math.round(v * 3.6 * 0.92);
}

const STANDARD_CURVE: [number, number][] = [
  [0.0, 0.52],
  [0.25, 0.74],
  [0.5, 0.94],
  [0.72, 1.0],
  [0.9, 0.93],
  [1.0, 0.82],
];

const FLAT_CURVE: [number, number][] = [
  [0.0, 0.66],
  [0.3, 0.88],
  [0.6, 1.0],
  [0.85, 0.96],
  [1.0, 0.88],
];

function axle(stiffness: number, damping: number, rest: number, travel: number, arb: number) {
  return { stiffness, damping, restLength: rest, travel, antiRoll: arb };
}

export const VEHICLES: VehicleMeta[] = [
  // ---------------------------------------------------------------- 1
  {
    id: 'fennec-r2',
    name: 'Fennec R2',
    category: 'hatchback',
    categoryLabel: 'Compact Rally Hatchback',
    description:
      'Light, eager and forgiving. Front-wheel drive and a short wheelbase make it the ideal first rally car — happy to rotate on gravel and easy to catch when it steps out.',
    price: 0,
    unlockLevel: 1,
    color: 0xe8532a,
    accentColor: 0xf5f5f5,
    profile: {
      cabinFront: 0.34,
      cabinRear: -0.74,
      roofHeight: 1.36,
      beltHeight: 0.94,
      bonnetHeight: 0.78,
      bootHeight: 1.0,
      noseDrop: 0.2,
      tailDrop: 0.24,
      clearance: 0.19,
      boxy: 0.42,
      widthNose: 0.84,
      widthCabin: 0.97,
      widthTail: 0.9,
      arch: 'subtle',
      spoiler: 'roof',
      roofRack: false,
      windshieldRake: 44,
      rearRake: 52,
      lightStyle: 'angular',
      exhaust: 1,
    },
    spec: {
      id: 'fennec-r2',
      name: 'Fennec R2',
      category: 'hatchback',
      mass: 1080,
      dims: { length: 4.0, width: 1.78, height: 1.42 },
      wheelbase: 2.48,
      trackWidth: 1.52,
      wheelRadius: 0.31,
      wheelWidth: 0.24,
      peakTorque: 265,
      torqueCurve: STANDARD_CURVE,
      idleRpm: 950,
      redlineRpm: 7000,
      drivetrain: 'fwd',
      gears: [3.42, 2.14, 1.48, 1.14, 0.92],
      finalDrive: 4.2,
      reverseRatio: 3.2,
      dragArea: 0.74,
      downforce: 0.32,
      brakeTorque: 2600,
      brakeBias: 0.64,
      handbrakeTorque: 1800,
      maxSteerAngle: 0.6,
      steerSpeed: 3.4,
      steerSpeedFalloff: 0.42,
      front: axle(30000, 3400, 0.34, 0.2, 9000),
      rear: axle(27000, 3100, 0.34, 0.2, 7000),
      tireGrip: 1.0,
      diffLock: 0.15,
      wheelInertia: 0.9,
      damageResist: 0.7,
      baseColor: 0xe8532a,
    },
  },

  // ---------------------------------------------------------------- 2
  {
    id: 'lombard-gt4',
    name: 'Lombard GT4',
    category: 'classic',
    categoryLabel: 'Classic Rally Car',
    description:
      'A featherweight seventies icon with a big engine behind the front axle. Rear-wheel drive, no electronics and a lift-off oversteer habit that rewards commitment.',
    price: 14500,
    unlockLevel: 3,
    color: 0x2f6fd0,
    accentColor: 0xffd23f,
    profile: {
      cabinFront: 0.16,
      cabinRear: -0.52,
      roofHeight: 1.3,
      beltHeight: 0.9,
      bonnetHeight: 0.72,
      bootHeight: 0.92,
      noseDrop: 0.24,
      tailDrop: 0.3,
      clearance: 0.2,
      boxy: 0.78,
      widthNose: 0.88,
      widthCabin: 0.94,
      widthTail: 0.92,
      arch: 'flared',
      spoiler: 'lip',
      roofRack: false,
      windshieldRake: 56,
      rearRake: 50,
      lightStyle: 'round',
      exhaust: 2,
    },
    spec: {
      id: 'lombard-gt4',
      name: 'Lombard GT4',
      category: 'classic',
      mass: 990,
      dims: { length: 4.16, width: 1.74, height: 1.36 },
      wheelbase: 2.4,
      trackWidth: 1.5,
      wheelRadius: 0.32,
      wheelWidth: 0.25,
      peakTorque: 320,
      torqueCurve: [
        [0.0, 0.46],
        [0.3, 0.8],
        [0.55, 1.0],
        [0.8, 0.94],
        [1.0, 0.78],
      ],
      idleRpm: 1100,
      redlineRpm: 7600,
      drivetrain: 'rwd',
      gears: [3.1, 1.95, 1.36, 1.02, 0.84],
      finalDrive: 4.4,
      reverseRatio: 3.4,
      dragArea: 0.79,
      downforce: 0.24,
      brakeTorque: 2450,
      brakeBias: 0.6,
      handbrakeTorque: 2600,
      maxSteerAngle: 0.66,
      steerSpeed: 3.8,
      steerSpeedFalloff: 0.36,
      front: axle(25000, 2900, 0.33, 0.21, 5000),
      rear: axle(23000, 2700, 0.33, 0.21, 3000),
      tireGrip: 0.97,
      diffLock: 0.45,
      wheelInertia: 0.85,
      damageResist: 0.55,
      baseColor: 0x2f6fd0,
    },
  },

  // ---------------------------------------------------------------- 3
  {
    id: 'torino-wrc',
    name: 'Torino WRC',
    category: 'sedan',
    categoryLabel: 'Modern Rally Sedan',
    description:
      'All-wheel drive, a turbocharged mid-range and a long wheelbase that soaks up bumps. The balanced choice — neither nervous nor lazy, and quick on every surface.',
    price: 32000,
    unlockLevel: 6,
    color: 0xd8dee6,
    accentColor: 0xe8302a,
    profile: {
      cabinFront: 0.3,
      cabinRear: -0.62,
      roofHeight: 1.4,
      beltHeight: 0.96,
      bonnetHeight: 0.76,
      bootHeight: 1.02,
      noseDrop: 0.18,
      tailDrop: 0.16,
      clearance: 0.17,
      boxy: 0.34,
      widthNose: 0.86,
      widthCabin: 0.98,
      widthTail: 0.95,
      arch: 'subtle',
      spoiler: 'lip',
      roofRack: false,
      windshieldRake: 48,
      rearRake: 54,
      lightStyle: 'slim',
      exhaust: 2,
    },
    spec: {
      id: 'torino-wrc',
      name: 'Torino WRC',
      category: 'sedan',
      mass: 1230,
      dims: { length: 4.4, width: 1.82, height: 1.44 },
      wheelbase: 2.66,
      trackWidth: 1.58,
      wheelRadius: 0.33,
      wheelWidth: 0.26,
      peakTorque: 430,
      torqueCurve: FLAT_CURVE,
      idleRpm: 900,
      redlineRpm: 7200,
      drivetrain: 'awd',
      gears: [3.6, 2.2, 1.5, 1.16, 0.94, 0.78],
      finalDrive: 4.0,
      reverseRatio: 3.3,
      dragArea: 0.76,
      downforce: 0.42,
      brakeTorque: 3200,
      brakeBias: 0.65,
      handbrakeTorque: 2000,
      maxSteerAngle: 0.58,
      steerSpeed: 3.6,
      steerSpeedFalloff: 0.44,
      front: axle(34000, 3900, 0.35, 0.2, 13000),
      rear: axle(32000, 3700, 0.35, 0.2, 12000),
      tireGrip: 1.06,
      diffLock: 0.5,
      wheelInertia: 1.0,
      damageResist: 0.75,
      baseColor: 0xd8dee6,
    },
  },

  // ---------------------------------------------------------------- 4
  {
    id: 'berg-xrally',
    name: 'Berg X-Rally',
    category: 'crossover',
    categoryLabel: 'Rally Crossover',
    description:
      'Tall, long-travel and unstoppable off the road. Heavier than the competition, but it simply refuses to be unsettled by ruts, jumps and deep gravel.',
    price: 46000,
    unlockLevel: 9,
    color: 0x39a06a,
    accentColor: 0x1c2126,
    profile: {
      cabinFront: 0.28,
      cabinRear: -0.7,
      roofHeight: 1.62,
      beltHeight: 1.1,
      bonnetHeight: 0.94,
      bootHeight: 1.14,
      noseDrop: 0.16,
      tailDrop: 0.18,
      clearance: 0.28,
      boxy: 0.6,
      widthNose: 0.9,
      widthCabin: 1.0,
      widthTail: 0.96,
      arch: 'boxed',
      spoiler: 'roof',
      roofRack: true,
      windshieldRake: 52,
      rearRake: 50,
      lightStyle: 'pod',
      exhaust: 1,
    },
    spec: {
      id: 'berg-xrally',
      name: 'Berg X-Rally',
      category: 'crossover',
      mass: 1440,
      dims: { length: 4.5, width: 1.88, height: 1.68 },
      wheelbase: 2.7,
      trackWidth: 1.62,
      wheelRadius: 0.37,
      wheelWidth: 0.29,
      peakTorque: 415,
      torqueCurve: FLAT_CURVE,
      idleRpm: 850,
      redlineRpm: 6800,
      drivetrain: 'awd',
      gears: [3.9, 2.35, 1.6, 1.2, 0.98, 0.8],
      finalDrive: 4.3,
      reverseRatio: 3.5,
      dragArea: 0.94,
      downforce: 0.2,
      brakeTorque: 3400,
      brakeBias: 0.62,
      handbrakeTorque: 2200,
      maxSteerAngle: 0.56,
      steerSpeed: 3.2,
      steerSpeedFalloff: 0.4,
      front: axle(42000, 4600, 0.44, 0.3, 11000),
      rear: axle(40000, 4400, 0.44, 0.3, 10000),
      tireGrip: 1.02,
      diffLock: 0.7,
      wheelInertia: 1.35,
      damageResist: 0.9,
      baseColor: 0x39a06a,
    },
  },

  // ---------------------------------------------------------------- 5
  {
    id: 'kestrel-rs4',
    name: 'Kestrel RS4',
    category: 'performance',
    categoryLabel: 'High-Performance Rally Car',
    description:
      'A four-wheel-drive weapon with a huge power band and stiff springs. Devastating on tarmac, and demanding everywhere else — it goes where you point it, immediately.',
    price: 78000,
    unlockLevel: 13,
    color: 0xf2b632,
    accentColor: 0x16181c,
    profile: {
      cabinFront: 0.36,
      cabinRear: -0.46,
      roofHeight: 1.28,
      beltHeight: 0.86,
      bonnetHeight: 0.66,
      bootHeight: 0.94,
      noseDrop: 0.26,
      tailDrop: 0.2,
      clearance: 0.15,
      boxy: 0.26,
      widthNose: 0.9,
      widthCabin: 1.0,
      widthTail: 1.0,
      arch: 'flared',
      spoiler: 'wing',
      roofRack: false,
      windshieldRake: 54,
      rearRake: 56,
      lightStyle: 'slim',
      exhaust: 2,
    },
    spec: {
      id: 'kestrel-rs4',
      name: 'Kestrel RS4',
      category: 'performance',
      mass: 1300,
      dims: { length: 4.42, width: 1.9, height: 1.36 },
      wheelbase: 2.62,
      trackWidth: 1.66,
      wheelRadius: 0.34,
      wheelWidth: 0.28,
      peakTorque: 495,
      torqueCurve: FLAT_CURVE,
      idleRpm: 950,
      redlineRpm: 7900,
      drivetrain: 'awd',
      gears: [3.3, 2.05, 1.44, 1.12, 0.92, 0.76],
      finalDrive: 3.9,
      reverseRatio: 3.2,
      dragArea: 0.72,
      downforce: 0.62,
      brakeTorque: 3700,
      brakeBias: 0.67,
      handbrakeTorque: 2400,
      maxSteerAngle: 0.57,
      steerSpeed: 4.0,
      steerSpeedFalloff: 0.46,
      front: axle(39000, 4500, 0.3, 0.17, 17000),
      rear: axle(37000, 4300, 0.3, 0.17, 16000),
      tireGrip: 1.14,
      diffLock: 0.75,
      wheelInertia: 1.0,
      damageResist: 0.7,
      baseColor: 0xf2b632,
    },
  },

  // ---------------------------------------------------------------- 6
  {
    id: 'aurora-wrcx',
    name: 'Aurora WRC-X',
    category: 'championship',
    categoryLabel: 'Championship Vehicle',
    description:
      'The factory prototype. Maximum power, maximum grip, minimum weight — and a chassis that will punish a lazy driver. Built to win championships, not to teach them.',
    price: 145000,
    unlockLevel: 18,
    color: 0x7b4fd6,
    accentColor: 0x00e0c6,
    profile: {
      cabinFront: 0.42,
      cabinRear: -0.34,
      roofHeight: 1.24,
      beltHeight: 0.82,
      bonnetHeight: 0.62,
      bootHeight: 0.9,
      noseDrop: 0.3,
      tailDrop: 0.26,
      clearance: 0.16,
      boxy: 0.3,
      widthNose: 0.92,
      widthCabin: 1.0,
      widthTail: 1.02,
      arch: 'flared',
      spoiler: 'wing',
      roofRack: false,
      windshieldRake: 56,
      rearRake: 58,
      lightStyle: 'angular',
      exhaust: 2,
    },
    spec: {
      id: 'aurora-wrcx',
      name: 'Aurora WRC-X',
      category: 'championship',
      mass: 1180,
      dims: { length: 4.3, width: 1.92, height: 1.32 },
      wheelbase: 2.58,
      trackWidth: 1.7,
      wheelRadius: 0.34,
      wheelWidth: 0.3,
      peakTorque: 535,
      torqueCurve: FLAT_CURVE,
      idleRpm: 1000,
      redlineRpm: 8200,
      drivetrain: 'awd',
      gears: [3.2, 1.98, 1.4, 1.1, 0.9, 0.74],
      finalDrive: 3.85,
      reverseRatio: 3.1,
      dragArea: 0.7,
      downforce: 0.78,
      brakeTorque: 3900,
      brakeBias: 0.68,
      handbrakeTorque: 2500,
      maxSteerAngle: 0.59,
      steerSpeed: 4.3,
      steerSpeedFalloff: 0.48,
      front: axle(41000, 4900, 0.29, 0.16, 20000),
      rear: axle(39000, 4700, 0.29, 0.16, 19000),
      tireGrip: 1.2,
      diffLock: 0.85,
      wheelInertia: 0.95,
      damageResist: 0.65,
      baseColor: 0x7b4fd6,
    },
  },
];

export const VEHICLE_BY_ID = new Map(VEHICLES.map((v) => [v.id, v]));

export function getVehicle(id: string): VehicleMeta {
  const v = VEHICLE_BY_ID.get(id);
  if (!v) throw new Error(`Unknown vehicle: ${id}`);
  return v;
}
