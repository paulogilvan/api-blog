import type { CheckoutGateway } from '../../utils/checkout-gateway.ts';
import type { UseCase } from '../use-case.ts';

export type CreateCheckoutInput = { userId: number; email: string };

export type CreateCheckoutResult = { url: string };

export class CreateCheckoutUseCase implements UseCase<CreateCheckoutInput, CreateCheckoutResult> {
  private readonly checkout: CheckoutGateway;

  constructor(checkout: CheckoutGateway) {
    this.checkout = checkout;
  }

  async execute({ userId, email }: CreateCheckoutInput): Promise<CreateCheckoutResult> {
    return this.checkout.create({
      clientReferenceId: String(userId),
      customerEmail: email,
    });
  }
}
