import { Router } from 'express';
import { stripeWebhookController } from '../controllers/webhook.controller.ts';

export const webhookRoutes = Router();

// Sem token: o Stripe não tem sessão. A autenticidade é a assinatura, conferida no use case.
webhookRoutes.post('/stripe', stripeWebhookController);
