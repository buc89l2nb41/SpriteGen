import { useEffect, useRef, useState } from "react";

type KeyId = "fal" | "cursor";
type KeyInfo = { source: "file" | "hub" | ""; last4: string; hub: boolean };
type Keys = Record<KeyId, KeyInfo>;
type Balance = { balance?: number; currency?: string; error?: string };

const labels: Record<KeyId, { title: string; use: string }> = {
  fal: { title: "fal.ai 키", use: "영상 생성(유료)에 씁니다." },
  cursor: { title: "Cursor 키", use: "기준 그림 그리기와 Cursor 보정(유료)에 씁니다." },
};

const where = (info: KeyInfo) => (info.source === "file" ? "이 폴더의 .env" : info.source === "hub" ? "MakerHub 설정" : "");

function money(balance: Balance) {
  if (typeof balance.balance !== "number") return "";
  const amount = balance.balance.toFixed(2);
  return balance.currency === "USD" || !balance.currency ? `$${amount}` : `${amount} ${balance.currency}`;
}

async function call<T>(input: string, init?: RequestInit) {
  const response = await fetch(input, init);
  const body = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "요청이 실패했습니다.");
  return body;
}

/**
 * Shows whether each key is set and how much fal credit is left, and lets the keys be saved into SpriteGen/.env.
 * A saved key is never sent back to the page; only its last 4 characters and where it comes from.
 */
export function KeyButton(props: { refreshAt: number; onChange: () => void }) {
  const [keys, setKeys] = useState<Keys | null>(null);
  const [balance, setBalance] = useState<Balance>({});
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);

  async function load(fresh = false) {
    try {
      const next = await call<Keys>("/api/keys");
      setKeys(next);
      setBalance(next.fal.source ? await call<Balance>(`/api/fal-balance${fresh ? "?fresh=1" : ""}`) : {});
    } catch {
      setBalance({ error: "키 상태를 읽지 못했습니다." });
    }
  }

  useEffect(() => {
    void load(props.refreshAt > 0);
  }, [props.refreshAt]);

  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);

  const ready = (id: KeyId) => Boolean(keys?.[id].source);
  const shown = money(balance);
  return (
    <>
      <button type="button" className="keys" aria-label="키와 잔액" onClick={() => {
        setOpen(true);
        void load();
      }}>
        <span className={ready("fal") ? "on" : "off"}>fal {ready("fal") ? shown || "있음" : "없음"}</span>
        <span className={ready("cursor") ? "on" : "off"}>Cursor {ready("cursor") ? "있음" : "없음"}</span>
      </button>
      <dialog ref={ref} className="ask key-dialog" aria-labelledby="keys-title" onCancel={(event) => {
        event.preventDefault();
        setOpen(false);
      }}>
        {open && keys && (
          <>
            <h2 id="keys-title">키와 잔액</h2>
            <p>이 PC의 SpriteGen 폴더 .env에만 저장되고, 화면에는 다시 보이지 않습니다.</p>
            {(["fal", "cursor"] as const).map((id) => (
              <KeyRow key={id} id={id} info={keys[id]} balance={id === "fal" ? balance : null} onSaved={(next) => {
                setKeys(next);
                props.onChange();
                if (id === "fal") void load(true);
              }} />
            ))}
            <div className="row end">
              <button type="button" onClick={() => setOpen(false)}>닫기</button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

function KeyRow(props: { id: KeyId; info: KeyInfo; balance: Balance | null; onSaved: (keys: Keys) => void }) {
  const { id, info } = props;
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function change(method: "POST" | "DELETE") {
    setBusy(true);
    setNote("");
    try {
      const next = await call<Keys>(method === "POST" ? "/api/keys" : `/api/keys?id=${id}`, method === "POST"
        ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ id, value }) }
        : { method });
      setValue("");
      const now = next[id];
      setNote(method === "POST"
        ? `저장했습니다 (끝 4자리 ${now.last4 || "****"})`
        : now.source === "hub" ? "이 폴더의 키를 지웠습니다. 지금은 MakerHub 설정의 키를 씁니다." : "키를 지웠습니다.");
      props.onSaved(next);
    } catch (caught) {
      setNote(caught instanceof Error ? caught.message : "저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  const amount = props.balance ? money(props.balance) : "";
  return (
    <form className="key-row" onSubmit={(event) => {
      event.preventDefault();
      if (value.trim() && !busy) void change("POST");
    }}>
      <div className="key-head">
        <b>{labels[id].title}</b>
        <span className={info.source ? "on" : "off"}>
          {info.source ? `있음 · ${where(info)}${info.last4 ? ` · 끝 ${info.last4}` : ""}` : "없음"}
        </span>
      </div>
      <small>{labels[id].use}</small>
      {props.balance && info.source && (
        <small>{amount ? `남은 금액 ${amount}` : props.balance.error ?? "잔액을 읽는 중입니다."}</small>
      )}
      <div className="row">
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={value}
          maxLength={200}
          aria-label={`${labels[id].title} 입력`}
          placeholder={info.source ? "새 키로 바꾸려면 붙여 넣으세요" : "키를 붙여 넣으세요"}
          onChange={(event) => setValue(event.target.value)}
        />
        <button type="submit" className="solid" disabled={busy || !value.trim()}>저장</button>
        {info.source === "file" && <button type="button" disabled={busy} onClick={() => void change("DELETE")}>지우기</button>}
      </div>
      {note && <small role="status">{note}</small>}
    </form>
  );
}
