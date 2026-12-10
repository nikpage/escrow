import { Keypair } from "@stellar/stellar-base";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { call, migrate, signInAs, walletSign } from "./helpers";

beforeEach(migrate);

async function challenge(address: string) {
  const res = await call("/api/sign-in/challenge", { method: "POST", body: JSON.stringify({ address }) });
  return (await res.json()) as { nonce: string; message: string };
}

describe("wallet sign-in", () => {
  it("signs in with a valid wallet signature and knows who you are", async () => {
    const kp = Keypair.random();
    const cookie = await signInAs(kp);
    const me = await (await call("/api/me", { cookie })).json();
    expect(me).toEqual({ address: kp.publicKey() });
  });

  it("sets a cookie scripts cannot read and that stays on this site", async () => {
    const kp = Keypair.random();
    const { nonce, message } = await challenge(kp.publicKey());
    const res = await call("/api/sign-in", {
      method: "POST",
      body: JSON.stringify({ nonce, signature: await walletSign(kp, message) }),
    });
    const cookie = res.headers.get("Set-Cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
  });

  it("refuses a signature from a different wallet", async () => {
    const owner = Keypair.random();
    const { nonce, message } = await challenge(owner.publicKey());
    const res = await call("/api/sign-in", {
      method: "POST",
      body: JSON.stringify({ nonce, signature: await walletSign(Keypair.random(), message) }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("uses each sign-in request once", async () => {
    const kp = Keypair.random();
    const { nonce, message } = await challenge(kp.publicKey());
    const body = JSON.stringify({ nonce, signature: await walletSign(kp, message) });
    expect((await call("/api/sign-in", { method: "POST", body })).status).toBe(200);
    expect((await call("/api/sign-in", { method: "POST", body })).status).toBe(400);
  });

  it("refuses an expired sign-in request", async () => {
    const kp = Keypair.random();
    const { nonce, message } = await challenge(kp.publicKey());
    await env.DB.prepare("UPDATE sign_in_challenges SET expires_at = 0 WHERE nonce = ?").bind(nonce).run();
    const res = await call("/api/sign-in", {
      method: "POST",
      body: JSON.stringify({ nonce, signature: await walletSign(kp, message) }),
    });
    expect(res.status).toBe(400);
  });

  it("refuses an address that is not a Stellar wallet", async () => {
    const res = await call("/api/sign-in/challenge", { method: "POST", body: JSON.stringify({ address: "GABC" }) });
    expect(res.status).toBe(400);
  });

  it("signs out", async () => {
    const cookie = await signInAs(Keypair.random());
    await call("/api/sign-out", { method: "POST", cookie });
    expect(await (await call("/api/me", { cookie })).json()).toEqual({ address: null });
  });
});
