import * as THREE from "three";
import type {
  BindingActivation,
  EngineSnapshot,
  WorldFrame
} from "../app/types";

interface PulseRing {
  mesh: THREE.Mesh;
  age: number;
  strength: number;
  decayRate: number;
  bindingId: string | null;
}

const RING_POOL_SIZE = 64;

export class WorldScene {
  readonly element: HTMLDivElement;

  private readonly statusBadge: HTMLDivElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly overlayContext: CanvasRenderingContext2D;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(46, 1, 0.1, 100);
  private readonly clock = new THREE.Clock();
  private readonly coreUniforms = {
    uTime: { value: 0 },
    uPulse: { value: 0 },
    uAura: { value: 0 },
    uBloom: { value: 0 },
    uContrast: { value: 0.3 },
    uBaseColor: { value: new THREE.Color("#6ad9ff") },
    uAccentColor: { value: new THREE.Color("#ffb85c") }
  };
  private readonly auraUniforms = {
    uTime: { value: 0 },
    uAura: { value: 0 },
    uPulse: { value: 0 },
    uColor: { value: new THREE.Color("#7ae9ff") }
  };
  private readonly core: THREE.Mesh;
  private readonly auraShell: THREE.Mesh;
  private readonly contourGroup = new THREE.Group();
  private readonly pulseRings: PulseRing[] = [];
  private readonly particles: THREE.Points;
  private readonly particlePositions: Float32Array;
  private readonly particleColors: Float32Array;
  private readonly particleMeta: Float32Array;
  private readonly particleCount = 4200;
  private readonly bindingFireTimes = new Map<string, number>();
  private renderStatus = "Idle";
  private time = 0;

  constructor() {
    this.element = document.createElement("div");
    this.element.className = "scene-shell";

    this.statusBadge = document.createElement("div");
    this.statusBadge.className = "scene-status";
    this.statusBadge.textContent = this.renderStatus;
    this.element.appendChild(this.statusBadge);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance"
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setClearColor(0x07111d, 1);
    this.renderer.domElement.className = "scene-canvas scene-webgl";
    this.element.appendChild(this.renderer.domElement);

    this.overlayCanvas = document.createElement("canvas");
    this.overlayCanvas.className = "scene-canvas scene-overlay";
    const context = this.overlayCanvas.getContext("2d");
    if (!context) {
      throw new Error("Expected 2D canvas context for scene overlay");
    }
    this.overlayContext = context;
    this.element.appendChild(this.overlayCanvas);

    this.scene.fog = new THREE.FogExp2(0x07111d, 0.04);
    this.camera.position.set(0, 2.4, 11.5);

    const ambient = new THREE.AmbientLight(0xffffff, 0.42);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
    keyLight.position.set(5, 8, 7);
    const rim = new THREE.PointLight(0x61d9ff, 14, 50, 2);
    rim.position.set(-7, 2, -4);
    this.scene.add(ambient, keyLight, rim);

    this.core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(2.2, 18),
      new THREE.ShaderMaterial({
        uniforms: this.coreUniforms,
        vertexShader: coreVertexShader,
        fragmentShader: coreFragmentShader
      })
    );
    this.scene.add(this.core);

