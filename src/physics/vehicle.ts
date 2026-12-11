import { Quaternion, Vector3 } from 'three';
import { clamp } from '../core/noise';
import { SURFACES, type SurfaceId } from '../track/surfaces';
import type { Track } from '../track/track';
import { RigidBody } from './rigidbody';

export type Drivetrain = 'fwd' | 'rwd' | 'awd';

export interface AxleSpec {
  /** Spring rate, N/m. */
  stiffness: number;
  /** Damper rate, N·s/m. */
  damping: number;
  /** Uncompressed suspension length, m. */
  restLength: number;
  /** Maximum travel from full extension, m. */
  travel: number;
  /** Anti-roll bar rate, N/m of differential compression. */
  antiRoll: number;
}

export interface VehicleSpec {
  id: string;
  name: string;
  category: string;

  /** Kerb weight, kg. */
  mass: number;
  /** Body dimensions used for the inertia tensor, m. */
  dims: { length: number; width: number; height: number };

  wheelbase: number;
  trackWidth: number;
  wheelRadius: number;
  wheelWidth: number;

  /** Peak crank torque at the optimum rpm, Nm. */
  peakTorque: number;
  /** Torque curve as [rpmFraction, torqueFraction] knots. */
  torqueCurve: [number, number][];
  idleRpm: number;
  redlineRpm: number;

  drivetrain: Drivetrain;
  /** Gear ratios, highest (most direct) first. */
  gears: number[];
  finalDrive: number;
  reverseRatio: number;

  /** Drag area Cd·A, m². */
  dragArea: number;
  /** Downforce coefficient. */
  downforce: number;

  brakeTorque: number;
  /** Front brake bias, 0..1. */
  brakeBias: number;
  handbrakeTorque: number;

  maxSteerAngle: number;
  /** Steering ramp speed, rad/s. */
  steerSpeed: number;
  /** How much steering lock is lost with speed, 0..1 at reference speed. */
  steerSpeedFalloff: number;

  front: AxleSpec;
  rear: AxleSpec;

  /** Tire friction multiplier — upgraded tires raise this. */
  tireGrip: number;
  /** Open -> limited slip, 0..1. */
  diffLock: number;
  /** Wheel rotational inertia, kg·m². */
  wheelInertia: number;

  /** Fraction of damage that derates power, 0..1. */
  damageResist: number;

  /** Livery base colour. */
  baseColor: number;
}

export interface DriverInput {
  throttle: number;
  brake: number;
  /** +1 = right, -1 = left. */
  steer: number;
  handbrake: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
}

export const NEUTRAL_INPUT: DriverInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  shiftUp: false,
  shiftDown: false,
};

export interface Wheel {
  index: number;
  isFront: boolean;
  driven: boolean;
  /** Local hardpoint (top of suspension). */
  hardpoint: Vector3;
  steerAngle: number;
  compression: number;
  prevCompression: number;
  contact: boolean;
  contactPoint: Vector3;
  contactNormal: Vector3;
  /** Wheel spin, rad/s. */
  omega: number;
  /** Visual rotation about the axle, rad. */
  spinAngle: number;
  slipRatio: number;
  slipAngle: number;
  /** Vertical load, N. */
  load: number;
  surface: SurfaceId;
  /** 0..1 skid intensity for audio and particles. */
  skid: number;
  /** 0..1 loose-surface spray intensity. */
  dust: number;
  /** Ground query hint from the previous step. */
  hint: number;
  /** Suspension compression normalised 0..1 for visuals. */
  travelNorm: number;
}

const GRAVITY = -9.81;
const AIR_DENSITY = 1.225;
const RPM_PER_RADS = 60 / (2 * Math.PI);

/** Normalised magic-formula curve; peak is reached at `peak` slip. */
function magic(slip: number, peak: number): number {
  const B = 1.09 / Math.max(peak, 1e-4);
  const C = 1.8;
  const E = 0.9;
  const bs = B * slip;
  return Math.sin(C * Math.atan(bs - E * (bs - Math.atan(bs))));
}

