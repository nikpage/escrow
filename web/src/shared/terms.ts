// Agreement terms as entered in the app (SPEC.md "Set up the agreement").
// The same checks run in the form and on the server; they mirror the
// contract's own checks so a saved agreement can always be put on Stellar.

export const MAX_STAGES = 20; // contract MAX_STAGES
export const CURRENCIES = ["EURC", "USDC"] as const;
export type Currency = (typeof CURRENCIES)[number];

export interface StageInput {
  deliverable: string;
  done_when: string;
  amount: string; // decimal, up to 7 places (Stellar's precision)
  due: string; // YYYY-MM-DD
  deposit: boolean; // non-refundable: paid to the seller as soon as it is funded
}

export type ProjectEnd =
  | { kind: "none" }
  | { kind: "due"; date: string } // YYYY-MM-DD
  | { kind: "inactivity"; days: number };

export interface Terms {
  currency: Currency;
  goal: string;
  open_ended: boolean;
  done_when: string; // project definition of done; empty when open-ended
  response_hours: number;
  fixed_dates: boolean;
  freeze_days: number;
  seller_share_pct: number;
  end: ProjectEnd;
  stages: StageInput[];
}

export interface NewAgreement {
  title: string;
  role: "buyer" | "seller"; // the role of the person entering it
  counterparty: string; // the other party's Stellar address
  terms: Terms;
}

export const DEFAULT_TERMS: Terms = {
  currency: "EURC",
  goal: "",
  open_ended: false,
  done_when: "",
  response_hours: 72,
  fixed_dates: false,
  freeze_days: 14,
  seller_share_pct: 50,
  end: { kind: "none" },
  stages: [],
};

export const EMPTY_STAGE: StageInput = {
  deliverable: "",
  done_when: "",
  amount: "",
  due: "",
  deposit: false,
};

const AMOUNT = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,7})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STELLAR_ADDRESS = /^G[A-Z2-7]{55}$/;

const isDate = (s: unknown): s is string =>
  typeof s === "string" && DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const text = (s: unknown, max: number): s is string =>
  typeof s === "string" && s.trim().length > 0 && s.length <= max;
const wholeIn = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;

/** Today's date (UTC) as YYYY-MM-DD. */
export const todayUtc = (now = new Date()) => now.toISOString().slice(0, 10);

/**
 * Returns a list of problems in plain words, keyed by field path; empty when
 * the agreement is valid. `today` is YYYY-MM-DD; dates must be after it.
 */
export function checkAgreement(input: unknown, today: string): Record<string, string> {
  const errors: Record<string, string> = {};
  const a = input as Partial<NewAgreement> | null;
  if (!a || typeof a !== "object") return { form: "Missing agreement." };

  if (!text(a.title, 120)) errors.title = "Give the agreement a name (up to 120 characters).";
  if (a.role !== "buyer" && a.role !== "seller") errors.role = "Choose whether you are the buyer or the seller.";
  if (typeof a.counterparty !== "string" || !STELLAR_ADDRESS.test(a.counterparty.trim()))
    errors.counterparty = "Enter the other party's Stellar address (starts with G, 56 characters).";

  const t = a.terms as Partial<Terms> | undefined;
  if (!t || typeof t !== "object") return { ...errors, terms: "Missing terms." };

  if (!CURRENCIES.includes(t.currency as Currency)) errors.currency = "Choose EURC or USDC.";
  if (!text(t.goal, 2000)) errors.goal = "Describe the project goal.";
  if (typeof t.open_ended !== "boolean") errors.open_ended = "Say whether the project is open-ended.";
  else if (!t.open_ended && !text(t.done_when, 2000))
    errors.done_when = "Say when the project is done, or mark it open-ended.";
  if (!wholeIn(t.response_hours, 1, 24 * 90))
    errors.response_hours = "Response time must be between 1 hour and 90 days.";
  if (typeof t.fixed_dates !== "boolean") errors.fixed_dates = "Choose target or fixed dates.";
  if (!wholeIn(t.freeze_days, 0, 365)) errors.freeze_days = "Freeze period must be 0 to 365 days.";
  if (!wholeIn(t.seller_share_pct, 0, 100)) errors.seller_share_pct = "Seller's share must be 0 to 100%.";

  const end = t.end as ProjectEnd | undefined;
  if (!end || !["none", "due", "inactivity"].includes(end.kind)) errors.end = "Choose how the project ends.";
  else if (end.kind === "due" && !(isDate(end.date) && end.date > today))
    errors.end = "The project end date must be after today.";
  else if (end.kind === "inactivity" && !wholeIn(end.days, 1, 3650))
    errors.end = "Inactivity must be 1 to 3,650 days.";

  if (!Array.isArray(t.stages)) errors.stages = "Missing stages.";
  else {
    if (t.stages.length > MAX_STAGES) errors.stages = `Up to ${MAX_STAGES} stages per agreement.`;
    if (end?.kind === "due" && t.stages.length === 0)
      errors.stages = "A project with an end date needs its stages at signing.";
    t.stages.forEach((s: Partial<StageInput>, i) => {
      const at = `stages.${i}`;
      if (!text(s?.deliverable, 500)) errors[`${at}.deliverable`] = "Say what is delivered.";
      if (!text(s?.done_when, 2000)) errors[`${at}.done_when`] = "Say when this stage is done.";
      if (typeof s?.amount !== "string" || !AMOUNT.test(s.amount) || Number(s.amount) <= 0)
        errors[`${at}.amount`] = "Enter an amount above 0, up to 7 decimal places.";
      if (!(isDate(s?.due) && s.due > today)) errors[`${at}.due`] = "The due date must be after today.";
      if (typeof s?.deposit !== "boolean") errors[`${at}.deposit`] = "Say whether this is a deposit.";
    });
  }
  return errors;
}

/** Total of all stage amounts, as a decimal string. */
export function stagesTotal(stages: StageInput[]): string {
  // Sum in integer units of 10^-7 to avoid floating-point rounding.
  let units = 0n;
  for (const s of stages) {
    if (!AMOUNT.test(s.amount)) continue;
    const [whole, frac = ""] = s.amount.split(".");
    units += BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, "0"));
  }
  const whole = units / 10_000_000n;
  const frac = (units % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/** Keeps only the known fields of checked terms, trimmed, so nothing else is stored. */
export function cleanTerms(t: Terms): Terms {
  const end: ProjectEnd =
    t.end.kind === "due"
      ? { kind: "due", date: t.end.date }
      : t.end.kind === "inactivity"
        ? { kind: "inactivity", days: t.end.days }
        : { kind: "none" };
  return {
    currency: t.currency,
    goal: t.goal.trim(),
    open_ended: t.open_ended,
    done_when: t.open_ended ? "" : t.done_when.trim(),
    response_hours: t.response_hours,
    fixed_dates: t.fixed_dates,
    freeze_days: t.freeze_days,
    seller_share_pct: t.seller_share_pct,
    end,
    stages: t.stages.map((s) => ({
      deliverable: s.deliverable.trim(),
      done_when: s.done_when.trim(),
      amount: s.amount,
      due: s.due,
      deposit: s.deposit,
    })),
  };
}
