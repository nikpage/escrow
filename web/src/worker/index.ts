import { checkAgreement, cleanTerms, todayUtc, type NewAgreement, type Terms } from "../shared/terms";
import { StrKey } from "@stellar/stellar-sdk";
import { contractAddress } from "../shared/chain";
import { checkContract, rpcReader, signatures, type ChainReader } from "./chain";
import { createChallenge, currentAddress, signIn, signOut } from "./auth";

export interface AgreementSummary {
  id: string;
  title: string;
  buyer_wallet: string;
  seller_wallet: string;
  created_by: string;
  status: "draft" | "signing" | "active";
  signed_buyer: number;
  signed_seller: number;
  contract_id: string | null;
  created_at: string;
}

export interface Agreement extends AgreementSummary {
  terms: Terms;
}

const SUMMARY_COLUMNS =
  "id, title, buyer_wallet, seller_wallet, created_by, status, signed_buyer, signed_seller, contract_id, created_at";

/** Where the app reads contracts from; tests swap in a fake network. */
export const chain: { read: ChainReader } = { read: rpcReader };

const notSignedIn = () => Response.json({ error: "Sign in with your wallet first." }, { status: 401 });

async function loadAgreement(env: Env, id: string, me: string): Promise<Agreement | null> {
  const row = await env.DB.prepare(
    `SELECT ${SUMMARY_COLUMNS}, terms FROM agreements
      WHERE id = ?1 AND (buyer_wallet = ?2 OR seller_wallet = ?2)`,
  )
    .bind(id, me)
    .first<AgreementSummary & { terms: string }>();
  return row ? { ...row, terms: JSON.parse(row.terms) } : null;
}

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
      const agreement = await loadAgreement(env, one[1], me);
      if (!agreement) return Response.json({ error: "Agreement not found." }, { status: 404 });
      return Response.json({ agreement });
    }

    // After a party sends a transaction, the app reads the contract back from
    // the network. The server never trusts the browser's word for what is there.
    const sync = pathname.match(/^\/api\/agreements\/([0-9a-f-]{36})\/sync$/);
    if (sync && method === "POST") {
      const me = await currentAddress(request, env);
      if (!me) return notSignedIn();
      const a = await loadAgreement(env, sync[1], me);
      if (!a) return Response.json({ error: "Agreement not found." }, { status: 404 });
      const body = (await request.json().catch(() => null)) as { deployer?: unknown } | null;

      let contractId = a.contract_id;
      if (!contractId) {
        const deployer = body?.deployer;
        if (deployer !== a.buyer_wallet && deployer !== a.seller_wallet)
          return Response.json({ error: "The contract must be created by the buyer or the seller." }, { status: 400 });
        contractId = contractAddress(a.id, deployer);
      }

      const onChain = await chain.read(contractId);
      if (!onChain)
        return Response.json({ error: "The agreement's contract is not on the network yet." }, { status: 409 });
      const problems = checkContract(
        { id: a.id, title: a.title, buyer: a.buyer_wallet, seller: a.seller_wallet, terms: a.terms },
        onChain,
      );
      if (problems.length > 0)
        return Response.json(
          { error: "The contract on the network does not match this agreement.", problems },
          { status: 422 },
        );

      const signed = signatures(onChain);
      await env.DB.prepare(
        `UPDATE agreements SET contract_id = ?, signed_buyer = ?, signed_seller = ?, status = ? WHERE id = ?`,
      )
        .bind(contractId, signed.buyer ? 1 : 0, signed.seller ? 1 : 0, signed.buyer && signed.seller ? "active" : "signing", a.id)
        .run();
      return Response.json({ agreement: await loadAgreement(env, a.id, me) });
    }

    return Response.json({ error: "Not found" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
