"""자산유형 자동 판별 — bldreg.recap → bldreg.title 순으로 1~2번 호출."""
from __future__ import annotations

import re

from .hub import HubClient


async def classify_asset(hub: HubClient, parts: dict[str, str]) -> dict:
    """parts: {sigungu_cd, bjdong_cd, plat_gb_cd, bun, ji}.
       반환: {asset_type, evidence}.
       asset_type ∈ apartment | officetel | land_building | land | unknown."""
    recap = await hub.bldreg_recap(parts)
    recap_items = []
    if recap.ok and isinstance(recap.data, dict):
        recap_items = recap.data.get("items", []) or []

    if recap_items:
        r = recap_items[0]
        purpose = (r.get("mainPurpsCdNm") or "").strip()
        if re.search(r"공동주택|아파트|연립|다세대", purpose):
            return {"asset_type": "apartment", "evidence": {"source": "recap", "purpose": purpose, "recap": r}}
        if "오피스텔" in purpose:
            return {"asset_type": "officetel", "evidence": {"source": "recap", "purpose": purpose, "recap": r}}

    title = await hub.bldreg_title(parts)
    title_items = []
    if title.ok and isinstance(title.data, dict):
        title_items = title.data.get("items", []) or []

    if title_items:
        t = title_items[0]
        purpose = (t.get("mainPurpsCdNm") or "").strip()
        has_multi_dong = len(title_items) > 1 and all(x.get("dongNm") for x in title_items)
        if has_multi_dong and re.search(r"공동주택|아파트|연립|다세대", purpose):
            return {"asset_type": "apartment",
                    "evidence": {"source": "title_multi_dong", "purpose": purpose, "count": len(title_items)}}
        return {"asset_type": "land_building",
                "evidence": {"source": "title", "purpose": purpose, "count": len(title_items), "first": t}}

    return {"asset_type": "land", "evidence": {"source": "no_bldreg"}}
