import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/errors/app-error.ts';
import type { UserRepository } from '../../src/repositories/user.repository.ts';
import { HandleStripeWebhookUseCase } from '../../src/use-cases/billing/handle-stripe-webhook.use-case.ts';
import type { WebhookVerifier } from '../../src/utils/webhook-verifier.ts';

function setup(clientReferenceId: string, markPremium: UserRepository['markPremium'] = async () => true) {
  const verifier: WebhookVerifier = {
    verifyCompletedCheckout: vi.fn(() => ({ clientReferenceId })),
  };
  const userRepository = { markPremium: vi.fn(markPremium) };
  const useCase = new HandleStripeWebhookUseCase(
    verifier,
    userRepository as unknown as UserRepository,
  );
  return { useCase, verifier, userRepository };
}

describe('HandleStripeWebhookUseCase', () => {
  const rawBody = Buffer.from('{"type":"checkout.session.completed"}');

  it('marks the user from a verified client reference', async () => {
    const { useCase, verifier, userRepository } = setup('42');

    await useCase.execute({ rawBody, signature: 'sig_test' });

    expect(verifier.verifyCompletedCheckout).toHaveBeenCalledExactlyOnceWith(rawBody, 'sig_test');
    expect(userRepository.markPremium).toHaveBeenCalledExactlyOnceWith(42);
  });

  it('accepts a reference to a user that does not exist', async () => {
    const { useCase, userRepository } = setup('7', async () => false);

    await expect(useCase.execute({ rawBody, signature: 'sig_test' })).resolves.toBeUndefined();
    expect(userRepository.markPremium).toHaveBeenCalledExactlyOnceWith(7);
  });

  it.each(['abc', '01', '0', '1.5', '2147483648'])(
    'rejects client reference "%s" before writing',
    async (clientReferenceId) => {
      const { useCase, userRepository } = setup(clientReferenceId);

      const error = await useCase.execute({ rawBody, signature: 'sig_test' }).catch((caught) => caught);

      expect(error).toBeInstanceOf(AppError);
      expect(error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Invalid client reference' });
      expect(userRepository.markPremium).not.toHaveBeenCalled();
    },
  );
});
