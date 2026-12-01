import request from 'supertest';
import Stripe from 'stripe';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.ts';
import { pool } from '../../../src/db/index.ts';
import { env } from '../../../src/env.ts';
import { resetDatabase } from '../../helpers/database.ts';

const app = createApp();
const stripe = new Stripe('sk_test_unused');
const email = 'maria@example.com';

function checkoutCompleted(clientReferenceId: string | null) {
  return {
    id: 'evt_test',
    object: 'event',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_test',
        object: 'checkout.session',
        client_reference_id: clientReferenceId,
        customer_email: email,
      },
    },
  };
}

function sign(payload: string, secret = env.STRIPE_WEBHOOK_SECRET) {
  return stripe.webhooks.generateTestHeaderString({ payload, secret });
}

function postWebhook(payload: string, signature?: string) {
  const req = request(app).post('/api/webhook/stripe').set('Content-Type', 'application/json');
  if (signature !== undefined) req.set('Stripe-Signature', signature);
  return req.send(payload);
}

describe('POST /api/webhook/stripe', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('returns 200 for a signed checkout.session.completed and does not echo the session', async () => {
    const payload = JSON.stringify(checkoutCompleted('42'));

    const response = await postWebhook(payload, sign(payload));

    expect(response.status).toBe(200);
    expect(response.text).toBe('OK');
    expect(response.text).not.toContain('42');
    expect(response.text).not.toContain(email);
  });

  it('returns 400 when the signature header is missing', async () => {
    const response = await postWebhook(JSON.stringify(checkoutCompleted('42')));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'Missing Stripe signature' },
    });
  });

  it('returns 400 when the signature does not match the webhook secret', async () => {
    const payload = JSON.stringify(checkoutCompleted('42'));

    const response = await postWebhook(payload, sign(payload, 'whsec_other_secret'));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'Invalid Stripe signature' },
    });
    expect(response.text).not.toContain(email);
    expect(response.text).not.toContain(env.STRIPE_WEBHOOK_SECRET);
  });

  it('returns 400 when the body changes after it was signed', async () => {
    const payload = JSON.stringify(checkoutCompleted('42'));
    const signature = sign(payload);

    const response = await postWebhook(payload.replace('42', '7'), signature);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'Invalid Stripe signature' },
    });
  });

  it('returns 400 for a signed event that is not checkout.session.completed', async () => {
    const payload = JSON.stringify({
      id: 'evt_test',
      object: 'event',
      type: 'charge.succeeded',
      data: { object: { id: 'ch_test', object: 'charge' } },
    });

    const response = await postWebhook(payload, sign(payload));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'Unexpected Stripe event' },
    });
  });

  it('returns 400 when the completed session has no client reference', async () => {
    const payload = JSON.stringify(checkoutCompleted(null));

    const response = await postWebhook(payload, sign(payload));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'Missing client reference' },
    });
  });

  it('returns 400 when the signed body is not JSON', async () => {
    const payload = '{"broken"';

    const response = await postWebhook(payload, sign(payload));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'Invalid webhook payload' },
    });
  });

  it('returns 400 when the body is not the raw JSON the signature was computed on', async () => {
    const payload = JSON.stringify(checkoutCompleted('42'));

    const response = await request(app)
      .post('/api/webhook/stripe')
      .set('Content-Type', 'text/plain')
      .set('Stripe-Signature', sign(payload))
      .send(payload);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'Invalid webhook payload' },
    });
  });
});
