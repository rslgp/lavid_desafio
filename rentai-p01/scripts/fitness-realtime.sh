#!/usr/bin/env bash
# =============================================================================
# fitness-realtime.sh — static greppable invariants for parecer + realtime.
# -----------------------------------------------------------------------------
# Materialized from docs/guide_parecer_realtime.md §9 and
# docs/bdd/parecer-and-realtime.contract.yaml → fitness_functions.
# Each FF-RN guards the regression of a specific BB-NNN or PR-N invariant.
#
# Exit codes:
#   0  → every invariant holds (ship it)
#   1+ → number of failing invariants
#
# Run:    bash scripts/fitness-realtime.sh
# CI:     same; non-zero exit blocks the merge.
# =============================================================================
set -u
cd "$(dirname "$0")/.."

FAIL=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; FAIL=$((FAIL+1)); }

# ─── FF-R1 — every db.transaction in repository.ts uses .immediate() (BB-005)
echo "FF-R1  every db.transaction uses .immediate()  (guards BB-005)"
TX_TOTAL=$(grep -cE 'db\.transaction\(' src/lib/repository.ts || true)
TX_IMMEDIATE=$(grep -cE 'tx\.immediate\(\)' src/lib/repository.ts || true)
if [ "$TX_TOTAL" -gt 0 ] && [ "$TX_TOTAL" = "$TX_IMMEDIATE" ]; then
  pass "$TX_IMMEDIATE/$TX_TOTAL transactions are .immediate()"
else
  fail "$TX_IMMEDIATE/$TX_TOTAL transactions are .immediate() — deferred tx re-opens BB-005 TOCTOU"
fi

# ─── FF-R2 — bus.publish never broadcasts (every call has a channel + event)
echo "FF-R2  bus.publish always carries a channel  (guards PR-7 cross-tenant leak)"
# The bad shape is `bus.publish(event)` — a single bare identifier passed as
# the only arg. Two-arg calls like `bus.publish(userId, event)` or
# `bus.publish(roleChannel('ESPECIALISTA'), {...})` are fine. We grep for the
# specific bad pattern so callable-args like roleChannel(...) don't trip us up.
BAD=$(grep -rnE 'bus\.publish\([a-zA-Z_$][a-zA-Z0-9_$]*\)' src/ 2>/dev/null || true)
if [ -z "$BAD" ]; then
  pass "no bus.publish(event) broadcast pattern found"
else
  fail "bus.publish called with a single bare identifier — likely a broadcast:"
  echo "$BAD" | sed 's/^/         /'
fi

# ─── FF-R3 — /api/events emits the 15s heartbeat
echo "FF-R3  /api/events emits a 15000ms heartbeat  (guards PR-6 reliability)"
# Tolerant grep: setInterval(...) where the callback may itself contain ()
# and the period literal 15000 appears on the same line.
if grep -qE 'setInterval\(.*15000\)' src/app/api/events/route.ts; then
  pass "setInterval(..., 15000) found in events route"
else
  fail "no setInterval(..., 15000) in src/app/api/events/route.ts — SSE will silently die on proxies"
fi

# ─── FF-R4 — useRealtime closes EventSource on permanent failure (BB-007)
echo "FF-R4  useRealtime handles EventSource.CLOSED  (guards BB-007 reconnect-loop)"
if grep -qE 'EventSource\.CLOSED' src/lib/realtime/use-realtime.ts; then
  pass "EventSource.CLOSED branch present"
else
  fail "no EventSource.CLOSED check in use-realtime.ts — 401 will reconnect-loop forever"
fi

# ─── FF-R5 — every UPDATE consultations SET status is inside the state machine
echo "FF-R5  status UPDATEs go through the state machine  (guards PR-9)"
STATUS_UPDATES=$(grep -nE "UPDATE consultations SET status" src/lib/repository.ts | wc -l | tr -d ' ')
# We allow these inside transitionStatus + createParecerAndClose; no other writer.
# Cheap check: every match should be in repository.ts (not scattered).
OUTSIDE=$(grep -rnE "UPDATE consultations SET status" src/ --exclude-dir=node_modules 2>/dev/null \
          | grep -v 'src/lib/repository.ts' || true)
if [ -z "$OUTSIDE" ]; then
  pass "$STATUS_UPDATES status UPDATEs found, all in src/lib/repository.ts"
else
  fail "status UPDATE found outside repository.ts (state-machine bypass):"
  echo "$OUTSIDE" | sed 's/^/         /'
fi

# ─── FF-R6 — PATCH /status fan-out covers BOTH requester and assignee (BB-013)
echo "FF-R6  PATCH /status fans out to requester + assignee  (guards BB-013)"
STATUS_ROUTE='src/app/api/consultations/[id]/status/route.ts'
if grep -qE 'detail\.assignee\?\.id' "$STATUS_ROUTE" && grep -qE 'requesterId' "$STATUS_ROUTE"; then
  pass "fan-out path references both requesterId and detail.assignee.id"
else
  fail "PATCH /status only notifies one side — BB-013 regressed"
fi

# ─── FF-R7 — pool events fan out to roleChannel('ESPECIALISTA') (BB-017)
echo "FF-R7  POST /consultations + /assign publish to ESPECIALISTA pool  (guards BB-017)"
POOL_HITS=$(grep -rnE "roleChannel\(['\"]ESPECIALISTA['\"]\)" src/app/api/consultations/ 2>/dev/null | wc -l | tr -d ' ')
# Expect at least 2: create route + assign route. PATCH status uses per-user
# (requester+assignee), not pool — that's PR-9 / BB-013.
if [ "$POOL_HITS" -ge 2 ]; then
  pass "$POOL_HITS publish calls to roleChannel('ESPECIALISTA') (create + assign)"
else
  fail "expected >=2 roleChannel('ESPECIALISTA') publishes, found $POOL_HITS — BB-017 regressed (peers won't see new/assigned consults in realtime)"
fi

# ─── Summary
echo
TOTAL=7
if [ "$FAIL" -eq 0 ]; then
  printf '\033[32mall %s invariants green\033[0m\n' "$TOTAL"
  exit 0
else
  printf '\033[31m%s invariant(s) failed\033[0m\n' "$FAIL"
  exit "$FAIL"
fi
