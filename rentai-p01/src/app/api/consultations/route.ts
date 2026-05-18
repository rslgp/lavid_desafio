import { NextRequest, NextResponse } from 'next/server';
import { requireRole, requireSession } from '@/lib/auth';
import { listQuerySchema, newConsultationSchema } from '@/lib/validation/schemas';
import { createConsultation, listConsultationsFor } from '@/lib/repository';
import { uuid } from '@/lib/db';
import { promoteStaged, discardAttachment } from '@/lib/uploads';
import { ERR, toResponse } from '@/lib/errors';
import { bus, roleChannel } from '@/lib/realtime/event-bus';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
    const user = await requireSession();
    const url = new URL(req.url);
    const parsed = listQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (!parsed.success) throw ERR.validation(parsed.error.flatten());
    const out = listConsultationsFor(user, parsed.data);
    return NextResponse.json({
      ...out,
      page: parsed.data.page,
      pageSize: parsed.data.pageSize,
    });
  } catch (e) {
    return toResponse(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRole('SOLICITANTE');
    const body = await req.json();
    const parsed = newConsultationSchema.safeParse(body);
    if (!parsed.success) throw ERR.validation(parsed.error.flatten());

    // Allocate the consultation id up front so the attachment blob can be
    // moved into permanent storage keyed by it. The signed staged result
    // is verified inside promoteStaged — no re-classification, no chance
    // for non-deterministic providers to drift the persisted score.
    const consultId = uuid();
    const promoted = await promoteStaged(parsed.data.uploadKey, consultId);
    if (!promoted) {
      throw ERR.validation({
        uploadKey: ['anexo não encontrado, expirado ou adulterado — refaça o upload'],
      });
    }
    // promoteStaged already moved the blob into uploads/attachments and
    // dropped the staging meta. From here on, ANY failure must roll back
    // the rename — otherwise we leak an attachment file with no
    // consultation row owning it, and pruneStagingOrphans intentionally
    // never touches the attachments dir.
    try {
      if (promoted.validation.score < promoted.validation.threshold) {
        throw ERR.aiRejected(promoted.validation.score, promoted.validation.threshold);
      }

      createConsultation({
        id: consultId,
        requesterId: user.id,
        patientLabel: parsed.data.patientLabel,
        patientBirthdate: parsed.data.patientBirthdate,
        specialty: parsed.data.specialty,
        hypothesis: parsed.data.hypothesis,
        clinicalHistory: parsed.data.clinicalHistory,
        attachment: {
          filename: promoted.filename,
          storagePath: promoted.storagePath,
          mime: promoted.mime,
          sizeBytes: promoted.sizeBytes,
          sha256: promoted.sha256,
        },
        aiValidation: {
          score: promoted.validation.score,
          thresholdApplied: promoted.validation.threshold,
          provider: promoted.validation.provider,
          providerVersion: promoted.validation.providerVersion,
          accepted: promoted.validation.score >= promoted.validation.threshold,
          raw: promoted.validation.raw,
          validatedAt: promoted.validation.validatedAt,
        },
      });
    } catch (e) {
      await discardAttachment(promoted.storagePath).catch(() => {});
      throw e;
    }

    // BB-017 — fan out to the ESPECIALISTA pool so connected specialists
    // see the new PENDENTE row appear on their dashboard without
    // refreshing. Per-user routing was the only existing mechanism;
    // the role channel is the smallest extension that closes the gap.
    bus.publish(roleChannel('ESPECIALISTA'), {
      type: 'consultation.updated',
      consultationId: consultId,
      at: new Date().toISOString(),
    });

    return NextResponse.json({ id: consultId }, { status: 201 });
  } catch (e) {
    return toResponse(e);
  }
}
