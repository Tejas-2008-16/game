import { Vector3 } from 'three';
import type { SurfaceId } from './surfaces';

/** A hand-authored track control point. The spline is built from these. */
export interface ControlPoint {
  x: number;
  y: number;
  z: number;
  /** Road half-width in metres. */
  width: number;
  /** Road banking in radians (positive lifts the outside of the corner). */
  bank: number;
  surface: SurfaceId;
}

export interface FrameSample {
  pos: Vector3;
  /** Unit tangent pointing along increasing arc length. */
  tangent: Vector3;
  /** Unit vector pointing to the driver's right, laid flat in the road plane. */
  side: Vector3;
  /** Unit surface normal after banking. */
  normal: Vector3;
  width: number;
  bank: number;
  surface: SurfaceId;
  /** 0..1 progress around the circuit. */
  t: number;
}

const UP = new Vector3(0, 1, 0);

/**
 * Arc-length parameterised Catmull-Rom spline.
 *
 * Everything downstream (road mesh, AI racing line, checkpoints, minimap,
 * surface queries) reads from this one structure, so editing the control
 * points updates all of them together.
 */
export class TrackSpline {
  readonly closed: boolean;
  readonly control: ControlPoint[];

  /** Dense resampled centreline. */
  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly pz: Float32Array;
  private readonly widths: Float32Array;
  private readonly banks: Float32Array;
  private readonly surfaces: SurfaceId[];
  /** Cumulative arc length at each dense sample. */
  private readonly cum: Float64Array;

  readonly sampleCount: number;
  readonly length: number;

  /** Spatial hash: cell (ix,iz) -> dense index range, for nearest-centreline queries. */
  private readonly cell = 12;
  private readonly grid = new Map<number, [number, number]>();

  constructor(control: ControlPoint[], closed = true, perSegment = 20) {
    if (control.length < 4) throw new Error('Track needs at least 4 control points');
    this.control = control;
    this.closed = closed;

    // ---- resample every control segment with Catmull-Rom ----
    const raw: { p: Vector3; width: number; bank: number; surface: SurfaceId }[] = [];
    const n = control.length;
    const segCount = closed ? n : n - 1;

    const at = (i: number) => control[((i % n) + n) % n];

    for (let i = 0; i < segCount; i++) {
      const p0 = at(i - 1);
      const p1 = at(i);
      const p2 = at(i + 1);
      const p3 = at(i + 2);

      // Do not emit the duplicated last sample on a closed loop.
      const last = closed ? perSegment - 1 : perSegment;
      for (let j = 0; j <= last; j++) {
        const t = j / perSegment;
        const t2 = t * t;
        const t3 = t2 * t;
        const cr = (a: number, b: number, c: number, d: number) =>
          0.5 *
          (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);

        raw.push({
          p: new Vector3(cr(p0.x, p1.x, p2.x, p3.x), cr(p0.y, p1.y, p2.y, p3.y), cr(p0.z, p1.z, p2.z, p3.z)),
          width: cr(p0.width, p1.width, p2.width, p3.width),
          bank: cr(p0.bank, p1.bank, p2.bank, p3.bank),
          surface: t < 0.5 ? p1.surface : p2.surface,
        });
      }
    }

    const m = raw.length;
    this.sampleCount = m;
    this.px = new Float32Array(m);
    this.py = new Float32Array(m);
    this.pz = new Float32Array(m);
    this.widths = new Float32Array(m);
    this.banks = new Float32Array(m);
    this.surfaces = new Array(m);
    this.cum = new Float64Array(m + 1);

    for (let i = 0; i < m; i++) {
      this.px[i] = raw[i].p.x;
      this.py[i] = raw[i].p.y;
      this.pz[i] = raw[i].p.z;
      this.widths[i] = raw[i].width;
      this.banks[i] = raw[i].bank;
      this.surfaces[i] = raw[i].surface;
      if (i > 0) {
        const dx = this.px[i] - this.px[i - 1];
        const dy = this.py[i] - this.py[i - 1];
        const dz = this.pz[i] - this.pz[i - 1];
        this.cum[i] = this.cum[i - 1] + Math.hypot(dx, dy, dz);
      }
    }

    // Closing segment for a loop.
    if (closed) {
      const dx = this.px[0] - this.px[m - 1];
      const dy = this.py[0] - this.py[m - 1];
      const dz = this.pz[0] - this.pz[m - 1];
      this.cum[m] = this.cum[m - 1] + Math.hypot(dx, dy, dz);
    } else {
      this.cum[m] = this.cum[m - 1];
    }
    this.length = this.cum[m];

    this.buildGrid();
  }

