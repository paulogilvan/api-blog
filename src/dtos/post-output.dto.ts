import type { PostWithAuthorRecord } from '../repositories/post.repository.ts';
import type { PostDetailRecord } from '../use-cases/posts/get-post.use-case.ts';
import type { ListPostsOutput } from '../use-cases/posts/list-posts.use-case.ts';
import { toReplyOutputDTO, type ReplyOutputDTO } from './reply-output.dto.ts';
import { toUploadUrl } from './upload-url.ts';

/** Formato público de um post na API (`PostSummary` do contrato): listagem, criação e edição. */
export type PostOutputDTO = {
  id: number;
  title: string;
  content: string;
  premium: boolean;
  /** URL pública da imagem (`/uploads/posts/<uuid>.webp`) ou `null`. */
  imageUrl: string | null;
  /** ISO 8601 */
  createdAt: string;
  author: { id: number; name: string };
  likesCount: number;
  repliesCount: number;
};

/** Post individual (`PostDetail` do contrato): `GET /posts/:id`. */
export type PostDetailOutputDTO = PostOutputDTO & {
  likedByMe: boolean;
  replies: ReplyOutputDTO[];
};

export type PaginationMetaDTO = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export type PostListOutputDTO = { data: PostOutputDTO[]; meta: PaginationMetaDTO };

// Escolhe os campos explicitamente: nada além disso vai para a resposta.
export function toPostOutputDTO(post: PostWithAuthorRecord): PostOutputDTO {
  return {
    id: post.id,
    title: post.title,
    content: post.content,
    premium: post.premium,
    // O caminho interno em disco não sai na API, só a URL pública.
    imageUrl: toUploadUrl(post.imagePath),
    createdAt: post.createdAt.toISOString(),
    author: { id: post.author.id, name: post.author.name },
    likesCount: post.likesCount,
    repliesCount: post.repliesCount,
  };
}

export function toPostDetailOutputDTO(post: PostDetailRecord): PostDetailOutputDTO {
  return {
    ...toPostOutputDTO(post),
    likedByMe: post.likedByMe,
    replies: post.replies.map(toReplyOutputDTO),
  };
}

export function toPostListOutputDTO(
  { posts, total, limit }: ListPostsOutput,
  page: number,
): PostListOutputDTO {
  return {
    data: posts.map(toPostOutputDTO),
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}
