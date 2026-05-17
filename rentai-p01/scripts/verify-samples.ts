// Sanity check: run each sample under samples/ through the mock classifier
// and assert the expected verdict, so the file-name heuristic doesn't drift
// silently (e.g. if POSITIVE_HINTS / NEGATIVE_HINTS in mock-adapter.ts change).
import fs from 'node:fs/promises';
import path from 'node:path';

process.env.AI_PROVIDER = 'mock';
process.env.AI_VALIDATION_THRESHOLD = '0.7';

interface Expected {
  filename: string;
  verdict: 'ACEITO' | 'REJEITADO';
}

const expected: Expected[] = [
  { filename: 'exame-laudo-cardio.pdf', verdict: 'ACEITO' },
  { filename: 'foto-selfie-aleatoria.pdf', verdict: 'REJEITADO' },
];

async function main(): Promise<void> {
  const { getClassifier, getThreshold } = await import('../src/lib/ai/factory');
  const { sniffMime } = await import('../src/lib/uploads');
  const classifier = getClassifier();
  const threshold = getThreshold();

  let bad = 0;
  for (const e of expected) {
    const bytes = await fs.readFile(path.resolve(process.cwd(), 'samples', e.filename));
    const sniff = sniffMime(bytes);
    const r = await classifier.classify({ bytes, mime: 'application/pdf', filename: e.filename });
    const verdict = r.score >= threshold ? 'ACEITO' : 'REJEITADO';
    const ok = verdict === e.verdict && sniff === 'application/pdf';
    if (!ok) bad += 1;
    console.log(
      `${ok ? 'OK  ' : 'FAIL'}  ${e.filename.padEnd(34)}  sniff=${sniff}  score=${r.score.toFixed(4)}  threshold=${threshold.toFixed(2)}  =>  ${verdict}  (esperado ${e.verdict})`,
    );
  }
  process.exit(bad === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
