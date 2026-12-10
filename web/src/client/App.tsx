import { useEffect, useState } from "react";
import type { AgreementSummary } from "../worker/index";

type Load =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; agreements: AgreementSummary[] };

export function App() {
  const [load, setLoad] = useState<Load>({ state: "loading" });

  useEffect(() => {
    fetch("/api/agreements")
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((body) =>
        setLoad({ state: "ready", agreements: (body as { agreements: AgreementSummary[] }).agreements }),
      )
      .catch(() => setLoad({ state: "error" }));
  }, []);

  return (
    <>
      <header className="topbar">
        <span className="brand">Escrow</span>
        <span className="network">Test network</span>
      </header>
      <main className="page">
        <h1>Your agreements</h1>
        {load.state === "loading" && <p className="muted">Loading…</p>}
        {load.state === "error" && (
          <p className="error">Agreements could not be loaded. Refresh to try again.</p>
        )}
        {load.state === "ready" && load.agreements.length === 0 && (
          <div className="empty">
            <p>No agreements yet.</p>
            <p className="muted">
              An agreement holds the money for each stage of a job until the work is accepted.
            </p>
          </div>
        )}
        {load.state === "ready" && load.agreements.length > 0 && (
          <ul className="list">
            {load.agreements.map((a) => (
              <li key={a.id}>
                <span className="title">{a.title}</span>
                <span className="muted">
                  {new Date(a.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
