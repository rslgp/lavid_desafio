// OpenAI Vision adapter. Activated when AI_PROVIDER=openai.
// Sends the document as an image (or first page rendered upstream) and
// asks for a JSON verdict. Falls back to mock-like score on parse failure.
import type {
  ClassifierInput,
  ClassifierOutput,
  DocumentClassifierProvider,
} from './classifier-port';
import { ClassifierProviderError, ClassifierTimeoutError } from './classifier-port';

interface OpenAIVerdict {
  is_clinical: boolean;
  confidence: number;
  reason?: string;
}

export class OpenAiClassifier implements DocumentClassifierProvider {
  readonly name = 'openai';
  constructor(
    private readonly apiKey: string,
    private readonly model: string = 'gpt-4o-mini',
    private readonly timeoutMs: number = 8000,
  ) {}

  async classify(input: ClassifierInput): Promise<ClassifierOutput> {
    if (!this.apiKey) {
      throw new ClassifierProviderError(this.name, new Error('OPENAI_API_KEY missing'));
    }
    const start = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);

    try {
      const dataUrl = `data:${input.mime};base64,${input.bytes.toString('base64')}`;
      const body = {
        model: this.model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are a strict classifier. Return JSON {"is_clinical": boolean, "confidence": number (0..1), "reason": string}. is_clinical=true only if the document is a legitimate clinical/medical document (report, prescription, lab result, anamnesis, image of a clinical exam).',
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Classify this document.' },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      };

      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        throw new ClassifierProviderError(this.name, new Error(`HTTP ${res.status}`));
      }
      const json: any = await res.json();
      const text: string = json?.choices?.[0]?.message?.content ?? '{}';
      const verdict = JSON.parse(text) as OpenAIVerdict;

      // The OpenAI response is JSON the model produced — it can omit
      // `confidence`, send a string ("high"), or send null. Coerce
      // defensively; if we can't recover a usable number, surface the
      // provider as unavailable rather than letting NaN propagate into
      // the rejection message the user sees (DESAFIO §2.4: the score
      // must be displayed — NaN is not a score).
      const rawConfidence = Number(verdict?.confidence);
      if (!Number.isFinite(rawConfidence)) {
        throw new ClassifierProviderError(
          this.name,
          new Error('verdict missing numeric confidence'),
        );
      }
      const clamped = Math.min(1, Math.max(0, rawConfidence));
      const score = verdict.is_clinical ? clamped : Math.min(0.49, clamped);
      return {
        score: Number(score.toFixed(4)),
        provider: this.name,
        providerVersion: `${this.model}@openai`,
        raw: verdict,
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
