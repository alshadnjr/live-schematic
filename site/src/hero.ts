import {
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshLambertMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  ShaderMaterial,
  ShadowMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { isHand, type Part } from "../../src/circuit.ts";
import type { Sim } from "../../src/sim.ts";
import { calm, tint } from "./dom.ts";
import { inkOf } from "./paint.ts";

const SCALE = 1 / 100;
const smooth = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

type Model = { part: Part; group: Group; moves: Mesh | null; delay: number; at: number; lift: number };

/** The drawing as a sheet on a table. It rolls open, its parts stand up, and pressing Start sends current through it. */
export class Hero {
  /** 0 at the top of the page, 1 when the sheet lies flat and the workbench takes over. */
  scroll = 0;
  pointer = { x: 0, y: 0 };
  onPress: (label: string) => void = () => {};
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(24, 1, 1, 100);
  private sheet: Mesh<PlaneGeometry, MeshLambertMaterial>;
  private flat: Float32Array;
  private white = new MeshLambertMaterial();
  private dark = new MeshLambertMaterial();
  private lit = new MeshLambertMaterial();
  private current: ShaderMaterial;
  private wires: Mesh;
  private models: Model[] = [];
  private motor: { group: Group; speed: number } | null = null;
  private lamps: { part: Part; mesh: Mesh }[] = [];
  private view = { x: 0, y: 0, scroll: 0 };
  private open = calm ? 1 : 0;
  private front = 0;
  private clock = 0;
  private last = 0;
  private request = 0;
  private running = false;
  private still = 0;
  private slow = 0;
  private ratio: number;
  private far: number;
  private flow: number[] = [];
  readonly canvas: HTMLCanvasElement;
  readonly sim: Sim;
  private picture: CanvasImageSource;

  constructor(canvas: HTMLCanvasElement, sim: Sim, picture: CanvasImageSource, small: boolean) {
    this.canvas = canvas;
    this.sim = sim;
    this.picture = picture;
    const { width, height } = sim.circuit;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.ratio = Math.min(devicePixelRatio, small ? 1.75 : 2);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;

    const plane = new PlaneGeometry(width * SCALE, height * SCALE, 72, 1);
    plane.rotateX(-Math.PI / 2);
    this.flat = Float32Array.from(plane.getAttribute("position").array);
    this.sheet = new Mesh(plane, new MeshLambertMaterial({ side: DoubleSide }));
    this.sheet.receiveShadow = this.sheet.castShadow = true;

    const sun = new DirectionalLight("#ffffff", 2.3);
    sun.position.set(-5, 11, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(small ? 1024 : 2048);
    sun.shadow.radius = 3;
    sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 8, bottom: -8, near: 1, far: 26 });
    const table = new Mesh(new PlaneGeometry(60, 60), new ShadowMaterial({ opacity: 0.2 }));
    table.rotation.x = -Math.PI / 2;
    table.position.y = -0.02;
    table.receiveShadow = true;

    this.current = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      uniforms: { time: { value: 0 }, front: { value: 0 }, live: { value: new Vector3() }, spark: { value: new Vector3() } },
      vertexShader:
        "attribute float far; attribute float way; varying float d; varying float w; void main() { d = far; w = way; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `uniform float time; uniform float front; uniform vec3 live; uniform vec3 spark; varying float d; varying float w;
        void main() {
          if (w == 0.0 || d > front) discard;
          float moving = abs(w) > 0.75 ? smoothstep(0.62, 0.7, fract(d * 1.6 - time * 1.8 * sign(w))) : 0.0;
          float head = smoothstep(front - 0.5, front, d);
          gl_FragColor = vec4(mix(live, spark, max(moving * 0.85, head)), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const { geometry, far } = this.ribbons();
    this.far = far;
    this.wires = new Mesh(geometry, this.current);
    this.wires.position.y = 0.012;
    this.wires.visible = false;

    this.scene.add(sun, new AmbientLight("#ffffff", 1.5), table, this.sheet, this.wires);
    this.build();
    this.retint();
    this.read();
    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
  }

  private place = (x: number, y: number): [number, number] => [(x - this.sim.circuit.width / 2) * SCALE, (y - this.sim.circuit.height / 2) * SCALE];

  /** Every wire as a flat strip that knows how far it is from the supply. */
  private ribbons() {
    const { edges, ends, nodes } = this.sim.net;
    const long = edges.map(
      (e) => (e.wire ? e.wire.path : (e.part as Part).ends).reduce((sum, p, i, all) => sum + (i ? Math.hypot(p[0] - (all[i - 1]?.[0] ?? 0), p[1] - (all[i - 1]?.[1] ?? 0)) : 0), 0) * SCALE,
    );
    const dist = new Array<number>(nodes.length).fill(1e9);
    for (const p of this.sim.circuit.parts) if (p.kind === "supply" && p.volts) dist[ends.get(p.id)?.[0] ?? 0] = 0;
    for (let again = true; again; ) {
      again = false;
      edges.forEach((e, i) => {
        for (const [from, to] of [
          [e.a, e.b],
          [e.b, e.a],
        ] as const) {
          const d = (dist[from] as number) + (long[i] as number);
          if (d < (dist[to] as number) - 1e-6) {
            dist[to] = d;
            again = true;
          }
        }
      });
    }
    const [spots, far, own, index]: [number[], number[], number[], number[]] = [[], [], [], []];
    edges.forEach((e, k) => {
      const path = e.wire ? e.wire.path : (e.part as Part).ends;
      const up = (dist[e.a] as number) <= (dist[e.b] as number);
      let d = dist[e.a] as number;
      for (let i = 1; i < path.length; i++) {
        const [a, b] = [path[i - 1], path[i]] as [[number, number], [number, number]];
        const [ax, az] = this.place(...a);
        const [bx, bz] = this.place(...b);
        const step = Math.hypot(bx - ax, bz - az) || 1e-6;
        const [ux, uz] = [((bx - ax) / step) * 0.028, ((bz - az) / step) * 0.028];
        const n = spots.length / 3;
        for (const [x, z, s] of [
          [ax - ux, az - uz, 0],
          [bx + ux, bz + uz, step],
        ] as const)
          for (const side of [1, -1]) {
            spots.push(x - uz * side, 0, z + ux * side);
            far.push(up ? d + s : d - s);
            own.push(k);
          }
        index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
        d += up ? step : -step;
      }
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(spots, 3));
    geometry.setAttribute("far", new Float32BufferAttribute(far, 1));
    geometry.setAttribute("way", new Float32BufferAttribute(new Float32Array(far.length), 1));
    geometry.setIndex(index);
    geometry.userData.own = own;
    geometry.userData.up = edges.map((e) => (dist[e.a] as number) <= (dist[e.b] as number));
    return { geometry, far: Math.max(...far) };
  }

  /** Takes over what the simulator says: where there is voltage, and which way current runs. */
  read() {
    const { edges } = this.sim.net;
    const volts = this.sim.volts.map(([re, im]) => Math.hypot(re, im));
    const { own, up } = this.wires.geometry.userData as { own: number[]; up: boolean[] };
    const flow = edges.map((e, i) => {
      const load = e.part && !this.sim.closed(e.part);
      if (load || (e.part && ["coil", "timer", "lamp", "load"].includes(e.part.kind))) return 0;
      const way = (this.sim.flow[i] ?? 0) * (up[i] ? 1 : -1);
      return way || ((volts[e.a] ?? 0) > 10 && (volts[e.b] ?? 0) > 10 ? 0.5 : 0);
    });
    if (flow.every((v, i) => v === this.flow[i])) return this.go();
    const was = this.flow.filter(Boolean).length;
    this.flow = flow;
    const way = this.wires.geometry.getAttribute("way") as Float32BufferAttribute;
    own.forEach((k, i) => {
      way.setX(i, flow[k] as number);
    });
    way.needsUpdate = true;
    // New current runs out from the supply. What was already live stays lit.
    if (flow.filter(Boolean).length > was + 8 && !calm) this.front = Math.min(this.front, this.far * 0.25);
    this.go();
  }

  private build() {
    const small = (g: BufferGeometry, m: MeshLambertMaterial, y: number, group: Group, x = 0, z = 0) => {
      const mesh = new Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    const { width } = this.sim.circuit;
    for (const part of this.sim.circuit.parts) {
      const [x, y, w, h] = part.box;
      const group = new Group();
      const [px, pz] = this.place(x + w / 2, y + h / 2);
      group.position.set(px, 0, pz);
      let moves: Mesh | null = null;
      if (part.kind.startsWith("button")) {
        const start = part.kind.endsWith("no");
        small(new CylinderGeometry(0.4, 0.43, 0.2, 40), this.dark, 0.1, group);
        moves = small(new CylinderGeometry(0.29, 0.29, 0.3, 40), start ? this.lit : this.white, 0.33, group);
      } else if (part.kind === "coil") {
        small(new BoxGeometry(0.72, 0.42, 0.62), this.white, 0.21, group);
        small(new BoxGeometry(0.78, 0.1, 0.68), this.dark, 0.05, group);
        moves = small(new BoxGeometry(0.44, 0.24, 0.3), this.dark, 0.54, group);
      } else if (part.kind.startsWith("contact")) {
        small(new BoxGeometry(0.34, 0.16, 0.5), this.white, 0.08, group);
        moves = small(new BoxGeometry(0.1, 0.12, 0.36), this.dark, 0.28, group);
      } else if (part.kind === "switch-nc" || part.kind === "switch-no") {
        small(new BoxGeometry(0.46, 0.26, 0.5), this.dark, 0.13, group);
        small(new CylinderGeometry(0.06, 0.06, 0.3, 16), this.white, 0.38, group);
      } else if (part.kind === "fuse") {
        const body = small(new CylinderGeometry(0.13, 0.13, 0.4, 24), this.white, 0.16, group);
        body.rotation.x = Math.PI / 2;
        for (const z of [-0.23, 0.23]) small(new CylinderGeometry(0.15, 0.15, 0.09, 24), this.dark, 0.16, group, 0, z).rotation.x = Math.PI / 2;
      } else if (part.kind === "link") small(new BoxGeometry(0.34, 0.2, 0.44), this.dark, 0.1, group);
      else if (part.kind === "lamp") {
        small(new CylinderGeometry(0.24, 0.27, 0.16, 32), this.dark, 0.08, group);
        const mesh = small(new SphereGeometry(0.2, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), this.white, 0.16, group);
        this.lamps.push({ part, mesh });
      } else if (part.kind === "supply") small(new CylinderGeometry(0.08, 0.1, 0.24, 20), this.dark, 0.12, group);
      else if (part.kind === "motor") {
        group.position.z = this.place(0, y + 70)[1];
        const profile = [
          [0, 0],
          [0.62, 0],
          [0.62, 0.12],
          [0.52, 0.12],
        ];
        for (let i = 0; i < 6; i++) profile.push([0.52, 0.2 + i * 0.13], [0.58, 0.2 + i * 0.13], [0.58, 0.27 + i * 0.13], [0.52, 0.27 + i * 0.13]);
        profile.push([0.52, 1.05], [0.36, 1.13], [0, 1.13]);
        small(
          new LatheGeometry(
            profile.map(([r, t]) => new Vector2(r, t)),
            48,
          ),
          this.white,
          0,
          group,
        );
        small(new CylinderGeometry(0.07, 0.07, 0.26, 20), this.dark, 1.24, group);
        const turn = new Group();
        turn.position.y = 1.36;
        small(new CylinderGeometry(0.17, 0.17, 0.1, 32), this.dark, 0, turn);
        for (let i = 0; i < 3; i++) {
          const blade = small(new BoxGeometry(0.46, 0.03, 0.2), i ? this.dark : this.lit, 0, turn);
          blade.geometry.translate(0.34, 0, 0);
          blade.rotation.set(0.35, (i * Math.PI * 2) / 3, 0, "YXZ");
        }
        group.add(turn);
        this.motor = { group: turn, speed: 0 };
      }
      group.scale.setScalar(calm ? 1 : 0.001);
      this.scene.add(group);
      this.models.push({ part, group, moves, delay: 0.75 + (x / width) * 0.75, at: moves?.position.y ?? 0, lift: 0 });
    }
  }

  retint() {
    const { paper, ink, live } = tint();
    const { width, height } = this.sim.circuit;
    const canvas = Object.assign(document.createElement("canvas"), { width, height });
    const g = canvas.getContext("2d") as CanvasRenderingContext2D;
    g.fillStyle = paper;
    g.fillRect(0, 0, width, height);
    g.drawImage(inkOf(this.picture, width, height, ink), 0, 0);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    this.sheet.material.map?.dispose();
    this.sheet.material.map = texture;
    this.sheet.material.needsUpdate = true;
    const dark = document.documentElement.dataset.print === "blue";
    this.white.color.set(dark ? "#e6ecff" : "#ffffff");
    this.dark.color.set(dark ? "#8ea6ef" : ink);
    this.lit.color.set(live);
    const set = (name: string, c: string) => {
      const colour = this.lit.color.clone().set(c);
      this.current.uniforms[name]?.value.set(colour.r, colour.g, colour.b);
    };
    set("live", live);
    set("spark", dark ? "#fff3d6" : "#ffd9b8");
    this.go();
  }

  resize(width: number, height: number) {
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.makeRoom(width, height);
    this.go();
  }
  /** Boxes in the picture that the sheet stays clear of, as x, y, width, height. */
  words: [number, number, number, number][] = [];
  private room = 0;
  private makeRoom(width: number, height: number) {
    const view = { ...this.view };
    Object.assign(this.view, { x: 0, y: 0, scroll: 0 });
    const { width: w, height: h } = this.sim.circuit;
    const edges = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].flatMap((k): [number, number][] => [
      [k * w, 0],
      [0, k * h],
    ]);
    const covers = () =>
      edges.some(([x, y]) => {
        const [px, pz] = this.place(x, y);
        const p = new Vector3(px, 0, pz).project(this.camera);
        const [sx, sy] = [((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height];
        return this.words.some(([a, b, c, d]) => sx > a - 12 && sx < a + c + 12 && sy > b - 12 && sy < b + d + 12);
      });
    this.room = 0;
    this.aim();
    this.camera.updateMatrixWorld();
    while (this.room < 6 && covers()) {
      this.room += 0.25;
      this.aim();
      this.camera.updateMatrixWorld();
    }
    Object.assign(this.view, view);
  }

  /** The button or switch under the pointer, if there is one. */
  pick(x: number, y: number): string | null {
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(x, y), this.camera);
    let best: { label: string; far: number } | null = null;
    for (const { part, group } of this.models) {
      if (!isHand(part.kind)) continue;
      const far = ray.ray.distanceToPoint(group.position);
      if (far < 0.75 && far < (best?.far ?? 9)) best = { label: part.label, far };
    }
    return best?.label ?? null;
  }

  show(on: boolean) {
    if (on === this.running) return;
    this.running = on;
    this.last = 0;
    if (on) this.go();
    else cancelAnimationFrame(this.request);
    if (!on) this.request = 0;
  }
  go() {
    this.still = 0;
    if (this.running && !this.request) this.request = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    this.request = 0;
    const real = this.last ? (now - this.last) / 1000 : 0.016;
    this.last = now;
    const dt = Math.min(0.05, real);
    this.clock += dt;
    // A slow graphics card gets fewer pixels, not fewer pictures.
    this.slow = real > 0.03 ? this.slow + 1 : Math.max(0, this.slow - 1);
    if (this.slow > 24 && this.ratio > 0.8) {
      this.ratio = Math.max(0.8, this.ratio * 0.8);
      this.slow = 0;
      const { clientWidth, clientHeight } = this.canvas;
      this.resize(clientWidth, clientHeight);
    }
    if (this.open < 1) this.roll(dt);

    const entered = calm ? 9 : this.clock;
    let moving = this.open < 1 || entered < 2.6;
    for (const m of this.models) {
      const up = ease((entered - m.delay) / 0.6);
      m.group.scale.set(0.6 + up * 0.4, Math.max(0.001, up), 0.6 + up * 0.4);
      m.group.visible = up > 0;
      if (!m.moves) continue;
      const down = m.part.kind === "coil" ? this.sim.on.has(m.part.label) : m.part.kind.startsWith("contact") ? this.sim.on.has(m.part.label) : this.sim.held.has(m.part.label);
      const goal = down ? 0.14 : 0;
      m.lift = calm ? goal : smooth(m.lift, goal, 26, dt);
      m.moves.position.y = m.at - m.lift;
    }
    if (this.motor) {
      const { speed } = this.motor;
      const goal = [...this.sim.turning.values()][0] ?? 0;
      this.motor.speed = smooth(speed, goal * 13, goal ? 1.6 : 1.1, dt);
      if (!calm) this.motor.group.rotation.y -= this.motor.speed * dt;
      if (Math.abs(this.motor.speed) > 0.05) moving = true;
    }
    for (const { part, mesh } of this.lamps) mesh.material = this.sim.working.has(part.id) ? this.lit : this.white;
    const powered = this.flow.some(Boolean) && this.open >= 1 && entered > 1.4;
    this.wires.visible = powered;
    if (powered) {
      this.front = calm ? this.far + 1 : Math.min(this.far + 1, this.front + dt * (6 + this.front * 1.6));
      this.current.uniforms.time!.value = calm ? 0 : this.clock;
      this.current.uniforms.front!.value = this.front;
      moving = true;
    }

    this.view.x = smooth(this.view.x, this.pointer.x, 5, dt);
    this.view.y = smooth(this.view.y, this.pointer.y, 5, dt);
    this.view.scroll = calm ? this.scroll : smooth(this.view.scroll, this.scroll, 14, dt);
    if (Math.abs(this.view.x - this.pointer.x) + Math.abs(this.view.y - this.pointer.y) + Math.abs(this.view.scroll - this.scroll) > 0.002) moving = true;
    this.aim();
    this.renderer.render(this.scene, this.camera);
    this.still = moving && !calm ? 0 : this.still + 1;
    if (this.running && this.still < 3) this.request = requestAnimationFrame(this.frame);
  };

  /** A rolled up drawing opens from left to right. What is still rolled lies around a tube. */
  private roll(dt: number) {
    this.open = Math.min(1, this.open + dt / 1.15);
    const share = this.open < 0.5 ? 2 * this.open ** 2 : 1 - (2 - 2 * this.open) ** 2 / 2;
    const half = (this.sim.circuit.width * SCALE) / 2;
    const edge = -half + share * half * 2.02;
    const place = this.sheet.geometry.getAttribute("position");
    for (let i = 0; i < place.count; i++) {
      const x = this.flat[i * 3] as number;
      const over = x - edge;
      if (over <= 0 || share >= 1) {
        place.setXYZ(i, x, 0, this.flat[i * 3 + 2] as number);
        continue;
      }
      const r = 0.3 + (half * 2 - over) * 0.012;
      const a = over / r;
      place.setXYZ(i, edge + Math.sin(a) * r, r - Math.cos(a) * r + 0.001 * a, this.flat[i * 3 + 2] as number);
    }
    place.needsUpdate = true;
    this.sheet.geometry.computeVertexNormals();
  }

  /** The camera starts low beside the table, and ends straight above the sheet. */
  private aim() {
    const s = this.view.scroll;
    const tall = this.camera.aspect < 0.9;
    const tilt = (tall ? 0.86 : 0.72) + s * (1.5 - (tall ? 0.86 : 0.72)) + this.view.y * -0.04 * (1 - s);
    const turn = (tall ? -0.32 : -0.42) * (1 - s) + this.view.x * 0.09 * (1 - s);
    const far = tall ? 43 - s * 6 : 33 - s * 4;
    // The words stand at the top left, so the sheet lies lower and to the right.
    const aside = 5 + Math.min(3, Math.max(0, 2 - this.camera.aspect) * 6);
    const [tx, tz] = tall ? [-2.9 * (1 - s), -(4.9 + this.room) * (1 - s)] : [-(aside + this.room) * (1 - s), -2.4 * (1 - s)];
    this.camera.position.set(tx + Math.sin(turn) * Math.cos(tilt) * far, Math.sin(tilt) * far, tz + Math.cos(turn) * Math.cos(tilt) * far);
    this.camera.lookAt(tx, 0, tz);
    this.camera.updateProjectionMatrix();
  }
}
