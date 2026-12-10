// How an agreement saved in the app maps onto its own copy of the escrow
// contract on Stellar. Used by the browser to build the transactions and by
// the server to check that what is on the network matches what was agreed.

import { Address, Asset, hash, nativeToScVal, StrKey, xdr } from "@stellar/stellar-sdk";
import type { Currency, StageInput, Terms } from "./terms";

export const NETWORK = {
  name: "Test network",
  passphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
  // Template uploaded by Nik; SPEC.md "Technology".
  templateWasmHash: "bd47b01ad3317d64aa18319b65b302cdcdb01cc82e6455c6cb638959333321b1",
  // Circle's test-network issuers (developers.circle.com).
  issuers: {
    EURC: "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO",
    USDC: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  } satisfies Record<Currency, string>,
} as const;

/** Platform-wide inactivity limit (SPEC.md: 30 days, a platform setting). */
export const PLATFORM_LIMIT_SECS = 30 * 24 * 60 * 60;
const DAY = 24 * 60 * 60;

/** The parts of an agreement that go on the network. */
export interface ChainAgreement {
  id: string;
  title: string;
  buyer: string;
  seller: string;
  terms: Terms;
}

const enc = new TextEncoder();
// Plain byte arrays only: this file also runs in the browser, which has no Node Buffer.
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

/** JSON with keys sorted at every level, so the same agreement always gives the same text. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

/** Fingerprint of the whole agreement text; the contract stores it and both parties sign it. */
export function agreementHash(a: ChainAgreement): Uint8Array {
  return hash(enc.encode(canonicalJson({ v: 1, title: a.title, buyer: a.buyer, seller: a.seller, terms: a.terms })));
}

/** Fingerprint of one stage's deliverable and definition of done. */
export function stageHash(s: StageInput): Uint8Array {
  return hash(enc.encode(canonicalJson({ v: 1, deliverable: s.deliverable, done_when: s.done_when })));
}

/** A date (YYYY-MM-DD) means the end of that day, UTC. */
export const endOfDayUtc = (date: string) => BigInt(Date.parse(`${date}T23:59:59Z`) / 1000);

/** Decimal amount to the token's smallest unit (7 decimal places). */
export function toUnits(amount: string): bigint {
  const [whole, frac = ""] = amount.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, "0"));
}

export const tokenAddress = (c: Currency) => new Asset(c, NETWORK.issuers[c]).contractId(NETWORK.passphrase);

/** Contract salt: fixed per agreement, so each agreement gets exactly one contract address per deployer. */
export const saltFor = (agreementId: string) => hash(enc.encode(`escrow-agreement:${agreementId}`));

/** The address the agreement's contract gets when `deployer` creates it. */
export function contractAddress(agreementId: string, deployer: string): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(enc.encode(NETWORK.passphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: new Address(deployer).toScAddress(),
          salt: saltFor(agreementId),
        }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

// ---- contract values (names and types follow contracts/escrow/src/lib.rs) ----

const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(b);
const optU64 = (n: bigint | null) => (n === null ? xdr.ScVal.scvVoid() : u64(n));
/** A contract struct: a map keyed by field name, in sorted order. */
const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
  );

/** The contract's Terms and stage plans for an agreement, as plain values. */
export function expectedOnChain(a: ChainAgreement) {
  const t = a.terms;
  return {
    buyer: a.buyer,
    seller: a.seller,
    token: tokenAddress(t.currency),
    terms: {
      agreement_hash: hex(agreementHash(a)),
      response_secs: BigInt(t.response_hours * 3600),
      fixed_dates: t.fixed_dates,
      freeze_secs: BigInt(t.freeze_days * DAY),
      seller_split_bps: t.seller_share_pct * 100,
      end_due: t.end.kind === "due" ? endOfDayUtc(t.end.date) : null,
      inactivity_secs: t.end.kind === "inactivity" ? BigInt(t.end.days * DAY) : null,
      platform_limit_secs: BigInt(PLATFORM_LIMIT_SECS),
    },
    stages: t.stages.map((s) => ({
      amount: toUnits(s.amount),
      due: endOfDayUtc(s.due),
      deposit: s.deposit,
      terms_hash: hex(stageHash(s)),
    })),
  };
}

/** Constructor arguments: (buyer, seller, token, terms, stages). */
export function constructorArgs(a: ChainAgreement): xdr.ScVal[] {
  const e = expectedOnChain(a);
  return [
    new Address(e.buyer).toScVal(),
    new Address(e.seller).toScVal(),
    new Address(e.token).toScVal(),
    struct({
      agreement_hash: bytes(fromHex(e.terms.agreement_hash)),
      response_secs: u64(e.terms.response_secs),
      fixed_dates: xdr.ScVal.scvBool(e.terms.fixed_dates),
      freeze_secs: u64(e.terms.freeze_secs),
      seller_split_bps: xdr.ScVal.scvU32(e.terms.seller_split_bps),
      end_due: optU64(e.terms.end_due),
      inactivity_secs: optU64(e.terms.inactivity_secs),
      platform_limit_secs: u64(e.terms.platform_limit_secs),
    }),
    xdr.ScVal.scvVec(
      e.stages.map((s) =>
        struct({
          amount: i128(s.amount),
          due: u64(s.due),
          deposit: xdr.ScVal.scvBool(s.deposit),
          terms_hash: bytes(fromHex(s.terms_hash)),
        }),
      ),
    ),
  ];
}
