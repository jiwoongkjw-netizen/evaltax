"""공동주택 평가 — 상증법 시행령 §49 ⑤ 유사매매사례 자동 검증."""
from __future__ import annotations

from datetime import date, datetime
from typing import Any

from lib.hub import HubClient


def _month_range(end_iso: str, months: int) -> list[str]:
    end = datetime.fromisoformat(end_iso[:10])
    out: list[str] = []
    y, m = end.year, end.month
    for _ in range(months):
        out.append(f"{y:04d}{m:02d}")
        m -= 1
        if m == 0:
            m = 12
            y -= 1
    return out


async def evaluate_apartment(
    hub: HubClient,
    parts_pnu: dict[str, str],   # {sigungu_cd, bjdong_cd, pnu, ...}
    dong_nm: str,
    ho_nm: str,
    eval_date: str | None = None,
    window_months_before: int = 6,
) -> dict[str, Any]:
    eval_date = eval_date or date.today().isoformat()
    months = _month_range(eval_date, window_months_before)

    # 단지 호별 + 시군구 매매 병렬
    units_task = hub.ned_apt_price_all_pages(parts_pnu["pnu"])
    trades_task = hub.molit_apt_trade_months(parts_pnu["sigungu_cd"], months)
    units, trades_by_month = await __import__("asyncio").gather(units_task, trades_task)

    target_units = [u for u in units if u.get("dongNm") == dong_nm and u.get("hoNm") == ho_nm]
    if not target_units:
        return {"method": "공시가격_미발견", "fair_value": 0, "basis_value": 0,
                "notes": [f"단지 데이터에서 {dong_nm}동 {ho_nm}호 찾지 못함"]}
    # 가장 최신 연도 공시가
    target = sorted(target_units, key=lambda x: int(x.get("stdrYear", 0)), reverse=True)[0]
    basis = int(target.get("pblntfPc", 0))
    target_area = target.get("prvuseAr", "")

    # §49 ⑤ 매칭 — 공시가격 ±5% + 면적 동일 (전용 ±5%)
    lo, hi = round(basis * 0.95), round(basis * 1.05)
    same_year_units = [u for u in units
                       if u.get("stdrYear") == target.get("stdrYear")
                       and u.get("prvuseAr") == target_area]
    match_units: set[str] = {f"{u['dongNm']}|{u['hoNm']}" for u in same_year_units
                              if lo <= int(u.get("pblntfPc", 0)) <= hi}

    # 매매사례 모음 (시군구 단위 → 같은 단지 지번 매칭)
    all_trades: list[dict] = []
    bun_int = int(parts_pnu.get("bun", "0"))
    target_jibun_prefix = str(bun_int)
    for r in trades_by_month:
        if not r.ok or not isinstance(r.data, dict):
            continue
        for x in (r.data.get("items") or []):
            jibun = (x.get("jibun") or "").replace(" ", "").strip()
            if jibun.startswith(target_jibun_prefix):
                all_trades.append(x)

    similar = [t for t in all_trades
               if t.get("excluUseAr")
               and abs(float(t["excluUseAr"]) - float(target_area)) / float(target_area) <= 0.05]

    # 유사 거래 중 §49 ⑤ 적합 매매사례 — 같은 동·층의 호가 match_units에 포함되는지
    exact: list[dict] = []
    for t in similar:
        dong = (t.get("aptDong") or "").strip()
        if not dong:
            continue
        try:
            fl = int(t.get("floor", "0"))
        except ValueError:
            continue
        fl_prefix = f"{fl:02d}"
        same_floor_hos = [u for u in same_year_units
                          if u.get("dongNm") == dong and u.get("hoNm", "").startswith(fl_prefix)]
        if any(f"{u['dongNm']}|{u['hoNm']}" in match_units for u in same_floor_hos):
            exact.append(t)

    if exact:
        amounts = [int(str(t.get("dealAmount", "0")).replace(",", "")) * 10000 for t in exact]
        avg = round(sum(amounts) / len(amounts))
        return {
            "method": "유사매매사례 §49⑤",
            "fair_value": avg,
            "basis_value": basis,
            "components": {
                "target_unit": {"dongNm": target.get("dongNm"), "hoNm": target.get("hoNm"),
                                "area": target_area, "basis_year": target.get("stdrYear")},
                "similar_trades": exact[:10],
                "match_units_count": len(match_units),
            },
            "notes": [
                f"유사매매사례 {len(exact)}건 평균",
                "공시가격 ±5%, 면적 ±5%, 동일 평가기간 충족",
            ],
        }

    # 보충적 평가 — 참고로 같은 면적 다른 층 평균 표시
    if similar:
        same_area_amounts = [int(str(t.get("dealAmount", "0")).replace(",", "")) * 10000 for t in similar]
        same_area_avg = round(sum(same_area_amounts) / len(same_area_amounts))
    else:
        same_area_avg = 0

    return {
        "method": "보충적평가(공시가격)",
        "fair_value": basis,
        "basis_value": basis,
        "components": {
            "target_unit": {"dongNm": target.get("dongNm"), "hoNm": target.get("hoNm"),
                            "area": target_area, "basis_year": target.get("stdrYear")},
            "same_area_trades_avg": same_area_avg,
            "same_area_trades_count": len(similar),
            "match_units_count": len(match_units),
        },
        "notes": [
            f"공시가격 ±5% 매매사례 평가기간({window_months_before}개월) 내 없음 → 보충적 평가",
            (f"참고: 같은 면적 다른 층 평균 {same_area_avg:,}원 — 평가심의위 시가 재산정 검토"
             if same_area_avg > 0 else ""),
        ],
    }
