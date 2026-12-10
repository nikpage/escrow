import { Keypair } from "@stellar/stellar-base";
import { env, exports } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import { sep53Digest } from "../src/worker/sep53";
import { DEFAULT_TERMS, type NewAgreement } from "../src/shared/terms";

export const migrate = () => applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

export function call(path: string, init: RequestInit & { cookie?: string } = {}) {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set("Cookie", init.cookie);
  if (init.body) headers.set("Content-Type", "application/json");
  return exports.default.fetch(new Request(`https://app.test${path}`, { ...init, headers }));
}

/** Signs `message` the way Freighter does (SEP-53), returning base64. */
export async function walletSign(kp: Keypair, message: string): Promise<string> {
  return Buffer.from(kp.sign(Buffer.from(await sep53Digest(message)))).toString("base64");
}

/** Full sign-in for a wallet; returns the session cookie to send back. */
export async function signInAs(kp: Keypair): Promise<string> {
  const ch = await call("/api/sign-in/challenge", {
    method: "POST",
    body: JSON.stringify({ address: kp.publicKey() }),
  });
  const { nonce, message } = (await ch.json()) as { nonce: string; message: string };
  const res = await call("/api/sign-in", {
    method: "POST",
    body: JSON.stringify({ nonce, signature: await walletSign(kp, message) }),
  });
  if (res.status !== 200) throw new Error(`sign-in failed: ${res.status}`);
  return res.headers.get("Set-Cookie")!.split(";")[0];
}

export const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

export function agreement(counterparty: string, over: Partial<NewAgreement> = {}): NewAgreement {
  return {
    title: "Kitchen refit",
    role: "buyer",
    counterparty,
    terms: {
      ...DEFAULT_TERMS,
      goal: "Refit the kitchen",
      done_when: "Kitchen in use",
      stages: [
        { deliverable: "Cabinets fitted", done_when: "All doors close", amount: "1200.50", due: inDays(10), deposit: false },
      ],
    },
    ...over,
  };
}
