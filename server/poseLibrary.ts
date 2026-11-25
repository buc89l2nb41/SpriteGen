import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readJoints, type Pose } from "../src/pose";

const dir = path.resolve(process.cwd(), ".gen", "poses");

export type SavedPose = {
  id: string;
  name: string;
  at: number;
  facing: number;
  pose: Pose;
};

function safeId(id: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function readItem(file: string): SavedPose | null {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<SavedPose>;
    if (!parsed.id || !safeId(parsed.id) || path.basename(file) !== `${parsed.id}.json`) return null;
    const name = typeof parsed.name === "string" ? parsed.name.trim().replace(/\s+/g, " ").slice(0, 40) : "";
    return {
      id: parsed.id,
      name: name || "자세",
      at: Number(parsed.at) || 0,
      facing: Number.isFinite(parsed.facing) ? Number(parsed.facing) : 0,
      pose: readJoints(parsed.pose),
    };
  } catch {
    return null;
  }
}

export function listPoses(): SavedPose[] {
  if (!existsSync(dir)) return [];
  const items: SavedPose[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const item = readItem(path.join(dir, name));
    if (item) items.push(item);
  }
  items.sort((a, b) => b.at - a.at);
  return items;
}

function nextName(items: SavedPose[]) {
  let max = 0;
  for (const item of items) {
    const match = /^자세 (\d+)$/.exec(item.name);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `자세 ${max + 1}`;
}

export function savePose(input: { name?: unknown; facing?: unknown; pose?: unknown }): SavedPose {
  const pose = readJoints(input.pose);
  const requested = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ").slice(0, 40) : "";
  const facing = typeof input.facing === "number" && Number.isFinite(input.facing) ? input.facing : 0;
  mkdirSync(dir, { recursive: true });
  const item: SavedPose = {
    id: randomUUID(),
    name: requested || nextName(listPoses()),
    at: Date.now(),
    facing,
    pose,
  };
  writeFileSync(path.join(dir, `${item.id}.json`), JSON.stringify(item));
  return item;
}

export function deletePose(id: string) {
  if (!safeId(id)) return false;
  const file = path.join(dir, `${id}.json`);
  if (!existsSync(file)) return false;
  unlinkSync(file);
  return true;
}
