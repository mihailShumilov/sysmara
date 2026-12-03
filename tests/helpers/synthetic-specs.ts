/**
 * A synthetic system of any size for complexity guards (see ./scaling.ts).
 *
 * Per group `i`: a `post<i>` / `tag<i>` / `post<i>_tag<i>` entity triple (the
 * join entity refers to both by `*_id` fields, so association resolution looks
 * entities up), an owner policy, an invariant, and create, read, list,
 * transition, associate, dissociate and explicit-route update capabilities,
 * all in module `m<i>`.
 * Many groups mean many entities, so any per-capability scan of the entity
 * list shows up as quadratic growth.
 */

import type { CapabilitySpec, EntitySpec, InvariantSpec, PolicySpec, SystemSpecs } from '../../src/types/index.js';

/**
 * Builds the synthetic system.
 *
 * @param groups - Number of entity groups (7 capabilities and 3 entities each).
 * @returns The specs, one module `m<i>` per group.
 */
export function syntheticSpecs(groups: number): SystemSpecs {
  const entities: EntitySpec[] = [];
  const capabilities: CapabilitySpec[] = [];
  const policies: PolicySpec[] = [];
  const invariants: InvariantSpec[] = [];
  const field = (name: string, required = true): EntitySpec['fields'][number] => ({ name, type: 'string', required });
  for (let i = 0; i < groups; i++) {
    const post = `post${i}`;
    const tag = `tag${i}`;
    entities.push(
      { name: post, description: post, module: `m${i}`, fields: [field('id'), field('title'), field('status', false), field('author_id', false)], invariants: [] },
      { name: tag, description: tag, module: `m${i}`, fields: [field('id'), field('label')], invariants: [] },
      { name: `${post}_${tag}`, description: 'join', module: `m${i}`, fields: [field('id'), field(`${post}_id`), field(`${tag}_id`)], invariants: [] },
    );
    const policy: PolicySpec = {
      name: `own${i}`,
      description: 'owner',
      actor: 'user',
      capabilities: [],
      conditions: [{ field: 'actor.id', operator: 'is_owner', value: 'author_id' }],
      effect: 'allow',
    };
    policies.push(policy);
    invariants.push({ name: `inv${i}`, description: 'title', entity: post, rule: 'title.length > 0', severity: 'error', enforcement: 'runtime' });
    const add = (name: string, capEntities: string[], extra: Partial<CapabilitySpec> = {}): void => {
      capabilities.push({
        name,
        description: name,
        module: `m${i}`,
        entities: capEntities,
        input: [{ name: 'title', type: 'string', required: false }],
        output: [{ name: 'title', type: 'string', required: true }],
        policies: [policy.name],
        invariants: [`inv${i}`],
        ...extra,
      });
      policy.capabilities.push(name);
    };
    add(`create_${post}`, [post]);
    add(`get_${post}`, [post]);
    add(`list_${post}s`, [post]);
    add(`publish_${post}`, [post]);
    add(`tag_${post}`, [post, tag, `${post}_${tag}`]);
    add(`untag_${post}`, [tag, `${post}_${tag}`, post]);
    add(`frob_${post}`, [post], { operation: 'update', route: { method: 'PATCH', path: `/x/${post}/:${post}_id/frob` } });
  }
  return {
    entities,
    capabilities,
    policies,
    invariants,
    modules: Array.from({ length: groups }, (_, i) => ({
      name: `m${i}`,
      description: `module ${i}`,
      entities: entities.slice(3 * i, 3 * i + 3).map((e) => e.name),
      capabilities: capabilities.slice(7 * i, 7 * i + 7).map((c) => c.name),
      allowedDependencies: [],
      forbiddenDependencies: [],
    })),
    flows: [],
    safeEditZones: [],
    glossary: [],
  };
}
