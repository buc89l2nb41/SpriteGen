import { useEffect, useRef, useState } from "react";
import { ACTOR_FRAMES } from "./clips";
import { HumanMesh, type HumanMeshHandle } from "./HumanMesh";
import {
  editFacing,
  editFrame,
  facingAt,
  frameFacing,
  frameLabel,
  jointLabel,
  moveSelection,
  rotateSelectionAxis,
  isOwnPoseSave,
  loadMotion,
  poseAt,
  stand,
  resizeTimeline,
  saveMotion,
  subscribeMotions,
  takeCarry,
  unlockFrame,
  type BodyId,
  type Frame,
  type Pose,
} from "./pose";
import { drawTurnedBones } from "./poseDraw";
import { MomentDraft, PoseMoments } from "./PoseMoments";
import { fitAnalyzed, poseFromCoords, poseFromFeedback, promptReadsMotion, timelineFromPrompt } from "./posePrompt";

function toolName(tool: "move" | "rotate") {
  return tool === "rotate" ? "회전" : "이동";
}

function chosenLabel(ids: BodyId[]) {
  if (!ids.length) return "없음";
  const name = jointLabel[ids[ids.length - 1]];
  return ids.length === 1 ? name : `${name} 외 ${ids.length - 1}`;
}

function nudgePose(pose: Pose, joints: BodyId[], tool: "move" | "rotate", key: string, shift: boolean) {
  const anchor = joints[joints.length - 1];
  if (!anchor) return null;
  if (tool === "rotate") {
    const turn = { ArrowLeft: ["y", -1], ArrowRight: ["y", 1], ArrowUp: ["x", -1], ArrowDown: ["x", 1] }[key] as ["x" | "y", number] | undefined;
    if (!turn) return null;
    const amount = turn[1] * (shift ? 0.18 : 0.08);
    const axis = turn[0] === "x" ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    return rotateSelectionAxis(pose, joints, axis, amount);
  }
  const step = shift ? 0.02 : 0.008;
  const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[key];
  if (!delta) return null;
  const point = pose[anchor];
  return moveSelection(pose, joints, { x: point.x + delta[0], y: point.y + delta[1], z: point.z });
}

