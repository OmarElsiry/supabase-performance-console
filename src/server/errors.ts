import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'AUTHENTICATION_ERROR'
  | 'AUTHORIZATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMIT_EXCEEDED'
  | 'UPSTREAM_TIMEOUT'
  | 'DATABASE_ERROR'
  | 'CONFIGURATION_ERROR'
  | 'INTERNAL_ERROR';

export interface ErrorDetail {
  field?: string;
  issue: string;
}

export interface NormalizedErrorPayload {
  error: {
    code: ErrorCode;
    message: string;
    statusCode: number;
    requestId: string;
    timestamp: string;
    retryable: boolean;
    details?: ErrorDetail[];
  };
}

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly details?: ErrorDetail[];
  public readonly exposeMessage: boolean;

  constructor(params: {
    code: ErrorCode;
    message: string;
    statusCode: number;
    retryable?: boolean;
    details?: ErrorDetail[];
    exposeMessage?: boolean;
    cause?: unknown;
  }) {
    super(params.message, params.cause ? { cause: params.cause } : undefined);
    this.name = 'AppError';
    this.code = params.code;
    this.statusCode = params.statusCode;
    this.retryable = params.retryable ?? false;
    this.details = params.details;
    this.exposeMessage = params.exposeMessage ?? params.statusCode < 500;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: ErrorDetail[]) {
    super({
      code: 'VALIDATION_ERROR',
      message,
      statusCode: 400,
      retryable: false,
      details,
      exposeMessage: true,
    });
    this.name = 'ValidationError';
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication is required to access this resource.') {
    super({
      code: 'AUTHENTICATION_ERROR',
      message,
      statusCode: 401,
      retryable: false,
      exposeMessage: true,
    });
    this.name = 'AuthenticationError';
  }
}

export class AuthorizationError extends AppError {
  constructor(message = 'You do not have permission to perform this action.') {
    super({
      code: 'AUTHORIZATION_ERROR',
      message,
      statusCode: 403,
      retryable: false,
      exposeMessage: true,
    });
    this.name = 'AuthorizationError';
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'The requested resource was not found.') {
    super({
      code: 'NOT_FOUND',
      message,
      statusCode: 404,
      retryable: false,
      exposeMessage: true,
    });
    this.name = 'NotFoundError';
  }
}

export class RateLimitError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = 'Too many requests. Please slow down and try again.') {
    super({
      code: 'RATE_LIMIT_EXCEEDED',
      message,
      statusCode: 429,
      retryable: true,
      exposeMessage: true,
    });
    this.name = 'RateLimitError';
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}

export class UpstreamTimeoutError extends AppError {
  constructor(operation: string, timeoutMs: number) {
    super({
      code: 'UPSTREAM_TIMEOUT',
      message: `${operation} timed out after ${timeoutMs}ms.`,
      statusCode: 504,
      retryable: true,
      exposeMessage: true,
    });
    this.name = 'UpstreamTimeoutError';
  }
}

export class DatabaseError extends AppError {
  constructor(message = 'A database error occurred while completing the request.', retryable = false, cause?: unknown) {
    super({
      code: 'DATABASE_ERROR',
      message,
      statusCode: retryable ? 503 : 500,
      retryable,
      exposeMessage: false,
      cause,
    });
    this.name = 'DatabaseError';
  }
}

export class ConfigurationError extends AppError {
  constructor(message: string) {
    super({
      code: 'CONFIGURATION_ERROR',
      message,
      statusCode: 503,
      retryable: false,
      exposeMessage: true,
    });
    this.name = 'ConfigurationError';
  }
}

export interface PostgrestLikeError {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
  status?: number;
}

/**
 * Translates PostgreSQL / PostgREST error codes into safe, deterministic AppError instances
 * without exposing raw SQL schema details to external clients.
 */
