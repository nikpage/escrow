export interface AgreementSummary {
  id: string;
  title: string;
  buyer_wallet: string;
  seller_wallet: string;
  contract_id: string | null;
  created_at: string;
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/agreements" && request.method === "GET") {
      const { results } = await env.DB.prepare(
        `SELECT id, title, buyer_wallet, seller_wallet, contract_id, created_at
           FROM agreements ORDER BY created_at DESC`,
      ).all<AgreementSummary>();
      return Response.json({ agreements: results });
    }

    return Response.json({ error: "Not found" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
