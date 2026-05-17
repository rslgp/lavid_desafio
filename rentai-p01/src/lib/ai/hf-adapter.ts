// Hugging Face Inference API adapter (DocType classification).
// Activated when AI_PROVIDER=huggingface. Maps 'medical' / 'questionnaire'
// classes from microsoft/dit-base-finetuned-rvlcdip to a high score.
import type {
  ClassifierInput,
  ClassifierOutput,
  DocumentClassifierProvider,
} from './classifier-port';
import { ClassifierProviderError, ClassifierTimeoutError } from './classifier-port';

const CLINICAL_LABELS = new Set(['medical', 'questionnaire', 'scientific_report', 'form']);

export class HuggingFaceClassifier implements DocumentClassifierProvider {
  readonly name = 'huggingface';
  constructor(
    private readonly token: string,
    private readonly model: string = 'microsoft/dit-base-finetuned-rvlcdip',
    private readonly timeoutMs: number = 8000,
  ) {}

  async classify(input: ClassifierInput): Promise<ClassifierOutput> {
    if (!this.token) {
      throw new ClassifierProviderError(this.name, new Error('HF_API_TOKEN missing'));
    }
    const start = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await fetch(`https://api-inference.huggingface.co/models/${this.model}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}` },
        body: new Uint8Array(input.bytes),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new ClassifierProviderError(this.name, new Error(`HTTP ${res.status}`));
      const raw = (await res.json()) as Array<{ label: string; score: number }>;
      if (!Array.isArray(raw) || raw.length === 0) {
        throw new ClassifierProviderError(this.name, new Error('empty response'));
      }
      const top = raw[0];
      const clinical = raw.find((r) => CLINICAL_LABELS.has(r.label?.toLowerCase?.()));
      // Defense-in-depth: provider could return non-numeric / NaN scores.
      // Coerce and fail clean — the validate route's boundary check would
      // catch this too (DESAFIO §2.4 demands a real score in the
      // rejection message), but failing here gives a cleaner audit trail.
      const candidate = clinical ? Number(clinical.score) : Number(top?.score);
      if (!Number.isFinite(candidate)) {
        throw new ClassifierProviderError(this.name, new Error('non-numeric score'));
      }
      const clamped = Math.min(1, Math.max(0, candidate));
      const score = clinical ? clamped : Math.min(0.49, clamped);
      return {
        score: Number(score.toFixed(4)),
        provider: this.name,
        providerVersion: `${this.model}@hf`,
        raw,
        latencyMs: Date.now() - start,
      };
    } catch (e: any) {
      if (e?.name === 'AbortError') throw new ClassifierTimeoutError(Date.now() - start);
      if (e instanceof ClassifierProviderError) throw e;
      throw new ClassifierProviderError(this.name, e);
    } finally {
      clearTimeout(timer);
    }
  }
}
