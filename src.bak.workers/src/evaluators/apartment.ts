// 공동주택(아파트·연립·다세대) 평가.
// 상증법 시행령 §49 ⑤ 유사매매사례 자동 검증 → 시가 / 없으면 보충적 평가(공시가격).

import type { ValuationResult } from "../types";
import type { HubClient } from "../lib/hub";

interface AptPriceField {
  stdrYear: string; dongNm: string; hoNm: string;
  prvuseAr: string; pblntfPc: string;
}

interface TradeItem {
  dealYear: string; dealMonth: string; dealDay: string;
  aptNm: string; aptDong?: string; floor: string;
  excluUseAr: string; dealAmount: string; jibun?: string; umdNm?: string;
}

export interface AptEvalOptions {
  dongNm: string;  // 사용자 입력 "104"
  hoNm: string;    // 사용자 입력 "204"
  evalDate?: string;  // ISO yyyy-mm-dd, default = today
  /** 평가기간 (전 N개월). 증여세 §49 ⑤ 표준 6개월 (총 9개월은 후 3개월 포함, 미발생분 제외) */
  windowMonthsBefore?: number;
}

export async function evaluateApartment(
  hub: HubClient,
  parts: { sigungu_cd: string; bjdong_cd: string; pnu: string },
  opts: AptEvalOptions,
): Promise<ValuationResult> {
  const evalDate = opts.evalDate ?? new Date().toISOString().slice(0, 10);
  const windowMonths = opts.windowMonthsBefore ?? 6;

  // 단지 호별 공시가격 + 시군구 매매 병렬
  const months = monthRange(evalDate, windowMonths);
  const { units, tradesByMonth } = await hub.parallel({
    units: hub.nedAptPriceAllPages(parts.pnu) as Promise<AptPriceField[]>,
    tradesByMonth: hub.molitAptTradeMonths(parts.sigungu_cd, months),
  });

  const allTarget = units.filter((u) => u.dongNm === opts.dongNm && u.hoNm === opts.hoNm);
  // 가장 최근 연도 공시가
  const target = allTarget.sort((a, b) => Number(b.stdrYear) - Number(a.stdrYear))[0];
  if (!target) {
    return {
      method: "공시가격_미발견",
      fair_value: 0,
      notes: [`해당 호(${opts.dongNm}동 ${opts.hoNm}호)의 공시가격을 단지 데이터에서 찾지 못함.`],
    };
  }
  const basis = Number(target.pblntfPc);
  const targetArea = target.prvuseAr;

  // 유사매매사례 §49 ⑤ 후보 — 같은 단지·면적 ±5% + 공시가격 ±5%
  const lo = Math.round(basis * 0.95);
  const hi = Math.round(basis * 1.05);
  const sameYearAllUnits = units.filter((u) => u.stdrYear === target.stdrYear && u.prvuseAr === targetArea);
  const matchUnits = new Set(
    sameYearAllUnits
      .filter((u) => Number(u.pblntfPc) >= lo && Number(u.pblntfPc) <= hi)
      .map((u) => `${u.dongNm}|${u.hoNm}`)
  );

  // 매매사례 — 같은 단지명·면적 (시군구 단위 매매에서 단지명 정확히 매칭은 어렵 → 면적·동·호 매칭)
  const trades: TradeItem[] = [];
  for (const m of tradesByMonth) {
    const items = (m.data as { items?: TradeItem[] } | undefined)?.items ?? [];
    for (const x of items) {
      // 단지 위치 (jibun) 또는 area 매칭으로 1차 필터 — 클라이언트는 단지명 미상이라 같은 면적+같은 시군구로 한정
      // 실무적으로 같은 PNU 단지명 = 같은 jibun인 거래만
      const aptJibun = (x.jibun ?? "").replace(/\s/g, "");
      const targetJibun = `${Number(parts.pnu.slice(11, 15))}-${Number(parts.pnu.slice(15, 19))}`;
      if (aptJibun.startsWith(targetJibun.split("-")[0])) {
        trades.push(x);
      }
    }
  }

  const similarSameAreaTrades = trades.filter((t) => Math.abs(Number(t.excluUseAr) - Number(targetArea)) / Number(targetArea) <= 0.05);
  const exactMatchTrades = similarSameAreaTrades.filter((t) => {
    const dong = (t.aptDong ?? "").trim();
    const flStr = String(Number(t.floor));
    // 매매 거래의 동·층을 단지 호 키와 매칭 — 거래에는 호수가 없어 같은 동·같은 층의 호들과 비교
    if (!dong) return false;
    const sameFloorHos = sameYearAllUnits.filter((u) => u.dongNm === dong && u.hoNm.startsWith(flStr.padStart(2, "0")));
    return sameFloorHos.some((u) => matchUnits.has(`${u.dongNm}|${u.hoNm}`));
  });

  if (exactMatchTrades.length > 0) {
    // §49 ⑤ 적합 — 평균 시가
    const amounts = exactMatchTrades.map((t) => Number(t.dealAmount.replace(/,/g, "")) * 10000);  // 만원→원
    const avg = Math.round(amounts.reduce((a, b) => a + b, 0) / amounts.length);
    return {
      method: "유사매매사례 §49⑤",
      fair_value: avg,
      basis_value: basis,
      components: {
        target_unit: { dongNm: target.dongNm, hoNm: target.hoNm, area: targetArea, basis_year: target.stdrYear },
        similar_trades: exactMatchTrades.slice(0, 10),
        match_units_count: matchUnits.size,
      },
      notes: [
        `유사매매사례 ${exactMatchTrades.length}건 평균.`,
        `공시가격 ±5%, 면적 ±5% 동일 조건 충족.`,
      ],
    };
  }

  // 보충적 평가
  // 다만 같은 단지·다른 층 거래는 평가심의위 리스크 — 참고 표시
  const sameAreaAvg = similarSameAreaTrades.length > 0
    ? Math.round(similarSameAreaTrades.map((t) => Number(t.dealAmount.replace(/,/g, "")) * 10000).reduce((a, b) => a + b, 0) / similarSameAreaTrades.length)
    : 0;

  return {
    method: "보충적평가(공시가격)",
    fair_value: basis,
    basis_value: basis,
    components: {
      target_unit: { dongNm: target.dongNm, hoNm: target.hoNm, area: targetArea, basis_year: target.stdrYear },
      same_area_trades_avg: sameAreaAvg,
      same_area_trades_count: similarSameAreaTrades.length,
      match_units_count: matchUnits.size,
    },
    notes: [
      `공시가격 ±5% 동일 매매사례 평가기간(${windowMonths}개월) 내 없음 — 보충적 평가 적용.`,
      sameAreaAvg > 0 ? `참고: 같은 면적 다른 층 평균 거래가 ${formatKRW(sameAreaAvg)}원 — 평가심의위 시가 재산정 가능성 검토` : "",
    ].filter(Boolean),
  };
}

function monthRange(endIso: string, months: number): string[] {
  const end = new Date(endIso);
  const out: string[] = [];
  for (let i = 0; i < months; i++) {
    const d = new Date(end.getFullYear(), end.getMonth() - i, 1);
    out.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

function formatKRW(n: number): string {
  return n.toLocaleString("ko-KR");
}
