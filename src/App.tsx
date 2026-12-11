import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Retouch } from "./Bench";
import { BodyEditor } from "./BodyEditor";
import { Actor, Gallery, Player, Progress } from "./Stage";
import { actorShotPngs } from "./actorShot";
import { characterPrompt } from "./characterPrompt";
import { actorPoses } from "./clips";
import { cutout, setCharacter as showCharacter } from "./cutout";
import { picture, sheetOf, trim, type Cell } from "./material";
import {
  KLING_PRICES,
  methodById,
  motionLabel,
  motionPrice,
  MOTION_MAX_SECONDS,
  MOTION_MIN_SECONDS,
  type KlingQuality,
  type MethodId,
} from "./methods";
import { motionPrompt } from "./motionPrompt";
import { KeyButton } from "./Keys";
import { Ask, Drop, PromptField, Segments, type Question } from "./parts";
import { adoptMotion, clearPoseStore, motionTurns, subscribeMotions, type Frame } from "./pose";

type Result = {
  source: string;
  raw: string;
  frames: string[];
  sheet: string;
  score: number;
  notes: string[];
  log: string;
  motion?: string;
  video?: string;
  folder?: string;
  cellWidth?: number;
  cellHeight?: number;
  sourceWidth?: number;
  sourceHeight?: number;
  number?: number;
  at?: number;
  prompt?: string;
  times?: number[];
  reference?: string;
};

type HistoryItem = {
  number: number;
  at: number;
  folder: string;
  source: string;
  motion: string;
  frames: string[];
  sheet: string;
  video: string;
  prompt: string;
  sourceWidth?: number;
  sourceHeight?: number;
  cellWidth?: number;
  cellHeight?: number;
  times?: number[];
  reference?: string;
};

type Screen = "character" | MethodId;

const methodTabs: { id: MethodId; label: string; hint: string }[] = [
  { id: "kling", label: "문장참고", hint: "글로 설명" },
  { id: "pose", label: "포즈참고", hint: "3D 몸으로" },
  { id: "puppet", label: "영상참고", hint: "영상을 따라" },
];

const presets: { name: string; action: string; loop: boolean }[] = [
  { name: "대기", action: "제자리에서 숨을 쉬며 몸을 가볍게 움직인다", loop: true },
  { name: "걷기", action: "제자리에서 앞을 보고 걷는다", loop: true },
  { name: "달리기", action: "제자리에서 앞을 보고 달린다", loop: true },
  { name: "주먹", action: "주먹을 한 번 내지르고 처음 자세로 돌아온다", loop: false },
  { name: "발차기", action: "앞으로 한 번 차고 처음 자세로 돌아온다", loop: false },
  { name: "점프", action: "위로 한 번 뛰었다가 제자리에 내려온다", loop: false },
  { name: "맞기", action: "한 대 맞고 뒤로 휘청인다", loop: false },
  { name: "쓰러짐", action: "뒤로 쓰러져 바닥에 눕는다", loop: false },
];

const imageFiles = { accept: "image/png,image/jpeg,image/webp", pattern: /\.(png|jpe?g|webp)$/i };

const sourceLabels: Record<string, string> = {
  kling: "문장참고",
  pose: "포즈참고",
  puppet: "영상참고",
  "puppet-video": "영상참고",
  polish: "보정",
  "video-finish": "최근 영상",
  "still-finish": "자세 그림",
  cursor: "Cursor 스트립",
  sample: "샘플",
  "fal-pose": "FLUX 자세",
  luma: "Luma Ray 3.2",
  hailuo: "Hailuo-02",
  wan: "Wan 2.2 pose",
  h3: "H3 프리비즈",
  video: "영상",
};