export function BodyEditor(props: {
  motion: string;
  motionLabel: string;
  busy: boolean;
  onMake: (frames: Frame[]) => void;
}) {
  const session = useState(() => loadMotion(props.motion))[0];
  const [frames, setFrames] = useState<Frame[]>(session.frames);
  const [current, setCurrent] = useState(0);
  const [selection, setSelection] = useState<BodyId[]>(["rWrist"]);
  const [tool, setTool] = useState<"move" | "rotate">("move");
  const [canUndo, setCanUndo] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [poseText, setPoseText] = useState("");
  const [poseNote, setPoseNote] = useState("");
  const [library, setLibrary] = useState<LibraryPose[]>([]);
  const [libraryName, setLibraryName] = useState("");
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryNote, setLibraryNote] = useState("");
  const [moments, setMoments] = useState<MomentDraft[]>([]);
  const momentsRef = useRef(moments);
  momentsRef.current = moments;
  const [reviewPose, setReviewPose] = useState<Pose | null>(null);
  const [editingMoment, setEditingMoment] = useState<number | null>(null);
  const editingRef = useRef<number | null>(null);
  const poseTextRef = useRef(poseText);
  poseTextRef.current = poseText;
  const humanRef = useRef<HumanMeshHandle>(null);
  const undoRef = useRef<({ kind: "frames"; frames: Frame[] } | { kind: "moment"; index: number; pose: Pose })[]>([]);
  const selectionRef = useRef(selection);
  const toolRef = useRef(tool);
  const currentRef = useRef(current);
  selectionRef.current = selection;
  toolRef.current = tool;
  currentRef.current = current;
  const framesRef = useRef(frames);
  const motionRef = useRef(props.motion);
  const savedJson = useRef("");
  framesRef.current = frames;
  const frame = frames[current] ?? frames[0];
  const editingPose = editingMoment === null ? null : moments[editingMoment]?.pose ?? null;
  function setEditing(index: number | null) {
    editingRef.current = index;
    setEditingMoment(index);
  }

  function scrollStageTo(selector: string) {
    const target = document.querySelector(selector);
    if (!(target instanceof HTMLElement)) return;
    let node: HTMLElement | null = target.parentElement;
    while (node) {
      if (node.scrollHeight > node.clientHeight + 20) {
        const top = target.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop;
        node.scrollTop = Math.max(0, top - 8);
        return;
      }
      node = node.parentElement;
    }
  }

  useEffect(() => {
    const json = JSON.stringify(frames);
    if (json === savedJson.current) return;
    const timer = window.setTimeout(() => {
      savedJson.current = json;
      saveMotion(motionRef.current, framesRef.current);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [frames]);

  useEffect(() => {
    let gone = false;
    void fetch("/api/poses")
      .then((response) => response.json())
      .then((data: { items?: LibraryPose[] }) => {
        if (!gone && Array.isArray(data.items)) setLibrary(data.items);
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, []);

  useEffect(() => subscribeMotions(() => {
    const next = loadMotion(motionRef.current);
    const json = JSON.stringify(next.frames);
    if (isOwnPoseSave()) {
      savedJson.current = json;
      return;
    }
    if (json === savedJson.current) return;
    savedJson.current = json;
    setFrames(next.frames);
    setCurrent(0);
    setPlaying(false);
    undoRef.current = [];
    setCanUndo(false);
  }), []);

  useEffect(() => {
    if (props.motion === motionRef.current) return;
    if (takeCarry(props.motion)) {
      motionRef.current = props.motion;
      savedJson.current = JSON.stringify(framesRef.current);
      saveMotion(props.motion, framesRef.current);
      return;
    }
    saveMotion(motionRef.current, framesRef.current);
    motionRef.current = props.motion;
    const next = loadMotion(props.motion);
    savedJson.current = JSON.stringify(next.frames);
    setFrames(next.frames);
    setCurrent(0);
    setPlaying(false);
    undoRef.current = [];
    setCanUndo(false);
  }, [props.motion]);

  useEffect(() => {
    let timer = 0;
    const show = (pose: Pose, facing: number) => {
      humanRef.current?.setPose(pose, facing);
    };
    if (!playing || !frame) {
      const pose = editingPose ?? reviewPose ?? frame?.pose;
      if (pose) show(pose, editingPose || reviewPose ? frameFacing(frame) : frameFacing(frame));
      return;
    }
    const started = performance.now();
    const tick = (now: number) => {
      const loop = ((now - started) / 1000) % (ACTOR_FRAMES / 12);
      const t = loop / (ACTOR_FRAMES / 12);
      show(poseAt(framesRef.current, t), facingAt(framesRef.current, t));
      timer = window.requestAnimationFrame(tick);
    };
    timer = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(timer);
  }, [frame, playing, reviewPose, editingPose]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !event.shiftKey) {
        event.preventDefault();
        undoEdit();
        return;
      }
      if (playing) return;
      const joints = selectionRef.current;
      const pose = currentPose();
      if (!joints.length || !pose) return;
      const nudged = nudgePose(pose, joints, toolRef.current, event.key, event.shiftKey);
      if (!nudged) return;
      event.preventDefault();
      rememberUndo();
      const editing = editingRef.current;
      commitPose(nudged, Math.min(currentRef.current, framesRef.current.length - 1), editing);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playing]);

  function currentPose() {
    const editing = editingRef.current;
    if (editing !== null) return momentsRef.current[editing]?.pose ?? null;
    return framesRef.current[Math.min(currentRef.current, framesRef.current.length - 1)]?.pose ?? null;
  }

  function rememberUndo() {
    const editing = editingRef.current;
    if (editing !== null) {
      const pose = momentsRef.current[editing]?.pose;
      if (!pose) return;
      undoRef.current.push({ kind: "moment", index: editing, pose: structuredClone(pose) });
    } else {
      undoRef.current.push({ kind: "frames", frames: structuredClone(framesRef.current) });
    }
    if (undoRef.current.length > 50) undoRef.current.shift();
    setCanUndo(true);
  }

  function commitPose(pose: Pose, index: number, moment: number | null) {
    if (moment !== null) {
      setMoments((existing) => existing.map((item, itemIndex) => (
        itemIndex === moment && item.pose ? { ...item, accepted: false, pose } : item
      )));
      return;
    }
    setFrames((existing) => editFrame(existing, index, pose));
  }

  function setMiddleKey(key: boolean) {
    if (editingRef.current !== null) return;
    const index = currentRef.current;
    const existing = framesRef.current;
    if (index <= 0 || index >= existing.length - 1) return;
    if (Boolean(existing[index].key) === key) return;
    setPlaying(false);
    rememberUndo();
    setFrames(key ? editFrame(existing, index, existing[index].pose) : unlockFrame(existing, index));
  }

  function undoEdit() {
    const step = undoRef.current.pop();
    setCanUndo(undoRef.current.length > 0);
    if (!step) return;
    if (step.kind === "frames") setFrames(step.frames);
    else {
      setMoments((existing) => existing.map((item, index) => (
        index === step.index && item.pose ? { ...item, accepted: false, pose: step.pose } : item
      )));
    }
  }

  function patchMoment(index: number, patch: Partial<MomentDraft>) {
    setMoments((existing) => existing.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)));
  }

  function applyPoseText() {
    const framePose = framesRef.current[current]?.pose;
    const text = poseTextRef.current;
    if (!framePose || !text.trim()) return;
    setPlaying(false);
    if (promptReadsMotion(text)) {
      const label = text.trim();
      if (label.length > 80) {
        setPoseNote("자세 설명은 80자 안으로 적어 주세요.");
        return;
      }
      const draft: MomentDraft = {
        label,
        pose: null,
        previous: null,
        feedback: "",
        adjust: "",
        accepted: false,
        error: "",
        busy: false,
      };
      momentsRef.current = [draft];
      setMoments([draft]);
      setEditing(null);
      setReviewPose(null);
      setPoseNote("자세를 만들고 있습니다.");
      void makeMomentPose(0);
      return;
    }
    try {
      const result = timelineFromPrompt(framesRef.current, text);
      setEditing(null);
      setReviewPose(null);
      setMoments([]);
      setFrames(result.frames);
      if (result.focus !== null) setCurrent(result.focus);
      setPoseNote(result.note);
    } catch (caught) {
      setPoseNote(caught instanceof Error ? caught.message : "자세를 고치지 못했습니다.");
    }
  }

  async function makeMomentPose(index: number) {
    const moment = momentsRef.current[index];
    if (!moment || moment.busy) return;
    if (editingRef.current === index) setEditing(null);
    patchMoment(index, { busy: true, error: "" });
    try {
      const rest = framesRef.current[Math.min(currentRef.current, framesRef.current.length - 1)]?.pose;
      const example = rest ? fitAnalyzed(stand(), false, rest) : undefined;
      const response = await fetch("/api/pose-coords", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ moment: moment.label, body: example }),
      });
      const data = await response.json() as { joints?: unknown; error?: string };
      if (!response.ok || !data.joints) throw new Error(data.error || "관절 좌표를 받지 못했습니다.");
      const read = poseFromCoords(data.joints, /떠|점프/.test(moment.label), rest);
      setPlaying(false);
      setEditing(null);
      setReviewPose(null);
      patchMoment(index, { pose: read.pose, previous: moment.pose, adjust: read.adjust, accepted: false, busy: false, error: "" });
      setPoseNote("");
      window.requestAnimationFrame(() => scrollStageTo(".pose-preview"));
    } catch (caught) {
      patchMoment(index, { busy: false, error: caught instanceof Error ? caught.message : "관절 좌표를 받지 못했습니다." });
    }
  }

  async function sendFeedback(index: number) {
    const moment = momentsRef.current[index];
    const text = moment?.feedback.trim() ?? "";
    if (!moment?.pose || moment.busy || !text) return;
    const current = moment.pose;
    if (editingRef.current === index) setEditing(null);
    patchMoment(index, { busy: true, error: "" });
    try {
      const response = await fetch("/api/pose-coords", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ moment: moment.label, feedback: text, joints: current, body: current }),
      });
      const data = await response.json() as { joints?: unknown; error?: string };
      if (!response.ok || !data.joints) throw new Error(data.error || "고친 관절 좌표를 받지 못했습니다.");
      const read = poseFromFeedback(data.joints, current);
      setPlaying(false);
      setEditing(null);
      setReviewPose(null);
      patchMoment(index, { pose: read.pose, previous: current, feedback: "", adjust: read.adjust, accepted: false, busy: false, error: "" });
      setPoseNote("");
      window.requestAnimationFrame(() => scrollStageTo(".pose-preview"));
    } catch (caught) {
      patchMoment(index, { busy: false, error: caught instanceof Error ? caught.message : "고친 관절 좌표를 받지 못했습니다." });
    }
  }

  function undoMoment(index: number) {
    const moment = momentsRef.current[index];
    if (!moment?.previous || moment.busy) return;
    setEditing(null);
    setReviewPose(null);
    patchMoment(index, { pose: moment.previous, previous: moment.pose, adjust: "", accepted: false, busy: false, error: "" });
    setPoseNote("이전 자세로 되돌렸습니다.");
  }

  function retryMoment(index: number) {
    if (editingRef.current === index) setEditing(null);
    setReviewPose(null);
    patchMoment(index, { pose: null, previous: null, feedback: "", adjust: "", accepted: false, error: "" });
    setPoseNote("만든 자세를 지웠습니다. 다시 만들 수 있습니다.");
  }

  async function saveLibraryPose() {
    const index = Math.min(currentRef.current, framesRef.current.length - 1);
    const chosen = framesRef.current[index];
    if (!chosen || libraryBusy) return;
    setLibraryBusy(true);
    setLibraryNote("");
    try {
      const response = await fetch("/api/poses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: libraryName, facing: frameFacing(chosen), pose: chosen.pose }),
      });
      const data = await response.json() as { item?: LibraryPose; error?: string };
      if (!response.ok || !data.item) throw new Error(data.error || "자세를 저장하지 못했습니다.");
      setLibrary((items) => [data.item as LibraryPose, ...items.filter((item) => item.id !== data.item?.id)]);
      setLibraryName("");
      setLibraryNote(`${data.item.name} 저장했습니다.`);
    } catch (caught) {
      setLibraryNote(caught instanceof Error ? caught.message : "자세를 저장하지 못했습니다.");
    } finally {
      setLibraryBusy(false);
    }
  }

  function useLibraryPose(item: LibraryPose) {
    const index = Math.min(currentRef.current, framesRef.current.length - 1);
    const existing = framesRef.current;
    if (!existing[index]) return;
    setPlaying(false);
    undoRef.current.push({ kind: "frames", frames: structuredClone(existing) });
    if (undoRef.current.length > 50) undoRef.current.shift();
    setCanUndo(true);
    setFrames(editFacing(editFrame(existing, index, item.pose), index, item.facing));
    setLibraryNote(`${item.name} · 고른 칸에 넣었습니다.`);
  }

  async function removeLibraryPose(id: string) {
    const response = await fetch(`/api/poses?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!response.ok) {
      setLibraryNote("저장된 자세를 지우지 못했습니다.");
      return;
    }
    setLibrary((items) => items.filter((item) => item.id !== id));
    setLibraryNote("");
  }

  function applyDraft() {
    const pose = momentsRef.current[0]?.pose;
    if (!pose || momentsRef.current[0]?.busy) {
      setPoseNote("자세가 만들어진 뒤에 고른 칸에 넣을 수 있습니다.");
      return;
    }
    const index = Math.min(currentRef.current, framesRef.current.length - 1);
    const existing = framesRef.current;
    undoRef.current.push({ kind: "frames", frames: structuredClone(existing) });
    if (undoRef.current.length > 50) undoRef.current.shift();
    setCanUndo(true);
    setEditing(null);
    setReviewPose(null);
    setFrames(editFrame(existing, index, pose));
    setPoseNote("고른 칸에 이 자세를 넣었습니다.");
  }

  return (
    <div className="body-editor">
      <div className="pose-work">
        <div className="actions">
          <button type="button" className={tool === "move" ? "active" : ""} onClick={() => setTool("move")}>이동</button>
          <button type="button" className={tool === "rotate" ? "active" : ""} onClick={() => setTool("rotate")}>회전</button>
          <button type="button" disabled={!canUndo || playing} onClick={undoEdit}>실행 취소</button>
          {current > 0 && current < frames.length - 1 && (
            <span className="frame-key">
              <button type="button" className={frame.key ? "" : "active"} onClick={() => setMiddleKey(false)}>보간</button>
              <button type="button" className={frame.key ? "active" : ""} onClick={() => setMiddleKey(true)}>수정</button>
            </span>
          )}
        </div>
        <div className="pose-views">
          <HumanMesh
            ref={humanRef}
            pose={editingPose ?? reviewPose ?? frame.pose}
            facing={frameFacing(frame)}
            tool={tool}
            selection={selection}
            disabled={playing}
            onSelect={setSelection}
            onEditStart={rememberUndo}
            onPose={(pose) => commitPose(pose, current, editingRef.current)}
            onFacing={(facing) => {
              if (editingRef.current !== null) return;
              setFrames((existing) => editFacing(existing, currentRef.current, facing));
            }}
          />
        </div>
        <div className="pose-frames">
          {frames.map((item, index) => (
            <button
              key={index}
              type="button"
              className={index === current && !playing ? "active" : ""}
              onClick={() => {
                setPlaying(false);
                setCurrent(index);
              }}
            >
              <PoseThumb pose={item.pose} facing={frameFacing(item)} />
              <span>{frameLabel(index, frames.length, item.key)}{Math.abs(frameFacing(item)) > 0.5 ? ` ${Math.round(frameFacing(item))}°` : ""}</span>
            </button>
          ))}
        </div>
        <p className="plain">
          {editingMoment !== null && moments[editingMoment]
            ? `만든 자세 · ${toolName(tool)} · 선택 ${chosenLabel(selection)} · ${frame ? frameLabel(current, frames.length, frame.key) : ""}`
            : `${toolName(tool)} · 선택 ${chosenLabel(selection)} · ${frame ? frameLabel(current, frames.length, frame.key) : ""} · Shift로 점을 더 고릅니다`}
        </p>
        <div className="actions">
          <button type="button" className={playing ? "active" : ""} onClick={() => {
            if (!playing && editingRef.current !== null) setEditing(null);
            setPlaying((value) => !value);
          }}>
            {playing ? "편집으로" : "재생"}
          </button>
          <label className="frame-count">
            <span>프레임 {frames.length}</span>
            <input
              type="range"
              min={2}
              max={8}
              value={frames.length}
              onChange={(event) => {
                const count = Number(event.target.value);
                setFrames((existing) => resizeTimeline(existing, count));
                setCurrent((index) => Math.min(index, count - 1));
              }}
            />
          </label>
          <button type="button" className="solid push" disabled={props.busy} onClick={() => props.onMake(framesRef.current)}>
            {props.busy ? "저장 중" : `${props.motionLabel} 영상 만들기`}
          </button>
        </div>
      </div>
      <div className="pose-side">
        <div className="pose-prompt">
          <label>
            <span>자세 프롬프트</span>
            <span className="pose-prompt-row">
              <textarea
                className="short"
                value={poseText}
                placeholder="원하는 자세를 입력해주세요"
                onChange={(event) => setPoseText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    applyPoseText();
                  }
                }}
              />
              <button type="button" className="primary" onClick={applyPoseText}>전송</button>
            </span>
          </label>
        </div>
        {poseNote && <p className="plain">{poseNote}</p>}
        {moments[0] && (
          <PoseMoments
            moment={moments[0]}
            facing={frameFacing(frame)}
            onMake={() => void makeMomentPose(0)}
            onApply={applyDraft}
            onClear={() => retryMoment(0)}
            onFeedbackText={(text) => patchMoment(0, { feedback: text })}
            onFeedback={() => void sendFeedback(0)}
            onUndo={() => undoMoment(0)}
            onCancel={() => {
              setEditing(null);
              setMoments([]);
              setReviewPose(null);
            }}
          />
        )}
        <div className="pose-library">
          <p className="meta">저장된 자세</p>
          <div className="pose-library-row">
            <input
              value={libraryName}
              placeholder="이름, 비우면 자세 1"
              maxLength={40}
              onChange={(event) => setLibraryName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void saveLibraryPose();
                }
              }}
            />
            <button type="button" disabled={libraryBusy} onClick={() => void saveLibraryPose()}>
              {libraryBusy ? "저장 중" : "이 프레임 저장"}
            </button>
          </div>
          {libraryNote && <p className="plain">{libraryNote}</p>}
          {library.length === 0 ? (
            <p className="plain">저장된 자세가 없습니다.</p>
          ) : (
            <div className="pose-library-list">
              {library.map((item) => (
                <div key={item.id} className="pose-library-item">
                  <button type="button" onClick={() => useLibraryPose(item)}>
                    <PoseThumb pose={item.pose} facing={item.facing} />
                    <span>{item.name}{Math.abs(item.facing) > 0.5 ? ` ${Math.round(item.facing)}°` : ""}</span>
                  </button>
                  <button type="button" onClick={() => void removeLibraryPose(item.id)}>삭제</button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

type LibraryPose = { id: string; name: string; at: number; facing: number; pose: Pose };

function PoseThumb({ pose, facing }: { pose: Pose; facing: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    drawTurnedBones(ctx, pose, facing, canvas.width, canvas.height);
  }, [pose, facing]);
  return <canvas ref={ref} width={96} height={128} />;
}
