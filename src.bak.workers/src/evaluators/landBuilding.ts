// 토지+건물 (단독·창고·근생) 평가.
// 토지: 개별공시지가 × 면적. 건물: 국세청 기준시가 산식 (신축가격 × 구조 × 용도 × 위치 × 잔가율).
//
// 시점별 신축가격기준액·구조지수·용도지수·위치지수·잔가율은 NTS 고시 변경되므로
// `BUILDING_STD_BY_YEAR` 표를 매년 갱신해야 함.

import type { ValuationResult } from "../types";
import type { HubClient } from "../lib/hub";

interface LandPriceItem {
  stdrYear: string; pblntfPclnd: string; pblntfDe: string;
}

interface LandCharsItem {
  stdrYear: string; lndcgrCodeNm: string; lndpclAr: string;
  prposArea1Nm: string; ladUseSittnNm: string; roadSideCodeNm: string;
  tpgrphHgCodeNm: string; tpgrphFrmCodeNm: string;
}

interface BldregTitleItem {
  dongNm: string; mainPurpsCdNm: string; strctCdNm: string;
  archArea: string; totArea: string; useAprDay: string;
}

export interface LandBuildingEvalOptions {
  evalYear: number;          // 평가기준 연도 (양수일·증여일 등)
}

// 연도별 NTS 건물기준시가 계수 (Ⅰ그룹 RC조 기준). 매년 NTS 고시 확인 후 갱신.
// 출처: 국세청 "건물 기준시가 계산방법 고시" (행정규칙 ID 36679)
export const BUILDING_STD_BY_YEAR: Record<number, number> = {
  2020: 700000,
  2021: 720000,
  2022: 770000,
  2023: 800000,
  2024: 830000,
  2025: 860000,
};

// 구조지수 (산식상 % — 100=1.00 기준)
export const STRUCT_INDEX: Record<string, number> = {
  "철근콘크리트구조": 1.00,
  "철근콘크리트조": 1.00,
  "철골철근콘크리트구조": 1.10,
  "철골조": 1.00,
  "벽돌조": 0.85,
  "블록조": 0.75,
  "목조": 0.70,
};

// 용도지수
export const PURPOSE_INDEX: Record<string, number> = {
  "단독주택": 0.80,
  "다가구주택": 0.80,
  "공동주택": 0.90,
  "근린생활시설": 0.80,
  "창고시설": 0.60,
  "공장": 0.60,
  "사무실": 0.95,
  "판매시설": 1.00,
  "숙박시설": 1.00,
};

// 위치지수 — 개별공시지가(원/㎡) 구간별. NTS 고시 별표.
export function locationIndex(pblntfPclnd: number): number {
  if (pblntfPclnd < 10000) return 0.50;
  if (pblntfPclnd < 30000) return 0.60;
  if (pblntfPclnd < 50000) return 0.70;
  if (pblntfPclnd < 100000) return 0.85;
  if (pblntfPclnd < 300000) return 1.00;
  if (pblntfPclnd < 1000000) return 1.15;
  if (pblntfPclnd < 3000000) return 1.30;
  return 1.50;
}

// 경과연수별잔가율 (Ⅰ그룹 RC조 50년 기준 — 다른 그룹은 추후 확장)
export function residualRate(usedYears: number, group: "I" | "II" | "III" | "IV" = "I"): number {
  if (group !== "I") return 0.20;  // TODO: II/III/IV 그룹 표
  if (usedYears <= 0) return 1.00;
  if (usedYears >= 50) return 0.10;  // 최저
  // 선형 근사 (정확값은 NTS 별표)
  return Math.max(0.10, 1.00 - (usedYears / 50) * 0.90);
}

export async function evaluateLandBuilding(
  hub: HubClient,
  parts: { sigungu_cd: string; bjdong_cd: string; plat_gb_cd: "0" | "1"; bun: string; ji: string; pnu: string },
  opts: LandBuildingEvalOptions,
): Promise<ValuationResult> {
  const { landPrice, landChars, bldreg } = await hub.parallel({
    landPrice: hub.nedLandPrice(parts.pnu) as Promise<{ data?: { indvdLandPrices?: { field?: LandPriceItem[] } } }>,
    landChars: hub.nedLandChars(parts.pnu) as Promise<{ data?: { landCharacteristicss?: { field?: LandCharsItem[] } } }>,
    bldreg: hub.bldregTitle(parts) as Promise<{ data?: { items?: BldregTitleItem[] } }>,
  });

  const lpItems = landPrice.data?.indvdLandPrices?.field ?? [];
  const lcItems = landChars.data?.landCharacteristicss?.field ?? [];
  const bldItems = bldreg.data?.items ?? [];

  // 평가기준 연도 공시지가
  const lp = lpItems.find((x) => x.stdrYear === String(opts.evalYear))
    ?? lpItems.sort((a, b) => Number(b.stdrYear) - Number(a.stdrYear))[0];
  const lc = lcItems.find((x) => x.stdrYear === String(opts.evalYear))
    ?? lcItems.sort((a, b) => Number(b.stdrYear) - Number(a.stdrYear))[0];

  const landUnitPrice = lp ? Number(lp.pblntfPclnd) : 0;
  const landArea = lc ? Number(lc.lndpclAr) : 0;
  const landValue = landUnitPrice * landArea;

  // 건물 — 표제부 모든 동 합산
  const stdPrice = BUILDING_STD_BY_YEAR[opts.evalYear] ?? BUILDING_STD_BY_YEAR[2025];
  const locIdx = locationIndex(landUnitPrice);

  let buildingTotal = 0;
  const buildingDetail: unknown[] = [];
  for (const b of bldItems) {
    const struct = STRUCT_INDEX[b.strctCdNm?.trim()] ?? 1.00;
    const purpose = PURPOSE_INDEX[b.mainPurpsCdNm?.trim()] ?? 0.80;
    const builtYear = Number((b.useAprDay ?? "").slice(0, 4));
    const used = builtYear > 0 ? Math.max(0, opts.evalYear - builtYear) : 0;
    const resid = residualRate(used, "I");
    const unit = Math.round(stdPrice * struct * purpose * locIdx * resid);
    const area = Number(b.totArea);
    const value = unit * area;
    buildingTotal += value;
    buildingDetail.push({
      dongNm: b.dongNm, purpose: b.mainPurpsCdNm, struct: b.strctCdNm,
      area, builtYear, usedYears: used,
      stdPrice, structIdx: struct, purposeIdx: purpose, locIdx, residualRate: resid,
      unitPrice: unit, value,
    });
  }

  const total = landValue + buildingTotal;

  return {
    method: "공시지가 × 면적 + 국세청 건물기준시가",
    fair_value: total,
    basis_value: total,
    components: {
      land: { unitPrice: landUnitPrice, area: landArea, value: landValue, chars: lc },
      building: { items: buildingDetail, total: buildingTotal, stdPriceYear: opts.evalYear, stdPrice },
    },
  };
}
