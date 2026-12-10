import { useCallback, useEffect, useState } from "react";
import { AgreementList } from "./AgreementList";
import { AgreementPage } from "./AgreementPage";
import { NewAgreement } from "./NewAgreement";
import { SignIn } from "./SignIn";
import { shortAddress, signOut } from "./wallet";

/** Moves to another page of the app without reloading. */
export function navigate(path: string) {
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const onPop = () => {
      setPath(location.pathname);
      scrollTo(0, 0);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  return path;
}

type Me = { state: "loading" } | { state: "error" } | { state: "ready"; address: string | null };

export function App() {
  const path = usePath();
  const [me, setMe] = useState<Me>({ state: "loading" });

  const loadMe = useCallback(() => {
    fetch("/api/me")
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((body) => setMe({ state: "ready", address: (body as { address: string | null }).address }))
      .catch(() => setMe({ state: "error" }));
  }, []);
  useEffect(loadMe, [loadMe]);

  const address = me.state === "ready" ? me.address : null;
  const detail = path.match(/^\/agreements\/([0-9a-f-]{36})$/);

  return (
    <>
      <header className="topbar">
        <a className="brand" href="/" onClick={(e) => (e.preventDefault(), navigate("/"))}>
          Escrow
        </a>
        <div className="topbar-right">
          <span className="network">Test network</span>
          {address && (
            <>
              <span className="wallet" title={address}>
                {shortAddress(address)}
              </span>
              <button
                className="link"
                onClick={async () => {
                  await signOut();
                  setMe({ state: "ready", address: null });
                  navigate("/");
                }}
              >
                Sign out
              </button>
            </>
          )}
        </div>
      </header>
      <main className="page">
        {me.state === "loading" && <p className="muted">Loading…</p>}
        {me.state === "error" && <p className="error">The app could not be reached. Refresh to try again.</p>}
        {me.state === "ready" && !address && (
          <SignIn onSignedIn={(a) => setMe({ state: "ready", address: a })} />
        )}
        {address &&
          (path === "/new" ? (
            <NewAgreement me={address} />
          ) : detail ? (
            <AgreementPage id={detail[1]} me={address} />
          ) : (
            <AgreementList me={address} />
          ))}
      </main>
    </>
  );
}
