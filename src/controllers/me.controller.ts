import type { RequestHandler } from 'express';
import { env } from '../env.ts';
import { toMeOutputDTO } from '../dtos/me-output.dto.ts';
import { AppError } from '../errors/app-error.ts';
import { getAuthenticatedUser } from '../middlewares/ensure-authenticated.ts';
import { DrizzleUserRepository } from '../repositories/drizzle-user.repository.ts';
import type { UserProfileRecord, UserRepository } from '../repositories/user.repository.ts';
import {
  CreateCheckoutUseCase,
  type CreateCheckoutInput,
  type CreateCheckoutResult,
} from '../use-cases/billing/create-checkout.use-case.ts';
import type { UseCase } from '../use-cases/use-case.ts';
import { GetMeUseCase, type GetMeInput } from '../use-cases/users/get-me.use-case.ts';
import {
  UpdateAvatarUseCase,
  type UpdateAvatarInput,
} from '../use-cases/users/update-avatar.use-case.ts';
import type { CheckoutGateway } from '../utils/checkout-gateway.ts';
import { DiskFileStorage } from '../utils/disk-file-storage.ts';
import type { FileStorage } from '../utils/file-storage.ts';
import type { ImageProcessor } from '../utils/image-processor.ts';
import { SharpImageProcessor } from '../utils/sharp-image-processor.ts';
import { StripeCheckoutGateway } from '../utils/stripe-checkout-gateway.ts';

// Composição: implementações concretas ligadas uma única vez, fora dos handlers.
const userRepository: UserRepository = new DrizzleUserRepository();
const imageProcessor: ImageProcessor = new SharpImageProcessor();
const fileStorage: FileStorage = new DiskFileStorage(env.UPLOAD_DIR);

const getMe: UseCase<GetMeInput, UserProfileRecord> = new GetMeUseCase(userRepository);
const updateAvatar: UseCase<UpdateAvatarInput, UserProfileRecord> = new UpdateAvatarUseCase(
  userRepository,
  imageProcessor,
  fileStorage,
);
const checkoutGateway: CheckoutGateway = new StripeCheckoutGateway({
  secretKey: env.STRIPE_SECRET_KEY,
  priceId: env.STRIP_PRICE_ID,
  successUrl: env.STRIPE_SUCCESS_URL,
  cancelUrl: env.STRIPE_CANCEL_URL,
});
const createCheckout: UseCase<CreateCheckoutInput, CreateCheckoutResult> = new CreateCheckoutUseCase(
  checkoutGateway,
);

export const getMeController: RequestHandler = async (req, res) => {
  const { id } = getAuthenticatedUser(req);

  const user = await getMe.execute({ userId: id });
  res.status(200).json(toMeOutputDTO(user));
};

export const updateAvatarController: RequestHandler = async (req, res) => {
  const { id } = getAuthenticatedUser(req);

  // Do arquivo, só os bytes seguem adiante: nome original e mimetype vêm do cliente.
  const image = req.file?.buffer;
  if (!image) throw new AppError('VALIDATION_ERROR', 'Image is required');

  const user = await updateAvatar.execute({ userId: id, image });
  res.status(200).json(toMeOutputDTO(user));
};

export const createCheckoutController: RequestHandler = async (req, res) => {
  const { id, email } = getAuthenticatedUser(req);

  const { url } = await createCheckout.execute({ userId: id, email });
  res.status(200).json({ url });
};
