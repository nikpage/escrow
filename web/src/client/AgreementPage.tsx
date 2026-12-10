import { useEffect, useState } from "react";
import { stagesTotal } from "../shared/terms";
import type { Agreement } from "../worker/index";
import { STATUS_LABEL } from "./AgreementList";
import { navigate } from "./App";

type Load = { state: "loading" } | { state: "missing" } | { state: "error" } | { state: "ready"; a: Agreement };

const date = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" });

export function AgreementPage({ id, me }: { id: string; me: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });

  useEffect(() => {
    fetch(`/api/agreements/${id}`)
      .then(async (res) => {
        if (res.status === 404) return setLoad({ state: "missing" });
        if (!res.ok) throw new Error();
        setLoad({ state: "ready", a: ((await res.json()) as { agreement: Agreement }).agreement });
      })
      .catch(() => setLoad({ state: "error" }));
  }, [id]);

  const back = (
    <a href="/" className="back" onClick={(e) => (e.preventDefault(), navigate("/"))}>
      ← Your agreements
    </a>
  );

  if (load.state === "loading") return <p className="muted">Loading…</p>;
  if (load.state === "missing") return (<>{back}<p>This agreement does not exist, or you are not a party to it.</p></>);
  if (load.state === "error") return (<>{back}<p className="error">The agreement could not be loaded. Refresh to try again.</p></>);

  const { a } = load;
  const t = a.terms;
  const party = (w: string) => (w === me ? "You" : w);

  return (
    <>
      {back}
      <div className="page-head">
        <h1>{a.title}</h1>
        <span className="badge">{STATUS_LABEL[a.status] ?? a.status}</span>
      </div>

      <section className="card">
        <dl className="facts">
          <dt>Buyer</dt>
          <dd className="mono">{party(a.buyer_wallet)}</dd>
          <dt>Seller</dt>
          <dd className="mono">{party(a.seller_wallet)}</dd>
          <dt>Currency</dt>
          <dd>{t.currency}</dd>
          <dt>Goal</dt>
          <dd>{t.goal}</dd>
          <dt>Done when</dt>
          <dd>{t.open_ended ? "Open-ended" : t.done_when}</dd>
          <dt>Buyer answers within</dt>
          <dd>{t.response_hours} hours</dd>
          <dt>Due dates</dt>
          <dd>{t.fixed_dates ? "Fixed" : "Targets, with 5 days' grace"}</dd>
          <dt>If disputed</dt>
          <dd>
            Frozen {t.freeze_days} days, then {t.seller_share_pct}% to the seller and {100 - t.seller_share_pct}% back
            to the buyer
          </dd>
          <dt>Project ends</dt>
          <dd>
            {t.end.kind === "due"
              ? `On ${date(t.end.date)}`
              : t.end.kind === "inactivity"
                ? `After ${t.end.days} days with no activity`
                : "When the parties decide"}
          </dd>
        </dl>
      </section>

      <section className="card">
        <h2>Stages</h2>
        {t.stages.length === 0 ? (
          <p className="muted">No stages yet.</p>
        ) : (
          <>
            <ol className="stages">
              {t.stages.map((s, i) => (
                <li key={i}>
                  <div className="stage-line">
                    <strong>{s.deliverable}</strong>
                    <span>
                      {s.amount} {t.currency}
                    </span>
                  </div>
                  <div className="muted small">
                    Due {date(s.due)}
                    {s.deposit ? " · Non-refundable deposit" : ""}
                  </div>
                  <div className="small">Done when: {s.done_when}</div>
                </li>
              ))}
            </ol>
            <p className="total">
              Total: {stagesTotal(t.stages)} {t.currency}
            </p>
          </>
        )}
      </section>
      <p className="muted small">This is a draft. No money moves until both of you sign it with your wallets.</p>
    </>
  );
}
