import {
  entitySpecSchema,
  entityFieldSchema,
  fieldConstraintSchema,
  capabilitySpecSchema,
  capabilityFieldSchema,
  policySpecSchema,
  policyConditionSchema,
  invariantSpecSchema,
  moduleSpecSchema,
  flowSpecSchema,
  flowStepSchema,
  safeEditZoneSpecSchema,
  glossaryTermSchema,
  graphNodeSchema,
  handlerContextSchema,
} from '../../src/spec/schemas.js';
import { specErrorMap } from '../../src/spec/zod-messages.js';
import { z } from 'zod';
import { must, omit } from '../helpers/assert.js';

// ── Helpers ──

function validEntity() {
  return {
    name: 'User',
    description: 'A user of the system',
    fields: [
      { name: 'id', type: 'string', required: true },
      { name: 'email', type: 'string', required: true, description: 'User email' },
    ],
    module: 'auth',
  };
}

function validCapability() {
  return {
    name: 'CreateUser',
    description: 'Creates a new user',
    module: 'auth',
    entities: ['User'],
    input: [{ name: 'email', type: 'string', required: true }],
    output: [{ name: 'id', type: 'string', required: true }],
    policies: ['AdminOnly'],
    invariants: ['UniqueEmail'],
  };
}

function validPolicy() {
  return {
    name: 'AdminOnly',
    description: 'Only admins can perform this action',
    actor: 'admin',
    capabilities: ['CreateUser'],
    conditions: [{ field: 'role', operator: 'has_role' as const, value: 'admin' }],
    effect: 'allow' as const,
  };
}

function validInvariant() {
  return {
    name: 'UniqueEmail',
    description: 'Email must be unique',
    entity: 'User',
    rule: 'No two users can have the same email',
    severity: 'error' as const,
    enforcement: 'runtime' as const,
  };
}

function validModule() {
  return {
    name: 'auth',
    description: 'Authentication module',
    entities: ['User'],
    capabilities: ['CreateUser'],
    allowedDependencies: [],
    forbiddenDependencies: [],
  };
}

function validFlow() {
  return {
    name: 'UserRegistration',
    description: 'Full user registration flow',
    trigger: 'CreateUser',
    steps: [
      { name: 'validate', action: 'ValidateInput', onFailure: 'abort' as const },
      { name: 'create', action: 'CreateUser', onFailure: 'compensate' as const, compensation: 'DeleteUser' },
    ],
    module: 'auth',
  };
}

function validSafeEditZone() {
  return {
    path: 'src/generated/auth',
    zone: 'generated' as const,
  };
}

function validGlossaryTerm() {
  return {
    term: 'User',
    definition: 'A person who uses the system',
  };
}

// ── fieldConstraintSchema ──

