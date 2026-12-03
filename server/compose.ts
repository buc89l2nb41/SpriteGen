import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { cleanModel, findAgent, readJsonObject, runAgent } from "./cursorImage";
import { RETOUCH_MODEL } from "../src/methods";

const genDir = path.resolve(process.cwd(), ".gen");

function pngBytes(value: unknown) {
  const match = typeof value === "string" ? value.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/) : null;
  if (!match) throw new Error("그림이 PNG가 아닙니다.");
  const bytes = Buffer.from(match[1], "base64");
  if (bytes.length > 12_000_000) throw new Error("그림이 너무 큽니다.");
  return bytes;
}

export type RetouchRequest = {
  /** Cursor, Claude Code, or the Claude app, where the user hands over the order. */
  by?: "cursor" | "claude" | "app";
  model?: string;
  folder?: string;
  name?: string;
  action?: string;
  feedback?: string;
  /** Numbered moments of the generated video, each under the same moment of the original when there is one. */
  sheets?: unknown[];
  original?: boolean;
  colors?: string;
  width?: number;
  height?: number;
  recipe?: unknown;
  pictures?: unknown[];
};

function resultDir(folder: string) {
  const dir = path.join(genDir, folder);
  return /^[0-9]{13}$/.test(folder) && existsSync(dir) ? dir : null;
}

/** The last retouch written for a result, so a closed window does not lose a paid answer. */
export function readRetouch(folder: string) {
  const dir = resultDir(folder);
  const file = dir && path.join(dir, "retouch.json");
  return file && existsSync(file) ? { recipe: readJsonObject(readFileSync(file, "utf8")), at: statSync(file).mtimeMs } : { recipe: null, at: 0 };
}

/** Claude Code, which runs on the user's own Claude login. */
export function findClaude() {
  const names = process.platform === "win32" ? ["claude.exe", "claude.cmd"] : ["claude"];
  const places = [...(process.env.PATH ?? "").split(path.delimiter), path.join(homedir(), ".local", "bin")].filter(Boolean);
  return [process.env.CLAUDE_BIN, ...places.flatMap((place) => names.map((name) => path.join(place, name)))].find((file) => file && existsSync(file)) ?? null;
}

const order = "Read prompt.txt and follow it exactly. Write only the one JSON file it names.";

function runClaude(model: string, work: string) {
  const claude = findClaude();
  if (!claude) throw new Error("Claude Code CLI가 없습니다.");
  const script = claude.endsWith(".cmd");
  // With an API key set, Claude Code would bill that key instead of using the login.
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, CLAUDECODE: _inside, ...env } = process.env;
  const args = ["-p", "--output-format", "text", "--tools", "Read,Write", "--allowedTools", "Read,Write", "--permission-mode", "acceptEdits"];
  if (model) args.push("--model", model);
  return new Promise<string>((resolve, reject) => {
    const child = execFile(script ? `"${claude}"` : claude, args, { cwd: work, env, shell: script, timeout: 600_000, windowsHide: true, maxBuffer: 20_000_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`Claude가 보정을 끝내지 못했습니다.\n${(stderr || stdout || error.message).trim().slice(-400)}`));
      else resolve(stdout);
    });
    child.stdin?.end(order);
  });
}

/** Leaves the pictures and the instructions in `work`. Whoever follows them writes the recipe to `outPath`. */
function writeOrder(request: RetouchRequest, work: string, outPath: string) {
  const sheets = (request.sheets ?? []).slice(0, 6).map(pngBytes);
  const pictures = request.recipe ? (request.pictures ?? []).slice(0, 4).map(pngBytes) : [];
  const names = (list: unknown[], name: string) => list.map((_, i) => `${name}-${i + 1}.png`).join(", ");
  const prompt = [
    "You finish a game character's sprite animation. A video model already drew the motion. You choose its best moments, set the timing and repair small faults. You never redraw the character.",
    `Look at ${names(sheets, "moments")}. Each numbered picture (g1, g2, g3...) is one moment of the generated video, in order of time.`,
    request.original
      ? "Above each one is the same moment of the ORIGINAL motion the video was told to follow. The original is what the user wants. Compare leg by leg and arm by arm: which leg is stretched, which is bent, where the hands are, which way the body faces."
      : "There is no original video. What the user wants is the motion described below, drawn like the reference character. The last picture without numbers is that character; compare its size, face, outfit and colors.",
    `Motion: ${[request.name, request.action].filter(Boolean).join(". ")}`,
    `Write exactly one file, ${outPath}, and nothing else. Do not generate an image, do not run commands or scripts, and do not open any file except the ones named here.`,
    'If you cannot see the pictures, write {"blind":true} and stop. Never guess what they show.',
    "",
    "The file is one JSON object:",
    '{"frames":[{"use":"g4","time":6},{"use":"g12","time":20,"move":[0,1],"scale":1,"fix":[{"at":[61,40],"rows":["EE","EE"]}]}],"note":"한국어 한두 문장"}',
    "How to choose:",
    "- Find the key poses of the original: the ready pose, the wind-up, the hit, the return. For each, use the generated moment whose pose is closest, even when it comes from a different time.",
    "- Leave out every moment whose pose is wrong, such as both legs spread when only one should stretch, an extra or missing limb, a blurred body, or a turn the original does not have. Dropping a bad moment is better than keeping it.",
    "- If no moment comes close to a key pose, do not force it. Skip it and say in note which pose is missing and that the video has to be made again for it.",
    "- Use 4 to 10 frames. The same moment may be used twice, for example to return to the ready pose.",
    "- time is how long the frame stays, in sixtieths of a second. Hold the wind-up, pass quickly through one or two frames, hold the hit longest, return quickly.",
    "- move: [x, y] dots, only to keep the standing foot and the floor in one place from frame to frame. scale: 0.85 to 1.15, only when the body is clearly larger or smaller than in the first frame.",
    `- fix: small repairs drawn over the frame. Coordinates are dots on the ${request.width} by ${request.height} frame, y grows downward. {"at":[x,y],"rows":["..II","IHHI"]} draws dots, one letter each, "." leaves the dot as it is. {"from":"g9","cut":[[x,y],[x,y],[x,y]],"move":[x,y]} copies a small part of another moment; cut is in that moment's own coordinates. {"erase":[[x,y],[x,y],[x,y]]} empties an area. They are done in order.`,
    "- When one arm or leg is wrong but the rest of the pose is closest to the original, erase that limb and copy the right one from another moment, meeting at the joint. Then copy back any arm that was in front of it. Otherwise leave fix out unless something is visibly broken.",
    `Palette letters: ${request.colors}`,
    ...(pictures.length
      ? [
        "",
        `${names(pictures, "current")} shows what last.json makes now, frame by frame (f1, f2...), with coordinates every 10 dots.`,
        request.feedback
          ? `The user asks for this change: ${request.feedback}\nChange what is asked and keep the rest exactly as it is.`
          : "Check it against the original once more. Replace wrong poses, line up the feet, and repair holes, stray dots and broken outlines. Keep what is already right exactly as it is.",
        "Write the complete corrected recipe.",
      ]
      : []),
  ].join("\n");
  mkdirSync(work, { recursive: true });
  sheets.forEach((sheet, i) => writeFileSync(path.join(work, `moments-${i + 1}.png`), sheet));
  pictures.forEach((picture, i) => writeFileSync(path.join(work, `current-${i + 1}.png`), picture));
  if (pictures.length) writeFileSync(path.join(work, "last.json"), JSON.stringify(request.recipe));
  writeFileSync(path.join(work, "prompt.txt"), prompt, "utf8");
}

