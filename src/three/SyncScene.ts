/**
 * The Sync Constellation: a live Three.js view of the sync topology.
 *
 *   • the glowing core is the server sequencer / event log
 *   • every device the person has used orbits it (cyan = this device,
 *     indigo/violet/teal = other online devices, amber = offline)
 *   • every real operation flies as a comet: device → core → other devices
 *   • conflicts and merges send a shockwave through the core
 *
 * It's driven by real engine events, not a canned animation.
 */
import * as THREE from 'three';
import gsap from 'gsap';

export interface NodeInfo {
  id: string;
  name: string;
  kind: string;
  online: boolean;
  me: boolean;
}

const COL = {
  me: new THREE.Color('#c8f169'), // signal lime
  laptop: new THREE.Color('#eeebe5'), // warm white
  tablet: new THREE.Color('#4fd1b5'), // mint
  phone: new THREE.Color('#e3c27a'), // sand
  offline: new THREE.Color('#ff8a3d'), // ember
  ok: new THREE.Color('#5fd6a2'),
  warn: new THREE.Color('#ff9f43'),
};

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.22)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const DUST_VERT = /* glsl */ `
  attribute float aScale;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSize;
  varying vec3 vColor;
  varying float vTw;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vTw = 0.55 + 0.45 * sin(uTime * 1.3 + aScale * 37.0);
    gl_PointSize = uSize * aScale * uPixelRatio * (1.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
    vColor = aColor;
  }`;

