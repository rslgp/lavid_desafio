// Hexagonal port for the document classifier.
// Implementations live in adapters; selection happens in factory.ts via env.
// See ADR-0003 and IMPLEMENTATION_PLAN §2.6.

export interface ClassifierInput {
  bytes: Buffer;
  mime: 'application/pdf' | 'image/png' | 'image/jpeg';
  filename: string;
}

export interface ClassifierOutput {
  score: number;           // 0..1
  provider: string;        // 'mock' | 'openai' | 'huggingface'
  providerVersion: string; // e.g. 'mock@1.0.0', 'gpt-4o-mini@2026-04'
  raw: unknown;            // raw provider response for auditing
  latencyMs: number;
}

export interface DocumentClassifierProvider {
  readonly name: string;
  classify(input: ClassifierInput): Promise<ClassifierOutput>;
}

export class ClassifierTimeoutError extends Error {
  constructor(public readonly latencyMs: number) {
    super(`classifier timed out after ${latencyMs}ms`);
  }
}

export class ClassifierProviderError extends Error {
  constructor(public readonly providerName: string, public readonly cause: unknown) {
    super(`classifier ${providerName} failed`);
  }
}
