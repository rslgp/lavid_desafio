import { NextResponse } from 'next/server';
import { clearSessionCookie } from '@/lib/auth';

// Force dynamic — this handler mutates cookies via next/headers and cannot be
// statically analyzed during `next build`'s page-data collection. Without
// `dynamic = 'force-dynamic'`, Next 14 sometimes drops the compiled module
// entirely (PageNotFoundError at build time) on pnpm symlinked installs.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  clearSessionCookie();
  // Some Next 14 builds bail out on 204 + null body during collect-page-data;
  // a small JSON body sidesteps that quirk with no functional change.
  return NextResponse.json({ ok: true });
}
