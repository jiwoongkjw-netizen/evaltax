-- 평가·양도세 시스템 초기 스키마.

-- 1) 보고서 이력 — 매 평가 요청 1행
CREATE TABLE IF NOT EXISTS report (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  ts              INTEGER NOT NULL,              -- unix sec
  input_q         TEXT    NOT NULL,              -- 사용자 입력 원문 (주소/사업자번호 등)
  asset_type      TEXT,                          -- apartment | land_building | land | bizgoodwill | stock
  purpose         TEXT,                          -- donation | inheritance | transfer | book | appraisal
  pnu             TEXT,
  lawd_cd         TEXT,
  fair_value      INTEGER,                       -- 시가 산정값
  basis_value     INTEGER,                       -- 보충적평가(공시) 값
  tax_amount      INTEGER,                       -- 산정 세액
  r2_key          TEXT,                          -- 보고서 PDF/HTML R2 key
  detail_json     TEXT                           -- 풀 산출 결과
);
CREATE INDEX IF NOT EXISTS idx_report_ts ON report(ts);
CREATE INDEX IF NOT EXISTS idx_report_pnu ON report(pnu);

-- 2) 주소 → PNU 매핑 캐시 (지오코더 반복 호출 회피)
CREATE TABLE IF NOT EXISTS addr_cache (
  q             TEXT    PRIMARY KEY,             -- 입력 원문 (정규화 전)
  q_norm        TEXT    NOT NULL,                -- 정규화된 형태
  pnu           TEXT    NOT NULL,                -- 19자리
  road_addr     TEXT,                            -- 도로명 정본
  jibun_addr    TEXT,                            -- 지번 정본
  lawd_cd       TEXT,                            -- 시군구 5자리 (MOLIT용)
  point_x       REAL,
  point_y       REAL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_addr_cache_pnu ON addr_cache(pnu);

-- 3) api-hub 호출 로깅 (감사·디버그용, 가벼움)
CREATE TABLE IF NOT EXISTS hub_call_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ts          INTEGER NOT NULL,
  endpoint    TEXT NOT NULL,
  status      INTEGER,
  duration_ms INTEGER,
  error       TEXT
);
CREATE INDEX IF NOT EXISTS idx_hub_call_log_ts ON hub_call_log(ts);
