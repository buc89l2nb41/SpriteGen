import { letters } from "./compose.ts";
import { clearPixels, loadImage } from "./cutout.ts";
import { blank, bounds, enlarge, palette, type Color, type Dots } from "./dots.ts";

/** How many pixels one dot becomes in saved files. */
export const SCALE = 4;
export type Cell = { key: string; art: Dots; time: number };

function canvasOf(art: Dots) {
  const canvas = document.createElement("canvas");
  canvas.width = art.width;
  canvas.height = art.height;
  canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(art.data), art.width, art.height), 0, 0);
  return canvas;
}

export function picture(art: Dots, scale = SCALE) {
  return canvasOf(enlarge(art, scale)).toDataURL();
}

export async function readArt(src: string) {
  const image = await loadImage(src);
  return clearPixels(image, image.width, image.height);
}

/** A small reference picture already is pixel art, so its own dots and colors set the standard. */
export async function readReference(src: string | null): Promise<{ tall: number; colors: Color[] }> {
  const art = src ? await readArt(src) : null;
  const height = art ? bounds(art)?.height ?? 0 : 0;
  return art && height >= 24 && height <= 200 ? { tall: height, colors: palette([art], letters.length) } : { tall: 90, colors: [] };
}

export type Moments = { count: number; thumbs: string[]; grab: (index: number) => Promise<Dots & { black: boolean }>; close: () => void };

/** Up to 36 moments of a video, evenly spread. */
export async function readVideo(src: string, wanted?: number): Promise<Moments> {
  const response = await fetch(src);
  if (!response.ok) throw new Error("영상을 불러오지 못했습니다.");
  const url = URL.createObjectURL(await response.blob());
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  const wait = (event: string) => new Promise<void>((resolve, reject) => {
    video.addEventListener(event, () => resolve(), { once: true });
    video.addEventListener("error", () => reject(new Error("영상을 읽지 못했습니다.")), { once: true });
  });
  const ready = wait("loadeddata");
  video.src = url;
  await ready;
  const count = wanted ?? Math.max(2, Math.min(36, Math.floor(video.duration * 12)));
  let queue: Promise<unknown> = Promise.resolve();
  const at = <T,>(index: number, work: () => T) => {
    const next = queue.then(async () => {
      const seeked = wait("seeked");
      video.currentTime = ((index + 0.5) / count) * video.duration;
      await seeked;
      return work();
    });
    queue = next.catch(() => {});
    return next;
  };
  const small: Cell[] = [];
  for (let i = 0; i < count; i++) {
    const art = await at(i, () => clearPixels(video, video.videoWidth, video.videoHeight, Math.min(1, 320 / video.videoHeight)));
    small.push({ key: String(i), art, time: 1 });
  }
  return {
    count,
    thumbs: trim(small).map((art) => canvasOf(art).toDataURL()),
    grab: (index) => at(index, () => clearPixels(video, video.videoWidth, video.videoHeight)),
    close: () => URL.revokeObjectURL(url),
  };
}

export function readPictures(sources: string[]): Moments {
  return { count: sources.length, thumbs: sources, grab: (index) => readArt(sources[index]), close: () => {} };
}

/** One sheet's worth of cells: same size, same floor, no needless margin. */
export function trim(cells: Cell[]) {
  const boxes = cells.map((cell) => bounds(cell.art)).filter((box) => box !== null);
  if (!boxes.length) return cells.map((cell) => cell.art);
  const left = Math.max(0, Math.min(...boxes.map((box) => box.left)) - 2);
  const top = Math.max(0, Math.min(...boxes.map((box) => box.top)) - 2);
  const right = Math.max(...boxes.map((box) => box.right)) + 3;
  const bottom = Math.max(...boxes.map((box) => box.bottom)) + 1;
  return cells.map(({ art }) => {
    const out = blank(right - left, bottom - top);
    for (let y = top; y < Math.min(bottom, art.height); y++) {
      const from = (y * art.width + left) * 4;
      out.data.set(art.data.subarray(from, from + (Math.min(right, art.width) - left) * 4), (y - top) * out.width * 4);
    }
    return out;
  });
}

export function sheetOf(arts: Dots[]) {
  const canvas = document.createElement("canvas");
  canvas.width = arts[0].width * SCALE * arts.length;
  canvas.height = arts[0].height * SCALE;
  arts.forEach((art, i) => canvas.getContext("2d")?.drawImage(canvasOf(enlarge(art, SCALE)), i * art.width * SCALE, 0));
  return canvas.toDataURL();
}

