import { checkAgreement, cleanTerms, todayUtc, type NewAgreement, type Terms } from "../shared/terms";
import { StrKey } from "@stellar/stellar-base";
import { createChallenge, currentAddress, signIn, signOut } from "./auth";

export interface AgreementSummary {
  id: string;
  title: string;
  buyer_wallet: string;
  seller_wallet: string;
  created_by: string;
  status: string;
  contract_id: string | null;
  created_at: string;
}

export interface Agreement extends AgreementSummary {
  terms: Terms;
}

const SUMMARY_COLUMNS =
  "id, title, buyer_wallet, seller_wallet, created_by, status, contract_id, created_at";

const notSignedIn = () => Response.json({ error: "Sign in with your wallet first." }, { status: 401 });

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method;

    if (pathname === "/api/sign-in/challenge" && method === "POST") return createChallenge(request, env);
    if (pathname === "/api/sign-in" && method === "POST") return signIn(request, env);
    if (pathname === "/api/sign-out" && method === "POST") return signOut(request, env);

    if (pathname === "/api/me" && method === "GET") {
      return Response.json({ address: await currentAddress(request, env) });
    }

    if (pathname === "/api/agreements" && method === "GET") {
      const me = await currentAddress(request, env);
      if (!me) return notSignedIn();
      const { results } = await env.DB.prepare(
        `SELECT ${SUMMARY_COLUMNS} FROM agreements
          WHERE buyer_wallet = ?1 OR seller_wallet = ?1
          ORDER BY created_at DESC, rowid DESC`,
      )
        .bind(me)
        .all<AgreementSummary>();
      return Response.json({ agreements: results });
    }

    if (pathname === "/api/agreements" && method === "POST") {
      const me = await currentAddress(request, env);
      if (!me) return notSignedIn();
      const input = (await request.json().catch(() => null)) as NewAgreement | null;
      const errors = checkAgreement(input, todayUtc());
      if (input && !errors.counterparty) {
        const other = input.counterparty.trim();
        if (!StrKey.isValidEd25519PublicKey(other))
          errors.counterparty = "That Stellar address has a typo: check it with the other party.";
        else if (other === me) errors.counterparty = "The other party must be a different wallet from yours.";
      }
      if (Object.keys(errors).length > 0 || !input) return Response.json({ errors }, { status: 400 });

      const other = input.counterparty.trim();
      const [buyer, seller] = input.role === "buyer" ? [me, other] : [other, me];
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO agreements (id, title, buyer_wallet, seller_wallet, terms, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
        .bind(id, input.title.trim(), buyer, seller, JSON.stringify(cleanTerms(input.terms)), me)
        .run();
      return Response.json({ id }, { status: 201 });
    }

    const one = pathname.match(/^\/api\/agreements\/([0-9a-f-]{36})$/);
    if (one && method === "GET") {
      const me = await currentAddress(request, env);
      if (!me) return notSignedIn();
      const row = await env.DB.prepare(
        `SELECT ${SUMMARY_COLUMNS}, terms FROM agreements
          WHERE id = ?1 AND (buyer_wallet = ?2 OR seller_wallet = ?2)`,
      )
        .bind(one[1], me)
        .first<AgreementSummary & { terms: string }>();
      if (!row) return Response.json({ error: "Agreement not found." }, { status: 404 });
      return Response.json({ agreement: { ...row, terms: JSON.parse(row.terms) } satisfies Agreement });
    }

    return Response.json({ error: "Not found" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
