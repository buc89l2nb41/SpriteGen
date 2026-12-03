import { bounds, gridOrigin, toDots, type Color, type Dots } from "./dots.ts";

/** What tops the reference character's head, and the dark color that vanishes into a black backdrop. */
export type Head = { top: Color[]; width: number; tall: number; hair: Color };

/** Solid black areas, without the outline around them. */
function blackAreas({ width, height, data }: Dots) {
  const black = (x: number, y: number) => {
    const at = (y * width + x) * 4;
    return data[at + 3] > 0 && Math.max(data[at], data[at + 1], data[at + 2]) < 36;
  };
  const inside = new Set<number>();
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if ([-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => black(x + dx, y + dy)))) inside.add(y * width + x);
    }
  }
  const areas: number[][] = [];
  for (const start of inside) {
    inside.delete(start);
    const area = [start];
    for (let i = 0; i < area.length; i++) {
      for (const next of [area[i] - 1, area[i] + 1, area[i] - width, area[i] + width]) if (inside.delete(next)) area.push(next);
    }
    areas.push(area);
  }
  return areas;
}

export const largestBlack = (art: Dots) => Math.max(0, ...blackAreas(art).map((area) => area.length));

/** Opens black backdrop left between an arm and the body: areas of black larger than the `most` the standing character has. */
export function openGaps(art: Dots, most: number) {
  for (const area of blackAreas(art)) if (area.length > most + 3) for (const dot of area) art.data[dot * 4 + 3] = 0;
}

export function readHead(art: Dots): Head | null {
  const box = bounds(art);
  if (!box) return null;
  const rows = Math.max(3, Math.round(box.height * 0.055));
  const top = new Map<string, Color>();
  let hair: Color | null = null;
  let [left, right] = [art.width, -1];
  for (let y = 0; y < Math.round(box.height * 0.16); y++) {
    for (let x = box.left; x <= box.right; x++) {
      const at = ((box.top + y) * art.width + x) * 4;
      if (!art.data[at + 3]) continue;
      const color: Color = [art.data[at], art.data[at + 1], art.data[at + 2]];
      if (Math.max(...color) < 48) {
        if (!hair || color[0] + color[1] + color[2] < hair[0] + hair[1] + hair[2]) hair = color;
      } else if (y < rows) {
        top.set(color.join(), color);
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
  }
  return hair && top.size ? { top: [...top.values()], width: right - left + 1, tall: box.height, hair } : null;
}

/**
 * Gives back black hair that was cut away together with a black backdrop.
 * It shows as a thin gap right under the top of the head, while gaps beside the face or under an arm are taller or elsewhere.
 */
export function fillHair(art: Dots, head: Head): [number, number][] {
  const { width, height, data } = art;
  const box = bounds(art);
  const filled: [number, number][] = [];
  if (!box) return filled;
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] > 0;
  const tops = (x: number, y: number) => {
    const at = (y * width + x) * 4;
    return solid(x, y) && head.top.some((color) => Math.hypot(data[at] - color[0], data[at + 1] - color[1], data[at + 2] - color[2]) < 55);
  };
  const seen = new Uint8Array(width * height);
  for (let start = box.top * width; start < (box.top + box.height * 0.5) * width; start++) {
    if (seen[start] || !tops(start % width, Math.floor(start / width))) continue;
    const blob = [start];
    seen[start] = 1;
    const columns = new Map<number, [number, number]>();
    for (let i = 0; i < blob.length; i++) {
      const x = blob[i] % width;
      const y = (blob[i] - x) / width;
      const [high, low] = columns.get(x) ?? [y, y];
      columns.set(x, [Math.min(high, y), Math.max(low, y)]);
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (!tops(nx, ny) || seen[ny * width + nx]) continue;
        seen[ny * width + nx] = 1;
        blob.push(ny * width + nx);
      }
    }
    const spans = [...columns.values()];
    const deep = Math.max(...spans.map((span) => span[1])) - Math.min(...spans.map((span) => span[0])) + 1;
    const covered = [...columns].filter(([x, [high]]) => solid(x, high - 2) || solid(x, high - 3)).length;
    if (columns.size < head.width * 0.45 || columns.size > head.width * 1.7 || deep > head.tall * 0.16 || covered > columns.size * 0.3) continue;
    const gap = Math.round(head.tall * 0.065);
    for (const [x, [, low]] of columns) {
      let from = low + 1;
      while (from < low + 3 && solid(x, from)) from += 1;
      let to = from;
      while (to - from <= gap && !solid(x, to)) to += 1;
      if (to > from && to - from <= gap) for (let y = from; y < to; y++) filled.push([x, y]);
    }
    break;
  }
  for (const [x, y] of filled) data.set([...head.hair, 255], (y * width + x) * 4);
  return filled;
}

/** The same for a large picture, where `body` is how tall the standing character is in it. */
export function fillHairLarge(art: Dots, head: Head, body: number) {
  const size = body / head.tall;
  if (!(size >= 1)) return;
  const origin = gridOrigin(art, size);
  for (const [column, row] of fillHair(toDots(art, size, origin), head)) {
    const [left, top] = [origin[0] + column * size, origin[1] + row * size];
    // One pixel more on each side, to meet the outline it touches.
    for (let y = Math.max(0, Math.floor(top) - 1); y < Math.min(art.height, top + size + 1); y++) {
      for (let x = Math.max(0, Math.floor(left) - 1); x < Math.min(art.width, left + size + 1); x++) {
        const at = (y * art.width + x) * 4;
        if (art.data[at + 3] < 128) art.data.set([...head.hair, 255], at);
      }
    }
  }
}
