/**
 * @module shared/cycles
 *
 * The one cycle-detection algorithm used for module dependency graphs
 * (boundaries, spec validation, safety zones, AX302 diagnostics).
 */

/**
 * Finds cycles in a directed graph with a depth-first search.
 *
 * Roots are visited in `nodes` order and neighbours in `edges` order, so the
 * result is deterministic for a given input. Each back-edge to a node on the
 * current DFS path yields one cycle: the path from that node to the current
 * node, followed by that node again (e.g. `['a', 'b', 'c', 'a']`). A
 * self-edge yields `['a', 'a']`; callers that don't treat self-edges as cycles
 * should leave them out of `edges`.
 *
 * Neighbours that are not keys of `edges` are ignored, as are nodes already
 * fully explored from an earlier root. Not every elementary cycle is
 * reported; this matches the "first back-edge" behaviour that SysMARA's
 * diagnostics have always used.
 *
 * @param nodes - Root nodes, in visiting order (duplicates are harmless).
 * @param edges - Adjacency list: each known node mapped to its successors.
 * @returns The cycles found, in discovery order.
 */
export function findCycles(
  nodes: Iterable<string>,
  edges: ReadonlyMap<string, readonly string[]>,
): string[][] {
  const cycles: string[][] = [];
  const visited = new Set<string>();
  const onStack = new Set<string>();
  const stack: string[] = [];

  const visit = (node: string): void => {
    visited.add(node);
    onStack.add(node);
    stack.push(node);

    for (const next of edges.get(node) ?? []) {
      if (!edges.has(next)) continue;
      if (!visited.has(next)) {
        visit(next);
      } else if (onStack.has(next)) {
        cycles.push([...stack.slice(stack.indexOf(next)), next]);
      }
    }

    stack.pop();
    onStack.delete(node);
  };

  for (const node of nodes) {
    if (!visited.has(node)) visit(node);
  }
  return cycles;
}
