// 증여세 계산 (상증법 §53~§57).

import type { TaxResult } from "../types";

export type DonorRelation =
  | "spouse"               // 배우자 6억
  | "lineal_descendant"    // 직계비속 성인 5천만
  | "lineal_descendant_minor"  // 직계비속 미성년 2천만
  | "lineal_ascendant"     // 직계존속 5천만
  | "other_relative"       // 기타 친족 1천만
  | "stranger";            // 비친족 0원

export const DEDUCTION_BY_RELATION: Record<DonorRelation, number> = {
  spouse: 600_000_000,
  lineal_descendant: 50_000_000,
  lineal_descendant_minor: 20_000_000,
  lineal_ascendant: 50_000_000,
  other_relative: 10_000_000,
  stranger: 0,
};

// 상증법 §56 누진세율 (과세표준 만원 단위가 아니라 원 단위)
export const TAX_BRACKETS: Array<{ upTo: number; rate: number; deduction: number }> = [
  { upTo: 100_000_000, rate: 0.10, deduction: 0 },
  { upTo: 500_000_000, rate: 0.20, deduction: 10_000_000 },
  { upTo: 1_000_000_000, rate: 0.30, deduction: 60_000_000 },
  { upTo: 3_000_000_000, rate: 0.40, deduction: 160_000_000 },
  { upTo: Infinity, rate: 0.50, deduction: 460_000_000 },
];

export interface DonationOptions {
  base_value: number;                  // 증여재산가액 (시가)
  relation: DonorRelation;
  /** 동일인 10년 내 합산 증여재산 — §47 ② */
  priorWithinTenYears?: number;
  /** 세대생략 30% 가산 (§57) — 조부모→손주 등 */
  generationSkip?: boolean;
  /** 신고세액공제 3% (§69) */
  applyFilingDiscount?: boolean;
}

export function calcDonationTax(opts: DonationOptions): TaxResult {
  const notes: string[] = [];
  const baseValue = opts.base_value;
  const prior = opts.priorWithinTenYears ?? 0;
  const deductionAmount = DEDUCTION_BY_RELATION[opts.relation];

  // 10년 합산 + 누진공제 차감 후 과세표준
  const accumulated = baseValue + prior;
  const taxable = Math.max(0, accumulated - deductionAmount);

  if (taxable === 0) {
    return {
      tax_type: "donation",
      base_value: baseValue,
      deductions: [{ name: `${labelOfRelation(opts.relation)} 공제`, amount: deductionAmount }],
      taxable: 0,
      rate_pct: 0,
      progressive_deduction: 0,
      computed: 0,
      reductions: [],
      payable: 0,
      notes: ["과세표준 0원 — 납부할 증여세 없음"],
    };
  }

  const bracket = TAX_BRACKETS.find((b) => taxable <= b.upTo)!;
  // 누진 합산 시 10년치를 묶어 계산 → 기납부 증여세 차감
  const totalCalcAcc = Math.max(0, accumulated - deductionAmount) * bracket.rate - bracket.deduction;
  const priorTaxable = Math.max(0, prior - deductionAmount);
  const priorBracket = TAX_BRACKETS.find((b) => priorTaxable <= b.upTo)!;
  const priorTax = priorTaxable > 0 ? priorTaxable * priorBracket.rate - priorBracket.deduction : 0;
  let computed = Math.max(0, Math.round(totalCalcAcc - priorTax));

  if (opts.generationSkip) {
    const surcharge = Math.round(computed * 0.30);
    computed += surcharge;
    notes.push(`세대생략 30% 가산 +${surcharge.toLocaleString("ko-KR")}원`);
  }

  const reductions: TaxResult["reductions"] = [];
  if (opts.applyFilingDiscount !== false) {
    const fd = Math.round(computed * 0.03);
    reductions.push({ name: "신고세액공제 3% (§69)", amount: fd });
  }
  const payable = computed - reductions.reduce((s, x) => s + x.amount, 0);

  if (prior > 0) notes.push(`10년 내 동일인 기증여 ${prior.toLocaleString("ko-KR")}원 합산`);

  return {
    tax_type: "donation",
    base_value: baseValue,
    deductions: [{ name: `${labelOfRelation(opts.relation)} 공제`, amount: deductionAmount }],
    taxable,
    rate_pct: bracket.rate * 100,
    progressive_deduction: bracket.deduction,
    computed,
    reductions,
    payable: Math.max(0, payable),
    notes,
  };
}

function labelOfRelation(r: DonorRelation): string {
  return {
    spouse: "배우자", lineal_descendant: "직계비속 성인",
    lineal_descendant_minor: "직계비속 미성년", lineal_ascendant: "직계존속",
    other_relative: "기타 친족", stranger: "비친족",
  }[r];
}
