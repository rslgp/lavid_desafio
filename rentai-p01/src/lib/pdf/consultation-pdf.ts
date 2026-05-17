// Server-side PDF render of the consultation summary.
// pdf-lib is pure JS — no native deps, ships fine in serverless.
//
// Color contract: every rgb() value below is derived from the SOT palette in
// src/lib/theme/colors.ts via hexToRgb01(). NEVER hardcode an rgb() literal here.
// Doctrine: decision_protocol.gate_1_grep — palette has ONE home.
//
// Text contract: pdf-lib's StandardFonts.Helvetica only encodes WinAnsi
// (basic Latin + Latin-1 Supplement). Brazilian Portuguese accents fit,
// but smart quotes/em-dashes from copy-paste, the ∅/→ glyphs we used for
// status events, and any emoji a user pastes would crash drawText. The
// sanitize() helper substitutes safe glyphs so an export never 500s on
// content the user can produce.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { ConsultationDetail } from '@/types/domain';
import { SPECIALTY_LABELS, STATUS_LABELS } from '@/types/domain';
import { NEUTRAL, hexToRgb01 } from '@/lib/theme/colors';
import { formatDateTime } from '@/lib/format';

const inkBody    = hexToRgb01(NEUTRAL.text.hex);
const inkHeading = hexToRgb01(NEUTRAL.headingInk.hex);

const GLYPH_FALLBACK: Record<string, string> = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'",
  '“': '"', '”': '"', '„': '"', '‟': '"',
  '–': '-', '—': '-',
  '…': '...',
  '→': '->', '←': '<-', '↔': '<->',
  '∅': '-',
};

function sanitize(s: string): string {
  let out = '';
  for (const ch of s) {
    const sub = GLYPH_FALLBACK[ch];
    if (sub !== undefined) { out += sub; continue; }
    const code = ch.codePointAt(0) ?? 0;
    // WinAnsi range: basic Latin (0x20-0x7E), NBSP + Latin-1 Supplement (0xA0-0xFF).
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += ch;
    } else if (code === 0x0a) {
      out += ch;
    } else {
      out += '?';
    }
  }
  return out;
}

export async function renderConsultationPdf(c: ConsultationDetail): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([595, 842]); // A4
  const margin = 50;
  const pageWidth = 595;
  const maxTextWidth = pageWidth - margin * 2;
  let y = 800;

  const newPageIfNeeded = () => {
    if (y < 80) { page = doc.addPage([595, 842]); y = 800; }
  };

  const drawTitle = (s: string) => {
    page.drawText(sanitize(s), {
      x: margin, y, size: 18, font: bold,
      color: rgb(inkBody.r, inkBody.g, inkBody.b),
    });
    y -= 28;
  };
  const drawH = (s: string) => {
    newPageIfNeeded();
    page.drawText(sanitize(s), {
      x: margin, y, size: 12, font: bold,
      color: rgb(inkHeading.r, inkHeading.g, inkHeading.b),
    });
    y -= 18;
  };
  const drawL = (label: string, value: string) => {
    newPageIfNeeded();
    page.drawText(`${sanitize(label)}:`, { x: margin, y, size: 10, font: bold });
    page.drawText(sanitize(value), { x: margin + 110, y, size: 10, font });
    y -= 16;
  };
  const drawWrap = (text: string) => {
    const paragraphs = sanitize(text).replace(/\r/g, '').split('\n');
    for (const para of paragraphs) {
      const words = para.split(/\s+/).filter(Boolean);
      let line = '';
      for (const w of words) {
        const candidate = line ? `${line} ${w}` : w;
        if (font.widthOfTextAtSize(candidate, 10) > maxTextWidth && line) {
          newPageIfNeeded();
          page.drawText(line, { x: margin, y, size: 10, font });
          y -= 14;
          line = w;
        } else {
          line = candidate;
        }
      }
      if (line) {
        newPageIfNeeded();
        page.drawText(line, { x: margin, y, size: 10, font });
        y -= 14;
      } else {
        y -= 8;
      }
    }
    y -= 6;
  };

  drawTitle('Resumo da Teleconsultoria');
  drawL('ID', c.id);
  drawL('Status', STATUS_LABELS[c.status]);
  drawL('Especialidade', SPECIALTY_LABELS[c.specialty]);
  drawL('Paciente', c.patientLabel);
  drawL('Nascimento', c.patientBirthdate);
  drawL('Solicitante', c.requester.fullName);
  drawL('Especialista', c.assignee?.fullName ?? '-');
  drawL('Criada em', formatDateTime(c.createdAt));
  y -= 6;

  drawH('Hipótese diagnóstica');
  drawWrap(c.hypothesis);
  drawH('História clínica');
  drawWrap(c.clinicalHistory);

  if (c.aiValidation) {
    drawH('Validação inteligente do anexo');
    drawL('Provedor', `${c.aiValidation.provider} (${c.aiValidation.providerVersion})`);
    drawL('Score', c.aiValidation.score.toFixed(4));
    drawL('Limiar', c.aiValidation.thresholdApplied.toFixed(2));
    drawL('Aceito', c.aiValidation.accepted ? 'Sim' : 'Não');
    drawL('Validado em', formatDateTime(c.aiValidation.validatedAt));
  }

  if (c.pareceres.length > 0) {
    drawH('Pareceres');
    for (const p of c.pareceres) {
      drawL('Por', `${p.authorName} - ${formatDateTime(p.createdAt)}`);
      drawWrap(p.content);
    }
  }

  drawH('Linha do tempo');
  for (const e of c.statusEvents) {
    drawL(
      formatDateTime(e.at),
      `${e.fromStatus ?? '-'} -> ${e.toStatus} (${e.actorName})`,
    );
  }

  return doc.save();
}
