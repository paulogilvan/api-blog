export type CompletedCheckout = { clientReferenceId: string };

/**
 * Confere a assinatura do webhook e devolve o checkout concluído.
 * O segredo fica no adapter, como o price do checkout.
 */
export interface WebhookVerifier {
  verifyCompletedCheckout(rawBody: Buffer, signature: string): CompletedCheckout;
}
