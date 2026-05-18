# language: pt
# Mapeado para scripts/verify.ts suites M4 (PARECER, TOCTOU, SM) e M5.

Funcionalidade: Registro de parecer + notificação em tempo real
  Como Especialista responsável
  Eu quero registrar um parecer e ver o Solicitante notificado sem reload
  Para fechar o ciclo da teleconsultoria de forma atômica e auditável

  Contexto:
    Dado que existe Solicitante S1 e Especialistas E1 e E2
    E existe uma teleconsultoria C no status PENDENTE de S1

  Cenário: Atribuição explícita (POST /assign) é TOCTOU-safe
    Quando E1 envia POST /api/consultations/C/assign
    Então a resposta é 200 com { "ok": true }
    E C.status muda para EM_ANDAMENTO
    E C.assignee_id = E1
    E um STATUS_EVENT (PENDENTE → EM_ANDAMENTO, actor=E1) é gravado

  Cenário: Atribuição duplicada para o mesmo usuário é idempotente
    Dado que E1 já atribuiu C
    Quando E1 chama POST /api/consultations/C/assign novamente
    Então a resposta é 200 com { "alreadyAssigned": true }

  Cenário: Outro Especialista não pode roubar a consulta
    Dado que E1 já atribuiu C
    Quando E2 chama POST /api/consultations/C/assign
    Então a resposta é 409 com message "Consulta já atribuída a outro especialista."
    E C.assignee_id continua sendo E1

  Cenário: Apenas o assignee pode registrar parecer
    Dado que E1 é o assignee de C (EM_ANDAMENTO)
    Quando E2 envia POST /api/consultations/C/pareceres
    Então a resposta é 403 com error="not_assignee"
    E nenhum parecer é gravado

  Cenário: Registrar parecer é atômico e fecha a consulta
    Dado que E1 é o assignee de C (EM_ANDAMENTO)
    Quando E1 envia POST /api/consultations/C/pareceres com conteúdo válido
    Então a resposta é 201
    E na MESMA transação:
      - pareceres ganha 1 row (author=E1, content=...)
      - consultations.status passa para CONCLUIDA
      - status_events ganha 1 row (EM_ANDAMENTO → CONCLUIDA)
    E o event-bus publica "parecer.created" para S1

  Cenário: Solicitante recebe notificação SSE sem reload
    Dado que S1 está com SSE conectado em /api/events
    E que E1 acabou de registrar parecer em C
    Quando o navegador de S1 processa o evento "parecer.created"
    Então um toast é exibido em < 2s
    E a UI re-fetcha C e mostra status "Concluída"

  Cenário: Eventos SSE são roteados pelo userId
    Dado que S1 e S2 estão ambos com SSE conectado
    Quando o servidor publica um evento para S1
    Então só S1 recebe (S2 NÃO recebe)

  Cenário: Listener auto-removendo durante publish não pula outros
    Dado dois listeners L_A e L_B inscritos para o mesmo user
    E L_A se desinscreve dentro do próprio handler
    Quando bus.publish() é chamado uma vez
    Então L_A executa exatamente uma vez
    E L_B também executa (snapshot do Set antes do loop)

  Cenário: Estados terminais não têm transição de saída
    Dado que C está em CONCLUIDA
    Quando alguém tenta transicionar C para qualquer outro status
    Então transitionStatus lança TransitionError(code=invalid_transition)
    E o banco rejeita via state-machine table + CHECK constraint (defense in depth)

  # ─── BB-017 — pool fan-out (ESPECIALISTAs viewing the dashboard) ────────
  Cenário: ESPECIALISTAs veem nova teleconsultoria aparecer em tempo real
    Dado que E1 e E2 estão com SSE conectado em /api/events (subscritos a role:ESPECIALISTA)
    Quando S1 envia POST /api/consultations criando uma nova consulta
    Então em < 2s ambos E1 e E2 recebem "consultation.updated"
    E o dashboard de ambos re-fetcha e mostra a nova linha PENDENTE sem F5

  Cenário: ESPECIALISTAs veem consulta sair da pool quando um par atribui
    Dado que E1 e E2 estão com SSE conectado e E2 vê C como PENDENTE
    Quando E1 envia POST /api/consultations/C/assign
    Então em < 2s E2 recebe "consultation.updated" (via role:ESPECIALISTA)
    E o dashboard de E2 re-fetcha; C desaparece da lista (BB-001 visibility scoping)
    E o próprio E1 também recebe via role channel (atualiza outras abas)
