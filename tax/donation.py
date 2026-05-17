"""증여세 계산 (상증법 §53~§57)."""
from __future__ import annotations

from typing import Literal, TypedDict

DonorRelation = Literal[
    "spouse", "lineal_descendant", "lineal_descendant_minor",
    "lineal_ascendant", "other_relative", "stranger",
]

DEDUCTION_BY_RELATION: dict[str, int] = {
    "spouse": 600_000_000,
    "lineal_descendant": 50_000_000,
    "lineal_descendant_minor": 20_000_000,
    "lineal_ascendant": 50_000_000,
    "other_relative": 10_000_000,
    "stranger": 0,
}

RELATION_LABEL: dict[str, str] = {
    "spouse": "배우자",
    "lineal_descendant": "직계비속 성인",
    "lineal_descendant_minor": "직계비속 미성년",
    "lineal_ascendant": "직계존속",
    "other_relative": "기타 친족",
    "stranger": "비친족",
}

# (과세표준 상한, 세율, 누진공제)
TAX_BRACKETS: list[tuple[int, float, int]] = [
    (100_000_000, 0.10, 0),
    (500_000_000, 0.20, 10_000_000),
    (1_000_000_000, 0.30, 60_000_000),
    (3_000_000_000, 0.40, 160_000_000),
    (10**18, 0.50, 460_000_000),
]


class DonationResult(TypedDict):
    tax_type: str
    base_value: int
    deductions: list[dict]
    taxable: int
    rate_pct: float
    progressive_deduction: int
    computed: int
    reductions: list[dict]
    payable: int
    notes: list[str]


def _bracket_for(taxable: int) -> tuple[float, int]:
    for upto, rate, pd in TAX_BRACKETS:
        if taxable <= upto:
            return rate, pd
    return TAX_BRACKETS[-1][1], TAX_BRACKETS[-1][2]


def calc_donation_tax(
    base_value: int,
    relation: DonorRelation,
    prior_within_ten_years: int = 0,
    generation_skip: bool = False,
    apply_filing_discount: bool = True,
) -> DonationResult:
    notes: list[str] = []
    deduction_amount = DEDUCTION_BY_RELATION[relation]
    accumulated = base_value + prior_within_ten_years
    taxable = max(0, accumulated - deduction_amount)

    if taxable == 0:
        return {
            "tax_type": "donation",
            "base_value": base_value,
            "deductions": [{"name": f"{RELATION_LABEL[relation]} 공제", "amount": deduction_amount}],
            "taxable": 0,
            "rate_pct": 0,
            "progressive_deduction": 0,
            "computed": 0,
            "reductions": [],
            "payable": 0,
            "notes": ["과세표준 0원 — 납부할 증여세 없음"],
        }

    rate, pd = _bracket_for(taxable)
    # 10년 합산 누진 → 기납부분 차감
    total_calc_acc = max(0, accumulated - deduction_amount) * rate - pd
    prior_taxable = max(0, prior_within_ten_years - deduction_amount)
    if prior_taxable > 0:
        prate, ppd = _bracket_for(prior_taxable)
        prior_tax = prior_taxable * prate - ppd
    else:
        prior_tax = 0
    computed = max(0, round(total_calc_acc - prior_tax))

    if generation_skip:
        surcharge = round(computed * 0.30)
        computed += surcharge
        notes.append(f"세대생략 30% 가산 +{surcharge:,}원")

    reductions: list[dict] = []
    if apply_filing_discount:
        fd = round(computed * 0.03)
        reductions.append({"name": "신고세액공제 3% (§69)", "amount": fd})

    payable = max(0, computed - sum(r["amount"] for r in reductions))
    if prior_within_ten_years > 0:
        notes.append(f"10년 내 동일인 기증여 {prior_within_ten_years:,}원 합산")

    return {
        "tax_type": "donation",
        "base_value": base_value,
        "deductions": [{"name": f"{RELATION_LABEL[relation]} 공제", "amount": deduction_amount}],
        "taxable": taxable,
        "rate_pct": rate * 100,
        "progressive_deduction": pd,
        "computed": computed,
        "reductions": reductions,
        "payable": payable,
        "notes": notes,
    }
