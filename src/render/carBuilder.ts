import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
} from 'three';
import type { VehicleMeta } from '../vehicles/catalog';

/**
 * Procedural car builder.
 *
 * Every body is lofted from the vehicle's BodyProfile: a longitudinal set of
 * superellipse cross-sections whose width, top and bottom come from the
 * profile numbers. Two cars with different profiles therefore produce
 * genuinely different silhouettes rather than one mesh recoloured.
 *
 * The greenhouse is split into a second material group by classifying each
 * quad as bodywork or glass, so windows, pillars and roof come out of the
 * same single lofted surface.
 */

export interface WheelVis {
  /** Suspension travel — local -Y. */
  holder: Group;
  /** Steering — local Y. */
  steer: Group;
  /** Wheel rotation — local X. */
  spin: Group;
}

export interface CarRig {
  group: Group;
  wheels: WheelVis[];
  bodyMaterial: MeshStandardMaterial;
  accentMaterial: MeshStandardMaterial;
  glassMaterial: MeshStandardMaterial;
  headlightMaterial: MeshStandardMaterial;
  brakeMaterial: MeshStandardMaterial;
  dispose(): void;
}

const STATIONS = 64;
const RING = 28;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0 || 1e-6));
  return t * t * (3 - 2 * t);
}

export function buildCar(meta: VehicleMeta): CarRig {
  const { spec, profile } = meta;
  const halfL = spec.dims.length / 2;
  const halfW = spec.dims.width / 2;
  const clearance = profile.clearance;

  // ---- longitudinal bands, in normalised u (-1 rear .. +1 front) ----
  const rakeW = (Math.max(20, profile.windshieldRake) * Math.PI) / 180;
  const rakeR = (Math.max(20, profile.rearRake) * Math.PI) / 180;
  const span = Math.max(0.2, profile.cabinFront - profile.cabinRear);
  let dr = Math.max(
    1e-4,
    (profile.roofHeight - profile.bootHeight) / Math.tan(rakeR) / halfL,
  );
  let dw = Math.max(
    1e-4,
    (profile.roofHeight - profile.bonnetHeight) / Math.tan(rakeW) / halfL,
  );
  if (dr + dw > span * 0.85) {
    const k = (span * 0.85) / (dr + dw);
    dr *= k;
    dw *= k;
  }
  const rrEnd = profile.cabinRear + dr;
  const wsStart = profile.cabinFront - dw;
  const bPillar = (profile.cabinFront + profile.cabinRear) / 2;
  const pillar = 0.055;

  // ---- wheel arch cut-outs ----
  // The lower flank is pulled inboard around each wheel so the tyre sits in a
  // real well instead of intersecting the bodywork.
  const archInner = Math.max(0.2, spec.trackWidth / 2 - spec.wheelWidth / 2 - 0.03);
  const archCeiling = spec.wheelRadius * 2 + 0.05;
  const archSpan = spec.wheelRadius + 0.28;
  const archFade = 0.16;
  const wheelZ = spec.wheelbase / 2;
  const archYBlend = 0.16;

  const archAmount = (z: number): number => {
    let a = 0;
    a = Math.max(a, smoothstep(archSpan, archSpan - archFade, Math.abs(z - wheelZ)));
    a = Math.max(a, smoothstep(archSpan, archSpan - archFade, Math.abs(z + wheelZ)));
    return a;
  };

  const halfWidthAt = (u: number): number => {
    if (u <= profile.cabinRear) {
      return lerp(profile.widthTail, profile.widthCabin, smoothstep(-1, profile.cabinRear, u));
    }
    if (u >= profile.cabinFront) {
      return lerp(profile.widthCabin, profile.widthNose, smoothstep(profile.cabinFront, 1, u));
    }
    return profile.widthCabin;
  };

  const topAt = (u: number): number => {
    if (u <= profile.cabinRear) {
      return lerp(
        profile.bootHeight - profile.tailDrop,
        profile.bootHeight,
        smoothstep(-1, profile.cabinRear, u),
      );
    }
    if (u < rrEnd) {
      return lerp(profile.bootHeight, profile.roofHeight, (u - profile.cabinRear) / dr);
    }
    if (u <= wsStart) return profile.roofHeight;
    if (u <= profile.cabinFront) {
      return lerp(profile.roofHeight, profile.bonnetHeight, (u - wsStart) / dw);
    }
    return lerp(
      profile.bonnetHeight,
      profile.bonnetHeight - profile.noseDrop,
      smoothstep(profile.cabinFront, 1, u),
    );
  };

  const isGlass = (u: number, y: number, x: number, wStation: number): boolean => {
    if (u < profile.cabinRear || u > profile.cabinFront) return false;
    if (Math.abs(u - profile.cabinRear) < pillar) return false;
    if (Math.abs(u - profile.cabinFront) < pillar) return false;
    if (Math.abs(u - bPillar) < pillar) return false;
    if (u <= rrEnd) return y > profile.bootHeight - 0.05;
    if (u >= wsStart) return y > profile.bonnetHeight - 0.05;
    return (
      y > profile.beltHeight &&
      y < profile.roofHeight - 0.05 &&
      Math.abs(x) > wStation * 0.3
    );
  };

  // ---- loft ----
  const boxiness = 2.2 + profile.boxy * 5.5;
  const exponent = 2 / boxiness;
  const vertCount = (STATIONS + 1) * RING + 2;
  const rearC = (STATIONS + 1) * RING;
  const frontC = rearC + 1;

  const pos = new Float32Array(vertCount * 3);
  const glassFlag = new Uint8Array((STATIONS + 1) * RING);

  const tops = new Float32Array(STATIONS + 1);
  const widths = new Float32Array(STATIONS + 1);
  for (let i = 0; i <= STATIONS; i++) {
    const u = -1 + (2 * i) / STATIONS;
    tops[i] = topAt(u);
    widths[i] = halfWidthAt(u) * halfW;
  }

  for (let i = 0; i <= STATIONS; i++) {
    const u = -1 + (2 * i) / STATIONS;
    const z = u * halfL;
    const top = tops[i];
    const yc = (top + clearance) / 2;
    const h = (top - clearance) / 2;
    const wStation = widths[i];
    const aAmt = archAmount(z);

    for (let r = 0; r < RING; r++) {
      const a = -Math.PI / 2 + (r / RING) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const ux = Math.sign(ca) * Math.pow(Math.abs(ca), exponent);
      const uy = Math.sign(sa) * Math.pow(Math.abs(sa), exponent);

      let x = wStation * ux;
      const y = yc + h * uy;

      if (aAmt > 0 && y < archCeiling) {
        const ty = smoothstep(archCeiling - archYBlend, archCeiling, y);
        const t = aAmt * (1 - ty);
        const ax = Math.abs(x);
        if (ax > archInner) x = Math.sign(x) * lerp(ax, archInner, t);
      }

      const vi = i * RING + r;
      pos[vi * 3] = x;
      pos[vi * 3 + 1] = y;
      pos[vi * 3 + 2] = z;
      glassFlag[vi] = isGlass(u, y, x, wStation) ? 1 : 0;
    }
  }

  pos[rearC * 3] = 0;
  pos[rearC * 3 + 1] = (tops[0] + clearance) / 2;
  pos[rearC * 3 + 2] = -halfL;
  pos[frontC * 3] = 0;
  pos[frontC * 3 + 1] = (tops[STATIONS] + clearance) / 2;
  pos[frontC * 3 + 2] = halfL;

  const bodyIdx: number[] = [];
  const glassIdx: number[] = [];
  for (let i = 0; i < STATIONS; i++) {
    for (let r = 0; r < RING; r++) {
      const r2 = (r + 1) % RING;
      const a = i * RING + r;
      const b = i * RING + r2;
      const c = (i + 1) * RING + r;
      const d = (i + 1) * RING + r2;
      const g = glassFlag[a] + glassFlag[b] + glassFlag[c] + glassFlag[d];
      const target = g >= 2 ? glassIdx : bodyIdx;
      target.push(a, b, c, b, d, c);
    }
  }
  for (let r = 0; r < RING; r++) {
    const r2 = (r + 1) % RING;
    bodyIdx.push(rearC, r2, r);
    const base = STATIONS * RING;
    bodyIdx.push(frontC, base + r, base + r2);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  const index = new Uint32Array(bodyIdx.length + glassIdx.length);
  index.set(bodyIdx, 0);
  index.set(glassIdx, bodyIdx.length);
  geo.setIndex(new BufferAttribute(index, 1));
  geo.addGroup(0, bodyIdx.length, 0);
  geo.addGroup(bodyIdx.length, glassIdx.length, 1);
  geo.computeVertexNormals();

  // ---- materials ----
  const bodyMaterial = new MeshStandardMaterial({
    color: meta.color,
    metalness: 0.42,
    roughness: 0.38,
  });
  const glassMaterial = new MeshStandardMaterial({
    color: 0x0d1219,
    metalness: 0.75,
    roughness: 0.12,
  });
  const accentMaterial = new MeshStandardMaterial({
    color: meta.accentColor,
    metalness: 0.5,
    roughness: 0.45,
  });
  const darkMaterial = new MeshStandardMaterial({
    color: 0x15181c,
    metalness: 0.2,
    roughness: 0.85,
  });
  const headlightMaterial = new MeshStandardMaterial({
    color: 0xfdf6e0,
    emissive: 0xfff3cf,
    emissiveIntensity: 1.4,
    metalness: 0.1,
    roughness: 0.25,
  });
  const brakeMaterial = new MeshStandardMaterial({
    color: 0x3a0505,
    emissive: 0xff1a10,
    emissiveIntensity: 0.35,
    metalness: 0.1,
    roughness: 0.35,
  });

  const group = new Group();
  group.name = `car:${meta.id}`;

  const body = new Mesh(geo, [bodyMaterial, glassMaterial]);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const disposables: { dispose(): void }[] = [geo, bodyMaterial, glassMaterial, accentMaterial, darkMaterial, headlightMaterial, brakeMaterial];

  const addPart = (
    geometry: BufferGeometry,
    material: MeshStandardMaterial,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): Mesh => {
    const m = new Mesh(geometry, material);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    group.add(m);
    disposables.push(geometry);
    return m;
  };

  const frontZ = halfL;
  const rearZ = -halfL;
  const noseY = profile.bonnetHeight - profile.noseDrop;
  const tailY = profile.bootHeight - profile.tailDrop;
  const lampX = halfW * profile.widthNose * 0.62;
  const tailX = halfW * profile.widthTail * 0.66;

  // ---- head lamps ----
  for (const s of [-1, 1]) {
    if (profile.lightStyle === 'round') {
      const g = new SphereGeometry(0.105, 14, 10);
      addPart(g, headlightMaterial, s * lampX, noseY + 0.1, frontZ - 0.03);
    } else if (profile.lightStyle === 'slim') {
      const g = new BoxGeometry(0.34, 0.075, 0.07);
      addPart(g, headlightMaterial, s * lampX, noseY + 0.11, frontZ - 0.02, 0, s * 0.14, 0);
    } else if (profile.lightStyle === 'pod') {
      const g = new CylinderGeometry(0.095, 0.095, 0.08, 14);
      addPart(g, headlightMaterial, s * lampX, noseY + 0.13, frontZ - 0.02, Math.PI / 2, 0, 0);
    } else {
      const g = new BoxGeometry(0.26, 0.12, 0.07);
      addPart(g, headlightMaterial, s * lampX, noseY + 0.11, frontZ - 0.02, 0, s * 0.2, s * 0.12);
    }
  }

  // ---- tail lamps ----
  for (const s of [-1, 1]) {
    const g = new BoxGeometry(0.24, 0.1, 0.06);
    addPart(g, brakeMaterial, s * tailX, tailY + 0.13, rearZ + 0.02, 0, s * 0.16, 0);
  }

  // ---- grille / splitter ----
  {
    const g = new BoxGeometry(halfW * profile.widthNose * 1.5, 0.1, 0.1);
    addPart(g, darkMaterial, 0, clearance + 0.03, frontZ - 0.01);
  }

  // ---- exhaust ----
  const exhaustCount = profile.exhaust;
  for (let i = 0; i < exhaustCount; i++) {
    const x = exhaustCount === 1 ? 0.26 : (i === 0 ? -1 : 1) * 0.3;
    const g = new CylinderGeometry(0.05, 0.055, 0.16, 12);
    addPart(g, darkMaterial, x, clearance + 0.05, rearZ - 0.05, Math.PI / 2, 0, 0);
  }

  // ---- mirrors ----
  for (const s of [-1, 1]) {
    const g = new BoxGeometry(0.1, 0.07, 0.16);
    addPart(
      g,
      accentMaterial,
      s * (halfW * profile.widthCabin + 0.07),
      profile.beltHeight + 0.03,
      profile.cabinFront * halfL - 0.06,
    );
  }

  // ---- spoiler ----
  if (profile.spoiler === 'lip') {
    const g = new BoxGeometry(halfW * profile.widthTail * 1.7, 0.05, 0.2);
    addPart(g, accentMaterial, 0, tailY + 0.04, rearZ + 0.1);
  } else if (profile.spoiler === 'wing') {
    const blade = new BoxGeometry(halfW * profile.widthTail * 1.75, 0.045, 0.24);
    addPart(blade, accentMaterial, 0, tailY + 0.3, rearZ + 0.16, -0.14, 0, 0);
    for (const s of [-1, 1]) {
      const stay = new BoxGeometry(0.05, 0.3, 0.1);
      addPart(stay, darkMaterial, s * halfW * profile.widthTail * 0.7, tailY + 0.15, rearZ + 0.18);
    }
  } else if (profile.spoiler === 'roof') {
    const blade = new BoxGeometry(halfW * profile.widthCabin * 1.7, 0.05, 0.4);
    addPart(
      blade,
      accentMaterial,
      0,
      profile.roofHeight - 0.02,
      profile.cabinRear * halfL - 0.14,
      0.1,
      0,
      0,
    );
  }

  // ---- roof rack ----
  if (profile.roofRack) {
    const railLen = (profile.cabinFront - profile.cabinRear) * halfL * 0.9;
    const railZ = ((profile.cabinFront + profile.cabinRear) / 2) * halfL;
    for (const s of [-1, 1]) {
      const g = new BoxGeometry(0.06, 0.06, railLen);
      addPart(g, darkMaterial, s * halfW * profile.widthCabin * 0.62, profile.roofHeight + 0.06, railZ);
    }
    for (const dz of [-1, 1]) {
      const g = new BoxGeometry(halfW * profile.widthCabin * 1.35, 0.05, 0.06);
      addPart(
        g,
        darkMaterial,
        0,
        profile.roofHeight + 0.1,
        railZ + dz * railLen * 0.4,
      );
    }
  }

  // ---- wheels ----
  const tyreMaterial = new MeshStandardMaterial({ color: 0x14161a, roughness: 0.95, metalness: 0.0 });
  const rimMaterial = new MeshStandardMaterial({
    color: 0xb9c0c8,
    metalness: 0.9,
    roughness: 0.28,
  });
  disposables.push(tyreMaterial, rimMaterial);

  const wheels: WheelVis[] = [];
  const hw = spec.trackWidth / 2;
  const hl = spec.wheelbase / 2;

  for (let i = 0; i < 4; i++) {
    const isFront = i < 2;
    const sx = i % 2 === 0 ? -1 : 1;
    const sz = isFront ? hl : -hl;

    const holder = new Group();
    holder.position.set(sx * hw, 0, sz);

    const steer = new Group();
    holder.add(steer);

    const spin = new Group();
    steer.add(spin);

    const tyreGeo = new CylinderGeometry(
      spec.wheelRadius,
      spec.wheelRadius,
      spec.wheelWidth,
      24,
      1,
      false,
    );
    const tyre = new Mesh(tyreGeo, tyreMaterial);
    tyre.rotation.z = Math.PI / 2;
    tyre.castShadow = true;
    spin.add(tyre);
    disposables.push(tyreGeo);

    const rimGeo = new CylinderGeometry(
      spec.wheelRadius * 0.64,
      spec.wheelRadius * 0.64,
      spec.wheelWidth * 1.04,
      20,
      1,
      false,
    );
    const rim = new Mesh(rimGeo, rimMaterial);
    rim.rotation.z = Math.PI / 2;
    spin.add(rim);
    disposables.push(rimGeo);

    for (let k = 0; k < 5; k++) {
      const th = (k / 5) * Math.PI * 2;
      const spokeGeo = new BoxGeometry(spec.wheelWidth * 0.9, spec.wheelRadius * 0.6, 0.055);
      const spoke = new Mesh(spokeGeo, rimMaterial);
      const d = spec.wheelRadius * 0.32;
      spoke.position.set(0, d * Math.cos(th), d * Math.sin(th));
      spoke.rotation.x = th;
      spin.add(spoke);
      disposables.push(spokeGeo);
    }

    const hubGeo = new CylinderGeometry(spec.wheelRadius * 0.2, spec.wheelRadius * 0.2, spec.wheelWidth * 1.1, 12);
    const hub = new Mesh(hubGeo, darkMaterial);
    hub.rotation.z = Math.PI / 2;
    spin.add(hub);
    disposables.push(hubGeo);

    // At rest the wheel centre sits one radius above the chassis origin, so
    // the origin lands on the ground plane. The frame loop overwrites this
    // from the live physics wheel state every frame.
    holder.position.y = spec.wheelRadius;

    group.add(holder);
    wheels.push({ holder, steer, spin });
  }

  return {
    group,
    wheels,
    bodyMaterial,
    accentMaterial,
    glassMaterial,
    headlightMaterial,
    brakeMaterial,
    dispose(): void {
      for (const d of disposables) d.dispose();
    },
  };
}

