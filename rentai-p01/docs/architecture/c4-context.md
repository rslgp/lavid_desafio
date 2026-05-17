# C4 — Contexto

```mermaid
C4Context
title Contexto — Módulo de Teleconsultoria ReNTAI
Person(solic, "Solicitante (APS)", "Médico/enfermeiro na atenção primária")
Person(esp,   "Especialista",       "Cardio/Cirurgia/Odonto/Raras/Oxig.")
System(rentai, "ReNTAI Teleconsulta", "Recebe pedidos, valida documentos com IA, intermedia pareceres")
System_Ext(ai, "Provedor de IA",      "OpenAI Vision / Hugging Face / Mock")
Rel(solic, rentai, "Abre teleconsulta + upload de documento")
Rel(esp,   rentai, "Recebe pedido, registra parecer")
Rel(rentai, ai,    "Classifica documento (score + provider)")
```
