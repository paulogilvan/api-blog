import type { LikeRepository } from '../../repositories/like.repository.ts';
import type { PostRepository } from '../../repositories/post.repository.ts';
import { ensurePostVisible, postNotFound } from '../posts/post-ownership.ts';
import type { UseCase } from '../use-case.ts';
import type { LikesCountRecord } from './likes-count.ts';

export type LikePostInput = { postId: number; userId: number; viewerIsPremium: boolean };

export class LikePostUseCase implements UseCase<LikePostInput, LikesCountRecord> {
  private readonly likeRepository: LikeRepository;
  private readonly postRepository: PostRepository;

  constructor(likeRepository: LikeRepository, postRepository: PostRepository) {
    this.likeRepository = likeRepository;
    this.postRepository = postRepository;
  }

  async execute({ postId, userId, viewerIsPremium }: LikePostInput): Promise<LikesCountRecord> {
    // Antes do insert: post premium invisível não ganha like (e não vira 200).
    await ensurePostVisible(this.postRepository, postId, viewerIsPremium);

    const postExists = await this.likeRepository.add({ postId, userId });

    if (!postExists) throw postNotFound();

    const likesCount = await this.likeRepository.countByPostId(postId);
    return { likesCount };
  }
}
