"""api-hub 클라이언트 (Python 표준 패턴) — TS 정본 src.bak.workers/src/lib/hub.ts의 Python 포팅.

사용:
    async with HubClient(base, token) as hub:
        r = await hub.get("/v1/vworld/address", {"service":"address","request":"getcoord","address":"...","type":"ROAD"})
        all = await hub.parallel(
            bldreg=hub.bldreg_title(parts),
            trades=hub.molit_apt_trade_months("41220", ["202509","202510"]),
        )
"""
from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass
from typing import Any, Awaitable

import httpx


@dataclass
class HubResponse:
    ok: bool
    data: Any = None
    error: str | None = None
    status: int = 0


class HubClient:
    def __init__(self, base: str, token: str, timeout: float = 30.0):
        self.base = base.rstrip("/")
        self.token = token
        self._client = httpx.AsyncClient(
            base_url=self.base,
            headers={"authorization": f"Bearer {token}"},
            timeout=timeout,
        )

    async def __aenter__(self) -> "HubClient":
        return self

    async def __aexit__(self, *args) -> None:
        await self._client.aclose()

    async def close(self) -> None:
        await self._client.aclose()

    # ── 저수준 ─────────────────────────────────────────────────────────
    async def get(self, path: str, params: dict[str, Any] | None = None) -> HubResponse:
        return await self._do("GET", path, params=params)

    async def post(self, path: str, body: Any = None) -> HubResponse:
        return await self._do("POST", path, json=body)

    async def _do(self, method: str, path: str, **kw) -> HubResponse:
        try:
            r = await self._client.request(method, path, **kw)
            status = r.status_code
            ct = r.headers.get("content-type", "")
            if "application/json" not in ct:
                text = r.text
                return HubResponse(ok=r.is_success, status=status,
                                   error=None if r.is_success else text[:500],
                                   data=text)
            j = r.json()
            if isinstance(j, dict) and "ok" in j:
                return HubResponse(ok=bool(j.get("ok")), status=status,
                                   data=j.get("data"), error=j.get("error"))
            return HubResponse(ok=r.is_success, status=status, data=j)
        except Exception as e:
            return HubResponse(ok=False, status=0, error=str(e))

    # ── 병렬 실행 ──────────────────────────────────────────────────────
    @staticmethod
    async def parallel(**tasks: Awaitable[Any]) -> dict[str, Any]:
        """키 보존 병렬 실행. asyncio.gather wrapper."""
        keys = list(tasks.keys())
        results = await asyncio.gather(*(tasks[k] for k in keys))
        return dict(zip(keys, results))

    # ── V World 지오코더 ──────────────────────────────────────────────
    async def geocode_road(self, address: str) -> HubResponse:
        return await self.get("/v1/vworld/address", {
            "service": "address", "request": "getcoord", "address": address, "type": "ROAD",
        })

    async def geocode_parcel(self, address: str) -> HubResponse:
        return await self.get("/v1/vworld/address", {
            "service": "address", "request": "getcoord", "address": address, "type": "PARCEL",
        })

    async def reverse_geocode(self, x: float, y: float) -> HubResponse:
        return await self.get("/v1/vworld/address", {
            "service": "address", "request": "getaddress",
            "point": f"{x},{y}", "type": "PARCEL",
        })

    async def wfs_parcel(self, bbox: str) -> HubResponse:
        return await self.get("/v1/vworld/data", {
            "service": "data", "request": "GetFeature", "data": "LP_PA_CBND_BUBUN",
            "geomFilter": f"BOX({bbox})", "size": 20, "geometry": "false", "attribute": "true",
        })

    # ── 통합·건축물 ──────────────────────────────────────────────────
    async def dossier(self, *, q: str | None = None, pnu: str | None = None, include: str | None = None) -> HubResponse:
        params: dict[str, Any] = {}
        if q: params["q"] = q
        if pnu: params["pnu"] = pnu
        if include: params["include"] = include
        return await self.get("/v1/addr/dossier", params)

    async def bldreg_title(self, parts: dict[str, str], num_of_rows: int = 100) -> HubResponse:
        return await self.get("/v1/bldreg/title", {**parts, "numOfRows": num_of_rows})

    async def bldreg_recap(self, parts: dict[str, str]) -> HubResponse:
        return await self.get("/v1/bldreg/recap", {**parts, "numOfRows": 50})

    # ── MOLIT 실거래 ─────────────────────────────────────────────────
    async def molit_apt_trade(self, lawd_cd: str, deal_ymd: str, num_of_rows: int = 2000) -> HubResponse:
        return await self.get("/v1/molit/apt-trade", {
            "lawd_cd": lawd_cd, "deal_ymd": deal_ymd, "num_of_rows": num_of_rows,
        })

    async def molit_apt_trade_months(self, lawd_cd: str, months: list[str]) -> list[HubResponse]:
        return await asyncio.gather(*(self.molit_apt_trade(lawd_cd, m) for m in months))

    async def molit_land_trade(self, lawd_cd: str, deal_ymd: str, num_of_rows: int = 2000) -> HubResponse:
        return await self.get("/v1/molit/land-trade", {
            "lawd_cd": lawd_cd, "deal_ymd": deal_ymd, "num_of_rows": num_of_rows,
        })

    # ── V World NED ──────────────────────────────────────────────────
    async def ned_land_price(self, pnu: str) -> HubResponse:
        return await self.get("/v1/vworld/ned/getIndvdLandPriceAttr", {
            "pnu": pnu, "format": "json", "numOfRows": 100,
        })

    async def ned_land_chars(self, pnu: str) -> HubResponse:
        return await self.get("/v1/vworld/ned/getLandCharacteristics", {
            "pnu": pnu, "format": "json", "numOfRows": 100,
        })

    async def ned_land_use(self, pnu: str) -> HubResponse:
        return await self.get("/v1/vworld/ned/getLandUseAttr", {
            "pnu": pnu, "format": "json", "numOfRows": 100,
        })

    async def ned_apt_price_all_pages(self, pnu: str, per_page: int = 1000, max_pages: int = 10) -> list[dict]:
        """공동주택 단지 호별 공시가격 전체 페이징."""
        out: list[dict] = []
        for pg in range(1, max_pages + 1):
            r = await self.get("/v1/vworld/ned/getApartHousingPriceAttr", {
                "pnu": pnu, "format": "json", "numOfRows": per_page, "pageNo": pg,
            })
            if not r.ok or not isinstance(r.data, dict):
                break
            items = r.data.get("apartHousingPrices", {}).get("field", []) if r.data else []
            if not items:
                break
            out.extend(items)
            if len(items) < per_page:
                break
        return out

    async def ned_house_price(self, pnu: str) -> HubResponse:
        return await self.get("/v1/vworld/ned/getIndvdHousingPriceAttr", {
            "pnu": pnu, "format": "json", "numOfRows": 100,
        })

    async def ned_region_price_change(self, req_ld_code: str, stdr_year: str, stdr_mt: str,
                                       scope_div: str = "A") -> HubResponse:
        return await self.get("/v1/vworld/ned/getByRegion", {
            "reqLdCode": req_ld_code, "stdrYear": stdr_year, "stdrMt": stdr_mt,
            "scopeDiv": scope_div, "format": "json", "numOfRows": 100, "pageNo": 1,
        })

    # ── odcloud ──────────────────────────────────────────────────────
    async def odcloud_stdland(self, year: int, cond: dict[str, str] | None = None,
                              per_page: int = 100) -> HubResponse:
        q: dict[str, Any] = {"year": year, "perPage": per_page}
        if cond:
            for k, v in cond.items():
                q[f"cond[{k}]"] = v
        return await self.get("/v1/odcloud/stdland", q)

    # ── 법제처 ───────────────────────────────────────────────────────
    async def law_search(self, target: str, query: str, display: int = 20, **opts) -> HubResponse:
        return await self.get("/v1/law/search", {"target": target, "query": query, "display": display, **opts})

    async def law_service(self, target: str, **opts) -> HubResponse:
        return await self.get("/v1/law/service", {"target": target, **opts})
