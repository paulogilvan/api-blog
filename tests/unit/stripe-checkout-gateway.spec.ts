import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  StripeCheckoutGateway,
  type CheckoutSessionCreator,
} from '../../src/utils/stripe-checkout-gateway.ts';

const config = {
  secretKey: 'sk_test_placeholder',
  priceId: 'price_123',
  successUrl: 'http://localhost:3000/success',
  cancelUrl: 'http://localhost:3000/cancel',
};

const request = {
  clientReferenceId: '7',
  customerEmail: 'maria@example.com',
};

function gateway(create: CheckoutSessionCreator['create']) {
  return new StripeCheckoutGateway(config, { create });
}

describe('StripeCheckoutGateway', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a one-time payment session and returns the url', async () => {
    const create = vi.fn<CheckoutSessionCreator['create']>(async () => ({
      url: 'https://checkout.stripe.com/c/pay/cs_test',
    }));

    const result = await gateway(create).create(request);

    expect(create).toHaveBeenCalledExactlyOnceWith({
      mode: 'payment',
      line_items: [{ price: 'price_123', quantity: 1 }],
      success_url: 'http://localhost:3000/success',
      cancel_url: 'http://localhost:3000/cancel',
      client_reference_id: '7',
      customer_email: 'maria@example.com',
    });
    expect(result).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test' });
  });

  it('fails with INTERNAL_ERROR when Stripe returns no url, without logging the email', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const create = vi.fn<CheckoutSessionCreator['create']>(async () => ({
      url: null,
    }));

    await expect(gateway(create).create(request)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
    expect(errorLog).toHaveBeenCalledExactlyOnceWith('Stripe checkout failed:', {
      type: 'missing_url',
    });
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(request.customerEmail);
  });

  it('fails with INTERNAL_ERROR when Stripe rejects the session, logging only type, code and status', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const create = vi.fn<CheckoutSessionCreator['create']>(async () => {
      throw Object.assign(new Error(`Invalid email: ${request.customerEmail}`), {
        type: 'StripeInvalidRequestError',
        code: 'email_invalid',
        statusCode: 400,
        raw: { customer_email: request.customerEmail },
      });
    });

    await expect(gateway(create).create(request)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
    expect(errorLog).toHaveBeenCalledExactlyOnceWith('Stripe checkout failed:', {
      type: 'StripeInvalidRequestError',
      code: 'email_invalid',
      statusCode: 400,
    });
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(request.customerEmail);
  });
});
