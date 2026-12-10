import type { Agreement } from "../worker/index";

/** Asks the server to read the contract back from the network. */
export async function sync(id: string, deployer?: string): Promise<{ status: number; agreement?: Agreement; error?: string }> {
  const res = await fetch(`/api/agreements/${id}/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deployer }),
  });
  const body = (await res.json().catch(() => ({}))) as { agreement?: Agreement; error?: string };
  return { status: res.status, ...body };
}

