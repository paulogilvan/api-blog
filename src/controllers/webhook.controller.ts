import type { RequestHandler } from 'express';
import { env } from '../env.ts';
import { AppError } from '../errors/app-error.ts';
import { DrizzleUserRepository } from '../repositories/drizzle-user.repository.ts';
import type { UserRepository } from '../repositories/user.repository.ts';
import {
  HandleStripeWebhookUseCase,
  type HandleStripeWebhookInput,
} from '../use-cases/billing/handle-stripe-webhook.use-case.ts';
import type { UseCase } from '../use-cases/use-case.ts';
import { StripeWebhookVerifier } from '../utils/stripe-webhook-verifier.ts';
import type { WebhookVerifier } from '../utils/webhook-verifier.ts';

const webhookVerifier: WebhookVerifier = new StripeWebhookVerifier(env.STRIPE_WEBHOOK_SECRET);
const userRepository: UserRepository = new DrizzleUserRepository();
const handleStripeWebhook: UseCase<HandleStripeWebhookInput, void> = new HandleStripeWebhookUseCase(
  webhookVerifier,
  userRepository,
);

export const stripeWebhookController: RequestHandler = async (req, res) => {
  const signature = req.header('stripe-signature');
  if (!signature) throw new AppError('VALIDATION_ERROR', 'Missing Stripe signature');

  // Sem o Buffer, o JSON já foi reescrito e a assinatura não fecha.
  if (!Buffer.isBuffer(req.body)) {
    throw new AppError('VALIDATION_ERROR', 'Invalid webhook payload');
  }

  await handleStripeWebhook.execute({ rawBody: req.body, signature });

  res.sendStatus(200);
};
