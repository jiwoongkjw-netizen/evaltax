"""토지+건물 평가 — 토지: 공시지가×면적, 건물: 국세청 기준시가 표준 산식."""
from __future__ import annotations

import asyncio
from typing import Any

from lib.hub import HubClient


# 연도별 국세청 신축가격기준액 (원/㎡, Ⅰ그룹 RC조 기준)
# 출처: 국세청 "건물 기준시가 계산방법 고시" — 매년 12월~1월 갱신
BUILDING_STD_BY_YEAR: dict[int, int] = {
    2020: 700_000, 2021: 720_000, 2022: 770_000,
    2023: 800_000, 2024: 830_000, 2025: 860_000,
}

STRUCT_INDEX: dict[str, float] = {
    "철근콘크리트구조": 1.00, "철근콘크리트조": 1.00,
    "철골철근콘크리트구조": 1.10, "철골조": 1.00,
    "벽돌조": 0.85, "블록조": 0.75, "목조": 0.70,
}

PURPOSE_INDEX: dict[str, float] = {
    "단독주택": 0.80, "다가구주택": 0.80, "공동주택": 0.90,
    "근린생활시설": 0.80, "창고시설": 0.60, "공장": 0.60,
    "사무실": 0.95, "판매시설": 1.00, "숙박시설": 1.00,
}


def location_index(pblntf_pclnd: int) -> float:
    if pblntf_pclnd < 10_000: return 0.50
    if pblntf_pclnd < 30_000: return 0.60
    if pblntf_pclnd < 50_000: return 0.70
    if pblntf_pclnd < 100_000: return 0.85
    if pblntf_pclnd < 300_000: return 1.00
    if pblntf_pclnd < 1_000_000: return 1.15
    if pblntf_pclnd < 3_000_000: return 1.30
    return 1.50


def residual_rate(used_years: int) -> float:
    """Ⅰ그룹 RC조 50년 기준 잔가율 (다른 그룹은 추후 보강)."""
    if used_years <= 0: return 1.00
    if used_years >= 50: return 0.10
    return max(0.10, 1.00 - (used_years / 50) * 0.90)


async def evaluate_land_building(
    hub: HubClient,
    parts_pnu: dict[str, str],  # {sigungu_cd, bjdong_cd, plat_gb_cd, bun, ji, pnu}
    eval_year: int,
) -> dict[str, Any]:
    pnu = parts_pnu["pnu"]
    parts = {k: parts_pnu[k] for k in ("sigungu_cd", "bjdong_cd", "plat_gb_cd", "bun", "ji")}

    land_price_task = hub.ned_land_price(pnu)
    land_chars_task = hub.ned_land_chars(pnu)
    bldreg_task = hub.bldreg_title(parts)
    land_price, land_chars, bldreg = await asyncio.gather(land_price_task, land_chars_task, bldreg_task)

    lp_items = (land_price.data or {}).get("indvdLandPrices", {}).get("field", []) if land_price.ok else []
    lc_items = (land_chars.data or {}).get("landCharacteristicss", {}).get("field", []) if land_chars.ok else []
    bld_items = (bldreg.data or {}).get("items", []) if bldreg.ok else []

    # 평가년도 우선, 없으면 최신
    lp = next((x for x in lp_items if str(x.get("stdrYear")) == str(eval_year)), None) \
         or (sorted(lp_items, key=lambda x: int(x.get("stdrYear", 0)), reverse=True)[0] if lp_items else None)
    lc = next((x for x in lc_items if str(x.get("stdrYear")) == str(eval_year)), None) \
         or (sorted(lc_items, key=lambda x: int(x.get("stdrYear", 0)), reverse=True)[0] if lc_items else None)

    land_unit = int(lp.get("pblntfPclnd", 0)) if lp else 0
    land_area = float(lc.get("lndpclAr", 0)) if lc else 0.0
    land_value = round(land_unit * land_area)

    std_price = BUILDING_STD_BY_YEAR.get(eval_year, BUILDING_STD_BY_YEAR[max(BUILDING_STD_BY_YEAR.keys())])
    loc_idx = location_index(land_unit)

    building_total = 0
    building_detail: list[dict] = []
    for b in bld_items:
        struct = STRUCT_INDEX.get((b.get("strctCdNm") or "").strip(), 1.00)
        purpose = PURPOSE_INDEX.get((b.get("mainPurpsCdNm") or "").strip(), 0.80)
        try:
            built_year = int((b.get("useAprDay") or "0000")[:4])
        except ValueError:
            built_year = 0
        used = max(0, eval_year - built_year) if built_year else 0
        resid = residual_rate(used)
        unit_price = round(std_price * struct * purpose * loc_idx * resid)
        area = float(b.get("totArea", 0) or 0)
        value = round(unit_price * area)
        building_total += value
        building_detail.append({
            "dongNm": b.get("dongNm"), "purpose": b.get("mainPurpsCdNm"), "struct": b.get("strctCdNm"),
            "area": area, "builtYear": built_year, "usedYears": used,
            "stdPrice": std_price, "structIdx": struct, "purposeIdx": purpose,
            "locIdx": loc_idx, "residualRate": resid,
            "unitPrice": unit_price, "value": value,
        })

    total = land_value + building_total
    return {
        "method": "공시지가×면적 + 국세청 건물기준시가",
        "fair_value": total,
        "basis_value": total,
        "components": {
            "land": {"unitPrice": land_unit, "area": land_area, "value": land_value, "chars": lc},
            "building": {"items": building_detail, "total": building_total,
                          "stdPriceYear": eval_year, "stdPrice": std_price},
        },
    }
