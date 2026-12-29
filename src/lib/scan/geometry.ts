/** Greyscale image: one byte per pixel, row by row. */
export type Gray = { data: Uint8Array; width: number; height: number };
export type Point = [number, number];
/** 3×3 perspective transform, row-major. */
export type Homography = number[];

export function rgbaToGray(rgba: Uint8Array, width: number, height: number): Gray {
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    // Integer approximation of 0.299 R + 0.587 G + 0.114 B.
    data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return { data, width, height };
}

/**
 * Stretches a dark or flat photo (dim room, grey day) so its darkest ink is near black and its
 * paper near white. The corner squares are found by a fixed margin of darkness, which a dark photo
 * can miss. Photos whose middle already uses most of the range are returned as they are.
 */
export function levelGray(g: Gray): Gray {
  const { data, width: W, height: H } = g;
  // Judged on the middle of the photo, where the sheet is: a bright window or lamp at the edge
  // would otherwise make a dark sheet look fine.
  const hist = new Uint32Array(256);
  const every = Math.max(1, Math.round(Math.sqrt((W * H) / 4 / 200_000)));
  let n = 0;
  for (let y = H >> 2; y < (H * 3) >> 2; y += every) {
    for (let x = W >> 2; x < (W * 3) >> 2; x += every) {
      hist[data[y * W + x]]++;
      n++;
    }
  }
  const at = (share: number) => {
    let seen = 0;
    for (let v = 0; v < 256; v++) if ((seen += hist[v]) >= share * n) return v;
    return 255;
  };
  const lo = at(0.01);
  const hi = at(0.99);
  if ((hi - lo >= 170 && hi >= 170) || hi - lo < 24) return g;
  // A strong lift also lifts the photo's grain, which can blur a corner square into its
  // surroundings: smooth the grain away first (3 × 3 average) when the lift is more than double.
  const source = 255 / (hi - lo) > 2 ? smooth3(g) : data;
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, Math.round(((v - lo) * 255) / (hi - lo))));
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = lut[source[i]];
  return { data: out, width: g.width, height: g.height };
}

/** Each pixel averaged with its eight neighbours (edges use the pixels that exist). */
function smooth3(g: Gray): Uint8Array {
  const { data, width: W, height: H } = g;
  const rows = new Uint16Array(W * H);
  for (let y = 0; y < H; y++) {
    const r = y * W;
    for (let x = 0; x < W; x++) {
      rows[r + x] = data[r + x] + (x > 0 ? data[r + x - 1] : data[r + x]) + (x < W - 1 ? data[r + x + 1] : data[r + x]);
    }
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const r = y * W;
    const up = y > 0 ? r - W : r;
    const down = y < H - 1 ? r + W : r;
    for (let x = 0; x < W; x++) out[r + x] = ((rows[up + x] + rows[r + x] + rows[down + x]) / 9 + 0.5) | 0;
  }
  return out;
}

/** Brightness at a fractional position (bilinear). Outside the image counts as white. */
export function sample(g: Gray, x: number, y: number): number {
  const { data, width, height } = g;
  if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return 255;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);
  const fx = x - x0;
  const fy = y - y0;
  const a = data[y0 * width + x0];
  const b = data[y0 * width + x1];
  const c = data[y1 * width + x0];
  const d = data[y1 * width + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/** Perspective transform that maps each `from` point onto the matching `to` point. */
export function homography(from: readonly Point[], to: readonly Point[]): Homography {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i];
    const [u, v] = to[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solve(a, b);
  return [...h, 1];
}

export function project(h: Homography, x: number, y: number): Point {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
}

/** Gaussian elimination with partial pivoting. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-12) throw new Error('Corner points are in a straight line');
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}
