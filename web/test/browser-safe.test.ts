import { Address, Keypair, Operation } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { agreementHash, constructorArgs, contractAddress, fromHex, NETWORK, saltFor } from "../src/shared/chain";
import { agreement } from "./helpers";

// Browsers have no Node `Buffer`; the server does. The signing code runs in
// the browser, so it must work without it.
it("builds the contract-creation step without Node's Buffer", () => {
  const me = Keypair.random().publicKey();
  const a0 = agreement(Keypair.random().publicKey());
  const a = { id: "0f8a3c55-1111-4222-8333-944455556666", title: a0.title, buyer: me, seller: a0.counterparty, terms: a0.terms };
  const saved = globalThis.Buffer;
  // @ts-expect-error: removing Buffer to behave like a browser
  delete globalThis.Buffer;
  try {
    expect(globalThis.Buffer).toBeUndefined();
    Operation.createCustomContract({
      address: new Address(me),
      wasmHash: fromHex(NETWORK.templateWasmHash),
      salt: saltFor(a.id),
      constructorArgs: constructorArgs(a),
    });
    expect(agreementHash(a)).toHaveLength(32);
    expect(contractAddress(a.id, me)).toMatch(/^C/);
  } finally {
    globalThis.Buffer = saved;
  }
});

it("reads hex the same way Node does", () => {
  expect(Array.from(fromHex(NETWORK.templateWasmHash))).toEqual(Array.from(Buffer.from(NETWORK.templateWasmHash, "hex")));
});
