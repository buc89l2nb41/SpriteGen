import { bounds, toDots, type Dots } from "./dots.ts";
import { fillHairLarge, readHead, type Head } from "./hair.ts";

export type Cut = {
  src: string;
  clear: boolean;
  width: number;
  height: number;
  /** Empty margins around the character, as shares of the picture. */
  top: number;
  right: number;
  bottom: number;
  left: number;
  /** Oklab a and b of the character's colors, added up. */
  tint: [number, number];
};

type Key = { color: [number, number, number]; near: number; vivid: boolean };

function backdropKeys(data: Uint8ClampedArray, width: number, height: number): Key[] {
  const bins = new Map<number, [number, number, number, number]>();
  let total = 0;
  function add(x: number, y: number) {
    const at = (y * width + x) * 4;
    const id = ((data[at] >> 4) << 8) | ((data[at + 1] >> 4) << 4) | (data[at + 2] >> 4);
    const bin = bins.get(id) ?? [0, 0, 0, 0];
    bins.set(id, [bin[0] + 1, bin[1] + data[at], bin[2] + data[at + 1], bin[3] + data[at + 2]]);
    total += 1;
  }
  for (let x = 0; x < width; x++) {
    add(x, 0);
    add(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    add(0, y);
    add(width - 1, y);
  }
  const often = [...bins.values()].filter((bin) => bin[0] > total * 0.03).sort((a, b) => b[0] - a[0]);
  // Colors one step apart can land in two bins.
  const common: typeof often = [];
  for (const bin of often) {
    const same = common.find((other) => [1, 2, 3].every((i) => Math.abs(other[i] / other[0] - bin[i] / bin[0]) < 10));
    if (same) bin.forEach((value, i) => { same[i] += value; });
    else common.push([...bin]);
  }
  if (common.reduce((sum, bin) => sum + bin[0], 0) < total * 0.6) return [];
  const keys = common.map(([count, r, g, b]): Key => {
    const color: Key["color"] = [r / count, g / count, b / count];
    const vivid = Math.max(...color) - Math.min(...color) > 110;
    return { color, vivid, near: vivid ? 80 : 26 };
  });
  const dull = keys.filter((key) => !key.vivid);
  // A photo's soft grey wall is not a flat backdrop.
  if (dull.length && Math.max(...dull.map((key) => key.color[1])) - Math.min(...dull.map((key) => key.color[1])) > 50) return [];
  // Black hair is only a little lighter than a black backdrop, so an even backdrop is matched closely.
  if (dull.length === 1) {
    const off: number[] = [];
    const [r, g, b] = dull[0].color;
    for (let x = 0; x < width; x++) {
      for (const at of [x * 4, ((height - 1) * width + x) * 4]) {
        off.push(Math.max(Math.abs(data[at] - r), Math.abs(data[at + 1] - g), Math.abs(data[at + 2] - b)));
      }
    }
    off.sort((a, b) => a - b);
    dull[0].near = Math.min(26, Math.max(7, off[Math.floor(off.length * (keys.length > 1 ? 0.4 : 0.95))] + 5));
  }
  return keys;
}

/** Makes a flat backdrop transparent in place. Returns false, changing nothing, when there is none. */
export function clearBackdrop(data: Uint8ClampedArray, width: number, height: number) {
  const keys = backdropKeys(data, width, height);
  if (!keys.length) return false;
  const count = width * height;
  const away = (pixel: number, key: Key) => {
    const at = pixel * 4;
    return Math.max(Math.abs(data[at] - key.color[0]), Math.abs(data[at + 1] - key.color[1]), Math.abs(data[at + 2] - key.color[2]));
  };
  const matches = (pixel: number, scale: number) => keys.some((key) => away(pixel, key) <= key.near * scale);
  const gone = new Uint8Array(count);
  const stack = new Int32Array(count);

  function fill(start: number, marks: Uint8Array, scale?: number) {
    let size = 0;
    let read = 0;
    stack[size++] = start;
    marks[start] = 1;
    while (read < size) {
      const pixel = stack[read++];
      const x = pixel % width;
      for (const next of [x > 0 ? pixel - 1 : -1, x < width - 1 ? pixel + 1 : -1, pixel - width, pixel + width]) {
        if (next < 0 || next >= count || marks[next] || (scale && !matches(next, scale))) continue;
        marks[next] = 1;
        stack[size++] = next;
      }
    }
    return size;
  }

  for (let x = 0; x < width; x++) {
    for (const pixel of [x, count - width + x]) if (!gone[pixel] && matches(pixel, 1)) fill(pixel, gone, 1);
  }
  for (let y = 0; y < height; y++) {
    for (const pixel of [y * width, y * width + width - 1]) if (!gone[pixel] && matches(pixel, 1)) fill(pixel, gone, 1);
  }

  // Backdrop showing through closed gaps, such as between an arm and the body.
  const tried = gone.slice();
  for (let start = 0; start < count; start++) {
    if (tried[start] || !matches(start, 0.6)) continue;
    const size = fill(start, tried, 0.6);
    if (size > count * 0.0015) for (let i = 0; i < size; i++) gone[stack[i]] = 1;
  }

  const vivid = keys.filter((key) => key.vivid);
  if (vivid.length) {
    for (let pixel = 0; pixel < count; pixel++) {
      if (!gone[pixel] && vivid.some((key) => away(pixel, key) <= key.near)) gone[pixel] = 1;
    }
    // The video blends one or two pixels of the backdrop into the outline.
    for (let pass = 0; pass < 2; pass++) {
      const edge: number[] = [];
      for (let pixel = width; pixel < count - width; pixel++) {
        if (gone[pixel] || !(gone[pixel - 1] || gone[pixel + 1] || gone[pixel - width] || gone[pixel + width])) continue;
        if (vivid.some((key) => away(pixel, key) <= key.near * 2)) edge.push(pixel);
      }
      for (const pixel of edge) gone[pixel] = 1;
    }
  }

  // Loose specks would make the character look smaller than it is.
  const seen = gone.slice();
  const parts: { start: number; size: number }[] = [];
  for (let start = 0; start < count; start++) if (!seen[start]) parts.push({ start, size: fill(start, seen) });
  const largest = Math.max(0, ...parts.map((part) => part.size));
  for (const part of parts) if (part.size < largest * 0.004) fill(part.start, gone);

  let left = 0;
  for (let pixel = 0; pixel < count; pixel++) left += 1 - gone[pixel];
  if (left < count * 0.005 || left > count * 0.95) return false;
  for (let pixel = 0; pixel < count; pixel++) if (gone[pixel]) data[pixel * 4 + 3] = 0;
  return true;
}

const cuts = new Map<string, Promise<Cut>>();

let giveHead: (head: Head | null) => void = () => {};
let knownHead = new Promise<Head | null>((resolve) => { giveHead = resolve; });

/** Tells which character is being shown, so its black hair survives a black backdrop. */
export async function setCharacter(src: string | null) {
  let head: Head | null = null;
  if (src) {
    const image = await loadImage(src);
    const art = clearPixels(image, image.width, image.height);
    const height = bounds(art)?.height ?? 0;
    head = readHead(height > 200 ? toDots(art, height / 90) : art);
  }
  giveHead(head);
  knownHead = Promise.resolve(head);
  cuts.clear();
}

export function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("그림을 불러오지 못했습니다."));
    image.src = src;
  });
}

