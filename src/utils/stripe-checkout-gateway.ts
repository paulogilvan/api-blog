import Stripe from 'stripe';
import { AppError } from '../errors/app-error.ts';
import type { CheckoutGateway, CheckoutRequest, CheckoutSession } from './checkout-gateway.ts';

// O padrão do SDK é 80 s, com mais uma tentativa. Um Stripe fora do ar não pode segurar o request.
const CHECKOUT_TIMEOUT_MS = 10_000;

export type StripeCheckoutConfig = {
  secretKey: string;
  priceId: string;
  successUrl: string;
  cancelUrl: string;
};

/** Só o que o adapter usa do SDK, para os testes injetarem um create falso sem rede. */
export type CheckoutSessionCreator = {
  create(
    params: Stripe.Checkout.SessionCreateParams,
  ): Promise<Pick<Stripe.Checkout.Session, 'url'>>;
};

/**
 * Campos seguros para log. `message`, `raw` e `param` do SDK podem citar o e-mail do request.
 */
function checkoutErrorLog(error: unknown): { type?: string; code?: string; statusCode?: number } {
  if (typeof error !== 'object' || error === null) return {};

  const { type, code, statusCode } = error as {
    type?: unknown;
    code?: unknown;
    statusCode?: unknown;
  };

  return {
    ...(typeof type === 'string' ? { type } : {}),
    ...(typeof code === 'string' ? { code } : {}),
    ...(typeof statusCode === 'number' ? { statusCode } : {}),
  };
}

function checkoutFailed(log: { type?: string; code?: string; statusCode?: number }): never {
  console.error('Stripe checkout failed:', log);
  throw new AppError('INTERNAL_ERROR', 'Internal server error');
}

/** Adapter Stripe Checkout. O SDK `stripe` também é importado em `stripe-webhook-verifier.ts`. */
export class StripeCheckoutGateway implements CheckoutGateway {
  private readonly sessions: CheckoutSessionCreator;
  private readonly priceId: string;
  private readonly successUrl: string;
  private readonly cancelUrl: string;

  constructor(config: StripeCheckoutConfig, sessions?: CheckoutSessionCreator) {
    this.priceId = config.priceId;
    this.successUrl = config.successUrl;
    this.cancelUrl = config.cancelUrl;

    if (sessions) {
      this.sessions = sessions;
      return;
    }

    const stripe = new Stripe(config.secretKey, {
      timeout: CHECKOUT_TIMEOUT_MS,
      maxNetworkRetries: 0,
    });
    this.sessions = {
      create: (params) => stripe.checkout.sessions.create(params),
    };
  }

  async create({ clientReferenceId, customerEmail }: CheckoutRequest): Promise<CheckoutSession> {
    let session: Pick<Stripe.Checkout.Session, 'url'>;
    try {
      session = await this.sessions.create({
        mode: 'payment',
        line_items: [{ price: this.priceId, quantity: 1 }],
        success_url: this.successUrl,
        cancel_url: this.cancelUrl,
        client_reference_id: clientReferenceId,
        customer_email: customerEmail,
      });
    } catch (error) {
      checkoutFailed(checkoutErrorLog(error));
    }

    // A sessão sem URL não serve ao cliente; o objeto em si pode trazer o e-mail, então não vai ao log.
    if (!session.url) checkoutFailed({ type: 'missing_url' });

    return { url: session.url };
  }
}