/** Pictures with a coordinate grid, for whoever decides where to cut. */
export function gridSheets(arts: [string, Dots][], perSheet = 8) {
  const zoom = 6;
  const sheets: string[] = [];
  for (let start = 0; start < arts.length; start += perSheet) {
    const tiles = arts.slice(start, start + perSheet).map(([name, art]) => {
      const box = bounds(art) ?? { left: 0, top: 0, right: 9, bottom: 9, width: 10, height: 10 };
      const left = Math.max(0, box.left - 4);
      const top = Math.max(0, box.top - 4);
      return { name, art, left, top, width: Math.min(art.width - left, box.width + 8), height: art.height - top };
    });
    const rows = Array.from({ length: Math.ceil(tiles.length / 4) }, (_, row) => tiles.slice(row * 4, row * 4 + 4));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(...rows.map((row) => row.reduce((sum, tile) => sum + tile.width * zoom + 8, 0)));
    canvas.height = rows.reduce((sum, row) => sum + Math.max(...row.map((tile) => tile.height)) * zoom + 8, 0);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("재료 그림을 만들지 못했습니다.");
    ctx.fillStyle = "#5d6f80";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    let y = 0;
    for (const row of rows) {
      let x = 0;
      for (const tile of row) {
        const [w, h] = [tile.width * zoom, tile.height * zoom];
        ctx.drawImage(canvasOf(tile.art), tile.left, tile.top, tile.width, tile.height, x, y, w, h);
        ctx.font = "12px sans-serif";
        for (let v = Math.ceil(tile.left / 10) * 10; v < tile.left + tile.width; v += 10) {
          ctx.fillStyle = "rgb(255 255 255 / 0.35)";
          ctx.fillRect(x + (v - tile.left) * zoom, y, 1, h);
          ctx.fillStyle = "#fff";
          ctx.fillText(String(v), x + (v - tile.left) * zoom + 2, y + 11);
        }
        for (let v = Math.ceil(tile.top / 10) * 10; v < tile.top + tile.height; v += 10) {
          ctx.fillStyle = "rgb(255 255 255 / 0.35)";
          ctx.fillRect(x, y + (v - tile.top) * zoom, w, 1);
          ctx.fillStyle = "#fff";
          ctx.fillText(String(v), x + 2, y + (v - tile.top) * zoom + 11);
        }
        ctx.font = "bold 24px sans-serif";
        ctx.fillStyle = "#ff0";
        ctx.fillText(tile.name, x + w - 44, y + h - 6);
        x += w + 8;
      }
      y += Math.max(...row.map((tile) => tile.height)) * zoom + 8;
    }
    sheets.push(canvas.toDataURL());
  }
  return sheets;
}

/** Generated moments, each under the same moment of the original, for choosing by eye. */
export async function pairSheets(arts: Dots[], originals: string[]) {
  const zoom = 3;
  const shown = trim(arts.map((art, i) => ({ key: String(i), art, time: 1 })));
  const pictures = await Promise.all(originals.map(loadImage));
  const [width, height] = [shown[0].width * zoom, shown[0].height * zoom];
  const above = pictures.length ? Math.round(height * 0.8) : 0;
  const sheets: string[] = [];
  for (let start = 0; start < shown.length; start += 12) {
    const part = shown.slice(start, start + 12);
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(4, part.length) * (width + 8);
    canvas.height = Math.ceil(part.length / 4) * (above + height + 30);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("비교 그림을 만들지 못했습니다.");
    ctx.fillStyle = "#5d6f80";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = "bold 22px sans-serif";
    part.forEach((art, i) => {
      const x = (i % 4) * (width + 8);
      const y = Math.floor(i / 4) * (above + height + 30);
      const original = pictures[start + i];
      if (original) {
        const fit = Math.min(width / original.width, above / original.height);
        ctx.imageSmoothingEnabled = true;
        ctx.fillStyle = "#cfcabf";
        ctx.fillRect(x, y, width, above);
        ctx.drawImage(original, x + (width - original.width * fit) / 2, y + above - original.height * fit, original.width * fit, original.height * fit);
        ctx.fillStyle = "#222";
        ctx.fillText("ORIGINAL", x + 6, y + 22);
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(canvasOf(art), x, y + above, width, height);
      ctx.fillStyle = "#ff0";
      ctx.fillText(`g${start + i + 1}`, x + 6, y + above + 22);
    });
    sheets.push(canvas.toDataURL());
  }
  return sheets;
}