function formatWhen(at: number) {
  const date = new Date(at);
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${hour}:${minute}`;
}

function promptName(prompt = "") {
  const match = prompt.match(/^Name:\s*(.+?)\.?\s*$/m);
  return match?.[1]?.trim() ?? "";
}

function downloadStem(result: { prompt?: string; motion?: string }) {
  const name = promptName(result.prompt) || motionTitle(result.motion) || "sprite";
  return name.replace(/[<>:"/\\|?*]/g, "").trim() || "sprite";
}

function motionTitle(motion = "") {
  if (!motion || motion === "current" || motion === "draft" || motion === "sprite" || motion.startsWith("set-")) return "";
  return motionLabel(motion);
}

function methodScreen(source: string): MethodId | null {
  if (source === "kling" || source === "pose" || source === "puppet") return source;
  if (source === "puppet-video") return "puppet";
  return null;
}

const quietBusy = new Set(["save", "take", "body", "matte", "matte-choice", "use", "stills", "redraw", "clip"]);
const workMotion = "current";

type PuppetShot = { image: string; label: string; feedback: string; usePrev: boolean; useNext: boolean };

function readFile(file: File, what: string) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`${what}을 읽지 못했습니다.`));
    reader.readAsDataURL(file);
  });
}

function puppetLabel(index: number, count: number) {
  if (index === 0) return "1 · 시작";
  if (index === count - 1) return `${count} · 끝`;
  return String(index + 1);
}

function fitPuppetShots(existing: PuppetShot[], count: number): PuppetShot[] {
  const safe = Math.max(2, Math.min(8, Math.round(count)));
  const next = existing.slice(0, safe).map((shot, index) => ({
    image: shot.image ?? "",
    label: puppetLabel(index, safe),
    feedback: shot.feedback ?? "",
    usePrev: Boolean(shot.usePrev) && index > 0,
    useNext: Boolean(shot.useNext) && index < safe - 1,
  }));
  while (next.length < safe) {
    const index = next.length;
    next.push({ image: "", label: puppetLabel(index, safe), feedback: "", usePrev: false, useNext: false });
  }
  return next;
}

function readStill(file: File) {
  return new Promise<string>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, 1024 / Math.max(image.width, image.height, 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error("이미지를 읽지 못했습니다."));
        return;
      }
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/png"));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("이미지를 읽지 못했습니다."));
    };
    image.src = url;
  });
}

function resultName(item: { motion?: string; prompt?: string }) {
  return promptName(item.prompt) || motionTitle(item.motion) || "이름 없는 동작";
}

function resultDetail(item: { source: string; number?: number; at?: number }) {
  return [sourceLabels[item.source] ?? item.source, item.at ? formatWhen(item.at) : ""].filter(Boolean).join(", ");
}

function showMatte(panel: HTMLElement | null) {
  panel?.scrollIntoView({ block: "nearest" });
}

function showStage() {
  document.querySelector(".stage-main")?.scrollTo({ top: 0 });
  document.querySelector(".stage")?.scrollIntoView({ block: "start" });
}

function savedResult(item: HistoryItem): Result {
  return { ...item, raw: "", score: 0, notes: [], log: "" };
}

function usable(seconds: number) {
  return seconds >= MOTION_MIN_SECONDS && seconds <= MOTION_MAX_SECONDS;
}

export function App() {
  const [description, setDescription] = useState("");
  const [poseTick, setPoseTick] = useState(0);
  const [action, setAction] = useState("");
  const [style, setStyle] = useState("pixel art");
  const [quality, setQuality] = useState<KlingQuality>(() => (localStorage.getItem("pp-kling-quality") === "pro" ? "pro" : "standard"));
  const [drawText, setDrawText] = useState("");
  const [drawPromptEdit, setDrawPromptEdit] = useState<string | null>(null);
  const [drawn, setDrawn] = useState("");
  const [model, setModel] = useState(() => localStorage.getItem("pp-model") || "auto");
  const [models, setModels] = useState<{ id: string; label: string }[]>([{ id: "auto", label: "계정 기본" }]);
  const [status, setStatus] = useState({
    ready: false,
    key: false,
    agent: false,
    claude: false,
    character: false,
    fal: false,
    take: false,
    takeSeconds: 0,
    takeTrimmed: false,
    takeExtendedFrom: 0,
    bodySeconds: 0,
    puppetSeconds: 0,
  });
  const [screen, setScreen] = useState<Screen>("kling");
  const [view, setView] = useState<"edit" | "result">("edit");
  const [promptEdit, setPromptEdit] = useState<string | null>(null);
  const [setName, setSetName] = useState("");
  const [loop, setLoop] = useState(() => localStorage.getItem("pp-loop") === "1");
  const [puppetShots, setPuppetShots] = useState<PuppetShot[]>([]);
  const [redrawIndex, setRedrawIndex] = useState<number | null>(null);
  const [puppetFrames, setPuppetFrames] = useState(() => {
    const saved = Number(localStorage.getItem("pp-puppet-frames"));
    return saved >= 2 && saved <= 8 ? saved : 6;
  });
  const stillToken = useRef(0);
  const [matteOffer, setMatteOffer] = useState<{ folder: string; compare: string; aHow: string; bHow: string; cHow: string; dHow: string; hasB: boolean } | null>(null);
  const [live, setLive] = useState<{ title: string; phase: string; since: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [busySince, setBusySince] = useState(0);
  const [character, setCharacter] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [clipStamp, setClipStamp] = useState(0);
  const [takeStamp, setTakeStamp] = useState(0);
  const [puppetSource, setPuppetSource] = useState<"stills" | "take">("take");
  const [retouching, setRetouching] = useState(false);
  const [hue, setHue] = useState(255);
  const [question, setQuestion] = useState<Question | null>(null);
  const answer = useRef<((yes: boolean) => void) | null>(null);
  const draftRef = useRef({ name: "", action: "", description: "" });
  draftRef.current = { name: setName, action, description };

  useEffect(() => {
    void (async () => {
      const response = await fetch("/api/status");
      const statusBody = await response.json();
      setStatus({ ...statusBody, ready: true });
      if (!statusBody.take && statusBody.puppetSeconds > 0) setPuppetSource("stills");
      const boot = typeof statusBody.boot === "string" ? statusBody.boot : "";
      const previous = localStorage.getItem("pp-boot");
      if (boot && previous === boot) {
        setSetName((current) => current || localStorage.getItem("pp-name") || "");
        setAction((current) => current || localStorage.getItem("pp-action") || "");
        setDescription((current) => current || localStorage.getItem("pp-description") || "");
      } else if (boot) {
        localStorage.removeItem("pp-name");
        localStorage.removeItem("pp-action");
        localStorage.removeItem("pp-description");
        localStorage.removeItem("pp-draft-kept");
        clearPoseStore();
        localStorage.setItem("pp-boot", boot);
        const typed = draftRef.current;
        if (typed.name) localStorage.setItem("pp-name", typed.name);
        if (typed.action) localStorage.setItem("pp-action", typed.action);
        if (typed.description) localStorage.setItem("pp-description", typed.description);
      }
      const from = localStorage.getItem("pp-set");
      if (from) adoptMotion(from, workMotion);
      const picture = await fetch("/api/character");
      const pictureBody = await picture.json() as { character?: string | null };
      if (!pictureBody.character) void showCharacter(null);
      if (pictureBody.character) setCharacter(pictureBody.character);
      else setScreen("character");
    })().catch(() => setError("SpriteGen 서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인하고 새로고침하세요."));
    void loadHistory();
    void fetch("/api/models")
      .then((response) => response.json())
      .then((body: { models?: { id: string; label: string }[] }) => {
        if (body.models?.length) setModels(body.models);
      })
      .catch(() => {});
  }, []);

  // The stage takes the color opposite the character's own, so any character stands out on it.
  useEffect(() => {
    if (!character) return;
    void showCharacter(character).catch(() => showCharacter(null));
    void cutout(character, 160).then(({ tint: [a, b] }) => {
      if (a || b) setHue(Math.round((Math.atan2(b, a) * 180) / Math.PI + 540) % 360);
    }).catch(() => {});
  }, [character]);

  useEffect(() => subscribeMotions(() => setPoseTick((value) => value + 1)), []);

  const busyRef = useRef("");
  busyRef.current = busy;

  useEffect(() => {
    if (busy) setBusySince((current) => current || Date.now());
    else setBusySince(0);
  }, [busy]);

  useEffect(() => {
    let stop = false;
    let working = false;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    async function poll() {
      try {
        const response = await fetch("/api/live");
        const body = await response.json() as { live: { title: string; phase: string; since: number } | null };
        if (stop) return;
        if (body.live) setLive(body.live);
        else if (!busyRef.current) setLive(null);
        if (working && !body.live) void loadHistory();
        working = Boolean(body.live);
      } catch {
        // 서버가 잠시 응답하지 않아도 마지막 진행 문구를 유지합니다.
      }
    }
    void poll();
    const poller = window.setInterval(() => void poll(), 1500);
    return () => {
      stop = true;
      window.clearInterval(tick);
      window.clearInterval(poller);
    };
  }, []);

  useEffect(() => {
    stillToken.current += 1;
    setRedrawIndex(null);
    setPuppetShots((existing) => fitPuppetShots(existing, puppetFrames));
  }, [puppetFrames]);

  function ask(next: Question) {
    return new Promise<boolean>((resolve) => {
      answer.current = resolve;
      setQuestion(next);
    });
  }

  function reply(yes: boolean) {
    setQuestion(null);
    answer.current?.(yes);
    answer.current = null;
  }

  async function loadHistory() {
    try {
      const response = await fetch("/api/history");
      const body = await response.json() as { items?: HistoryItem[] };
      const items = body.items ?? [];
      setHistory(items);
      setResult((current) => {
        if (!current) return items.length ? savedResult(items[0]) : null;
        const found = items.find((item) => item.folder === current.folder);
        return found ? { ...current, number: found.number, at: found.at, prompt: found.prompt } : current;
      });
    } catch {
      setError("지난 결과를 불러오지 못했습니다. 새로고침해 보세요.");
    }
  }

  async function refresh() {
    const response = await fetch("/api/status");
    setStatus({ ...(await response.json()), ready: true });
  }

  async function post<T>(path: string, payload: unknown) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.json() as T & { error?: string };
    if (!response.ok) throw new Error(body.error ?? "요청이 실패했습니다.");
    return body;
  }

  async function attempt(name: string, fallback: string, work: () => Promise<void>) {
    setBusy(name);
    setError("");
    try {
      await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : fallback);
    } finally {
      setBusy("");
    }
  }

  function openSaved(folder: string) {
    const item = history.find((entry) => entry.folder === folder);
    if (!item) return;
    setMatteOffer(null);
    setRetouching(false);
    setResult(savedResult(item));
    setView("result");
    showStage();
  }

  function reuseSettings() {
    const next = result && methodScreen(result.source);
    const prompt = result?.prompt?.trim() ?? "";
    if (!next || !prompt) return;
    const line = (pattern: RegExp) => prompt.match(pattern)?.[1]?.trim() ?? "";
    const name = promptName(prompt);
    const told = line(/^Action:\s*(.+?)\.?\s*$/m);
    const marks = line(/^Markings on this same character.*?side:\s*(.+?)\.?\s*$/m);
    const look = line(/^Style:\s*(.+?)\.?\s*$/m) || "pixel art";
    const looped = /starts and ends in exactly the same pose/.test(prompt);
    rememberName(name);
    rememberDescription(marks);
    setStyle(look);
    if (next === "kling") {
      rememberAction(told);
      rememberLoop(looped);
    }
    const same = ([false, true, "video"] as const).some((turns) => motionPrompt(marks, look, looped, told, name, next !== "kling", turns) === prompt);
    setPromptEdit(same ? null : prompt);
    setScreen(next);
    setView("edit");
    setError("");
  }

  async function useDrawn() {
    if (!drawn) return;
    await attempt("character", "캐릭터를 저장하지 못했습니다.", async () => {
      const body = await post<{ character: string }>("/api/character", { image: drawn });
      setCharacter(body.character);
      setDrawn("");
      await refresh();
    });
  }

  async function uploadCharacter(file: File | undefined) {
    if (!file) return;
    await attempt("character", "캐릭터를 저장하지 못했습니다.", async () => {
      const body = await post<{ character: string }>("/api/character", { image: await readFile(file, "이미지") });
      setCharacter(body.character);
      await refresh();
    });
  }

  async function drawWithCursor() {
    setDrawn("");
    setLive({ title: "캐릭터 그리기", phase: "Cursor가 캐릭터를 그리고 있습니다", since: Date.now() });
    await attempt("draw", "캐릭터를 그리지 못했습니다.", async () => {
      const body = await post<{ image: string }>("/api/character-draw", { description: drawText, style, model, prompt: drawPrompt });
      setDrawn(body.image);
    });
  }

  function openScreen(next: Screen) {
    if (next !== screen) setPromptEdit(null);
    document.querySelector(".stage-main")?.scrollTo({ top: 0 });
    setScreen(next);
    setView("edit");
    setError("");
  }

  function rememberName(value: string) {
    setSetName(value);
    localStorage.setItem("pp-name", value);
  }

  function rememberAction(value: string) {
    setAction(value);
    localStorage.setItem("pp-action", value);
  }

  function rememberDescription(value: string) {
    setDescription(value);
    localStorage.setItem("pp-description", value);
  }

  function rememberLoop(value: boolean) {
    setLoop(value);
    localStorage.setItem("pp-loop", value ? "1" : "0");
  }

  const selected = methodById(screen);
  const motionName = setName.replace(/\s+/g, " ").trim();
  const bodySeconds = status.bodySeconds;
  const puppetSeconds = status.puppetSeconds;
  const takeReady = status.take && usable(status.takeSeconds);
  const puppetReady = usable(puppetSeconds);
  const useUploaded = puppetSource === "take";
  const sourceSeconds = selected?.id === "pose"
    ? (usable(bodySeconds) ? bodySeconds : 0)
    : useUploaded ? (takeReady ? status.takeSeconds : 0) : puppetReady ? puppetSeconds : 0;
  const priceLine = selected?.id === "kling" ? KLING_PRICES[quality] : motionPrice(sourceSeconds);
  const builtPrompt = selected
    ? motionPrompt(
        description.trim(),
        style.trim() || "pixel art",
        selected.id === "kling" ? loop : false,
        selected.id === "kling" ? action.trim() : "",
        motionName,
        selected.kind === "motion",
        selected.id === "puppet" && useUploaded ? "video" : poseTick >= 0 && motionTurns(workMotion),
      )
    : "";
  const sendPrompt = promptEdit ?? builtPrompt;
  const builtDrawPrompt = characterPrompt(drawText.trim(), style.trim() || "pixel art");
  const drawPrompt = drawPromptEdit ?? builtDrawPrompt;

  function missing() {
    if (!status.ready) return "서버에 연결하는 중입니다.";
    if (screen === "character") {
      if (!status.key) return "그리려면 왼쪽 위 키 버튼에서 Cursor 키를 넣어 주세요. 그림 올리기는 지금도 됩니다.";
      if (!status.agent) return "그리려면 Cursor agent가 필요합니다. 그림 올리기는 지금도 됩니다.";
      return drawText.trim() ? "" : "그릴 캐릭터를 적어 주세요.";
    }
    if (!status.fal) return "왼쪽 위 키 버튼에서 fal.ai 키를 넣어 주세요.";
    if (!character) return "기준 캐릭터를 먼저 올려 주세요.";
    if (screen === "kling" && !action.trim() && promptEdit === null) return "동작을 고르거나 적어 주세요.";
    if (screen === "pose" && !sourceSeconds) return "3D 몸으로 영상을 먼저 만들어 주세요.";
    if (screen === "puppet" && !sourceSeconds) return useUploaded ? "따라 할 영상을 올려 주세요." : "인형 그림으로 영상을 먼저 만들어 주세요.";
    return sendPrompt.trim() ? "" : "보낼 문장이 비어 있습니다.";
  }

  async function generateMethod() {
    if (!character || !selected) return;
    const follow = selected.id === "kling" ? "" : selected.id === "pose" ? "3D 몸 영상" : useUploaded ? "직접 올린 영상" : "인형 그림 영상";
    const agreed = await ask({
      title: `${motionName || "스프라이트"} 만들기`,
      rows: [["방식", selected.title], ...(follow ? [["따라 할 영상", `${follow} ${sourceSeconds.toFixed(1)}초`] as [string, string]] : []), ["비용", priceLine]],
      note: promptEdit === null ? "취소하면 비용이 없습니다." : "직접 고친 문장을 그대로 보냅니다. 취소하면 비용이 없습니다.",
      ok: "유료로 만들기",
      image: character,
    });
    if (!agreed) return;
    showStage();
    setLive({ title: motionName ? `${selected.title} · ${motionName}` : selected.title, phase: "요청을 보내는 중입니다", since: Date.now() });
    await attempt("method", "영상 생성에 실패했습니다.", async () => {
      const body = await post<Result>("/api/generate-method", {
        description,
        style,
        motion: workMotion,
        method: selected.id,
        action: selected.id === "kling" ? action : "",
        quality,
        name: motionName,
        loop,
        video: selected.id === "puppet" && useUploaded ? "take" : "puppet",
        prompt: sendPrompt,
      });
      setMatteOffer(null);
      setResult({ ...body, prompt: sendPrompt });
      setView("result");
    });
    void loadHistory();
  }

  async function saveCells(cells: Cell[], name: string) {
    await attempt("save", "결과를 저장하지 못했습니다.", async () => {
      const arts = trim(cells);
      const { folder } = await post<{ folder: string }>("/api/sprites", {
        source: "polish",
        name,
        frames: arts.map((art) => picture(art)),
        sheet: sheetOf(arts),
        times: cells.map((cell) => cell.time),
      });
      const response = await fetch("/api/history");
      const items = ((await response.json()) as { items?: HistoryItem[] }).items ?? [];
      setHistory(items);
      const saved = items.find((item) => item.folder === folder);
      if (saved) setResult(savedResult(saved));
      setRetouching(false);
      setView("result");
      showStage();
    });
  }

  async function payForRetouch(question: Question | null, work: (step: (phase: string) => void, send: (body: object) => Promise<{ recipe?: unknown; order?: string }>) => Promise<void>) {
    if (question && !(await ask(question))) return;
    const since = Date.now();
    const title = `보정 · ${result ? resultName(result) : ""}`;
    await attempt("retouch", "보정하지 못했습니다.", () => work(
      (phase) => setLive({ title, phase, since }),
      (body) => post("/api/retouch", body),
    ));
  }

  async function makeBodyClip(source: { frames: Frame[] }) {
    await attempt("body", "몸 영상을 저장하지 못했습니다.", async () => {
      const pngs = await actorShotPngs(actorPoses(source.frames));
      await post("/api/local-clip", { motion: workMotion, frames: pngs });
      setClipStamp(Date.now());
      await refresh();
    });
  }

  async function makePuppetStills() {
    const text = action.trim();
    if (!text || text.length > 80) {
      setError("동작 설명은 80자 안으로 적어 주세요.");
      return;
    }
    const count = Math.max(2, Math.min(8, Math.round(puppetFrames)));
    const agreed = await ask({
      title: `인형 그림 ${count}장을 그릴까요?`,
      rows: [["동작", text], ["비용", `Cursor 유료 호출 ${count}번`]],
      note: puppetShots.some((shot) => shot.image) ? "지금 있는 인형 그림은 새 그림으로 바뀝니다." : "취소하면 비용이 없습니다.",
      ok: "그리기",
    });
    if (!agreed) return;
    const token = ++stillToken.current;
    const next = fitPuppetShots([], count);
    setPuppetShots(next);
    await attempt("stills", "회색 인형 그림을 만들지 못했습니다.", async () => {
      for (let index = 0; index < count; index += 1) {
        if (token !== stillToken.current) return;
        const body = await post<{ image: string }>("/api/puppet-frame", { action: text, index, count });
        if (token !== stillToken.current) return;
        next[index] = { ...next[index], image: body.image };
        setPuppetShots(next.map((shot) => ({ ...shot })));
      }
    });
  }

  async function putPuppetFiles(files: File[], start: number) {
    const list = files.filter((file) => /\.(png|jpe?g|webp)$/i.test(file.name)).slice(0, puppetFrames - start);
    if (!list.length) {
      setError("PNG, JPEG, WebP만 넣을 수 있습니다.");
      return;
    }
    try {
      const images: string[] = [];
      for (const file of list) images.push(await readStill(file));
      setError("");
      setPuppetShots((existing) => {
        const shots = fitPuppetShots(existing, puppetFrames);
        images.forEach((image, offset) => {
          const index = start + offset;
          if (shots[index]) shots[index] = { ...shots[index], image };
        });
        return shots;
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "이미지를 읽지 못했습니다.");
    }
  }

  async function redrawPuppetFrame(index: number) {
    const shot = puppetShots[index];
    const text = action.trim();
    const feedback = shot?.feedback?.trim() ?? "";
    if (!shot || !text || text.length > 80) {
      setError("동작 설명을 80자 안으로 적어 주세요.");
      return;
    }
    if (feedback.length > 200) {
      setError("피드백은 200자 안으로 적어 주세요.");
      return;
    }
    const usePrev = Boolean(shot.usePrev) && index > 0;
    const useNext = Boolean(shot.useNext) && index < puppetShots.length - 1;
    const refs = [usePrev ? "앞 그림" : "", useNext ? "뒷 그림" : ""].filter(Boolean).join(", ");
    const agreed = await ask({
      title: `${shot.label} 그림만 다시 그릴까요?`,
      rows: [["동작", text], ...(feedback ? [["고칠 점", feedback] as [string, string]] : []), ["참고", refs || "없음"], ["비용", "Cursor 유료 호출 1번"]],
      note: "취소하면 비용이 없습니다.",
      ok: "다시 그리기",
    });
    if (!agreed) return;
    setRedrawIndex(index);
    setBusy("redraw");
    setError("");
    try {
      const body = await post<{ image: string }>("/api/puppet-frame", {
        action: text,
        index,
        count: puppetShots.length,
        feedback,
        previous: usePrev ? puppetShots[index - 1]?.image : "",
        next: useNext ? puppetShots[index + 1]?.image : "",
      });
      if (!body.image) throw new Error("다시 그린 그림이 없습니다.");
      setPuppetShots((existing) => existing.map((item, itemIndex) => (
        itemIndex === index ? { ...item, image: body.image, feedback: item.feedback ?? "", usePrev: Boolean(item.usePrev), useNext: Boolean(item.useNext) } : item
      )));
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "이 장을 다시 그리지 못했습니다.";
      setError(message);
    } finally {
      setRedrawIndex(null);
      setBusy("");
    }
  }

  async function makePuppetClip() {
    if (puppetShots.length !== puppetFrames) return;
    await attempt("clip", "회색 인형 영상을 저장하지 못했습니다.", async () => {
      await post("/api/puppet-clip", { motion: workMotion, frames: puppetShots.map((shot) => shot.image) });
      setPuppetSource("stills");
      setClipStamp(Date.now());
      await refresh();
    });
  }

  async function uploadTake(file: File | undefined) {
    if (!file) return;
    await attempt("take", "영상을 저장하지 못했습니다.", async () => {
      await post("/api/performance", { video: await readFile(file, "영상") });
      setPuppetSource("take");
      setTakeStamp(Date.now());
      await refresh();
    });
  }

  async function clearBackdrop() {
    if (!result?.folder) return;
    const folder = result.folder;
    await attempt("matte", "배경 비교를 만들지 못했습니다.", async () => {
      const body = await post<{ compare?: string; aHow?: string; bHow?: string; cHow?: string; dHow?: string; hasB?: boolean }>("/api/clear-backdrop", { folder });
      if (!body.compare || !body.aHow || !body.bHow || !body.cHow || !body.dHow) throw new Error("배경 비교를 만들지 못했습니다.");
      setMatteOffer({ folder, compare: body.compare, aHow: body.aHow, bHow: body.bHow, cHow: body.cHow, dHow: body.dHow, hasB: Boolean(body.hasB) });
    });
  }

  async function chooseMatte(pick: "a" | "b" | "c" | "d") {
    if (!result?.folder || matteOffer?.folder !== result.folder) return;
    const folder = result.folder;
    await attempt("matte-choice", "고른 배경을 저장하지 못했습니다.", async () => {
      const body = await post<{ frames?: string[]; sheet?: string; notes?: string[] }>("/api/clear-backdrop", { folder, choice: pick });
      if (!body.frames || !body.sheet) throw new Error("고른 배경을 저장하지 못했습니다.");
      const frames = body.frames;
      const sheet = body.sheet;
      const notes = body.notes ?? [];
      setResult((current) => current?.folder === folder ? { ...current, frames, sheet, notes } : current);
      setMatteOffer(null);
      void loadHistory();
    });
  }

  function editShot(index: number, change: Partial<PuppetShot>) {
    setPuppetShots((existing) => existing.map((shot, at) => (at === index ? { ...shot, ...change } : shot)));
  }

  const making = Boolean(live) || (busy !== "" && !quietBusy.has(busy));
  const elapsed = Math.max(0, Math.round((now - (live?.since || busySince || now)) / 1000));
  const blocked = missing();
  const editing = view === "edit" && (screen === "pose" || screen === "character");
  const offer = matteOffer && matteOffer.folder === result?.folder ? matteOffer : null;
  const nameField = (
    <label className="field">
      <span>동작 이름</span>
      <input value={setName} maxLength={40} placeholder="예: 강펀치" onChange={(event) => rememberName(event.target.value)} />
    </label>
  );
  const promptField = (
    <PromptField value={sendPrompt} edited={promptEdit !== null} onChange={setPromptEdit} onReset={() => setPromptEdit(null)}>
      <label className="field">
        <span>캐릭터의 무늬나 표식</span>
        <input value={description} placeholder="예: 등에 흰 용 그림" onChange={(event) => rememberDescription(event.target.value)} />
      </label>
    </PromptField>
  );

  return (
    <div className="app" style={{ "--hue": hue } as CSSProperties}>
      <section className="panel" aria-label="만들기">
        <div className="panel-body">
          <header className="brand-row">
            <span className="brand">Sprite<span>Gen</span></span>
            <KeyButton refreshAt={history.length} onChange={() => void refresh()} />
          </header>
          <button type="button" className="who" aria-pressed={screen === "character"} onClick={() => openScreen("character")}>
            <span className="who-face">{character && <Actor src={character} small />}</span>
            <span>
              <b>{character ? "기준 캐릭터" : "기준 캐릭터가 없습니다"}</b>
              <small>{character ? "눌러서 바꾸기" : "눌러서 올리기"}</small>
            </span>
          </button>
          <Segments label="만드는 방식" value={screen as MethodId} options={methodTabs} onChange={openScreen} />

          {screen === "character" && (
            <>
              <Drop
                {...imageFiles}
                title="그림 올리기"
                hint="PNG, JPEG, WebP. 여기에 끌어다 놓아도 됩니다."
                disabled={Boolean(busy)}
                onFiles={([file]) => void uploadCharacter(file)}
                onReject={setError}
              />
              <label className="field">
                <span>또는 글로 그리기</span>
                <textarea value={drawText} placeholder="예: 빨간 머리띠를 한 격투가" onChange={(event) => setDrawText(event.target.value)} />
              </label>
              <Segments
                label="그림 스타일"
                value={style}
                options={[{ id: "pixel art", label: "픽셀아트" }, { id: "chibi pixel art", label: "치비" }, { id: "clean cartoon sprite", label: "카툰" }]}
                onChange={setStyle}
              />
              <PromptField value={drawPrompt} edited={drawPromptEdit !== null} onChange={setDrawPromptEdit} onReset={() => setDrawPromptEdit(null)}>
                <label className="field">
                  <span>Cursor 모델</span>
                  <select
                    value={models.some((item) => item.id === model) ? model : "auto"}
                    onChange={(event) => {
                      setModel(event.target.value);
                      localStorage.setItem("pp-model", event.target.value);
                    }}
                  >
                    {models.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
              </PromptField>
            </>
          )}

          {screen === "kling" && (
            <>
              <div className="chips" role="group" aria-label="자주 쓰는 동작">
                {presets.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    aria-pressed={setName === item.name && action === item.action}
                    onClick={() => {
                      rememberName(item.name);
                      rememberAction(item.action);
                      rememberLoop(item.loop);
                    }}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
              <label className="field">
                <span>어떤 동작인가요?</span>
                <textarea value={action} maxLength={80} placeholder="예: 주먹을 한 번 내지른다" onChange={(event) => rememberAction(event.target.value)} />
              </label>
              {nameField}
              <label className="check">
                <input type="checkbox" checked={loop} onChange={(event) => rememberLoop(event.target.checked)} />
                <span>계속 반복되는 동작</span>
              </label>
              <Segments
                label="품질"
                value={quality}
                options={[{ id: "standard", label: "스탠다드", hint: KLING_PRICES.standard }, { id: "pro", label: "프로", hint: KLING_PRICES.pro }]}
                onChange={(next) => {
                  setQuality(next);
                  localStorage.setItem("pp-kling-quality", next);
                }}
              />
              {promptField}
            </>
          )}

          {screen === "pose" && (
            <>
              <p className="help">{usable(bodySeconds)
                ? `캐릭터가 이 3D 몸 영상 ${bodySeconds.toFixed(1)}초를 따라 합니다. 자세를 바꿨으면 영상을 다시 만들어 주세요.`
                : "3D 몸에서 자세를 잡고 영상 만들기를 누르면, 캐릭터가 그 영상을 따라 합니다."}</p>
              {bodySeconds > 0 && <video className="clip" src={`/api/media?id=performance&motion=${workMotion}&t=${clipStamp}`} autoPlay loop muted playsInline />}
              {nameField}
              {promptField}
            </>
          )}

          {screen === "puppet" && (
            <>
              <Segments
                label="따라 할 영상"
                value={puppetSource}
                disabled={Boolean(busy)}
                options={[{ id: "take", label: "영상 올리기" }, { id: "stills", label: "인형 그림으로" }]}
                onChange={setPuppetSource}
              />
              {useUploaded ? (
                <>
                  {takeReady && <video className="clip" src={`/api/media?id=take&t=${takeStamp}`} controls autoPlay loop muted playsInline />}
                  <Drop
                    accept="video/mp4,video/webm"
                    pattern={/\.(mp4|webm)$/i}
                    title={busy === "take" ? "올리는 중" : takeReady ? "다른 영상 올리기" : "따라 할 영상 올리기"}
                    hint={`MP4, WebM. ${MOTION_MIN_SECONDS}초에서 ${MOTION_MAX_SECONDS}초가 좋습니다.`}
                    disabled={Boolean(busy)}
                    onFiles={([file]) => void uploadTake(file)}
                    onReject={setError}
                  />
                  {takeReady && status.takeTrimmed && <p className="help">{MOTION_MAX_SECONDS}초를 넘겨 앞 {MOTION_MAX_SECONDS - 1}초만 남겼습니다.</p>}
                  {takeReady && status.takeExtendedFrom > 0 && <p className="help">원래 {status.takeExtendedFrom.toFixed(1)}초라서 동작을 늦춰 3초로 늘렸습니다.</p>}
                </>
              ) : (
                <>
                  <label className="field">
                    <span>어떤 동작인가요?</span>
                    <textarea value={action} maxLength={80} placeholder="예: 앉았다가 위로 주먹을 올려친다" onChange={(event) => rememberAction(event.target.value)} />
                  </label>
                  <label className="field">
                    <span>그림 {puppetFrames}장</span>
                    <input
                      type="range"
                      min={2}
                      max={8}
                      value={puppetFrames}
                      disabled={Boolean(busy)}
                      onChange={(event) => {
                        const count = Number(event.target.value);
                        setPuppetFrames(count);
                        localStorage.setItem("pp-puppet-frames", String(count));
                      }}
                    />
                  </label>
                  <div className="row">
                    <button type="button" disabled={Boolean(busy) || !status.agent || !action.trim()} onClick={() => void makePuppetStills()}>
                      {busy === "stills" ? `${Math.min(puppetFrames, puppetShots.filter((shot) => shot.image).length + 1)}/${puppetFrames} 그리는 중` : "인형 그림 그리기"}
                    </button>
                    <Drop {...imageFiles} title="그림 여러 장 넣기" compact multiple disabled={Boolean(busy)} onFiles={(files) => void putPuppetFiles(files, 0)} onReject={setError} />
                  </div>
                  <div className="shots">
                    {puppetShots.map((item, index) => (
                      <figure key={index}>
                        {item.image ? <img src={item.image} alt={`${item.label} 그림`} /> : <div className="shot-empty">비어 있음</div>}
                        <figcaption>{item.label}</figcaption>
                        <Drop {...imageFiles} title={item.image ? "바꾸기" : "넣기"} compact disabled={Boolean(busy)} onFiles={(files) => void putPuppetFiles(files, index)} onReject={setError} />
                        {item.image && (
                          <details className="more">
                            <summary>다시 그리기</summary>
                            <div className="stack">
                              <textarea aria-label={`${item.label} 그림에서 고칠 점`} value={item.feedback} maxLength={200} placeholder="고칠 점" onChange={(event) => editShot(index, { feedback: event.target.value })} />
                              {index > 0 && (
                                <label className="check">
                                  <input type="checkbox" checked={item.usePrev} onChange={(event) => editShot(index, { usePrev: event.target.checked })} />
                                  <span>앞 그림 참고</span>
                                </label>
                              )}
                              {index < puppetShots.length - 1 && (
                                <label className="check">
                                  <input type="checkbox" checked={item.useNext} onChange={(event) => editShot(index, { useNext: event.target.checked })} />
                                  <span>뒤 그림 참고</span>
                                </label>
                              )}
                              <button type="button" disabled={Boolean(busy)} onClick={() => void redrawPuppetFrame(index)}>
                                {redrawIndex === index ? "그리는 중" : "이 장만 그리기"}
                              </button>
                            </div>
                          </details>
                        )}
                      </figure>
                    ))}
                  </div>
                  <button type="button" className="solid" disabled={Boolean(busy) || puppetShots.length !== puppetFrames || puppetShots.some((shot) => !shot.image)} onClick={() => void makePuppetClip()}>
                    {busy === "clip" ? "영상 저장 중" : "이 그림들로 영상 만들기 (무료)"}
                  </button>
                  {puppetSeconds > 0 && (
                    <>
                      <video className="clip" src={`/api/media?id=puppet&motion=${workMotion}&t=${clipStamp}`} autoPlay loop muted playsInline />
                      <p className="help">지금 저장된 영상입니다. 그림을 바꿨으면 영상을 다시 만들어 주세요.</p>
                    </>
                  )}
                </>
              )}
              {nameField}
              {promptField}
            </>
          )}
        </div>
        <footer className="panel-foot">
          {blocked && <p>{blocked}</p>}
          {screen === "character" ? (
            <button type="button" className="make" disabled={making || Boolean(busy) || Boolean(blocked) || !drawPrompt.trim()} onClick={() => {
              setView("edit");
              showStage();
              void drawWithCursor();
            }}>
              <b>{busy === "draw" ? "그리는 중" : "캐릭터 그리기"}</b>
              <small>Cursor 1회</small>
            </button>
          ) : (
            <button type="button" className="make" disabled={making || Boolean(busy) || Boolean(blocked)} onClick={() => void generateMethod()}>
              <b>{making ? "만드는 중" : motionName ? `${motionName} 만들기` : "스프라이트 만들기"}</b>
              <small>{priceLine}</small>
            </button>
          )}
        </footer>
      </section>

      <main className={editing ? "stage" : "stage with-gallery"}>
        <div className={editing && screen === "pose" ? "stage-main" : "stage-main lit"}>
          {making && (
            <Progress
              title={live?.title ?? "만드는 중"}
              phase={live?.phase ?? "요청을 보내는 중입니다"}
              seconds={elapsed}
              video={busy !== "draw" && !/Cursor|인형/.test(`${live?.title ?? ""}${live?.phase ?? ""}`)}
            />
          )}
          {(screen === "pose" || screen === "character") && (
            <div className="views">
              <Segments
                label="큰 화면에 볼 것"
                value={view}
                options={[{ id: "edit", label: screen === "pose" ? "3D 포즈" : "기준 그림" }, { id: "result", label: "결과" }]}
                onChange={setView}
              />
            </div>
          )}
          {screen === "pose" && (
            <div className="editor-slot" hidden={!editing}>
              <BodyEditor
                motion={workMotion}
                motionLabel={motionName || "동작"}
                busy={busy === "body"}
                onMake={(frames) => void makeBodyClip({ frames })}
              />
            </div>
          )}
          {screen === "character" && editing && (
            <div className="casting">
              <figure>
                {character ? <Actor src={character} alt="지금 기준 캐릭터" /> : <p>아직 그림이 없습니다. 그림을 올리거나 글로 그려 주세요.</p>}
                <figcaption>지금 기준 캐릭터</figcaption>
              </figure>
              {drawn && (
                <figure>
                  <Actor src={drawn} alt="새로 그린 캐릭터" />
                  <figcaption>새로 그린 캐릭터</figcaption>
                  <div className="row">
                    <button type="button" className="solid" disabled={Boolean(busy)} onClick={() => void useDrawn()}>기준으로 쓰기</button>
                    <button type="button" disabled={Boolean(busy)} onClick={() => setDrawn("")}>버리기</button>
                  </div>
                </figure>
              )}
            </div>
          )}
          {!editing && retouching && result && (
            <Retouch
              key={result.folder ?? "new"}
              folder={result.folder ?? ""}
              name={resultName(result)}
              action={result.prompt?.match(/^Action:\s*(.+?)\.?\s*$/m)?.[1] ?? ""}
              video={result.video}
              reference={result.reference ?? history.find((item) => item.folder === result.folder)?.reference}
              frames={result.frames}
              character={character}
              busy={making || Boolean(busy)}
              saving={busy === "save"}
              cursor={status.key && status.agent}
              claude={status.claude}
              models={models}
              onPaid={payForRetouch}
              onSave={(cells) => void saveCells(cells, resultName(result))}
              onClose={() => setRetouching(false)}
              onError={setError}
            />
          )}
          {!editing && !retouching && (result ? (
            <Player
              key={result.folder ?? "new"}
              name={resultName(result)}
              detail={resultDetail(result)}
              frames={result.frames}
              video={result.video}
              sheet={result.sheet}
              times={result.times}
              fileName={downloadStem(result)}
              onError={setError}
              actions={(
                <>
                  {methodScreen(result.source) && result.prompt && <button type="button" onClick={reuseSettings}>이 설정 불러오기</button>}
                  {!result.times && (result.video || result.frames.length > 1) && <button type="button" onClick={() => {
                    setRetouching(true);
                    showStage();
                  }}>보정</button>}
                </>
              )}
            >
              {offer && (
                <div className="matte" ref={showMatte}>
                  <h2>어떤 배경으로 저장할까요?</h2>
                  <img src={offer.compare} alt="A, B, C와 배경을 그대로 둔 D를 나란히 비교" />
                  <div className="matte-picks">
                    {([["a", offer.aHow], ["b", offer.bHow], ["c", offer.cHow], ["d", offer.dHow]] as const).map(([id, how]) => (
                      <button key={id} type="button" disabled={Boolean(busy) || (id === "b" && !offer.hasB)} onClick={() => void chooseMatte(id)}>
                        <b>{id.toUpperCase()}로 저장</b>
                        <small>{how}</small>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <details className="more">
                <summary>저장된 파일과 보낸 문장</summary>
                <div className="stack">
                  {result.folder && <p className="help">SpriteGen/.gen/{result.folder}</p>}
                  {result.folder && result.frames.length > 0 && !result.times && (
                    <div className="row">
                      <button type="button" disabled={Boolean(busy)} onClick={() => void clearBackdrop()}>{busy === "matte" ? "비교 그림 만드는 중" : "저장된 파일의 배경 지우기"}</button>
                      <span className="help">폴더에 있는 그림을 바꿉니다. 화면에서 받을 때는 필요 없습니다.</span>
                    </div>
                  )}
                  {result.notes.map((note) => <p key={note} className="help">{note}</p>)}
                  {result.prompt && <pre>{result.prompt}</pre>}
                </div>
              </details>
            </Player>
          ) : (
            <div className="empty">
              <h1>첫 스프라이트를 만들어 보세요</h1>
              <p>동작을 고르고 만들기를 누르면 여기에 8칸이 나옵니다.</p>
            </div>
          ))}
        </div>
        {!editing && history.length > 0 && (
          <Gallery
            items={history.map((item) => ({
              folder: item.folder,
              image: item.frames[Math.floor(item.frames.length / 2)] ?? "",
              first: item.frames[0] ?? "",
              name: resultName(item),
              detail: resultDetail(item),
            }))}
            current={result?.folder}
            onOpen={openSaved}
          />
        )}
      </main>
      {error && (
        <div className="toast" role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => setError("")}>닫기</button>
        </div>
      )}
      <Ask question={question} onAnswer={reply} />
    </div>
  );
}
