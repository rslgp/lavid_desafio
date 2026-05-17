// Canonical error response shape — stable contract, see IMPLEMENTATION_PLAN §5.1b
import { NextResponse } from 'next/server';

export interface ApiErrorBody {
  error: string;
  message: string;
  details?: unknown;
  requestId?: string;
}

export class ApiError extends Error {
  constructor(
    public readonly http: number,
    public readonly code: string,
    public readonly userMessage: string,
    public readonly details?: unknown,
  ) {
    super(`${code}: ${userMessage}`);
  }
}

export const ERR = {
  validation: (details?: unknown) =>
    new ApiError(400, 'validation_failed', 'Dados inválidos.', details),
  unauthenticated: () =>
    new ApiError(401, 'unauthenticated', 'Sessão não encontrada ou expirada.'),
  invalidCredentials: () =>
    new ApiError(401, 'invalid_credentials', 'Credenciais inválidas.'),
  forbiddenRole: () =>
    new ApiError(403, 'forbidden_role', 'Seu perfil não autoriza esta ação.'),
  notAssignee: () =>
    new ApiError(403, 'not_assignee', 'Apenas o especialista responsável pode registrar parecer.'),
  notFound: () => new ApiError(404, 'not_found', 'Recurso não encontrado.'),
  conflictStatus: (msg = 'Transição de status inválida.') =>
    new ApiError(409, 'status_transition_invalid', msg),
  unsupportedMedia: () =>
    new ApiError(415, 'unsupported_media', 'Tipo de arquivo não suportado. Use PDF, PNG ou JPEG.'),
  aiRejected: (score: number, threshold: number) =>
    new ApiError(
      422,
      'ai_rejected',
      `Documento rejeitado: confiança ${score.toFixed(2)} abaixo do limiar ${threshold.toFixed(2)}.`,
      { score, threshold },
    ),
  fileTooLarge: () =>
    new ApiError(422, 'file_too_large', 'Arquivo excede o tamanho máximo permitido.'),
  rateLimited: () =>
    new ApiError(429, 'rate_limited', 'Muitas tentativas. Tente novamente em instantes.'),
  aiUnavailable: () =>
    new ApiError(503, 'ai_unavailable', 'Serviço de IA indisponível no momento.'),
  storageUnavailable: () =>
    new ApiError(503, 'storage_unavailable', 'Armazenamento indisponível no momento.'),
} as const;

export function toResponse(err: unknown): NextResponse<ApiErrorBody> {
  if (err instanceof ApiError) {
    return NextResponse.json(
      { error: err.code, message: err.userMessage, details: err.details },
      { status: err.http },
    );
  }
  // Never leak internals; log server-side instead.
  console.error('[unhandled]', err);
  return NextResponse.json(
    { error: 'internal_error', message: 'Erro inesperado. Tente novamente.' },
    { status: 500 },
  );
}
