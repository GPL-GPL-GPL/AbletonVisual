import * as THREE from "three";
import type { EngineSnapshot, ModuleFrame, WorldFrame } from "../app/types";

interface PulseRing {
  mesh: THREE.Mesh;
  age: number;
  strength: number;
}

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
  private renderStatus = "Shader world live";
  private time = 0;
  private lastPulse = 0;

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

    const ambient = new THREE.AmbientLight(0xffffff, 0.48);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.4);
    keyLight.position.set(5, 8, 7);
    const rim = new THREE.PointLight(0x61d9ff, 18, 50, 2);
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
          opacity: 0.12 - index * 0.02,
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
        size: 0.06,
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.scene.add(this.particles);

    for (let index = 0; index < 10; index += 1) {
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
      this.pulseRings.push({ mesh, age: 1, strength: 0 });
    }

    window.addEventListener("resize", this.handleResize);
    this.handleResize();
  }

  dispose() {
    window.removeEventListener("resize", this.handleResize);
    this.renderer.dispose();
  }

  tick(world: WorldFrame, modules: ModuleFrame, snapshot: EngineSnapshot) {
    const dt = Math.min(0.05, this.clock.getDelta());
    this.time += dt * (0.7 + world.idle * 0.45 + world.cameraOrbit * 0.18);
    this.updateVisuals(world, modules, snapshot, dt);
    this.renderOverlay(world, modules, snapshot);

    try {
      this.renderer.render(this.scene, this.camera);
      this.setStatus(statusLabel(snapshot, this.renderStatus));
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

  private updateVisuals(world: WorldFrame, modules: ModuleFrame, snapshot: EngineSnapshot, dt: number) {
    const baseColor = colorFromHsv(world.hueBase, 0.58, 0.96);
    const accentColor = colorFromHsv(world.hueAccent, 0.72, 1);
    const auraColor = colorFromHsv(fract(world.hueBase + 0.11), 0.44, 1);
    const backgroundColor = colorFromHsv(fract(world.hueBase + 0.62), 0.6, 0.18);

    this.scene.background = backgroundColor;
    this.renderer.setClearColor(backgroundColor, 1);
    this.scene.fog = new THREE.FogExp2(backgroundColor.getHex(), 0.032 + world.idle * 0.018);

    this.coreUniforms.uTime.value = this.time;
    this.coreUniforms.uPulse.value = world.pulse;
    this.coreUniforms.uAura.value = world.aura;
    this.coreUniforms.uBloom.value = world.bloom;
    this.coreUniforms.uContrast.value = world.contrast;
    this.coreUniforms.uBaseColor.value.copy(baseColor);
    this.coreUniforms.uAccentColor.value.copy(accentColor);

    this.auraUniforms.uTime.value = this.time;
    this.auraUniforms.uAura.value = world.aura;
    this.auraUniforms.uPulse.value = world.pulse;
    this.auraUniforms.uColor.value.copy(auraColor);

    this.core.scale.setScalar(1 + world.pulse * 0.18 + world.aura * 0.12);
    this.core.rotation.x += dt * (0.16 + world.cameraOrbit * 0.24);
    this.core.rotation.y += dt * (0.24 + world.particleSparkle * 0.28);

    this.auraShell.scale.setScalar(1 + world.aura * 0.16 + world.bloom * 0.1);
    this.auraShell.rotation.y -= dt * (0.08 + world.cameraOrbit * 0.14);

    this.contourGroup.children.forEach((child, index) => {
      const ring = child as THREE.Mesh;
      ring.scale.setScalar(1 + index * 0.08 + world.contour * 0.18);
      ring.rotation.z += dt * (0.08 + index * 0.05 + world.cameraOrbit * 0.1);
      const material = ring.material as THREE.MeshBasicMaterial;
      material.color.copy(index % 2 === 0 ? accentColor : baseColor);
      material.opacity = 0.05 + world.bloom * 0.05 + (3 - index) * 0.012;
    });

    const pulsePeak = modules.pulse.hit;
    if (pulsePeak > 0.12 && pulsePeak > this.lastPulse + 0.04) {
      this.spawnPulseRing(pulsePeak);
    }
    this.lastPulse = pulsePeak;

    for (const ring of this.pulseRings) {
      if (ring.age >= 1) {
        ring.mesh.visible = false;
        continue;
      }
      ring.age += dt * (0.52 + world.blend * 0.24);
      const progress = ring.age;
      ring.mesh.visible = true;
      ring.mesh.scale.setScalar(1 + progress * (4.6 + ring.strength * 2.2));
      ring.mesh.rotation.z += dt * 0.36;
      const material = ring.mesh.material as THREE.MeshBasicMaterial;
      material.color.copy(accentColor);
      material.opacity = Math.max(0, (1 - progress) * (0.3 + ring.strength * 0.18));
    }

    const drawCount = Math.max(600, Math.floor(this.particleCount * clamp(world.particleDensity, 0.12, 1)));
    this.particles.geometry.setDrawRange(0, drawCount);
    const positionAttr = this.particles.geometry.getAttribute("position") as THREE.BufferAttribute;
    const colorAttr = this.particles.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (let index = 0; index < drawCount; index += 1) {
      const base = index * 3;
      const meta = index * 4;
      const angle = this.particleMeta[meta] + this.time * (0.09 + this.particleMeta[meta + 3] * 0.28 + world.cameraOrbit * 0.28);
      const radius = this.particleMeta[meta + 1] * (0.7 + world.particleDensity * 0.42 + world.pulse * 0.08);
      const incline = this.particleMeta[meta + 2] + Math.sin(this.time * 0.6 + index * 0.002) * world.aura * 0.18;
      const vertical = Math.sin(angle * 2.6 + this.time * 0.7) * world.bloom * 0.65;
      positionAttr.array[base] = Math.cos(angle) * Math.cos(incline) * radius;
      positionAttr.array[base + 1] = Math.sin(incline) * radius * 0.75 + vertical;
      positionAttr.array[base + 2] = Math.sin(angle) * Math.cos(incline) * radius;

      const mixAmount = clamp(0.25 + (index % 13) / 13 * world.particleSparkle, 0, 1);
      const mixed = baseColor.clone().lerp(accentColor, mixAmount);
      colorAttr.array[base] = mixed.r;
      colorAttr.array[base + 1] = mixed.g;
      colorAttr.array[base + 2] = mixed.b;
    }
    positionAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;

    const orbitAngle = this.time * 0.16 + world.sectionBlend * Math.PI * 2;
    const radius = 8.8 - world.cameraPunch * 0.7 + world.cameraOrbit * 1.8;
    this.camera.position.set(
      Math.cos(orbitAngle) * radius,
      1.6 + world.aura * 1.7 + world.cameraPunch * 0.9,
      Math.sin(orbitAngle) * radius
    );
    this.camera.lookAt(0, 0, 0);

    this.renderStatus = statusLabel(snapshot, "Shader world live");
  }

  private renderOverlay(world: WorldFrame, modules: ModuleFrame, snapshot: EngineSnapshot) {
    const ctx = this.overlayContext;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const centerX = width * 0.5;
    const centerY = height * 0.5;
    const baseRadius = Math.min(width, height) * 0.13;
    const baseColor = colorFromHsv(world.hueBase, 0.6, 1);
    const accentColor = colorFromHsv(world.hueAccent, 0.72, 1);

    ctx.clearRect(0, 0, width, height);

    const background = ctx.createRadialGradient(centerX, centerY, baseRadius * 0.5, centerX, centerY, width * 0.58);
    background.addColorStop(0, rgba(baseColor, 0.14 + world.idle * 0.06));
    background.addColorStop(0.55, rgba(accentColor, 0.04 + world.bloom * 0.03));
    background.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = rgba(accentColor, 0.22 + world.pulse * 0.08);
    ctx.lineWidth = 2.4;
    for (let index = 0; index < 5; index += 1) {
      const radius = baseRadius * (0.95 + index * 0.34 + world.pulse * 0.22);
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

    const contourCount = 96;
    ctx.strokeStyle = rgba(baseColor, 0.46 + world.bloom * 0.08);
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    for (let index = 0; index <= contourCount; index += 1) {
      const angle = (index / contourCount) * Math.PI * 2;
      const ripple =
        Math.sin(angle * 4 + this.time * 0.78) * world.aura * baseRadius * 0.18 +
        Math.sin(angle * 7 - this.time * 0.52) * modules.particles.energy * baseRadius * 0.08 +
        Math.sin(angle * 13 + this.time * 1.2) * world.contour * baseRadius * 0.04;
      const radius = baseRadius * (0.88 + world.pulse * 0.16) + ripple;
      const x = centerX + Math.cos(angle) * radius;
      const y = centerY + Math.sin(angle) * radius;
      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.closePath();
    ctx.stroke();

    const flare = ctx.createRadialGradient(centerX, centerY, baseRadius * 0.08, centerX, centerY, baseRadius * (1.85 + world.pulse * 0.34));
    flare.addColorStop(0, rgba(baseColor, 0.92));
    flare.addColorStop(0.38, rgba(accentColor, 0.24 + world.bloom * 0.16));
    flare.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = flare;
    ctx.beginPath();
    ctx.arc(centerX, centerY, baseRadius * (1.8 + world.aura * 0.22), 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '12px "Segoe UI Variable Display", "Segoe UI", sans-serif';
    ctx.fillStyle = "rgba(238,244,255,0.78)";
    ctx.fillText(
      `${snapshot.lanes.filter((lane) => lane.info.connected).length} lanes • ${snapshot.transport.sectionName ?? "Idle"} • ${snapshot.transport.bpm ? `${Math.round(snapshot.transport.bpm)} BPM` : "No BPM"}`,
      22,
      height - 26
    );
  }

  private spawnPulseRing(strength: number) {
    const ring = this.pulseRings.find((entry) => entry.age >= 1) ?? this.pulseRings[0];
    ring.age = 0;
    ring.strength = strength;
  }

  private setStatus(label: string) {
    this.statusBadge.textContent = label;
  }
}

function statusLabel(snapshot: EngineSnapshot, fallback: string) {
  const connected = snapshot.lanes.filter((lane) => lane.info.connected).length;
  const bpm = snapshot.transport.bpm ? `${Math.round(snapshot.transport.bpm)} BPM` : "No BPM";
  return connected > 0 ? `${connected} lanes • ${bpm} • ${snapshot.transport.isPlaying ? "playing" : "stopped"}` : fallback;
}

function colorFromHsv(h: number, s: number, v: number) {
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

function rgba(color: THREE.Color, alpha: number) {
  return `rgba(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)}, ${alpha})`;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function fract(value: number) {
  return value - Math.floor(value);
}

function toErrorMessage(error: unknown) {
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
      sin(position.y * 2.8 + uTime * 0.8) * (0.12 + uAura * 0.18) +
      sin(position.x * 5.4 - uTime * 1.1) * (0.05 + uPulse * 0.14)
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
    vec3 color = mix(uBaseColor, uAccentColor, bands * (0.35 + uContrast * 0.25));
    color = mix(color, uAccentColor, weave * (0.08 + uBloom * 0.18));
    color += uAccentColor * fresnel * (0.28 + uPulse * 0.3 + uBloom * 0.32);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const auraVertexShader = `
  varying vec3 vNormal;
  uniform float uTime;
  uniform float uAura;
  uniform float uPulse;

  void main() {
    vec3 displaced = position + normal * sin(position.y * 2.1 + uTime * 0.3) * (0.18 + uAura * 0.22 + uPulse * 0.08);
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
    float alpha = fresnel * (0.08 + uAura * 0.22 + uPulse * 0.05);
    gl_FragColor = vec4(uColor, alpha);
  }
`;
