// api-hub 클라이언트 — 모든 외부 API의 단일 진입점.
//
// 사용 예:
//   const hub = new HubClient(env);
//   const r = await hub.get("/v1/vworld/address", { service: "address", request: "getcoord", address: "...", type: "ROAD" });
//   const all = await hub.parallel({
//     bldreg: hub.get("/v1/bldreg/title", { ... }),
//     trades: hub.molitAptTradeMonths("41220", ["202509","202510",...]),
//   });
//
// 이 파일은 **재사용 표준** — 새 프로젝트가 api-hub를 클라이언트로 쓸 때 그대로 복사.
// `Env`만 프로젝트의 인터페이스로 바꾸면 됨 (HUB_BASE + HUB_TOKEN 필요).

export interface HubEnv {
  HUB_BASE: string;
  HUB_TOKEN: string;
  DB?: D1Database;   // 호출 로깅용 (optional)
}

export interface HubResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  status: number;
}

export class HubClient {
  constructor(private readonly env: HubEnv) {}

  private get base() { return this.env.HUB_BASE.replace(/\/$/, ""); }

  // ── 저수준 GET / POST ────────────────────────────────────────────────
  async get<T = unknown>(path: string, params?: Record<string, string | number | undefined>): Promise<HubResponse<T>> {
    const url = new URL(this.base + path);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v === undefined || v === null) continue;
        url.searchParams.set(k, String(v));
      }
    }
    return this.fetch<T>(url.toString(), { method: "GET" });
  }

  async post<T = unknown>(path: string, body?: unknown): Promise<HubResponse<T>> {
    return this.fetch<T>(this.base + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  private async fetch<T>(url: string, init: RequestInit): Promise<HubResponse<T>> {
    const t0 = Date.now();
    let status = 0;
    let errMsg: string | undefined;
    try {
      const r = await fetch(url, {
        ...init,
        headers: {
          ...init.headers,
          authorization: `Bearer ${this.env.HUB_TOKEN}`,
        },
      });
      status = r.status;
      const ct = r.headers.get("content-type") ?? "";
      if (!ct.includes("application/json")) {
        const text = await r.text();
        return { ok: r.ok, status, error: r.ok ? undefined : text.slice(0, 500), data: text as unknown as T };
      }
      const j = await r.json<{ ok?: boolean; data?: T; error?: string } | T>();
      // api-hub는 보통 {ok,data} 래퍼 — 일부 패스스루는 raw
      if (j && typeof j === "object" && "ok" in j) {
        const w = j as { ok: boolean; data?: T; error?: string };
        if (!w.ok) errMsg = w.error;
        return { ok: w.ok, status, data: w.data, error: w.error };
      }
      return { ok: r.ok, status, data: j as T };
    } catch (e) {
      errMsg = (e as Error).message;
      return { ok: false, status: 0, error: errMsg };
    } finally {
      this.logCall(url, status, Date.now() - t0, errMsg);
    }
  }

  private async logCall(url: string, status: number, durationMs: number, error?: string) {
    if (!this.env.DB) return;
    try {
      const ep = new URL(url).pathname;
      await this.env.DB.prepare(
        `INSERT INTO hub_call_log (ts, endpoint, status, duration_ms, error) VALUES (?, ?, ?, ?, ?)`
      ).bind(Math.floor(Date.now() / 1000), ep, status || null, durationMs, error ?? null).run();
    } catch { /* 로깅 실패 무시 */ }
  }

  // ── 병렬 실행 헬퍼 ───────────────────────────────────────────────────
  /** 객체 형태의 promise 묶음을 Promise.all로 실행. 키 보존. */
  async parallel<T extends Record<string, Promise<unknown>>>(tasks: T): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
    const keys = Object.keys(tasks) as (keyof T)[];
    const results = await Promise.all(keys.map((k) => tasks[k]));
    const out: Record<string, unknown> = {};
    keys.forEach((k, i) => { out[k as string] = results[i]; });
    return out as { [K in keyof T]: Awaited<T[K]> };
  }

  // ── 자주 쓰는 도메인 헬퍼 ────────────────────────────────────────────

  /** V World 지오코더 — 도로명. status=OK인 결과만 반환 (실패 시 null). */
  async geocodeRoad(address: string) {
    const r = await this.get<VWorldGeocodeRes>("/v1/vworld/address", {
      service: "address", request: "getcoord", address, type: "ROAD",
    });
    return (r.data as unknown as VWorldGeocodeRes | undefined)?.response?.status === "OK"
      ? r.data as unknown as VWorldGeocodeRes
      : null;
  }

  /** V World 지오코더 — 지번. */
  async geocodeParcel(address: string) {
    const r = await this.get<VWorldGeocodeRes>("/v1/vworld/address", {
      service: "address", request: "getcoord", address, type: "PARCEL",
    });
    return (r.data as unknown as VWorldGeocodeRes | undefined)?.response?.status === "OK"
      ? r.data as unknown as VWorldGeocodeRes
      : null;
  }

  /** V World reverse geocoding — 좌표 → 지번주소(PARCEL) */
  async reverseGeocode(x: number, y: number) {
    return this.get<VWorldReverseRes>("/v1/vworld/address", {
      service: "address", request: "getaddress",
      point: `${x},${y}`, type: "PARCEL",
    });
  }

  /** WFS 지적도 (PNU 정확 추출) */
  async wfsParcel(bbox: string) {
    return this.get<VWorldWfsRes>("/v1/vworld/data", {
      service: "data", request: "GetFeature", data: "LP_PA_CBND_BUBUN",
      geomFilter: `BOX(${bbox})`, size: 20, geometry: "false", attribute: "true",
    });
  }

  /** 통합 dossier (juso+bldreg+molit+price) — addressResolver가 먼저 PNU 잡고 호출 */
  async dossier(opts: { q?: string; pnu?: string; include?: string }) {
    return this.get<DossierRes>("/v1/addr/dossier", opts as Record<string, string>);
  }

  /** 건축물대장 표제부 — 전동 배열 (페이징 1만건까지) */
  async bldregTitle(parts: { sigungu_cd: string; bjdong_cd: string; plat_gb_cd?: "0" | "1"; bun: string; ji: string; numOfRows?: number }) {
    return this.get("/v1/bldreg/title", { numOfRows: 100, ...parts });
  }

  /** 건축물대장 총괄표제부 */
  async bldregRecap(parts: { sigungu_cd: string; bjdong_cd: string; plat_gb_cd?: "0" | "1"; bun: string; ji: string }) {
    return this.get("/v1/bldreg/recap", { numOfRows: 50, ...parts });
  }

  /** MOLIT 아파트 매매 (1개월) */
  async molitAptTrade(lawd_cd: string, deal_ymd: string, numOfRows = 2000) {
    return this.get("/v1/molit/apt-trade", { lawd_cd, deal_ymd, num_of_rows: numOfRows });
  }

  /** MOLIT 아파트 매매 — 여러 달 병렬 */
  async molitAptTradeMonths(lawd_cd: string, months: string[]) {
    return Promise.all(months.map((m) => this.molitAptTrade(lawd_cd, m)));
  }

  /** MOLIT 토지 매매 */
  async molitLandTrade(lawd_cd: string, deal_ymd: string, numOfRows = 2000) {
    return this.get("/v1/molit/land-trade", { lawd_cd, deal_ymd, num_of_rows: numOfRows });
  }

  /** V World NED — 개별공시지가 (필지 전 연도) */
  async nedLandPrice(pnu: string) {
    return this.get("/v1/vworld/ned/getIndvdLandPriceAttr", { pnu, format: "json", numOfRows: 100 });
  }

  /** V World NED — 토지특성 */
  async nedLandChars(pnu: string) {
    return this.get("/v1/vworld/ned/getLandCharacteristics", { pnu, format: "json", numOfRows: 100 });
  }

  /** V World NED — 토지이용계획 */
  async nedLandUse(pnu: string) {
    return this.get("/v1/vworld/ned/getLandUseAttr", { pnu, format: "json", numOfRows: 100 });
  }

  /** V World NED — 공동주택 호별 공시가격 (단지 전체, 페이징) */
  async nedAptPriceAllPages(pnu: string, perPage = 1000, maxPages = 10) {
    const pages: unknown[] = [];
    for (let pg = 1; pg <= maxPages; pg++) {
      const r = await this.get<{ apartHousingPrices?: { field?: unknown[] } }>("/v1/vworld/ned/getApartHousingPriceAttr", {
        pnu, format: "json", numOfRows: perPage, pageNo: pg,
      });
      const items = (r.data as { apartHousingPrices?: { field?: unknown[] } } | undefined)?.apartHousingPrices?.field ?? [];
      if (items.length === 0) break;
      pages.push(...items);
      if (items.length < perPage) break;
    }
    return pages;
  }

  /** 개별주택가격 */
  async nedHousePrice(pnu: string) {
    return this.get("/v1/vworld/ned/getIndvdHousingPriceAttr", { pnu, format: "json", numOfRows: 100 });
  }

  /** 지가변동률 (시점수정용) */
  async nedRegionPriceChange(opts: { reqLdCode: string; stdrYear: string; stdrMt: string; scopeDiv?: "A" | "B" }) {
    return this.get("/v1/vworld/ned/getByRegion", {
      ...opts, format: "json", numOfRows: 100, pageNo: 1, scopeDiv: opts.scopeDiv ?? "A",
    });
  }

  /** 표준지공시지가 (odcloud) */
  async odcloudStdLand(opts: { year: number; cond?: Record<string, string>; perPage?: number }) {
    const q: Record<string, string | number> = { year: opts.year, perPage: opts.perPage ?? 100 };
    if (opts.cond) {
      for (const [k, v] of Object.entries(opts.cond)) q[`cond[${k}]`] = v;
    }
    return this.get("/v1/odcloud/stdland", q);
  }

  /** 법제처 법령 검색 */
  async lawSearch(opts: { target: string; query: string; display?: number; search?: number; date?: string }) {
    return this.get("/v1/law/search", { display: 20, ...opts });
  }

  /** 법령 본문/조문 조회 */
  async lawService(opts: { target: string; MST?: string; ID?: string; JO?: string; efYd?: string }) {
    return this.get("/v1/law/service", opts as Record<string, string>);
  }
}

// ────────────────────────────────────────────────────────────────────────
// 응답 타입 (V World — 알려진 핵심 필드만)
// ────────────────────────────────────────────────────────────────────────

export interface VWorldGeocodeRes {
  response: {
    status: "OK" | "NOT_FOUND" | "ERROR";
    refined?: { text: string; structure?: Record<string, string> };
    result?: { point: { x: string; y: string }; crs?: string };
    error?: { code: string; text: string };
  };
}

export interface VWorldReverseRes {
  response: {
    status: string;
    result?: Array<{
      zipcode?: string;
      text: string;
      structure?: Record<string, string>;
    }>;
  };
}

export interface VWorldWfsRes {
  response: {
    status: string;
    result?: {
      featureCollection?: {
        features?: Array<{
          properties: { pnu: string; jibun: string; addr: string; bonbun: string; bubun: string };
        }>;
      };
    };
  };
}

export interface DossierRes {
  input: Record<string, unknown>;
  parsed: { pnu: string; sigunguCd: string; bjdongCd: string; platGbCd: string; bun: string; ji: string };
  bldreg?: { title?: unknown[] };
  molit?: Record<string, unknown>;
  price?: Record<string, unknown>;
}