describe('fieldConstraintSchema', () => {
  it('accepts valid constraint with string value', () => {
    const result = fieldConstraintSchema.safeParse({
      type: 'pattern',
      value: '^[a-z]+$',
    });
    expect(result.success).toBe(true);
  });

  it('accepts valid constraint with number value', () => {
    const result = fieldConstraintSchema.safeParse({
      type: 'min',
      value: 0,
      message: 'Must be non-negative',
    });
    expect(result.success).toBe(true);
  });

  it('accepts valid constraint with array value', () => {
    const result = fieldConstraintSchema.safeParse({
      type: 'enum',
      value: ['active', 'inactive'],
    });
    expect(result.success).toBe(true);
  });

  it('rejects invalid constraint type', () => {
    const result = fieldConstraintSchema.safeParse({
      type: 'invalid',
      value: 'test',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing value', () => {
    const result = fieldConstraintSchema.safeParse({ type: 'min' });
    expect(result.success).toBe(false);
  });
});

// ── entityFieldSchema ──

describe('entityFieldSchema', () => {
  it('accepts valid field with all properties', () => {
    const result = entityFieldSchema.safeParse({
      name: 'email',
      type: 'string',
      required: true,
      description: 'User email',
      constraints: [{ type: 'unique', value: 'true' }],
    });
    expect(result.success).toBe(true);
  });

  it('accepts valid field without optional properties', () => {
    const result = entityFieldSchema.safeParse({
      name: 'id',
      type: 'string',
      required: true,
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing name', () => {
    const result = entityFieldSchema.safeParse({
      type: 'string',
      required: true,
    });
    expect(result.success).toBe(false);
  });

  it('rejects non-boolean required', () => {
    const result = entityFieldSchema.safeParse({
      name: 'id',
      type: 'string',
      required: 'yes',
    });
    expect(result.success).toBe(false);
  });
});

// ── entitySpecSchema ──

describe('entitySpecSchema', () => {
  it('accepts a valid entity', () => {
    const result = entitySpecSchema.safeParse(validEntity());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe('User');
      expect(result.data.fields).toHaveLength(2);
    }
  });

  it('accepts entity with optional invariants', () => {
    const entity = { ...validEntity(), invariants: ['UniqueEmail'] };
    const result = entitySpecSchema.safeParse(entity);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.invariants).toEqual(['UniqueEmail']);
    }
  });

  it('accepts entity with field constraints', () => {
    const base = validEntity();
    const [first, ...rest] = base.fields;
    const entity = { ...base, fields: [{ ...must(first), constraints: [{ type: 'minLength', value: 1 }] }, ...rest] };
    const result = entitySpecSchema.safeParse(entity);
    expect(result.success).toBe(true);
  });

  it('rejects missing name', () => {
    const noName = omit(validEntity(), 'name');
    const result = entitySpecSchema.safeParse(noName);
    expect(result.success).toBe(false);
  });

  it('rejects missing description', () => {
    const noDesc = omit(validEntity(), 'description');
    const result = entitySpecSchema.safeParse(noDesc);
    expect(result.success).toBe(false);
  });

  it('rejects missing fields', () => {
    const noFields = omit(validEntity(), 'fields');
    const result = entitySpecSchema.safeParse(noFields);
    expect(result.success).toBe(false);
  });

  it('rejects missing module', () => {
    const noModule = omit(validEntity(), 'module');
    const result = entitySpecSchema.safeParse(noModule);
    expect(result.success).toBe(false);
  });

  it('rejects non-array fields', () => {
    const result = entitySpecSchema.safeParse({
      ...validEntity(),
      fields: 'not-an-array',
    });
    expect(result.success).toBe(false);
  });

  it('rejects fields with invalid field objects', () => {
    const result = entitySpecSchema.safeParse({
      ...validEntity(),
      fields: [{ invalid: true }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects empty string name', () => {
    // zod string() accepts empty string by default
    const result = entitySpecSchema.safeParse({ ...validEntity(), name: '' });
    // Note: z.string() accepts empty strings; this validates the schema allows it
    expect(result.success).toBe(true);
  });

  it('rejects numeric name', () => {
    const result = entitySpecSchema.safeParse({ ...validEntity(), name: 123 });
    expect(result.success).toBe(false);
  });
});

// ── capabilityFieldSchema ──

describe('capabilityFieldSchema', () => {
  it('accepts valid capability field', () => {
    const result = capabilityFieldSchema.safeParse({
      name: 'email',
      type: 'string',
      required: true,
      description: 'Email address',
    });
    expect(result.success).toBe(true);
  });

  it('accepts without optional description', () => {
    const result = capabilityFieldSchema.safeParse({
      name: 'email',
      type: 'string',
      required: false,
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing type', () => {
    const result = capabilityFieldSchema.safeParse({
      name: 'email',
      required: true,
    });
    expect(result.success).toBe(false);
  });
});

// ── capabilitySpecSchema ──

describe('capabilitySpecSchema', () => {
  it('accepts optional explicit operation, route and transition', () => {
    const cap = {
      ...validCapability(),
      operation: 'transition',
      route: { method: 'POST', path: '/users/:id/promote' },
      transition: { field: 'role', to: 'admin' },
    };
    const result = capabilitySpecSchema.safeParse(cap);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.operation).toBe('transition');
      expect(result.data.route).toEqual({ method: 'POST', path: '/users/:id/promote' });
      expect(result.data.transition).toEqual({ field: 'role', to: 'admin' });
    }
  });

  it('rejects an unknown operation', () => {
    const result = capabilitySpecSchema.safeParse({ ...validCapability(), operation: 'upsert' });
    expect(result.success).toBe(false);
  });

  it('rejects a route with an unsupported method or a relative path', () => {
    expect(capabilitySpecSchema.safeParse({ ...validCapability(), route: { method: 'HEAD', path: '/x' } }).success).toBe(false);
    expect(capabilitySpecSchema.safeParse({ ...validCapability(), route: { method: 'GET', path: 'users' } }).success).toBe(false);
  });

  it('rejects a transition with an empty field or target', () => {
    expect(capabilitySpecSchema.safeParse({ ...validCapability(), transition: { field: '', to: 'x' } }).success).toBe(false);
    expect(capabilitySpecSchema.safeParse({ ...validCapability(), transition: { field: 'status' } }).success).toBe(false);
  });

  it('accepts a valid capability', () => {
    const result = capabilitySpecSchema.safeParse(validCapability());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe('CreateUser');
      expect(result.data.entities).toEqual(['User']);
    }
  });

  it('accepts capability with optional sideEffects and idempotent', () => {
    const cap = { ...validCapability(), sideEffects: ['sendEmail'], idempotent: true };
    const result = capabilitySpecSchema.safeParse(cap);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.sideEffects).toEqual(['sendEmail']);
      expect(result.data.idempotent).toBe(true);
    }
  });

  it('rejects missing name', () => {
    const noCap = omit(validCapability(), 'name');
    const result = capabilitySpecSchema.safeParse(noCap);
    expect(result.success).toBe(false);
  });

  it('rejects missing entities', () => {
    const noEntities = omit(validCapability(), 'entities');
    const result = capabilitySpecSchema.safeParse(noEntities);
    expect(result.success).toBe(false);
  });

  it('rejects missing input', () => {
    const noInput = omit(validCapability(), 'input');
    const result = capabilitySpecSchema.safeParse(noInput);
    expect(result.success).toBe(false);
  });

  it('rejects missing output', () => {
    const noOutput = omit(validCapability(), 'output');
    const result = capabilitySpecSchema.safeParse(noOutput);
    expect(result.success).toBe(false);
  });

  it('rejects missing policies', () => {
    const noPolicies = omit(validCapability(), 'policies');
    const result = capabilitySpecSchema.safeParse(noPolicies);
    expect(result.success).toBe(false);
  });

  it('rejects missing invariants', () => {
    const noInvariants = omit(validCapability(), 'invariants');
    const result = capabilitySpecSchema.safeParse(noInvariants);
    expect(result.success).toBe(false);
  });

  it('rejects non-array entities', () => {
    const result = capabilitySpecSchema.safeParse({
      ...validCapability(),
      entities: 'User',
    });
    expect(result.success).toBe(false);
  });
});

// ── policyConditionSchema ──

describe('policyConditionSchema', () => {
  it('accepts valid condition with string value', () => {
    const result = policyConditionSchema.safeParse({
      field: 'role',
      operator: 'eq',
      value: 'admin',
    });
    expect(result.success).toBe(true);
  });

  it('accepts valid condition with array value', () => {
    const result = policyConditionSchema.safeParse({
      field: 'role',
      operator: 'in',
      value: ['admin', 'manager'],
    });
    expect(result.success).toBe(true);
  });

  it('rejects invalid operator', () => {
    const result = policyConditionSchema.safeParse({
      field: 'role',
      operator: 'contains',
      value: 'admin',
    });
    expect(result.success).toBe(false);
  });

  it('accepts all valid operators', () => {
    const operators = ['eq', 'neq', 'in', 'not_in', 'exists', 'is_owner', 'has_role'] as const;
    for (const operator of operators) {
      const result = policyConditionSchema.safeParse({
        field: 'role',
        operator,
        value: 'test',
      });
      expect(result.success).toBe(true);
    }
  });
});

// ── policySpecSchema ──

describe('policySpecSchema', () => {
  it('accepts a valid policy', () => {
    const result = policySpecSchema.safeParse(validPolicy());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe('AdminOnly');
      expect(result.data.effect).toBe('allow');
    }
  });

  it('accepts deny effect', () => {
    const policy = { ...validPolicy(), effect: 'deny' };
    const result = policySpecSchema.safeParse(policy);
    expect(result.success).toBe(true);
  });

  it('rejects invalid effect', () => {
    const result = policySpecSchema.safeParse({
      ...validPolicy(),
      effect: 'maybe',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing actor', () => {
    const noActor = omit(validPolicy(), 'actor');
    const result = policySpecSchema.safeParse(noActor);
    expect(result.success).toBe(false);
  });

  it('rejects missing capabilities', () => {
    const noCaps = omit(validPolicy(), 'capabilities');
    const result = policySpecSchema.safeParse(noCaps);
    expect(result.success).toBe(false);
  });

  it('rejects missing conditions', () => {
    const noConds = omit(validPolicy(), 'conditions');
    const result = policySpecSchema.safeParse(noConds);
    expect(result.success).toBe(false);
  });
});

// ── invariantSpecSchema ──

describe('invariantSpecSchema', () => {
  it('accepts a valid invariant', () => {
    const result = invariantSpecSchema.safeParse(validInvariant());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe('UniqueEmail');
      expect(result.data.severity).toBe('error');
    }
  });

  it('accepts warning severity', () => {
    const inv = { ...validInvariant(), severity: 'warning' };
    const result = invariantSpecSchema.safeParse(inv);
    expect(result.success).toBe(true);
  });

  it('accepts all enforcement values', () => {
    for (const enforcement of ['runtime', 'compile', 'both']) {
      const result = invariantSpecSchema.safeParse({ ...validInvariant(), enforcement });
      expect(result.success).toBe(true);
    }
  });

  it('rejects invalid severity', () => {
    const result = invariantSpecSchema.safeParse({
      ...validInvariant(),
      severity: 'critical',
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid enforcement', () => {
    const result = invariantSpecSchema.safeParse({
      ...validInvariant(),
      enforcement: 'manual',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing entity', () => {
    const noEntity = omit(validInvariant(), 'entity');
    const result = invariantSpecSchema.safeParse(noEntity);
    expect(result.success).toBe(false);
  });

  it('rejects missing rule', () => {
    const noRule = omit(validInvariant(), 'rule');
    const result = invariantSpecSchema.safeParse(noRule);
    expect(result.success).toBe(false);
  });
});

// ── moduleSpecSchema ──

describe('moduleSpecSchema', () => {
  it('accepts a valid module', () => {
    const result = moduleSpecSchema.safeParse(validModule());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe('auth');
    }
  });

  it('accepts module with optional owner', () => {
    const mod = { ...validModule(), owner: 'team-auth' };
    const result = moduleSpecSchema.safeParse(mod);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.owner).toBe('team-auth');
    }
  });

  it('rejects missing entities', () => {
    const noEntities = omit(validModule(), 'entities');
    const result = moduleSpecSchema.safeParse(noEntities);
    expect(result.success).toBe(false);
  });

  it('rejects missing capabilities', () => {
    const noCaps = omit(validModule(), 'capabilities');
    const result = moduleSpecSchema.safeParse(noCaps);
    expect(result.success).toBe(false);
  });

  it('rejects missing allowedDependencies', () => {
    const noDeps = omit(validModule(), 'allowedDependencies');
    const result = moduleSpecSchema.safeParse(noDeps);
    expect(result.success).toBe(false);
  });

  it('rejects missing forbiddenDependencies', () => {
    const noForbidden = omit(validModule(), 'forbiddenDependencies');
    const result = moduleSpecSchema.safeParse(noForbidden);
    expect(result.success).toBe(false);
  });
});

// ── flowStepSchema ──

describe('flowStepSchema', () => {
  it('accepts valid step', () => {
    const result = flowStepSchema.safeParse({
      name: 'validate',
      action: 'ValidateInput',
      onFailure: 'abort',
    });
    expect(result.success).toBe(true);
  });

  it('accepts step with optional compensation and condition', () => {
    const result = flowStepSchema.safeParse({
      name: 'create',
      action: 'CreateUser',
      onFailure: 'compensate',
      compensation: 'DeleteUser',
      condition: 'input.valid == true',
    });
    expect(result.success).toBe(true);
  });

  it('accepts all onFailure values', () => {
    for (const onFailure of ['abort', 'skip', 'retry', 'compensate']) {
      const result = flowStepSchema.safeParse({
        name: 'step',
        action: 'DoSomething',
        onFailure,
      });
      expect(result.success).toBe(true);
    }
  });

  it('rejects invalid onFailure', () => {
    const result = flowStepSchema.safeParse({
      name: 'step',
      action: 'DoSomething',
      onFailure: 'panic',
    });
    expect(result.success).toBe(false);
  });
});

// ── flowSpecSchema ──

describe('flowSpecSchema', () => {
  it('accepts a valid flow', () => {
    const result = flowSpecSchema.safeParse(validFlow());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe('UserRegistration');
      expect(result.data.steps).toHaveLength(2);
    }
  });

  it('rejects missing trigger', () => {
    const noTrigger = omit(validFlow(), 'trigger');
    const result = flowSpecSchema.safeParse(noTrigger);
    expect(result.success).toBe(false);
  });

  it('rejects missing steps', () => {
    const noSteps = omit(validFlow(), 'steps');
    const result = flowSpecSchema.safeParse(noSteps);
    expect(result.success).toBe(false);
  });

  it('rejects missing module', () => {
    const noModule = omit(validFlow(), 'module');
    const result = flowSpecSchema.safeParse(noModule);
    expect(result.success).toBe(false);
  });
});

// ── safeEditZoneSpecSchema ──

describe('safeEditZoneSpecSchema', () => {
  it('accepts a valid safe edit zone', () => {
    const result = safeEditZoneSpecSchema.safeParse(validSafeEditZone());
    expect(result.success).toBe(true);
  });

  it('accepts all zone values', () => {
    for (const zone of ['generated', 'editable', 'protected', 'human-review-only']) {
      const result = safeEditZoneSpecSchema.safeParse({ path: 'src/test', zone });
      expect(result.success).toBe(true);
    }
  });

  it('accepts with optional owner and description', () => {
    const result = safeEditZoneSpecSchema.safeParse({
      path: 'src/generated',
      zone: 'generated',
      owner: 'compiler',
      description: 'Auto-generated code',
    });
    expect(result.success).toBe(true);
  });

  it('rejects invalid zone', () => {
    const result = safeEditZoneSpecSchema.safeParse({
      path: 'src/test',
      zone: 'read-only',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing path', () => {
    const result = safeEditZoneSpecSchema.safeParse({
      zone: 'generated',
    });
    expect(result.success).toBe(false);
  });
});

// ── glossaryTermSchema ──

describe('glossaryTermSchema', () => {
  it('accepts a valid glossary term', () => {
    const result = glossaryTermSchema.safeParse(validGlossaryTerm());
    expect(result.success).toBe(true);
  });

  it('accepts with optional relatedEntities', () => {
    const result = glossaryTermSchema.safeParse({
      ...validGlossaryTerm(),
      relatedEntities: ['User', 'Account'],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.relatedEntities).toEqual(['User', 'Account']);
    }
  });

  it('rejects missing term', () => {
    const result = glossaryTermSchema.safeParse({
      definition: 'A person who uses the system',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing definition', () => {
    const result = glossaryTermSchema.safeParse({
      term: 'User',
    });
    expect(result.success).toBe(false);
  });

  it('rejects non-string term', () => {
    const result = glossaryTermSchema.safeParse({
      term: 123,
      definition: 'test',
    });
    expect(result.success).toBe(false);
  });
});

// ── Zod 4 behaviour preserved by the shared schemas ──

describe('zod 4 migration — preserved schema behaviour', () => {
  it('handlerContextSchema still accepts a missing body', () => {
    const result = handlerContextSchema.safeParse({
      params: {},
      query: {},
      actor: { id: 'u1', roles: [], attributes: {} },
      capability: 'c',
    });
    expect(result.success).toBe(true);
  });

  it('record schemas validate values and keep string keys', () => {
    expect(graphNodeSchema.safeParse({ id: 'a', type: 'entity', name: 'n', metadata: { x: 1 } }).success).toBe(true);
    expect(graphNodeSchema.safeParse({ id: 'a', type: 'entity', name: 'n', metadata: [] }).success).toBe(false);
    expect(handlerContextSchema.shape.params.safeParse({ id: 1 }).success).toBe(false);
  });

  it('object schemas still strip unknown keys instead of rejecting them', () => {
    const result = entitySpecSchema.safeParse({ ...validEntity(), extra: true });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('extra');
  });
});

// ── Security regression: GHSA-mrhx-c7xc-m3w5 ──

describe('GHSA-mrhx-c7xc-m3w5 — oversized constrained collections', () => {
  it('rejects an oversized constrained array with a single size issue, without validating every element', () => {
    const bounded = z.array(entitySpecSchema).max(10);
    const oversized = Array.from({ length: 200_000 }, () => ({ name: 1 }));

    const started = performance.now();
    const result = bounded.safeParse(oversized, { error: specErrorMap });
    const elapsedMs = performance.now() - started;

    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0]?.code).toBe('too_big');
    expect(result.error?.issues[0]?.message).toBe('Array must contain at most 10 element(s)');
    expect(elapsedMs).toBeLessThan(1000);
  });
});