function torqueAt(spec: VehicleSpec, rpm: number): number {
  const f = clamp(rpm / spec.redlineRpm, 0, 1.2);
  const curve = spec.torqueCurve;
  let t = 0;
  for (let i = 0; i < curve.length - 1; i++) {
    const [x0, y0] = curve[i];
    const [x1, y1] = curve[i + 1];
    if (f >= x0 && f <= x1) {
      const k = x1 > x0 ? (f - x0) / (x1 - x0) : 0;
      t = y0 + (y1 - y0) * k;
      break;
    }
  }
  if (f > curve[curve.length - 1][0]) t = curve[curve.length - 1][1];
  return spec.peakTorque * t;
}

/**
 * Height of the suspension hardpoint above the chassis origin.
 *
 * Chosen so that at static compression the wheel centre sits exactly one
 * radius above the origin, which puts the origin on the ground plane. The
 * body mesh is authored against that same convention, so the rendered car
 * and the simulated car agree without any per-vehicle fudge factor.
 */
export function hardpointY(spec: VehicleSpec, axle: AxleSpec): number {
  const staticCompression = (spec.mass * 9.81) / 4 / axle.stiffness;
  return spec.wheelRadius + axle.restLength - staticCompression;
}

export class Vehicle {
  readonly spec: VehicleSpec;  readonly body: RigidBody;
  readonly wheels: Wheel[];

  // --- driveline state ---
  gear = 1;
  rpm = 800;
  shiftCooldown = 0;
  manualMode = false;

  /** Set each step by the player or the AI. */
  input: DriverInput = { ...NEUTRAL_INPUT };

  // --- outputs for HUD / audio / FX ---
  speed = 0;
  speedKmh = 0;
  forwardSpeed = 0;
  slip = 0;
  airborne = false;
  damage = 0;
  onRoad = true;
  surface: SurfaceId = 'gravel';
  /** Updated by the race controller each step. */
  progress = 0;
  lap = 0;

  private readonly _v = new Vector3();
  private readonly _f = new Vector3();
  private readonly _up = new Vector3();
  private readonly _fwd = new Vector3();
  private readonly _right = new Vector3();
  private readonly _tmp = new Vector3();

  // Per-step scratch. The physics step runs 120 times a second for every car,
  // so nothing in here may allocate.
  private readonly _down = new Vector3();
  private readonly _hp = new Vector3();
  private readonly _wheelFwd = new Vector3();
  private readonly _projFwd = new Vector3();
  private readonly _contactRight = new Vector3();
  private readonly _hpWorld: Vector3[] = [
    new Vector3(),
    new Vector3(),
    new Vector3(),
    new Vector3(),
  ];
  private readonly drivenFront: Wheel[] = [];
  private readonly drivenRear: Wheel[] = [];
  /** Fraction of engine torque delivered to each axle. */
  private readonly axleDriveShare: [number, number];

