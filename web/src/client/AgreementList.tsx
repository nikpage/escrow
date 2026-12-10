import { useEffect, useState } from "react";
import type { AgreementSummary } from "../worker/index";
import { navigate } from "./App";
import { shortAddress } from "./wallet";

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; agreements: AgreementSummary[] };

export const STATUS_LABEL: Record<string, string> = {
  draft: "Draft: not signed yet",
  signing: "Waiting for signatures",
  active: "Live",
};

export function AgreementList({ me }: { me: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });

  useEffect(() => {
    fetch("/api/agreements")
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((body) =>
        setLoad({ state: "ready", agreements: (body as { agreements: AgreementSummary[] }).agreements }),
      )
      .catch(() => setLoad({ state: "error" }));
  }, []);

  const newButton = (
    <button className="primary" onClick={() => navigate("/new")}>
      New agreement
    </button>
  );

  return (
    <>
      <div className="page-head">
        <h1>Your agreements</h1>
        {load.state === "ready" && load.agreements.length > 0 && newButton}
      </div>
      {load.state === "loading" && <p className="muted">Loading…</p>}
      {load.state === "error" && <p className="error">Agreements could not be loaded. Refresh to try again.</p>}
      {load.state === "ready" && load.agreements.length === 0 && (
        <div className="card center">
          <p>No agreements yet.</p>
          <p className="muted">
            An agreement holds the money for each stage of a job until the work is accepted.
          </p>
          {newButton}
        </div>
      )}
      {load.state === "ready" && load.agreements.length > 0 && (
        <ul className="list">
          {load.agreements.map((a) => {
            const iAmBuyer = a.buyer_wallet === me;
            const other = iAmBuyer ? a.seller_wallet : a.buyer_wallet;
            return (
              <li key={a.id}>
                <a
                  href={`/agreements/${a.id}`}
                  onClick={(e) => (e.preventDefault(), navigate(`/agreements/${a.id}`))}
                >
                  <span>
                    <span className="title">{a.title}</span>
                    <span className="muted small">
                      You are the {iAmBuyer ? "buyer" : "seller"} · with {shortAddress(other)}
                    </span>
                  </span>
                  <span className="badge">{STATUS_LABEL[a.status] ?? a.status}</span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
