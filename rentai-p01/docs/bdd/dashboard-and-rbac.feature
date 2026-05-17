# language: pt
# Mapeado para scripts/verify.ts suite M2.

Funcionalidade: Dashboard + RBAC visível
  Como usuário autenticado
  Eu quero ver apenas as teleconsultorias relevantes ao meu perfil
  Para que dados clínicos não vazem entre solicitantes ou especialistas

  Contexto:
    Dado que existem Solicitantes A e B (com 1 consulta cada)

  Cenário: Solicitante A não vê consultas de Solicitante B
    Quando A faz GET /api/consultations
    Então a resposta contém somente "A-pac" (1 item)
    E NÃO contém "B-pac"

  Cenário: Botão "Nova Teleconsultoria" só aparece para Solicitante
    Quando um Solicitante abre /dashboard
    Então o botão "Nova Teleconsultoria" é visível
    Quando um Especialista abre /dashboard
    Então o botão NÃO é visível

  Cenário: Filtros aplicam-se em SQL parametrizado (sem injection)
    Quando faço GET /api/consultations?q='%; DROP TABLE consultations; --
    Então a query usa prepared statement (LIKE param)
    E as tabelas permanecem íntegras
    E a resposta é 200 com items=[]

  Cenário: Filtro de datas é inclusivo nos extremos
    Dado consultas em 2026-05-10, 2026-05-15, 2026-05-20
    Quando faço GET /api/consultations?from=2026-05-10&to=2026-05-15
    Então a resposta contém 2 itens (10 e 15)

  Cenário: Paginação respeita pageSize máximo
    Quando faço GET /api/consultations?pageSize=999
    Então listQuerySchema rejeita com 400 (max=100)
