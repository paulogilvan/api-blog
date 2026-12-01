import { AppError } from '../../errors/app-error.ts';
import type { PostRepository } from '../../repositories/post.repository.ts';

export type PostAuthor = { id: number; name: string };

export const postNotFound = () => new AppError('NOT_FOUND', 'Post not found');

/**
 * Post premium invisível para o consultante é 404, o mesmo de um id que não existe.
 * 403 revelaria que o id existe.
 */
export async function ensurePostVisible(
  postRepository: PostRepository,
  postId: number,
  includePremium: boolean,
): Promise<void> {
  const authorId = await postRepository.findAuthorId(postId, includePremium);
  if (authorId === null) throw postNotFound();
}

/** Garante que o post é visível para o usuário (404) e pertence a ele (403). */
export async function ensurePostOwnership(
  postRepository: PostRepository,
  postId: number,
  user: { id: number; premium: boolean },
  forbiddenMessage: string,
): Promise<void> {
  const authorId = await postRepository.findAuthorId(postId, user.premium);

  if (authorId === null) throw postNotFound();
  if (authorId !== user.id) throw new AppError('FORBIDDEN', forbiddenMessage);
}
