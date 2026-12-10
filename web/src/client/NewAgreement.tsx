import { useEffect, useState } from "react";
import {
  checkAgreement,
  CURRENCIES,
  DEFAULT_TERMS,
  EMPTY_STAGE,
  MAX_STAGES,
  stagesTotal,
  todayUtc,
  type NewAgreement as Input,
  type ProjectEnd,
  type StageInput,
  type Terms,
} from "../shared/terms";
import { navigate } from "./App";

const whole = (s: string) => (s.trim() === "" ? NaN : Number(s));

export function NewAgreement({ me }: { me: string }) {
  const [title, setTitle] = useState("");
  const [role, setRole] = useState<Input["role"]>("buyer");
  const [counterparty, setCounterparty] = useState("");
  const [terms, setTerms] = useState<Terms>(DEFAULT_TERMS);
  const [endKind, setEndKind] = useState<ProjectEnd["kind"]>("none");
  const [endDate, setEndDate] = useState("");
  const [endDays, setEndDays] = useState("90");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  // After a refused save, bring the first problem into view once the notes have rendered.
  const [showFirstError, setShowFirstError] = useState(0);
  useEffect(() => {
    if (showFirstError) document.querySelector(".field-error")?.scrollIntoView({ block: "center" });
  }, [showFirstError]);

  const set = <K extends keyof Terms>(k: K, v: Terms[K]) => setTerms((t) => ({ ...t, [k]: v }));
  const setStage = (i: number, patch: Partial<StageInput>) =>
    set(
      "stages",
      terms.stages.map((s, j) => (j === i ? { ...s, ...patch } : s)),
    );

  const end: ProjectEnd =
    endKind === "due"
      ? { kind: "due", date: endDate }
      : endKind === "inactivity"
        ? { kind: "inactivity", days: whole(endDays) }
        : { kind: "none" };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFailed(null);
    const input: Input = { title, role, counterparty: counterparty.trim(), terms: { ...terms, end } };
    const found = checkAgreement(input, todayUtc());
    if (input.counterparty === me) found.counterparty = "The other party must be a different wallet from yours.";
    setErrors(found);
    setShowFirstError((n) => n + 1);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const res = await fetch("/api/agreements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; errors?: Record<string, string> };
      if (res.ok && body.id) return navigate(`/agreements/${body.id}`);
      if (body.errors) {
        setErrors(body.errors);
        setShowFirstError((n) => n + 1);
      }
      else setFailed("The agreement could not be saved. Try again.");
    } catch {
      setFailed("The agreement could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const err = (k: string) => errors[k] && <span className="field-error">{errors[k]}</span>;
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  return (
    <form className="form" onSubmit={submit} noValidate>
      <h1>New agreement</h1>
      <p className="muted">
        Enter the deal you have agreed with the other party. Nothing is binding and no money moves until you
        both sign.
      </p>

      <section className="card">
        <h2>The deal</h2>
        <label>
          Name
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Kitchen refit" />
          {err("title")}
        </label>
        <fieldset>
          <legend>You are</legend>
          <label className="inline">
            <input type="radio" checked={role === "buyer"} onChange={() => setRole("buyer")} /> The buyer: you pay
          </label>
          <label className="inline">
            <input type="radio" checked={role === "seller"} onChange={() => setRole("seller")} /> The seller: you
            deliver
          </label>
        </fieldset>
        <label>
          The {role === "buyer" ? "seller" : "buyer"}'s Stellar wallet address
          <input
            value={counterparty}
            onChange={(e) => setCounterparty(e.target.value)}
            placeholder="G…"
            spellCheck={false}
            className="mono"
          />
          {err("counterparty")}
        </label>
        <label>
          Currency
          <select value={terms.currency} onChange={(e) => set("currency", e.target.value as Terms["currency"])}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c === "EURC" ? "EURC (euro)" : "USDC (US dollar)"}
              </option>
            ))}
          </select>
          {err("currency")}
        </label>
        <label>
          Project goal
          <textarea value={terms.goal} onChange={(e) => set("goal", e.target.value)} rows={2} />
          {err("goal")}
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={terms.open_ended}
            onChange={(e) => set("open_ended", e.target.checked)}
          />{" "}
          Open-ended: no overall finish line
        </label>
        {!terms.open_ended && (
          <label>
            The project is done when…
            <textarea value={terms.done_when} onChange={(e) => set("done_when", e.target.value)} rows={2} />
            {err("done_when")}
          </label>
        )}
      </section>

      <section className="card">
        <h2>Rules</h2>
        <label>
          The buyer answers a delivery within (hours)
          <input
            type="number"
            min={1}
            value={Number.isNaN(terms.response_hours) ? "" : terms.response_hours}
            onChange={(e) => set("response_hours", whole(e.target.value))}
          />
          <span className="hint">If the buyer stays silent this long after a delivery, the stage is paid.</span>
          {err("response_hours")}
        </label>
        <fieldset>
          <legend>Due dates are</legend>
          <label className="inline">
            <input type="radio" checked={!terms.fixed_dates} onChange={() => set("fixed_dates", false)} /> Targets:
            5 days' grace after each date
          </label>
          <label className="inline">
            <input type="radio" checked={terms.fixed_dates} onChange={() => set("fixed_dates", true)} /> Fixed: the
            stage goes to review as it stands on the date
          </label>
        </fieldset>
        <div className="row">
          <label>
            If disputed, freeze the money for (days)
            <input
              type="number"
              min={0}
              value={Number.isNaN(terms.freeze_days) ? "" : terms.freeze_days}
              onChange={(e) => set("freeze_days", whole(e.target.value))}
            />
            {err("freeze_days")}
          </label>
          <label>
            Then the seller gets (%)
            <input
              type="number"
              min={0}
              max={100}
              value={Number.isNaN(terms.seller_share_pct) ? "" : terms.seller_share_pct}
              onChange={(e) => set("seller_share_pct", whole(e.target.value))}
            />
            {err("seller_share_pct")}
          </label>
        </div>
        <fieldset>
          <legend>The project ends</legend>
          <label className="inline">
            <input type="radio" checked={endKind === "none"} onChange={() => setEndKind("none")} /> When you
            decide
          </label>
          <label className="inline">
            <input type="radio" checked={endKind === "due"} onChange={() => setEndKind("due")} /> On a date
          </label>
          {endKind === "due" && (
            <input type="date" min={tomorrow} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          )}
          <label className="inline">
            <input type="radio" checked={endKind === "inactivity"} onChange={() => setEndKind("inactivity")} />{" "}
            After a number of days with no activity
          </label>
          {endKind === "inactivity" && (
            <input type="number" min={1} value={endDays} onChange={(e) => setEndDays(e.target.value)} />
          )}
          {err("end")}
        </fieldset>
      </section>

      <section className="card">
        <h2>Stages</h2>
        <p className="muted small">
          Each stage is paid when its work is accepted. You can also add stages after signing
          {endKind === "due" ? ", but a project with an end date needs them now" : ""}.
        </p>
        {err("stages")}
        {terms.stages.map((s, i) => (
          <div className="stage" key={i}>
            <div className="stage-head">
              <strong>Stage {i + 1}</strong>
              <button
                type="button"
                className="link"
                onClick={() =>
                  set(
                    "stages",
                    terms.stages.filter((_, j) => j !== i),
                  )
                }
              >
                Remove
              </button>
            </div>
            <label>
              What is delivered
              <input value={s.deliverable} onChange={(e) => setStage(i, { deliverable: e.target.value })} />
              {err(`stages.${i}.deliverable`)}
            </label>
            <label>
              It is done when…
              <textarea value={s.done_when} onChange={(e) => setStage(i, { done_when: e.target.value })} rows={2} />
              {err(`stages.${i}.done_when`)}
            </label>
            <div className="row">
              <label>
                Amount ({terms.currency})
                <input
                  inputMode="decimal"
                  value={s.amount}
                  onChange={(e) => setStage(i, { amount: e.target.value.replace(",", ".") })}
                  placeholder="0.00"
                />
                {err(`stages.${i}.amount`)}
              </label>
              <label>
                Due date
                <input type="date" min={tomorrow} value={s.due} onChange={(e) => setStage(i, { due: e.target.value })} />
                {err(`stages.${i}.due`)}
              </label>
            </div>
            <label className="inline">
              <input type="checkbox" checked={s.deposit} onChange={(e) => setStage(i, { deposit: e.target.checked })} />{" "}
              Non-refundable deposit: paid to the seller as soon as it is funded
            </label>
          </div>
        ))}
        {terms.stages.length < MAX_STAGES && (
          <button type="button" onClick={() => set("stages", [...terms.stages, { ...EMPTY_STAGE }])}>
            Add a stage
          </button>
        )}
        {terms.stages.length > 0 && (
          <p className="total">
            Total: {stagesTotal(terms.stages)} {terms.currency}
          </p>
        )}
      </section>

      <div className="actions">
        <button type="button" onClick={() => navigate("/")}>
          Cancel
        </button>
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save agreement"}
        </button>
      </div>
      {Object.keys(errors).length > 0 && <p className="error">Some details need fixing: see the notes above.</p>}
      {failed && <p className="error">{failed}</p>}
    </form>
  );
}
