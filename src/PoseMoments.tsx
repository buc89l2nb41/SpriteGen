import { HumanMesh } from "./HumanMesh";
import type { Pose } from "./pose";

export type MomentDraft = {
  label: string;
  pose: Pose | null;
  previous: Pose | null;
  feedback: string;
  adjust: string;
  accepted: boolean;
  error: string;
  busy: boolean;
};

export function PoseMoments(props: {
  moment: MomentDraft;
  facing: number;
  onMake: () => void;
  onApply: () => void;
  onClear: () => void;
  onFeedbackText: (text: string) => void;
  onFeedback: () => void;
  onUndo: () => void;
  onCancel: () => void;
}) {
  const moment = props.moment;
  return (
    <div className="pose-moments">
      <section className="pose-moment">
        <p className="meta">{moment.label}</p>
        {moment.pose && (
          <div className="pose-preview">
            <HumanMesh
              pose={moment.pose}
              facing={props.facing}
              tool="move"
              selection={[]}
              disabled
              onSelect={() => {}}
              onEditStart={() => {}}
              onPose={() => {}}
              onFacing={() => {}}
            />
          </div>
        )}
        {moment.error && <p className="plain">{moment.error}</p>}
        <div className="actions">
          <button type="button" disabled={moment.busy} onClick={props.onMake}>
            {moment.busy ? "만드는 중" : moment.pose ? "다시 만들기" : "자세 만들기"}
          </button>
          <button type="button" className="primary" disabled={moment.busy || !moment.pose} onClick={props.onApply}>선택 프레임 적용</button>
          {moment.pose && <button type="button" disabled={moment.busy} onClick={props.onClear}>지우기</button>}
        </div>
        {moment.pose && (
          <div className="pose-prompt">
            <div className="pose-prompt-row">
              <textarea
                className="short"
                value={moment.feedback}
                placeholder="고치고 싶은 점을 입력해주세요"
                disabled={moment.busy}
                onChange={(event) => props.onFeedbackText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    props.onFeedback();
                  }
                }}
              />
              <button type="button" className="primary" disabled={moment.busy || !moment.feedback.trim()} onClick={props.onFeedback}>
                {moment.busy ? "고치는 중" : "피드백 반영"}
              </button>
              {moment.previous && (
                <button type="button" disabled={moment.busy} onClick={props.onUndo}>되돌리기</button>
              )}
            </div>
          </div>
        )}
      </section>
      <div className="actions">
        <button type="button" onClick={props.onCancel}>닫기</button>
      </div>
    </div>
  );
}
