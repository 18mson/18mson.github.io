import { TAU, clamp, mulberry32, smoothstep } from "./math";

/** Warna bintang: hangat (inti), putih-biru, biru, merah muda (gas di lengan), putih, emas hangat (dekat horizon). */
export const STAR_COLORS: [number, number, number][] = [
  [255, 226, 184],
  [196, 216, 255],
  [150, 184, 255],
  [255, 176, 214],
  [244, 246, 255],
  [255, 202, 128],
];
export const ALPHA_TIERS = [0.35, 0.6, 0.95];
export const BUCKETS = STAR_COLORS.length * ALPHA_TIERS.length;

export const RINGS = 32;
export const R_EH = 0.045;

/** Hitung indeks ring radial (0..RINGS-1) dengan resolusi lebih rapat di dekat lubang hitam. */
export function ringIndexForRadius(r: number): number {
  const u = clamp((r - R_EH) / (1 - R_EH), 0, 1);
  return Math.min(RINGS - 1, Math.floor(Math.pow(u, 0.55) * RINGS));
}

/** Kecepatan sudut (rad/detik) per ring: cepat di dekat lubang hitam, melandai halus ke luar. */
export const RING_OMEGA = new Float32Array(RINGS).map((_, k) => {
  const uMid = Math.pow((k + 0.5) / RINGS, 1 / 0.55);
  const r = R_EH + uMid * (1 - R_EH);
  const kepler = 0.11 * Math.pow(0.25 / Math.max(r, R_EH), 0.95);
  // Lengan luar melandai lembut mendekati kecepatan dasar agar pola spiral tetap terjaga
  const outerBlend = smoothstep((r - 0.22) / 0.55) * 0.55;
  return kepler * (1 - outerBlend) + 0.045 * outerBlend;
});

/** Koordinat dalam satuan jari-jari galaksi (1 = tepi). Disimpan terurut per bucket warna/terang. */
export interface StarField {
  count: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  size: Float32Array;
  ring: Uint8Array;
  start: Int32Array; // BUCKETS + 1
}

const ARM_ANGLES = [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2];
const ARM_WEIGHTS = [0.34, 0.16, 0.34, 0.16];
const PITCH_WIND = 2.9; // seberapa rapat lengan spiral melilit

export function buildStars(count: number, seed = 7): StarField {
  const rng = mulberry32(seed);
  const gauss = () => {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * rng());
  };

  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const z = new Float32Array(count);
  const size = new Float32Array(count);
  const ring = new Uint8Array(count);
  const bucket = new Uint8Array(count);

  const pick = (...ids: number[]) => ids[Math.floor(rng() * ids.length)];
  const alphaTier = () => {
    const t = rng();
    return t < 0.5 ? 0 : t < 0.85 ? 1 : 2;
  };

  for (let i = 0; i < count; i++) {
    const t = rng();
    let ci: number;

    if (t < 0.05) {
      // pusaran akresi tipis di sekitar horizon peristiwa, menyatu ke tonjolan pusat
      const r = 0.046 + Math.pow(rng(), 1.6) * 0.11;
      const theta = rng() * TAU;
      x[i] = r * Math.cos(theta);
      z[i] = r * Math.sin(theta);
      y[i] = gauss() * 0.004 * (r / 0.156);
      ci = r < 0.09 ? pick(5, 5, 0, 4) : pick(5, 0, 0, 4);
    } else if (t < 0.18) {
      // tonjolan pusat
      x[i] = gauss() * 0.11;
      y[i] = gauss() * 0.075;
      z[i] = gauss() * 0.11;
      ci = pick(0, 0, 0, 4);
    } else if (t < 0.28) {
      // bar memanjang di inti, seperti Bimasakti
      const bx = gauss() * 0.2;
      const bz = gauss() * 0.045;
      const c = Math.cos(0.5);
      const s = Math.sin(0.5);
      x[i] = bx * c - bz * s;
      z[i] = bx * s + bz * c;
      y[i] = gauss() * 0.02;
      ci = pick(0, 0, 4);
    } else if (t < 0.88) {
      // lengan spiral logaritmik
      let a = rng();
      let arm = 0;
      for (; arm < ARM_WEIGHTS.length - 1; arm++) {
        if (a < ARM_WEIGHTS[arm]) break;
        a -= ARM_WEIGHTS[arm];
      }
      const r = 0.1 + 0.9 * Math.pow(rng(), 1.2);
      const theta = ARM_ANGLES[arm] + Math.log(r / 0.1) * PITCH_WIND + gauss() * (0.16 + 0.22 * r);
      x[i] = r * Math.cos(theta);
      z[i] = r * Math.sin(theta);
      y[i] = gauss() * (0.012 + 0.02 * (1 - r));
      ci = r < 0.3 ? pick(0, 4, 1) : rng() < 0.12 ? 3 : pick(1, 2, 2, 4);
    } else {
      // bintang cakram di antara lengan
      const r = 0.1 + 0.9 * Math.pow(rng(), 1.15);
      const theta = rng() * TAU;
      x[i] = r * Math.cos(theta);
      z[i] = r * Math.sin(theta);
      y[i] = gauss() * 0.018;
      ci = pick(1, 2, 4);
    }

    size[i] = 0.6 + Math.pow(rng(), 3) * 1.5;

    // Bersihkan area lubang hitam di pusat galaksi: bintang yang jatuh di dalam
    // event horizon didorong keluar membentuk gugus inti & pusaran di tepi horizon
    let dCenter = Math.hypot(x[i], z[i]);
    if (dCenter < 0.047) {
      const targetR = 0.047 + rng() * 0.065;
      const push = targetR / (dCenter || 0.01);
      x[i] *= push;
      z[i] *= push;
      dCenter = targetR;
    }

    ring[i] = ringIndexForRadius(dCenter);
    bucket[i] = ci * ALPHA_TIERS.length + alphaTier();
  }

  // urutkan per bucket supaya fillStyle/alpha cukup diset sekali per kelompok
  const start = new Int32Array(BUCKETS + 1);
  for (let i = 0; i < count; i++) start[bucket[i] + 1]++;
  for (let b = 0; b < BUCKETS; b++) start[b + 1] += start[b];
  const cursor = start.slice(0, BUCKETS);

  const sx = new Float32Array(count);
  const sy = new Float32Array(count);
  const sz = new Float32Array(count);
  const ss = new Float32Array(count);
  const sr = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const j = cursor[bucket[i]]++;
    sx[j] = x[i];
    sy[j] = y[i];
    sz[j] = z[i];
    ss[j] = size[i];
    sr[j] = ring[i];
  }
  return { count, x: sx, y: sy, z: sz, size: ss, ring: sr, start };
}
