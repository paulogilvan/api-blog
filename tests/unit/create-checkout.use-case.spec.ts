import { describe, expect, it, vi } from 'vitest';
import { CreateCheckoutUseCase } from '../../src/use-cases/billing/create-checkout.use-case.ts';
import type { CheckoutGateway } from '../../src/utils/checkout-gateway.ts';

describe('CreateCheckoutUseCase', () => {
  it('asks for a checkout with the user id and email and returns the url', async () => {
    const checkout: CheckoutGateway = {
      create: vi.fn(async () => ({ url: 'https://checkout.stripe.com/c/pay/cs_test' })),
    };
    const useCase = new CreateCheckoutUseCase(checkout);

    const result = await useCase.execute({ userId: 7, email: 'maria@example.com' });

    expect(checkout.create).toHaveBeenCalledExactlyOnceWith({
      clientReferenceId: '7',
      customerEmail: 'maria@example.com',
    });
    expect(result).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test' });
  });
});
