import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from 'three';
import { clamp, fbm, ridged, smoothstep } from '../core/noise';
import { SURFACES, type SurfaceId } from './surfaces';
import { TrackSpline, type ControlPoint, type FrameSample } from './spline';

export interface TerrainConfig {
  /** Large-scale hill height in metres. */
  amplitude: number;
  /** Spatial frequency of the large hills (cycles per metre). */
  frequency: number;
  /** Small bump detail in metres. */
  detail: number;
  /** Use ridged noise for sharper mountain crests. */
  ridge: boolean;
  /** Height above which ground turns to bare rock. */
  rockLine: number;
  /** Height above which ground turns to snow. */
  snowLine: number;
}

export interface TrackEnv {
  id: string;
  name: string;
  location: string;
  /** Surface used off the road surface. */
  offroad: SurfaceId;
  terrain: TerrainConfig;
  /** Base ground colour (grass / dirt / sand). */
  groundTint: [number, number, number];
  fogColor: number;
  fogDensity: number;
  skyTop: number;
  skyBottom: number;
  sunColor: number;
  sunIntensity: number;
  /** Sun elevation in degrees. */
  sunElevation: number;
  sunAzimuth: number;
  ambientColor: number;
  ambientIntensity: number;
  vegetation: {
    kind: 'pine' | 'palm' | 'birch' | 'none';
    density: number;
    rockDensity: number;
  };
  /** Ambient weather particles. */
  weather: 'none' | 'rain' | 'snow' | 'dust';
}

export interface GroundHit {
  height: number;
  normal: Vector3;
  surface: SurfaceId;
  onRoad: boolean;
  /** Signed lateral offset from the centreline (metres). */
  lateral: number;
  /** Distance from the centreline (metres). */
  distance: number;
  /** Arc length along the centreline. */
  progress: number;
}

export interface Checkpoint {
  index: number;
  arc: number;
  pos: Vector3;
  width: number;
}

export class Track {
  readonly spline: TrackSpline;
  readonly env: TrackEnv;
  readonly closed: boolean;

  readonly checkpoints: Checkpoint[] = [];
  /** Dense centreline samples for the minimap, as [x, z] pairs. */
  minimap: Float32Array = new Float32Array(0);

