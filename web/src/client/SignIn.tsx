import { useState } from "react";
import { signInWithFreighter, WalletMissing } from "./wallet";

export function SignIn({ onSignedIn }: { onSignedIn: (address: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; missing: boolean } | null>(null);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      onSignedIn(await signInWithFreighter());
    } catch (e) {
      setError({ text: (e as Error).message, missing: e instanceof WalletMissing });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card center">
      <h1>Sign in with your wallet</h1>
      <p className="muted">
        Agreements, deposits and payments are all signed with your Stellar wallet. Freighter will ask you to
        sign a one-time message; it costs nothing and moves no money.
      </p>
      <button className="primary" onClick={connect} disabled={busy}>
        {busy ? "Waiting for Freighter…" : "Connect Freighter"}
      </button>
      {error && (
        <p className="error">
          {error.text}{" "}
          {error.missing && (
            <a href="https://www.freighter.app/" target="_blank" rel="noreferrer">
              Get Freighter
            </a>
          )}
        </p>
      )}
    </div>
  );
}
