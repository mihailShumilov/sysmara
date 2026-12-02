/**
 * @module benchmarks
 * Public surface of the SysMARA benchmark harness.
 */

export * from './types.js';
export { runBenchmark, type RunConfig } from './runner.js';
export { auditRun, auditCheckpoint, extractCode, stripComments } from './auditor.js';
export { loadSuite, listSuites } from './suite-loader.js';
export { getAdapter } from './adapters/index.js';
export { buildMatrix, isEmptyResponse, formatViolationRate, DRY_RUN_MARKER } from './summary.js';
