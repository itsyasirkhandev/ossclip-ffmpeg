import type { SKRSContext2D } from "@napi-rs/canvas";

// --- Browserless Perspective 3D Projection & Mesh Renderer ---

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface PerspectiveCamera3D {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fovDeg: number;
  readonly width: number;
  readonly height: number;
  readonly near?: number;
}

export interface ProjectedPoint3D {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
  readonly scale: number;
  readonly visible: boolean;
}

export interface MeshFace3D {
  readonly indices: readonly number[];
  readonly color: string;
  readonly strokeColor?: string;
}

export interface Mesh3D {
  readonly vertices: readonly Vec3[];
  readonly faces: readonly MeshFace3D[];
}

export interface Transform3D {
  readonly position?: Vec3;
  readonly rotation?: Vec3;
  readonly scale?: Vec3 | number;
}

export interface Light3D {
  readonly direction: Vec3;
  readonly ambient?: number;
  readonly diffuse?: number;
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function buildCameraBasis(cam: PerspectiveCamera3D) {
  const forward = normalize3(sub3(cam.target, cam.position));
  const worldUp: Vec3 = Math.abs(forward.y) > 0.99 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 };
  const right = normalize3(cross3(forward, worldUp));
  const up = cross3(right, forward);
  const fovRad = (Math.max(10, Math.min(150, cam.fovDeg)) * Math.PI) / 180;
  return {
    right,
    up,
    forward,
    focal: cam.height / (2 * Math.tan(fovRad / 2)),
    near: cam.near ?? 0.1,
  };
}

/** Project a 3D world point through a perspective camera into 2D canvas coordinates. */
export function projectPoint3D(point: Vec3, cam: PerspectiveCamera3D): ProjectedPoint3D {
  const { right, up, forward, focal, near } = buildCameraBasis(cam);
  const rel = sub3(point, cam.position);
  const depth = dot3(rel, forward);
  if (depth <= near) {
    return { x: cam.width / 2, y: cam.height / 2, depth, scale: 0, visible: false };
  }
  const scale = focal / depth;
  return {
    x: cam.width / 2 + dot3(rel, right) * scale,
    y: cam.height / 2 - dot3(rel, up) * scale,
    depth,
    scale,
    visible: true,
  };
}

function rotate2D(a: number, b: number, rad: number): readonly [number, number] {
  if (rad === 0) return [a, b];
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [a * c - b * s, a * s + b * c];
}

function resolveScale3D(s: Transform3D["scale"]): Vec3 {
  if (typeof s === "number") return { x: s, y: s, z: s };
  return s ?? { x: 1, y: 1, z: 1 };
}

function applyTransform3D(v: Vec3, t?: Transform3D): Vec3 {
  if (!t) return v;
  const sc = resolveScale3D(t.scale);
  let x = v.x * sc.x;
  let y = v.y * sc.y;
  let z = v.z * sc.z;
  if (t.rotation) {
    [y, z] = rotate2D(y, z, t.rotation.x);
    [z, x] = rotate2D(z, x, t.rotation.y);
    [x, y] = rotate2D(x, y, t.rotation.z);
  }
  const pos = t.position;
  return pos ? { x: x + pos.x, y: y + pos.y, z: z + pos.z } : { x, y, z };
}