    this.auraShell = new THREE.Mesh(
      new THREE.SphereGeometry(4.6, 64, 64),
      new THREE.ShaderMaterial({
        uniforms: this.auraUniforms,
        vertexShader: auraVertexShader,
        fragmentShader: auraFragmentShader,
        transparent: true,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.scene.add(this.auraShell);

    for (let index = 0; index < 4; index += 1) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(3 + index * 0.4, 0.025 + index * 0.01, 12, 160),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.05,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      ring.rotation.x = Math.PI * 0.5;
      this.contourGroup.add(ring);
    }
    this.scene.add(this.contourGroup);

    this.particlePositions = new Float32Array(this.particleCount * 3);
    this.particleColors = new Float32Array(this.particleCount * 3);
    this.particleMeta = new Float32Array(this.particleCount * 4);
    for (let index = 0; index < this.particleCount; index += 1) {
      const base = index * 3;
      const meta = index * 4;
      this.particleMeta[meta] = Math.random() * Math.PI * 2;
      this.particleMeta[meta + 1] = 2.2 + Math.pow(Math.random(), 0.55) * 9;
      this.particleMeta[meta + 2] = (Math.random() - 0.5) * Math.PI * 0.7;
      this.particleMeta[meta + 3] = 0.2 + Math.random() * 0.8;
      this.particlePositions[base] = 0;
      this.particlePositions[base + 1] = 0;
      this.particlePositions[base + 2] = 0;
      this.particleColors[base] = 0.4;
      this.particleColors[base + 1] = 0.7;
      this.particleColors[base + 2] = 1;
    }
    const particleGeometry = new THREE.BufferGeometry();
    particleGeometry.setAttribute("position", new THREE.BufferAttribute(this.particlePositions, 3));
    particleGeometry.setAttribute("color", new THREE.BufferAttribute(this.particleColors, 3));
    this.particles = new THREE.Points(
      particleGeometry,
      new THREE.PointsMaterial({
        size: 0.05,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.scene.add(this.particles);

    for (let index = 0; index < RING_POOL_SIZE; index += 1) {
      const mesh = new THREE.Mesh(
        new THREE.TorusGeometry(1.8, 0.04, 8, 100),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      mesh.rotation.x = Math.PI * 0.5;
      mesh.visible = false;
      this.scene.add(mesh);
      this.pulseRings.push({ mesh, age: 1, strength: 0, decayRate: 0.55, bindingId: null });
    }

    window.addEventListener("resize", this.handleResize);
    this.handleResize();
  }

  dispose() {
    window.removeEventListener("resize", this.handleResize);
    this.renderer.dispose();
  }

  tick(
    world: WorldFrame,
    activations: BindingActivation[],
    snapshot: EngineSnapshot,
    decayByBinding: Map<string, number>
  ) {
    const dt = Math.min(0.05, this.clock.getDelta());
    this.time += dt * (0.5 + world.idle * 0.35 + world.cameraOrbit * 0.18);
    this.processRingTriggers(activations, world, decayByBinding);
    this.updateVisuals(world, activations, dt);
    this.renderOverlay(world, activations, snapshot);

    try {
      this.renderer.render(this.scene, this.camera);
      this.setStatus(statusLabel(snapshot, activations));
    } catch (error) {
      this.setStatus(`Render error: ${toErrorMessage(error)}`);
    }
  }

  private readonly handleResize = () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const pixelRatio = Math.min(window.devicePixelRatio, 2);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.overlayCanvas.width = Math.floor(width * pixelRatio);
    this.overlayCanvas.height = Math.floor(height * pixelRatio);
    this.overlayCanvas.style.width = `${width}px`;
    this.overlayCanvas.style.height = `${height}px`;
    this.overlayContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  };

  private processRingTriggers(
    activations: BindingActivation[],
    world: WorldFrame,
    decayByBinding: Map<string, number>
  ) {
    for (const activation of activations) {
      if (activation.behaviorKey !== "ringEmanator" || !activation.trigger) {
        continue;
      }
      const lastFire = this.bindingFireTimes.get(activation.bindingId) ?? 0;
      if (activation.trigger.timestampMs <= lastFire) {
        continue;
      }
      this.bindingFireTimes.set(activation.bindingId, activation.trigger.timestampMs);
      const decayMs = decayByBinding.get(activation.bindingId) ?? 900;
      this.spawnPulseRing(
        activation.bindingId,
        activation.trigger.strength,
        activation.color || hexFromHsv(world.hueAccent, 0.72, 1),
        decayMs
      );
    }
  }

  private updateVisuals(world: WorldFrame, activations: BindingActivation[], dt: number) {
    const baseColor = colorFromHsv(world.hueBase, 0.5, 0.92);
    const accentColor = colorFromHsv(world.hueAccent, 0.7, 1);
    const auraColor = colorFromHsv(fract(world.hueBase + 0.11), 0.4, 1);
    const backgroundColor = colorFromHsv(fract(world.hueBase + 0.62), 0.55, 0.16);

    this.scene.background = backgroundColor;
    this.renderer.setClearColor(backgroundColor, 1);
    this.scene.fog = new THREE.FogExp2(backgroundColor.getHex(), 0.034 + world.idle * 0.02);

    const corePulse = activations
      .filter((a) => a.behaviorKey === "ringEmanator")
      .reduce((sum, a) => sum + Math.max(a.value, a.trigger ? a.trigger.strength : 0) * 0.6, 0);

    this.coreUniforms.uTime.value = this.time;
    this.coreUniforms.uPulse.value = clamp(corePulse, 0, 1.2);
    this.coreUniforms.uAura.value = world.aura;
    this.coreUniforms.uBloom.value = world.bloom;
    this.coreUniforms.uContrast.value = 0.22 + world.bloom * 0.18;
    this.coreUniforms.uBaseColor.value.copy(baseColor);
    this.coreUniforms.uAccentColor.value.copy(accentColor);

    this.auraUniforms.uTime.value = this.time;
    this.auraUniforms.uAura.value = world.aura;
    this.auraUniforms.uPulse.value = clamp(corePulse, 0, 1.2);
    this.auraUniforms.uColor.value.copy(auraColor);

    this.core.scale.setScalar(1 + corePulse * 0.16 + world.aura * 0.1);
    this.core.rotation.x += dt * (0.12 + world.cameraOrbit * 0.18);
    this.core.rotation.y += dt * (0.18 + world.particleFlutter * 0.22);

    this.auraShell.scale.setScalar(1 + world.aura * 0.14 + world.bloom * 0.08);
    this.auraShell.rotation.y -= dt * (0.06 + world.cameraOrbit * 0.12);

    const contourVisibility = clamp(0.18 + (1 - world.idle) * 0.6 + world.bloom * 0.12, 0, 1);
    this.contourGroup.children.forEach((child, index) => {
      const ring = child as THREE.Mesh;
      ring.scale.setScalar(1 + index * 0.08 + world.aura * 0.12);
      ring.rotation.z += dt * (0.05 + index * 0.03 + world.cameraOrbit * 0.08);
      const material = ring.material as THREE.MeshBasicMaterial;
      material.color.copy(index % 2 === 0 ? accentColor : baseColor);
      material.opacity = (0.04 + (3 - index) * 0.012) * contourVisibility;
    });

    for (const ring of this.pulseRings) {
      if (ring.age >= 1) {
        ring.mesh.visible = false;
        continue;
      }
      ring.age += dt * ring.decayRate;
      const progress = ring.age;
      ring.mesh.visible = true;
      ring.mesh.scale.setScalar(1 + progress * (4.6 + ring.strength * 2.2));
      ring.mesh.rotation.z += dt * 0.36;
      const material = ring.mesh.material as THREE.MeshBasicMaterial;
      material.opacity = Math.max(0, (1 - progress) * (0.32 + ring.strength * 0.2));
    }

    const drawCount = Math.max(400, Math.floor(this.particleCount * clamp(world.particleDensity, 0.1, 1)));
    this.particles.geometry.setDrawRange(0, drawCount);
    const positionAttr = this.particles.geometry.getAttribute("position") as THREE.BufferAttribute;
    const colorAttr = this.particles.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (let index = 0; index < drawCount; index += 1) {
      const base = index * 3;
      const meta = index * 4;
      const angle = this.particleMeta[meta] + this.time * (0.07 + this.particleMeta[meta + 3] * 0.22 + world.cameraOrbit * 0.22);
      const radius = this.particleMeta[meta + 1] * (0.7 + world.particleDensity * 0.3 + world.aura * 0.06);
      const incline = this.particleMeta[meta + 2] + Math.sin(this.time * 0.5 + index * 0.002) * world.aura * 0.16;
      const flutter = Math.sin(angle * 2.6 + this.time * 0.7) * world.particleFlutter * 0.45;
      positionAttr.array[base] = Math.cos(angle) * Math.cos(incline) * radius;
      positionAttr.array[base + 1] = Math.sin(incline) * radius * 0.75 + flutter;
      positionAttr.array[base + 2] = Math.sin(angle) * Math.cos(incline) * radius;

      const mixAmount = clamp(0.25 + (index % 13) / 13 * world.particleFlutter, 0, 1);
      const mixed = baseColor.clone().lerp(accentColor, mixAmount);
      colorAttr.array[base] = mixed.r;
      colorAttr.array[base + 1] = mixed.g;
      colorAttr.array[base + 2] = mixed.b;
    }
    positionAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;

    const orbitAngle = this.time * 0.16 + world.sectionBlend * Math.PI * 2;
    const radius = 8.8 - world.cameraPush * 0.7 + world.cameraOrbit * 1.4;
    this.camera.position.set(
      Math.cos(orbitAngle) * radius,
      1.6 + world.aura * 1.2 + world.cameraPush * 0.6,
      Math.sin(orbitAngle) * radius
    );
    this.camera.lookAt(0, 0, 0);
  }

  private renderOverlay(world: WorldFrame, activations: BindingActivation[], snapshot: EngineSnapshot) {
    const ctx = this.overlayContext;
    const width = window.innerWidth;
    const height = window.innerHeight;
    ctx.clearRect(0, 0, width, height);

    const energy = activations.reduce((sum, a) => sum + a.value, 0);
    const overlayStrength = clamp(world.aura + world.bloom + energy * 0.4, 0, 2);
    if (overlayStrength <= 0.18) {
      ctx.font = '11px "Segoe UI Variable Display", "Segoe UI", sans-serif';
      ctx.fillStyle = "rgba(208,220,245,0.55)";
      ctx.fillText(statusFooter(snapshot, activations), 22, height - 26);
      return;
    }

    const centerX = width * 0.5;
    const centerY = height * 0.5;
    const baseRadius = Math.min(width, height) * 0.13;
    const baseColor = colorFromHsv(world.hueBase, 0.6, 1);
    const accentColor = colorFromHsv(world.hueAccent, 0.72, 1);

    const background = ctx.createRadialGradient(centerX, centerY, baseRadius * 0.5, centerX, centerY, width * 0.58);
    background.addColorStop(0, rgba(baseColor, 0.1 + world.aura * 0.05));
    background.addColorStop(0.55, rgba(accentColor, 0.04 + world.bloom * 0.03));
    background.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = rgba(accentColor, 0.16 + overlayStrength * 0.06);
    ctx.lineWidth = 2.2;
    for (let index = 0; index < 4; index += 1) {
      const radius = baseRadius * (0.95 + index * 0.34 + world.aura * 0.18);
      ctx.beginPath();
      ctx.ellipse(
        centerX,
        centerY,
        radius,
        radius * (0.72 + index * 0.06 + world.aura * 0.05),
        this.time * 0.08 + index * 0.42,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    }

    ctx.font = '11px "Segoe UI Variable Display", "Segoe UI", sans-serif';
    ctx.fillStyle = "rgba(218,228,250,0.7)";
    ctx.fillText(statusFooter(snapshot, activations), 22, height - 26);
  }

  private spawnPulseRing(bindingId: string, strength: number, colorHex: string, decayMs: number) {
    let ring = this.pulseRings.find((entry) => entry.age >= 1);
    if (!ring) {
      ring = this.pulseRings.reduce((oldest, candidate) => (candidate.age > oldest.age ? candidate : oldest));
    }
    ring.age = 0;
    ring.strength = clamp(strength, 0, 2);
    ring.bindingId = bindingId;
    ring.decayRate = 1000 / clamp(decayMs, 50, 3000);
    const material = ring.mesh.material as THREE.MeshBasicMaterial;
    material.color.set(colorHex);
  }

  private setStatus(label: string) {
    this.statusBadge.textContent = label;
  }
}

function statusLabel(snapshot: EngineSnapshot, activations: BindingActivation[]): string {
  const connected = snapshot.lanes.filter((lane) => lane.info.connected).length;
  const bindings = activations.length;
  const bpm = snapshot.transport.bpm ? `${Math.round(snapshot.transport.bpm)} BPM` : "No BPM";
  if (connected === 0 && bindings === 0) {
    return "Idle — register lanes and add bindings";
  }
  return `${connected} lanes • ${bindings} bindings • ${bpm}`;
}

function statusFooter(snapshot: EngineSnapshot, activations: BindingActivation[]): string {
  const bpm = snapshot.transport.bpm ? `${Math.round(snapshot.transport.bpm)} BPM` : "no clock";
  const section = snapshot.transport.sectionName ?? "Idle";
  const active = activations.filter((a) => a.value > 0.05 || a.trigger).length;
  return `${snapshot.lanes.length} lanes • ${activations.length} bindings (${active} active) • ${section} • ${bpm}`;
}

function colorFromHsv(h: number, s: number, v: number): THREE.Color {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  const [r, g, b] = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [t, p, v],
    [v, p, q]
  ][i % 6];
  return new THREE.Color(r, g, b);
}

function hexFromHsv(h: number, s: number, v: number): string {
  return "#" + colorFromHsv(h, s, v).getHexString();
}

function rgba(color: THREE.Color, alpha: number): string {
  return `rgba(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)}, ${alpha})`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function fract(value: number): number {
  return value - Math.floor(value);
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

const coreVertexShader = `
  varying vec3 vNormal;
  varying vec3 vPosition;
  uniform float uTime;
  uniform float uPulse;
  uniform float uAura;

  void main() {
    vec3 displaced = position;
    displaced += normal * (
      sin(position.y * 2.8 + uTime * 0.8) * (0.08 + uAura * 0.16) +
      sin(position.x * 5.4 - uTime * 1.1) * (0.04 + uPulse * 0.12)
    );
    vNormal = normalize(normalMatrix * normal);
    vPosition = displaced;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const coreFragmentShader = `
  varying vec3 vNormal;
  varying vec3 vPosition;
  uniform float uTime;
  uniform float uPulse;
  uniform float uAura;
  uniform float uBloom;
  uniform float uContrast;
  uniform vec3 uBaseColor;
  uniform vec3 uAccentColor;

  void main() {
    float fresnel = pow(1.0 - abs(dot(normalize(vNormal), vec3(0.0, 0.0, 1.0))), 1.7);
    float bands = 0.5 + 0.5 * sin(vPosition.y * 3.1 + uTime * 0.7 + vPosition.x * 0.5);
    float weave = 0.5 + 0.5 * sin(vPosition.z * 4.9 - uTime * 0.55 + uAura * 2.0);
    vec3 color = mix(uBaseColor, uAccentColor, bands * (0.3 + uContrast * 0.22));
    color = mix(color, uAccentColor, weave * (0.06 + uBloom * 0.16));
    color += uAccentColor * fresnel * (0.22 + uPulse * 0.28 + uBloom * 0.28);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const auraVertexShader = `
  varying vec3 vNormal;
  uniform float uTime;
  uniform float uAura;
  uniform float uPulse;

  void main() {
    vec3 displaced = position + normal * sin(position.y * 2.1 + uTime * 0.3) * (0.14 + uAura * 0.2 + uPulse * 0.08);
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const auraFragmentShader = `
  varying vec3 vNormal;
  uniform vec3 uColor;
  uniform float uAura;
  uniform float uPulse;

  void main() {
    float fresnel = pow(1.0 - abs(dot(normalize(vNormal), vec3(0.0, 0.0, 1.0))), 2.3);
    float alpha = fresnel * (0.04 + uAura * 0.22 + uPulse * 0.05);
    gl_FragColor = vec4(uColor, alpha);
  }
`;
