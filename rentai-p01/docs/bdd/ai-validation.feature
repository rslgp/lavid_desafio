# language: pt
# Mapeado para scripts/verify.ts suite M3 (M3.1, M3.6).

Funcionalidade: Validação inteligente do documento clínico
  Como Solicitante
  Eu quero que o sistema rejeite anexos não-clínicos com clareza
  Para evitar abrir teleconsultorias com documentos errados

  Contexto:
    Dado que AI_PROVIDER="mock" e AI_VALIDATION_THRESHOLD=0.7

  Cenário: Anexo clínico é aceito
    Dado um PDF chamado "laudo-cardio.pdf" com conteúdo qualquer
    Quando envio POST /api/uploads/validate como multipart "file"
    Então a resposta é 200
    E o JSON contém { "accepted": true }
    E o JSON contém score >= 0.7
    E o JSON contém um "uploadKey" de 32 chars hex

  Cenário: Anexo não-clínico é rejeitado com score visível
    Dado um JPG chamado "foto-aleatoria.jpg"
    Quando envio POST /api/uploads/validate
    Então a resposta é 422
    E o JSON contém { "accepted": false, "score": <0.7, "threshold": 0.7 }
    E o JSON contém uma "message" que inclui a frase "0.XX abaixo do limiar 0.70"
    E o blob NÃO é persistido em uploads/staging/

  Cenário: Provedor de IA fora do ar retorna 503
    Dado AI_PROVIDER="openai" e o provider externo lança ECONNREFUSED
    Quando envio POST /api/uploads/validate
    Então a resposta é 503 com error="ai_unavailable"

  Cenário: SOT do veredito — sidecar HMAC-assinado é uma vez só
    Dado um anexo aceito com uploadKey "K"
    Quando submeto POST /api/consultations passando uploadKey="K"
    Então a consulta é criada e ai_validations grava score idêntico ao do dropzone
    E uma segunda tentativa com a mesma uploadKey "K" retorna 422
       (sidecar deletado após promote — proteção contra replay)

  Cenário: Adulterar o sidecar invalida a promoção
    Dado um anexo aceito com uploadKey "K"
    Quando eu (atacante) edito uploads/staging/K.meta.json e troco "score" para 0.05
    E submeto POST /api/consultations com uploadKey="K"
    Então a resposta é 422 (HMAC inválido → consumeStaged retorna null)
    E o ai_validations NÃO grava o score adulterado

  Cenário: Mock é determinístico para o mesmo input
    Dado o mesmo conteúdo de arquivo e nome
    Quando chamo classify() duas vezes
    Então score₁ === score₂ (idempotente, sha256-driven)
