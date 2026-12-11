import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The two keys the web screen can set. Values never leave the server; only where each comes from and its last 4 characters. */
export const KEY_NAMES = { fal: "FAL_KEY", cursor: "CURSOR_API_KEY" } as const;
export type KeyId = keyof typeof KEY_NAMES;

const linePattern = (name: string) => new RegExp(`^${name}=(.*)$`, "m");

function fileValue(envPath: string, name: string) {
  if (!existsSync(envPath)) return "";
  return readFileSync(envPath, "utf8").match(linePattern(name))?.[1]?.trim().replace(/^["']|["']$/g, "") ?? "";
}

/** Where the key in use comes from: this folder's .env first, then what MakerHub passed in. */
export function describeKey(envPath: string, id: KeyId) {
  const name = KEY_NAMES[id];
  const own = fileValue(envPath, name);
  const hub = process.env[name]?.trim() ?? "";
  const used = own || hub;
  return { source: own ? "file" : hub ? "hub" : "", last4: used.length >= 12 ? used.slice(-4) : "", hub: Boolean(hub) };
}

export function checkKey(value: unknown) {
  if (typeof value !== "string" || !value) return "키를 적어 주세요.";
  if (value.length > 200) return "키가 너무 깁니다.";
  if (/[\s"'`\\]/.test(value)) return "키에 공백, 줄바꿈, 따옴표는 넣을 수 없습니다.";
  return "";
}

/** Changes only the one line in .env, keeping the other lines and the line endings. `value` null removes the line. */
export function writeKey(envPath: string, id: KeyId, value: string | null) {
  const name = KEY_NAMES[id];
  const text = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text ? text.split(/\r?\n/) : [];
  const at = lines.findIndex((line) => line.startsWith(`${name}=`));
  if (value === null) {
    if (at < 0) return;
    lines.splice(at, 1);
  } else if (at >= 0) {
    lines[at] = `${name}=${value}`;
  } else {
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    lines.push(`${name}=${value}`, "");
  }
  const temporary = path.join(path.dirname(envPath), `.env.${process.pid}.tmp`);
  writeFileSync(temporary, lines.join(eol), { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, envPath);
}

let balanceCache: { key: string; at: number; body: { balance?: number; currency?: string; error?: string } } | null = null;

/** fal's credit balance. Reading it costs nothing, but needs a key allowed to read billing. */
export async function falBalance(key: string, fresh = false) {
  if (!key) return { error: "fal 키가 없습니다." };
  if (!fresh && balanceCache?.key === key && Date.now() - balanceCache.at < 30_000) return balanceCache.body;
  let body: { balance?: number; currency?: string; error?: string };
  try {
    const response = await fetch("https://api.fal.ai/v1/account/billing?expand=credits", {
      headers: { Authorization: `Key ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    const payload = await response.json().catch(() => ({})) as { credits?: { current_balance?: unknown; currency?: unknown } };
    const balance = payload.credits?.current_balance;
    if (response.status === 401 || response.status === 403) body = { error: "이 키로는 잔액을 볼 수 없습니다." };
    else if (!response.ok || typeof balance !== "number") body = { error: "잔액을 받지 못했습니다." };
    else body = { balance, currency: typeof payload.credits?.currency === "string" ? payload.credits.currency : "USD" };
  } catch {
    body = { error: "잔액을 받지 못했습니다." };
  }
  balanceCache = { key, at: Date.now(), body };
  return body;
}

/**
 * Only this computer's own SpriteGen page, or a tool without a browser, may call the API.
 * Another site open in the same browser could otherwise start paid work or replace a key.
 */
export function refuseElsewhere(headers: Record<string, string | string[] | undefined>, method: string, port: number) {
  const local = (value: string) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(value);
  const host = String(headers.host ?? "");
  if (!local(host)) return "이 PC의 SpriteGen 화면에서만 쓸 수 있습니다.";
  if (method === "GET" || method === "HEAD") return "";
  if (headers["sec-fetch-site"] === "cross-site") return "다른 사이트에서 온 요청은 받지 않습니다.";
  const origin = headers.origin;
  if (origin === undefined) return "";
  try {
    const url = new URL(String(origin));
    if (url.protocol === "http:" && local(url.host) && Number(url.port || 80) === port) return "";
  } catch {
    // An unreadable origin is refused below.
  }
  return "다른 사이트에서 온 요청은 받지 않습니다.";
}
