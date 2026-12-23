import { NextRequest, NextResponse } from "next/server";

const ADMIN_COOKIE = "safipay_admin_session";

const ALLOWED_WEB_ORIGINS = new Set([
  "https://web.safipay.net",
  "https://safipay.net",
  "https://www.safipay.net",
  "https://adminpanelmanage.safipay.net",
  "https://bustling-pink-squid-88.hostingersite.com",
]);

function resolveCorsOrigin(request: NextRequest): string | null {
  const origin = (request.headers.get("origin") || "").trim();
  if (!origin) return null;
  if (ALLOWED_WEB_ORIGINS.has(origin)) return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return origin;
  return null;
}

function attachCorsHeaders(res: NextResponse, origin: string | null): NextResponse {
  if (origin) {
    res.headers.set("Access-Control-Allow-Origin", origin);
    res.headers.set("Vary", "Origin");
    res.headers.set(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, PATCH, DELETE, OPTIONS"
    );
    res.headers.set(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, Idempotency-Key, Accept"
    );
    res.headers.set("Access-Control-Max-Age", "86400");
  }
  return res;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith("/api/cards") ||
    pathname.startsWith("/api/wallet") ||
    pathname.startsWith("/api/digital")
  ) {
    const corsOrigin = resolveCorsOrigin(request);
    if (request.method === "OPTIONS") {
      return attachCorsHeaders(new NextResponse(null, { status: 204 }), corsOrigin);
    }
    return attachCorsHeaders(NextResponse.next(), corsOrigin);
  }

  // Public webhook endpoints & token-authenticated mobile card/wallet APIs
  // (Each enforces its own strict cryptographic signature or Bearer JWT check)
  if (
    pathname === "/login" ||
    pathname === "/api/stripe-webhook" ||
    pathname.startsWith("/api/admin/auth") ||
    pathname === "/api/cron/customer-email" ||
    pathname === "/api/cron/bitrefill-sync" ||
    pathname.startsWith("/api/ktap/webhook") ||
    pathname.startsWith("/api/webhooks/tatum") ||
    pathname.startsWith("/api/webhooks/bitrefill") ||
    pathname.startsWith("/_next") ||
    pathname.endsWith(".png") ||
    pathname.endsWith(".svg") ||
    pathname.endsWith(".ico")
  ) {
    return NextResponse.next();
  }

  const sessionToken = request.cookies.get(ADMIN_COOKIE)?.value || "";
  const looksSigned = sessionToken.includes(".") && sessionToken.length > 24;

  if (!looksSigned) {
    if (pathname.startsWith("/api/admin/")) {
      return NextResponse.json(
        { error: "Admin authentication required. Please sign in at /login." },
        { status: 401 }
      );
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