const DUST_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vTw;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(vColor, a * uOpacity * vTw);
  }`;

const CORE_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;

const CORE_FRAG = /* glsl */ `
  uniform vec3 uA;
  uniform vec3 uB;
  uniform float uPulse;
  uniform float uTime;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    float f = pow(1.0 - max(dot(vNormal, vView), 0.0), 2.4);
    float bands = 0.5 + 0.5 * sin(vNormal.y * 14.0 + uTime * 1.6);
    vec3 col = mix(uA, uB, f + bands * 0.15);
    float a = 0.12 + f * 0.95 + uPulse * 0.5;
    gl_FragColor = vec4(col * (0.6 + f * 1.4 + uPulse * 1.2), a);
  }`;

interface DevNode {
  info: NodeInfo;
  group: THREE.Group;
  dot: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  halo: THREE.Sprite;
  ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> | null;
  line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  phase: number;
  tilt: number;
  slot: number;
  label: HTMLDivElement | null;
  labelW?: number;
  dying?: boolean;
}

interface Packet {
  sprites: THREE.Sprite[];
  from: () => THREE.Vector3;
  to: () => THREE.Vector3;
  lift: number;
  t: number;
  dur: number;
  onArrive?: () => void;
}

export class SyncScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private world = new THREE.Group();
  private coreGroup = new THREE.Group();
  private coreMat: THREE.ShaderMaterial;
  private coreWire: THREE.LineSegments;
  private rings: THREE.Mesh[] = [];
  private disk: THREE.Points;
  private dustMat: THREE.ShaderMaterial;
  private diskMat: THREE.ShaderMaterial;
  private tex = glowTexture();
  private nodes = new Map<string, DevNode>();
  private packets: Packet[] = [];
  private clock = new THREE.Clock();
  private raf = 0;
  private mouse = new THREE.Vector2();
  private look = new THREE.Vector2();
  private scrollY = 0;
  private mode: 'ambient' | 'map' = 'ambient';
  private labels: HTMLElement;
  private reduced: boolean;
  private tmp = new THREE.Vector3();
  private zero = new THREE.Vector3();
  private disposed = false;
  /** Phones, touch devices and low-core machines get a lighter scene. */
  private low: boolean;
  private frame = 0;
  readonly origin = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, labels: HTMLElement, reduced: boolean) {
    this.labels = labels;
    this.reduced = reduced;
    this.low =
      window.innerWidth < 760 || (navigator.hardwareConcurrency ?? 8) <= 4 || window.matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.low, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.low ? 1 : 1.6));
    this.renderer.setClearColor(0x000000, 0);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 300);
    this.camera.position.set(0, 0, 22);
    this.scene.add(this.world);
    this.world.add(this.coreGroup);

    // ---- core: fresnel energy sphere + wire icosahedron + gyroscope rings
    this.coreMat = new THREE.ShaderMaterial({
      vertexShader: CORE_VERT,
      fragmentShader: CORE_FRAG,
      uniforms: {
        uA: { value: new THREE.Color('#4d5c17') },
        uB: { value: new THREE.Color('#e3ff9c') },
        uPulse: { value: 0 },
        uTime: { value: 0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.coreGroup.add(new THREE.Mesh(new THREE.SphereGeometry(1.5, 64, 64), this.coreMat));

    const coreGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.tex,
        color: '#a6dc3f',
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.55,
      }),
    );
    coreGlow.scale.setScalar(9);
    this.coreGroup.add(coreGlow);
    const coreHot = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.tex, color: '#f4ffd9', blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    coreHot.scale.setScalar(2.4);
    this.coreGroup.add(coreHot);

    this.coreWire = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(2.3, 1)),
      new THREE.LineBasicMaterial({ color: '#c8f169', transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending }),
    );
    this.coreGroup.add(this.coreWire);

    const ringSpecs: [number, string, number, number][] = [
      [3.2, '#c8f169', 1.1, 0.4],
      [3.9, '#ff8a3d', -0.5, 1.2],
      [4.6, '#eeebe5', 0.3, -0.7],
    ];
    for (const [r, c, rx, ry] of ringSpecs) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(r, 0.012, 8, 200),
        new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending }),
      );
      ring.rotation.set(rx, ry, 0);
      this.rings.push(ring);
      this.coreGroup.add(ring);
    }

    // ---- far dust (scene-space) and accretion disk (world-space)
    this.dustMat = this.pointsMaterial(46, 0.75);
    this.scene.add(this.makeDust(this.low ? 650 : 1600, this.dustMat));
    this.diskMat = this.pointsMaterial(60, 0.9);
    this.disk = this.makeDisk(this.low ? 420 : 900, this.diskMat);
    this.world.add(this.disk);

    this.layout();
    this.resize();
    window.addEventListener('resize', this.resize);
    window.addEventListener('pointermove', this.onPointer, { passive: true });
    window.addEventListener('scroll', this.onScroll, { passive: true });
    this.loop();
  }

  private pointsMaterial(size: number, opacity: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: this.renderer.getPixelRatio() },
        uSize: { value: size },
        uOpacity: { value: opacity },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
  }

  private palette(): THREE.Color[] {
    return ['#eeebe5', '#c9c5bc', '#8e8a82', '#c8f169', '#ffc9a3', '#ffffff'].map((c) => new THREE.Color(c));
  }

  private makeDust(n: number, mat: THREE.ShaderMaterial): THREE.Points {
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const scl = new Float32Array(n);
    const pal = this.palette();
    for (let i = 0; i < n; i++) {
      const r = 18 + Math.random() * 60;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph) * 0.6, r * Math.sin(ph) * Math.sin(th) - 20], i * 3);
      const c = pal[(Math.random() * pal.length) | 0];
      col.set([c.r, c.g, c.b], i * 3);
      scl[i] = 0.4 + Math.random() * 1.6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aScale', new THREE.BufferAttribute(scl, 1));
    return new THREE.Points(g, mat);
  }

  private makeDisk(n: number, mat: THREE.ShaderMaterial): THREE.Points {
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const scl = new Float32Array(n);
    const inner = new THREE.Color('#e3ff9c');
    const outer = new THREE.Color('#ff8a3d');
    for (let i = 0; i < n; i++) {
      const r = 3 + Math.pow(Math.random(), 0.7) * 11;
      const a = Math.random() * Math.PI * 2;
      const spread = (Math.random() - 0.5) * (0.15 + r * 0.05);
      pos.set([Math.cos(a) * r, spread, Math.sin(a) * r], i * 3);
      const c = inner.clone().lerp(outer, (r - 3) / 11);
      col.set([c.r, c.g, c.b], i * 3);
      scl[i] = 0.2 + Math.random() * 0.9;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aScale', new THREE.BufferAttribute(scl, 1));
    const p = new THREE.Points(g, mat);
    p.rotation.x = 0.42;
    return p;
  }

  // ------------------------------------------------------------------ layout
  /** Where the constellation sits: tucked to the side behind the UI, or centre stage in map mode. */
  private layout(animate = false): void {
    const w = window.innerWidth;
    const target =
      this.mode === 'map'
        ? { x: 0, y: 0, z: 0, cz: w < 760 ? 46 : 17, s: 1 }
        : w > 1100
          ? { x: 17, y: 6, z: -16, cz: 22, s: 0.85 }
          : // tablets & phones: only the starfield sits behind the UI; the core lives in Sync map
            { x: 0, y: 0, z: -20, cz: 24, s: 0.001 };
    if (animate) {
      gsap.to(this.world.position, { x: target.x, y: target.y, z: target.z, duration: 1.4, ease: 'expo.inOut' });
      gsap.to(this.world.scale, { x: target.s, y: target.s, z: target.s, duration: 1.4, ease: 'expo.inOut' });
      gsap.to(this.camera.position, { z: target.cz, duration: 1.4, ease: 'expo.inOut' });
    } else {
      this.world.position.set(target.x, target.y, target.z);
      this.world.scale.setScalar(target.s);
      this.camera.position.z = target.cz;
    }
  }

  setMode(mode: 'ambient' | 'map'): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.layout(true);
    gsap.to(this.dustMat.uniforms.uOpacity, { value: mode === 'map' ? 1 : 0.75, duration: 1.2 });
    gsap.to(this.labels, { autoAlpha: mode === 'map' ? 1 : 0, duration: 0.6, delay: mode === 'map' ? 0.8 : 0 });
  }

  private resize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!gsap.isTweening(this.world.position)) this.layout();
  };

  private onPointer = (e: PointerEvent): void => {
    this.mouse.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
  };

  private onScroll = (): void => {
    this.scrollY = window.scrollY;
  };

  // ------------------------------------------------------------------ nodes
  private colorFor(n: NodeInfo): THREE.Color {
    if (!n.online) return COL.offline;
    if (n.me) return COL.me;
    return n.kind === 'tablet' ? COL.tablet : n.kind === 'phone' ? COL.phone : COL.laptop;
  }

  setNodes(list: NodeInfo[]): void {
    const seen = new Set<string>();
    list.forEach((info, slot) => {
      seen.add(info.id);
      let n = this.nodes.get(info.id);
      const fresh = !n;
      if (!n) {
        n = this.createNode(info, slot);
        this.nodes.set(info.id, n);
      }
      n.slot = slot;
      const changed = n.info.online !== info.online || n.info.name !== info.name;
      n.info = info;
      if (fresh || changed) this.paintNode(n);
    });
    for (const [id, n] of this.nodes) {
      if (seen.has(id) || n.dying) continue;
      n.dying = true;
      gsap.to(n.group.scale, {
        x: 0,
        y: 0,
        z: 0,
        duration: 0.5,
        ease: 'back.in(2)',
        onComplete: () => {
          this.world.remove(n.group);
          this.world.remove(n.line);
          n.label?.remove();
          this.nodes.delete(id);
        },
      });
    }
  }

  private createNode(info: NodeInfo, slot: number): DevNode {
    const group = new THREE.Group();
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(info.me ? 0.34 : 0.26, 24, 24),
      new THREE.MeshBasicMaterial({ color: '#fff' }),
    );
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    halo.scale.setScalar(info.me ? 3.2 : 2.3);
    group.add(dot, halo);
    let ring: DevNode['ring'] = null;
    if (info.me) {
      ring = new THREE.Mesh(
        new THREE.RingGeometry(0.62, 0.68, 48),
        new THREE.MeshBasicMaterial({
          color: COL.me,
          transparent: true,
          opacity: 0.8,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
        }),
      );
      group.add(ring);
    }
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const line = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.world.add(group, line);
    group.scale.setScalar(0.001);
    gsap.to(group.scale, { x: 1, y: 1, z: 1, duration: 1.2, ease: 'elastic.out(1, 0.5)', delay: 0.1 + slot * 0.08 });

    const label = document.createElement('div');
    label.className = 'node-label';
    this.labels.appendChild(label);

    return {
      info,
      group,
      dot,
      halo,
      ring,
      line,
      phase: Math.random() * Math.PI * 2,
      tilt: (Math.random() - 0.5) * 1.6,
      slot,
      label,
    };
  }

  private paintNode(n: DevNode): void {
    const c = this.colorFor(n.info);
    gsap.to(n.dot.material.color, { r: c.r, g: c.g, b: c.b, duration: 0.6 });
    gsap.to(n.halo.material.color, { r: c.r, g: c.g, b: c.b, duration: 0.6 });
    gsap.to(n.halo.material, { opacity: n.info.online ? 0.95 : 0.4, duration: 0.6 });
    gsap.to(n.line.material.color, { r: c.r, g: c.g, b: c.b, duration: 0.6 });
    gsap.to(n.line.material, { opacity: n.info.online ? 0.32 : 0.07, duration: 0.6 });
    if (n.label) {
      n.label.innerHTML = `<span class="nl-dot" style="background:#${c.getHexString()}"></span><b>${escapeHtml(n.info.name)}</b><em>${
        n.info.me ? 'this device' : n.info.online ? 'online' : 'offline'
      }</em>`;
      n.labelW = n.label.offsetWidth;
    }
  }

  private nodePos(n: DevNode, t: number, out = new THREE.Vector3()): THREE.Vector3 {
    const count = Math.max(1, this.nodes.size);
    const speed = this.reduced ? 0 : 0.07;
    const a = (n.slot / count) * Math.PI * 2 + t * speed + n.phase * 0.15;
    const r = 7 + (n.slot % 2) * 1.2;
    return out.set(Math.cos(a) * r, Math.sin(a * 1.7 + n.tilt) * 1.8 + n.tilt, Math.sin(a) * r);
  }

  private posOf(id: string): () => THREE.Vector3 {
    return () => {
      const n = this.nodes.get(id);
      return n ? n.group.position.clone() : this.zero.clone();
    };
  }

  // ------------------------------------------------------------------ effects
  private spawn(from: () => THREE.Vector3, to: () => THREE.Vector3, color: THREE.Color, onArrive?: () => void, dur = 0.9): void {
    if (this.packets.length > 90) return;
    const sprites: THREE.Sprite[] = [];
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.tex,
          color,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
          opacity: 1 - i * 0.22,
        }),
      );
      s.scale.setScalar(0.9 - i * 0.18);
      this.world.add(s);
      sprites.push(s);
    }
    this.packets.push({ sprites, from, to, lift: 1 + Math.random() * 1.6, t: 0, dur, onArrive });
  }

  private flashCore(strength = 0.9, color?: THREE.Color): void {
    const u = this.coreMat.uniforms.uPulse;
    gsap.killTweensOf(u);
    gsap.fromTo(u, { value: strength }, { value: 0, duration: 1.1, ease: 'expo.out' });
    gsap.fromTo(
      this.coreGroup.scale,
      { x: 1.12, y: 1.12, z: 1.12 },
      { x: 1, y: 1, z: 1, duration: 0.9, ease: 'elastic.out(1, 0.4)' },
    );
    if (color) this.shockwave(color);
  }

  private shockwave(color: THREE.Color): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.4, 1.55, 96),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    ring.rotation.x = Math.PI / 2 - 0.42;
    this.world.add(ring);
    gsap.to(ring.scale, { x: 9, y: 9, duration: 1.6, ease: 'expo.out' });
    gsap.to(ring.material, {
      opacity: 0,
      duration: 1.6,
      ease: 'power2.out',
      onComplete: () => {
        this.world.remove(ring);
        ring.geometry.dispose();
        ring.material.dispose();
      },
    });
  }

  /** An op left `from`: fly it to the core, then fan it out to `to`. */
  pulse(from: string, to: string[], kind: 'doc' | 'user' | 'system' = 'doc'): void {
    const src = this.nodes.get(from);
    if (!src) return;
    const color = kind === 'user' ? COL.warn : kind === 'system' ? COL.ok : this.colorFor(src.info);
    this.spawn(
      this.posOf(from),
      () => this.zero.clone(),
      color,
      () => {
        this.flashCore(0.6);
        to.forEach((id, i) =>
          gsap.delayedCall(i * 0.05, () =>
            this.spawn(
              () => this.zero.clone(),
              this.posOf(id),
              color,
              () => this.nodeBlink(id),
              0.8,
            ),
          ),
        );
      },
    );
  }

  private nodeBlink(id: string): void {
    const n = this.nodes.get(id);
    if (!n) return;
    gsap.fromTo(
      n.halo.scale,
      { x: n.halo.scale.x * 1.6, y: n.halo.scale.y * 1.6 },
      { x: n.info.me ? 3.2 : 2.3, y: n.info.me ? 3.2 : 2.3, duration: 0.7, ease: 'expo.out' },
    );
  }

  /** Fresh real data landed in the log: a lime pulse through the core. */
  dataArrived(): void {
    this.flashCore(0.8, COL.me);
  }

  conflict(kind: 'merged' | 'value' | 'structural'): void {
    this.flashCore(1.4, kind === 'merged' ? COL.ok : COL.warn);
  }

  /** Session handoff: a stream of state flowing from the old device to this one. */
  handoff(from: string, to: string): void {
    for (let i = 0; i < 10; i++) {
      gsap.delayedCall(i * 0.07, () =>
        this.spawn(
          this.posOf(from),
          this.posOf(to),
          i % 2 ? COL.me : COL.tablet,
          i === 9 ? () => this.arrive(to) : undefined,
          1.1,
        ),
      );
    }
  }

  private arrive(id: string): void {
    const n = this.nodes.get(id);
    if (!n) return;
    gsap.fromTo(n.group.scale, { x: 1.8, y: 1.8, z: 1.8 }, { x: 1, y: 1, z: 1, duration: 1.2, ease: 'elastic.out(1, 0.35)' });
    this.flashCore(1);
  }

  // ------------------------------------------------------------------ frame
  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (document.hidden) return;
    // Lighter devices render at ~30fps.
    if (this.low && this.frame++ % 2) return;
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const t = this.clock.elapsedTime;
    const spin = this.reduced ? 0 : 1;

    this.coreMat.uniforms.uTime.value = t;
    this.dustMat.uniforms.uTime.value = t;
    this.diskMat.uniforms.uTime.value = t;
    this.coreWire.rotation.y += dt * 0.12 * spin;
    this.coreWire.rotation.x += dt * 0.05 * spin;
    this.rings.forEach((r, i) => (r.rotation.z += dt * (0.15 + i * 0.08) * (i % 2 ? -1 : 1) * spin));
    this.disk.rotation.y += dt * 0.05 * spin;

    // parallax: gently follow the pointer and the page scroll
    this.look.lerp(this.mouse, 0.04);
    this.world.rotation.y = this.look.x * 0.35;
    this.world.rotation.x = this.look.y * 0.18 + (this.mode === 'map' ? 0.12 : 0);
    this.camera.position.y = -Math.min(this.scrollY, 1200) * 0.004;
    this.camera.lookAt(0, this.camera.position.y, 0);

    for (const n of this.nodes.values()) {
      this.nodePos(n, t, n.group.position);
      if (n.ring) {
        n.ring.lookAt(this.camera.position);
        n.ring.scale.setScalar(1 + Math.sin(t * 3) * 0.08);
      }
      const p = n.line.geometry.attributes.position as THREE.BufferAttribute;
      p.setXYZ(0, n.group.position.x, n.group.position.y, n.group.position.z);
      p.setXYZ(1, 0, 0, 0);
      p.needsUpdate = true;
    }

    // comets along quadratic bezier arcs
    for (let i = this.packets.length - 1; i >= 0; i--) {
      const k = this.packets[i];
      k.t += dt / k.dur;
      const a = k.from();
      const b = k.to();
      const mid = this.tmp.copy(a).add(b).multiplyScalar(0.5);
      mid.y += k.lift;
      k.sprites.forEach((s, j) => {
        const tt = THREE.MathUtils.clamp(easeInOut(k.t) - j * 0.035, 0, 1);
        const u = 1 - tt;
        s.position.set(
          u * u * a.x + 2 * u * tt * mid.x + tt * tt * b.x,
          u * u * a.y + 2 * u * tt * mid.y + tt * tt * b.y,
          u * u * a.z + 2 * u * tt * mid.z + tt * tt * b.z,
        );
      });
      if (k.t >= 1) {
        k.sprites.forEach((s) => {
          this.world.remove(s);
          s.material.dispose();
        });
        this.packets.splice(i, 1);
        k.onArrive?.();
      }
    }

    this.renderer.render(this.scene, this.camera);
    this.updateLabels();
  };

  private updateLabels(): void {
    if (this.mode !== 'map') return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (const n of this.nodes.values()) {
      if (!n.label) continue;
      const v = n.group.getWorldPosition(this.tmp).project(this.camera);
      const px = ((v.x + 1) / 2) * w;
      // near the right edge, put the label on the node's left so it isn't clipped
      const lw = n.labelW || n.label.offsetWidth;
      const x = px + 14 + lw > w - 8 ? px - lw - 28 : px;
      n.label.style.transform = `translate(${x}px, ${((1 - v.y) / 2) * h}px)`;
      n.label.style.opacity = v.z < 1 ? '1' : '0';
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('pointermove', this.onPointer);
    window.removeEventListener('scroll', this.onScroll);
    this.labels.innerHTML = '';
    this.renderer.dispose();
  }
}

function easeInOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
