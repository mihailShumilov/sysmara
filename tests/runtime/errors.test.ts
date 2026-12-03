import { describe, it, expect } from 'vitest';
import {
  SysmaraError,
  NotFoundError,
  ValidationError,
  ForbiddenError,
  BadRequestError,
  ConflictError,
  NotImplementedError,
} from '../../src/runtime/errors.js';

describe('SysmaraError', () => {
  it('has correct properties', () => {
    const err = new SysmaraError('TEST_ERROR', 'Something failed', 500, { detail: 'x' });
    expect(err.code).toBe('TEST_ERROR');
    expect(err.message).toBe('Something failed');
    expect(err.statusCode).toBe(500);
    expect(err.details).toEqual({ detail: 'x' });
    expect(err.name).toBe('SysmaraError');
    expect(err instanceof Error).toBe(true);
  });
});

describe('NotFoundError', () => {
  it('has 404 status', () => {
    const err = new NotFoundError();
    expect(err.statusCode).toBe(404);
    expect(err.code).toBe('NOT_FOUND');
  });
});

describe('ValidationError', () => {
  it('has 400 status', () => {
    const err = new ValidationError('Invalid email', { field: 'email' });
    expect(err.statusCode).toBe(400);
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.details).toEqual({ field: 'email' });
  });
});

describe('ForbiddenError', () => {
  it('has 403 status', () => {
    const err = new ForbiddenError();
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('FORBIDDEN');
  });
});

describe('BadRequestError', () => {
  it('has 400 status', () => {
    const err = new BadRequestError();
    expect(err.statusCode).toBe(400);
    expect(err.code).toBe('BAD_REQUEST');
  });
});

describe('ConflictError', () => {
  it('has 409 status and CONFLICT code', () => {
    const err = new ConflictError('Already exists', { constraint: 'unique' });
    expect(err.statusCode).toBe(409);
    expect(err.code).toBe('CONFLICT');
    expect(err.details).toEqual({ constraint: 'unique' });
    expect(err).toBeInstanceOf(SysmaraError);
    expect(new ConflictError().message).toBe('Conflict');
  });
});

describe('NotImplementedError', () => {
  it('has 501 status and names the capability', () => {
    const err = new NotImplementedError('reset_password');
    expect(err.statusCode).toBe(501);
    expect(err.code).toBe('NOT_IMPLEMENTED');
    expect(err.message).toContain('reset_password');
    expect(err.details).toEqual({ capability: 'reset_password' });
  });
});

describe('error causes', () => {
  it('SysmaraError keeps the standard cause without exposing it in details', () => {
    const root = new Error('socket closed');
    const err = new SysmaraError('UPSTREAM', 'upstream failed', 502, { service: 'billing' }, { cause: root });
    expect(err.cause).toBe(root);
    expect(err.details).toEqual({ service: 'billing' });
    expect(new SysmaraError('X', 'no cause').cause).toBeUndefined();
  });

  it('ValidationError and ConflictError pass a cause through', () => {
    const root = new Error('driver');
    expect(new ValidationError('bad', undefined, { cause: root }).cause).toBe(root);
    expect(new ConflictError('taken', { field: 'email' }, { cause: root }).cause).toBe(root);
  });
});
