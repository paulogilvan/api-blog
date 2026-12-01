import type { CompletedCheckout, WebhookVerifier } from '../../utils/webhook-verifier.ts';
import type { UseCase } from '../use-case.ts';

export type HandleStripeWebhookInput = {
  rawBody: Buffer;
  signature: string;
};

export type HandleStripeWebhookResult = CompletedCheckout;

/**
 * Confere o webhook e lê o `client_reference_id`.
 * Ainda não grava premium: o id só prova que o evento foi aceito.
 */
export class HandleStripeWebhookUseCase
  implements UseCase<HandleStripeWebhookInput, HandleStripeWebhookResult>
{
  private readonly verifier: WebhookVerifier;

  constructor(verifier: WebhookVerifier) {
    this.verifier = verifier;
  }

  async execute({
    rawBody,
    signature,
  }: HandleStripeWebhookInput): Promise<HandleStripeWebhookResult> {
    return this.verifier.verifyCompletedCheckout(rawBody, signature);
  }
}
