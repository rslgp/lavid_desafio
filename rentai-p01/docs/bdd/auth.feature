# language: pt
# Mapeado para scripts/verify.ts suite M1.
# Esta feature documenta os critérios de aceite no formato Gherkin para apoiar
# revisão por avaliadores não-técnicos. As asserções equivalentes são
# executadas em `pnpm verify M1`.

Funcionalidade: Cadastro e autenticação com seleção de perfil
  Como profissional de saúde
  Eu quero criar uma conta selecionando meu perfil (Solicitante ou Especialista)
  Para acessar as funcionalidades correspondentes ao meu papel

  Contexto:
    Dado que o banco está vazio
    E AI_PROVIDER="mock" e AI_VALIDATION_THRESHOLD="0.7"

  Cenário: Solicitante se cadastra sem especialidades
    Quando submeto POST /api/auth/register com
      """
      { "email":"sol@aps.local", "password":"rentai123",
        "fullName":"Dra. Maria APS", "role":"SOLICITANTE" }
      """
    Então a resposta é 201
    E recebo um cookie httpOnly "rentai_session"
    E findUserByEmail("sol@aps.local").role é "SOLICITANTE"
    E findUserByEmail("sol@aps.local").specialties é []

  Cenário: Especialista se cadastra com especialidades
    Quando submeto POST /api/auth/register com
      """
      { "email":"esp@hospital.local", "password":"rentai123",
        "fullName":"Dr. Paulo Cardio", "role":"ESPECIALISTA",
        "specialties":["CARDIOLOGIA"] }
      """
    Então a resposta é 201
    E findUserByEmail("esp@hospital.local").role é "ESPECIALISTA"
    E findUserByEmail("esp@hospital.local").specialties contém "CARDIOLOGIA"

  Cenário: Especialista sem especialidade é rejeitado
    Quando submeto POST /api/auth/register com
      """
      { "email":"esp2@hospital.local", "password":"rentai123",
        "fullName":"Esp sem spec", "role":"ESPECIALISTA",
        "specialties":[] }
      """
    Então a resposta é 400 com error="validation_failed"
    E o campo "specialties" tem mensagem "Selecione ao menos uma especialidade."

  Cenário: Login com credencial inválida não revela se o usuário existe
    Dado que existe o usuário "sol@aps.local" com senha "rentai123"
    Quando submeto POST /api/auth/login com senha "wrong"
    Então a resposta é 401 com error="invalid_credentials"
    E NÃO existe distinção entre "usuário não existe" e "senha errada"

  Cenário: Rate-limit bloqueia brute-force antes do bcrypt
    Dado que `LIMITS.login` é { capacity:N, refillPerSecond:R } com N pequeno
    Quando excedo N tentativas de login do mesmo IP em < N/R segundos
    Então a resposta é 429 com error="rate_limited"
    E o bcrypt NÃO é avaliado para a tentativa N+1

  Cenário: Open-redirect pós-login é bloqueado
    Dado que estou na rota /login?next=//evil.example
    Quando logo com credenciais válidas
    Então sou redirecionado para "/dashboard" (não para o host externo)
