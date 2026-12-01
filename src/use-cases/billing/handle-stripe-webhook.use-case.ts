import { AppError } from '../../errors/app-error.ts';
import type { UserRepository } from '../../repositories/user.repository.ts';
import { PG_INT_MAX } from '../../schemas/common.schema.ts';
import type { WebhookVerifier } from '../../utils/webhook-verifier.ts';
import type { UseCase } from '../use-case.ts';

export type HandleStripeWebhookInput = {
  rawBody: Buffer;
  signature: string;
};

// Mesma forma de id da URL: dígitos sem zero à esquerda, dentro do integer do Postgres.
const USER_ID_PATTERN = /^[1-9]\d*$/;

function parseUserId(clientReferenceId: string): number | null {
  if (!USER_ID_PATTERN.test(clientReferenceId)) return null;
  const userId = Number(clientReferenceId);
  if (userId > PG_INT_MAX) return null;
  return userId;
}

/**
 * Confere o webhook e, se o `client_reference_id` for um id de usuário, marca esse usuário
 * como premium. O acesso começa aqui, não no redirect da URL de sucesso.
 */
export class HandleStripeWebhookUseCase implements UseCase<HandleStripeWebhookInput, void> {
  private readonly verifier: WebhookVerifier;
  private readonly userRepository: UserRepository;

  constructor(verifier: WebhookVerifier, userRepository: UserRepository) {
    this.verifier = verifier;
    this.userRepository = userRepository;
  }

  async execute({ rawBody, signature }: HandleStripeWebhookInput): Promise<void> {
    const { clientReferenceId } = this.verifier.verifyCompletedCheckout(rawBody, signature);
    const userId = parseUserId(clientReferenceId);

    // Vazio já é 400 no verifier. Id que não é de usuário também, antes de qualquer gravação.
    if (userId === null) {
      throw new AppError('VALIDATION_ERROR', 'Invalid client reference');
    }

    // Usuário inexistente não é erro: uma resposta 4xx faria o Stripe reenviar sem nada a corrigir.
    await this.userRepository.markPremium(userId);
  }
}
