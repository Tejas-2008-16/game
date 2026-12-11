import { Matrix4, Quaternion, Vector3 } from 'three';

const _m4 = new Matrix4();
const _r = new Vector3();

/**
 * Minimal rigid body: forces/torques accumulated over a step, then one
 * semi-implicit Euler integration.
 *
 * Deliberately not a general physics engine — the vehicle model needs a
 * chassis with an inertia tensor and nothing else, and owning the integrator
 * keeps the simulation on a fixed timestep with no hidden state.
 */
export class RigidBody {
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  readonly velocity = new Vector3();
  readonly angularVelocity = new Vector3();

  readonly force = new Vector3();
  readonly torque = new Vector3();

  mass: number;
  invMass: number;
  /** Principal moments of inertia, local space, as 1/I. */
  readonly invInertiaLocal = new Vector3();
  /** World-space inverse inertia tensor, row-major 3x3. */
  readonly invInertiaWorld = new Float32Array(9);

  /** Centre of mass offset from the origin in local space. */
  readonly com = new Vector3();

  /** Restitution used when this body hits something static. */
  restitution = 0.18;
  /** Friction used for sliding contacts (not tire forces). */
  friction = 0.35;

  constructor(mass: number, inertia: Vector3) {
    this.mass = mass;
    this.invMass = mass > 0 ? 1 / mass : 0;
    this.invInertiaLocal.set(1 / inertia.x, 1 / inertia.y, 1 / inertia.z);
  }

  clearForces(): void {
    this.force.set(0, 0, 0);
    this.torque.set(0, 0, 0);
  }

  addForce(f: Vector3): void {
    this.force.add(f);
  }

  /** Apply a world-space force at a world-space point. */
  addForceAtPoint(f: Vector3, worldPoint: Vector3): void {
    this.force.add(f);
    _r.copy(worldPoint).sub(this.position).cross(f);
    this.torque.add(_r);
  }

  addTorque(t: Vector3): void {
    this.torque.add(t);
  }

  /** Velocity of a world-space point attached to this body. */
  pointVelocity(worldPoint: Vector3, out = new Vector3()): Vector3 {
    _r.copy(worldPoint).sub(this.position);
    out.copy(this.angularVelocity).cross(_r).add(this.velocity);
    return out;
  }

  /** Recompute the world inverse inertia tensor from the current orientation. */
  updateInertiaWorld(): void {
    _m4.makeRotationFromQuaternion(this.quaternion);
    const te = _m4.elements;
    // Column-major three.js elements -> row-major rows of R.
    const r00 = te[0], r01 = te[4], r02 = te[8];
    const r10 = te[1], r11 = te[5], r12 = te[9];
    const r20 = te[2], r21 = te[6], r22 = te[10];
    const ix = this.invInertiaLocal.x;
    const iy = this.invInertiaLocal.y;
    const iz = this.invInertiaLocal.z;
    const m = this.invInertiaWorld;
    // M = R * diag(i) * R^T
    m[0] = r00 * ix * r00 + r01 * iy * r01 + r02 * iz * r02;
    m[1] = r00 * ix * r10 + r01 * iy * r11 + r02 * iz * r12;
    m[2] = r00 * ix * r20 + r01 * iy * r21 + r02 * iz * r22;
    m[3] = r10 * ix * r00 + r11 * iy * r01 + r12 * iz * r02;
    m[4] = r10 * ix * r10 + r11 * iy * r11 + r12 * iz * r12;
    m[5] = r10 * ix * r20 + r11 * iy * r21 + r12 * iz * r22;
    m[6] = r20 * ix * r00 + r21 * iy * r01 + r22 * iz * r02;
    m[7] = r20 * ix * r10 + r21 * iy * r11 + r22 * iz * r12;
    m[8] = r20 * ix * r20 + r21 * iy * r21 + r22 * iz * r22;
  }

  /** Multiply the world inverse inertia tensor by a vector. */
  applyInvInertia(v: Vector3, out = new Vector3()): Vector3 {
    const m = this.invInertiaWorld;
    return out.set(
      m[0] * v.x + m[1] * v.y + m[2] * v.z,
      m[3] * v.x + m[4] * v.y + m[5] * v.z,
      m[6] * v.x + m[7] * v.y + m[8] * v.z,
    );
  }

  integrate(dt: number): void {
    if (this.invMass === 0) return;

    // Linear
    _r.copy(this.force).multiplyScalar(this.invMass * dt);
    this.velocity.add(_r);
    this.position.addScaledVector(this.velocity, dt);

    // Angular
    this.applyInvInertia(this.torque, _r).multiplyScalar(dt);
    this.angularVelocity.add(_r);

    // Clamp angular velocity so a bad contact cannot spin the body to infinity.
    const w = this.angularVelocity.length();
    const maxW = 14;
    if (w > maxW) this.angularVelocity.multiplyScalar(maxW / w);

    // Orientation
    const wx = this.angularVelocity.x;
    const wy = this.angularVelocity.y;
    const wz = this.angularVelocity.z;
    const qx = this.quaternion.x;
    const qy = this.quaternion.y;
    const qz = this.quaternion.z;
    const qw = this.quaternion.w;
    const half = 0.5 * dt;
    this.quaternion.set(
      qx + (wx * qw + wy * qz - wz * qy) * half,
      qy + (-wx * qz + wy * qw + wz * qx) * half,
      qz + (wx * qy - wy * qx + wz * qw) * half,
      qw + (-wx * qx - wy * qy - wz * qz) * half,
    ).normalize();
  }

  reset(position: Vector3, yaw: number): void {
    this.position.copy(position);
    this.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), yaw);
    this.velocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);
    this.clearForces();
    this.updateInertiaWorld();
  }
}
