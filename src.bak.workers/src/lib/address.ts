// 주소 정규화 + PNU 산출.
//
// 입력은 자유형식 (도로명/지번/PNU 19자리 직접) — 어떤 형태든 받아서 PNU + 정규 주소 반환.
// D1 캐시 우선 → V World 지오코더 호출 → reverse + WFS로 PNU 정확화.

import type { AddressResolved } from "../types";
import type { HubClient } from "./hub";

export interface AddressResolverEnv {
  DB: D1Database;
}

const PNU_RE = /^\d{19}$/;

export class AddressResolver {
  constructor(private readonly env: AddressResolverEnv, private readonly hub: HubClient) {}

  async resolve(input: string): Promise<AddressResolved | null> {
    const q = input.trim().replace(/\s+/g, " ");
    if (!q) return null;

    // 0) PNU 19자리 직접 입력
    if (PNU_RE.test(q)) {
      return pnuToResolved(q, "pnu");
    }

    // 1) 캐시 hit
    const cached = await this.env.DB.prepare(
      `SELECT pnu, road_addr, jibun_addr, lawd_cd, point_x, point_y FROM addr_cache WHERE q = ?`
    ).bind(q).first<{ pnu: string; road_addr?: string; jibun_addr?: string; lawd_cd?: string; point_x?: number; point_y?: number }>();
    if (cached?.pnu && PNU_RE.test(cached.pnu)) {
      return {
        ...pnuToResolved(cached.pnu, "cache"),
        road_addr: cached.road_addr ?? undefined,
        jibun_addr: cached.jibun_addr ?? undefined,
        sigungu_cd: cached.pnu.slice(0, 5),
        bjdong_cd: cached.pnu.slice(5, 10),
        plat_gb_cd: cached.pnu[10] as "0" | "1",
        bun: cached.pnu.slice(11, 15),
        ji: cached.pnu.slice(15, 19),
        point: cached.point_x && cached.point_y ? { x: cached.point_x, y: cached.point_y } : undefined,
      };
    }

    // 2) 지오코더 (도로명 → 지번 순)
    const isRoad = /(?:로|길)\s*\d+/.test(q);
    const tryOrder: Array<"road" | "parcel"> = isRoad ? ["road", "parcel"] : ["parcel", "road"];

    let resolved: AddressResolved | null = null;
    for (const t of tryOrder) {
      const r = t === "road" ? await this.hub.geocodeRoad(q) : await this.hub.geocodeParcel(q);
      if (!r) continue;
      const px = parseFloat(r.response.result?.point.x ?? "");
      const py = parseFloat(r.response.result?.point.y ?? "");
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;

      // reverse + WFS로 정확한 PNU
      const rev = await this.hub.reverseGeocode(px, py);
      const revRes = (rev.data as { response?: { result?: Array<{ structure?: Record<string, string>; text?: string }> } })?.response?.result?.[0];
      const ldCode = revRes?.structure?.level4LC; // 행정동 코드 (10자리)
      const level5 = revRes?.structure?.level5 ?? "";   // "437-1" 또는 "산 437"
      let pnu: string | undefined;

      if (ldCode && ldCode.length === 10) {
        // level5에서 본번-부번 추출
        const mtch = level5.match(/(\d+)(?:-(\d+))?/);
        const bun = (mtch?.[1] ?? "0").padStart(4, "0");
        const ji  = (mtch?.[2] ?? "0").padStart(4, "0");
        const plat = /^\s*산/.test(level5) ? "1" : "0";
        pnu = `${ldCode}${plat}${bun}${ji}`;
      }

      // 보강 — WFS로 같은 좌표 근처 검증
      if (!pnu || pnu.length !== 19) {
        const bbox = `${px - 0.0005},${py - 0.0005},${px + 0.0005},${py + 0.0005}`;
        const wfs = await this.hub.wfsParcel(bbox);
        const feat = (wfs.data as { response?: { result?: { featureCollection?: { features?: Array<{ properties: { pnu: string } }> } } } })?.response?.result?.featureCollection?.features?.[0];
        if (feat?.properties.pnu && PNU_RE.test(feat.properties.pnu)) pnu = feat.properties.pnu;
      }

      if (pnu && PNU_RE.test(pnu)) {
        resolved = {
          source: t,
          pnu,
          road_addr: t === "road" ? (r.response.refined?.text ?? undefined) : undefined,
          jibun_addr: t === "parcel" ? (r.response.refined?.text ?? revRes?.text ?? undefined) : (revRes?.text ?? undefined),
          sigungu_cd: pnu.slice(0, 5),
          bjdong_cd: pnu.slice(5, 10),
          plat_gb_cd: pnu[10] as "0" | "1",
          bun: pnu.slice(11, 15),
          ji: pnu.slice(15, 19),
          point: { x: px, y: py },
          refined_text: r.response.refined?.text,
        };
        break;
      }
    }

    if (!resolved) return null;

    // 캐시 적재
    try {
      await this.env.DB.prepare(
        `INSERT OR REPLACE INTO addr_cache (q, q_norm, pnu, road_addr, jibun_addr, lawd_cd, point_x, point_y, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        q, q, resolved.pnu,
        resolved.road_addr ?? null,
        resolved.jibun_addr ?? null,
        resolved.sigungu_cd,
        resolved.point?.x ?? null,
        resolved.point?.y ?? null,
        Math.floor(Date.now() / 1000),
      ).run();
    } catch { /* 캐시 실패 무시 */ }

    return resolved;
  }
}

function pnuToResolved(pnu: string, source: "pnu" | "cache"): AddressResolved {
  return {
    source,
    pnu,
    sigungu_cd: pnu.slice(0, 5),
    bjdong_cd: pnu.slice(5, 10),
    plat_gb_cd: pnu[10] as "0" | "1",
    bun: pnu.slice(11, 15),
    ji: pnu.slice(15, 19),
  };
}
