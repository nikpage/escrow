import { env, exports } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

const get = (path: string) => exports.default.fetch(new Request(`https://app.test${path}`));

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

describe("GET /api/agreements", () => {
  it("returns an empty list when there are no agreements", async () => {
    const res = await get("/api/agreements");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ agreements: [] });
  });

  it("returns stored agreements, newest first, without their full terms", async () => {
    const insert = env.DB.prepare(
      `INSERT INTO agreements (id, title, buyer_wallet, seller_wallet, terms, created_at)
       VALUES (?, ?, 'GBUYER', 'GSELLER', '{}', ?)`,
    );
    await env.DB.batch([
      insert.bind("a1", "Kitchen refit", "2026-12-01T10:00:00Z"),
      insert.bind("a2", "Website build", "2026-12-05T10:00:00Z"),
    ]);

    const { agreements } = (await (await get("/api/agreements")).json()) as {
      agreements: Record<string, unknown>[];
    };
    expect(agreements.map((a) => a.title)).toEqual(["Website build", "Kitchen refit"]);
    expect(agreements[0]).not.toHaveProperty("terms");
    expect(agreements[0].contract_id).toBeNull();
  });
});

describe("unknown API paths", () => {
  it("answer 404", async () => {
    expect((await get("/api/nothing")).status).toBe(404);
  });
});
