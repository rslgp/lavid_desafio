import { NextRequest, NextResponse } from 'next/server';

// Cheap session presence check at the edge — full validation happens in
// the API handlers (jose verify). We only redirect unauthenticated UI access.
const COOKIE = process.env.COOKIE_NAME || 'rentai_session';

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isAuthRoute = pathname.startsWith('/login') || pathname.startsWith('/register');
  const isApi = pathname.startsWith('/api');
  const isAsset =
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon') ||
    pathname.startsWith('/public');
  if (isApi || isAsset) return NextResponse.next();

  const hasSession = req.cookies.has(COOKIE);
  if (!hasSession && !isAuthRoute && pathname !== '/') {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }
  if (hasSession && isAuthRoute) {
    const url = req.nextUrl.clone();
    url.pathname = '/dashboard';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
