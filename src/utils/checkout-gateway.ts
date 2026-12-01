export type CheckoutRequest = { clientReferenceId: string; customerEmail: string };

export type CheckoutSession = { url: string };

/**
 * Abstração do checkout: o use case depende só disto, nunca do Stripe.
 * Price e URLs de retorno ficam na configuração do adapter, não vêm de quem chama.
 */
export interface CheckoutGateway {
  create(request: CheckoutRequest): Promise<CheckoutSession>;
}
