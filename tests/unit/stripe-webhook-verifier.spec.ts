import { afterEach, describe, expect, it, vi } from 'vitest';
import Stripe from 'stripe';
import {
  StripeWebhookVerifier,
  type StripeEventConstructor,
} from '../../src/utils/stripe-webhook-verifier.ts';

const secret = 'whsec_test_secret';
const email = 'maria@example.com';

function event(type: string, clientReferenceId: string | null): Stripe.Event {
  return {
    type,
    data: { object: { client_reference_id: clientReferenceId } },
  } as Stripe.Event;
}

function verifier(constructEvent: StripeEventConstructor) {
  return new StripeWebhookVerifier(secret, constructEvent);
}

describe('StripeWebhookVerifier', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('checks the signature with the webhook secret and returns the client reference', () => {
    const constructEvent = vi.fn<StripeEventConstructor>(() =>
      event('checkout.session.completed', '42'),
    );
    const body = Buffer.from('{}');

    const result = verifier(constructEvent).verifyCompletedCheckout(body, 'sig_test');

    expect(constructEvent).toHaveBeenCalledExactlyOnceWith(body, 'sig_test', secret);
    expect(result).toEqual({ clientReferenceId: '42' });
  });

  it('accepts a payload signed with the webhook secret', () => {
    const payload = JSON.stringify({
      id: 'evt_test',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          object: 'checkout.session',
          client_reference_id: '42',
          customer_email: email,
        },
      },
    });
    const signature = new Stripe('sk_test_unused').webhooks.generateTestHeaderString({
      payload,
      secret,
    });

    const result = new StripeWebhookVerifier(secret).verifyCompletedCheckout(
      Buffer.from(payload),
      signature,
    );

    expect(result).toEqual({ clientReferenceId: '42' });
  });

  it('rejects a bad signature without logging the payload or the secret', () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const payload = JSON.stringify({
      id: 'evt_test',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          object: 'checkout.session',
          client_reference_id: '42',
          customer_email: email,
        },
      },
    });
    const signature = new Stripe('sk_test_unused').webhooks.generateTestHeaderString({
      payload,
      secret: 'whsec_other_secret',
    });

    expect(() =>
      new StripeWebhookVerifier(secret).verifyCompletedCheckout(Buffer.from(payload), signature),
    ).toThrow(
      expect.objectContaining({
        code: 'VALIDATION_ERROR',
        message: 'Invalid Stripe signature',
      }),
    );
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).not.toContain(email);
    expect(logged).not.toContain(secret);
    expect(logged).not.toContain('whsec_other_secret');
    expect(logged).not.toContain(payload);
  });

  it('rejects an unexpected event type', () => {
    const constructEvent = vi.fn<StripeEventConstructor>(() =>
      event('payment_intent.succeeded', '42'),
    );

    expect(() => verifier(constructEvent).verifyCompletedCheckout(Buffer.from('{}'), 'sig')).toThrow(
      expect.objectContaining({
        code: 'VALIDATION_ERROR',
        message: 'Unexpected Stripe event',
      }),
    );
  });

  it.each([null, ''])('rejects a missing client reference (%j)', (clientReferenceId) => {
    const constructEvent = vi.fn<StripeEventConstructor>(() =>
      event('checkout.session.completed', clientReferenceId),
    );

    expect(() => verifier(constructEvent).verifyCompletedCheckout(Buffer.from('{}'), 'sig')).toThrow(
      expect.objectContaining({
        code: 'VALIDATION_ERROR',
        message: 'Missing client reference',
      }),
    );
  });
});
