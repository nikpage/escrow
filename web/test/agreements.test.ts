import { Keypair } from "@stellar/stellar-base";
import { beforeEach, describe, expect, it } from "vitest";
import { agreement, call, migrate, signInAs } from "./helpers";
import type { Agreement, AgreementSummary } from "../src/worker/index";

beforeEach(migrate);

const create = (cookie: string, body: unknown) =>
  call("/api/agreements", { method: "POST", cookie, body: JSON.stringify(body) });
const list = async (cookie: string) =>
  ((await (await call("/api/agreements", { cookie })).json()) as { agreements: AgreementSummary[] }).agreements;

describe("agreements", () => {
  it("need sign-in", async () => {
    expect((await call("/api/agreements")).status).toBe(401);
    expect((await create("", agreement(Keypair.random().publicKey()))).status).toBe(401);
  });

  it("start empty", async () => {
    expect(await list(await signInAs(Keypair.random()))).toEqual([]);
  });

  it("are created as drafts and shown to both parties, and to nobody else", async () => {
    const buyer = Keypair.random();
    const seller = Keypair.random();
    const buyerCookie = await signInAs(buyer);
    const res = await create(buyerCookie, agreement(seller.publicKey()));
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };

    const [mine] = await list(buyerCookie);
    expect(mine).toMatchObject({
      id,
      title: "Kitchen refit",
      buyer_wallet: buyer.publicKey(),
      seller_wallet: seller.publicKey(),
      created_by: buyer.publicKey(),
      status: "draft",
      contract_id: null,
    });
    expect(mine).not.toHaveProperty("terms");

    expect((await list(await signInAs(seller))).map((a) => a.id)).toEqual([id]);
    const stranger = await signInAs(Keypair.random());
    expect(await list(stranger)).toEqual([]);
    expect((await call(`/api/agreements/${id}`, { cookie: stranger })).status).toBe(404);
  });

  it("put the person entering it on the side they chose", async () => {
    const me = Keypair.random();
    const buyer = Keypair.random().publicKey();
    const cookie = await signInAs(me);
    await create(cookie, agreement(buyer, { role: "seller" }));
    const [a] = await list(cookie);
    expect(a.seller_wallet).toBe(me.publicKey());
    expect(a.buyer_wallet).toBe(buyer);
  });

  it("return their full terms to a party, without anything extra that was sent", async () => {
    const cookie = await signInAs(Keypair.random());
    const sent = agreement(Keypair.random().publicKey());
    const { id } = (await (
      await create(cookie, { ...sent, terms: { ...sent.terms, injected: "x" } })
    ).json()) as { id: string };
    const { agreement: got } = (await (await call(`/api/agreements/${id}`, { cookie })).json()) as {
      agreement: Agreement;
    };
    expect(got.terms).toEqual(sent.terms);
  });

  it("are refused with plain-word reasons when terms are wrong", async () => {
    const me = Keypair.random();
    const cookie = await signInAs(me);
    const bad = agreement(Keypair.random().publicKey(), { title: " " });
    bad.terms.stages[0].amount = "0";
    const res = await create(cookie, bad);
    expect(res.status).toBe(400);
    const { errors } = (await res.json()) as { errors: Record<string, string> };
    expect(Object.keys(errors).sort()).toEqual(["stages.0.amount", "title"]);
    expect(await list(cookie)).toEqual([]);
  });

  it("refuse your own wallet, or a mistyped one, as the other party", async () => {
    const me = Keypair.random();
    const cookie = await signInAs(me);
    const own = await create(cookie, agreement(me.publicKey()));
    expect(((await own.json()) as { errors: Record<string, string> }).errors.counterparty).toMatch(/different wallet/);

    const real = Keypair.random().publicKey();
    const typo = real.slice(0, -1) + (real.endsWith("A") ? "B" : "A");
    const mistyped = await create(cookie, agreement(typo));
    expect(((await mistyped.json()) as { errors: Record<string, string> }).errors.counterparty).toMatch(/typo/);
  });
});

describe("unknown API paths", () => {
  it("answer 404", async () => {
    expect((await call("/api/nothing")).status).toBe(404);
  });
});
