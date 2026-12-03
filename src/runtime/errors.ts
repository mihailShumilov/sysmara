/**
 * @module runtime/errors
 * Structured error classes for the SysMARA runtime. Each error maps to an HTTP
 * status code and machine-readable error code, enabling consistent API error
 * responses across all capabilities.
 */

/**
 * Base error class for all SysMARA application errors.
 * Carries an HTTP status code and a machine-readable error code so that the
 * server can translate domain errors into structured JSON responses.
 *
 * @example
 * ```ts
 * throw new SysmaraError('QUOTA_EXCEEDED', 'Storage quota exceeded', 429, { limit: 100 });
 * ```
 */
export class SysmaraError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  /**
   * Creates a new SysmaraError.
   *
   * @param code - Machine-readable error code (e.g. `'NOT_FOUND'`, `'VALIDATION_ERROR'`).
   * @param message - Human-readable error description.
   * @param statusCode - HTTP status code to return in API responses. Defaults to `500`.
   * @param details - Optional additional context about the error (e.g. field-level validation failures).
   * @param options - Standard error options; `cause` keeps the underlying error
   *   (it is logged, never sent to clients).
   */
  constructor(
    code: string,
    message: string,
    statusCode: number = 500,
    details?: Record<string, unknown>,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'SysmaraError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * Error indicating that a requested resource was not found.
 * Maps to HTTP 404 with error code `NOT_FOUND`.
 */
export class NotFoundError extends SysmaraError {
  /**
   * @param message - Description of what was not found. Defaults to `'Not found'`.
   */
  constructor(message = 'Not found') {
    super('NOT_FOUND', message, 404);
  }
}

/**
 * Error indicating that input validation failed.
 * Maps to HTTP 400 with error code `VALIDATION_ERROR`.
 */
export class ValidationError extends SysmaraError {
  /**
   * @param message - Description of the validation failure.
   * @param details - Optional field-level or rule-level validation details.
   * @param options - Standard error options (`cause`).
   */
  constructor(message: string, details?: Record<string, unknown>, options?: ErrorOptions) {
    super('VALIDATION_ERROR', message, 400, details, options);
  }
}

/**
 * Error indicating that the actor lacks permission for the requested operation.
 * Maps to HTTP 403 with error code `FORBIDDEN`.
 */
export class ForbiddenError extends SysmaraError {
  /**
   * @param message - Description of the authorization failure. Defaults to `'Forbidden'`.
   */
  constructor(message = 'Forbidden') {
    super('FORBIDDEN', message, 403);
  }
}

/**
 * Error indicating that the request conflicts with the current state of a
 * resource (e.g. a duplicate unique value or a foreign-key reference).
 * Maps to HTTP 409 with error code `CONFLICT`.
 */
export class ConflictError extends SysmaraError {
  /**
   * @param message - Description of the conflict. Defaults to `'Conflict'`.
   * @param details - Optional context (e.g. the violated constraint).
   * @param options - Standard error options (`cause`).
   */
  constructor(message = 'Conflict', details?: Record<string, unknown>, options?: ErrorOptions) {
    super('CONFLICT', message, 409, details, options);
  }
}

/**
 * Error indicating a malformed or invalid request.
 * Maps to HTTP 400 with error code `BAD_REQUEST`.
 */
export class BadRequestError extends SysmaraError {
  /**
   * @param message - Description of what is wrong with the request. Defaults to `'Bad request'`.
   */
  constructor(message = 'Bad request') {
    super('BAD_REQUEST', message, 400);
  }
}

/**
 * Error indicating that the request body exceeds the configured size limit.
 * Maps to HTTP 413 with error code `PAYLOAD_TOO_LARGE`.
 */
export class PayloadTooLargeError extends SysmaraError {
  /**
   * @param limit - The maximum allowed body size in bytes.
   */
  constructor(limit: number) {
    super('PAYLOAD_TOO_LARGE', `Request body exceeds the ${limit}-byte limit`, 413, { limit });
  }
}

/**
 * Error indicating that a capability has no implementation yet. Custom
 * capabilities (no CRUD verb and no declared `operation`) have no generic
 * behaviour: `sysmara start` and the scaffolded handler answer this until the
 * handler is written. Maps to HTTP 501 with error code `NOT_IMPLEMENTED`.
 */
export class NotImplementedError extends SysmaraError {
  /**
   * @param capability - The capability that is not implemented.
   */
  constructor(capability: string) {
    super(
      'NOT_IMPLEMENTED',
      `Capability "${capability}" is not implemented: it has no generic behaviour (declare an 'operation' or implement its handler)`,
      501,
      { capability },
    );
  }
}

/**
 * Error indicating that a write would break an invariant. Raised before the
 * write, so nothing is stored. Maps to HTTP 422 with error code
 * `INVARIANT_VIOLATION`; `details` names the invariant.
 */
export class InvariantViolationError extends SysmaraError {
  /**
   * @param invariant - The violated invariant.
   * @param message - What is wrong (the violation's message).
   */
  constructor(invariant: string, message: string) {
    super('INVARIANT_VIOLATION', message, 422, { invariant });
  }
}
