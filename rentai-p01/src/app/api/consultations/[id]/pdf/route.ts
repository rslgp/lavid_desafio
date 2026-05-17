import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth';
import { getConsultationDetail } from '@/lib/repository';
import { renderConsultationPdf } from '@/lib/pdf/consultation-pdf';
import { ERR, toResponse } from '@/lib/errors';

export const runtime = 'nodejs';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession();
    const detail = getConsultationDetail(params.id, user);
    if (!detail) throw ERR.notFound();
    const pdf = await renderConsultationPdf(detail);
    // Copy to a fresh ArrayBuffer so the Uint8Array's buffer type lines up with BlobPart.
    const ab = new ArrayBuffer(pdf.byteLength);
    new Uint8Array(ab).set(pdf);
    const body = new Blob([ab], { type: 'application/pdf' });
    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="teleconsulta-${detail.id.slice(0, 8)}.pdf"`,
      },
    });
  } catch (e) {
    return toResponse(e);
  }
}
