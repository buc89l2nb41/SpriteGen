import { useEffect, useRef, type ReactNode } from "react";

export function Segments<T extends string>(props: {
  label: string;
  value: T;
  options: { id: T; label: string; hint?: string }[];
  disabled?: boolean;
  onChange: (next: T) => void;
}) {
  return (
    <div className="segments" role="group" aria-label={props.label}>
      {props.options.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={props.value === item.id}
          disabled={props.disabled}
          onClick={() => props.onChange(item.id)}
        >
          <b>{item.label}</b>
          {item.hint && <small>{item.hint}</small>}
        </button>
      ))}
    </div>
  );
}

export function Drop(props: {
  accept: string;
  pattern: RegExp;
  title: string;
  hint?: string;
  disabled?: boolean;
  multiple?: boolean;
  compact?: boolean;
  onFiles: (files: File[]) => void;
  onReject: (message: string) => void;
}) {
  function take(list: FileList | null) {
    if (props.disabled || !list?.length) return;
    const files = [...list].filter((file) => props.pattern.test(file.name));
    if (files.length) props.onFiles(props.multiple ? files : files.slice(0, 1));
    else props.onReject(`이 파일은 쓸 수 없습니다. ${props.hint ?? ""}`.trim());
  }
  return (
    <label
      className={props.compact ? "drop compact" : "drop"}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        take(event.dataTransfer.files);
      }}
    >
      <input
        type="file"
        accept={props.accept}
        multiple={props.multiple}
        disabled={props.disabled}
        onChange={(event) => {
          take(event.target.files);
          event.target.value = "";
        }}
      />
      <b>{props.title}</b>
      {props.hint && <small>{props.hint}</small>}
    </label>
  );
}

export type Question = { title: string; rows: [string, string][]; note: string; ok: string; image?: string | null };

export function Ask(props: { question: Question | null; onAnswer: (yes: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (props.question && !dialog.open) dialog.showModal();
    if (!props.question && dialog.open) dialog.close();
  }, [props.question]);
  const question = props.question;
  return (
    <dialog ref={ref} className="ask" aria-labelledby="ask-title" onCancel={(event) => {
      event.preventDefault();
      props.onAnswer(false);
    }}>
      {question && (
        <>
          <div className="ask-body">
            {question.image && <img src={question.image} alt="" />}
            <div>
              <h2 id="ask-title">{question.title}</h2>
              <dl>
                {question.rows.map(([name, value]) => (
                  <div key={name}><dt>{name}</dt><dd>{value}</dd></div>
                ))}
              </dl>
            </div>
          </div>
          <p>{question.note}</p>
          <div className="row end">
            <button type="button" onClick={() => props.onAnswer(false)}>취소</button>
            <button type="button" className="make" onClick={() => props.onAnswer(true)}>{question.ok}</button>
          </div>
        </>
      )}
    </dialog>
  );
}

export function PromptField(props: {
  value: string;
  edited: boolean;
  onChange: (value: string) => void;
  onReset: () => void;
  children?: ReactNode;
}) {
  return (
    <>
      <details className="more">
        <summary>세부 설정</summary>
        <div className="stack">
          {props.children}
          <label className="field">
            <span>보낼 문장</span>
            <textarea className="prompt" value={props.value} maxLength={4000} onChange={(event) => props.onChange(event.target.value)} />
          </label>
        </div>
      </details>
      {props.edited && (
        <div className="notice">
          <p>직접 고친 문장을 보냅니다. 위에 적은 내용은 들어가지 않습니다.</p>
          <button type="button" onClick={props.onReset}>자동 문장으로 되돌리기</button>
        </div>
      )}
    </>
  );
}