  // ------------------------------------------------------------------
  // Spatial index
  // ------------------------------------------------------------------

  private key(ix: number, iz: number): number {
    // Offset into positive range; tracks are a few km across.
    return (ix + 4096) * 8192 + (iz + 4096);
  }

  private buildGrid(): void {
    const m = this.sampleCount;
    for (let i = 0; i < m; i++) {
      const ix = Math.floor(this.px[i] / this.cell);
      const iz = Math.floor(this.pz[i] / this.cell);
      const k = this.key(ix, iz);
      const e = this.grid.get(k);
      if (!e) this.grid.set(k, [i, i]);
      else e[1] = i;
    }
    // Ranges are only correct if consecutive samples share a cell, which a
    // dense resample guarantees for our track widths. Guard anyway by
    // widening ranges that got split across cells.
    for (let i = 1; i < m; i++) {
      const ix = Math.floor(this.px[i] / this.cell);
      const iz = Math.floor(this.pz[i] / this.cell);
      const k = this.key(ix, iz);
      const e = this.grid.get(k)!;
      if (i > e[1]) e[1] = i;
      if (i < e[0]) e[0] = i;
    }
  }

  /**
   * Nearest dense sample index to a world XZ position.
   * Searches the containing cell and its 8 neighbours.
   */
  nearestIndex(x: number, z: number, hint = -1): number {
    // Fast path: a hint from the previous query is almost always adjacent.
    if (hint >= 0 && hint < this.sampleCount) {
      let best = hint;
      let bestD = Infinity;
      for (let i = hint - 24; i <= hint + 24; i++) {
        const j = this.wrap(i);
        const d = (this.px[j] - x) ** 2 + (this.pz[j] - z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = j;
        }
      }
      const bx = this.px[best] - x;
      const bz = this.pz[best] - z;
      if (bx * bx + bz * bz < (this.cell * 1.5) ** 2) return best;
    }

    const ix = Math.floor(x / this.cell);
    const iz = Math.floor(z / this.cell);
    let best = 0;
    let bestD = Infinity;
    let found = false;

    for (let r = 0; r <= 6 && !found; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (r > 0 && Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const e = this.grid.get(this.key(ix + dx, iz + dz));
          if (!e) continue;
          found = true;
          for (let i = e[0]; i <= e[1]; i++) {
            const d = (this.px[i] - x) ** 2 + (this.pz[i] - z) ** 2;
            if (d < bestD) {
              bestD = d;
              best = i;
            }
          }
        }
      }
    }
    return best;
  }

  private wrap(i: number): number {
    const m = this.sampleCount;
    if (this.closed) return ((i % m) + m) % m;
    return Math.max(0, Math.min(m - 1, i));
  }

  /** Arc length at a dense index. */
  arcAt(index: number): number {
    return this.cum[Math.max(0, Math.min(this.sampleCount, index))];
  }

  /** Wrap an arc length into the circuit (identity for open stages). */
  wrapArc(s: number): number {
    if (!this.closed) return Math.max(0, Math.min(this.length, s));
    const L = this.length;
    return ((s % L) + L) % L;
  }

  /** Dense index nearest to an arc length. */
  indexAtArc(s: number): number {
    const t = this.wrapArc(s);
    let lo = 0;
    let hi = this.sampleCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // ------------------------------------------------------------------
  // Sampling
  // ------------------------------------------------------------------

  private readonly _a = new Vector3();

  /** Interpolated centreline point at arc length `s`. */
  pointAt(s: number, out = new Vector3()): Vector3 {
    const i = this.indexAtArc(s);
    const j = this.closed ? (i + 1) % this.sampleCount : Math.min(i + 1, this.sampleCount - 1);
    const s0 = this.cum[i];
    const s1 = this.cum[j] > s0 ? this.cum[j] : this.length;
    const f = s1 > s0 ? (this.wrapArc(s) - s0) / (s1 - s0) : 0;
    return out.set(
      this.px[i] + (this.px[j] - this.px[i]) * f,
      this.py[i] + (this.py[j] - this.py[i]) * f,
      this.pz[i] + (this.pz[j] - this.pz[i]) * f,
    );
  }

  /** Unit tangent at arc length `s`. */
  tangentAt(s: number, out = new Vector3()): Vector3 {
    const i = this.indexAtArc(s);
    const j = this.closed ? (i + 1) % this.sampleCount : Math.min(i + 1, this.sampleCount - 1);
    const k = this.closed ? (i - 1 + this.sampleCount) % this.sampleCount : Math.max(i - 1, 0);
    out.set(this.px[j] - this.px[k], this.py[j] - this.py[k], this.pz[j] - this.pz[k]);
    if (out.lengthSq() < 1e-9) out.set(0, 0, 1);
    return out.normalize();
  }

  scalarAt(s: number, arr: Float32Array): number {
    const i = this.indexAtArc(s);
    const j = this.closed ? (i + 1) % this.sampleCount : Math.min(i + 1, this.sampleCount - 1);
    const s0 = this.cum[i];
    const s1 = this.cum[j] > s0 ? this.cum[j] : this.length;
    const f = s1 > s0 ? (this.wrapArc(s) - s0) / (s1 - s0) : 0;
    return arr[i] + (arr[j] - arr[i]) * f;
  }

  surfaceAt(s: number): SurfaceId {
    return this.surfaces[this.indexAtArc(s)];
  }

  /**
   * Full frame at arc length `s`: position, tangent, right-hand side vector,
   * banked surface normal, width and surface.
   */
  frameAt(s: number, out: FrameSample): FrameSample {
    const ss = this.wrapArc(s);
    this.pointAt(ss, out.pos);
    this.tangentAt(ss, out.tangent);

    // Side vector laid flat, then tilted by the bank angle about the tangent.
    out.side.crossVectors(UP, out.tangent);
    if (out.side.lengthSq() < 1e-8) out.side.set(1, 0, 0);
    out.side.normalize();

    out.width = this.scalarAt(ss, this.widths);
    out.bank = this.scalarAt(ss, this.banks);
    out.surface = this.surfaceAt(ss);
    out.t = this.length > 0 ? ss / this.length : 0;

    // Bank: rotate up and side about the tangent by the bank angle.
    const cb = Math.cos(out.bank);
    const sb = Math.sin(out.bank);
    const dot = out.tangent.dot(UP);
    const cr = this._a.crossVectors(out.tangent, UP);
    out.normal
      .copy(UP)
      .multiplyScalar(cb)
      .addScaledVector(cr, sb)
      .addScaledVector(out.tangent, dot * (1 - cb))
      .normalize();

    // Recompute side so it stays orthogonal to the banked normal.
    out.side.crossVectors(out.normal, out.tangent).normalize();
    return out;
  }

  /** World position of a point on the road surface at arc `s` and lateral offset. */
  roadPoint(s: number, lateral: number, out = new Vector3()): Vector3 {
    const f = this._frame || (this._frame = this.newFrame());
    this.frameAt(s, f);
    return out.copy(f.pos).addScaledVector(f.side, lateral);
  }

  private _frame: FrameSample | null = null;

  newFrame(): FrameSample {
    return {
      pos: new Vector3(),
      tangent: new Vector3(),
      side: new Vector3(),
      normal: new Vector3(),
      width: 0,
      bank: 0,
      surface: 'gravel',
      t: 0,
    };
  }

  /** Progress (arc length) of the nearest centreline point to a world position. */
  progressAt(x: number, z: number, hint = -1): number {
    return this.arcAt(this.nearestIndex(x, z, hint));
  }
}