  constructor(spec: VehicleSpec) {
    this.spec = spec;

    // Solid-box inertia about the centre of mass.
    const { length: L, width: W, height: H } = spec.dims;
    const m = spec.mass;
    const inertia = new Vector3(
      (m / 12) * (H * H + W * W),
      (m / 12) * (L * L + W * W),
      (m / 12) * (L * L + H * H),
    );
    this.body = new RigidBody(m, inertia);
    this.body.restitution = 0.22;
    this.body.friction = 0.4;

    const hw = spec.trackWidth / 2;
    const hl = spec.wheelbase / 2;
    const mk = (i: number, front: boolean, driven: boolean, x: number, z: number): Wheel => ({
      index: i,
      isFront: front,
      driven,
      hardpoint: new Vector3(x, hardpointY(spec, front ? spec.front : spec.rear), z),
      steerAngle: 0,
      compression: 0,
      prevCompression: 0,
      contact: false,
      contactPoint: new Vector3(),
      contactNormal: new Vector3(0, 1, 0),
      omega: 0,
      spinAngle: 0,
      slipRatio: 0,
      slipAngle: 0,
      load: 0,
      surface: 'gravel',
      skid: 0,
      dust: 0,
      hint: -1,
      travelNorm: 0,
    });

    const awd = spec.drivetrain === 'awd';
    const fwdDrive = spec.drivetrain === 'fwd';
    const rearDrive = spec.drivetrain === 'rwd';
    this.wheels = [
      mk(0, true, fwdDrive || awd, -hw, hl),
      mk(1, true, fwdDrive || awd, hw, hl),
      mk(2, false, rearDrive || awd, -hw, -hl),
      mk(3, false, rearDrive || awd, hw, -hl),
    ];

    this.drivenFront = this.wheels.filter((w) => w.isFront && w.driven);
    this.drivenRear = this.wheels.filter((w) => !w.isFront && w.driven);
    this.axleDriveShare =
      spec.drivetrain === 'awd' ? [0.42, 0.58] : spec.drivetrain === 'fwd' ? [1, 0] : [0, 1];
  }

  // ------------------------------------------------------------------

  get position(): Vector3 {
    return this.body.position;
  }

  get quaternion(): Quaternion {
    return this.body.quaternion;
  }

  /** Chassis forward (+Z local) in world space. */
  forward(out = this._fwd): Vector3 {
    return out.set(0, 0, 1).applyQuaternion(this.body.quaternion);
  }

  /** Chassis right (+X local) in world space. */
  right(out = this._right): Vector3 {
    return out.set(1, 0, 0).applyQuaternion(this.body.quaternion);
  }

  up(out = this._up): Vector3 {
    return out.set(0, 1, 0).applyQuaternion(this.body.quaternion);
  }

  reset(position: Vector3, yaw: number): void {
    this.body.reset(position, yaw);
    this.gear = 1;
    this.rpm = this.spec.idleRpm;
    this.damage = 0;
    this.speed = 0;
    this.forwardSpeed = 0;
    this.slip = 0;
    for (const w of this.wheels) {
      w.omega = 0;
      w.compression = 0;
      w.prevCompression = 0;
      w.contact = false;
      w.hint = -1;
      w.skid = 0;
      w.dust = 0;
      w.spinAngle = 0;
      w.load = 0;
      w.travelNorm = 0;
      w.steerAngle = 0;
    }
    this.input = { ...NEUTRAL_INPUT };
  }

  /**
   * Put an overturned or stranded car back on the racing surface, facing
   * forward, without gifting a large speed boost.
   */
  recover(track: Track): void {
    const arc = track.spline.progressAt(this.body.position.x, this.body.position.z, -1);
    const f = track.spline.newFrame();
    track.spline.frameAt(arc, f);
    const offset = this._v.copy(this.body.position).sub(f.pos);
    const lateral = clamp(offset.dot(f.side), -f.width * 0.6, f.width * 0.6);
    const pos = f.pos.clone().addScaledVector(f.side, lateral);
    pos.y += 0.8;
    const yaw = Math.atan2(f.tangent.x, f.tangent.z);
    this.reset(pos, yaw);
  }

  // ------------------------------------------------------------------

