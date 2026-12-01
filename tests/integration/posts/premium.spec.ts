import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.ts';
import { db, pool } from '../../../src/db/index.ts';
import { postLikes, posts, replies, users } from '../../../src/db/schema.ts';
import { createPost, registerUser } from '../../helpers/api.ts';
import { resetDatabase } from '../../helpers/database.ts';
import { clearEmailQueue, emailQueueJobCount } from '../../helpers/queue.ts';
import { listUploads, makeImage, resetUploads } from '../../helpers/uploads.ts';

const app = createApp();
const notFound = { error: { code: 'NOT_FOUND', message: 'Post not found' } };

async function markPremium(userId: number) {
  await db.update(users).set({ premium: true }).where(eq(users.id, userId));
}

async function createPremiumPost(token: string, body = { title: 'Secret', content: 'Hidden' }) {
  return request(app)
    .post('/api/posts')
    .set('Authorization', `Bearer ${token}`)
    .send({ ...body, premium: true });
}

describe('premium posts', () => {
  beforeEach(async () => {
    await resetDatabase();
    await resetUploads();
    await clearEmailQueue();
  });

  afterAll(async () => {
    await resetUploads();
    await pool.end();
  });

  describe('creating', () => {
    it('returns 403 when a non-premium user sends premium true and stores nothing', async () => {
      const { token } = await registerUser(app);

      const response = await createPremiumPost(token);

      expect(response.status).toBe(403);
      expect(response.body).toEqual({
        error: { code: 'FORBIDDEN', message: 'Only premium users can create premium posts' },
      });
      expect(await db.select().from(posts)).toEqual([]);
    });

    it('creates a public post when premium is omitted or false', async () => {
      const { token } = await registerUser(app);

      const omitted = await createPost(app, token, { title: 'Open', content: 'Visible' });
      const explicit = await request(app)
        .post('/api/posts')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Also open', content: 'Visible', premium: false });

      expect(omitted.premium).toBe(false);
      expect(explicit.status).toBe(201);
      expect(explicit.body.premium).toBe(false);

      const list = await request(app).get('/api/posts');
      expect(list.body.data.map((post: { title: string }) => post.title).sort()).toEqual([
        'Also open',
        'Open',
      ]);
    });

    it('lets a premium user create a premium post and a public one', async () => {
      const { token, user } = await registerUser(app);
      await markPremium(user.id);

      const premium = await createPremiumPost(token);
      const publicPost = await request(app)
        .post('/api/posts')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Open', content: 'Visible', premium: false });

      expect(premium.status).toBe(201);
      expect(premium.body).toMatchObject({
        title: 'Secret',
        premium: true,
        author: { id: user.id, name: user.name },
      });
      expect(publicPost.status).toBe(201);
      expect(publicPost.body.premium).toBe(false);

      const anonymous = await request(app).get('/api/posts');
      expect(anonymous.body.data.map((post: { title: string }) => post.title)).toEqual(['Open']);

      const hidden = await request(app).get(`/api/posts/${premium.body.id}`);
      expect(hidden.status).toBe(404);
      expect(hidden.body).toEqual(notFound);
    });

    it('returns 400 when premium is not a boolean', async () => {
      const { token } = await registerUser(app);

      const response = await request(app)
        .post('/api/posts')
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Open', content: 'Visible', premium: 'true' });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(await db.select().from(posts)).toEqual([]);
    });
  });

  describe('updating', () => {
    it('returns 400 when premium is sent and keeps the flag', async () => {
      const { token, user } = await registerUser(app);
      await markPremium(user.id);
      const created = await createPremiumPost(token);

      const response = await request(app)
        .put(`/api/posts/${created.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Renamed', premium: false });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      const [stored] = await db.select().from(posts).where(eq(posts.id, created.body.id));
      expect(stored).toMatchObject({ title: 'Secret', premium: true });
    });
  });

  describe('visibility', () => {
    it('lists premium posts only for a premium viewer, in the same order, with matching totals', async () => {
      const author = await registerUser(app);
      const reader = await registerUser(app, { email: 'reader@example.com', name: 'Reader' });
      const member = await registerUser(app, { email: 'member@example.com', name: 'Member' });
      await markPremium(member.user.id);
      const base = Date.UTC(2026, 0, 1);
      await db.insert(posts).values([
        {
          title: 'Public old',
          content: 'a',
          authorId: author.user.id,
          premium: false,
          createdAt: new Date(base),
        },
        {
          title: 'Secret',
          content: 'b',
          authorId: author.user.id,
          premium: true,
          createdAt: new Date(base + 60_000),
        },
        {
          title: 'Public new',
          content: 'c',
          authorId: author.user.id,
          premium: false,
          createdAt: new Date(base + 120_000),
        },
      ]);

      const anonymous = await request(app).get('/api/posts');
      const asReader = await request(app)
        .get('/api/posts')
        .set('Authorization', `Bearer ${reader.token}`);
      const asMember = await request(app)
        .get('/api/posts')
        .set('Authorization', `Bearer ${member.token}`);

      const titles = (body: { data: { title: string }[] }) => body.data.map((post) => post.title);
      expect(titles(anonymous.body)).toEqual(['Public new', 'Public old']);
      expect(titles(asReader.body)).toEqual(['Public new', 'Public old']);
      expect(anonymous.body.meta).toEqual({ page: 1, limit: 10, total: 2, totalPages: 1 });
      expect(asReader.body.meta).toEqual(anonymous.body.meta);
      expect(titles(asMember.body)).toEqual(['Public new', 'Secret', 'Public old']);
      expect(asMember.body.data.map((post: { premium: boolean }) => post.premium)).toEqual([
        false,
        true,
        false,
      ]);
      expect(asMember.body.meta).toEqual({ page: 1, limit: 10, total: 3, totalPages: 1 });
    });

    it('returns 401 when the list is called with an invalid Authorization header', async () => {
      const author = await registerUser(app);
      await db.insert(posts).values({
        title: 'Secret',
        content: 'b',
        authorId: author.user.id,
        premium: true,
      });

      const malformed = await request(app).get('/api/posts').set('Authorization', 'Bearer nope');
      const unknown = await request(app)
        .get('/api/posts')
        .set('Authorization', `Bearer ${'a'.repeat(64)}`);

      expect(malformed.status).toBe(401);
      expect(malformed.body.error.code).toBe('UNAUTHORIZED');
      expect(malformed.text).not.toContain('Secret');
      expect(unknown.status).toBe(401);
      expect(unknown.text).not.toContain('Secret');
    });

    it('hides a premium post from anonymous and non-premium readers and shows it to a premium one', async () => {
      const owner = await registerUser(app);
      await markPremium(owner.user.id);
      const created = await createPremiumPost(owner.token);
      const reader = await registerUser(app, { email: 'reader@example.com' });

      const anonymous = await request(app).get(`/api/posts/${created.body.id}`);
      const asReader = await request(app)
        .get(`/api/posts/${created.body.id}`)
        .set('Authorization', `Bearer ${reader.token}`);
      const asOwner = await request(app)
        .get(`/api/posts/${created.body.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(anonymous.status).toBe(404);
      expect(anonymous.body).toEqual(notFound);
      expect(asReader.status).toBe(404);
      expect(asReader.body).toEqual(notFound);
      expect(asOwner.status).toBe(200);
      expect(asOwner.body).toMatchObject({ id: created.body.id, premium: true, likedByMe: false });
    });
  });

  describe('mutations on a hidden premium post', () => {
    async function hiddenPost() {
      const owner = await registerUser(app);
      await markPremium(owner.user.id);
      const created = await createPremiumPost(owner.token);
      const reader = await registerUser(app, { email: 'reader@example.com', name: 'Reader' });
      return { owner, reader, postId: created.body.id as number };
    }

    it('returns 404 for like and unlike and does not store a like', async () => {
      const { reader, postId } = await hiddenPost();

      const like = await request(app)
        .post(`/api/posts/${postId}/likes`)
        .set('Authorization', `Bearer ${reader.token}`);
      const unlike = await request(app)
        .delete(`/api/posts/${postId}/likes`)
        .set('Authorization', `Bearer ${reader.token}`);

      expect(like.status).toBe(404);
      expect(like.body).toEqual(notFound);
      expect(unlike.status).toBe(404);
      expect(unlike.body).toEqual(notFound);
      expect(await db.select().from(postLikes).where(eq(postLikes.postId, postId))).toEqual([]);
    });

    it('returns 404 for a reply and does not store it or enqueue e-mail', async () => {
      const { reader, postId } = await hiddenPost();

      const response = await request(app)
        .post(`/api/posts/${postId}/replies`)
        .set('Authorization', `Bearer ${reader.token}`)
        .send({ content: 'I should not see this' });

      expect(response.status).toBe(404);
      expect(response.body).toEqual(notFound);
      expect(await db.select().from(replies).where(eq(replies.postId, postId))).toEqual([]);
      expect(await emailQueueJobCount()).toBe(0);
    });

    it('returns 404 for update, delete and image upload instead of 403', async () => {
      const { owner, reader, postId } = await hiddenPost();

      const update = await request(app)
        .put(`/api/posts/${postId}`)
        .set('Authorization', `Bearer ${reader.token}`)
        .send({ title: 'Hacked' });
      const remove = await request(app)
        .delete(`/api/posts/${postId}`)
        .set('Authorization', `Bearer ${reader.token}`);
      const image = await request(app)
        .put(`/api/posts/${postId}/image`)
        .set('Authorization', `Bearer ${reader.token}`)
        .attach('image', await makeImage(), 'photo.png');

      expect(update.status).toBe(404);
      expect(update.body).toEqual(notFound);
      expect(remove.status).toBe(404);
      expect(remove.body).toEqual(notFound);
      expect(image.status).toBe(404);
      expect(image.body).toEqual(notFound);
      expect(await listUploads('posts')).toEqual([]);

      const stillThere = await request(app)
        .get(`/api/posts/${postId}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(stillThere.status).toBe(200);
      expect(stillThere.body.title).toBe('Secret');
    });

    it('lets the premium owner update and delete the post, and another premium user like it', async () => {
      const { owner, postId } = await hiddenPost();
      const member = await registerUser(app, { email: 'member@example.com' });
      await markPremium(member.user.id);

      const update = await request(app)
        .put(`/api/posts/${postId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ title: 'Still secret' });
      const like = await request(app)
        .post(`/api/posts/${postId}/likes`)
        .set('Authorization', `Bearer ${member.token}`);
      const remove = await request(app)
        .delete(`/api/posts/${postId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(update.status).toBe(200);
      expect(update.body).toMatchObject({ title: 'Still secret', premium: true });
      expect(like.status).toBe(200);
      expect(like.body).toEqual({ likes: 1 });
      expect(remove.status).toBe(204);
    });
  });
});
