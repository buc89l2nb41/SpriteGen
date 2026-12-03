import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

type Look = { top: number; right: number; bottom: number; left: number; back: string | null };

const looks = new Map<string, Promise<Look | null>>();

// Finds where the character is inside a frame, so empty backdrop does not make it tiny on screen.
function measure(src: string) {
  const known = looks.get(src);
  if (known) return known;
  const made = new Promise<Look | null>((resolve) => {
    const image = new Image();
    image.onerror = () => resolve(null);
    image.onload = () => {
      const scale = Math.min(1, 240 / Math.max(image.width, image.height, 1));
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return resolve(null);
      ctx.drawImage(image, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height).data;
      const clear = data[3] < 16;
      const columns = new Uint16Array(width);
      const rows = new Uint16Array(height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const at = (y * width + x) * 4;
          if (data[at + 3] < 16) continue;
          const apart = Math.max(Math.abs(data[at] - data[0]), Math.abs(data[at + 1] - data[1]), Math.abs(data[at + 2] - data[2]));
          if (!clear && apart < 40) continue;
          columns[x] += 1;
          rows[y] += 1;
        }
      }
      const body = (count: number) => count > 1;
      const left = columns.findIndex(body);
      const top = rows.findIndex(body);
      if (left < 0 || top < 0) return resolve(null);
      let right = width - 1;
      let bottom = height - 1;
      while (!body(columns[right])) right -= 1;
      while (!body(rows[bottom])) bottom -= 1;
      resolve({
        left: left / width,
        top: top / height,
        right: 1 - (right + 1) / width,
        bottom: 1 - (bottom + 1) / height,
        back: clear ? null : `rgb(${data[0]}, ${data[1]}, ${data[2]})`,
      });
    };
    image.src = src;
  });
  looks.set(src, made);
  return made;
}

function useLook(sources: string[]) {
  const key = sources.join("\n");
  const [look, setLook] = useState<Look | null>(null);
  useEffect(() => {
    let stop = false;
    setLook(null);
    void Promise.all(sources.map(measure)).then((all) => {
      const found = all.filter((item): item is Look => item !== null);
      if (stop || !found.length) return;
      const least = (side: "top" | "right" | "bottom" | "left") => Math.max(0, Math.min(...found.map((item) => item[side])) - 0.02);
      setLook({ top: least("top"), right: least("right"), bottom: least("bottom"), left: least("left"), back: found[0].back });
    });
    return () => {
      stop = true;
    };
  }, [key]);
  return look;
}

function crop(look: Look | null): CSSProperties | undefined {
  if (!look) return undefined;
  const side = (value: number) => `${(value * 100).toFixed(2)}%`;
  return { objectViewBox: `inset(${side(look.top)} ${side(look.right)} ${side(look.bottom)} ${side(look.left)})` };
}

