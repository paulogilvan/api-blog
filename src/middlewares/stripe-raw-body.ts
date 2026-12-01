import type { RequestHandler } from 'express';
import express from 'express';
import { AppError } from '../errors/app-error.ts';

// Evento de checkout cabe folgado; o padrão do parser (100 KB) é curto para o objeto da sessão.
const MAX_WEBHOOK_BODY = '1mb';

/**
 * Body cru desta rota. A assinatura do Stripe é dos bytes recebidos: o `express.json()`
 * reformataria o JSON e a verificação falharia. Precisa rodar antes dele.
 * Erros do parser viram `AppError` aqui para o error handler não logar o corpo.
 */
export function stripeRawBody(): RequestHandler {
  const parse = express.raw({ type: 'application/json', limit: MAX_WEBHOOK_BODY });

  return (req, res, next) => {
    parse(req, res, (error?: unknown) => {
      if (error) {
        next(new AppError('VALIDATION_ERROR', 'Invalid webhook payload'));
        return;
      }
      next();
    });
  };
}
