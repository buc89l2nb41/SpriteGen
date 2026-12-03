import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cutout, joinCells, type Cut } from "./cutout";
import { Segments } from "./parts";

/** Longest side of a small picture, in pixels. */
const small = 360;
const sides = ["top", "right", "bottom", "left"] as const;

/** Crops every frame by the same amount, so the character is large and does not jump around. */
function crop(cuts: Cut[]): CSSProperties | undefined {
  if (!cuts.length || cuts.some((cut) => !cut.clear)) return undefined;
  const inset = sides.map((side) => `${(Math.min(...cuts.map((cut) => cut[side])) * 100).toFixed(2)}%`);
  return { objectViewBox: `inset(${inset.join(" ")})` };
}

function useCuts(sources: string[]) {
  const key = sources.join("\n");
  const [made, setMade] = useState<{ key: string; cuts: Cut[]; full: boolean }>({ key: "", cuts: [], full: false });
  useEffect(() => {
    let stop = false;
    const load = async (limit?: number) => {
      const cuts = await Promise.all(sources.map((src) => cutout(src, limit, sources[0])));
      if (!stop) setMade({ key, cuts, full: !limit });
    };
    // Small pictures first, so the character is on stage right away.
    void load(small).then(() => load()).catch(() => {});
    return () => {
      stop = true;
    };
  }, [key]);
  return made.key === key ? made : { cuts: [], full: false };
}

/** One character without its backdrop. Waits until it is near the screen, since a gallery can be long. */
export function Actor(props: { src: string; first?: string; alt?: string; small?: boolean }) {
  const { src } = props;
  const [cut, setCut] = useState<Cut | null>(null);
  const spot = useRef<HTMLImageElement>(null);
  useEffect(() => {
    let stop = false;
    setCut(null);
    const watch = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      watch.disconnect();
      void cutout(src, props.small ? small : undefined, props.first).then((made) => {
        if (!stop) setCut(made);
      }).catch(() => {});
    }, { rootMargin: "200px" });
    if (spot.current) watch.observe(spot.current);
    return () => {
      stop = true;
      watch.disconnect();
    };
  }, [src, props.small]);
  return <img ref={spot} className="actor" src={cut?.src} alt={cut ? props.alt ?? "" : ""} style={cut ? crop([cut]) : undefined} />;
}

function save(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function read(src: string) {
  const response = await fetch(src);
  if (!response.ok) throw new Error("파일을 받지 못했습니다.");
  return response.blob();
}

type Back = "stage" | "check" | "light" | "original";

const backs: { id: Back; label: string }[] = [
  { id: "stage", label: "무대" },
  { id: "check", label: "투명" },
  { id: "light", label: "흰색" },
  { id: "original", label: "원본" },
];

export function Player(props: {
  name: string;
  detail: string;
  frames: string[];
  sheet: string;
  video?: string;
  /** How long each frame stays, in sixtieths of a second. */
  times?: number[];
  fileName: string;
  onError: (message: string) => void;
  actions: ReactNode;
  children?: ReactNode;
}) {
  const { frames } = props;
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(7);
  const [source, setSource] = useState(false);
  const [back, setBack] = useState<Back>("stage");
  const { cuts, full } = useCuts(frames);
  const at = frames.length ? frame % frames.length : 0;
  const showVideo = Boolean(props.video) && (source || !frames.length);
  const original = back === "original";
  const clear = cuts.length > 0 && cuts.every((cut) => cut.clear);
  const view = original ? undefined : crop(cuts);
  const pictures = original ? frames : cuts.map((cut) => cut.src);

  useEffect(() => {
    if (!playing || frames.length < 2 || showVideo) return;
    const hold = props.times ? ((props.times[at] ?? 6) * 1000) / 60 : 1000 / speed;
    const timer = window.setTimeout(() => setFrame((at + 1) % frames.length), hold);
    return () => window.clearTimeout(timer);
  }, [playing, speed, frames.length, showVideo, at, props.times]);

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

  function download(work: () => Promise<void>) {
    work().catch((caught) => props.onError(caught instanceof Error ? caught.message : "파일을 받지 못했습니다."));
  }

  return (
    <section className="player" aria-label="결과">
      <header className="stage-head">
        <div>
          <h1>{props.name}</h1>
          <p>{props.detail}</p>
        </div>
        <div className="row">
          {props.actions}
          {props.sheet && (
            <button
              type="button"
              className="solid"
              disabled={!full}
              onClick={() => download(async () => save(clear && !original ? await joinCells(cuts) : await read(props.sheet), `${props.fileName}-sheet.png`))}
            >
              {clear && !original ? "투명 시트 받기" : "시트 받기"}
            </button>
          )}
        </div>
      </header>
      <div className={`screen ${showVideo ? "original" : back}`}>
        {showVideo
          ? <video src={props.video} autoPlay loop muted playsInline controls />
          : pictures[at] && <img className={view ? "stands" : undefined} src={pictures[at]} alt={`${props.name} ${at + 1}번 칸`} style={view} />}
      </div>
      <div className="deck">
        {frames.length > 1 && !showVideo && (
          <div className="film">
            {frames.map((src, index) => (
              <button
                key={src}
                type="button"
                aria-label={`${index + 1}번 칸 보기`}
                aria-pressed={index === at}
                onClick={() => {
                  setPlaying(false);
                  setFrame(index);
                }}
              >
                {pictures[index] && <img src={pictures[index]} alt="" style={view} />}
                <span>{index + 1}</span>
              </button>
            ))}
          </div>
        )}
        <div className="row transport">
          {frames.length > 1 && !showVideo && (
            <>
              <button type="button" className="play" onClick={() => setPlaying((value) => !value)}>{playing ? "멈춤" : "재생"}</button>
              {props.times ? <span className="speed">칸마다 정한 시간으로 재생합니다</span> : (
                <label className="speed">
                  <span>속도</span>
                  <input type="range" min={3} max={16} value={speed} onChange={(event) => setSpeed(Number(event.target.value))} />
                  <output>초당 {speed}칸</output>
                </label>
              )}
            </>
          )}
          {cuts.length > 0 && !showVideo && (
            <button type="button" disabled={!full} onClick={() => download(async () => save(await read(pictures[at]), `${props.fileName}_${String(at).padStart(2, "0")}.png`))}>
              {at + 1}번 칸 받기
            </button>
          )}
          {props.video && frames.length > 0 && (
            <button type="button" onClick={() => setSource((value) => !value)}>{source ? "칸으로 돌아가기" : "원본 영상"}</button>
          )}
          {clear && !showVideo && (
            <div className="backs">
              <Segments
                label="배경"
                value={back}
                options={backs.filter((item) => item.id !== "original" || cuts[0].src !== frames[0])}
                onChange={setBack}
              />
            </div>
          )}
        </div>
        {props.children}
      </div>
    </section>
  );
}

export function Gallery(props: {
  items: { folder: string; image: string; first: string; name: string; detail: string }[];
  current?: string;
  onOpen: (folder: string) => void;
}) {
  return (
    <aside className="gallery" aria-label="지난 결과">
      <h2>지난 결과 <span>{props.items.length}</span></h2>
      <div className="gallery-list">
        {props.items.map((item) => (
          <button key={item.folder} type="button" aria-pressed={item.folder === props.current} onClick={() => props.onOpen(item.folder)}>
            <span className="thumb">{item.image ? <Actor src={item.image} first={item.first} small /> : "영상만 있음"}</span>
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