  /** One fixed physics step. */
  step(track: Track, dt: number): void {
    const body = this.body;
    body.updateInertiaWorld();
    body.clearForces();

    // Gravity is constant, so integrating it straight into velocity is exact.
    body.velocity.y += GRAVITY * dt;

    this.forward(this._fwd);
    this.right(this._right);
    this.up(this._up);

    this.updateSteering(dt);
    this.updateGearbox(dt);
    this.stepSuspensionAndTires(track, dt);
    this.stepAero();

    body.integrate(dt);

    this.speed = body.velocity.length();
    this.forwardSpeed = body.velocity.dot(this._fwd);
    this.speedKmh = this.speed * 3.6;

    let contacts = 0;
    let roadContacts = 0;
    let maxSkid = 0;
    let best: SurfaceId = this.surface;
    let bestN = -1;

    for (const w of this.wheels) {
      if (w.contact) {
        contacts++;
        if (w.surface === 'asphalt' || w.surface === 'wetAsphalt') roadContacts++;
      }
      if (w.skid > maxSkid) maxSkid = w.skid;
    }
    // Majority surface under the car, counted across contacting wheels only.
    for (const s of SURFACE_VOTE_ORDER) {
      let n = 0;
      for (const w of this.wheels) if (w.contact && w.surface === s) n++;
      if (n > bestN) {
        bestN = n;
        best = s;
      }
    }

    this.airborne = contacts === 0;
    this.slip = maxSkid;
    this.onRoad = roadContacts > 0;
    this.surface = best;
  }

  private updateSteering(dt: number): void {
    const spec = this.spec;
    const target =
      spec.maxSteerAngle *
      this.input.steer *
      (1 - spec.steerSpeedFalloff * clamp(this.speed / 45, 0, 1));
    const rate = spec.steerSpeed * dt;
    for (const w of this.wheels) {
      if (!w.isFront) continue;
      const d = target - w.steerAngle;
      w.steerAngle += clamp(d, -rate, rate);
    }
  }

  private updateGearbox(dt: number): void {
    const spec = this.spec;
    this.shiftCooldown = Math.max(0, this.shiftCooldown - dt);
    const maxGear = spec.gears.length;

    let drivenOmega = 0;
    let drivenCount = 0;
    for (const w of this.wheels) {
      if (w.driven) {
        drivenOmega += w.omega;
        drivenCount++;
      }
    }
    const avgOmega = drivenCount > 0 ? drivenOmega / drivenCount : 0;

    let ratio: number;
    if (this.gear === -1) ratio = spec.reverseRatio;
    else if (this.gear <= 0) ratio = 0;
    else ratio = spec.gears[this.gear - 1] * spec.finalDrive;

    const rawRpm = Math.abs(avgOmega) * ratio * RPM_PER_RADS;
    const targetRpm =
      ratio === 0 ? spec.idleRpm : clamp(rawRpm, spec.idleRpm, spec.redlineRpm * 1.02);
    // Needle lags a little so the audio does not jitter between steps.
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 14);

    if (this.manualMode) {
      if (this.input.shiftUp && this.shiftCooldown === 0 && this.gear < maxGear) {
        this.gear++;
        this.shiftCooldown = 0.25;
      } else if (this.input.shiftDown && this.shiftCooldown === 0) {
        if (this.gear > 1) this.gear--;
        else if (this.gear === 1) this.gear = -1;
        else this.gear = 1;
        this.shiftCooldown = 0.25;
      }
      return;
    }

    // Automatic.
    if (this.gear === -1) {
      if (this.input.brake < 0.15 && this.forwardSpeed > -0.4 && this.shiftCooldown === 0) {
        this.gear = 1;
        this.shiftCooldown = 0.2;
      }
      return;
    }
    if (this.gear === 0) {
      if (this.shiftCooldown === 0) this.gear = 1;
      return;
    }

    // Held brake at a standstill engages reverse.
    if (this.input.brake > 0.6 && this.forwardSpeed < 0.6 && this.input.throttle < 0.2) {
      if (this.shiftCooldown === 0) {
        this.gear = -1;
        this.shiftCooldown = 0.3;
      }
      return;
    }

