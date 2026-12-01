import { Router } from 'express';
import {
  createCheckoutController,
  getMeController,
  updateAvatarController,
} from '../controllers/me.controller.ts';
import { ensureAuthenticated } from '../middlewares/ensure-authenticated.ts';
import { singleImage } from '../middlewares/upload.ts';

export const meRoutes = Router();

meRoutes.get('/', ensureAuthenticated, getMeController);
// Autenticação antes do upload: requisição sem token é rejeitada sem ler o arquivo.
meRoutes.put('/avatar', ensureAuthenticated, singleImage(), updateAvatarController);
meRoutes.post('/checkout', ensureAuthenticated, createCheckoutController);
