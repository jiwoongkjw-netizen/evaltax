// /v1/tax/* — 세액 계산 라우트.

import type { Env } from "../types";
import { calcDonationTax, type DonorRelation } from "../tax/donation";
import { calcTransferTax } from "../tax/transfer";

export async function handle(req: Request, _env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  if (path === "/v1/tax/donation" && req.method === "POST") {
    const body = await req.json<{
      base_value: number; relation: DonorRelation;
      priorWithinTenYears?: number; generationSkip?: boolean;
    }>();
    const r = calcDonationTax(body);
    return Response.json({ ok: true, data: r });
  }

  if (path === "/v1/tax/transfer" && req.method === "POST") {
    const body = await req.json<Parameters<typeof calcTransferTax>[0]>();
    const r = calcTransferTax(body);
    return Response.json({ ok: true, data: r });
  }

  return Response.json({ ok: false, error: "not found" }, { status: 404 });
}
