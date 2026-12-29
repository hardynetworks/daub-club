// The Daub Club room, drawn with three.js. Everything is built in code: no model or photo files.
// Screen positions (your cards, the camera pods) come from page rectangles, so one layout works on any screen.
import * as T from 'three';
import { column, type Balls, type Card } from '@daub/rules';
import { FACE_H, FACE_W, paintFace, type Face, type Person } from './people.js';
import { COLS75, FACE, ballColor, cardSize, cellBox, paintCard, type Look } from './paint.js';

export interface Box { x: number; y: number; w: number; h: number }
export interface Zones { stage: Box; hand: Box | null; pods: Box[] }
export type SoundName = 'suck' | 'whoosh' | 'click' | 'dab';
/** One of your cards on the desk, with its ink. */
export interface HandCard extends Card { daubs: Set<number>; glow: Set<number> | null }
export interface Hooks {
  zones(): Zones;
  sound(name: SoundName): void;
  /** A square of one of your cards was tapped. */
  tapSquare(card: number, i: number): void;
  tapPod(id: string): void;
  showCams(): boolean;
  /** Live video for this person, or their picture, or neither. */
  face(id: string): Face;
}

interface Pod {
  p: Person; g: T.Group; x: CanvasRenderingContext2D; tex: T.CanvasTexture; rm: T.MeshBasicMaterial;
  paper: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>; px: CanvasRenderingContext2D; hop: boolean; home?: T.Vector3; last?: [Card, Set<number>];
}
interface HandItem { c: HandCard; m: T.Mesh; t: T.CanvasTexture; g: CanvasRenderingContext2D; y: number; up: boolean; drop: number; home?: T.Vector3; k: number }
type Ball = T.Mesh<T.SphereGeometry, T.MeshStandardMaterial>;
interface Tween { t: number; ms: number; f: (k: number) => void; e: (x: number) => number; res: () => void }
type Ctx = CanvasRenderingContext2D;
type Color = T.ColorRepresentation;
export type Club = ReturnType<typeof createClub>;

