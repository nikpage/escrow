import { Keypair, StrKey } from "@stellar/stellar-base";

// SEP-53 message signing, as Stellar wallets (Freighter) do it:
// ed25519 over SHA-256("Stellar Signed Message:\n" + message).
const PREFIX = new TextEncoder().encode("Stellar Signed Message:\n");

export async function sep53Digest(message: string | Uint8Array): Promise<Uint8Array> {
  const body = typeof message === "string" ? new TextEncoder().encode(message) : message;
  const payload = new Uint8Array(PREFIX.length + body.length);
  payload.set(PREFIX);
  payload.set(body, PREFIX.length);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", payload));
}

export async function verifySep53(
  address: string,
  message: string | Uint8Array,
  signatureBase64: string,
): Promise<boolean> {
  if (!StrKey.isValidEd25519PublicKey(address)) return false;
  let signature: Buffer;
  try {
    signature = Buffer.from(signatureBase64, "base64");
  } catch {
    return false;
  }
  if (signature.length !== 64) return false;
  const digest = Buffer.from(await sep53Digest(message));
  return Keypair.fromPublicKey(address).verify(digest, signature);
}
