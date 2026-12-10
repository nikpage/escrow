import { useEffect, useState } from "react";
import { stagesTotal } from "../shared/terms";
import type { Agreement } from "../worker/index";
import { STATUS_LABEL } from "./AgreementList";
import { navigate } from "./App";
import { sync } from "./sync";
import { shortAddress } from "./wallet";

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

  // Once the agreement has a contract, refresh who has signed from the network.
  const contractId = load.state === "ready" ? load.a.contract_id : null;
  useEffect(() => {
    if (!contractId) return;
    sync(id).then((r) => r.agreement && setLoad({ state: "ready", a: r.agreement }));
  }, [id, contractId]);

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
      <Signatures a={a} me={me} onSigned={(next) => setLoad({ state: "ready", a: next })} />
    </>
  );
}

function Signatures({ a, me, onSigned }: { a: Agreement; me: string; onSigned: (a: Agreement) => void }) {
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const iAmBuyer = me === a.buyer_wallet;
  const iSigned = Boolean(iAmBuyer ? a.signed_buyer : a.signed_seller);

  async function sign() {
    setError(null);
    try {
      const { signAgreement } = await import("./contract");
      onSigned(await signAgreement(a, me, setStep));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStep(null);
    }
  }

  const row = (label: string, wallet: string, signed: number) => (
    <li>
      <span>
        {label} <span className="muted small mono">{wallet === me ? "(you)" : shortAddress(wallet)}</span>
      </span>
      <span className={signed ? "ok" : "muted"}>{signed ? "Signed" : "Not signed yet"}</span>
    </li>
  );

  return (
    <section className="card">
      <h2>Signatures</h2>
      <ul className="signers">
        {row("Buyer", a.buyer_wallet, a.signed_buyer)}
        {row("Seller", a.seller_wallet, a.signed_seller)}
      </ul>
      {a.status === "active" ? (
        <p className="ok">Both of you have signed. The agreement is live on the test network.</p>
      ) : iSigned ? (
        <p className="muted">You have signed. Waiting for the {iAmBuyer ? "seller" : "buyer"} to sign.</p>
      ) : (
        <>
          <p className="muted small">
            No money moves until both of you sign.{" "}
            {a.contract_id
              ? "Freighter will ask you to approve your signature."
              : "The first to sign also creates the agreement's own contract on the network, so Freighter asks for two approvals. Network fees are paid in XLM from your wallet."}
                      </p>
          <button className="primary" onClick={sign} disabled={step !== null}>
            {step ?? "Sign agreement"}
          </button>
        </>
      )}
      {error && <p className="error">{error}</p>}
      {a.contract_id && (
        <p className="muted small">
          Contract:{" "}
          <a href={`https://stellar.expert/explorer/testnet/contract/${a.contract_id}`} target="_blank" rel="noreferrer" className="mono">
            {shortAddress(a.contract_id)}
          </a>
        </p>
      )}
    </section>
  );
}
