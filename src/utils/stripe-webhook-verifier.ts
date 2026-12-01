import Stripe from 'stripe';
import { AppError } from '../errors/app-error.ts';
import { errorCode } from '../errors/error-code.ts';
import type { CompletedCheckout, WebhookVerifier } from './webhook-verifier.ts';

// constructEvent não fala com a API. A chave só existe porque o SDK exige uma no construtor.
const UNUSED_API_KEY = 'sk_test_unused';

// O padrão do SDK é 80 s, com mais uma tentativa. Este client não deveria chamar a rede.
const CLIENT_TIMEOUT_MS = 10_000;

/** Só o que o adapter usa do SDK, para os testes injetarem um constructEvent falso. */
export type StripeEventConstructor = (
  payload: Buffer,
  signature: string,
  secret: string,
) => Stripe.Event;

function verificationFailed(error: unknown): never {
  // `message` e `payload` do SDK podem citar o corpo (e-mail) e o sufixo do segredo.
  console.error('Stripe webhook verification failed:', { code: errorCode(error) });

  if (error instanceof Stripe.errors.StripeSignatureVerificationError) {
    throw new AppError('VALIDATION_ERROR', 'Invalid Stripe signature');
  }

  throw new AppError('VALIDATION_ERROR', 'Invalid webhook payload');
}

/** Adapter do webhook Stripe. O SDK `stripe` também é importado em `stripe-checkout-gateway.ts`. */
export class StripeWebhookVerifier implements WebhookVerifier {
  private readonly secret: string;
  private readonly constructEvent: StripeEventConstructor;

  constructor(secret: string, constructEvent?: StripeEventConstructor) {
    this.secret = secret;

    if (constructEvent) {
      this.constructEvent = constructEvent;
      return;
    }

    const stripe = new Stripe(UNUSED_API_KEY, {
      timeout: CLIENT_TIMEOUT_MS,
      maxNetworkRetries: 0,
    });
    this.constructEvent = (payload, signature, webhookSecret) =>
      stripe.webhooks.constructEvent(payload, signature, webhookSecret);
  }

  verifyCompletedCheckout(rawBody: Buffer, signature: string): CompletedCheckout {
    let event: Stripe.Event;
    try {
      event = this.constructEvent(rawBody, signature, this.secret);
    } catch (error) {
      verificationFailed(error);
    }

    if (event.type !== 'checkout.session.completed') {
      throw new AppError('VALIDATION_ERROR', 'Unexpected Stripe event');
    }

    const clientReferenceId = event.data.object.client_reference_id;
    if (typeof clientReferenceId !== 'string' || clientReferenceId.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'Missing client reference');
    }

    return { clientReferenceId };
  }
}
