export interface Env {
  DB: D1Database;
  ASSETS: R2Bucket;
  UI: Fetcher;                  // 정적 UI 바인딩
  ENVIRONMENT: string;
  HUB_BASE: string;             // api-hub base URL

  // Secrets
  R2_SIGNING_KEY: string;
  ADMIN_TOKEN: string;          // 어드민·진단 엔드포인트 보호 (규약: 10301140*)
  HUB_TOKEN: string;            // api-hub HUB 토큰
}

// ────────────────────────────────────────────────────────────────────────
// 평가·양도세 도메인 공통 타입
// ────────────────────────────────────────────────────────────────────────

export type AssetType =
  | "apartment"        // 공동주택 (아파트·연립·다세대)
  | "land_building"    // 토지+일반건축물 (단독·창고·근생 등)
  | "land"             // 나대지·농지·임야
  | "officetel"        // 오피스텔
  | "biz_goodwill"     // 영업권
  | "unlisted_stock"   // 비상장주식
  | "unknown";

export type EvalPurpose =
  | "donation"      // 증여세 신고용 시가
  | "inheritance"   // 상속세
  | "transfer"      // 양도소득세 (양도가액·취득가액 산정)
  | "book"          // 사업자 장부평가
  | "acquisition"   // 취득세 시가표준액
  | "appraisal";    // 탁상감정 (참고용)

export interface AddressResolved {
  source: "road" | "parcel" | "pnu" | "cache";
  pnu: string;                  // 19자리
  road_addr?: string;
  jibun_addr?: string;
  sigungu_cd: string;           // 5자리 (LAWD_CD)
  bjdong_cd: string;            // 5자리
  plat_gb_cd: "0" | "1";        // 0=대지, 1=산
  bun: string;                  // 4자리 zero-pad
  ji: string;                   // 4자리 zero-pad
  point?: { x: number; y: number };
  refined_text?: string;        // V World refined.text
}

export interface ValuationResult {
  method: string;                 // "공시가격" | "유사매매사례 §49⑤" | "감정평가" | "원가법" 등
  fair_value: number;             // 시가 또는 최선의 평가액
  basis_value?: number;           // 보충적평가 (공시) 액
  components?: Record<string, unknown>;  // 산식 세부
  notes?: string[];
}

export interface TaxResult {
  tax_type: "donation" | "transfer" | "inheritance" | "acquisition";
  base_value: number;
  deductions: { name: string; amount: number }[];
  taxable: number;
  rate_pct: number;
  progressive_deduction: number;
  computed: number;
  reductions: { name: string; amount: number }[];
  payable: number;
  notes?: string[];
}
