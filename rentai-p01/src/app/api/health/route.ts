import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET() {
  const deps: Record<string, 'ok' | string> = { db: 'ok', ai: process.env.AI_PROVIDER || 'mock' };
  try {
    db.prepare('SELECT 1').get();
  } catch (e: any) {
    deps.db = `error: ${e?.message ?? 'unknown'}`;
  }
  return NextResponse.json({ status: 'ok', deps });
}
