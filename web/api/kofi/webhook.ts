import { createHmac, timingSafeEqual } from 'node:crypto';
import { Redis } from '@upstash/redis';

const KOFI_WEBHOOK_SECRET = process.env.KOFI_WEBHOOK_SECRET!;
const UPSTASH_REDIS_REST_URL = process.env.UPSTASH_REDIS_REST_URL!;
const UPSTASH_REDIS_REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN!;

const redis = new Redis({
  url: UPSTASH_REDIS_REST_URL,
  token: UPSTASH_REDIS_REST_TOKEN,
});

function verifySignature(payload: string, signature: string): boolean {
  if (!signature) return false;
  const expected = createHmac('sha256', KOFI_WEBHOOK_SECRET).update(payload).digest('hex');
  const sigBuffer = Buffer.from(signature, 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  if (sigBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(sigBuffer, expectedBuffer);
}

export const config = {
  runtime: 'edge',
  maxDuration: 30,
};

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: { 'content-type': 'application/json' } });
  }

  const signature = req.headers.get('x-kofi-signature') || req.headers.get('x-kofi-signature-256');
  const rawBody = await req.text();

  if (!verifySignature(rawBody, signature)) {
    return new Response(JSON.stringify({ error: 'Invalid signature' }), { status: 401, headers: { 'content-type': 'application/json' } });
  }

  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  const eventType = body.type || body.event;
  const idempotencyKey = body.verification_token || body.id || body.verificationToken;

  if (!eventType || !idempotencyKey) {
    return new Response(JSON.stringify({ error: 'Missing event type or idempotency key' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  const queueKey = `kofi:webhook:processed:${idempotencyKey}`;
  const alreadyProcessed = await redis.get(queueKey);
  if (alreadyProcessed) {
    return new Response(JSON.stringify({ status: 'duplicate', idempotencyKey }), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  const queueEntry = {
    idempotencyKey,
    eventType,
    payload: body,
    receivedAt: new Date().toISOString(),
  };

  await redis.rpush('kofi:webhook:queue', JSON.stringify(queueEntry));
  await redis.set(queueKey, '1', { ex: 86400 * 7 }); // dedup for 7 days

  return new Response(JSON.stringify({ status: 'queued', idempotencyKey, eventType }), { status: 200, headers: { 'content-type': 'application/json' } });
}
