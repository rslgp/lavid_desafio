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
      const top = raw[0];
      const clinical = raw.find((r) => CLINICAL_LABELS.has(r.label?.toLowerCase?.()));
      const score = clinical ? clinical.score : Math.min(0.49, top?.score ?? 0);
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
