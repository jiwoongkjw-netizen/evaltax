"""FastAPI 서버 — localhost:5577 로컬 HTTP. EXE 안에서 uvicorn으로 구동."""
from __future__ import annotations

import asyncio
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from lib import config
from lib.address import resolve_address
from lib.classifier import classify_asset
from lib.hub import HubClient
from evaluators.apartment import evaluate_apartment
from evaluators.land_building import evaluate_land_building
from tax.donation import calc_donation_tax, DonorRelation
from tax.transfer import calc_transfer_tax

app = FastAPI(title="evaltax", version="0.2.0")

UI_DIR = config.resource_path("ui")
if UI_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(UI_DIR)), name="static")


@app.get("/")
async def root():
    idx = UI_DIR / "index.html"
    if idx.exists():
        return FileResponse(str(idx))
    return {"ok": True, "msg": "ui not bundled"}


@app.get("/health")
async def health():
    return {"ok": True, "ts": datetime.now().isoformat(timespec="seconds")}


async def _hub() -> HubClient:
    token = config.load_token()
    if not token:
        raise HTTPException(status_code=401, detail="HUB_TOKEN 미설정 — 트레이의 '토큰 설정'에서 등록")
    cfg = config.load_config()
    return HubClient(cfg.get("hub_base", config.HUB_BASE_DEFAULT), token)


@app.get("/v1/eval/resolve")
async def eval_resolve(q: str):
    async with await _hub() as hub:
        resolved = await resolve_address(hub, q)
    if not resolved:
        raise HTTPException(status_code=404, detail="주소 인식 실패")
    return {"ok": True, "data": resolved.to_dict()}


@app.get("/v1/eval/classify")
async def eval_classify(q: str):
    async with await _hub() as hub:
        resolved = await resolve_address(hub, q)
        if not resolved:
            raise HTTPException(status_code=404, detail="주소 인식 실패")
        cls = await classify_asset(hub, resolved.parts)
    return {"ok": True, "data": {"resolved": resolved.to_dict(), **cls}}


class AptInput(BaseModel):
    dongNm: str
    hoNm: str


class EvalRunInput(BaseModel):
    q: str
    asset_type: str | None = None
    apt: AptInput | None = None
    evalDate: str | None = None


@app.post("/v1/eval/run")
async def eval_run(body: EvalRunInput):
    async with await _hub() as hub:
        resolved = await resolve_address(hub, body.q)
        if not resolved:
            raise HTTPException(status_code=404, detail="주소 인식 실패")

        if body.asset_type:
            cls = {"asset_type": body.asset_type, "evidence": {"source": "user"}}
        else:
            cls = await classify_asset(hub, resolved.parts)

        eval_year = (
            int(body.evalDate[:4]) if body.evalDate
            else datetime.now().year
        )

        atype = cls["asset_type"]
        if atype == "apartment":
            if not (body.apt and body.apt.dongNm and body.apt.hoNm):
                raise HTTPException(status_code=400, detail="공동주택은 dongNm + hoNm 필요")
            parts_pnu = {**resolved.parts, "pnu": resolved.pnu}
            valuation = await evaluate_apartment(
                hub, parts_pnu,
                dong_nm=body.apt.dongNm, ho_nm=body.apt.hoNm,
                eval_date=body.evalDate or datetime.now().date().isoformat(),
            )
        elif atype in ("land_building", "land"):
            parts_pnu = {**resolved.parts, "pnu": resolved.pnu}
            valuation = await evaluate_land_building(hub, parts_pnu, eval_year=eval_year)
        else:
            raise HTTPException(status_code=501, detail=f"자산유형 미지원: {atype}")

    return {"ok": True, "data": {
        "resolved": resolved.to_dict(),
        "classification": cls,
        "valuation": valuation,
    }}


class DonationInput(BaseModel):
    base_value: int
    relation: Literal["spouse","lineal_descendant","lineal_descendant_minor","lineal_ascendant","other_relative","stranger"]
    prior_within_ten_years: int = 0
    generation_skip: bool = False
    apply_filing_discount: bool = True


@app.post("/v1/tax/donation")
async def tax_donation(body: DonationInput):
    r = calc_donation_tax(
        base_value=body.base_value,
        relation=body.relation,  # type: ignore[arg-type]
        prior_within_ten_years=body.prior_within_ten_years,
        generation_skip=body.generation_skip,
        apply_filing_discount=body.apply_filing_discount,
    )
    return {"ok": True, "data": r}


class TransferInput(BaseModel):
    acq_value: int
    sale_value: int
    acq_date: str
    sale_date: str
    necessary_expense: int = 0
    one_house_exempt: bool = False
    resided_years: int = 0
    surcharge_pct: float = 0.0


@app.post("/v1/tax/transfer")
async def tax_transfer(body: TransferInput):
    r = calc_transfer_tax(
        acq_value=body.acq_value, sale_value=body.sale_value,
        acq_date=body.acq_date, sale_date=body.sale_date,
        necessary_expense=body.necessary_expense,
        one_house_exempt=body.one_house_exempt,
        resided_years=body.resided_years,
        surcharge_pct=body.surcharge_pct,
    )
    return {"ok": True, "data": r}
