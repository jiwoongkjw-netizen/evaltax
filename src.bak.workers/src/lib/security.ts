// 공통 보안 미들웨어 — 모든 cloudflare-base 포크에서 동일하게 사용.
//
// 역할
//   1) 알려진 악성 봇/스캐너 User-Agent 차단
//   2) 정찰 경로(.env, /wp-admin, /.git 등) 자동 404
//   3) D1 기반 IP/토큰 rate limit (sliding window 근사 — 고정 윈도우)
//   4) 보안 헤더 자동 부착 (HSTS, X-Frame-Options, nosniff, ...)
//   5) 보안 이벤트 로깅 (security_event 테이블)
//   6) timing-safe 토큰 비교 / 에러 응답 마스킹
//
// 사용법 (각 Worker `src/index.ts`에서):
//
//   import { secureFetch, timingSafeEqual } from "./lib/security";
//
//   export default {
//     async fetch(request, env, ctx) {
//       return secureFetch(request, env, {
//         rateLimits: {
//           "/login":    { limit: 5,  windowSec: 600  },  // brute-force 방어
//           "/api/chat": { limit: 30, windowSec: 3600 },  // LLM 비용 방어
//           "*":         { limit: 300, windowSec: 60   }, // baseline burst
//         },
//       }, async (req) => {
//         // 기존 핸들러
//       });
//     }
//   } satisfies ExportedHandler<Env>;
//
// 마이그레이션 `0002_security.sql` 적용 필수 (rate_limit / security_event 테이블).

export interface SecurityEnv {
  DB: D1Database;
  ENVIRONMENT?: string;
}

export interface RateLimitRule {
  limit: number;        // 윈도우 내 최대 요청 수
  windowSec: number;    // 윈도우 길이 (초)
  by?: "ip" | "token";  // 키 — default: ip
}

export interface SecurityOptions {
  rateLimits?: Record<string, RateLimitRule>;
  blockBots?: boolean;            // default true
  blockSuspiciousPaths?: boolean; // default true
  maxBodyBytes?: number;          // default 1_000_000 (1MB)
  applySecurityHeaders?: boolean; // default true
  // 차단 대신 통과시킬 IP (사무실 등). 빈 배열이면 모든 IP에 보안 룰 적용.
  trustedIps?: string[];
}

// 알려진 정찰/취약점 스캔 경로. 정상 트래픽엔 절대 안 옴 → 즉시 404 + 로그.
const SUSPICIOUS_PATH_PATTERNS: RegExp[] = [
  /\.\.[/\\]/,
  /\/\.env(\.|\/|$)/i,
  /\/wp-(admin|login|content|includes|json)/i,
  /\/\.git(\/|$)/i,
  /\/\.svn(\/|$)/i,
  /\/\.aws\//i,
  /\/\.ssh\//i,
  /\/(phpmyadmin|pma|myadmin|adminer)/i,
  /\/server-status\b/i,
  /\/(boaform|cgi-bin|stalker_portal|HNAP1)\b/i,
  /\/(actuator|jolokia|metrics|debug)\/(env|heapdump)/i,
  /\.(php|asp|aspx|jsp|cgi)$/i,
  /\/config\.(yaml|yml|json|xml|ini)$/i,
];

// 알려진 취약점 스캐너 / 봇 / 라이브러리. 정상 브라우저 UA에 절대 안 들어감.
const SUSPICIOUS_UA_PATTERNS: RegExp[] = [
  /\b(masscan|zgrab|nmap|sqlmap|nikto|acunetix|openvas|nessus|w3af|wpscan)\b/i,
  /\b(gobuster|dirbuster|hydra|nuclei|httpx|ffuf|wfuzz|feroxbuster)\b/i,
  /\b(censys|shodan|zoomeye|netsystemsresearch|panscient|projectdiscovery)\b/i,
  /\bxmrig\b/i,
  /libwww-perl/i,
  /\bWget\b/i,
  /\bcurl\/[0-6]\./i,    // 초구버전 curl — 봇이 자주 씀 (정상 운영자가 7+ 사용)
];

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "geolocation=(), microphone=(), camera=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

// ────────────────────────────────────────────────────────────────────────
// Public API
// ────────────────────────────────────────────────────────────────────────

export async function secureFetch<E extends SecurityEnv>(
  request: Request,
  env: E,
  opts: SecurityOptions,
  handler: (request: Request, env: E) => Promise<Response>,
): Promise<Response> {
  const finalize = (resp: Response) =>
    opts.applySecurityHeaders === false ? resp : applySecurityHeaders(resp);

  try {
    const blocked = await preflight(request, env, opts);
    if (blocked) return finalize(blocked);
    const resp = await handler(request, env);
    return finalize(resp);
  } catch (err) {
    console.error("[security] handler threw:", err);
    return finalize(new Response("internal error", { status: 500 }));
  }
}

