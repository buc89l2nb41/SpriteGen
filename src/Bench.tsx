import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { build, hex, letters, readRecipe, type Kit, type Piece } from "./compose.ts";
import { bounds, palette, recolor, toDots, type Color, type Dots } from "./dots.ts";
import { fillHair, largestBlack, openGaps, readHead, type Head } from "./hair.ts";
import { gridSheets, pairSheets, picture, readArt, readPictures, readReference, readVideo, type Cell, type Moments } from "./material";
import { RETOUCH_MODEL } from "./methods";
import { Segments, type Question } from "./parts";

const speeds = [{ id: "game", label: "게임 속도" }, { id: "slow", label: "느리게" }] as const;

/** Plays cells for as long as each one says, and lets each time be changed. Times are sixtieths of a second. */
export function Bench(props: {
  name: string;
  detail: string;
  cells: Cell[];
  onTime: (key: string, time: number) => void;
  onDrop?: (key: string) => void;
  /** The same moment of the original motion, shown next to the character. */
  original?: (key: string) => string | undefined;
  actions: ReactNode;
  children?: ReactNode;
}) {
  const { cells } = props;
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<"game" | "slow">("game");
  const at = cells.length ? frame % cells.length : 0;
  const hold = cells[at]?.time ?? 6;
  const drawn = useRef(new WeakMap<Dots, string>());
  const show = (art: Dots) => {
    const known = drawn.current.get(art) ?? picture(art);
    drawn.current.set(art, known);
    return known;
  };

  useEffect(() => {
    if (!playing || cells.length < 2) return;
    const timer = window.setTimeout(() => setFrame((at + 1) % cells.length), (hold * 1000 * (speed === "slow" ? 4 : 1)) / 60);
    return () => window.clearTimeout(timer);
  }, [playing, speed, at, hold, cells.length]);

  const boxes = cells.map((cell) => ({ box: bounds(cell.art), art: cell.art }));
  const least = (side: (box: NonNullable<ReturnType<typeof bounds>>, art: Dots) => number) =>
    `${(Math.min(...boxes.map(({ box, art }) => (box ? side(box, art) : 1))) * 100).toFixed(2)}%`;
  const view: CSSProperties | undefined = cells.length
    ? {
      objectViewBox: `inset(${least((box, art) => box.top / art.height)} ${least((box, art) => 1 - (box.right + 1) / art.width)} ${least((box, art) => 1 - (box.bottom + 1) / art.height)} ${least((box, art) => box.left / art.width)})`,
    }
    : undefined;

  return (
    <section className="player" aria-label={props.name}>
      <header className="stage-head">
        <div>
          <h1>{props.name}</h1>
          <p>{props.detail}</p>
        </div>
        <div className="row">{props.actions}</div>
      </header>
      <div className={cells.length || !props.children ? "screen stage" : "screen bare"}>{cells[at] && <img className="stands" src={show(cells[at].art)} alt={`${at + 1}번 칸`} style={view} />}
        {cells[at] && props.original?.(cells[at].key) && <figure className="beside"><img src={props.original(cells[at].key)} alt="원본 자세" /><figcaption>원본</figcaption></figure>}
      </div>
      <div className="deck">
        {cells.length > 0 && (
          <>
            <div className="film timed">
              {cells.map((cell, index) => (
                <div key={cell.key}>
                  <button
                    type="button"
                    aria-label={`${index + 1}번 칸 보기`}
                    aria-pressed={index === at}
                    onClick={() => {
                      setPlaying(false);
                      setFrame(index);
                    }}
                  >
                    <img src={show(cell.art)} alt="" style={view} />
                    <span>{index + 1}</span>
                  </button>
                  {props.onDrop && cells.length > 1 && <button type="button" className="drop-cell" aria-label={`${index + 1}번 칸 빼기`} onClick={() => props.onDrop?.(cell.key)}>×</button>}
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={cell.time}
                    aria-label={`${index + 1}번 칸을 보여 줄 시간, 60분의 1초`}
                    onChange={(event) => props.onTime(cell.key, Math.max(1, Math.min(120, Math.round(Number(event.target.value)) || 1)))}
                  />
                </div>
              ))}
            </div>
            <div className="row transport">
              <button type="button" className="play" onClick={() => setPlaying((value) => !value)}>{playing ? "멈춤" : "재생"}</button>
              <div className="backs"><Segments label="재생 속도" value={speed} options={[...speeds]} onChange={setSpeed} /></div>
              <span className="help">칸 아래 숫자는 보여 줄 시간입니다. 60이면 1초입니다.</span>
            </div>
          </>
        )}
        {props.children}
      </div>
    </section>
  );
}

