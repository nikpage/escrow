import { Keypair } from "@stellar/stellar-base";
import { describe, expect, it } from "vitest";
import { verifySep53 } from "../src/worker/sep53";

// Test vectors from SEP-53 ("Sign and Verify Messages", v1.0.0).
const ADDRESS = "GBXFXNDLV4LSWA4VB7YIL5GBD7BVNR22SGBTDKMO2SBZZHDXSKZYCP7L";
const SEED = "SAKICEVQLYWGSOJS4WW7HZJWAHZVEEBS527LHK5V4MLJALYKICQCJXMW";

describe("SEP-53 signature check", () => {
  it("accepts the spec's ASCII vector", async () => {
    expect(
      await verifySep53(ADDRESS, "Hello, World!", "fO5dbYhXUhBMhe6kId/cuVq/AfEnHRHEvsP8vXh03M1uLpi5e46yO2Q8rEBzu3feXQewcQE5GArp88u6ePK6BA=="),
    ).toBe(true);
  });

  it("accepts the spec's UTF-8 vector", async () => {
    expect(
      await verifySep53(ADDRESS, "こんにちは、世界！", "CDU265Xs8y3OWbB/56H9jPgUss5G9A0qFuTqH2zs2YDgTm+++dIfmAEceFqB7bhfN3am59lCtDXrCtwH2k1GBA=="),
    ).toBe(true);
  });

  it("accepts the spec's binary vector", async () => {
    const bytes = new Uint8Array(Buffer.from("2zZDP1sa1BVBfLP7TeeMk3sUbaxAkUhBhDiNdrksaFo=", "base64"));
    expect(
      await verifySep53(ADDRESS, bytes, "VA1+7hefNwv2NKScH6n+Sljj15kLAge+M2wE7fzFOf+L0MMbssA1mwfJZRyyrhBORQRle10X1Dxpx+UOI4EbDQ=="),
    ).toBe(true);
  });

  it("the spec's seed belongs to the spec's address", () => {
    expect(Keypair.fromSecret(SEED).publicKey()).toBe(ADDRESS);
  });

  it("rejects a changed message, another wallet, and malformed input", async () => {
    const sig = "fO5dbYhXUhBMhe6kId/cuVq/AfEnHRHEvsP8vXh03M1uLpi5e46yO2Q8rEBzu3feXQewcQE5GArp88u6ePK6BA==";
    expect(await verifySep53(ADDRESS, "Hello, World?", sig)).toBe(false);
    expect(await verifySep53(Keypair.random().publicKey(), "Hello, World!", sig)).toBe(false);
    expect(await verifySep53("not-an-address", "Hello, World!", sig)).toBe(false);
    expect(await verifySep53(ADDRESS, "Hello, World!", "c2hvcnQ=")).toBe(false);
  });
});
