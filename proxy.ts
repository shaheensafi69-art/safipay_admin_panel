import { NextRequest, NextResponse } from "next/server";

const ADMIN_COOKIE = "safipay_admin_session";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Public webhook endpoints & token-authenticated mobile card/wallet APIs
  // (Each enforces its own strict cryptographic signature or Bearer JWT check)
  if (
    pathname === "/login" ||
    pathname.startsWith("/api/admin/auth") ||
    pathname.startsWith("/api/ktap/webhook") ||
    pathname.startsWith("/api/webhooks/tatum") ||
    pathname.startsWith("/api/cards") ||
    pathname.startsWith("/api/wallet") ||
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
