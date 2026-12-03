/** Pixel art on its own grid: one entry per dot. Alpha is 0 or 255. */
export type Dots = { width: number; height: number; data: Uint8ClampedArray };
export type Color = [number, number, number];

export function blank(width: number, height: number): Dots {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

export function bounds(art: Dots) {
  let [top, left, right, bottom] = [art.height, art.width, -1, -1];
  for (let y = 0; y < art.height; y++) {
    for (let x = 0; x < art.width; x++) {
      if (!art.data[(y * art.width + x) * 4 + 3]) continue;
      if (y < top) top = y;
      if (x < left) left = x;
      if (x > right) right = x;
      bottom = y;
    }
  }
  return bottom < 0 ? null : { top, left, right, bottom, width: right - left + 1, height: bottom - top + 1 };
}

/** Where the drawn dots of a blown-up picture start, so cells do not straddle two dots. */
function gridStart(art: Dots, size: number, axis: "x" | "y") {
  const { width, height, data } = art;
  const steps = Math.max(1, Math.round(size));
  const score = new Float64Array(steps);
  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const at = (y * width + x) * 4;
      const before = axis === "x" ? at - 4 : at - width * 4;
      if (data[at + 3] < 128 || data[before + 3] < 128) continue;
      const change = Math.abs(data[at] - data[before]) + Math.abs(data[at + 1] - data[before + 1]) + Math.abs(data[at + 2] - data[before + 2]);
      if (change > 40) score[Math.floor((((axis === "x" ? x : y) % size) / size) * steps)] += change;
    }
  }
  return (score.indexOf(Math.max(...score)) / steps) * size;
}

/** Top left corner of the first dot, in pixels. */
export function gridOrigin(art: Dots, size: number): [number, number] {
  return size <= 1 ? [0, 0] : [gridStart(art, size, "x") - size, gridStart(art, size, "y") - size];
}

/** Redraws a large picture with one dot per `size` pixels. */
export function toDots(art: Dots, size: number, [startX, startY] = gridOrigin(art, size)): Dots {
  if (size <= 1) return art;
  const out = blank(Math.ceil(art.width / size) + 1, Math.ceil(art.height / size) + 1);
  for (let row = 0; row < out.height; row++) {
    for (let column = 0; column < out.width; column++) {
      const x0 = startX + column * size;
      const y0 = startY + row * size;
      let [r, g, b, filled, seen, weight] = [0, 0, 0, 0, 0, 0];
      for (let y = Math.max(0, Math.round(y0)); y < Math.min(art.height, Math.round(y0 + size)); y++) {
        for (let x = Math.max(0, Math.round(x0)); x < Math.min(art.width, Math.round(x0 + size)); x++) {
          seen += 1;
          const at = (y * art.width + x) * 4;
          if (art.data[at + 3] < 128) continue;
          filled += 1;
          // The middle of a dot is its true color; the rim is mixed with its neighbors.
          const off = Math.max(Math.abs(x + 0.5 - x0 - size / 2), Math.abs(y + 0.5 - y0 - size / 2)) / size;
          const share = off < 0.3 ? 1 : 0.1;
          r += art.data[at] * share;
          g += art.data[at + 1] * share;
          b += art.data[at + 2] * share;
          weight += share;
        }
      }
      if (filled * 2 <= seen || !weight) continue;
      out.data.set([r / weight, g / weight, b / weight, 255], (row * out.width + column) * 4);
    }
  }
  return tidy(out);
}

/** Drops loose specks and closes pinholes. */
export function tidy(art: Dots): Dots {
  const { width, height } = art;
  const out: Dots = { width, height, data: art.data.slice() };
  const seen = new Uint8Array(width * height);
  for (let start = 0; start < seen.length; start++) {
    if (seen[start]) continue;
    const solid = out.data[start * 4 + 3] > 0;
    const part = [start];
    seen[start] = 1;
    let edge = false;
    const rim: number[] = [];
    for (let i = 0; i < part.length; i++) {
      const x = part[i] % width;
      const y = (part[i] - x) / width;
      if (!x || !y || x === width - 1 || y === height - 1) edge = true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], ...(solid ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] : [])]) {
        if (x + dx < 0 || y + dy < 0 || x + dx >= width || y + dy >= height) continue;
        const next = (y + dy) * width + x + dx;
        if (out.data[next * 4 + 3] > 0 !== solid) rim.push(next);
        else if (!seen[next]) {
          seen[next] = 1;
          part.push(next);
        }
      }
    }
    if (solid && part.length < 12) for (const dot of part) out.data[dot * 4 + 3] = 0;
    if (!solid && !edge && part.length <= 3) {
      for (const dot of part) out.data.set(out.data.subarray(rim[0] * 4, rim[0] * 4 + 4), dot * 4);
    }
  }
  return out;
}

