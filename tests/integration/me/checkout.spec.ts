import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.ts';
import { pool } from '../../../src/db/index.ts';
import { resetDatabase } from '../../helpers/database.ts';

const app = createApp();

function checkout(authorization?: string) {
  const req = request(app).post('/api/me/checkout');
  if (authorization !== undefined) req.set('Authorization', authorization);
  return req;
}

describe('POST /api/me/checkout', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await pool.end();
  });

  describe('authentication', () => {
    const cases: Array<[string, string | undefined]> = [
      ['header is missing', undefined],
      ['token is malformed', 'Bearer not-a-token'],
      ['token does not exist', `Bearer ${'a'.repeat(64)}`],
    ];

    it.each(cases)('returns 401 when %s', async (_label, authorization) => {
      const response = await checkout(authorization);

      expect(response.status).toBe(401);
      expect(response.body).toEqual({
        error: { code: 'UNAUTHORIZED', message: 'Missing or invalid token' },
      });
    });
  });
});