function shadeHexColor(hex: string, intensity: number): string {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  if (clean.length !== 6) return hex;
  const clamp = (n: number) => Math.min(255, Math.max(0, Math.round(n * intensity)));
  const r = clamp(Number.parseInt(clean.slice(0, 2), 16));
  const g = clamp(Number.parseInt(clean.slice(2, 4), 16));
  const b = clamp(Number.parseInt(clean.slice(4, 6), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

/** Create a 3D box mesh centered at the origin. */
export function createBoxMesh(
  width: number,
  height: number,
  depth: number,
  color = "#3b82f6",
  strokeColor?: string,
): Mesh3D {
  const hx = width / 2;
  const hy = height / 2;
  const hz = depth / 2;
  const vertices: Vec3[] = [
    { x: -hx, y: -hy, z: -hz },
    { x: hx, y: -hy, z: -hz },
    { x: hx, y: hy, z: -hz },
    { x: -hx, y: hy, z: -hz },
    { x: -hx, y: -hy, z: hz },
    { x: hx, y: -hy, z: hz },
    { x: hx, y: hy, z: hz },
    { x: -hx, y: hy, z: hz },
  ];
  const quads: readonly (readonly number[])[] = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [3, 7, 6, 2],
    [0, 4, 7, 3],
    [1, 2, 6, 5],
  ];
  return { vertices, faces: quads.map((indices) => ({ indices, color, strokeColor })) };
}

/** Create a 3D flat plane mesh lying in the XY plane. */
export function createPlaneMesh(
  width: number,
  height: number,
  color = "#1e293b",
  strokeColor?: string,
): Mesh3D {
  const hx = width / 2;
  const hy = height / 2;
  return {
    vertices: [
      { x: -hx, y: -hy, z: 0 },
      { x: hx, y: -hy, z: 0 },
      { x: hx, y: hy, z: 0 },
      { x: -hx, y: hy, z: 0 },
    ],
    faces: [{ indices: [0, 1, 2, 3], color, strokeColor }],
  };
}

/** Create a 3D cylinder mesh aligned along the Y axis. */
export function createCylinderMesh(
  radius: number,
  height: number,
  segments = 16,
  color = "#6366f1",
  strokeColor?: string,
): Mesh3D {
  const n = Math.max(6, Math.round(segments));
  const hy = height / 2;
  const ring = (y: number): Vec3[] =>
    Array.from({ length: n }, (_, i) => {
      const a = (i * Math.PI * 2) / n;
      return { x: Math.cos(a) * radius, y, z: Math.sin(a) * radius };
    });
  const vertices = [...ring(hy), ...ring(-hy)];
  const topIndices = Array.from({ length: n }, (_, i) => i);
  const bottomIndices = Array.from({ length: n }, (_, i) => n + (n - 1 - i));
  const sides: MeshFace3D[] = Array.from({ length: n }, (_, i) => {
    const next = (i + 1) % n;
    return { indices: [i, next, n + next, n + i], color, strokeColor };
  });
  return {
    vertices,
    faces: [
      ...sides,
      { indices: topIndices, color, strokeColor },
      { indices: bottomIndices, color, strokeColor },
    ],
  };
}

interface DrawableFace {
  readonly pts: readonly ProjectedPoint3D[];
  readonly avgDepth: number;
  readonly fill: string;
  readonly stroke?: string;
}

function projectDrawableFace(
  face: MeshFace3D,
  worldVerts: readonly Vec3[],
  projected: readonly ProjectedPoint3D[],
  lightDir: Vec3,
  ambient: number,
  diffuse: number,
  cull: boolean,
): DrawableFace | undefined {
  if (face.indices.length < 3) return undefined;
  const pts: ProjectedPoint3D[] = [];
  let depthSum = 0;
  for (const idx of face.indices) {
    const p = projected[idx];
    if (!p?.visible) return undefined;
    pts.push(p);
    depthSum += p.depth;
  }
  if (cull) {
    const area2 =
      (pts[1]!.x - pts[0]!.x) * (pts[2]!.y - pts[0]!.y) -
      (pts[1]!.y - pts[0]!.y) * (pts[2]!.x - pts[0]!.x);
    if (area2 > 0) return undefined;
  }
  const v0 = worldVerts[face.indices[0]!]!;
  const normal = normalize3(
    cross3(sub3(worldVerts[face.indices[1]!]!, v0), sub3(worldVerts[face.indices[2]!]!, v0)),
  );
  const intensity = Math.min(1.25, ambient + diffuse * Math.abs(dot3(normal, lightDir)));
  return {
    pts,
    avgDepth: depthSum / pts.length,
    fill: shadeHexColor(face.color, intensity),
    stroke: face.strokeColor,
  };
}

/**
 * Render a 3D mesh directly onto Skia Canvas 2D with perspective projection,
 * painter's-algorithm Z-sorting, and Lambertian directional lighting.
 */
export function renderMesh3D(
  ctx: SKRSContext2D,
  mesh: Mesh3D,
  camera: PerspectiveCamera3D,
  opts: {
    readonly transform?: Transform3D;
    readonly light?: Light3D;
    readonly cullBackfaces?: boolean;
  } = {},
): void {
  const worldVerts = mesh.vertices.map((v) => applyTransform3D(v, opts.transform));
  const projected = worldVerts.map((v) => projectPoint3D(v, camera));
  const lightDir = normalize3(opts.light?.direction ?? { x: 0.4, y: 0.8, z: -0.5 });
  const ambient = opts.light?.ambient ?? 0.35;
  const diffuse = opts.light?.diffuse ?? 0.65;
  const cull = opts.cullBackfaces ?? true;

  const drawable: DrawableFace[] = [];
  for (const face of mesh.faces) {
    const item = projectDrawableFace(face, worldVerts, projected, lightDir, ambient, diffuse, cull);
    if (item) drawable.push(item);
  }
  drawable.sort((a, b) => b.avgDepth - a.avgDepth);

  for (const item of drawable) {
    ctx.beginPath();
    ctx.moveTo(item.pts[0]!.x, item.pts[0]!.y);
    for (let i = 1; i < item.pts.length; i += 1) ctx.lineTo(item.pts[i]!.x, item.pts[i]!.y);
    ctx.closePath();
    ctx.fillStyle = item.fill;
    ctx.fill();
    if (item.stroke) {
      ctx.strokeStyle = item.stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
}

// --- Programmable Pixel Shaders & Deterministic Transitions ---

export type PixelShaderFn = (
  u: number,
  v: number,
  timeSec: number,
  r: number,
  g: number,
  b: number,
  a: number,
  outRgba: Uint8Array,
  outOffset: number,
) => void;

/**
 * Run a deterministic per-pixel fragment shader directly over an RGBA buffer
 * with zero per-pixel object allocations (supports `outBuf` reuse).
 */
function forEachPixel(
  width: number,
  height: number,
  visit: (x: number, y: number, u: number, v: number, offset: number) => void,
): void {
  const invW = width > 1 ? 1 / (width - 1) : 0;
  const invH = height > 1 ? 1 / (height - 1) : 0;
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    const v = y * invH;
    for (let x = 0; x < width; x += 1) {
      visit(x, y, x * invW, v, offset);
      offset += 4;
    }
  }
}

export function applyFragmentShader(
  rgba: Uint8Array,
  width: number,
  height: number,
  timeSec: number,
  shader: PixelShaderFn,
  outBuf?: Uint8Array,
): Uint8Array {
  const expected = width * height * 4;
  const dst = outBuf && outBuf.length === expected ? outBuf : new Uint8Array(expected);
  forEachPixel(width, height, (_x, _y, u, v, offset) => {
    shader(
      u,
      v,
      timeSec,
      rgba[offset]!,
      rgba[offset + 1]!,
      rgba[offset + 2]!,
      rgba[offset + 3]!,
      dst,
      offset,
    );
  });
  return dst;
}

export type TransitionKind =
  | "crossfade"
  | "dissolve"
  | "wipe-left"
  | "wipe-right"
  | "wipe-up"
  | "zoom-blur"
  | "crosswarp"
  | "ripple"
  | "film-burn"
  | "flash-white"
  | "book-flip"
  | "blur-slide";

interface TransitionSample {
  readonly fromOff: number;
  readonly toOff: number;
  readonly mix: number;
  readonly addR: number;
  readonly addG: number;
  readonly addB: number;
  readonly blackOut?: boolean;
}

function sampleOffset(width: number, height: number, u: number, v: number): number {
  const px = Math.max(0, Math.min(width - 1, Math.round(u * (width - 1))));
  const py = Math.max(0, Math.min(height - 1, Math.round(v * (height - 1))));
  return (py * width + px) * 4;
}

function evalBookFlip(
  width: number,
  height: number,
  u: number,
  v: number,
  p: number,
): TransitionSample {
  const isFirstHalf = p < 0.5;
  const scaleX = Math.max(0.02, isFirstHalf ? 1 - p * 2 : (p - 0.5) * 2);
  const mappedU = 0.5 + (u - 0.5) / scaleX;
  if (mappedU < 0 || mappedU > 1) {
    return { fromOff: 0, toOff: 0, mix: 0, addR: 0, addG: 0, addB: 0, blackOut: true };
  }
  const off = sampleOffset(width, height, mappedU, v);
  return { fromOff: off, toOff: off, mix: isFirstHalf ? 0 : 1, addR: 0, addG: 0, addB: 0 };
}

function evalWarpTransition(
  kind: "zoom-blur" | "crosswarp" | "ripple" | "blur-slide",
  width: number,
  height: number,
  u: number,
  v: number,
  p: number,
): TransitionSample {
  if (kind === "zoom-blur") {
    const zoom = 1 + Math.sin(p * Math.PI) * 0.25;
    const off = sampleOffset(width, height, 0.5 + (u - 0.5) / zoom, 0.5 + (v - 0.5) / zoom);
    return { fromOff: off, toOff: off, mix: p, addR: 0, addG: 0, addB: 0 };
  }
  if (kind === "crosswarp") {
    const smooth = p * p * (3 - 2 * p);
    return {
      fromOff: sampleOffset(width, height, (u - 0.5) * (1 - smooth * 0.35) + 0.5, v),
      toOff: sampleOffset(width, height, u, (v - 0.5) * (1 - (1 - smooth) * 0.35) + 0.5),
      mix: smooth,
      addR: 0,
      addG: 0,
      addB: 0,
    };
  }
  if (kind === "ripple") {
    const wave =
      Math.sin(Math.hypot(u - 0.5, v - 0.5) * 32 - p * 14) * 0.025 * Math.sin(p * Math.PI);
    return {
      fromOff: sampleOffset(width, height, u + wave, v + wave),
      toOff: sampleOffset(width, height, u - wave, v - wave),
      mix: p,
      addR: 0,
      addG: 0,
      addB: 0,
    };
  }
  const shifted = u + p;
  if (shifted < 1) {
    return {
      fromOff: sampleOffset(width, height, shifted, v),
      toOff: 0,
      mix: 0,
      addR: 0,
      addG: 0,
      addB: 0,
    };
  }
  return {
    fromOff: 0,
    toOff: sampleOffset(width, height, shifted - 1, v),
    mix: 1,
    addR: 0,
    addG: 0,
    addB: 0,
  };
}

function evalSimpleTransition(
  kind: Exclude<
    TransitionKind,
    "crossfade" | "zoom-blur" | "crosswarp" | "ripple" | "blur-slide" | "book-flip"
  >,
  x: number,
  y: number,
  u: number,
  v: number,
  p: number,
  offset: number,
): TransitionSample {
  if (kind === "dissolve") {
    const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return {
      fromOff: offset,
      toOff: offset,
      mix: h - Math.floor(h) < p ? 1 : 0,
      addR: 0,
      addG: 0,
      addB: 0,
    };
  }
  if (kind === "wipe-left") {
    return {
      fromOff: offset,
      toOff: offset,
      mix: Math.max(0, Math.min(1, (u - (1 - p) + 0.03) / 0.06)),
      addR: 0,
      addG: 0,
      addB: 0,
    };
  }
  if (kind === "wipe-right") {
    return {
      fromOff: offset,
      toOff: offset,
      mix: Math.max(0, Math.min(1, (p - u + 0.03) / 0.06)),
      addR: 0,
      addG: 0,
      addB: 0,
    };
  }
  if (kind === "wipe-up") {
    return {
      fromOff: offset,
      toOff: offset,
      mix: Math.max(0, Math.min(1, (v - (1 - p) + 0.03) / 0.06)),
      addR: 0,
      addG: 0,
      addB: 0,
    };
  }
  const flare = Math.sin(p * Math.PI);
  if (kind === "film-burn") {
    return {
      fromOff: offset,
      toOff: offset,
      mix: p,
      addR: flare * 160,
      addG: flare * 78,
      addB: flare * 20,
    };
  }
  const boost = flare * flare * 255;
  return { fromOff: offset, toOff: offset, mix: p, addR: boost, addG: boost, addB: boost };
}

function evalTransitionPixel(
  transition: Exclude<TransitionKind, "crossfade">,
  width: number,
  height: number,
  x: number,
  y: number,
  u: number,
  v: number,
  p: number,
  offset: number,
): TransitionSample {
  if (transition === "book-flip") return evalBookFlip(width, height, u, v, p);
  if (
    transition === "zoom-blur" ||
    transition === "crosswarp" ||
    transition === "ripple" ||
    transition === "blur-slide"
  ) {
    return evalWarpTransition(transition, width, height, u, v, p);
  }
  return evalSimpleTransition(transition, x, y, u, v, p, offset);
}

function blendCrossfade(
  fromRgba: Uint8Array,
  toRgba: Uint8Array,
  dst: Uint8Array,
  p: number,
): Uint8Array {
  const invP = 1 - p;
  for (let i = 0; i < dst.length; i += 4) {
    dst[i] = (fromRgba[i]! * invP + toRgba[i]! * p + 0.5) | 0;
    dst[i + 1] = (fromRgba[i + 1]! * invP + toRgba[i + 1]! * p + 0.5) | 0;
    dst[i + 2] = (fromRgba[i + 2]! * invP + toRgba[i + 2]! * p + 0.5) | 0;
    dst[i + 3] = (fromRgba[i + 3]! * invP + toRgba[i + 3]! * p + 0.5) | 0;
  }
  return dst;
}

function writeTransitionPixel(
  dst: Uint8Array,
  offset: number,
  fromRgba: Uint8Array,
  toRgba: Uint8Array,
  s: TransitionSample,
): void {
  if (s.blackOut) {
    dst[offset] = 0;
    dst[offset + 1] = 0;
    dst[offset + 2] = 0;
    dst[offset + 3] = 255;
    return;
  }
  const inv = 1 - s.mix;
  dst[offset] = Math.min(
    255,
    (fromRgba[s.fromOff]! * inv + toRgba[s.toOff]! * s.mix + s.addR + 0.5) | 0,
  );
  dst[offset + 1] = Math.min(
    255,
    (fromRgba[s.fromOff + 1]! * inv + toRgba[s.toOff + 1]! * s.mix + s.addG + 0.5) | 0,
  );
  dst[offset + 2] = Math.min(
    255,
    (fromRgba[s.fromOff + 2]! * inv + toRgba[s.toOff + 2]! * s.mix + s.addB + 0.5) | 0,
  );
  dst[offset + 3] = Math.min(
    255,
    (fromRgba[s.fromOff + 3]! * inv + toRgba[s.toOff + 3]! * s.mix + 0.5) | 0,
  );
}

/**
 * Render a deterministic transition frame between two RGBA buffers
 * (parity with `@remotion/transitions` & `@hyperframes/shader-transitions`).
 */
export function renderTransitionFrame(
  fromRgba: Uint8Array,
  toRgba: Uint8Array,
  width: number,
  height: number,
  progress: number,
  transition: TransitionKind,
  outBuf?: Uint8Array,
): Uint8Array {
  const len = width * height * 4;
  const dst = outBuf && outBuf.length === len ? outBuf : new Uint8Array(len);
  const p = Math.max(0, Math.min(1, progress));
  if (p <= 0.0001) {
    dst.set(fromRgba);
    return dst;
  }
  if (p >= 0.9999) {
    dst.set(toRgba);
    return dst;
  }
  if (transition === "crossfade") return blendCrossfade(fromRgba, toRgba, dst, p);

  forEachPixel(width, height, (x, y, u, v, offset) => {
    const s = evalTransitionPixel(transition, width, height, x, y, u, v, p, offset);
    writeTransitionPixel(dst, offset, fromRgba, toRgba, s);
  });
  return dst;
}
