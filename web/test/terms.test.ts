import { describe, expect, it } from "vitest";
import { checkAgreement, EMPTY_STAGE, MAX_STAGES, stagesTotal } from "../src/shared/terms";
import { agreement, inDays } from "./helpers";

const today = new Date().toISOString().slice(0, 10);
const G = "GBXFXNDLV4LSWA4VB7YIL5GBD7BVNR22SGBTDKMO2SBZZHDXSKZYCP7L";
const stage = (over = {}) => ({ ...EMPTY_STAGE, deliverable: "x", done_when: "y", amount: "1", due: inDays(5), ...over });

describe("agreement checks", () => {
  it("accept a complete agreement", () => {
    expect(checkAgreement(agreement(G), today)).toEqual({});
  });

  it("accept no stages at signing when the project has no end date", () => {
    const a = agreement(G);
    a.terms.stages = [];
    expect(checkAgreement(a, today)).toEqual({});
  });

  it("need stages at signing when the project has an end date", () => {
    const a = agreement(G);
    a.terms.stages = [];
    a.terms.end = { kind: "due", date: inDays(30) };
    expect(checkAgreement(a, today).stages).toMatch(/needs its stages/);
  });

  it(`allow at most ${MAX_STAGES} stages`, () => {
    const a = agreement(G);
    a.terms.stages = Array.from({ length: MAX_STAGES }, () => stage());
    expect(checkAgreement(a, today)).toEqual({});
    a.terms.stages.push(stage());
    expect(checkAgreement(a, today).stages).toMatch(/Up to 20/);
  });

  it("need a definition of done unless open-ended", () => {
    const a = agreement(G);
    a.terms.done_when = "";
    expect(checkAgreement(a, today).done_when).toBeTruthy();
    a.terms.open_ended = true;
    expect(checkAgreement(a, today)).toEqual({});
  });

  it("refuse past or same-day due dates", () => {
    const a = agreement(G);
    a.terms.stages = [stage({ due: today })];
    expect(checkAgreement(a, today)["stages.0.due"]).toBeTruthy();
  });

  it.each(["0", "-1", "1.12345678", "abc", "01", "1e3", ""])("refuse the amount %j", (amount) => {
    const a = agreement(G);
    a.terms.stages = [stage({ amount })];
    expect(checkAgreement(a, today)["stages.0.amount"]).toBeTruthy();
  });

  it.each(["0.0000001", "1", "1200.50", "999999999999.9999999"])("accept the amount %j", (amount) => {
    const a = agreement(G);
    a.terms.stages = [stage({ amount })];
    expect(checkAgreement(a, today)).toEqual({});
  });

  it("limit response time, freeze period and seller share", () => {
    const a = agreement(G);
    a.terms.response_hours = 0;
    a.terms.freeze_days = -1;
    a.terms.seller_share_pct = 101;
    expect(Object.keys(checkAgreement(a, today)).sort()).toEqual([
      "freeze_days",
      "response_hours",
      "seller_share_pct",
    ]);
  });
});

describe("stage total", () => {
  it("adds exactly, without rounding errors", () => {
    expect(stagesTotal([stage({ amount: "0.1" }), stage({ amount: "0.2" })])).toBe("0.3");
    expect(stagesTotal([stage({ amount: "1200.50" }), stage({ amount: "99.5" })])).toBe("1300");
    expect(stagesTotal([])).toBe("0");
  });
});