function tintOf(data: Uint8ClampedArray): [number, number] {
  const line = (value: number) => (value / 255) ** 2.2;
  let a = 0;
  let b = 0;
  for (let at = 0; at < data.length; at += 4 * 7) {
    if (data[at + 3] < 128) continue;
    const [r, g, blue] = [line(data[at]), line(data[at + 1]), line(data[at + 2])];
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * blue);
    const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * blue);
    const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * blue);
    a += 1.978 * l - 2.4286 * m + 0.4506 * s;
    b += 0.0259 * l + 0.7828 * m - 0.8087 * s;
  }
  return [a, b];
}

async function cut(src: string, limit: number, first: string): Promise<Cut> {
  const image = await loadImage(src);
  const scale = Math.min(1, limit / Math.max(image.width, image.height, 1));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const whole: Cut = { src, clear: false, width: image.width, height: image.height, top: 0, right: 0, bottom: 0, left: 0, tint: [0, 0] };
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return whole;
  ctx.drawImage(image, 0, 0, width, height);
  const picture = ctx.getImageData(0, 0, width, height);
  const data = picture.data;
  const corners = [0, width - 1, (height - 1) * width, height * width - 1];
  const ready = corners.filter((pixel) => data[pixel * 4 + 3] < 16).length > 1;
  const black = !ready && Math.max(data[0], data[1], data[2]) < 48;
  if (!ready && !clearBackdrop(data, width, height)) return whole;
  const head = black ? await knownHead : null;
  if (head) {
    const standing = first === src ? null : await cutout(first, limit);
    const body = standing?.clear ? (1 - standing.top - standing.bottom) * height : bounds({ width, height, data })?.height ?? 0;
    fillHairLarge({ width, height, data }, head, body);
  }

  let [top, left, right, bottom] = [height, width, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 16) continue;
      if (y < top) top = y;
      if (x < left) left = x;
      if (x > right) right = x;
      bottom = y;
    }
  }
  if (bottom < 0) return whole;
  if (!ready) ctx.putImageData(picture, 0, 0);
  const blob = ready ? null : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  return {
    ...whole,
    src: blob ? URL.createObjectURL(blob) : src,
    clear: true,
    top: top / height,
    left: left / width,
    right: 1 - (right + 1) / width,
    bottom: 1 - (bottom + 1) / height,
    tint: tintOf(data),
  };
}

/**
 * The picture without its backdrop. `limit` is the longest side in pixels, for small pictures on screen.
 * `first` is the first frame of the same motion, where the character stands.
 */
export function cutout(src: string, limit = 4096, first = src) {
  const key = `${limit} ${src}`;
  const made = cuts.get(key) ?? cut(src, limit, first);
  cuts.set(key, made);
  made.catch(() => cuts.delete(key));
  return made;
}

/** Cells side by side, in the same order and size as the saved sheet. */
export async function joinCells(cells: Cut[]) {
  const canvas = document.createElement("canvas");
  canvas.width = cells.reduce((sum, cell) => sum + cell.width, 0);
  canvas.height = Math.max(...cells.map((cell) => cell.height));
  const ctx = canvas.getContext("2d");
  let x = 0;
  for (const cell of cells) {
    ctx?.drawImage(await loadImage(cell.src), x, 0);
    x += cell.width;
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  if (!blob) throw new Error("시트를 만들지 못했습니다.");
  return blob;
}

/** The picture's own pixels at full size, without the backdrop. */
export function clearPixels(source: CanvasImageSource, width: number, height: number, scale = 1): Dots & { black: boolean } {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("그림을 읽지 못했습니다.");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const last = canvas.width * canvas.height - 1;
  const black = data[3] > 15 && Math.max(data[0], data[1], data[2]) < 48;
  if (data[3] > 15 || data[last * 4 + 3] > 15) clearBackdrop(data, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, data, black };
}
