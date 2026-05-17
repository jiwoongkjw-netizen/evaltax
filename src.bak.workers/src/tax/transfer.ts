// 예상 양도소득세 계산 (소득세법 §94~§104, 시행령 §159).
// 1세대1주택 비과세·장기보유특별공제·중과세 판정 등. 점진 보강.

import type { TaxResult } from "../types";

export interface TransferOptions {
  acq_value: number;     // 취득가액 (실거래·환산취득 등)
  sale_value: number;    // 양도가액
  necessary_expense?: number;  // 자본적 지출·취득세 등 필요경비
  acq_date: string;      // ISO yyyy-mm-dd
  sale_date: string;
  /** 1세대1주택 비과세 (소득세법 §89 ① 3호) */
  one_house_exempt?: boolean;
  /** 보유기간 (자동 계산 — sale_date - acq_date) */
  /** 거주기간 (1세대1주택 비과세 + 12억 초과분 장특공 위해 필요) */
  resided_years?: number;
  /** 중과 (다주택자 등) — 일단 false 기본, 향후 분기 강화 */
  surcharge_pct?: number;
  /** 신고세액공제는 없음 (양도세는 무가산세) — 무신고가산세만 별도 */
}

export function calcTransferTax(opts: TransferOptions): TaxResult {
  const notes: string[] = [];
  const acq = new Date(opts.acq_date);
  const sale = new Date(opts.sale_date);
  const holdYears = (sale.getTime() - acq.getTime()) / (1000 * 60 * 60 * 24 * 365.25);

  const gain = opts.sale_value - opts.acq_value - (opts.necessary_expense ?? 0);
  if (gain <= 0) {
    return {
      tax_type: "transfer",
      base_value: opts.sale_value,
      deductions: [{ name: "취득가액", amount: opts.acq_value }, { name: "필요경비", amount: opts.necessary_expense ?? 0 }],
      taxable: 0,
      rate_pct: 0,
      progressive_deduction: 0,
      computed: 0,
      reductions: [],
      payable: 0,
      notes: ["양도차익 0 또는 손실 — 납부세액 없음"],
    };
  }

  // 1세대1주택 비과세 (12억 이하)
  if (opts.one_house_exempt && opts.sale_value <= 1_200_000_000) {
    return {
      tax_type: "transfer",
      base_value: opts.sale_value,
      deductions: [{ name: "1세대1주택 비과세", amount: gain }],
      taxable: 0, rate_pct: 0, progressive_deduction: 0, computed: 0, reductions: [], payable: 0,
      notes: ["1세대1주택 비과세 (양도가액 12억 이하)"],
    };
  }

  // 12억 초과 1세대1주택 — 12억 초과분만 과세
  let taxableGain = gain;
  if (opts.one_house_exempt && opts.sale_value > 1_200_000_000) {
    const ratio = (opts.sale_value - 1_200_000_000) / opts.sale_value;
    taxableGain = Math.round(gain * ratio);
    notes.push(`1세대1주택 12억 초과분만 과세: 차익 × (양도가-12억)/양도가 = ${taxableGain.toLocaleString("ko-KR")}원`);
  }

  // 장기보유특별공제
  let ltDeduction = 0;
  if (holdYears >= 3) {
    if (opts.one_house_exempt) {
      // 1세대1주택: 보유 4%/년 + 거주 4%/년, 합계 80% 한도
      const holdPct = Math.min(0.40, Math.floor(holdYears) * 0.04);
      const livedPct = Math.min(0.40, Math.floor(opts.resided_years ?? 0) * 0.04);
      const pct = Math.min(0.80, holdPct + livedPct);
      ltDeduction = Math.round(taxableGain * pct);
      notes.push(`1세대1주택 장특공: 보유 ${(holdPct*100).toFixed(0)}% + 거주 ${(livedPct*100).toFixed(0)}% = ${(pct*100).toFixed(0)}%`);
    } else {
      // 일반: 2%/년 (15년 최대 30%)
      const pct = Math.min(0.30, Math.floor(holdYears) * 0.02);
      ltDeduction = Math.round(taxableGain * pct);
      notes.push(`일반 장특공: 보유 ${Math.floor(holdYears)}년 × 2% = ${(pct*100).toFixed(0)}%`);
    }
  }
  const afterLt = taxableGain - ltDeduction;

  // 양도소득기본공제 250만원
  const basicDeduction = 2_500_000;
  const taxBase = Math.max(0, afterLt - basicDeduction);

  // 누진세율 (1년 미만/1~2년 보유 단기세율은 별도 — TODO)
  const { rate, deduction: pd } = transferRate(taxBase);
  let computed = Math.max(0, Math.round(taxBase * rate - pd));

  if (opts.surcharge_pct && opts.surcharge_pct > 0) {
    const sc = Math.round(computed * opts.surcharge_pct);
    computed += sc;
    notes.push(`중과세 ${(opts.surcharge_pct*100).toFixed(0)}% 가산 +${sc.toLocaleString("ko-KR")}원`);
  }

  // 지방소득세 10% (별도 신고지만 합산 표시)
  const localTax = Math.round(computed * 0.10);
  notes.push(`지방소득세 10% 별도 ${localTax.toLocaleString("ko-KR")}원`);

  return {
    tax_type: "transfer",
    base_value: opts.sale_value,
    deductions: [
      { name: "취득가액", amount: opts.acq_value },
      { name: "필요경비", amount: opts.necessary_expense ?? 0 },
      { name: "장기보유특별공제", amount: ltDeduction },
      { name: "양도소득기본공제", amount: basicDeduction },
    ],
    taxable: taxBase,
    rate_pct: rate * 100,
    progressive_deduction: pd,
    computed,
    reductions: [],
    payable: computed,
    notes,
  };
}

// 일반 누진세율 (보유 2년 이상 일반)
function transferRate(base: number): { rate: number; deduction: number } {
  if (base <= 14_000_000) return { rate: 0.06, deduction: 0 };
  if (base <= 50_000_000) return { rate: 0.15, deduction: 1_260_000 };
  if (base <= 88_000_000) return { rate: 0.24, deduction: 5_760_000 };
  if (base <= 150_000_000) return { rate: 0.35, deduction: 15_440_000 };
  if (base <= 300_000_000) return { rate: 0.38, deduction: 19_940_000 };
  if (base <= 500_000_000) return { rate: 0.40, deduction: 25_940_000 };
  if (base <= 1_000_000_000) return { rate: 0.42, deduction: 35_940_000 };
  return { rate: 0.45, deduction: 65_940_000 };
}
