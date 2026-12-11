import type { DriverInput } from '../physics/vehicle';

export type CameraMode = 'chase' | 'wide' | 'hood' | 'bumper';

export const CAMERA_MODES: CameraMode[] = ['chase', 'wide', 'hood', 'bumper'];

export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  wide: 'Rally Wide',
  hood: 'Bonnet',
  bumper: 'Bumper',
};

/**
 * Keyboard state sampled once per frame.
 *
 * Steering is deliberately left as a -1/0/+1 target: the vehicle already
 * rate-limits steering lock towards the target, which is what gives a
 * physical steering wheel feel instead of an instant snap.
 */
export class Input {
  private readonly down = new Set<string>();
  private edgeShiftUp = false;
  private edgeShiftDown = false;
  private edgeRecover = false;
  private edgeCamera = false;

  /** Set when the player first interacts — used to resume the audio context. */
  interacted = false;

  constructor(target: Window = window) {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
    // Any pointer press counts as an interaction for autoplay policies.
    target.addEventListener('pointerdown', this.onPointer, { passive: true });
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    const code = e.code;
    this.down.add(code);
    this.interacted = true;
    if (code === 'KeyE' || code === 'ShiftRight') this.edgeShiftUp = true;
    if (code === 'KeyQ') this.edgeShiftDown = true;
    if (code === 'KeyR') this.edgeRecover = true;
    if (code === 'KeyC') this.edgeCamera = true;
    // Stop the page scrolling on space / arrows while driving.
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.down.clear();
  };

  private readonly onPointer = (): void => {
    this.interacted = true;
  };

  private held(...codes: string[]): boolean {
    for (const c of codes) if (this.down.has(c)) return true;
    return false;
  }

  /** Read the driving controls. Call once per physics tick. */
  sample(): DriverInput {
    const throttle = this.held('KeyW', 'ArrowUp') ? 1 : 0;
    const brake = this.held('KeyS', 'ArrowDown') ? 1 : 0;
    let steer = 0;
    if (this.held('KeyA', 'ArrowLeft')) steer -= 1;
    if (this.held('KeyD', 'ArrowRight')) steer += 1;
    return {
      throttle,
      brake,
      steer,
      handbrake: this.held('Space'),
      shiftUp: false,
      shiftDown: false,
    };
  }

  /** Edge-triggered actions; consumed on read. */
  takeShiftUp(): boolean {
    const v = this.edgeShiftUp;
    this.edgeShiftUp = false;
    return v;
  }

  takeShiftDown(): boolean {
    const v = this.edgeShiftDown;
    this.edgeShiftDown = false;
    return v;
  }

  takeRecover(): boolean {
    const v = this.edgeRecover;
    this.edgeRecover = false;
    return v;
  }

  takeCamera(): boolean {
    const v = this.edgeCamera;
    this.edgeCamera = false;
    return v;
  }
}
