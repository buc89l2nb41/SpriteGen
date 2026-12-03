import { blank, bounds, tidy, type Color, type Dots } from "./dots.ts";

/** One piece: part of a material frame, or a few dots drawn by hand. Later pieces cover earlier ones. */
export type Piece = {
  from?: string;
  /** Outline to cut along, in the material's own coordinates. Everything when left out. */
  cut?: [number, number][];
  /** Palette letters to keep, or to leave out. */
  keep?: string;
  drop?: string;
  move?: [number, number];
  turn?: number;
  flip?: boolean;
  scale?: number;
  shade?: number;
  at?: [number, number];
  rows?: string[];
  /** Outline to empty, in the frame's coordinates. */
  erase?: [number, number][];
  colors?: Record<string, string>;
};
export type Recipe = { frames: { time: number; pieces: Piece[] }[]; note?: string };
export type Kit = { width: number; height: number; colors: Color[]; materials: Record<string, Dots> };

export const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export const hex = (color: Color) => `#${color.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

/** Puts a character in the middle of the shared canvas with its lowest dot on the floor. */
export function stand(art: Dots, width: number, height: number): Dots {
  const out = blank(width, height);
  const box = bounds(art);
  if (!box) return out;
  const dx = Math.round((width - box.width) / 2) - box.left;
  const dy = height - 3 - box.bottom;
  for (let y = box.top; y <= box.bottom; y++) {
    for (let x = box.left; x <= box.right; x++) {
      const at = (y * art.width + x) * 4;
      if (!art.data[at + 3] || x + dx < 0 || x + dx >= width || y + dy < 0) continue;
      out.data.set(art.data.subarray(at, at + 4), ((y + dy) * width + x + dx) * 4);
    }
  }
  return out;
}

function inside(x: number, y: number, outline: [number, number][]) {
  let hit = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [ax, ay] = outline[i];
    const [bx, by] = outline[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

function pair(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every((part) => Number.isFinite(part));
}

function usable(piece: Piece, kit: Kit) {
  if (piece?.erase) return Array.isArray(piece.erase) && piece.erase.every(pair);
  if (piece?.rows) return pair(piece.at) && Array.isArray(piece.rows) && piece.rows.every((row) => typeof row === "string");
  if (!piece || !kit.materials[piece.from ?? ""] || (piece.move && !pair(piece.move))) return false;
  return !piece.cut || (Array.isArray(piece.cut) && piece.cut.every(pair));
}

/** Leaves out pieces that cannot be built, so one slip does not lose a paid answer. */
export function readRecipe(value: unknown, kit: Kit): Recipe {
  const recipe = value as Recipe | null;
  const frames = (Array.isArray(recipe?.frames) ? recipe.frames : []).slice(0, 16).map((frame) => ({
    time: Math.max(1, Math.min(120, Math.round(Number(frame?.time)) || 6)),
    pieces: (Array.isArray(frame?.pieces) ? frame.pieces : []).filter((piece) => usable(piece, kit)),
  })).filter((frame) => frame.pieces.length);
  if (!frames.length) throw new Error("Claude가 적은 조합 순서를 쓸 수 없습니다. 다시 시도해 주세요.");
  return { frames, note: typeof recipe?.note === "string" ? recipe.note : "" };
}

function place(out: Dots, piece: Piece, kit: Kit) {
  if (piece.erase) {
    for (let y = 0; y < out.height; y++) {
      for (let x = 0; x < out.width; x++) if (inside(x + 0.5, y + 0.5, piece.erase)) out.data[(y * out.width + x) * 4 + 3] = 0;
    }
    return;
  }
  const letterOf = new Map(kit.colors.map((color, i) => [color.join(), letters[i]]));
  if (piece.rows && piece.at) {
    const [left, top] = piece.at;
    piece.rows.forEach((row, y) => [...row].forEach((letter, x) => {
      const own = piece.colors?.[letter]?.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
      const color = own ? own.slice(1).map((part) => parseInt(part, 16)) : kit.colors[letters.indexOf(letter)];
      const [px, py] = [left + x, top + y];
      if (color && px >= 0 && py >= 0 && px < out.width && py < out.height) out.data.set([...color, 255], (py * out.width + px) * 4);
    }));
    return;
  }
  const art = kit.materials[piece.from ?? ""];
  const part = blank(art.width, art.height);
  for (let y = 0; y < art.height; y++) {
    for (let x = 0; x < art.width; x++) {
      const at = (y * art.width + x) * 4;
      if (!art.data[at + 3] || (piece.cut && !inside(x + 0.5, y + 0.5, piece.cut))) continue;
      const letter = letterOf.get(art.data.subarray(at, at + 3).join()) ?? "";
      if ((piece.keep && !piece.keep.includes(letter)) || piece.drop?.includes(letter)) continue;
      part.data.set(art.data.subarray(at, at + 4), at);
    }
  }
  const box = bounds(part);
  if (!box) return;
  const [cx, cy] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  const angle = ((piece.turn ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [dx, dy] = piece.move ?? [0, 0];
  const shade = Math.max(0.2, Math.min(1.4, piece.shade ?? 1));
  const scale = Math.max(0.5, Math.min(2, piece.scale ?? 1));
  const reach = Math.ceil((Math.hypot(box.width, box.height) / 2) * scale) + 1;
  for (let y = Math.floor(cy - reach); y <= cy + reach; y++) {
    for (let x = Math.floor(cx - reach); x <= cx + reach; x++) {
      // Turning clockwise on screen: look up where this dot came from.
      const fromX = Math.round(cx + ((cos * (x - cx) + sin * (y - cy)) / scale) * (piece.flip ? -1 : 1));
      const fromY = Math.round(cy + (cos * (y - cy) - sin * (x - cx)) / scale);
      const [px, py] = [x + Math.round(dx), y + Math.round(dy)];
      if (fromX < 0 || fromY < 0 || fromX >= part.width || fromY >= part.height || px < 0 || py < 0 || px >= out.width || py >= out.height) continue;
      const at = (fromY * part.width + fromX) * 4;
      if (!part.data[at + 3]) continue;
      out.data.set([part.data[at] * shade, part.data[at + 1] * shade, part.data[at + 2] * shade, 255], (py * out.width + px) * 4);
    }
  }
}

export function build(recipe: Recipe, kit: Kit): Dots[] {
  return recipe.frames.map((frame) => {
    const out = blank(kit.width, kit.height);
    for (const piece of frame.pieces) place(out, piece, kit);
    return tidy(out);
  });
}
