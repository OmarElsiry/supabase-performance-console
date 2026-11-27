import assert from 'node:assert/strict';
import test from 'node:test';
import { ValidationError } from '../errors';
import {
  computeLatencyPercentiles,
  extractBearerToken,
  isOriginAllowed,
  validateColumnList,
  validatePagination,
  validateTableName,
} from '../validation';

test('validateTableName accepts safe snake_case identifiers and blocks SQL injection', () => {
  assert.equal(validateTableName('user_profiles'), 'user_profiles');
  assert.equal(validateTableName('records', ['records', 'orders']), 'records');

  assert.throws(() => validateTableName('records; DROP TABLE users;--'), ValidationError);
  assert.throws(() => validateTableName('public.records'), ValidationError);
  assert.throws(() => validateTableName('secrets', ['records']), ValidationError);
});

test('validateColumnList enforces explicit projections and rejects wildcard SELECT *', () => {
  assert.deepEqual(validateColumnList(undefined), ['id', 'created_at']);
  assert.deepEqual(validateColumnList('id, title, created_at, id'), ['id', 'title', 'created_at']);

  assert.throws(() => validateColumnList('*'), ValidationError);
  assert.throws(() => validateColumnList('id, *'), ValidationError);
  assert.throws(() => validateColumnList('id, bad-col'), ValidationError);
});

test('validatePagination parses valid queries and enforces bounds', () => {
  const parsed = validatePagination({
    limit: '50',
    orderBy: 'updated_at',
    ascending: 'true',
    select: 'id,title',
    cursor: '2026-01-01T00:00:00Z',
  });
  assert.equal(parsed.limit, 50);
  assert.equal(parsed.orderBy, 'updated_at');
  assert.equal(parsed.ascending, true);
  assert.deepEqual(parsed.columns, ['id', 'title']);
  assert.equal(parsed.cursor, '2026-01-01T00:00:00Z');

  assert.throws(() => validatePagination({ limit: '500' }), ValidationError);
  assert.throws(() => validatePagination({ orderBy: 'created_at DESC;--' }), ValidationError);
});

test('extractBearerToken parses only well-formed 3-part JWT Bearer tokens', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature_part';
  assert.equal(extractBearerToken(`Bearer ${jwt}`), jwt);
  assert.equal(extractBearerToken('Bearer not-a-jwt'), null);
  assert.equal(extractBearerToken('Basic abc123'), null);
  assert.equal(extractBearerToken(undefined), null);
});

test('isOriginAllowed strictly enforces allowlist and rejects invalid schemes', () => {
  const allow = ['http://localhost:3000', 'https://app.example.com'];
  assert.equal(isOriginAllowed(undefined, allow), true);
  assert.equal(isOriginAllowed('http://localhost:3000', allow), true);
  assert.equal(isOriginAllowed('https://app.example.com', allow), true);
  assert.equal(isOriginAllowed('https://evil.example.com', allow), false);
  assert.equal(isOriginAllowed('javascript:alert(1)', allow), false);
});

test('computeLatencyPercentiles calculates min, avg, p50, p95, and max accurately', () => {
  assert.deepEqual(computeLatencyPercentiles([]), {
    count: 0,
    minMs: 0,
    avgMs: 0,
    p50Ms: 0,
    p95Ms: 0,
    maxMs: 0,
  });

  const stats = computeLatencyPercentiles([10, 20, 30, 40, 100]);
  assert.equal(stats.count, 5);
  assert.equal(stats.minMs, 10);
  assert.equal(stats.avgMs, 40);
  assert.equal(stats.p50Ms, 30);
  assert.equal(stats.p95Ms, 100);
  assert.equal(stats.maxMs, 100);
});
