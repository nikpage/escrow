import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { canonicalJson, expectedOnChain, NETWORK, type ChainAgreement } from "../shared/chain";

/** What the app reads back from an agreement's contract. */
export interface OnChain {
  wasmHash: string; // hex
  info: unknown; // contract `info()`, as plain values
  stages: unknown; // contract `stages()`, as plain values
}

/** Reads a contract from the network; null if it does not exist (yet). */
export type ChainReader = (contractId: string) => Promise<OnChain | null>;

/** Reads from Stellar's RPC. Read-only: simulations are never sent. */
export const rpcReader: ChainReader = async (contractId) => {
  const server = new rpc.Server(NETWORK.rpcUrl);
  let instance: rpc.Api.LedgerEntryResult;
  try {
    instance = await server.getContractData(contractId, xdr.ScVal.scvLedgerKeyContractInstance());
  } catch (e) {
    if (String((e as Error)?.message ?? e).includes("not found")) return null;
    throw e;
  }
  let wasmHash = "";
  const data = instance.val;
  if (data.type === "contractData" && data.contractData.val.type === "scvContractInstance") {
    const exec = data.contractData.val.instance.executable;
    if (exec.type === "contractExecutableWasm")
      wasmHash = Array.from(exec.wasmHash.toBytes(), (x) => x.toString(16).padStart(2, "0")).join("");
  }

  // Any account can simulate a read; it is never signed or sent.
  const reader = new Account(Keypair.random().publicKey(), "0");
  const call = async (fn: string) => {
    const tx = new TransactionBuilder(reader, { fee: BASE_FEE, networkPassphrase: NETWORK.passphrase })
      .addOperation(new Contract(contractId).call(fn))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim) || !sim.result) throw new Error(`Reading ${fn} failed`);
    return scValToNative(sim.result.retval);
  };
  return { wasmHash, info: await call("info"), stages: await call("stages") };
};

/** Plain, comparable form: bytes as hex, numbers as decimal text, missing options as null. */
function plain(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (v instanceof Uint8Array) return Array.from(v, (x) => x.toString(16).padStart(2, "0")).join("");
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  if (typeof v === "number" || typeof v === "bigint") return v.toString();
  return v;
}

const same = (a: unknown, b: unknown) => canonicalJson(plain(a)) === canonicalJson(plain(b));

/**
 * Checks that a contract on the network is the agreement as saved in the app:
 * our template's code, the same parties, currency, terms and stages.
 * Returns the differences in plain words; empty when it matches.
 */
export function checkContract(a: ChainAgreement, chain: OnChain): string[] {
  const problems: string[] = [];
  if (chain.wasmHash !== NETWORK.templateWasmHash) problems.push("The contract is not our escrow template.");

  const want = expectedOnChain(a);
  const cfg = (chain.info as { config?: Record<string, unknown> })?.config ?? {};
  if (!same(cfg.buyer, want.buyer)) problems.push("The buyer differs.");
  if (!same(cfg.seller, want.seller)) problems.push("The seller differs.");
  if (!same(cfg.token, want.token)) problems.push("The currency differs.");
  if (!same(cfg.terms, want.terms)) problems.push("The terms differ.");

  const stages = Array.isArray(chain.stages) ? (chain.stages as { plan?: unknown }[]) : [];
  if (!same(stages.map((s) => s.plan), want.stages)) problems.push("The stages differ.");
  return problems;
}

/** Who has signed, from the contract's `info()`. */
export function signatures(chain: OnChain): { buyer: boolean; seller: boolean } {
  const st = (chain.info as { state?: { signed_buyer?: boolean; signed_seller?: boolean } })?.state;
  return { buyer: st?.signed_buyer === true, seller: st?.signed_seller === true };
}
