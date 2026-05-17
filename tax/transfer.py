"""양도소득세 계산 (소득세법 §94~§104, 시행령 §159 등)."""
from __future__ import annotations

from datetime import date
from typing import TypedDict


class TransferResult(TypedDict):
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


# 일반 누진세율 (보유 2년 이상)
TRANSFER_BRACKETS: list[tuple[int, float, int]] = [
    (14_000_000, 0.06, 0),
    (50_000_000, 0.15, 1_260_000),
    (88_000_000, 0.24, 5_760_000),
    (150_000_000, 0.35, 15_440_000),
    (300_000_000, 0.38, 19_940_000),
    (500_000_000, 0.40, 25_940_000),
    (1_000_000_000, 0.42, 35_940_000),
    (10**18, 0.45, 65_940_000),
]


def _transfer_rate(base: int) -> tuple[float, int]:
    for upto, rate, pd in TRANSFER_BRACKETS:
        if base <= upto:
            return rate, pd
    return TRANSFER_BRACKETS[-1][1], TRANSFER_BRACKETS[-1][2]


def calc_transfer_tax(
    acq_value: int,
    sale_value: int,
    acq_date: str,
    sale_date: str,
    necessary_expense: int = 0,
    one_house_exempt: bool = False,
    resided_years: int = 0,
    surcharge_pct: float = 0.0,
) -> TransferResult:
    notes: list[str] = []
    a = date.fromisoformat(acq_date)
    s = date.fromisoformat(sale_date)
    hold_years = (s - a).days / 365.25

    gain = sale_value - acq_value - necessary_expense
    if gain <= 0:
        return {
            "tax_type": "transfer",
            "base_value": sale_value,
            "deductions": [{"name": "취득가액", "amount": acq_value},
                            {"name": "필요경비", "amount": necessary_expense}],
            "taxable": 0, "rate_pct": 0, "progressive_deduction": 0,
            "computed": 0, "reductions": [], "payable": 0,
            "notes": ["양도차익 0 또는 손실 — 납부세액 없음"],
        }

    # 1세대1주택 비과세 12억 이하
    if one_house_exempt and sale_value <= 1_200_000_000:
        return {
            "tax_type": "transfer",
            "base_value": sale_value,
            "deductions": [{"name": "1세대1주택 비과세", "amount": gain}],
            "taxable": 0, "rate_pct": 0, "progressive_deduction": 0,
            "computed": 0, "reductions": [], "payable": 0,
            "notes": ["1세대1주택 비과세 (양도가액 12억 이하)"],
        }

    taxable_gain = gain
    if one_house_exempt and sale_value > 1_200_000_000:
        ratio = (sale_value - 1_200_000_000) / sale_value
        taxable_gain = round(gain * ratio)
        notes.append(f"1세대1주택 12억 초과분만 과세: 차익×(양도가-12억)/양도가 = {taxable_gain:,}원")

    # 장기보유특별공제
    lt_deduction = 0
    if hold_years >= 3:
        if one_house_exempt:
            hold_pct = min(0.40, int(hold_years) * 0.04)
            lived_pct = min(0.40, int(resided_years) * 0.04)
            pct = min(0.80, hold_pct + lived_pct)
            lt_deduction = round(taxable_gain * pct)
            notes.append(f"1세대1주택 장특공: 보유 {int(hold_pct*100)}% + 거주 {int(lived_pct*100)}% = {int(pct*100)}%")
        else:
            pct = min(0.30, int(hold_years) * 0.02)
            lt_deduction = round(taxable_gain * pct)
            notes.append(f"일반 장특공: 보유 {int(hold_years)}년 × 2% = {int(pct*100)}%")
    after_lt = taxable_gain - lt_deduction

    basic_deduction = 2_500_000
    tax_base = max(0, after_lt - basic_deduction)

    rate, pd = _transfer_rate(tax_base)
    computed = max(0, round(tax_base * rate - pd))

    if surcharge_pct > 0:
        sc = round(computed * surcharge_pct)
        computed += sc
        notes.append(f"중과세 {int(surcharge_pct*100)}% 가산 +{sc:,}원")

    local_tax = round(computed * 0.10)
    notes.append(f"지방소득세 10% 별도 {local_tax:,}원")

    return {
        "tax_type": "transfer",
        "base_value": sale_value,
        "deductions": [
            {"name": "취득가액", "amount": acq_value},
            {"name": "필요경비", "amount": necessary_expense},
            {"name": "장기보유특별공제", "amount": lt_deduction},
            {"name": "양도소득기본공제", "amount": basic_deduction},
        ],
        "taxable": tax_base,
        "rate_pct": rate * 100,
        "progressive_deduction": pd,
        "computed": computed,
        "reductions": [],
        "payable": computed,
        "notes": notes,
    }
