// Deterministic mock: score derived from sha256 of the bytes, with a
// filename heuristic so demos / tests can predict acceptance vs rejection.
// "clin", "clinico", "exame", "laudo" => high score; otherwise low.
import crypto from 'node:crypto';
import type {
  ClassifierInput,
  ClassifierOutput,
  DocumentClassifierProvider,
} from './classifier-port';

const POSITIVE_HINTS = ['clin', 'exame', 'laudo', 'receit', 'prontu', 'medic'];
const NEGATIVE_HINTS = ['foto', 'selfie', 'meme', 'random', 'aleatori'];

export class MockClassifier implements DocumentClassifierProvider {
  readonly name = 'mock';

  async classify(input: ClassifierInput): Promise<ClassifierOutput> {
    const start = Date.now();
    const lower = input.filename.toLowerCase();
    const hashHex = crypto.createHash('sha256').update(input.bytes).digest('hex');
    // jitter from hash so identical filenames still vary slightly per content
    const jitter = (parseInt(hashHex.slice(0, 4), 16) % 1000) / 10000; // 0..0.0999

    let base = 0.55;
    if (POSITIVE_HINTS.some((h) => lower.includes(h))) base = 0.92;
    else if (NEGATIVE_HINTS.some((h) => lower.includes(h))) base = 0.35;
    else if (input.mime === 'application/pdf') base = 0.78;

    const score = Math.max(0, Math.min(1, base + jitter));
    // small artificial latency so the UI shows a spinner
    await new Promise((r) => setTimeout(r, 50));

    return {
      score: Number(score.toFixed(4)),
      provider: this.name,
      providerVersion: 'mock@1.0.0',
      raw: { sha256: hashHex, base, jitter },
      latencyMs: Date.now() - start,
    };
  }
}
