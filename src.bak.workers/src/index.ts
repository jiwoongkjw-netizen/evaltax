import type { Env } from "./types";
import { secureFetch, requireToken } from "./lib/security";
import { getDb } from "./lib/d1";
import * as evalRoute from "./routes/eval";
import * as taxRoute from "./routes/tax";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return secureFetch(request, env, {
      rateLimits: {
        "/v1/eval/run": { limit: 60, windowSec: 60 },   // 보고서 산정은 무거우니 분당 60
        "/v1/*":        { limit: 120, windowSec: 60 },
        "/admin/*":     { limit: 20, windowSec: 60 },
        "*":            { limit: 300, windowSec: 60 },
      },
    }, async (req) => {
      const url = new URL(req.url);
      const path = url.pathname;

      if (path === "/health") return Response.json({ ok: true, env: env.ENVIRONMENT });

      if (path === "/db/ping") {
        if (!requireToken(req, env.ADMIN_TOKEN)) return new Response("unauthorized", { status: 401 });
        const row = await getDb(env.DB).first<{ v: string }>("SELECT sqlite_version() AS v");
        return Response.json({ ok: true, sqlite: row?.v ?? null });
      }

      // /v1/eval/*
      if (path.startsWith("/v1/eval/")) return evalRoute.handle(req, env);
      // /v1/tax/*
      if (path.startsWith("/v1/tax/")) return taxRoute.handle(req, env);

      // 정적 UI — /, /index.html, /styles.css 등
      if (env.UI && (path === "/" || path.startsWith("/ui/") || /\.(html|css|js|svg|png|ico)$/.test(path))) {
        return env.UI.fetch(req);
      }

      return new Response("evaltax worker", { status: 200 });
    });
  },
} satisfies ExportedHandler<Env>;
