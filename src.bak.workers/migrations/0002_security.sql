-- 보안 미들웨어용 공통 테이블 (cloudflare-base와 동일).
-- src/lib/security.ts 가 사용.

CREATE TABLE IF NOT EXISTS rate_limit (
  bucket        TEXT    NOT NULL,
  ip            TEXT    NOT NULL,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, ip, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_window ON rate_limit(window_start);

CREATE TABLE IF NOT EXISTS security_event (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      INTEGER NOT NULL,
  ip      TEXT,
  ua      TEXT,
  path    TEXT,
  reason  TEXT NOT NULL,
  detail  TEXT
);
CREATE INDEX IF NOT EXISTS idx_security_event_ts ON security_event(ts);
CREATE INDEX IF NOT EXISTS idx_security_event_reason_ts ON security_event(reason, ts);
