import {
  ACESFilmicToneMapping,
  AmbientLight,
  BackSide,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Mesh,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Timer,
  Vector3,
  WebGLRenderer,
} from 'three';
import { clamp } from './core/noise';
import { buildCameraSetup, CameraRig } from './game/cameraRig';
import { Input } from './game/input';
import { Vehicle } from './physics/vehicle';
import { buildCar } from './render/carBuilder';
import { buildTrack, getStage } from './track/catalog';
import { getVehicle } from './vehicles/catalog';

const FIXED_STEP = 1 / 120;
const MAX_SUBSTEPS = 6;
const TOTAL_LAPS = 3;

const bootEl = document.getElementById('boot');
const bootMsg = document.getElementById('bootmsg');
const bootBar = document.querySelector<HTMLElement>('#bar > i');
const fatalEl = document.getElementById('fatal');

function setProgress(p: number, msg: string): void {
  if (bootBar) bootBar.style.width = `${Math.round(clamp(p, 0, 1) * 100)}%`;
  if (bootMsg) bootMsg.textContent = msg;
}

function fail(err: unknown): void {
  const message = err instanceof Error ? `${err.message}\n\n${err.stack ?? ''}` : String(err);
  if (fatalEl) {
    fatalEl.style.display = 'block';
    fatalEl.textContent = `RALLY FRONTIER failed to start\n\n${message}`;
  }
  if (bootEl) bootEl.style.display = 'none';
  console.error(err);
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function buildHud(stageName: string): {
  time: HTMLElement;
  lap: HTMLElement;
  speed: HTMLElement;
  gear: HTMLElement;
  rpm: HTMLElement;
  cam: HTMLElement;
  surface: HTMLElement;
  toast: HTMLElement;
} {
  const ui = document.getElementById('ui');
  if (!ui) throw new Error('Missing #ui container');

  const style = document.createElement('style');
  style.textContent = `
    #hud { position: absolute; inset: 0; pointer-events: none; font-variant-numeric: tabular-nums; }
    #hud .row { position: absolute; display: flex; gap: 14px; align-items: baseline; }
    #hud .top { top: max(14px, env(safe-area-inset-top)); left: 18px; right: 18px; justify-content: space-between; }
    #hud .chip {
      background: rgba(9,11,14,.62); border: 1px solid rgba(255,255,255,.10);
      border-radius: 8px; padding: 7px 12px; font-size: 13px; letter-spacing: .08em;
      text-transform: uppercase; color: #cfd6df; backdrop-filter: blur(6px);
    }
    #hud .chip b { color: #fff; font-weight: 700; letter-spacing: .04em; }
    #hud .stage { color: #ffb020; }
    #hud .speedo {
      position: absolute; right: 20px; bottom: max(18px, env(safe-area-inset-bottom));
      text-align: right; text-shadow: 0 2px 14px rgba(0,0,0,.7);
    }
    #hud .speedo .num { font-size: clamp(46px, 9vw, 84px); font-weight: 800; line-height: .9; color: #fff; }
    #hud .speedo .unit { font-size: 12px; letter-spacing: .3em; color: #8b95a3; margin-top: 4px; }
    #hud .speedo .gear {
      position: absolute; right: calc(100% + 16px); bottom: 6px;
      font-size: 34px; font-weight: 800; color: #ff5a1f;
    }
    #hud .rpm { width: min(240px, 40vw); height: 6px; background: rgba(255,255,255,.12);
      border-radius: 3px; overflow: hidden; margin-top: 10px; margin-left: auto; }
    #hud .rpm > i { display: block; height: 100%; width: 0%;
      background: linear-gradient(90deg,#39d98a,#ffb020 62%,#ff3b30 88%); transition: width .06s linear; }
    #hud .bottom { left: 18px; bottom: max(18px, env(safe-area-inset-bottom)); flex-direction: column; gap: 6px; align-items: flex-start; }
    #hud .hint { font-size: 11.5px; color: #7f8996; letter-spacing: .04em; }
    #hud .toast {
      position: absolute; left: 50%; top: 34%; transform: translate(-50%,-50%) scale(.94);
      font-size: clamp(30px, 7vw, 64px); font-weight: 800; letter-spacing: .12em; text-indent: .12em;
      color: #fff; text-shadow: 0 4px 30px rgba(0,0,0,.85); opacity: 0; transition: opacity .25s ease;
      text-align: center; white-space: nowrap;
    }
    #hud .toast.on { opacity: 1; transform: translate(-50%,-50%) scale(1); }
    #hud .toast small { display: block; font-size: .34em; letter-spacing: .3em; color: #ffb020; margin-top: .5em; }
  `;
  document.head.appendChild(style);

  const hud = document.createElement('div');
  hud.id = 'hud';
  hud.innerHTML = `
    <div class="row top">
      <div class="chip stage">${stageName}</div>
      <div class="chip">LAP <b class="lap">1/${TOTAL_LAPS}</b></div>
      <div class="chip">TIME <b class="time">0:00.000</b></div>
      <div class="chip cam">CAM <b class="camv">CHASE</b></div>
    </div>
    <div class="speedo">
      <div class="gear">1</div>
      <div class="num">0</div>
      <div class="unit">KM/H · <span class="surface">GRAVEL</span></div>
      <div class="rpm"><i></i></div>
    </div>
    <div class="row bottom">
      <div class="chip"><b>W/S</b> throttle · brake &nbsp; <b>A/D</b> steer &nbsp; <b>SPACE</b> handbrake</div>
      <div class="hint"><b>C</b> camera · <b>E/Q</b> shift · <b>R</b> recover</div>
    </div>
    <div class="toast"></div>
  `;
  ui.appendChild(hud);

  const q = <T extends HTMLElement>(sel: string): T => {
    const el = hud.querySelector<T>(sel);
    if (!el) throw new Error(`HUD element missing: ${sel}`);
    return el;
  };

  return {
    time: q('.time'),
    lap: q('.lap'),
    speed: q('.num'),
    gear: q('.gear'),
    rpm: q('.rpm > i'),
    cam: q('.camv'),
    surface: q('.surface'),
    toast: q('.toast'),
  };
}

let toastTimer = 0;
function showToast(hud: ReturnType<typeof buildHud>, text: string, sub = ''): void {
  hud.toast.innerHTML = sub ? `${text}<small>${sub}</small>` : text;
  hud.toast.classList.add('on');
  toastTimer = 2.2;
}

async function initCrazyGames(): Promise<{ gameplayStart(): void; gameplayStop(): void } | null> {
  const sdk = (window as unknown as { CrazyGames?: { SDK?: Record<string, unknown> } }).CrazyGames
    ?.SDK;
  if (!sdk) return null;
  try {
    await (sdk as { init?: () => Promise<void> }).init?.();
  } catch (err) {
    console.warn('CrazyGames SDK init failed, continuing without it', err);
    return null;
  }
  const game = sdk as unknown as {
    game?: { gameplayStart?: () => void; gameplayStop?: () => void };
  };
  return {
    gameplayStart: () => game.game?.gameplayStart?.(),
    gameplayStop: () => game.game?.gameplayStop?.(),
  };
}

async function main(): Promise<void> {
  setProgress(0.05, 'Starting engine…');
  const sdk = await initCrazyGames();

  const canvas = document.getElementById('view') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('Missing #view canvas');

  // ---------------------------------------------------------------- renderer
  setProgress(0.12, 'Creating renderer…');
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  // ------------------------------------------------------------------ stage
  setProgress(0.25, 'Generating stage…');
  const stage = getStage('forest', 1);
  const track = buildTrack(stage);
  const env = track.env;

  const scene = new Scene();
  scene.background = new Color(env.fogColor);
  scene.fog = new FogExp2(env.fogColor, env.fogDensity);

  const camera = new PerspectiveCamera(
    62,
    window.innerWidth / window.innerHeight,
    0.08,
    1600,
  );
  camera.position.set(0, 6, -14);

  // Sky dome — a two-stop gradient that follows the camera.
  const skyUniforms = {
    topColor: { value: new Color(env.skyTop) },
    bottomColor: { value: new Color(env.skyBottom) },
  };
  const sky = new Mesh(
    new SphereGeometry(1200, 24, 16),
    new ShaderMaterial({
      uniforms: skyUniforms,
      side: BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        varying vec3 vDir;
        void main() {
          float h = normalize(vDir).y;
          float t = smoothstep(-0.10, 0.42, h);
          gl_FragColor = vec4(mix(bottomColor, topColor, t), 1.0);
        }
      `,
    }),
  );
  sky.frustumCulled = false;
  scene.add(sky);

  // ----------------------------------------------------------------- lights
  const sun = new DirectionalLight(env.sunColor, env.sunIntensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 420;
  const shadowExtent = 70;
  sun.shadow.camera.left = -shadowExtent;
  sun.shadow.camera.right = shadowExtent;
  sun.shadow.camera.top = shadowExtent;
  sun.shadow.camera.bottom = -shadowExtent;
  sun.shadow.bias = -0.0007;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  const elevation = (env.sunElevation * Math.PI) / 180;
  const azimuth = (env.sunAzimuth * Math.PI) / 180;
  const sunDir = new Vector3(
    Math.cos(elevation) * Math.sin(azimuth),
    Math.sin(elevation),
    Math.cos(elevation) * Math.cos(azimuth),
  ).normalize();

  const groundColor = new Color().setRGB(
    env.groundTint[0],
    env.groundTint[1],
    env.groundTint[2],
  );
  scene.add(new HemisphereLight(env.skyBottom, groundColor, env.ambientIntensity * 0.85));
  scene.add(new AmbientLight(env.ambientColor, env.ambientIntensity * 0.3));

  // ----------------------------------------------------------------- world
  setProgress(0.45, 'Building terrain…');
  scene.add(track.buildTerrainMesh());
  scene.add(track.buildRoadMesh());

  // ----------------------------------------------------------------- vehicle
  setProgress(0.62, 'Assembling vehicle…');
  const meta = getVehicle('fennec-r2');
  const rig = buildCar(meta);
  scene.add(rig.group);

  const vehicle = new Vehicle(meta.spec);
  const grid = track.startGrid(1);
  vehicle.reset(grid[0].pos, grid[0].yaw);
  rig.group.position.copy(vehicle.position);
  rig.group.quaternion.copy(vehicle.quaternion);

  const cameraSetup = buildCameraSetup(meta);
  const cameraRig = new CameraRig(cameraSetup.offsets, cameraSetup.fovs);
  const input = new Input();

  const hud = buildHud(stage.name);

  // ---------------------------------------------------------------- resize
  const onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  window.addEventListener('resize', onResize);

  // ------------------------------------------------------------ race state
  let accumulator = 0;
  let raceTime = 0;
  let lapTime = 0;
  let lap = 1;
  let finished = false;
  let prevArc: number | null = null;
  let arcHint = -1;
  let pendingShiftUp = false;
  let pendingShiftDown = false;
  let recoverCooldown = 0;

  const timer = new Timer();
  timer.connect(document);

  const totalLapsEl = hud.lap;
  totalLapsEl.textContent = `1/${TOTAL_LAPS}`;

  sdk?.gameplayStart();
  showToast(hud, 'GO!', `${TOTAL_LAPS} LAPS`);

  setProgress(1, 'Ready');

  // --------------------------------------------------------------- the loop
  renderer.setAnimationLoop(() => {
    timer.update();
    const dt = Math.min(Math.max(timer.getDelta(), 0), 0.1);

    // --- input (edge actions consumed once per frame) ---
    const drive = input.sample();
    if (input.takeShiftUp()) pendingShiftUp = true;
    if (input.takeShiftDown()) pendingShiftDown = true;
    if (input.takeCamera()) {
      cameraRig.cycle();
      hud.cam.textContent = cameraRig.mode.toUpperCase();
    }
    recoverCooldown = Math.max(0, recoverCooldown - dt);
    if (input.takeRecover() && recoverCooldown === 0) {
      vehicle.recover(track);
      cameraRig.snap();
      recoverCooldown = 1.2;
      showToast(hud, 'RECOVERED');
    }

    vehicle.input.throttle = drive.throttle;
    vehicle.input.brake = drive.brake;
    vehicle.input.steer = drive.steer;
    vehicle.input.handbrake = drive.handbrake;

    // --- fixed-step physics ---
    accumulator += dt;
    let steps = 0;
    while (accumulator >= FIXED_STEP && steps < MAX_SUBSTEPS) {
      vehicle.input.shiftUp = pendingShiftUp;
      vehicle.input.shiftDown = pendingShiftDown;
      vehicle.step(track, FIXED_STEP);
      pendingShiftUp = false;
      pendingShiftDown = false;
      accumulator -= FIXED_STEP;
      steps++;
    }
    if (steps === MAX_SUBSTEPS) accumulator = 0;

    if (!finished) {
      raceTime += dt;
      lapTime += dt;
    }

    // --- lap / progress bookkeeping ---
    const arc = track.spline.progressAt(vehicle.position.x, vehicle.position.z, arcHint);
    arcHint = track.spline.nearestIndex(vehicle.position.x, vehicle.position.z, arcHint);
    const L = track.spline.length;
    if (prevArc !== null && !finished) {
      if (prevArc > L * 0.7 && arc < L * 0.3) {
        if (lap >= TOTAL_LAPS) {
          finished = true;
          sdk?.gameplayStop();
          showToast(hud, 'FINISH', formatTime(raceTime));
        } else {
          lap++;
          showToast(hud, `LAP ${lap}`, formatTime(lapTime));
          lapTime = 0;
        }
      } else if (prevArc < L * 0.3 && arc > L * 0.7) {
        lap = Math.max(1, lap - 1);
      }
    }
    prevArc = arc;
    vehicle.progress = arc;
    vehicle.lap = lap;

    // --- fell off the world / overturned recovery ---
    const groundHere = track.heightAt(vehicle.position.x, vehicle.position.z);
    if (vehicle.position.y < groundHere - 25 && recoverCooldown === 0) {
      vehicle.recover(track);
      cameraRig.snap();
      recoverCooldown = 1.2;
      showToast(hud, 'RECOVERED');
    }

    // --- visuals ---
    rig.group.position.copy(vehicle.position);
    rig.group.quaternion.copy(vehicle.quaternion);

    for (let i = 0; i < 4; i++) {
      const w = vehicle.wheels[i];
      const vis = rig.wheels[i];
      const axle = w.isFront ? meta.spec.front : meta.spec.rear;
      vis.holder.position.set(
        w.hardpoint.x,
        w.hardpoint.y - (axle.restLength - w.compression),
        w.hardpoint.z,
      );
      vis.steer.rotation.y = w.steerAngle;
      vis.spin.rotation.x = w.spinAngle;
    }

    rig.brakeMaterial.emissiveIntensity = 0.35 + drive.brake * 2.4;

    // --- shadow frustum follows the car ---
    sun.position.copy(vehicle.position).addScaledVector(sunDir, 170);
    sun.target.position.copy(vehicle.position);
    sun.target.updateMatrixWorld();

    sky.position.copy(camera.position);

    cameraRig.update(dt, vehicle, camera, track);
    renderer.render(scene, camera);

    // --- HUD ---
    hud.speed.textContent = String(Math.round(vehicle.speedKmh));
    hud.gear.textContent = vehicle.gear === -1 ? 'R' : vehicle.gear === 0 ? 'N' : String(vehicle.gear);
    hud.rpm.style.width = `${Math.round(clamp(vehicle.rpm / vehicle.spec.redlineRpm, 0, 1) * 100)}%`;
    hud.time.textContent = formatTime(raceTime);
    hud.lap.textContent = `${Math.min(lap, TOTAL_LAPS)}/${TOTAL_LAPS}`;
    hud.surface.textContent = vehicle.surface.toUpperCase();

    if (toastTimer > 0) {
      toastTimer -= dt;
      if (toastTimer <= 0) hud.toast.classList.remove('on');
    }

    if (bootEl && bootEl.style.display !== 'none') {
      bootEl.style.display = 'none';
    }
  });

  // Exposed for the headless smoke test and for console debugging.
  Object.assign(window, { renderer, scene, camera, vehicle, track, rig });
}

main().catch(fail);
