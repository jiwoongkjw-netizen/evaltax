"""주소 정규화 + PNU 산출 — TS 정본 src.bak.workers/src/lib/address.ts의 Python 포팅."""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass

from .hub import HubClient

PNU_RE = re.compile(r"^\d{19}$")


@dataclass
class AddressResolved:
    source: str               # "road" | "parcel" | "pnu"
    pnu: str
    sigungu_cd: str
    bjdong_cd: str
    plat_gb_cd: str           # "0" 대지 / "1" 산
    bun: str                  # 4자리
    ji: str                   # 4자리
    road_addr: str | None = None
    jibun_addr: str | None = None
    point_x: float | None = None
    point_y: float | None = None
    refined_text: str | None = None

    def to_dict(self) -> dict:
        return asdict(self)

    @property
    def parts(self) -> dict[str, str]:
        return {
            "sigungu_cd": self.sigungu_cd,
            "bjdong_cd": self.bjdong_cd,
            "plat_gb_cd": self.plat_gb_cd,
            "bun": self.bun,
            "ji": self.ji,
        }


def _pnu_to_resolved(pnu: str, source: str) -> AddressResolved:
    return AddressResolved(
        source=source, pnu=pnu,
        sigungu_cd=pnu[:5], bjdong_cd=pnu[5:10], plat_gb_cd=pnu[10],
        bun=pnu[11:15], ji=pnu[15:19],
    )


async def resolve_address(hub: HubClient, q: str) -> AddressResolved | None:
    q = (q or "").strip()
    q = re.sub(r"\s+", " ", q)
    if not q:
        return None

    # PNU 직접
    if PNU_RE.match(q):
        return _pnu_to_resolved(q, "pnu")

    # 도로명/지번 우선순위
    is_road = bool(re.search(r"(?:로|길)\s*\d+", q))
    order = ["road", "parcel"] if is_road else ["parcel", "road"]

    for kind in order:
        r = await (hub.geocode_road(q) if kind == "road" else hub.geocode_parcel(q))
        if not r.ok or not isinstance(r.data, dict):
            continue
        resp = r.data.get("response") or {}
        if resp.get("status") != "OK":
            continue
        pt = (resp.get("result") or {}).get("point") or {}
        try:
            px = float(pt.get("x"))
            py = float(pt.get("y"))
        except (TypeError, ValueError):
            continue

        # reverse + WFS로 PNU 정확화
        rev = await hub.reverse_geocode(px, py)
        rev_res = ((rev.data or {}).get("response") or {}).get("result") or []
        first = rev_res[0] if rev_res else {}
        structure = first.get("structure") or {}
        ld_code = structure.get("level4LC", "")
        level5 = structure.get("level5", "")

        pnu: str | None = None
        if ld_code and len(ld_code) == 10:
            m = re.search(r"(\d+)(?:-(\d+))?", level5)
            bun = (m.group(1) if m else "0").rjust(4, "0")
            ji = (m.group(2) if (m and m.group(2)) else "0").rjust(4, "0")
            plat = "1" if re.match(r"^\s*산", level5) else "0"
            pnu = f"{ld_code}{plat}{bun}{ji}"
            # 11번째 자리 "1" 패턴도 시도 (실제로 부번 있는 필지는 plat_gb=1로 등록되는 경우)
            # WFS로 검증

        # WFS 보강
        bbox = f"{px-0.0005},{py-0.0005},{px+0.0005},{py+0.0005}"
        wfs = await hub.wfs_parcel(bbox)
        feats = (((wfs.data or {}).get("response") or {}).get("result") or {}).get("featureCollection", {}).get("features", [])
        if feats and isinstance(feats, list):
            # 같은 jibun 매칭 우선
            target_jibun = ""
            if pnu and len(pnu) == 19:
                bun_int = int(pnu[11:15])
                ji_int = int(pnu[15:19])
                target_jibun = f"{bun_int}-{ji_int}" if ji_int else str(bun_int)
            best = None
            for f in feats:
                props = f.get("properties", {})
                addr = props.get("addr", "")
                jibun_field = props.get("jibun", "").strip()
                if target_jibun and (target_jibun in jibun_field or jibun_field.startswith(target_jibun + " ")):
                    best = props
                    break
            if not best:
                best = feats[0].get("properties")
            if best and PNU_RE.match(best.get("pnu", "")):
                pnu = best["pnu"]

        if pnu and PNU_RE.match(pnu):
            return AddressResolved(
                source=kind, pnu=pnu,
                sigungu_cd=pnu[:5], bjdong_cd=pnu[5:10], plat_gb_cd=pnu[10],
                bun=pnu[11:15], ji=pnu[15:19],
                road_addr=resp.get("refined", {}).get("text") if kind == "road" else None,
                jibun_addr=(resp.get("refined", {}).get("text") if kind == "parcel" else first.get("text")),
                point_x=px, point_y=py,
                refined_text=resp.get("refined", {}).get("text"),
            )
    return None
