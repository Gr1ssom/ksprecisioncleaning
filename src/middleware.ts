import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase/env";

// /api/cron authenticates with its own key (the database calls it, not a person).
// /r/<token> (a visit report) and /c/<token> (a client's portal) open by their secret token, no login.
const PUBLIC = ["/login", "/setup", "/forgot", "/auth/confirm", "/api/cron", "/r/", "/c/", "/q/"];

/** Keeps the Supabase Auth session fresh and sends signed-out visitors to /login. */
export async function middleware(req: NextRequest) {
  let res = NextResponse.next({ request: req });
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) req.cookies.set(name, value);
        res = NextResponse.next({ request: req });
        for (const { name, value, options } of list) res.cookies.set(name, value, options);
      },
    },
  });
  const { data } = await supabase.auth.getUser();
  const isPublic = PUBLIC.some((p) => req.nextUrl.pathname.startsWith(p));
  if (!data.user && !isPublic && req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Signed out" }, { status: 401 }); // never a login page to a fetch
  }
  if (!data.user && !isPublic) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return res;
}

// Static files in /public (icons, sw.js, offline page) skip the auth check.
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|svg|ico|webmanifest|js|html)$).*)"] };
