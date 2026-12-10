import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  agreementHash,
  canonicalJson,
  constructorArgs,
  contractAddress,
  endOfDayUtc,
  NETWORK,
  toUnits,
  type ChainAgreement,
} from "../src/shared/chain";
import { chain as app } from "../src/worker/index";
import { checkContract, rpcReader, type OnChain } from "../src/worker/chain";
import type { Agreement } from "../src/worker/index";
import { agreement, call, migrate, signInAs } from "./helpers";

/** What the network would return for a contract created with these terms. */
function onChainFor(a: ChainAgreement, over: Partial<OnChain> = {}, signed = { buyer: false, seller: false }): OnChain {
  const [buyer, seller, token, terms, stages] = constructorArgs(a).map((v) => scValToNative(v));
  return {
    wasmHash: NETWORK.templateWasmHash,
    info: {
      config: { buyer, seller, token, terms },
      state: { signed_buyer: signed.buyer, signed_seller: signed.seller },
    },
    stages: (stages as unknown[]).map((plan, id) => ({ id, plan, status: ["Open"] })),
    ...over,
  };
}

const sample = (): ChainAgreement => {
  const a = agreement(Keypair.random().publicKey());
  return { id: "0f8a3c55-1111-4222-8333-944455556666", title: a.title, buyer: Keypair.random().publicKey(), seller: a.counterparty, terms: a.terms };
};

describe("agreement fingerprint", () => {
  it("does not depend on the order fields were saved in", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: "x" } })).toBe('{"a":{"c":"x","d":[2,{"x":2,"y":1}]},"b":1}');
  });

  it("changes when anything in the agreement changes", () => {
    const a = sample();
    const before = Buffer.from(agreementHash(a)).toString("hex");
    a.terms.stages[0].done_when += ".";
    expect(Buffer.from(agreementHash(a)).toString("hex")).not.toBe(before);
  });
});

describe("contract values", () => {
  it("amounts go to 7 decimal places exactly", () => {
    expect(toUnits("1200.50")).toBe(12_005_000_000n);
    expect(toUnits("0.0000001")).toBe(1n);
    expect(toUnits("3")).toBe(30_000_000n);
  });

  it("a due date means the end of that day, UTC", () => {
    expect(endOfDayUtc("2027-01-15")).toBe(BigInt(Date.UTC(2027, 0, 15, 23, 59, 59) / 1000));
  });

  it("each agreement gets its own contract address, per creator", () => {
    const g1 = Keypair.random().publicKey();
    const g2 = Keypair.random().publicKey();
    const id = "0f8a3c55-1111-4222-8333-944455556666";
    expect(contractAddress(id, g1)).toMatch(/^C[A-Z2-7]{55}$/);
    expect(contractAddress(id, g1)).toBe(contractAddress(id, g1));
    expect(contractAddress(id, g2)).not.toBe(contractAddress(id, g1));
    expect(contractAddress("0f8a3c55-1111-4222-8333-944455556667", g1)).not.toBe(contractAddress(id, g1));
  });
});

describe("checking a contract against the saved agreement", () => {
  it("accepts the contract created from the agreement", () => {
    const a = sample();
    expect(checkContract(a, onChainFor(a))).toEqual([]);
  });

  it("refuses other code than our template", () => {
    const a = sample();
    expect(checkContract(a, onChainFor(a, { wasmHash: "00".repeat(32) }))).toEqual(["The contract is not our escrow template."]);
  });

  it("refuses a contract whose terms, parties, currency or stages differ", () => {
    const a = sample();
    const changed = (edit: (b: ChainAgreement) => void) => {
      const b = structuredClone(a);
      edit(b);
      return checkContract(a, onChainFor(b));
    };
    expect(changed((b) => (b.terms.stages[0].amount = "1200.51"))).toEqual(["The terms differ.", "The stages differ."]);
    expect(changed((b) => (b.seller = Keypair.random().publicKey()))).toContain("The seller differs.");
    expect(changed((b) => (b.terms.currency = "USDC"))).toContain("The currency differs.");
    expect(changed((b) => (b.terms.seller_share_pct = 60))).toEqual(["The terms differ."]);
  });
});

describe("POST /api/agreements/:id/sync", () => {
  let network: Map<string, OnChain>;
  beforeEach(async () => {
    await migrate();
    network = new Map();
    app.read = async (id) => network.get(id) ?? null;
  });
  afterEach(() => {
    app.read = rpcReader;
  });

  async function setUp() {
    const buyer = Keypair.random();
    const seller = Keypair.random();
    const buyerCookie = await signInAs(buyer);
    const res = await call("/api/agreements", {
      method: "POST",
      cookie: buyerCookie,
      body: JSON.stringify(agreement(seller.publicKey())),
    });
    const { id } = (await res.json()) as { id: string };
    const { agreement: saved } = (await (await call(`/api/agreements/${id}`, { cookie: buyerCookie })).json()) as {
      agreement: Agreement;
    };
    const ca: ChainAgreement = { id, title: saved.title, buyer: buyer.publicKey(), seller: seller.publicKey(), terms: saved.terms };
    const sync = (cookie: string, deployer?: string) =>
      call(`/api/agreements/${id}/sync`, { method: "POST", cookie, body: JSON.stringify({ deployer }) });
    return { buyer, seller, buyerCookie, ca, sync };
  }

  it("attaches the contract once it is on the network and matches, then tracks signatures", async () => {
    const { buyer, seller, buyerCookie, ca, sync } = await setUp();
    const address = contractAddress(ca.id, buyer.publicKey());

    expect((await sync(buyerCookie, buyer.publicKey())).status).toBe(409);

    network.set(address, onChainFor(ca, {}, { buyer: true, seller: false }));
    let res = await sync(buyerCookie, buyer.publicKey());
    expect(res.status).toBe(200);
    let got = ((await res.json()) as { agreement: Agreement }).agreement;
    expect(got).toMatchObject({ contract_id: address, status: "signing", signed_buyer: 1, signed_seller: 0 });

    network.set(address, onChainFor(ca, {}, { buyer: true, seller: true }));
    res = await sync(await signInAs(seller));
    got = ((await res.json()) as { agreement: Agreement }).agreement;
    expect(got).toMatchObject({ status: "active", signed_buyer: 1, signed_seller: 1 });
  });

  it("refuses a contract that does not match, and does not attach it", async () => {
    const { buyer, buyerCookie, ca, sync } = await setUp();
    const wrong = structuredClone(ca);
    wrong.terms.stages[0].amount = "1";
    network.set(contractAddress(ca.id, buyer.publicKey()), onChainFor(wrong));
    const res = await sync(buyerCookie, buyer.publicKey());
    expect(res.status).toBe(422);
    const { agreement: a } = (await (await call(`/api/agreements/${ca.id}`, { cookie: buyerCookie })).json()) as {
      agreement: Agreement;
    };
    expect(a).toMatchObject({ contract_id: null, status: "draft" });
  });

  it("only accepts a contract created by one of the parties", async () => {
    const { buyerCookie, sync } = await setUp();
    expect((await sync(buyerCookie, Keypair.random().publicKey())).status).toBe(400);
  });

  it("is only open to the parties", async () => {
    const { buyer, sync } = await setUp();
    expect((await sync(await signInAs(Keypair.random()), buyer.publicKey())).status).toBe(404);
  });
});
