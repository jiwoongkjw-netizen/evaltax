// /v1/eval/* — 평가 라우트.

import type { Env } from "../types";
import { HubClient } from "../lib/hub";
import { AddressResolver } from "../lib/address";
import { classifyAsset } from "../lib/classifier";
import { evaluateApartment } from "../evaluators/apartment";
import { evaluateLandBuilding } from "../evaluators/landBuilding";

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  if (path === "/v1/eval/resolve" && req.method === "GET") {
    const q = url.searchParams.get("q") ?? "";
    const hub = new HubClient(env);
    const resolver = new AddressResolver(env, hub);
    const resolved = await resolver.resolve(q);
    if (!resolved) return Response.json({ ok: false, error: "주소 인식 실패" }, { status: 404 });
    return Response.json({ ok: true, data: resolved });
  }

  if (path === "/v1/eval/classify" && req.method === "GET") {
    const q = url.searchParams.get("q") ?? "";
    const hub = new HubClient(env);
    const resolver = new AddressResolver(env, hub);
    const resolved = await resolver.resolve(q);
    if (!resolved) return Response.json({ ok: false, error: "주소 인식 실패" }, { status: 404 });
    const result = await classifyAsset(hub, resolved);
    return Response.json({ ok: true, data: { resolved, ...result } });
  }

  if (path === "/v1/eval/run" && req.method === "POST") {
    const body = await req.json<{
      q: string;
      asset_type?: string;
      apt?: { dongNm: string; hoNm: string };
      evalDate?: string;
    }>();
    const hub = new HubClient(env);
    const resolver = new AddressResolver(env, hub);
    const resolved = await resolver.resolve(body.q);
    if (!resolved) return Response.json({ ok: false, error: "주소 인식 실패" }, { status: 404 });

    const cls = body.asset_type
      ? { asset_type: body.asset_type as never, evidence: { source: "user" } }
      : await classifyAsset(hub, resolved);

    let valuation;
    const evalYear = body.evalDate ? new Date(body.evalDate).getFullYear() : new Date().getFullYear();
    if (cls.asset_type === "apartment") {
      if (!body.apt?.dongNm || !body.apt?.hoNm) {
        return Response.json({ ok: false, error: "공동주택은 dongNm + hoNm 필요" }, { status: 400 });
      }
      valuation = await evaluateApartment(hub, resolved, { dongNm: body.apt.dongNm, hoNm: body.apt.hoNm, evalDate: body.evalDate });
    } else if (cls.asset_type === "land_building" || cls.asset_type === "land") {
      valuation = await evaluateLandBuilding(hub, resolved, { evalYear });
    } else {
      return Response.json({ ok: false, error: `자산유형 미지원: ${cls.asset_type}` }, { status: 501 });
    }

    // 보고서 이력 저장
    await env.DB.prepare(
      `INSERT INTO report (ts, input_q, asset_type, pnu, lawd_cd, fair_value, basis_value, detail_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      Math.floor(Date.now() / 1000),
      body.q, cls.asset_type, resolved.pnu, resolved.sigungu_cd,
      valuation.fair_value, valuation.basis_value ?? null,
      JSON.stringify({ resolved, cls, valuation }),
    ).run().catch(() => {});

    return Response.json({ ok: true, data: { resolved, classification: cls, valuation } });
  }

  return Response.json({ ok: false, error: "not found" }, { status: 404 });
}
