import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import {
  AuthenticationError,
  AuthorizationError,
  ConfigurationError,
  DatabaseError,
  formatErrorResponse,
  normalizeError,
  normalizeSupabaseError,
  NotFoundError,
  RateLimitError,
  UpstreamTimeoutError,
  ValidationError,
} from '../errors';

test('AppError subclasses expose deterministic status codes and retryable flags', () => {
  assert.equal(new ValidationError('bad input').statusCode, 400);
  assert.equal(new AuthenticationError().statusCode, 401);
  assert.equal(new AuthorizationError().statusCode, 403);
  assert.equal(new NotFoundError().statusCode, 404);
  assert.equal(new RateLimitError(12).statusCode, 429);
  assert.equal(new RateLimitError(12).retryable, true);
  assert.equal(new UpstreamTimeoutError('Query', 5000).statusCode, 504);
  assert.equal(new DatabaseError('db fail', true).statusCode, 503);
  assert.equal(new ConfigurationError('missing env').statusCode, 503);
});

test('normalizeSupabaseError maps PostgreSQL and PostgREST codes safely', () => {
  assert.equal(normalizeSupabaseError({ code: '42501' }).code, 'AUTHORIZATION_ERROR');
  assert.equal(normalizeSupabaseError({ code: 'PGRST301' }).code, 'AUTHENTICATION_ERROR');
  assert.equal(normalizeSupabaseError({ code: 'PGRST116' }).code, 'NOT_FOUND');
  assert.equal(normalizeSupabaseError({ code: '23505' }).code, 'CONFLICT');
  assert.equal(normalizeSupabaseError({ code: '23503' }).code, 'VALIDATION_ERROR');
  assert.equal(normalizeSupabaseError({ code: '42P01' }).code, 'NOT_FOUND');

  const transient = normalizeSupabaseError({ code: '57014' });
  assert.equal(transient.code, 'DATABASE_ERROR');
  assert.equal(transient.retryable, true);
  assert.equal(transient.statusCode, 503);
});

test('normalizeError converts ZodError into structured ValidationError details', () => {
  const schema = z.object({ limit: z.number().int().min(1) });
  const parsed = schema.safeParse({ limit: 0 });
  assert.equal(parsed.success, false);

  const normalized = normalizeError(parsed.error);
  assert.equal(normalized.code, 'VALIDATION_ERROR');
  assert.equal(normalized.statusCode, 400);
  assert.equal(normalized.details?.[0]?.field, 'limit');
});

test('formatErrorResponse redacts internal 500 error details in production mode', () => {
  const internal = new Error('SELECT password_hash FROM secret_table failed');
  const prod = formatErrorResponse(internal, 'req-prod-1', true);
  assert.equal(prod.statusCode, 500);
  assert.equal(prod.body.error.code, 'INTERNAL_ERROR');
  assert.equal(prod.body.error.requestId, 'req-prod-1');
  assert.ok(!prod.body.error.message.includes('secret_table'));

  const dev = formatErrorResponse(internal, 'req-dev-1', false);
  assert.ok(dev.body.error.message.includes('secret_table'));
});
