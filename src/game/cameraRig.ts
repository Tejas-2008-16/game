import { Vector3 } from 'three';
import type { PerspectiveCamera } from 'three';
import { clamp } from '../core/noise';
import type { Vehicle } from '../physics/vehicle';
import type { Track } from '../track/track';
import type { VehicleMeta } from '../vehicles/catalog';
import { CAMERA_MODES, type CameraMode } from './input';

/**
 * Four camera modes with frame-rate-independent follow.
 *
 * Chase modes smooth in world space with `1 - exp(-rate * dt)` so the lag is
 * identical at 30 and 144 FPS. First-person modes are rigidly attached to the
 * chassis and only smooth the look point, which keeps the bonnet from swaying
 * while still letting the view settle after a landing.
 */
export class CameraRig {
  mode: CameraMode = 'chase';

  private readonly smoothedPos = new Vector3();
  private readonly smoothedLook = new Vector3();
  private hasState = false;
  private currentFov = 62;

  private readonly desiredPos = new Vector3();
  private readonly desiredLook = new Vector3();
  private readonly fwd = new Vector3();
  private readonly up = new Vector3();

  constructor(
    private readonly offsets: Record<CameraMode, Vector3>,
    private readonly fovs: Record<CameraMode, number>,
  ) {}

  get firstPerson(): boolean {
    return this.mode === 'hood' || this.mode === 'bumper';
  }

  /** Advance to the next mode. Hard-cuts the smoothing so nothing slingshots. */
  cycle(): void {
    const i = CAMERA_MODES.indexOf(this.mode);
    this.mode = CAMERA_MODES[(i + 1) % CAMERA_MODES.length];
    this.hasState = false;
    this.currentFov = this.fovs[this.mode];
  }

  /** Reset smoothing after a recover or teleport. */
  snap(): void {
    this.hasState = false;
  }

  update(dt: number, vehicle: Vehicle, camera: PerspectiveCamera, track: Track): void {
    const firstPerson = this.firstPerson;
    const offset = this.offsets[this.mode];

    vehicle.forward(this.fwd);
    vehicle.up(this.up);

    this.desiredPos.copy(offset).applyQuaternion(vehicle.quaternion).add(vehicle.position);

    if (firstPerson) {
      // Aim well ahead so the view follows the road rather than the nose.
      this.desiredLook
        .copy(vehicle.position)
        .addScaledVector(this.fwd, 26)
        .addScaledVector(this.up, 1.2);
    } else {
      this.desiredLook
        .copy(vehicle.position)
        .addScaledVector(this.fwd, 7)
        .addScaledVector(this.up, 1.0);
    }

    if (!this.hasState) {
      this.smoothedPos.copy(this.desiredPos);
      this.smoothedLook.copy(this.desiredLook);
      this.hasState = true;
    } else {
      // First-person cameras track the chassis exactly; chase cameras lag
      // behind by a fixed amount of *time*, not a fixed fraction per frame.
      if (!firstPerson) {
        this.smoothedPos.lerp(this.desiredPos, 1 - Math.exp(-9 * dt));
      } else {
        this.smoothedPos.copy(this.desiredPos);
      }
      this.smoothedLook.lerp(this.desiredLook, 1 - Math.exp(-(firstPerson ? 25 : 13) * dt));
    }

    // Never let the camera sink into the terrain on a crest or in a ditch.
    const ground = track.heightAt(this.smoothedPos.x, this.smoothedPos.z);
    if (this.smoothedPos.y < ground + 0.55) this.smoothedPos.y = ground + 0.55;

    camera.position.copy(this.smoothedPos);
    camera.lookAt(this.smoothedLook);

    // Speed-reactive field of view: the world opens up as the car commits.
    const targetFov = this.fovs[this.mode] + clamp(vehicle.speed / 55, 0, 1) * 11;
    const k = 1 - Math.exp(-3 * dt);
    this.currentFov += (targetFov - this.currentFov) * k;
    if (Math.abs(camera.fov - this.currentFov) > 0.02) {
      camera.fov = this.currentFov;
      camera.updateProjectionMatrix();
    }
  }
}

export interface CameraSetup {
  offsets: Record<CameraMode, Vector3>;
  fovs: Record<CameraMode, number>;
}

export function buildCameraSetup(meta: VehicleMeta): CameraSetup {
  const halfL = meta.spec.dims.length / 2;
  const p = meta.profile;

  return {
    offsets: {
      chase: new Vector3(0, 2.15, -6.4),
      wide: new Vector3(0, 3.5, -9.6),
      hood: new Vector3(0, p.bonnetHeight + 0.09, p.cabinFront * halfL + 0.42),
      bumper: new Vector3(0, p.clearance + 0.16, halfL - 0.05),
    },
    fovs: {
      chase: 62,
      wide: 66,
      hood: 68,
      bumper: 73,
    },
  };
}
