# mw-webhook

Centralized webhook ingest + fan-out service.

## Stack

- TypeScript + Bun
- Fastify
- BullMQ + Redis

## Architecture

```
Provider (Midtrans, mw-pay-outbox)
    │
    ▼
POST /webhooks/:provider
    │  ── verify signature
    │  ── normalize to event envelope
    │  ── dedupe by event_id (sha256(rawBody))
    │  ── enqueue one BullMQ job per matching consumer
    ▼
BullMQ Queue (Redis)
    │
    ▼
Worker (per consumer)
    │  ── POST consumer.url with signature
    │  ── retry with exponential backoff
    │  ── exhausted → dead (BullMQ failed set = DLQ)
    ▼
Consumer (CALO, mw-pay, mw-identity, …)
```

## Event envelope (W0)

```json
{
  "event_id": "sha256(rawBody) hex",
  "event_type": "midtrans.settlement | outbox.payment.paid | …",
  "app_id": "calo | mw-pay | mw-identity",
  "tenant_id": "string",
  "data": {},
  "occurred_at": "ISO-8601"
}
```

## Endpoints

| endpoint | auth | description |
|---|---|---|
| `POST /webhooks/:provider` | provider signature | ingest webhook |
| `GET /deliveries` | `x-admin-key` (if `ADMIN_API_KEY` set) | list deliveries |
| `GET /health` | none | Redis health |

## Consumer registry

Env var `WEBHOOK_CONSUMERS` (JSON array):

```json
{
  "id": "calo",
  "url": "https://calo.example.com/webhook",
  "secret": "env-only-value",
  "eventTypes": ["midtrans.*", "outbox.*"]
}
```

- `eventTypes`: exact match or trailing `*` prefix. `"*"` = all.
- Registry parsed once at boot; invalid JSON fails fast.

## Delivery headers sent to consumer

```
Content-Type: application/json
X-Webhook-Signature: sha256=<sha256(body + consumerSecret)>
X-Webhook-Idempotency-Key: sha256(consumer_id + ':' + event_id)
X-Webhook-Event: <event_type>
```

## Local dev

```bash
bun install
docker compose up -d redis
bun run dev:api   # terminal 1
bun run dev:worker # terminal 2
```

## Deploy

Coolify only. See `docs/DEPLOYMENT.md`. **Do not deploy without explicit approval.**
