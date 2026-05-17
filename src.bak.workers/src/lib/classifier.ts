// 자산유형 자동 판별 — bldreg.recap 1회 호출로 결정.
//
// 분기 규칙 (점진 보강):
//   - 총괄표제부 (regstrKindCd=3) + 주용도 "공동주택" → apartment
//   - 총괄표제부 + "오피스텔" → officetel
//   - 일반건축물 + 주용도 "단독주택/창고/근린생활시설/공장" 등 → land_building
//   - 건축물대장 자체가 없음 → land
//   - 인식 실패 → unknown

import type { AssetType } from "../types";
import type { HubClient } from "./hub";

interface RecapItem {
  regstrKindCd?: string; regstrKindCdNm?: string;
  mainPurpsCdNm?: string; bldNm?: string;
  totArea?: string;
}
interface TitleItem {
  mainPurpsCdNm?: string; regstrKindCdNm?: string;
  strctCdNm?: string; useAprDay?: string;
  bldNm?: string; dongNm?: string; totArea?: string;
}

export async function classifyAsset(
  hub: HubClient,
  parts: { sigungu_cd: string; bjdong_cd: string; plat_gb_cd: "0" | "1"; bun: string; ji: string },
): Promise<{ asset_type: AssetType; evidence: Record<string, unknown> }> {
  // 1) 총괄표제부 시도
  const recap = await hub.bldregRecap(parts);
  const recapItems = (recap.data as { items?: RecapItem[] } | undefined)?.items ?? [];

  if (recapItems.length > 0) {
    const r = recapItems[0];
    const purpose = (r.mainPurpsCdNm ?? "").trim();
    if (/공동주택|아파트|연립|다세대/.test(purpose)) {
      return { asset_type: "apartment", evidence: { source: "recap", purpose, recap: r } };
    }
    if (/오피스텔/.test(purpose)) {
      return { asset_type: "officetel", evidence: { source: "recap", purpose, recap: r } };
    }
  }

  // 2) 일반건축물 표제부
  const title = await hub.bldregTitle(parts);
  const titleItems = (title.data as { items?: TitleItem[] } | undefined)?.items ?? [];

  if (titleItems.length > 0) {
    const t = titleItems[0];
    const purpose = (t.mainPurpsCdNm ?? "").trim();
    // 공동주택 키워드라도 일반건축물 등록이면 사실상 land_building이지만
    // 안전하게 단지명·dongNm 다수 있으면 apartment
    const hasMultiDong = titleItems.length > 1 && titleItems.every((x) => x.dongNm);
    if (hasMultiDong && /공동주택|아파트|연립|다세대/.test(purpose)) {
      return { asset_type: "apartment", evidence: { source: "title_multi_dong", purpose, count: titleItems.length } };
    }
    return { asset_type: "land_building", evidence: { source: "title", purpose, count: titleItems.length, first: t } };
  }

  // 3) 건물 없음 → 토지만
  return { asset_type: "land", evidence: { source: "no_bldreg" } };
}