    if (this.shiftCooldown > 0) return;
    if (this.rpm > spec.redlineRpm * 0.95 && this.gear < maxGear) {
      this.gear++;
      this.shiftCooldown = 0.3;
    } else if (this.rpm < spec.redlineRpm * 0.42 && this.gear > 1) {
      this.gear--;
      this.shiftCooldown = 0.3;
    }
  }

  private stepAero(): void {
    const body = this.body;
    const spec = this.spec;
    const v = body.velocity;
    const speedSq = v.lengthSq();
    if (speedSq < 1e-6) return;

    const speed = Math.sqrt(speedSq);
    // Drag opposes motion and is applied above the CoM, so braking pitches the
    // nose down and acceleration squats the rear.
    this._v.copy(v).multiplyScalar(-0.5 * AIR_DENSITY * spec.dragArea * speed);
    const cop = this._tmp.copy(body.position).addScaledVector(this._up, spec.dims.height * 0.22);
    body.addForceAtPoint(this._v, cop);

    const df = 0.5 * AIR_DENSITY * spec.downforce * speedSq;
    this._v.copy(this._up).multiplyScalar(-df);
    body.addForce(this._v);
  }

  private stepSuspensionAndTires(track: Track, dt: number): void {
    const body = this.body;
    const spec = this.spec;
    const q = body.quaternion;

    const down = this._down.set(0, -1, 0).applyQuaternion(q);
    if (down.lengthSq() < 1e-8 || down.y > -0.15) {
      // Inverted or on its side: no wheel can reach the ground.
      for (const w of this.wheels) {
        w.contact = false;
        w.compression = 0;
        w.load = 0;
        w.skid = 0;
        w.dust = 0;
        w.slipRatio = 0;
        w.slipAngle = 0;
        w.travelNorm = 0;
        w.omega += (0 - w.omega) * Math.min(1, dt * 1.2);
        w.spinAngle += w.omega * dt;
      }
      return;
    }
    down.normalize();

    // ---- pass 1: raycast + suspension ----
    for (const w of this.wheels) {
      w.prevCompression = w.compression;
      const hp = this._hp.copy(w.hardpoint).applyQuaternion(q).add(body.position);
      this._hpWorld[w.index].copy(hp);

      const axle = w.isFront ? spec.front : spec.rear;
      const maxDist = axle.restLength + spec.wheelRadius;

      const ox = hp.x;
      const oy = hp.y;
      const oz = hp.z;
      const dx = down.x;
      const dy = down.y;
      const dz = down.z;

      // The ground is a heightfield, so solve the ray/heightfield crossing by
      // fixed-point iteration. |dy| ~ 1 makes this converge in a few passes.
      let t = 0;
      for (let i = 0; i < 4; i++) {
        const gh = track.heightAt(ox + dx * t, oz + dz * t, w.hint);
        t -= (oy + dy * t - gh) / dy;
        if (!(t > 0)) t = 0;
        if (t > maxDist * 1.5) break;
      }
      const hit = t >= 0 && t <= maxDist;

      if (!hit) {
        w.contact = false;
        w.compression = 0;
        w.load = 0;
        w.skid = 0;
        w.dust = 0;
        w.slipRatio = 0;
        w.slipAngle = 0;
        w.travelNorm = 0;
        w.omega += (0 - w.omega) * Math.min(1, dt * 1.2);
        w.spinAngle += w.omega * dt;
        continue;
      }

      w.contact = true;
      const cx = ox + dx * t;
      const cz = oz + dz * t;
      w.hint = track.spline.nearestIndex(cx, cz, w.hint);
      const g = track.ground(cx, cz, w.hint);
      w.contactPoint.set(cx, g.height, cz);
      w.contactNormal.copy(g.normal);
      w.surface = g.surface;

      const comp = clamp(axle.restLength - (t - spec.wheelRadius), 0, axle.travel);
      w.compression = comp;
      w.travelNorm = axle.travel > 0 ? comp / axle.travel : 0;

      // Velocity of the hardpoint along the ray (negative = compressing).
      body.pointVelocity(hp, this._v);
      const vAlong = this._v.dot(down);

      let susp = axle.stiffness * comp - axle.damping * vAlong;
      if (susp < 0) susp = 0;
      // Clamp so a hard landing cannot produce an unphysical spike.
      susp = Math.min(susp, ((spec.mass * 9.81) / 4) * 8);
      w.load = susp;

      // Suspension acts along the ray, pushing the chassis away from the ground.
      this._f.copy(down).multiplyScalar(-susp);
      body.addForceAtPoint(this._f, hp);
    }

    // ---- anti-roll bars ----
    this.applyAntiRoll(spec.front.antiRoll, 0, 1, down);
    this.applyAntiRoll(spec.rear.antiRoll, 2, 3, down);

    // ---- pass 2: tire forces ----
    const staticQuarter = ((spec.mass * 9.81) / 4) * 6;
    for (const w of this.wheels) {
      if (!w.contact || w.load <= 0) continue;

      const n = w.contactNormal;

      // Wheel heading: chassis forward, steered for the front axle.
      this._wheelFwd.set(0, 0, 1).applyQuaternion(q);
      if (w.isFront && w.steerAngle !== 0) {
        this._wheelFwd.applyAxisAngle(this._up, w.steerAngle);
      }
      // Project into the contact plane so grip acts along the surface.
      this._projFwd.copy(this._wheelFwd).addScaledVector(n, -this._wheelFwd.dot(n));
      if (this._projFwd.lengthSq() < 1e-8) this._projFwd.copy(this._wheelFwd);
      this._projFwd.normalize();
      const fwd = this._projFwd;

      this._contactRight.crossVectors(n, fwd).normalize();

      body.pointVelocity(w.contactPoint, this._v);
      const vF = this._v.dot(fwd);
      const vR = this._v.dot(this._contactRight);

      const props = SURFACES[w.surface];
      const mu = props.grip * spec.tireGrip * this.gripModifier();

      const driveTorque = this.driveTorqueFor(w);
      const brakeTorque = this.brakeTorqueFor(w);

      const R = spec.wheelRadius;
      const slipRatio = (w.omega * R - vF) / Math.max(Math.abs(vF), 1.2);
      w.slipRatio = slipRatio;

      const Fz = Math.min(w.load, staticQuarter);
      const D = mu * Fz;

      let Fx = D * magic(slipRatio, props.peakSlipRatio);

      // Low-speed hold: without this the car creeps down any slope at rest.
      if (Math.abs(vF) < 0.6 && driveTorque === 0 && brakeTorque === 0) {
        Fx = clamp(Fx + clamp(-vF * 900, -D, D), -D, D);
      }

      const slipAngle = Math.atan2(vR, Math.max(Math.abs(vF), 0.9));
      w.slipAngle = slipAngle;
      let Fy = -D * magic(slipAngle, props.peakSlipAngle);

      // Handbrake reduces rear lateral grip so the car rotates.
      if (this.input.handbrake && !w.isFront) Fy *= 0.42;

      // Combined slip: normalise onto the friction circle.
      const ux = Fx / (D || 1);
      const uy = Fy / (D || 1);
      const mag = Math.hypot(ux, uy);
      if (mag > 1) {
        Fx /= mag;
        Fy /= mag;
      }

      // Rolling resistance and slide drag.
      if (Math.abs(vF) > 0.05) Fx -= Math.sign(vF) * props.rollingResistance * Fz;
      Fx -= Math.sign(slipRatio) * props.slideDrag * Fz * Math.min(1, Math.abs(slipRatio) * 4);

      // ---- integrate wheel spin ----
      let net = driveTorque - Fx * R;
      if (brakeTorque > 0) {
        const dir = w.omega === 0 ? (vF >= 0 ? 1 : -1) : Math.sign(w.omega);
        net -= dir * brakeTorque;
      }
      const nextOmega = w.omega + (net / spec.wheelInertia) * dt;
      if (brakeTorque > 0 && w.omega !== 0 && Math.sign(nextOmega) !== Math.sign(w.omega)) {
        w.omega = 0; // lock-up
      } else {
        w.omega = nextOmega;
      }
      w.spinAngle += w.omega * dt;

      // ---- apply to chassis ----
      this._f.copy(fwd).multiplyScalar(Fx).addScaledVector(this._contactRight, Fy);
      body.addForceAtPoint(this._f, w.contactPoint);

      // Skid metric: how far past the grip peak we are.
      const util = Math.hypot(Fx, Fy) / (D || 1);
      const beyond = Math.max(Math.abs(slipRatio) / (props.peakSlipRatio * 2.4) - 0.5, 0);
      w.skid = clamp(Math.max(util - 0.72, beyond) * 1.6, 0, 1);
      const tarmac = w.surface === 'asphalt' || w.surface === 'wetAsphalt';
      w.dust = tarmac
        ? w.skid
        : clamp(Math.max(beyond, Math.abs(slipRatio) * 0.7) * 1.4, 0, 1) * (w.isFront ? 0.75 : 1);
    }
  }

  /** Grip lost to structural damage — a crashed car is harder to drive. */
  private gripModifier(): number {
    return 1 - 0.28 * this.damage;
  }

  private applyAntiRoll(rate: number, a: number, b: number, down: Vector3): void {
    if (rate <= 0) return;
    const wa = this.wheels[a];
    const wb = this.wheels[b];
    if (!wa.contact && !wb.contact) return;
    const delta = wa.compression - wb.compression;
    const f = clamp(delta * rate, -this.spec.mass * 4, this.spec.mass * 4);
    // Reduce the upward force on the more-compressed corner so it extends,
    // and increase it on the other so it compresses: the bar resists roll.
    this._f.copy(down).multiplyScalar(-f);
    this.body.addForceAtPoint(this._f, this._hpWorld[a]);
    this._f.copy(down).multiplyScalar(f);
    this.body.addForceAtPoint(this._f, this._hpWorld[b]);
  }

  /** Torque delivered to one wheel this step, Nm. */
  private driveTorqueFor(w: Wheel): number {
    if (!w.driven) return 0;
    const spec = this.spec;
    const thr = this.input.throttle;

    if (this.gear === 0) return 0;

    if (thr <= 0) {
      // Engine braking when off throttle.
      const eb = (this.rpm / spec.redlineRpm) * 16;
      const dir = w.omega === 0 ? 0 : Math.sign(w.omega);
      return -dir * eb;
    }

    const damageScale = 1 - this.damage * spec.damageResist;
    const reverse = this.gear === -1;
    const ratio = reverse
      ? -spec.reverseRatio
      : spec.gears[this.gear - 1] * spec.finalDrive;
    const t =
      torqueAt(spec, this.rpm) * thr * damageScale * ratio * (reverse ? 0.75 : 1);

    const axleKey = w.isFront ? 0 : 1;
    const axleWheels = axleKey === 0 ? this.drivenFront : this.drivenRear;
    if (axleWheels.length === 0) return 0;

    let torque = t * this.axleDriveShare[axleKey] * (1 / axleWheels.length);

    // Limited-slip differential sends torque toward the slower wheel.
    if (axleWheels.length === 2 && spec.diffLock > 0) {
      const other = axleWheels[0] === w ? axleWheels[1] : axleWheels[0];
      const bias = clamp((w.omega - other.omega) * spec.diffLock * 1.6, -0.6, 0.6);
      torque -= torque * bias * 0.9;
    }
    return torque;
  }

  private brakeTorqueFor(w: Wheel): number {
    const spec = this.spec;
    let t = 0;
    if (this.input.brake > 0) {
      const bias = w.isFront ? spec.brakeBias : 1 - spec.brakeBias;
      t += spec.brakeTorque * this.input.brake * bias;
    }
    if (this.input.handbrake && !w.isFront) t += spec.handbrakeTorque;
    return t;
  }
}

const SURFACE_VOTE_ORDER: SurfaceId[] = [
  'asphalt',
  'wetAsphalt',
  'gravel',
  'mud',
  'snow',
  'ice',
  'grass',
];
