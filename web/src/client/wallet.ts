import {
  getNetworkDetails,
  isConnected,
  requestAccess,
  signMessage,
} from "@stellar/freighter-api";

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? "Something went wrong. Try again.");
  return data as T;
}

function toBase64(sig: string | Uint8Array): string {
  if (typeof sig === "string") return sig;
  let s = "";
  for (const b of sig) s += String.fromCharCode(b);
  return btoa(s);
}

export class WalletMissing extends Error {}

/** Connects Freighter, has it sign the app's one-time message, and opens a session. */
export async function signInWithFreighter(): Promise<string> {
  const installed = await isConnected();
  if (!installed.isConnected) throw new WalletMissing("Freighter is not installed in this browser.");

  const access = await requestAccess();
  if (access.error || !access.address) throw new Error("Freighter did not share your wallet. Try again.");

  const network = await getNetworkDetails();
  if (network.networkPassphrase !== TESTNET_PASSPHRASE)
    throw new Error("Switch Freighter to Test Net, then try again.");

  const { nonce, message } = await post<{ nonce: string; message: string }>("/api/sign-in/challenge", {
    address: access.address,
  });
  const signed = await signMessage(message, { address: access.address, networkPassphrase: TESTNET_PASSPHRASE });
  if (signed.error || !signed.signedMessage) throw new Error("Signing was cancelled in Freighter.");

  const { address } = await post<{ address: string }>("/api/sign-in", {
    nonce,
    signature: toBase64(signed.signedMessage),
  });
  return address;
}

export async function signOut(): Promise<void> {
  await post("/api/sign-out", {});
}

export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