const apart = (a: ArrayLike<number>, at: number, color: Color) =>
  2 * (a[at] - color[0]) ** 2 + 4 * (a[at + 1] - color[1]) ** 2 + 3 * (a[at + 2] - color[2]) ** 2;

function nearest(data: ArrayLike<number>, at: number, colors: Color[]) {
  let best = 0;
  let least = Infinity;
  for (let i = 0; i < colors.length; i++) {
    const far = apart(data, at, colors[i]);
    if (far < least) [least, best] = [far, i];
  }
  return best;
}

/** The few colors that describe all these pictures best. */
export function palette(arts: Dots[], count: number): Color[] {
  const bins = new Map<number, [number, number, number, number]>();
  for (const { data } of arts) {
    for (let at = 0; at < data.length; at += 4) {
      if (!data[at + 3]) continue;
      const id = ((data[at] >> 3) << 10) | ((data[at + 1] >> 3) << 5) | (data[at + 2] >> 3);
      const bin = bins.get(id) ?? [0, 0, 0, 0];
      bins.set(id, [bin[0] + data[at], bin[1] + data[at + 1], bin[2] + data[at + 2], bin[3] + 1]);
    }
  }
  const points = [...bins.values()].map(([r, g, b, n]) => ({ color: [r / n, g / n, b / n] as Color, n }));
  if (points.length <= count) return points.map((point) => point.color);
  // Start from common colors that are far from each other, then let each settle on its group's average.
  const colors: Color[] = [points.reduce((a, b) => (b.n > a.n ? b : a)).color];
  const far = points.map((point) => apart(point.color, 0, colors[0]));
  while (colors.length < count) {
    let pick = 0;
    for (let i = 1; i < points.length; i++) if (far[i] * Math.sqrt(points[i].n) > far[pick] * Math.sqrt(points[pick].n)) pick = i;
    colors.push(points[pick].color);
    points.forEach((point, i) => { far[i] = Math.min(far[i], apart(point.color, 0, points[pick].color)); });
  }
  for (let round = 0; round < 8; round++) {
    const sums = colors.map(() => [0, 0, 0, 0]);
    for (const { color, n } of points) {
      const sum = sums[nearest(color, 0, colors)];
      color.forEach((value, i) => { sum[i] += value * n; });
      sum[3] += n;
    }
    sums.forEach((sum, i) => { if (sum[3]) colors[i] = [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]]; });
  }
  return colors.map((color) => color.map(Math.round) as Color);
}

/** Oklab, with hue counted more than brightness, so a pale yellow never turns into a pale green. */
function eye(data: ArrayLike<number>, at: number): Color {
  const [r, g, b] = [data[at], data[at + 1], data[at + 2]].map((value) => (value / 255) ** 2.2);
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
  const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
  const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 2.2 * (1.978 * l - 2.4286 * m + 0.4506 * s), 2.2 * (0.0259 * l + 0.7828 * m - 0.8087 * s)];
}

export function recolor(art: Dots, colors: Color[]): Dots {
  const data = art.data.slice();
  const seen = colors.map((color) => eye(color, 0));
  if (colors.length) {
    for (let at = 0; at < data.length; at += 4) {
      if (!data[at + 3]) continue;
      const dot = eye(data, at);
      let best = 0;
      let least = Infinity;
      seen.forEach((color, i) => {
        const far = (color[0] - dot[0]) ** 2 + (color[1] - dot[1]) ** 2 + (color[2] - dot[2]) ** 2;
        if (far < least) [least, best] = [far, i];
      });
      data.set(colors[best], at);
    }
  }
  return { ...art, data };
}

export function enlarge(art: Dots, scale: number): Dots {
  const out = blank(art.width * scale, art.height * scale);
  const from = new Uint32Array(art.data.buffer, art.data.byteOffset, art.width * art.height);
  const to = new Uint32Array(out.data.buffer);
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) to[y * out.width + x] = from[Math.floor(y / scale) * art.width + Math.floor(x / scale)];
  }
  return out;
}