const grains = [{ id: "coarse", label: "굵게" }, { id: "same", label: "기준 그림대로" }, { id: "fine", label: "곱게" }] as const;
type Grain = (typeof grains)[number]["id"];

/** One finished frame: a moment of the video, and what is done to it. */
type Step = { key: string; moment: number; time: number; move?: [number, number]; scale?: number; fix?: Piece[] };
type Plan = { steps: Step[]; note: string };

function readPlan(value: unknown, count: number): Plan {
  const plan = value as { frames?: { use?: string; time?: number; move?: [number, number]; scale?: number; fix?: Piece[] }[]; note?: string } | null;
  const steps = (Array.isArray(plan?.frames) ? plan.frames : []).slice(0, 16).flatMap((frame, i): Step[] => {
    const moment = Number(String(frame?.use ?? "").replace(/^g/, "")) - 1;
    if (!Number.isInteger(moment) || moment < 0 || moment >= count) return [];
    const time = Math.max(1, Math.min(120, Math.round(Number(frame.time)) || 6));
    return [{ key: `${Date.now()}-${i}`, moment, time, move: frame.move, scale: frame.scale, fix: Array.isArray(frame.fix) ? frame.fix : undefined }];
  });
  if (!steps.length) throw new Error("Claude의 보정 내용을 쓸 수 없습니다. 다시 시도해 주세요.");
  return { steps, note: typeof plan?.note === "string" ? plan.note : "" };
}

const recipeOf = (steps: Step[]) => ({ frames: steps.map(({ moment, time, move, scale, fix }) => ({ use: `g${moment + 1}`, time, move, scale, fix })) });

type Model = { id: string; label: string };
const claudeModels: Model[] = [{ id: "", label: "기본 모델" }, { id: "opus", label: "Opus" }, { id: "sonnet", label: "Sonnet" }, { id: "haiku", label: "Haiku" }, { id: "fable", label: "Fable" }];

/** Cursor lists one model once for every level of effort. */
function splitModel({ id, label }: Model) {
  const level = id.match(/(-thinking)?(-(none|minimal|low|medium|high|xhigh|extra-high|max))?(-thinking)?(-fast)?$/)?.[0] ?? "";
  return { family: id.slice(0, id.length - level.length), level: level.slice(1) || "기본", label: label.replace(/( (None|No|Minimal|Low|Medium|High|Extra High|Max|Thinking|Fast|\(NO ZDR\)))+$/, "") };
}

function CursorModel(props: { models: Model[]; value: string; onChange: (id: string) => void }) {
  const known = props.models.some((item) => item.id === props.value) ? props.models : [{ id: props.value, label: props.value }, ...props.models];
  const all = known.map((item) => ({ id: item.id, ...splitModel(item) }));
  const now = all.find((item) => item.id === props.value) ?? all[0];
  const families = all.filter((item, i) => all.findIndex((other) => other.family === item.family) === i);
  const levels = all.filter((item) => item.family === now.family);
  return (
    <>
      <select aria-label="Cursor 모델" value={now.family} onChange={(event) => {
        const next = all.filter((item) => item.family === event.target.value);
        props.onChange((next.find((item) => item.level === now.level) ?? next.find((item) => item.level === "medium") ?? next[0]).id);
      }}>
        {families.map((item) => <option key={item.family} value={item.family}>{item.label}</option>)}
      </select>
      {levels.length > 1 && (
        <select aria-label="생각 강도" value={now.id} onChange={(event) => props.onChange(event.target.value)}>
          {levels.map((item) => <option key={item.id} value={item.id}>{item.level}</option>)}
        </select>
      )}
    </>
  );
}

