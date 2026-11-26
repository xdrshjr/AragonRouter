/**
 * The graph layer's barrel (spec GW §4 item 24): re-exports only, so a route or a console
 * loader imports the feature once instead of reaching into eight modules.
 *
 * Deliberately narrow. The pure functions and the types are here; the hot-path helpers
 * (`trigger`, `inspector`, `advance`) are not, because a barrel that pulled them in would make
 * every importer depend on the fast-model client.
 */
export * from '@/lib/agent/graph/types';
export { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
export { GRAPH_ERROR_STATUS, GraphError } from '@/lib/agent/graph/errors';
export type { GraphErrorCode } from '@/lib/agent/graph/errors';
export { validateGraph, issueCodes } from '@/lib/agent/graph/validate';
export type { GraphIssue, GraphStats, GraphValidation } from '@/lib/agent/graph/validate';
export { compileNode, renderGraphLine, instructionHead } from '@/lib/agent/graph/compile';
export type { CompiledNode, CompileInput, GraphLine } from '@/lib/agent/graph/compile';
export { GRAPH_SCHEMA_DDL } from '@/lib/agent/graph/schema';
