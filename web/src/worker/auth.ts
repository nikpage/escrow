import { StrKey } from "@stellar/stellar-base";
import { verifySep53 } from "./sep53";

// Sign-in with a Stellar wallet: the app issues a one-time message, the
// wallet signs it (SEP-53), and a valid signature opens a session.

const CHALLENGE_SECS = 5 * 60;
const SESSION_SECS = 30 * 24 * 60 * 60;
const COOKIE = "session";

const now = () => Math.floor(Date.now() / 1000);

function randomHex(bytes: number): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, "0")).join("");
}

function sessionCookie(value: string, maxAge: number): string {
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

/** POST /api/sign-in/challenge {address} → {nonce, message} */
export async function createChallenge(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { address?: unknown } | null;
  const address = typeof body?.address === "string" ? body.address : "";
  if (!StrKey.isValidEd25519PublicKey(address))
    return Response.json({ error: "That is not a Stellar wallet address." }, { status: 400 });

  const nonce = randomHex(16);
  const message = `Sign in to Escrow\n\nWallet: ${address}\nCode: ${nonce}`;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sign_in_challenges WHERE expires_at < ?").bind(now()),
    env.DB.prepare(
      "INSERT INTO sign_in_challenges (nonce, address, message, expires_at) VALUES (?, ?, ?, ?)",
    ).bind(nonce, address, message, now() + CHALLENGE_SECS),
  ]);
  return Response.json({ nonce, message });
}

/** POST /api/sign-in {nonce, signature} → {address}, sets the session cookie */
export async function signIn(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => null)) as
    | { nonce?: unknown; signature?: unknown }
    | null;
  const nonce = typeof body?.nonce === "string" ? body.nonce : "";
  const signature = typeof body?.signature === "string" ? body.signature : "";

  // One use only: the challenge is deleted whether or not the signature checks out.
  const challenge = await env.DB.prepare(
    "DELETE FROM sign_in_challenges WHERE nonce = ? RETURNING address, message, expires_at",
  )
    .bind(nonce)
    .first<{ address: string; message: string; expires_at: number }>();

  if (!challenge || challenge.expires_at < now())
    return Response.json({ error: "Sign-in request expired. Try again." }, { status: 400 });
  if (!(await verifySep53(challenge.address, challenge.message, signature)))
    return Response.json({ error: "The wallet signature did not match." }, { status: 401 });

  const token = randomHex(32);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now()),
    env.DB.prepare("INSERT INTO sessions (token_hash, address, expires_at) VALUES (?, ?, ?)").bind(
      await sha256Hex(token),
      challenge.address,
      now() + SESSION_SECS,
    ),
  ]);
  return Response.json(
    { address: challenge.address },
    { headers: { "Set-Cookie": sessionCookie(token, SESSION_SECS) } },
  );
}

/** POST /api/sign-out */
export async function signOut(request: Request, env: Env): Promise<Response> {
  const token = readCookie(request, COOKIE);
  if (token)
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie("", 0) } });
}

/** The signed-in wallet address, or null. */
export async function currentAddress(request: Request, env: Env): Promise<string | null> {
  const token = readCookie(request, COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare("SELECT address FROM sessions WHERE token_hash = ? AND expires_at >= ?")
    .bind(await sha256Hex(token), now())
    .first<{ address: string }>();
  return row?.address ?? null;
}
