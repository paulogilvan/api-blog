import { describe, expect, it, vi } from 'vitest';
import { HandleStripeWebhookUseCase } from '../../src/use-cases/billing/handle-stripe-webhook.use-case.ts';
import type { WebhookVerifier } from '../../src/utils/webhook-verifier.ts';

describe('HandleStripeWebhookUseCase', () => {
  it('returns the client reference from a verified checkout', async () => {
    const verifier: WebhookVerifier = {
      verifyCompletedCheckout: vi.fn(() => ({ clientReferenceId: '42' })),
    };
    const useCase = new HandleStripeWebhookUseCase(verifier);
    const rawBody = Buffer.from('{"type":"checkout.session.completed"}');

    const result = await useCase.execute({ rawBody, signature: 'sig_test' });

    expect(verifier.verifyCompletedCheckout).toHaveBeenCalledExactlyOnceWith(rawBody, 'sig_test');
    expect(result).toEqual({ clientReferenceId: '42' });
  });
});