/** Compares the generated video with the original and decides which moments to keep. The app does the drawing. */
export async function retouch(request: RetouchRequest, apiKey: string): Promise<{ recipe: unknown } | { order: string }> {
  const dir = resultDir(request.folder ?? "");
  if (!dir) throw new Error("보정할 결과를 찾지 못했습니다.");
  const answer = path.join(dir, "retouch.json");
  if (request.by === "app") {
    const work = path.join(dir, "retouch");
    rmSync(work, { recursive: true, force: true });
    writeOrder(request, work, answer);
    return { order: `${path.join(work, "prompt.txt")} 파일을 읽고 그대로 해 줘. 그 파일에 나오는 그림은 같은 폴더에 있어. 결과는 ${answer} 파일 하나에만 써 줘.` };
  }
  const model = cleanModel(request.model ?? (request.by === "claude" ? "" : RETOUCH_MODEL));
  const agent = findAgent();
  if (request.by !== "claude" && !agent) throw new Error("Cursor agent CLI가 없습니다. 설치 후 개발 서버를 다시 시작하세요.");
  const work = path.join(genDir, `retouch-${Date.now()}`);
  const outPath = path.join(work, "recipe.json");
  try {
    writeOrder(request, work, outPath);
    const output = request.by === "claude" || !agent
      ? await runClaude(model, work)
      : await runAgent(agent, ["-p", order, "--output-format", "text", "--trust", "--force", "--sandbox", "disabled", "--workspace", work, ...(model ? ["--model", model] : [])], apiKey, 600_000, work);
    const recipe = readJsonObject(existsSync(outPath) ? readFileSync(outPath, "utf8") : output) as { blind?: boolean } | null;
    if (!recipe) throw new Error("보정 내용이 저장되지 않았습니다.");
    if (recipe.blind) throw new Error("고른 모델은 그림을 볼 수 없습니다. 다른 모델을 골라 주세요.");
    writeFileSync(answer, JSON.stringify(recipe, null, 2));
    return { recipe };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export type SaveRequest = { source?: string; name?: string; action?: string; frames?: unknown[]; sheet?: unknown; times?: unknown[] };

/** Keeps finished cells as a new result of their own, so the one they came from stays as it was. */
export async function saveSprites(request: SaveRequest) {
  const source = request.source === "compose" ? "compose" : "polish";
  const frames = (request.frames ?? []).slice(0, 16).map(pngBytes);
  if (!frames.length) throw new Error("저장할 칸이 없습니다.");
  const sheet = pngBytes(request.sheet);
  const { width = 0, height = 0 } = await sharp(frames[0]).metadata();
  const line = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const folder = String(Date.now());
  const dir = path.join(genDir, folder, "sprites");
  mkdirSync(dir, { recursive: true });
  frames.forEach((frame, i) => writeFileSync(path.join(dir, `sprite_${String(i).padStart(2, "0")}.png`), frame));
  writeFileSync(path.join(dir, "sheet.png"), sheet);
  writeFileSync(path.join(dir, "fit.json"), JSON.stringify({ sourceWidth: width, sourceHeight: height, cellWidth: width, cellHeight: height }));
  const action = line(request.action, 200);
  writeFileSync(path.join(genDir, folder, "prompt.txt"), [`Name: ${line(request.name, 40) || "이름 없는 동작"}.`, action && `Action: ${action}`].filter(Boolean).join("\n"));
  const times = frames.map((_, i) => Math.max(1, Math.min(120, Math.round(Number(request.times?.[i])) || 6)));
  writeFileSync(path.join(genDir, folder, "job.json"), `${JSON.stringify({ source, times }, null, 2)}\n`);
  return folder;
}