/** Finishes a generated motion: cleaned dots and colors for free, and Claude to match it to the original. */
export function Retouch(props: {
  folder: string;
  name: string;
  action: string;
  video?: string;
  reference?: string;
  frames: string[];
  character: string | null;
  busy: boolean;
  saving: boolean;
  /** Whether Cursor and Claude Code can be called from here. */
  cursor: boolean;
  claude: boolean;
  models: Model[];
  /** Shows progress and errors, and asks before anything is paid for. */
  onPaid: (question: Question | null, work: (step: (phase: string) => void, send: (body: object) => Promise<{ recipe?: unknown; order?: string }>) => Promise<void>) => Promise<void>;
  onSave: (cells: Cell[]) => void;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const [source, setSource] = useState<{ moments: Moments; originals: string[]; tall: number; first: number; colors: Color[]; head: Head | null; black: number } | null>(null);
  const [plan, setPlan] = useState<Plan>({ steps: [], note: "" });
  const [before, setBefore] = useState<Plan[]>([]);
  const [grain, setGrain] = useState<Grain>("same");
  const [cells, setCells] = useState<Cell[]>([]);
  const [feedback, setFeedback] = useState("");
  const [retouched, setRetouched] = useState(false);
  const [by, setBy] = useState<"cursor" | "claude">(() => (localStorage.getItem("pp-retouch-by") === "claude" ? "claude" : "cursor"));
  const [cursorModel, setCursorModel] = useState(() => localStorage.getItem("pp-retouch-cursor") ?? RETOUCH_MODEL);
  const [claudeModel, setClaudeModel] = useState(() => localStorage.getItem("pp-retouch-claude") ?? "");
  const [order, setOrder] = useState("");
  const [copied, setCopied] = useState(false);
  const answered = useRef(0);
  const inApp = by === "claude" && !props.claude;
  const drawn = useRef(new Map<string, Promise<Dots>>());
  const fail = (caught: unknown) => props.onError(caught instanceof Error ? caught.message : "칸을 보정하지 못했습니다.");

  useEffect(() => {
    let stop = false;
    let opened: Moments | null = null;
    void (async () => {
      const moments = props.video ? await readVideo(props.video) : readPictures(props.frames);
      opened = moments;
      if (stop) return moments.close();
      const reference = await readReference(props.character);
      const standing = await moments.grab(0);
      const first = bounds(standing)?.height ?? reference.tall;
      const head = props.character && reference.colors.length ? readHead(await readArt(props.character)) : null;
      const original = props.reference ? await readVideo(props.reference, moments.count) : null;
      original?.close();
      const saved = await fetch(`/api/retouch?folder=${props.folder}`).then((response) => response.json()).catch(() => ({})) as { recipe?: unknown; at?: number };
      answered.current = saved.at ?? 0;
      let colors = reference.colors;
      if (!colors.length) colors = palette([toDots(await moments.grab(0), first / reference.tall), toDots(await moments.grab(Math.floor(moments.count / 2)), first / reference.tall)], 32);
      if (stop) return;
      setSource({ moments, originals: original?.thumbs ?? [], tall: reference.tall, first, colors, head, black: largestBlack(toDots(standing, first / reference.tall, [0, 0])) });
      const count = Math.min(8, moments.count);
      const even: Plan = {
        note: "",
        steps: Array.from({ length: count }, (_, i) => Math.round((i * (moments.count - 1)) / Math.max(1, count - 1))).map((moment) => ({ key: String(moment), moment, time: 6 })),
      };
      setPlan(even);
      if (saved.recipe) {
        setPlan(readPlan(saved.recipe, moments.count));
        setBefore([even]);
        setRetouched(true);
      }
    })().catch((caught) => {
      if (!stop) fail(caught);
    });
    return () => {
      stop = true;
      opened?.close();
    };
  }, []);

  /** A moment redrawn on the dot grid, in the character's colors, with its hair back. */
  function momentArt(index: number) {
    if (!source) throw new Error("영상을 아직 펼치는 중입니다.");
    const key = `${grain} ${index}`;
    const made = drawn.current.get(key) ?? source.moments.grab(index).then((raw) => {
      const art = toDots(raw, (source.first / source.tall) * { coarse: 1.4, same: 1, fine: 0.7 }[grain], [0, 0]);
      if (raw.black && source.head && grain === "same") {
        openGaps(art, source.black);
        fillHair(art, source.head);
      }
      return recolor(art, source.colors);
    });
    drawn.current.set(key, made);
    return made;
  }

  async function draw(steps: Step[]): Promise<Cell[]> {
    const used = new Set(steps.flatMap((step) => [step.moment, ...(step.fix ?? []).flatMap((piece) => (piece.from ? [Number(piece.from.slice(1)) - 1] : []))]));
    const materials: Record<string, Dots> = {};
    for (const index of used) if (source && index >= 0 && index < source.moments.count) materials[`g${index + 1}`] = await momentArt(index);
    const { width, height } = Object.values(materials)[0];
    const kit: Kit = { width, height, colors: source?.colors ?? [], materials };
    const recipe = readRecipe({ frames: steps.map(({ moment, time, move, scale, fix }) => ({ time, pieces: [{ from: `g${moment + 1}`, move, scale }, ...(fix ?? [])] })) }, kit);
    return build(recipe, kit).map((art, i) => ({ key: steps[i].key, art, time: steps[i].time }));
  }

  useEffect(() => {
    if (!source || !plan.steps.length) return;
    let stop = false;
    void draw(plan.steps).then((made) => {
      if (!stop) setCells(made);
    }).catch((caught) => {
      if (!stop) fail(caught);
    });
    return () => {
      stop = true;
    };
  }, [source, plan.steps, grain]);

  function change(steps: Step[]) {
    setPlan((current) => ({ ...current, steps }));
  }

  function toggle(moment: number) {
    const { steps } = plan;
    if (steps.some((step) => step.moment === moment)) {
      const left = steps.filter((step) => step.moment !== moment);
      if (left.length) change(left);
    } else if (steps.length < 16) {
      const later = steps.findIndex((step) => step.moment > moment);
      const at = later < 0 ? steps.length : later;
      change([...steps.slice(0, at), { key: `${Date.now()}`, moment, time: 6 }, ...steps.slice(at)]);
    }
  }

  // The Claude app writes its answer to the result folder.
  useEffect(() => {
    if (!order || !source) return;
    const timer = window.setInterval(() => void fetch(`/api/retouch?folder=${props.folder}`).then((response) => response.json()).then((saved: { recipe?: unknown; at: number }) => {
      if (!saved.recipe || saved.at <= answered.current) return;
      answered.current = saved.at;
      const next = readPlan(saved.recipe, source.moments.count);
      setBefore((list) => [...list, plan]);
      setPlan(next);
      setRetouched(true);
      setFeedback("");
      setOrder("");
    }).catch(fail), 3000);
    return () => window.clearInterval(timer);
  }, [order, source, plan]);

  async function askRetouch(wish = "") {
    if (!source) return;
    const now = plan;
    const model = by === "cursor" ? cursorModel : claudeModel;
    const modelName = by === "cursor" ? props.models.find((item) => item.id === model)?.label ?? model : claudeModels.find((item) => item.id === model)?.label ?? model;
    await props.onPaid(inApp ? null : {
      title: wish ? "이렇게 고칠까요?" : `${props.name} 보정하기`,
      rows: [
        ["맞출 원본", source.originals.length ? "따라 한 영상" : "동작 문장"],
        ...(wish ? [["고칠 점", wish] as [string, string]] : []),
        ["맡길 곳", by === "cursor" ? "Cursor" : "Claude (내 로그인)"],
        ["모델", modelName],
        ["비용", by === "cursor" ? `Cursor 유료 호출 ${wish ? 1 : 2}번` : `Claude 호출 ${wish ? 1 : 2}번, 구독 사용량에서 나감`],
      ],
      note: wish ? "지금 모습은 이전으로 돌아가기로 되돌릴 수 있습니다." : "한 번은 원본에 맞는 장면을 고르고, 한 번은 결과를 다시 보고 고칩니다. 영상은 새로 만들지 않습니다.",
      ok: wish ? "고치기" : "보정하기",
    }, async (step, send) => {
      const arts: Dots[] = [];
      for (let i = 0; i < source.moments.count; i++) arts.push(await momentArt(i));
      const sheets = await pairSheets(arts, source.originals);
      if (!source.originals.length && props.character) sheets.push(picture(await readArt(props.character), 1));
      const base = {
        by: inApp ? "app" : by,
        model,
        folder: props.folder,
        name: props.name,
        action: props.action,
        sheets,
        original: source.originals.length > 0,
        colors: source.colors.map((color, i) => `${letters[i]}=${hex(color)}`).join(" "),
        width: arts[0].width,
        height: arts[0].height,
      };
      const look = async (steps: Step[]) => ({
        recipe: recipeOf(steps),
        pictures: gridSheets((await draw(steps)).map((cell, i) => [`f${i + 1}`, cell.art])),
      });
      if (inApp) {
        const { order: text } = await send(wish ? { ...base, ...(await look(now.steps)), feedback: wish } : base);
        setCopied(false);
        setOrder(text ?? "");
        return;
      }
      let next = now;
      if (!wish) {
        step(`${modelName}: 원본과 비교해 장면을 고르고 있습니다`);
        next = readPlan((await send(base)).recipe, source.moments.count);
        setBefore((list) => [...list, now]);
        setPlan(next);
        setRetouched(true);
      }
      step(`${modelName}: 결과를 보고 고치고 있습니다`);
      const last = readPlan((await send({ ...base, ...(await look(next.steps)), feedback: wish })).recipe, source.moments.count);
      if (wish) setBefore((list) => [...list, now]);
      setPlan(last);
      setFeedback("");
    });
  }

  const blocked = by === "cursor" && !props.cursor ? "Cursor에 맡기려면 Cursor 키와 Cursor agent가 필요합니다." : "";
  const shown = cells.map((cell) => ({ ...cell, time: plan.steps.find((step) => step.key === cell.key)?.time ?? cell.time }));
  return (
    <Bench
      name={props.name}
      detail={source ? plan.note || "도트와 색을 기준 그림에 맞췄습니다" : "영상을 펼치는 중입니다"}
      cells={shown}
      original={(key) => source?.originals[plan.steps.find((step) => step.key === key)?.moment ?? -1]}
      onTime={(key, time) => change(plan.steps.map((step) => (step.key === key ? { ...step, time } : step)))}
      onDrop={(key) => change(plan.steps.filter((step) => step.key !== key))}
      actions={(
        <>
          <button type="button" onClick={props.onClose}>{retouched ? "닫기" : "그만두기"}</button>
          {before.length > 0 && (
            <button type="button" disabled={props.busy} onClick={() => {
              setPlan(before[before.length - 1]);
              setBefore(before.slice(0, -1));
            }}>이전으로 돌아가기</button>
          )}
          <button type="button" className="solid" disabled={!shown.length || props.busy} onClick={() => props.onSave(shown)}>{props.saving ? "저장하는 중" : "새 결과로 저장"}</button>
        </>
      )}
    >
      {source && (
        <>
          <div className="row tell">
            <Segments label="맡길 곳" value={by} options={[{ id: "cursor", label: "Cursor" }, { id: "claude", label: "Claude" }]} disabled={props.busy} onChange={(next) => {
              setBy(next);
              setOrder("");
              localStorage.setItem("pp-retouch-by", next);
            }} />
            {by === "cursor" && <CursorModel models={props.models} value={cursorModel} onChange={(id) => {
              setCursorModel(id);
              localStorage.setItem("pp-retouch-cursor", id);
            }} />}
            {by === "claude" && props.claude && (
              <select aria-label="Claude 모델" value={claudeModel} onChange={(event) => {
                setClaudeModel(event.target.value);
                localStorage.setItem("pp-retouch-claude", event.target.value);
              }}>
                {claudeModels.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            )}
            <span className="help">{inApp ? "이 PC에 Claude Code CLI가 없어서 Claude 앱에 부탁합니다. 모델은 앱에서 고릅니다." : "그림을 볼 수 있는 모델이어야 합니다."}</span>
          </div>
          <form className="row tell" onSubmit={(event) => {
            event.preventDefault();
            if (!props.busy && !blocked && feedback.trim()) void askRetouch(feedback.trim());
          }}>
            <button type="button" className="make" disabled={props.busy || Boolean(blocked)} onClick={() => void askRetouch()}>{inApp ? "Claude 앱에서 보정" : retouched ? "다시 맡기기" : "보정 맡기기"} <small>{inApp ? "요청 만들기" : `${by === "cursor" ? "Cursor" : "Claude"} 2회`}</small></button>
            {retouched && (
              <>
                <input value={feedback} maxLength={300} aria-label="고칠 점" placeholder="고칠 점. 예: 발차기를 더 오래 보여 줘" onChange={(event) => setFeedback(event.target.value)} />
                <button type="submit" className="solid" disabled={props.busy || Boolean(blocked) || !feedback.trim()}>고쳐 달라고 하기</button>
              </>
            )}
            <span className="help">{blocked || (props.reference ? "따라 한 영상에 가장 가까운 장면만 남깁니다." : "따라 한 영상이 없어서 동작 문장에 맞춥니다.")}</span>
          </form>
          {order && (
            <div className="row tell order">
              <textarea readOnly aria-label="Claude 앱에 보낼 요청" value={order} rows={3} onFocus={(event) => event.target.select()} />
              <button type="button" className="solid" onClick={() => void navigator.clipboard.writeText(order).then(() => setCopied(true)).catch(() => props.onError("복사하지 못했습니다. 글을 직접 선택해 복사해 주세요."))}>{copied ? "복사했습니다" : "요청 복사"}</button>
              <span className="help">Claude 앱의 Code에서 모델을 고르고 붙여 넣으세요. 끝나면 여기에 저절로 나타납니다.</span>
            </div>
          )}
          <details className="more">
            <summary>직접 고르기</summary>
            <div className="stack">
              <div className="row">
                <b>도트 크기</b>
                <div className="grains"><Segments label="도트 크기" value={grain} options={[...grains]} onChange={setGrain} /></div>
              </div>
              <p className="help">장면을 누르면 넣고, 다시 누르면 뺍니다. 16칸까지 됩니다.</p>
              <div className="moments">
                {source.moments.thumbs.map((src, index) => (
                  <button key={index} type="button" aria-label={`장면 ${index + 1}`} aria-pressed={plan.steps.some((step) => step.moment === index)} onClick={() => toggle(index)}>
                    <img src={src} alt="" />
                  </button>
                ))}
              </div>
            </div>
          </details>
        </>
      )}
    </Bench>
  );
}
