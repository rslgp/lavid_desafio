// Generates two demo PDFs under ./samples/ for the mock classifier:
//   - exame-laudo-cardio.pdf       → filename hits POSITIVE_HINTS (mock score ~0.92) → ACEITO
//   - foto-selfie-aleatoria.pdf    → filename hits NEGATIVE_HINTS (mock score ~0.35) → REJEITADO
//
// Filenames are the *only* thing that matters for the mock's score branch
// (src/lib/ai/mock-adapter.ts → POSITIVE_HINTS / NEGATIVE_HINTS). The bytes
// just need a valid %PDF- header so the magic-byte sniff in
// src/lib/uploads.ts → sniffMime() accepts them. pdf-lib produces a real
// one-page PDF that opens in any viewer, so reviewers can actually inspect
// the demo file before uploading.
//
// Run once: `pnpm tsx scripts/build-samples.ts`. Idempotent.
import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

interface Sample {
  filename: string;
  title: string;
  body: string[];
  expectedVerdict: 'aceito' | 'rejeitado';
  expectedScoreApprox: string;
}

const SAMPLES: Sample[] = [
  {
    filename: 'exame-laudo-cardio.pdf',
    title: 'Exame / Laudo cardiológico (amostra)',
    body: [
      'Documento de demonstração — Desafio ReNTAI P01.',
      '',
      'Nome do arquivo contem "exame" e "laudo", entao o classifier mock',
      'retorna score base 0.92 + jitter por sha256 -> ACEITO (limiar 0.70).',
      '',
      'Use este PDF na tela "Nova Teleconsultoria" para ver o badge verde',
      'do AI gate e o restante do fluxo (atribuir -> parecer -> conclusao).',
    ],
    expectedVerdict: 'aceito',
    expectedScoreApprox: '~0.92',
  },
  {
    filename: 'foto-selfie-aleatoria.pdf',
    title: 'Foto / selfie aleatória (amostra)',
    body: [
      'Documento de demonstração — Desafio ReNTAI P01.',
      '',
      'Nome do arquivo contem "foto", "selfie" e "aleatori", entao o',
      'classifier mock retorna score base 0.35 + jitter -> REJEITADO',
      '(limiar 0.70).',
      '',
      'Use este PDF na tela "Nova Teleconsultoria" para exercitar o',
      'caminho de rejeição: alerta com score visível, anexo não é',
      'preservado e o form continua bloqueado para envio.',
    ],
    expectedVerdict: 'rejeitado',
    expectedScoreApprox: '~0.35',
  },
];

async function buildOne(sample: Sample, outDir: string): Promise<void> {
  const doc = await PDFDocument.create();
  doc.setTitle(sample.title);
  doc.setSubject('ReNTAI P01 — amostra para o classifier mock');
  doc.setProducer('rentai-p01/scripts/build-samples.ts');
  doc.setCreator('rentai-p01');

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]); // A4 em pontos

  const margin = 56;
  let y = 842 - margin;

  page.drawText(sample.title, {
    x: margin,
    y,
    size: 18,
    font: fontBold,
    color: rgb(0.1, 0.1, 0.2),
  });
  y -= 28;

  page.drawText(`Veredito esperado pelo mock: ${sample.expectedVerdict.toUpperCase()} (score ${sample.expectedScoreApprox}, limiar 0.70).`, {
    x: margin,
    y,
    size: 11,
    font: fontBold,
    color: sample.expectedVerdict === 'aceito' ? rgb(0.10, 0.45, 0.20) : rgb(0.65, 0.15, 0.15),
  });
  y -= 28;

  for (const line of sample.body) {
    if (line === '') {
      y -= 14;
      continue;
    }
    page.drawText(line, {
      x: margin,
      y,
      size: 11,
      font,
      color: rgb(0.15, 0.15, 0.15),
    });
    y -= 16;
  }

  const bytes = await doc.save();
  const out = path.join(outDir, sample.filename);
  await fs.writeFile(out, bytes);
  console.log(`  ${sample.expectedVerdict.padEnd(10)} → ${path.relative(process.cwd(), out)} (${bytes.length} bytes)`);
}

async function main(): Promise<void> {
  const outDir = path.resolve(process.cwd(), 'samples');
  await fs.mkdir(outDir, { recursive: true });
  console.log(`Generating ${SAMPLES.length} demo PDFs in ${outDir}:`);
  for (const s of SAMPLES) {
    await buildOne(s, outDir);
  }
  console.log('Done.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