export function createClub(host: HTMLElement, hooks: Hooks) {
  const PI = Math.PI,
    calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const gl = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  gl.toneMapping = T.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1.1;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = T.PCFSoftShadowMap;
  host.append(gl.domElement);
  const sc = new T.Scene(),
    cam = new T.PerspectiveCamera(34, 1, 0.5, 120),
    rig = new T.Group();
  sc.background = new T.Color('#071417');
  const fog = new T.Fog('#071417', 30, 90);
  sc.fog = fog;
  sc.add(cam);
  cam.add(rig);
  const rnd = (() => {
    let s = 11;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  })();
  const tex = (w: number, h: number, draw: (g: Ctx, w: number, h: number) => void) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d')!, w, h);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  const std = (o: T.MeshStandardMaterialParameters) => new T.MeshStandardMaterial(o),
    glow = (c: Color, k = 1) => new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(k), toneMapped: k > 1, fog: false }),
    add = <G extends T.BufferGeometry, M extends T.Material>(geo: G, m: M, x = 0, y = 0, z = 0, p: T.Object3D = sc) => {
      const o = new T.Mesh(geo, m);
      o.position.set(x, y, z);
      p.add(o);
      return o;
    };
  const box = (w: number, h: number, d: number, m: T.Material, x: number, y: number, z: number, p?: T.Object3D) => add(new T.BoxGeometry(w, h, d), m, x, y, z, p),
    cyl = (a: number, b: number, h: number, m: T.Material, x: number, y: number, z: number, p?: T.Object3D, n = 40) => add(new T.CylinderGeometry(a, b, h, n), m, x, y, z, p),
    ring = (r: number, t: number, m: T.Material, x: number, y: number, z: number, p?: T.Object3D) => {
      const o = add(new T.TorusGeometry(r, t, 12, 64), m, x, y, z, p);
      o.rotation.x = PI / 2;
      return o;
    };
  const PINK = '#ff2f7d',
    AQUA = '#2fe0d4';

  {
    const e = new T.Scene(),
      b = (w: number, h: number, d: number, c: Color, i: number, x: number, y: number, z: number) => add(new T.BoxGeometry(w, h, d), new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(i) }), x, y, z, e);
    add(new T.BoxGeometry(14, 9, 14), new T.MeshBasicMaterial({ color: '#0d2529', side: T.BackSide }), 0, 0, 0, e);
    b(5, 0.1, 1.4, '#fff2e6', 14, 0, 4.2, 1);
    b(5, 0.1, 0.5, '#ffffff', 10, 0, 4.2, 4);
    b(0.1, 5, 1, PINK, 9, -6.6, 0, 2);
    b(0.1, 5, 1, AQUA, 7, 6.6, 0, 2);
    b(3, 1.4, 0.1, '#ffffff', 3, 0, 1, 6.8);
    const p = new T.PMREMGenerator(gl);
    sc.environment = p.fromScene(e, 0.02).texture;
    p.dispose();
  }
  sc.add(new T.HemisphereLight('#c9f2f0', '#120a10', 0.7));
  const key = new T.SpotLight('#fff1e4', 900, 60, 0.5, 0.5, 1.6);
  key.position.set(4, 14, 16);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0006;
  key.shadow.camera.near = 6;
  key.shadow.camera.far = 40;
  sc.add(key, key.target);
  const pinkL = new T.PointLight(PINK, 60, 18),
    aquaL = new T.PointLight(AQUA, 50, 18);
  sc.add(pinkL, aquaL);

  // Back wall: dark padded panels with light tubes between them, and a glossy floor.
  const pad = std({ color: '#0e2c31', roughness: 0.55, metalness: 0.1 }),
    dark = std({ color: '#0b1a1d', roughness: 0.28, metalness: 0.5 }),
    chrome = std({ color: '#dfe7ea', metalness: 1, roughness: 0.14 }),
    black = std({ color: '#0a0f11', roughness: 0.35, metalness: 0.4 });
  const wall = new T.Group();
  wall.position.z = -2.2;
  sc.add(wall);
  {
    const g = new T.BoxGeometry(2.3, 40, 0.5, 1, 1, 1),
      im = new T.InstancedMesh(g, pad, 24),
      m = new T.Matrix4();
    for (let i = 0; i < 24; i++) im.setMatrixAt(i, m.setPosition((i - 11.5) * 2.7, 8, 0));
    wall.add(im);
    for (let i = 0; i < 23; i++) box(0.09, 40, 0.09, glow(i % 2 ? PINK : AQUA, i % 2 ? 1.5 : 1.1), (i - 11) * 2.7, 8, 0.12, wall);
  }
  // A raised stage for the machine and board, with the seats down in front of it.
  const deck = std({ color: '#0d2328', roughness: 0.3, metalness: 0.5, envMapIntensity: 0.6 }),
    floor = box(90, 1, 6, deck, 0, -0.5, -0.2);
  floor.receiveShadow = true;
  box(90, 0.06, 0.06, glow(PINK, 1.8), 0, -0.04, 2.82);
  box(90, 5, 0.3, std({ color: '#081518', roughness: 0.6 }), 0, -3.4, 2.4);
  const pit = add(new T.PlaneGeometry(120, 80), std({ color: '#071417', roughness: 0.8 }), 0, -6, 38);
  pit.rotation.x = -PI / 2;
  const beams: T.Mesh[] = [];
  for (let i = 0; i < 6; i++) {
    const m = new T.MeshBasicMaterial({
      color: i % 2 ? PINK : AQUA,
      transparent: true,
      opacity: 0.055,
      blending: T.AdditiveBlending,
      depthWrite: false,
      side: T.DoubleSide,
      fog: false,
    });
    const g = new T.ConeGeometry(2.2, 18, 32, 1, true);
    g.translate(0, -9, 0);
    const b = add(g, m, (i - 2.5) * 5, 15, -0.6);
    beams.push(b);
  }

  // ---------- Balls ----------
  const sph = new T.SphereGeometry(1, 32, 24),
    balls: Record<number, Ball> = {};
  let BN: Balls = 75;
  const ballTex = (n: number, count: Balls) =>
    tex(512, 256, (g, w, h) => {
      const c = ballColor(n, count);
      g.fillStyle = c;
      g.fillRect(0, 0, w, h);
      for (const x of [128, 384]) {
        g.fillStyle = '#fffdf8';
        g.beginPath();
        g.ellipse(x, 128, 68, 72, 0, 0, 7);
        g.fill();
        g.strokeStyle = c === '#e9edf0' ? '#14262b' : c;
        g.lineWidth = 4;
        g.beginPath();
        g.ellipse(x, 128, 60, 64, 0, 0, 7);
        g.stroke();
        g.fillStyle = '#0d181b';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        if (count === 75) {
          g.font = '800 34px ' + FACE;
          g.fillText('BINGO'[column(n, 75)], x, 94);
          g.font = '900 70px ' + FACE;
          g.fillText(String(n), x, 144);
        } else {
          g.font = '900 78px ' + FACE;
          g.fillText(String(n), x, 132);
        }
      }
    });
  function makeBalls(count: Balls) {
    Object.values(balls).forEach(b => {
      b.removeFromParent();
      b.material.map?.dispose();
      b.material.dispose();
    });
    for (const k in balls) delete balls[k];
    BN = count;
    for (let n = 1; n <= count; n++) {
      const b = new T.Mesh(sph, std({ map: ballTex(n, count), roughness: 0.22, envMapIntensity: 0.3 }));
      b.castShadow = true;
      b.userData = { n, in: true, v: new T.Vector3() };
      mach.add(b);
      balls[n] = b;
    }
    refill();
  }

  // ---------- Blower machine ----------
  let curve: T.CatmullRomCurve3;
  const mach = new T.Group();
  sc.add(mach);
  const BOWL = new T.Vector3(0, 1.98, 0),
    BR = 1.05,
    SM = 0.118;
  {
    cyl(0.95, 1.12, 0.82, black, 0, 0.47, 0, mach).castShadow = true;
    cyl(1.2, 1.25, 0.1, chrome, 0, 0.05, 0, mach);
    ring(1.0, 0.035, glow(PINK, 2), 0, 0.86, 0, mach);
    ring(1.1, 0.025, glow(AQUA, 1.6), 0, 0.16, 0, mach);
    cyl(0.7, 0.95, 0.16, chrome, 0, 0.96, 0, mach);
    const badge = tex(512, 128, g => {
      g.fillStyle = '#0a0f11';
      g.fillRect(0, 0, 512, 128);
      g.font = '58px Bungee, ' + FACE;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#fff';
      g.fillText('DAUB CLUB', 256, 68);
    });
    const bg = new T.CylinderGeometry(1.045, 1.06, 0.34, 40, 1, true, -0.72, 1.44);
    add(bg, new T.MeshBasicMaterial({ map: badge }), 0, 0.48, 0, mach);
    const glass = new T.MeshPhysicalMaterial({
      color: '#e6fbff',
      roughness: 0.03,
      metalness: 0,
      transparent: true,
      opacity: 0.16,
      envMapIntensity: 2.2,
      side: T.FrontSide,
      depthWrite: false,
      clearcoat: 1,
    });
    const bowl = add(new T.SphereGeometry(BR + 0.05, 48, 32), glass, BOWL.x, BOWL.y, 0, mach);
    bowl.renderOrder = 4;
    ring(BR + 0.06, 0.022, chrome, 0, BOWL.y, 0, mach);
    cyl(0.24, 0.3, 0.16, chrome, 0, 3.07, 0, mach);
    const pts = (
      [
      [0, 3.05, 0],
      [0, 3.42, 0],
      [0.32, 3.68, 0.05],
      [0.95, 3.66, 0.2],
      [1.42, 3.3, 0.35],
      [1.5, 2.6, 0.42],
      [1.5, 1.62, 0.5],
    ] as [number, number, number][]).map(p => new T.Vector3(...p));
    curve = new T.CatmullRomCurve3(pts);
    const tube = add(new T.TubeGeometry(curve, 80, 0.165, 20), glass.clone(), 0, 0, 0, mach);
    tube.material.opacity = 0.5;
    tube.material.emissive.set('#1d6f73');
    tube.renderOrder = 5;
    for (const k of [0.12, 0.5, 0.86]) {
      const p = curve.getPoint(k),
        t = curve.getTangent(k),
        o = add(new T.TorusGeometry(0.18, 0.022, 10, 32), chrome, p.x, p.y, p.z, mach);
      o.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), t);
    }
    cyl(0.05, 0.05, 1.2, chrome, 1.5, 0.6, 0.5, mach);
    const cup = cyl(0.24, 0.12, 0.14, black, 1.5, 1.24, 0.5, mach);
    cup.castShadow = true;
    ring(0.23, 0.02, glow(PINK, 2), 1.5, 1.31, 0.5, mach);
    cyl(0.42, 0.46, 0.06, chrome, 1.5, 0.03, 0.5, mach);
  }
  const CUP = new T.Vector3(1.5, 1.42, 0.5);
  const refill = () => {
    Object.values(balls).forEach((b, i) => {
      b.userData.in = true;
      if (b.parent !== mach) mach.add(b);
      b.scale.setScalar(SM);
      b.position.set((rnd() - 0.5) * 1.2, BOWL.y - 0.5 + (i % 9) * 0.11, (rnd() - 0.5) * 1.2);
      b.userData.v.set(0, 0, 0);
      b.visible = true;
    });
  };
  let air = 0,
    airT = 0.25;
  const A = new T.Vector3();
  function blow(dt: number) {
    const L = Object.values(balls).filter(b => b.userData.in),
      lim = BR - SM;
    air += (airT - air) * Math.min(1, dt * 3);
    for (const b of L) {
      const v = b.userData.v,
        p = b.position;
      A.subVectors(p, BOWL);
      const r = Math.hypot(A.x, A.z),
        up = air * 34 * Math.exp(-r * r * 5) * (1.15 - A.y * 0.5);
      v.y += (up - 9.8) * dt;
      v.x += ((Math.random() - 0.5) * 26 * air + A.x * air * 7 * (A.y > 0.2 ? 1 : -0.6)) * dt;
      v.z += ((Math.random() - 0.5) * 26 * air + A.z * air * 7 * (A.y > 0.2 ? 1 : -0.6)) * dt;
      v.multiplyScalar(1 - 0.5 * dt);
      p.addScaledVector(v, dt);
      A.subVectors(p, BOWL);
      const d = A.length();
      if (d > lim) {
        A.divideScalar(d);
        p.copy(BOWL).addScaledVector(A, lim);
        const s = v.dot(A);
        if (s > 0) v.addScaledVector(A, -1.5 * s);
      }
      b.rotation.x += v.z * dt * 6;
      b.rotation.z -= v.x * dt * 6;
    }
    for (let i = 0; i < L.length; i++)
      for (let j = i + 1; j < L.length; j++) {
        const a = L[i],
          b = L[j],
          x = b.position.x - a.position.x;
        if (x > 0.24 || x < -0.24) continue;
        const y = b.position.y - a.position.y,
          z = b.position.z - a.position.z,
          q = x * x + y * y + z * z;
        if (q < 4 * SM * SM && q > 1e-6) {
          const d = Math.sqrt(q),
            o = (2 * SM - d) / 2,
            nx = x / d,
            ny = y / d,
            nz = z / d;
          a.position.x -= nx * o;
          a.position.y -= ny * o;
          a.position.z -= nz * o;
          b.position.x += nx * o;
          b.position.y += ny * o;
          b.position.z += nz * o;
          const va = a.userData.v,
            vb = b.userData.v,
            s = (vb.x - va.x) * nx + (vb.y - va.y) * ny + (vb.z - va.z) * nz;
          if (s < 0) {
            const k = s * 0.85;
            va.x += nx * k;
            va.y += ny * k;
            va.z += nz * k;
            vb.x -= nx * k;
            vb.y -= ny * k;
            vb.z -= nz * k;
          }
        }
      }
  }

  // ---------- Master board: every called ball ends up sitting in its own socket ----------
  const board = new T.Group();
  sc.add(board);
  let BW = 10.5,
    BH = 3.7;
  const P = 0.62;
  function makeBoard() {
    board.clear();
    const R = BN / 15,
      lead = BN === 75 ? 1 : 0;
    BW = (15 + lead) * P + 0.5;
    BH = R * P + 0.5;
    
    const k = 160,
      map = tex(Math.round(BW * k), Math.round(BH * k), (g, w, h) => {
        g.fillStyle = '#0a1a1e';
        g.fillRect(0, 0, w, h);
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        for (let n = 1; n <= BN; n++) {
          const p = socket(n),
            x = (p.x + BW / 2) * k,
            y = (BH / 2 - p.y) * k,
            q = g.createRadialGradient(x, y - 10, 6, x, y, 44);
          q.addColorStop(0, '#04090a');
          q.addColorStop(1, '#15343a');
          g.fillStyle = q;
          g.beginPath();
          g.arc(x, y, 43, 0, 7);
          g.fill();
          g.strokeStyle = '#2b565d';
          g.lineWidth = 3;
          g.stroke();
          g.fillStyle = '#7fa3a8';
          g.font = '600 38px ' + FACE;
          g.fillText(String(n), x, y + 2);
        }
        if (lead)
          for (let r = 0; r < 5; r++) {
            const x = (0.25 + P / 2) * k,
              y = (0.25 + P * (r + 0.5)) * k;
            g.fillStyle = COLS75[r];
            g.beginPath();
            g.roundRect(x - 43, y - 43, 86, 86, 16);
            g.fill();
            g.fillStyle = r === 2 ? '#14262b' : '#fff';
            g.font = '62px Bungee, ' + FACE;
            g.fillText('BINGO'[r], x, y + 4);
          }
      });
    const f = box(BW + 0.24, BH + 0.24, 0.3, dark, 0, 0, -0.2, board);
    f.castShadow = true;
    add(new T.PlaneGeometry(BW, BH), new T.MeshBasicMaterial({ map, fog: false }), 0, 0, 0, board).receiveShadow = true;
    for (const s of [-1, 1]) {
      box(BW + 0.3, 0.05, 0.08, glow(PINK, 1.8), 0, s * (BH / 2 + 0.13), 0.02, board);
      box(0.05, BH + 0.3, 0.08, glow(PINK, 1.8), s * (BW / 2 + 0.13), 0, 0.02, board);
    }
  }
  const socket = (n: number) => {
    const lead = BN === 75 ? 1 : 0,
      r = ((n - 1) / 15) | 0,
      c = (n - 1) % 15;
    return new T.Vector3(-BW / 2 + 0.25 + P * (c + lead + 0.5), BH / 2 - 0.25 - P * (r + 0.5), 0.06);
  };
  const halo = add(new T.TorusGeometry(0.3, 0.035, 12, 40), glow('#ffe06a', 2), 0, 0, 0);
  halo.visible = false;

  // ---------- Tweens ----------
  let ep = 0;
  const tw = new Set<Tween>(),
    ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2),
    back = (x: number) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
  const tween = (ms: number, f: (k: number) => void, e = ease) => new Promise<void>(res => tw.add({ t: 0, ms: (calm ? ms * 0.35 : ms) / 1000, f, e, res }));
  const toWorld = (o: T.Object3D, p: T.Vector3) => {
      mach.updateWorldMatrix(true, false);
      return o.localToWorld(p.clone());
    },
    Q0 = new T.Quaternion();
  // A ball leaves the bowl, rides the tube and waits in the cradle. The next call always uses the ball in the cradle.
  async function lift(n: number) {
    const b = balls[n],
      e = ep;
    if (!b) return;
    b.userData.in = false;
    const s = b.position.clone(),
      top = curve.getPoint(0);
    airT = 1;
    hooks.sound('suck');
    await tween(260, k => b.position.lerpVectors(s, top, k));
    if (e !== ep) return;
    await tween(
      720,
      k => {
        b.position.copy(curve.getPoint(k));
        b.rotation.z = -k * 9;
      },
      x => x * x * (3 - 2 * x),
    );
    if (e !== ep) return;
    await tween(
      160,
      k => b.position.lerpVectors(curve.getPoint(1), CUP, k),
      x => x * x,
    );
    hooks.sound('click');
  }
  // The call: the ball swings up to the front, turns its number to you, then drops into its socket.
  async function show(n: number) {
    const b = balls[n];
    if (!b) return;
    // Called before it got to the cradle (a slow or sleeping screen): it goes from there anyway.
    if (b.userData.in) cradle(n);
    const s = toWorld(b.parent!, b.position),
      k0 = SM * mach.scale.x;
    sc.attach(b);
    const q = b.quaternion.clone(),
      hero = L.hero,
      big = L.heroR;
    hooks.sound('whoosh');
    await tween(
      520,
      k => {
        b.position.lerpVectors(s, hero, k);
        b.position.y += Math.sin(k * PI) * 0.7;
        b.scale.setScalar(k0 + (big - k0) * k);
        b.quaternion.slerpQuaternions(q, Q0, k);
        b.rotateY((1 - k) * 7);
      },
      back,
    );
  }
  async function seat(n: number) {
    const b = balls[n],
      e = ep;
    if (!b) return;
    const s = b.position.clone(),
      to = board.localToWorld(socket(n).setZ(0.2)),
      k0 = b.scale.x,
      k1 = 0.275 * board.scale.x;
    await tween(420, k => {
      b.position.lerpVectors(s, to, k);
      b.position.z += Math.sin(k * PI) * 1.2;
      b.scale.setScalar(k0 + (k1 - k0) * k);
      b.rotation.y = Math.sin(k * PI) * 3;
    });
    if (e !== ep) return;
    b.rotation.set(0, 0, 0);
    board.attach(b);
    halo.visible = true;
    board.add(halo);
    halo.position.copy(b.position);
    halo.scale.setScalar(1);
    hooks.sound('click');
  }
  /** Put a ball straight in the cradle. */
  function cradle(n: number) {
    const b = balls[n];
    if (!b) return;
    b.userData.in = false;
    mach.add(b);
    b.scale.setScalar(SM);
    b.position.copy(CUP);
  }
  /** Set the board to these called balls without any show. */
  function placed(order: number[]) {
    refill();
    halo.visible = false;
    for (const n of order) {
      const b = balls[n];
      b.userData.in = false;
      board.add(b);
      b.position.copy(socket(n).setZ(0.2));
      b.scale.setScalar(0.275);
      b.rotation.set(0, 0, 0);
    }
    const last = order.at(-1);
    if (last) {
      halo.visible = true;
      board.add(halo);
      halo.position.copy(balls[last].position);
    }
  }

  // ---------- Page rectangles to room positions ----------
  let W = 1,
    H = 1,
    L: { hero: T.Vector3; heroR: number; D: number; Z: Zones | null } = { hero: new T.Vector3(), heroR: 1, D: 10, Z: null };
  const base = new T.Vector3();
  const pxCam = (x: number, y: number, d: number) => {
      const v = new T.Vector3((x / W) * 2 - 1, 1 - (y / H) * 2, 0.5).applyMatrix4(cam.projectionMatrixInverse);
      return v.multiplyScalar(-d / v.z);
    },
    unit = (d: number) => (2 * d * Math.tan((cam.fov * PI) / 360)) / H;
  function layout() {
    const r = host.getBoundingClientRect();
    W = Math.max(1, r.width);
    H = Math.max(1, r.height);
    gl.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    gl.setSize(W, H, false);
    const Z = hooks.zones(),
      s = Z.stage,
      tall = s.w / s.h < 1.75;
    const w = tall ? BW + 0.5 : BW + 3.9,
      h = tall ? BH + 3.9 : Math.max(BH + 0.75, 4.1),
      T2 = 2 * Math.tan((cam.fov * PI) / 360),
      ppu = Math.min(s.w / w, s.h / h),
      D = H / (ppu * T2),
      vh = s.h / ppu,
      vw = s.w / ppu;
    if (tall) {
      const k = Math.max(0.9, Math.min(2, (vh - BH - 0.5) / 3.9));
      mach.scale.setScalar(k);
      board.position.set(0, k * 3.85 + BH / 2 + 0.15 + Math.max(0, vh - BH - 0.5 - k * 3.85) * 0.6, -0.6);
      mach.position.set(-0.55 * k, 0, 0.9);
    } else {
      mach.scale.setScalar(1.02);
      board.position.set(1.75, Math.max(2.12, BH / 2 + 0.3), -0.3);
      mach.position.set(-BW / 2 - 0.2, 0, 0.4);
    }
    const cy = tall ? vh / 2 - 0.1 : Math.max(1.98, BH / 2 + 0.22);
    base.set(0, cy, D);
    cam.position.copy(base);
    cam.rotation.set(0, 0, 0);
    cam.aspect = W / H;
    cam.far = D + 60;
    cam.setViewOffset(W, H, W / 2 - (s.x + s.w / 2), H / 2 - (s.y + s.h / 2), W, H);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    fog.near = D;
    fog.far = D + 40;
    L.heroR = tall ? Math.min(1.9, vw * 0.16) : 1.12;
    L.hero.set(tall ? 0 : 1.2, tall ? board.position.y - BH * 0.35 : 2.15, 3);
    if (tall) L.hero.y = Math.max(L.heroR + 0.4, L.hero.y);
    key.target.position.set(0, cy, 0);
    key.position.set(13, cy + 15, 11);
    pinkL.position.set(-vw * 0.34, cy + 1, 1);
    aquaL.position.set(vw * 0.4, cy + 1.5, 1);
    beams.forEach((b, i) => {
      b.position.y = cy + vh * 0.5 + 5;
      b.position.x = (i - 2.5) * Math.max(3, vw * 0.19);
    });
    L.D = D;
    L.Z = Z;
    placePods();
    placeHand();
  }

  // ---------- Camera pods: Low Tide's video cards, one per seat, each on a lit stand ----------
  let pods: Pod[] = [];
  const podGeo = new T.BoxGeometry(1.9, 1.48, 0.1);
  function setPlayers(list: Person[]) {
    pods.forEach(p => {
      sc.remove(p.g);
      p.tex.dispose();
      p.paper.material.map?.dispose();
    });
    pods = list.map(p => {
      const c = document.createElement('canvas');
      c.width = FACE_W;
      c.height = FACE_H;
      const t = new T.CanvasTexture(c);
      t.colorSpace = T.SRGBColorSpace;
      const g = new T.Group();
      sc.add(g);
      const face = new T.MeshBasicMaterial({ map: t, fog: false, toneMapped: false });
      const card = new T.Mesh<T.BoxGeometry, T.Material[]>(podGeo, [black, black, black, black, face, black]);
      card.position.y = 1.02;
      g.add(card);
      const rim = new T.Group();
      g.add(rim);
      const rm = glow(p.ink, 1.3);
      for (const s of [-1, 1]) {
        box(2, 0.05, 0.12, rm, 0, 1.02 + s * 0.77, 0, rim);
        box(0.05, 1.59, 0.12, rm, s * 0.98, 1.02, 0, rim);
      }
      cyl(1.02, 0.9, 0.1, black, 0, 0.1, 0.3, g).scale.z = 0.55;
      const e = ring(1.0, 0.025, rm, 0, 0.15, 0.3, g);
      e.scale.y = 0.55;
      cyl(0.07, 0.1, 30, dark, 0, -15, -0.35, g, 12);
      const pc = document.createElement('canvas');
      pc.width = 150;
      pc.height = 175;
      const pt = new T.CanvasTexture(pc);
      pt.colorSpace = T.SRGBColorSpace;
      const paper = add(new T.PlaneGeometry(0.5, 0.5), new T.MeshBasicMaterial({ map: pt, fog: false }), -0.42, 0.22, 0.66, g);
      paper.rotation.x = -1.0;
      cyl(0.07, 0.09, 0.26, std({ color: p.ink, roughness: 0.25 }), 0.5, 0.28, 0.62, g, 16);
      cyl(0.05, 0.05, 0.08, chrome, 0.5, 0.45, 0.62, g, 12);
      return { p, g, x: c.getContext('2d')!, tex: t, rm, paper, px: pc.getContext('2d')!, hop: false };
    });
    if (L.Z) placePods();
    pods.forEach((_, i) => podPaper(i));
  }
  /** The little card on someone's stand. */
  function podPaper(i: number, card?: Card, called?: Set<number>) {
    const o = pods[i];
    if (!o) return;
    if (card && called) o.last = [card, called];
    const g = o.px;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#fffdf6';
    g.fillRect(0, 0, 150, 175);
    if (o.last) {
      const [cd, s] = o.last,
        [w, h] = cardSize(cd);
      g.scale(150 / w, 175 / h);
      paintCard(g, cd, { daubs: new Set(cd.n.flatMap((n, k) => (n !== null && (n === 0 || s.has(n)) ? [k] : []))), ink: o.p.ink, stamp: 'dot' });
    }
    o.paper.material.map!.needsUpdate = true;
  }
  function placePods() {
    const S = L.Z!.pods,
      on = hooks.showCams();
    pods.forEach((o, i) => {
      const z = S[i];
      o.g.visible = !!z && on;
      if (!z) return;
      const d = Math.min(L.D * 0.8, L.D - 5),
        k = (z.w * unit(d)) / 2.12;
      o.g.scale.setScalar(k);
      const v = pxCam(z.x + z.w / 2, z.y + z.h * 0.5, d);
      o.home = cam.localToWorld(v);
      o.home.y -= 0.92 * k;
      o.g.position.copy(o.home);
      o.g.rotation.y = Math.atan2(-o.home.x, L.D) * 0.9;
    });
  }
  function paintPod(o: Pod) {
    const p = o.p;
    paintFace(o.x, p, hooks.face(p.id));
    o.tex.needsUpdate = true;
    const lit = p.talking || o.hop;
    o.rm.color.set(lit ? '#ffffff' : p.ink).multiplyScalar(lit ? 1.6 : 1.2);
  }
  /** Someone's stand bounces while they call or win. */
  function hop(i: number, on = true) {
    if (pods[i]) pods[i].hop = on;
  }

  // ---------- Your cards, on a desk fixed in front of the camera ----------
  let hand: HandItem[] = [],
    look: Look = { ink: PINK, stamp: 'dot' };
  const HD = 2.4,
    desk = new T.Group(),
    ray = new T.Raycaster();
  rig.add(desk);
  const bottle = new T.Group();
  {
    const prof = (
      [
      [0, 0],
      [0.16, 0],
      [0.19, 0.03],
      [0.19, 0.1],
      [0.27, 0.16],
      [0.3, 0.22],
      [0.3, 0.82],
      [0.26, 0.9],
      [0.2, 0.93],
      [0.2, 1.02],
      [0, 1.04],
    ] as [number, number][]).map(q => new T.Vector2(...q));
    const inkM = std({ color: look.ink, roughness: 0.18, envMapIntensity: 1.2 }),
      b = new T.Mesh(new T.LatheGeometry(prof, 40), inkM);
    bottle.add(b);
    bottle.userData.ink = inkM;
    cyl(0.17, 0.17, 0.1, std({ color: '#fff', roughness: 0.9 }), 0, -0.03, 0, bottle, 24);
    const lab = tex(512, 128, g => {
      g.fillStyle = '#fffdf6';
      g.fillRect(0, 0, 512, 128);
      g.fillStyle = '#14262b';
      g.font = '52px Bungee, ' + FACE;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('DAUB', 128, 68);
      g.fillText('CLUB', 384, 68);
    });
    add(new T.CylinderGeometry(0.304, 0.304, 0.36, 40, 1, true), std({ map: lab, roughness: 0.5 }), 0, 0.5, 0, bottle);
    bottle.rotation.set(0.75, 0, -0.5);
    rig.add(bottle);
    const l = new T.PointLight('#fff', 1.6, 4);
    l.position.set(0.5, 1, -1.2);
    rig.add(l);
  }
  function setHand(cards: HandCard[]) {
    hand.forEach(h => {
      rig.remove(h.m);
      h.t.dispose();
      h.m.geometry.dispose();
    });
    hand = cards.map((c, i) => {
      const [w, h] = cardSize(c),
        cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const t = new T.CanvasTexture(cv);
      t.colorSpace = T.SRGBColorSpace;
      t.anisotropy = 8;
      const edge = new T.MeshBasicMaterial({ color: '#cfc8b4' }),
        m = new T.Mesh(new T.BoxGeometry(w / 600, h / 600, 0.02), [
          edge,
          edge,
          edge,
          edge,
          new T.MeshBasicMaterial({ map: t, toneMapped: false, transparent: true }),
          edge,
        ]);
      rig.add(m);
      m.renderOrder = 10;
      return { c, m, t, g: cv.getContext('2d')!, y: 0, up: false, drop: -1.4 - i * 0.25, k: 1 };
    });
    hand.forEach((_, i) => redraw(i));
    if (L.Z) placeHand();
  }
  function redraw(i: number) {
    const h = hand[i];
    if (!h) return;
    paintCard(h.g, h.c, { daubs: h.c.daubs, ink: look.ink, stamp: look.stamp, glow: h.c.glow ?? undefined });
    h.t.needsUpdate = true;
  }
  function placeHand() {
    const z = L.Z!.hand;
    desk.clear();
    bottle.visible = hand.length > 0 && !!z;
    hand.forEach(h => (h.m.visible = !!z));
    if (!z || !hand.length) return;
    const [cw, ch] = cardSize(hand[0].c),
      n = hand.length,
      gap = 12;
    let bestF = { f: 0, c: 1, r: n };
    for (let c = 1; c <= n; c++) {
      const r = Math.ceil(n / c),
        f = Math.min((z.w - gap * (c + 1)) / (c * cw), (z.h - gap * (r + 1)) / (r * ch));
      if (f > bestF.f) bestF = { f, c, r };
    }
    const { f, c, r } = bestF,
      u = unit(HD),
      w = cw * f,
      h = ch * f;
    const dw = c * w + (c + 1) * gap,
      dh = r * h + (r + 1) * gap,
      x0 = z.x + (z.w - dw) / 2,
      y0 = z.y + (z.h - dh) / 2,
      sh = new T.Shape(),
      a = (dw * u) / 2 + 0.01,
      b = (dh * u) / 2 + 0.01,
      q = 0.035;
    sh.moveTo(-a + q, -b);
    sh.lineTo(a - q, -b);
    sh.quadraticCurveTo(a, -b, a, -b + q);
    sh.lineTo(a, b - q);
    sh.quadraticCurveTo(a, b, a - q, b);
    sh.lineTo(-a + q, b);
    sh.quadraticCurveTo(-a, b, -a, b - q);
    sh.lineTo(-a, -b + q);
    sh.quadraticCurveTo(-a, -b, -a + q, -b);
    const o = add(
        new T.ExtrudeGeometry(sh, { depth: 0.016, bevelSize: 0.005, bevelThickness: 0.005, bevelSegments: 2 }),
        std({ color: '#10343a', roughness: 0.5, metalness: 0.2 }),
        0,
        0,
        0,
        desk,
      ),
      l = new T.Line(new T.BufferGeometry().setFromPoints(sh.getPoints(12)), new T.LineBasicMaterial({ color: AQUA }));
    l.position.z = 0.023;
    desk.add(l);
    desk.position.copy(pxCam(x0 + dw / 2, y0 + dh / 2, HD + 0.04));
    hand.forEach((o, i) => {
      const row = (i / c) | 0,
        inRow = row === r - 1 ? n - c * (r - 1) : c,
        sx = (dw - (inRow * w + (inRow - 1) * gap)) / 2;
      o.home = pxCam(x0 + sx + (i % c) * (w + gap) + w / 2, y0 + gap + row * (h + gap) + h / 2, HD);
      o.k = f * 600 * u;
      o.m.scale.setScalar(o.k);
    });
    const bx = x0 + dw + 40 < W - 20 ? x0 + dw + 40 : W + 60;
    bottle.userData.rest = pxCam(bx + 36, z.y + z.h * 0.9, HD - 0.1);
    bottle.userData.k = Math.min(0.17, f * 112 * u * 1.15);
    if (!bottle.userData.busy) bottle.position.copy(bottle.userData.rest);
    bottle.scale.setScalar(bottle.userData.k);
  }
  const cellAt = (e: PointerEvent) => {
    const r = gl.domElement.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(((e.clientX - r.left) / W) * 2 - 1, 1 - ((e.clientY - r.top) / H) * 2), cam);
    const hit = ray.intersectObjects(hand.filter(h => h.m.visible).map(h => h.m))[0];
    if (!hit || hit.face?.materialIndex !== 4) return null;
    const i = hand.findIndex(h => h.m === hit.object),
      c = hand[i].c,
      [w, h] = cardSize(c),
      x = hit.uv!.x * w,
      y = (1 - hit.uv!.y) * h,
      k = c.n.findIndex((_, k) => {
        const b = cellBox(c, k);
        return x >= b[0] && x < b[0] + b[2] && y >= b[1] && y < b[1] + b[3];
      });
    return { i, k };
  };
  gl.domElement.addEventListener('pointerdown', e => {
    const h = cellAt(e);
    if (h) return h.k >= 0 ? hooks.tapSquare(h.i, h.k) : undefined;
    const r = gl.domElement.getBoundingClientRect(),
      x = e.clientX - r.left,
      y = e.clientY - r.top,
      i = (L.Z?.pods ?? []).findIndex(z => x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h);
    if (pods[i]?.g.visible) hooks.tapPod(pods[i].p.id);
  });
  gl.domElement.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const h = cellAt(e);
    hand.forEach((o, i) => (o.up = h?.i === i));
    gl.domElement.style.cursor = h && h.k >= 0 ? 'pointer' : '';
  });
  const cellPos = (i: number, k: number) => {
    const h = hand[i],
      [w, hh] = cardSize(h.c),
      b = cellBox(h.c, k);
    return h.home!.clone().add(new T.Vector3(((b[0] + b[2] / 2 - w / 2) / 600) * h.k, (-(b[1] + b[3] / 2 - hh / 2) / 600) * h.k, 0.02));
  };
  let dabId = 0;
  /** The dauber swings over, stamps the square, and goes back to its spot. */
  async function dab(i: number, k: number) {
    if (!hand[i] || !hand[i].home) return redraw(i);
    const id = ++dabId,
      to = cellPos(i, k),
      s = bottle.position.clone();
    bottle.userData.busy = true;
    await tween(110, q => {
      if (id !== dabId) return;
      bottle.position.lerpVectors(s, to, q);
      bottle.position.z += Math.sin(q * PI) * 0.1;
    });
    redraw(i);
    hooks.sound('dab');
    spray(to);
    if (id !== dabId) return;
    const h = hand[i];
    if (h) h.y = -0.02;
    await tween(120, () => {});
    if (id !== dabId) return;
    const a = bottle.position.clone();
    await tween(260, q => {
      if (id === dabId) bottle.position.lerpVectors(a, bottle.userData.rest, q);
    });
    if (id === dabId) bottle.userData.busy = false;
  }
  const drops = new T.InstancedMesh(new T.SphereGeometry(1, 8, 6), new T.MeshBasicMaterial({ color: '#fff', toneMapped: false }), 40),
    dv: { life: number; p: T.Vector3; v: T.Vector3 }[] = [];
  drops.frustumCulled = false;
  rig.add(drops);
  let di = 0;
  for (let i = 0; i < 40; i++) {
    dv.push({ life: 0, p: new T.Vector3(), v: new T.Vector3() });
    drops.setMatrixAt(i, new T.Matrix4().makeScale(0, 0, 0));
  }
  const spray = (p: T.Vector3) => {
    if (calm) return;
    for (let i = 0; i < 8; i++) {
      const d = dv[di++ % 40],
        a = Math.random() * 6.3;
      d.life = 0.4;
      d.p.copy(p);
      d.v.set(Math.cos(a), Math.sin(a), 0.8).multiplyScalar(0.2 + Math.random() * 0.25);
    }
    drops.material.color.set(look.ink);
  };

  // ---------- Confetti ----------
  const CN = 420,
    conf = new T.InstancedMesh(new T.PlaneGeometry(0.16, 0.24), new T.MeshBasicMaterial({ side: T.DoubleSide, toneMapped: false, fog: false }), CN),
    cp: { p: T.Vector3; v: T.Vector3; r: number }[] = [];
  conf.frustumCulled = false;
  conf.visible = false;
  sc.add(conf);
  {
    const c = new T.Color(),
      pal = [PINK, AQUA, '#ffe06a', '#ffffff', '#3f7bff'];
    for (let i = 0; i < CN; i++) {
      cp.push({ p: new T.Vector3(0, -99, 0), v: new T.Vector3(), r: rnd() * 6 });
      conf.setColorAt(i, c.set(pal[i % 5]));
    }
  }
  let confT = 0;
  const party = () => {
    if (calm) return;
    conf.visible = true;
    confT = 6;
    const w = L.D * 0.5 * (W / H);
    cp.forEach((c, i) => {
      const s = i % 2 ? 1 : -1;
      c.p.set(s * w * 0.5, base.y - 2, 6 + Math.random() * 3);
      c.v.set(-s * (2 + Math.random() * 9), 6 + Math.random() * 11, (Math.random() - 0.5) * 4);
    });
  };

  // ---------- Loop ----------
  let last = 0,
    t = 0,
    pi = 0,
    paintDue = 0,
    live = false,
    dim = 0,
    dimT = 0;
  const M = new T.Matrix4(),
    E = new T.Euler(),
    QQ = new T.Quaternion(),
    SV = new T.Vector3(1, 1, 1);
  function frame(now: number) {
    if (!live) return;
    requestAnimationFrame(frame);
    step(Math.min(0.05, (now - last) / 1000 || 0.016));
    last = now;
  }
  function step(dt: number) {
    t += dt;
    for (const w of [...tw]) {
      w.t += dt;
      const k = Math.min(1, w.t / w.ms);
      w.f(w.e(k));
      if (k >= 1) {
        tw.delete(w);
        w.res();
      }
    }
    for (let i = 0; i < 2; i++) blow(dt / 2);
    if (!calm) {
      cam.position.set(base.x + Math.sin(t * 0.23) * 0.16, base.y + Math.sin(t * 0.31) * 0.08, base.z);
      beams.forEach((b, i) => {
        b.rotation.z = Math.sin(t * 0.5 + i * 1.3) * 0.42;
        b.rotation.x = Math.sin(t * 0.37 + i) * 0.2;
      });
    }
    dim += (dimT - dim) * Math.min(1, dt * 4);
    gl.toneMappingExposure = 1.1 - dim * 0.55;
    if (halo.visible) halo.scale.setScalar(1 + Math.sin(t * 5) * 0.06);
    // Every camera gets a new picture about fifteen times a second, a few of them each frame.
    paintDue = Math.min(pods.length, paintDue + pods.length * 15 * dt);
    for (; paintDue >= 1; paintDue--) {
      const o = pods[pi++ % pods.length];
      if (o.g.visible) paintPod(o);
    }
    pods.forEach(o => {
      if (o.home) o.g.position.y = o.home.y + (o.hop ? Math.abs(Math.sin(t * 7)) * 0.28 : 0);
    });
    hand.forEach((h, i) => {
      if (!h.home) return;
      h.drop += (0 - h.drop) * Math.min(1, dt * 6);
      h.y += ((h.up ? 0.04 : 0) - h.y) * Math.min(1, dt * 12);
      h.m.position.set(h.home.x, h.home.y + h.drop, h.home.z + h.y);
      h.m.rotation.x = h.up ? -0.05 : 0;
    });
    dv.forEach((d, i) => {
      if (d.life > 0) {
        d.life -= dt;
        d.p.addScaledVector(d.v, dt);
        d.v.y -= 1.2 * dt;
      }
      const s = Math.max(0, d.life) * 0.024;
      drops.setMatrixAt(i, M.makeScale(s, s, s).setPosition(d.p));
    });
    drops.instanceMatrix.needsUpdate = true;
    if (confT > 0) {
      confT -= dt;
      cp.forEach((c, i) => {
        c.v.y -= 7 * dt;
        c.v.multiplyScalar(1 - 0.9 * dt);
        c.p.addScaledVector(c.v, dt);
        c.r += dt * 6;
        conf.setMatrixAt(i, M.compose(c.p, QQ.setFromEuler(E.set(c.r, c.r * 0.7, i)), SV));
      });
      conf.instanceMatrix.needsUpdate = true;
      if (confT <= 0) conf.visible = false;
    }
    bottle.visible = bottle.visible && hand.length > 0;
    gl.render(sc, cam);
  }
  new ResizeObserver(() => live && layout()).observe(host);
  let made = 0;
  const setMode = (n: Balls) => {
    if (made === n) {
      refill();
      halo.visible = false;
      return;
    }
    made = n;
    board.add(halo);
    makeBalls(n);
    makeBoard();
    if (live) layout();
  };
  return {
    setMode,
    setPlayers,
    podPaper,
    setHand,
    redraw,
    dab,
    lift,
    show,
    seat,
    placed,
    hop,
    party,
    layout,
    cradle,
    setLook: (o: Look) => {
      look = o;
      bottle.userData.ink.color.set(o.ink);
      hand.forEach((_, i) => redraw(i));
    },
    /** How hard the blower runs, 0 to 1. */
    air: (v: number) => { airT = v; },
    /** Turn the house lights down, 0 to 1. */
    dim: (v: number) => { dimT = v; },
    /** Drop every move in progress. */
    clear: () => {
      ep++;
      tw.forEach(w => w.res());
      tw.clear();
    },
    run: (v: boolean) => {
      if (v && !live) {
        live = true;
        layout();
        last = performance.now();
        requestAnimationFrame(frame);
      }
      live = v;
    },
  };
}