export function Player(props: {
  name: string;
  detail: string;
  frames: string[];
  video?: string;
  onSaveFrame: (index: number) => void;
  actions: ReactNode;
  children?: ReactNode;
}) {
  const { frames } = props;
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(7);
  const [source, setSource] = useState(false);
  const [whole, setWhole] = useState(false);
  const [back, setBack] = useState<"check" | "dark" | "light">("check");
  const look = useLook(frames);
  const at = frames.length ? frame % frames.length : 0;
  const showVideo = Boolean(props.video) && (source || !frames.length);

  useEffect(() => {
    if (!playing || frames.length < 2 || showVideo) return;
    const timer = window.setInterval(() => setFrame((value) => (value + 1) % frames.length), 1000 / speed);
    return () => window.clearInterval(timer);
  }, [playing, speed, frames.length, showVideo]);

  useEffect(() => {
    function key(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (event.ctrlKey || event.metaKey || event.altKey || showVideo || frames.length < 2) return;
      if (target.closest("input, textarea, select, dialog, video")) return;
      if (event.key === " " && !target.closest("button, summary")) {
        event.preventDefault();
        setPlaying((value) => !value);
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        setPlaying(false);
        setFrame((value) => (value + (event.key === "ArrowLeft" ? frames.length - 1 : 1)) % frames.length);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [frames.length, showVideo]);

  const clear = look !== null && look.back === null;
  return (
    <section className="player" aria-label="결과">
      <header className="stage-head">
        <div>
          <h1>{props.name}</h1>
          <p>{props.detail}</p>
        </div>
        <div className="row">{props.actions}</div>
      </header>
      <div className={clear ? `screen ${back}` : "screen"} style={look?.back && !showVideo ? { background: look.back } : undefined}>
        {showVideo
          ? <video src={props.video} autoPlay loop muted playsInline controls />
          : <img src={frames[at]} alt={`${props.name} ${at + 1}번 칸`} style={whole ? undefined : crop(look)} />}
      </div>
      {frames.length > 1 && !showVideo && (
        <div className="film">
          {frames.map((src, index) => (
            <button
              key={src}
              type="button"
              aria-label={`${index + 1}번 칸 보기`}
              aria-pressed={index === at}
              style={look?.back ? { background: look.back } : undefined}
              onClick={() => {
                setPlaying(false);
                setFrame(index);
              }}
            >
              <img src={src} alt="" style={crop(look)} />
            </button>
          ))}
        </div>
      )}
      <div className="row transport">
        {frames.length > 1 && !showVideo && (
          <>
            <button type="button" className="solid" onClick={() => setPlaying((value) => !value)}>{playing ? "멈춤" : "재생"}</button>
            <label className="speed">
              <span>속도</span>
              <input type="range" min={3} max={16} value={speed} onChange={(event) => setSpeed(Number(event.target.value))} />
              <output>초당 {speed}칸</output>
            </label>
          </>
        )}
        {frames.length > 0 && !showVideo && (
          <>
            <button type="button" aria-pressed={whole} onClick={() => setWhole((value) => !value)}>여백까지 보기</button>
            <button type="button" onClick={() => props.onSaveFrame(at)}>{at + 1}번 칸 받기</button>
          </>
        )}
        {props.video && frames.length > 0 && (
          <button type="button" aria-pressed={source} onClick={() => setSource((value) => !value)}>원본 영상</button>
        )}
        {clear && !showVideo && (
          <span className="swatches">
            {([["check", "바둑판 배경"], ["dark", "어두운 배경"], ["light", "밝은 배경"]] as const).map(([id, label]) => (
              <button key={id} type="button" className={id} aria-label={label} title={label} aria-pressed={back === id} onClick={() => setBack(id)} />
            ))}
          </span>
        )}
      </div>
      {props.children}
    </section>
  );
}

function Thumb(props: { src: string }) {
  const [look, setLook] = useState<Look | null>(null);
  return (
    <span className="thumb" style={look?.back ? { background: look.back } : undefined}>
      <img src={props.src} alt="" loading="lazy" style={crop(look)} onLoad={() => void measure(props.src).then(setLook)} />
    </span>
  );
}

export function Gallery(props: {
  items: { folder: string; image: string; name: string; detail: string }[];
  current?: string;
  onOpen: (folder: string) => void;
}) {
  return (
    <aside className="gallery" aria-label="지난 결과">
      <h2>지난 결과 <span>{props.items.length}</span></h2>
      <div className="gallery-list">
        {props.items.map((item) => (
          <button key={item.folder} type="button" aria-pressed={item.folder === props.current} onClick={() => props.onOpen(item.folder)}>
            {item.image ? <Thumb src={item.image} /> : <span className="thumb">영상만 있음</span>}
            <b>{item.name}</b>
            <small>{item.detail}</small>
          </button>
        ))}
      </div>
    </aside>
  );
}

const steps = ["보내기", "차례 기다리기", "영상 만들기", "칸 나누기"];

function stepOf(phase: string) {
  if (phase.includes("대기열")) return 1;
  if (phase.includes("영상을 만들고")) return 2;
  if (phase.includes("받고") || phase.includes("칸을")) return 3;
  return 0;
}

export function Progress(props: { title: string; phase: string; seconds: number; video: boolean }) {
  const now = stepOf(props.phase);
  const clock = `${Math.floor(props.seconds / 60)}:${String(props.seconds % 60).padStart(2, "0")}`;
  return (
    <div className="progress">
      <div role="status">
        <b>{props.title}</b>
        <span>{props.phase}</span>
      </div>
      {props.video && (
        <ol>
          {steps.map((label, index) => (
            <li key={label} className={index < now ? "done" : index === now ? "now" : ""} aria-current={index === now ? "step" : undefined}>{label}</li>
          ))}
        </ol>
      )}
      <time>{clock}</time>
    </div>
  );
}
