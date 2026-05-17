# C4 — Containers

```mermaid
C4Container
title Containers — ReNTAI Teleconsulta
Person(solic, "Solicitante")
Person(esp,   "Especialista")
System_Boundary(rentai, "ReNTAI") {
  Container(web,  "Next.js App",        "App Router + MUI",  "UI Solicitante/Especialista, SSE client")
  Container(api,  "API (Route Handlers)","Node runtime",      "REST + SSE, auth JWT, RBAC, orquestra IA")
  Container(ai_m, "AI Adapter Layer",   "TS port + adapters","Mock | OpenAI | HF — env-driven")
  ContainerDb(db, "better-sqlite3",     "WAL",               "users, consultations, ai_validations, pareceres")
  Container(fs,   "Disk Uploads",       "uploads/*",         "anexos PDF/imagem")
}
System_Ext(extAi, "Provedor de IA externo")
Rel(solic, web, "HTTPS")
Rel(esp,   web, "HTTPS")
Rel(web,   api, "HTTPS + SSE (cookie HttpOnly)")
Rel(api,   ai_m, "in-process port")
Rel(ai_m,  extAi, "HTTPS (opcional, conforme AI_PROVIDER)")
Rel(api,   db,  "SQL")
Rel(api,   fs,  "fs")
```