export async function preflight(
  request: Request,
  env: SecurityEnv,
  opts: SecurityOptions,
): Promise<Response | null> {
  const url = new URL(request.url);
  const ip = request.headers.get("cf-connecting-ip") ?? "";
  const ua = request.headers.get("user-agent") ?? "";
  const path = url.pathname;
  const trusted = opts.trustedIps?.includes(ip) ?? false;

  // 1) 의심 경로 — trusted여도 차단 (사무실 IP가 .env 찔러올 일 없음)
  if (opts.blockSuspiciousPaths !== false) {
    for (const re of SUSPICIOUS_PATH_PATTERNS) {
      if (re.test(path)) {
        await logEvent(env, { ip, ua, path, reason: "suspicious_path" });
        return new Response("not found", { status: 404 });
      }
    }
  }

  // 2) 봇/스캐너 UA — trusted IP는 통과 (사무실에서 curl 쓸 수 있음)
  if (!trusted && opts.blockBots !== false) {
    for (const re of SUSPICIOUS_UA_PATTERNS) {
      if (re.test(ua)) {
        await logEvent(env, { ip, ua, path, reason: "bot_ua" });
        return new Response("forbidden", { status: 403 });
      }
    }
  }

  // 3) 본문 크기 제한
  const maxBytes = opts.maxBodyBytes ?? 1_000_000;
  const cl = request.headers.get("content-length");
  if (cl && parseInt(cl, 10) > maxBytes) {
    await logEvent(env, { ip, ua, path, reason: "body_too_large", detail: cl });
    return new Response("payload too large", { status: 413 });
  }

  // 4) Rate limit — trusted IP는 통과
  if (!trusted && opts.rateLimits) {
    // 더 구체적 패턴 우선 (정확 일치 → prefix → "*")
    const sortedRules = Object.entries(opts.rateLimits).sort(
      ([a], [b]) => specificityScore(b) - specificityScore(a),
    );
    for (const [pattern, rule] of sortedRules) {
      if (matchPath(path, pattern)) {
        const key = rule.by === "token" ? extractToken(request) || ip : ip;
        const allowed = await tickRateLimit(env, pattern, key, rule);
        if (!allowed) {
          await logEvent(env, { ip, ua, path, reason: "rate_limit", detail: pattern });
          return new Response("too many requests", {
            status: 429,
            headers: { "retry-after": String(rule.windowSec) },
          });
        }
        break;  // 가장 구체적 룰 하나만 적용
      }
    }
  }

  return null;
}

export function applySecurityHeaders(resp: Response): Response {
  const headers = new Headers(resp.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers,
  });
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function requireToken(request: Request, expected: string | undefined): boolean {
  if (!expected) return false;
  const got = extractToken(request);
  if (!got) return false;
  return timingSafeEqual(got, expected);
}

// ────────────────────────────────────────────────────────────────────────
// Internals
// ────────────────────────────────────────────────────────────────────────

function specificityScore(pattern: string): number {
  if (pattern === "*") return 0;
  if (pattern.endsWith("*")) return 1;
  return 2;  // exact match
}

function matchPath(path: string, pattern: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith("*")) return path.startsWith(pattern.slice(0, -1));
  return path === pattern;
}

function extractToken(request: Request): string {
  const url = new URL(request.url);
  const t = url.searchParams.get("token");
  if (t) return t;
  const auth = request.headers.get("authorization");
  if (auth) return auth.replace(/^bearer\s+/i, "").trim();
  return "";
}

async function tickRateLimit(
  env: SecurityEnv,
  bucket: string,
  key: string,
  rule: RateLimitRule,
): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(now / rule.windowSec) * rule.windowSec;

  // 청소 — 윈도우 2배 이전 데이터 정리 (cron 없이 lazy GC)
  // 본 호출과 무관하므로 실패해도 무시.
  try {
    await env.DB.prepare(
      `DELETE FROM rate_limit WHERE window_start < ?`,
    ).bind(windowStart - rule.windowSec * 2).run();
  } catch { /* table missing 등 */ }

  try {
    const row = await env.DB.prepare(
      `INSERT INTO rate_limit (bucket, ip, window_start, count)
         VALUES (?, ?, ?, 1)
         ON CONFLICT(bucket, ip, window_start)
           DO UPDATE SET count = count + 1
         RETURNING count`,
    ).bind(bucket, key, windowStart).first<{ count: number }>();
    return (row?.count ?? 0) <= rule.limit;
  } catch (e) {
    // rate_limit 테이블이 없으면 차단보다 통과 (가용성 우선) — 마이그레이션 0002 적용 필요.
    console.warn("[security] rate_limit failed (run 0002_security.sql?):", (e as Error).message);
    return true;
  }
}

export async function logEvent(
  env: SecurityEnv,
  ev: { ip?: string; ua?: string; path?: string; reason: string; detail?: string },
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO security_event (ts, ip, ua, path, reason, detail)
         VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(
      Math.floor(Date.now() / 1000),
      ev.ip ?? "",
      (ev.ua ?? "").slice(0, 500),
      (ev.path ?? "").slice(0, 500),
      ev.reason,
      (ev.detail ?? "").slice(0, 500),
    ).run();
  } catch {
    // 로깅 실패는 통과 (가용성 우선)
  }
}