  private readonly bbox = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };

  constructor(control: ControlPoint[], env: TrackEnv, closed = true) {
    this.spline = new TrackSpline(control, closed, 20);
    this.env = env;
    this.closed = closed;
    this.frameCache = this.spline.newFrame();

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of control) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    const pad = 160;
    this.bbox = {
      minX: minX - pad,
      maxX: maxX + pad,
      minZ: minZ - pad,
      maxZ: maxZ + pad,
    };

    this.buildCheckpoints();
    this.buildMinimap();
  }

  // ------------------------------------------------------------------
  // Checkpoints & grid
  // ------------------------------------------------------------------

  private buildCheckpoints(): void {
    const spacing = 140;
    const count = Math.max(6, Math.round(this.spline.length / spacing));
    const f = this.spline.newFrame();
    for (let i = 0; i < count; i++) {
      const arc = (i / count) * this.spline.length;
      this.spline.frameAt(arc, f);
      this.checkpoints.push({
        index: i,
        arc,
        pos: f.pos.clone(),
        width: f.width + 6,
      });
    }
  }

  private buildMinimap(): void {
    const step = 6;
    const n = Math.max(2, Math.floor(this.spline.length / step));
    this.minimap = new Float32Array(n * 2);
    const p = new Vector3();
    for (let i = 0; i < n; i++) {
      this.spline.pointAt((i / n) * this.spline.length, p);
      this.minimap[i * 2] = p.x;
      this.minimap[i * 2 + 1] = p.z;
    }
  }

  /**
   * Grid slots behind the start line, staggered two-wide like a rallycross
   * grid. Slot 0 is on pole.
   */
  startGrid(count: number): { pos: Vector3; yaw: number }[] {
    const slots: { pos: Vector3; yaw: number }[] = [];
    const f = this.spline.newFrame();
    const L = this.spline.length;
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / 2);
      const side = i % 2 === 0 ? -1 : 1;
      const arc = this.spline.wrapArc(-10 - row * 8.5);
      this.spline.frameAt(arc, f);
      const lateral = side * Math.min(2.4, f.width * 0.42);
      const pos = f.pos.clone().addScaledVector(f.side, lateral);
      slots.push({
        pos,
        yaw: Math.atan2(f.tangent.x, f.tangent.z),
      });
      void L;
    }
    return slots;
  }

  // ------------------------------------------------------------------
  // Ground query — the single source of truth for physics and AI
  // ------------------------------------------------------------------

  private terrainOffset(x: number, z: number): number {
    const t = this.env.terrain;
    const base = t.ridge
      ? (ridged(x * t.frequency, z * t.frequency, 4) - 0.45) * t.amplitude
      : fbm(x * t.frequency, z * t.frequency, 4) * t.amplitude;
    const detail = fbm(x * t.frequency * 5.3 + 91.7, z * t.frequency * 5.3 - 43.1, 3) * t.detail;
    return base + detail;
  }

  /**
   * Terrain height away from the road, relative to the road edge.
   * Starts at exactly zero on the road edge so the ground is continuous
   * with the road surface, then grows with distance.
   */
  private offroadHeight(x: number, z: number, edgeY: number, over: number): number {
    const falloff = smoothstep(0, 30, over);
    // Shallow drainage ditch right at the verge, then rolling ground.
    const verge = -0.22 * Math.min(over, 3);
    return edgeY + verge + this.terrainOffset(x, z) * falloff;
  }

  /** Core height function. Continuous everywhere, including road/verge seam. */
  heightAt(x: number, z: number, hint = -1): number {
    const idx = this.spline.nearestIndex(x, z, hint);
    const arc = this.spline.arcAt(idx);
    const f = this.frameCache;
    this.spline.frameAt(arc, f);

    const dx = x - f.pos.x;
    const dz = z - f.pos.z;
    // Lateral offset measured perpendicular to the (flat) tangent.
    const lateral = dx * f.side.x + dz * f.side.z;
    const over = Math.abs(lateral) - f.width;

    if (over <= 0) {
      // On the road: use the banked road plane exactly.
      return f.pos.y + f.side.y * lateral;
    }
    // Road edge height (bank stops at the edge).
    const edgeLateral = Math.sign(lateral) * f.width;
    const edgeY = f.pos.y + f.side.y * edgeLateral;
    return this.offroadHeight(x, z, edgeY, over);
  }

  private readonly frameCache: FrameSample;
  private readonly _hit: GroundHit = {
    height: 0,
    normal: new Vector3(0, 1, 0),
    surface: 'gravel',
    onRoad: false,
    lateral: 0,
    distance: 0,
    progress: 0,
  };

  /**
   * Ground sample at a world position: height, surface normal, surface type
   * and where we are relative to the centreline.
   *
   * `hint` is the dense index from the previous query for the same body —
   * wheels on one car are always near each other, so this turns the spatial
   * search into a short local scan.
   */
  ground(x: number, z: number, hint = -1): GroundHit {
    const idx = this.spline.nearestIndex(x, z, hint);
    const arc = this.spline.arcAt(idx);
    const f = this.frameCache;
    this.spline.frameAt(arc, f);

    const dx = x - f.pos.x;
    const dz = z - f.pos.z;
    const lateral = dx * f.side.x + dz * f.side.z;
    const distance = Math.abs(lateral);
    const over = distance - f.width;
    const onRoad = over <= 0;

    const h = this.heightAt(x, z, idx);

    // Forward-difference normal — one shared height function keeps the road,
    // verge and terrain normals continuous across their boundaries.
    const d = 1.4;
    const hx = this.heightAt(x + d, z, idx);
    const hz = this.heightAt(x, z + d, idx);
    const nx = -(hx - h) / d;
    const nz = -(hz - h) / d;

    const hit = this._hit;
    hit.height = h;
    hit.normal.set(nx, 1, nz).normalize();
    hit.onRoad = onRoad;
    hit.lateral = lateral;
    hit.distance = distance;
    hit.progress = arc;
    hit.surface = onRoad ? f.surface : this.env.offroad;
    return hit;
  }

  /** Convenience for the AI: surface grip at an arc position. */
  gripAt(arc: number, lateral: number): number {
    const f = this.frameCache;
    this.spline.frameAt(this.spline.wrapArc(arc), f);
    const onRoad = Math.abs(lateral) <= f.width;
    return SURFACES[onRoad ? f.surface : this.env.offroad].grip;
  }

  // ------------------------------------------------------------------
  // Geometry
  // ------------------------------------------------------------------

  /**
   * Road ribbon with gravel/grass verges. Vertex colours carry the surface
   * tint so the same data drives both the visuals and the physics grip.
   */
  buildRoadGeometry(): BufferGeometry {
    const sp = this.spline;
    const n = sp.sampleCount;
    const shoulder = 3.0;
    // 6 lateral rails: outer-left, left-kerb, centre-left, centre-right, right-kerb, outer-right
    const rails = [-1, -0.999, 0, 0.999, 1, 1.0001];
    const lateralK = [-(1 + shoulder / 6), -1, 0, 1, 1 + shoulder / 6, 1 + shoulder / 6 + 0.0001];

    const vertCount = n * rails.length;
    const pos = new Float32Array(vertCount * 3);
    const uv = new Float32Array(vertCount * 2);
    const col = new Float32Array(vertCount * 3);

    const f = sp.newFrame();
    const tmp = new Vector3();
    const c = new Color();

    for (let i = 0; i < n; i++) {
      const arc = sp.arcAt(i);
      sp.frameAt(arc, f);
      const w = f.width;

      for (let r = 0; r < rails.length; r++) {
        const k = lateralK[r];
        const lat = k * w;
        // Crown the road slightly so water runs off the centre.
        const crown = r >= 2 && r <= 3 ? 0.06 * (1 - Math.abs(k)) : 0;
        tmp.copy(f.pos).addScaledVector(f.side, lat);
        const vi = i * rails.length + r;
        pos[vi * 3] = tmp.x;
        pos[vi * 3 + 1] = tmp.y + crown;
        pos[vi * 3 + 2] = tmp.z;

        uv[vi * 2] = (r / (rails.length - 1)) * 3;
        uv[vi * 2 + 1] = arc / 9;

        const onRoad = Math.abs(k) <= 1;
        const props = SURFACES[onRoad ? f.surface : this.env.offroad];
        if (onRoad) {
          c.setRGB(props.tint[0], props.tint[1], props.tint[2]);
        } else {
          // Verge blends road tint into the surrounding ground colour.
          const g = this.env.groundTint;
          const t = clamp((Math.abs(k) - 1) * 1.6, 0, 1);
          c.setRGB(
            props.tint[0] + (g[0] - props.tint[0]) * t,
            props.tint[1] + (g[1] - props.tint[1]) * t,
            props.tint[2] + (g[2] - props.tint[2]) * t,
          );
        }
        col[vi * 3] = c.r;
        col[vi * 3 + 1] = c.g;
        col[vi * 3 + 2] = c.b;
      }
    }

    const quads = (n - 1) * (rails.length - 1);
    const idx = new Uint32Array(quads * 6);
    let p = 0;
    for (let i = 0; i < n - 1; i++) {
      for (let r = 0; r < rails.length - 1; r++) {
        const a = i * rails.length + r;
        const b = a + rails.length;
        idx[p++] = a;
        idx[p++] = b;
        idx[p++] = a + 1;
        idx[p++] = a + 1;
        idx[p++] = b;
        idx[p++] = b + 1;
      }
    }

    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    geo.setAttribute('color', new BufferAttribute(col, 3));
    geo.setIndex(new BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Terrain grid covering the track bounding box. Resolution adapts to the
   * track size so a small circuit does not pay for a huge mesh.
   */
  buildTerrainGeometry(): BufferGeometry {
    const { minX, maxX, minZ, maxZ } = this.bbox;
    const w = maxX - minX;
    const d = maxZ - minZ;
    const targetCells = 190;
    const res = Math.max(6, Math.min(26, Math.round(Math.max(w, d) / targetCells)));
    const nx = Math.max(8, Math.round(w / res));
    const nz = Math.max(8, Math.round(d / res));

    const vertCount = (nx + 1) * (nz + 1);
    const pos = new Float32Array(vertCount * 3);
    const col = new Float32Array(vertCount * 3);
    const uv = new Float32Array(vertCount * 2);

    const t = this.env.terrain;
    const base = this.env.groundTint;

    let vi = 0;
    for (let iz = 0; iz <= nz; iz++) {
      const z = minZ + (iz / nz) * d;
      for (let ix = 0; ix <= nx; ix++) {
        const x = minX + (ix / nx) * w;
        const y = this.heightAt(x, z);

        pos[vi * 3] = x;
        pos[vi * 3 + 1] = y;
        pos[vi * 3 + 2] = z;
        uv[vi * 2] = x * 0.08;
        uv[vi * 2 + 1] = z * 0.08;

        // Slope from a second sample — cheap and good enough for biome blend.
        const hx = this.heightAt(x + 2, z);
        const slope = clamp(Math.abs(hx - y) / 2, 0, 1);

        let r = base[0];
        let g = base[1];
        let b = base[2];

        // Rock on steep faces.
        const rock = smoothstep(0.35, 0.7, slope);
        r += (0.34 - r) * rock;
        g += (0.31 - g) * rock;
        b += (0.28 - b) * rock;

        // Bare rock above the rock line, snow above the snow line.
        const alpine = smoothstep(t.rockLine - 12, t.rockLine + 6, y);
        r += (0.38 - r) * alpine;
        g += (0.35 - g) * alpine;
        b += (0.33 - b) * alpine;

        const snowy = smoothstep(t.snowLine - 14, t.snowLine + 10, y) * (1 - rock * 0.75);
        r += (0.9 - r) * snowy;
        g += (0.93 - g) * snowy;
        b += (0.97 - b) * snowy;

        // Slight large-scale variation so flat ground is not uniform.
        const v = 0.88 + fbm(x * 0.013 + 7.3, z * 0.013 - 2.1, 2) * 0.24;
        col[vi * 3] = clamp(r * v, 0, 1);
        col[vi * 3 + 1] = clamp(g * v, 0, 1);
        col[vi * 3 + 2] = clamp(b * v, 0, 1);
        vi++;
      }
    }

    const idx = new Uint32Array(nx * nz * 6);
    let p = 0;
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * (nx + 1) + ix;
        const b = a + nx + 1;
        idx[p++] = a;
        idx[p++] = b;
        idx[p++] = a + 1;
        idx[p++] = a + 1;
        idx[p++] = b;
        idx[p++] = b + 1;
      }
    }

    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    geo.setAttribute('color', new BufferAttribute(col, 3));
    geo.setIndex(new BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    return geo;
  }

  buildRoadMesh(): Mesh {
    const mat = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
      side: DoubleSide,
    });
    const mesh = new Mesh(this.buildRoadGeometry(), mat);
    mesh.receiveShadow = true;
    mesh.name = 'road';
    return mesh;
  }

  buildTerrainMesh(): Mesh {
    const mat = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 1.0,
      metalness: 0.0,
    });
    const mesh = new Mesh(this.buildTerrainGeometry(), mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    return mesh;
  }

  get bounds() {
    return this.bbox;
  }
}
