// Factory: reads AI_PROVIDER once and returns the matching adapter.
// To add a new provider, implement DocumentClassifierProvider and register here.
import type { DocumentClassifierProvider } from './classifier-port';
import { MockClassifier } from './mock-adapter';
import { OpenAiClassifier } from './openai-adapter';
import { HuggingFaceClassifier } from './hf-adapter';

let cached: DocumentClassifierProvider | null = null;

export function getClassifier(): DocumentClassifierProvider {
  if (cached) return cached;
  const provider = (process.env.AI_PROVIDER || 'mock').toLowerCase();
  const timeoutMs = Number(process.env.AI_TIMEOUT_MS || 8000);

  switch (provider) {
    case 'openai':
      cached = new OpenAiClassifier(
        process.env.OPENAI_API_KEY || '',
        process.env.OPENAI_MODEL || 'gpt-4o-mini',
        timeoutMs,
      );
      break;
    case 'huggingface':
      cached = new HuggingFaceClassifier(
        process.env.HF_API_TOKEN || '',
        process.env.HF_MODEL || 'microsoft/dit-base-finetuned-rvlcdip',
        timeoutMs,
      );
      break;
    case 'mock':
    default:
      cached = new MockClassifier();
  }
  return cached;
}

export function resetClassifierForTests(): void {
  cached = null;
}

export function getThreshold(): number {
  const n = Number(process.env.AI_VALIDATION_THRESHOLD ?? 0.7);
  if (!Number.isFinite(n) || n < 0 || n > 1) return 0.7;
  return n;
}