export function normalizeSupabaseError(err: PostgrestLikeError): AppError {
  const pgCode = err.code ?? '';

  if (pgCode === '42501' || err.status === 403) {
    return new AuthorizationError('Row-Level Security policy denied access to the requested records.');
  }
  if (pgCode === 'PGRST301' || pgCode === 'PGRST302' || err.status === 401) {
    return new AuthenticationError('Supabase JWT token is missing, invalid, or expired.');
  }
  if (pgCode === 'PGRST116') {
    return new NotFoundError('Requested record was not found.');
  }
  if (pgCode === '23505') {
    return new AppError({
      code: 'CONFLICT',
      message: 'A record with the same unique key already exists.',
      statusCode: 409,
      retryable: false,
      exposeMessage: true,
      cause: err,
    });
  }
  if (pgCode === '23503' || pgCode === '22P02' || pgCode === '23514' || pgCode === 'PGRST204') {
    return new ValidationError('Request parameters failed database schema or constraint validation.');
  }
  if (pgCode === '42P01' || pgCode === 'PGRST205') {
    return new NotFoundError('Target database table or view does not exist in the configured schema.');
  }
  if (pgCode === '57014' || pgCode === '53300' || pgCode === '08006' || (err.status !== undefined && err.status >= 500)) {
    return new DatabaseError('Supabase database is temporarily busy or unreachable. Please retry.', true, err);
  }

  return new DatabaseError('Unable to complete database query.', false, err);
}

/**
 * Normalizes any thrown value (AppError, ZodError, native Error, unknown) into an AppError.
 */
export function normalizeError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }

  if (err instanceof ZodError) {
    const details: ErrorDetail[] = err.issues.map((issue) => ({
      field: issue.path.length > 0 ? issue.path.join('.') : undefined,
      issue: issue.message,
    }));
    return new ValidationError('Request validation failed.', details);
  }

  if (err && typeof err === 'object' && 'code' in err && typeof (err as PostgrestLikeError).code === 'string') {
    const code = (err as PostgrestLikeError).code!;
    if (code.startsWith('PGRST') || /^[0-9A-Z]{5}$/.test(code)) {
      return normalizeSupabaseError(err as PostgrestLikeError);
    }
  }

  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    return new ValidationError('Malformed JSON payload in request body.');
  }

  return new AppError({
    code: 'INTERNAL_ERROR',
    message: err instanceof Error ? err.message : 'An unexpected server error occurred.',
    statusCode: 500,
    retryable: false,
    exposeMessage: false,
    cause: err,
  });
}

/**
 * Builds a consistent JSON error envelope, redacting internal messages in production.
 */
export function formatErrorResponse(
  err: unknown,
  requestId: string,
  isProduction = process.env.NODE_ENV === 'production',
): { statusCode: number; body: NormalizedErrorPayload } {
  const normalized = normalizeError(err);
  const safeMessage =
    normalized.exposeMessage || !isProduction
      ? normalized.message
      : 'An internal server error occurred. Use the requestId when contacting support.';

  return {
    statusCode: normalized.statusCode,
    body: {
      error: {
        code: normalized.code,
        message: safeMessage,
        statusCode: normalized.statusCode,
        requestId,
        timestamp: new Date().toISOString(),
        retryable: normalized.retryable,
        ...(normalized.details && normalized.details.length > 0 ? { details: normalized.details } : {}),
      },
    },
  };
}

export function notFoundMiddleware(req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(`Endpoint ${req.method} ${req.path} does not exist.`));
}

export function errorHandlerMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = (res.locals.requestId as string | undefined) ?? 'unknown';
  const normalized = normalizeError(err);

  if (normalized instanceof RateLimitError) {
    res.setHeader('Retry-After', String(normalized.retryAfterSeconds));
  }

  const { statusCode, body } = formatErrorResponse(normalized, requestId);

  if (statusCode >= 500) {
    console.error(`[${requestId}] ${req.method} ${req.path} -> ${statusCode} ${normalized.code}:`, normalized.message);
  }

  res.status(statusCode).json(body);
}
