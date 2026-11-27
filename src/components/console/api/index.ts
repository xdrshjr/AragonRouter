/**
 * Thin, strictly typed client for the console HTTP contracts.
 *
 * Every console request goes through this directory: the UI never talks to SQLite, never
 * imports `src/lib` and never sees anything but the published envelopes. `./credentials`
 * is the provider key pool's client (it shares the administrator scope). Three scopes
 * share one transport (`./transport`): `/api/auth/**` (C-AUTH-WIRE / C-CAPTCHA, guests may
 * call it), `/api/admin/**` (C3-C8, C-MODELS-WIRE, C-USERS-WIRE, C-SETTINGS-WIRE, C-ADMIN-
 * ROUTE-API, administrators) and `/api/me/**` (C-ME-KEYS-WIRE / C-ME-API, any signed-in
 * account, always scoped to itself).
 *
 * The module used to be one 1365-line file, over the project's `MAX_FILE_LINES`; it is now
 * split by scope so one screen's endpoints fit on a screen:
 *
 *  - `./transport` - base paths, `ApiError`, envelopes, the 401 policy and the only `fetch`;
 *  - `./shapes`    - the response-shape readers more than one scope needs;
 *  - `./admin`     - C3 / C5-C8 / models / users / settings;
 *  - `./routes`    - C-ADMIN-ROUTE-API (model routes = "virtual models");
 *  - `./auth`      - C-AUTH-WIRE / C-CAPTCHA (guest reachable);
 *  - `./me`        - C-ME-KEYS-WIRE / C-ME-API (self-service).
 *
 * This barrel only re-exports: it carries no logic, so the module graph stays a DAG and
 * `@/components/console/api` remains the single import site, with every name and
 * signature unchanged.
 */
export { listSkillInstallations, createSkillInstallation,
  getSkillInstallation, revokeSkillInstallation } from './skill-install';

/* C-TRACE: the request-forensics client (spec §7). */
export {
  listTraces,
  getTrace,
  getTraceBodies,
  revealTraceBody,
  eraseTrace,
  getTraceStats,
  getLogTrace,
} from './trace';

/* C-TRACE: the shapes those seven functions answer with, so a panel never reaches the block. */
export type {
  TraceBodyMeta,
  TraceBodyRole,
  TraceBodyText,
  TraceCaptureMode,
  TraceCaptureState,
  TraceDetail,
  TraceInspector,
  TraceKey,
  TraceListQuery,
  TraceOutcome,
  TraceResponse,
  TraceRouteHop,
  TraceRouting,
  TraceRsi,
  TraceRsiItem,
  TraceRunSummary,
  TraceSpan,
  TraceStage,
  TraceStats,
  TraceSubject,
  TraceSummary,
  TraceUsage,
} from './trace-shapes';

export {
  ADMIN_API_BASE,
  AUTH_API_BASE,
  CAPABILITY_API_BASE,
  ME_API_BASE,
  SESSION_COOKIE_NAME,
  SESSION_EXPIRED_MESSAGE,
  ADMIN_REQUIRED_MESSAGE,
  ApiError,
  requestBlob,
  parseContentDispositionFilename,
  isUnauthorized,
  isForbidden,
  describeApiFailure,
  isAbortError,
  readErrorMessage,
  parseJsonBody,
  unwrapData,
  unwrapList,
} from './transport';

export type {
  AdminRequestOptions,
  ApiErrorKind,
  BlobResponse,
  ParsedBody,
} from './transport';

export {
  getSession,
  signIn,
  signOut,
  listKeys,
  createKey,
  revokeKey,
  listProviders,
  createProvider,
  updateProvider,
  deleteProvider,
  testProvider,
  getStats,
  listLogs,
  listModels,
  createModel,
  updateModel,
  setModelGrant,
  syncModels,
  getModelGrants,
  buildUsersQuery,
  listUsers,
  createUser,
  getUser,
  updateUser,
  deleteUser,
  resetUserPassword,
  revokeUserSession,
  getSettings,
  updateSettings,
} from './admin';

export {
  listModelRoutes,
  getModelRoute,
  createModelRoute,
  updateModelRoute,
  deleteModelRoute,
  previewModelRoute,
} from './routes';

/**
 * C-EGRESS: the airport egress scope. Airports, their nodes, the engine status card and the
 * per-provider binding all live in one scope file; the transport is still the one in
 * `./transport`, so the 401 policy and the single `fetch` call site are unchanged.
 */
export {
  buildAirportsQuery,
  buildNodesQuery,
  listAirports,
  getAirport,
  createAirport,
  updateAirport,
  deleteAirport,
  syncAirport,
  listSyncRuns,
  listAirportNodes,
  listAirportNodeIds,
  getAirportNode,
  createAirportNode,
  updateAirportNode,
  deleteAirportNode,
  testAirportNode,
  testAirport,
  bulkAirportNodes,
  getEgressStatus,
  restartEgressCore,
  getProviderEgress,
  putProviderEgress,
  previewEgress,
} from './airports';
export type { AirportNodeProbe, AirportTestOptions } from './airports';


export {
  buildCredentialsQuery,
  listCredentials,
  getCredential,
  createCredential,
  updateCredential,
  deleteCredential,
  restoreCredentials,
  testCredential,
  bulkCredentials,
  importCredentials,
} from './credentials';
export type { BulkOptions, DeleteResponse, RestoreScope } from './credentials';

export {
  exportCredentialsCsv,
  getCredentialUsage,
  isScopeChanged,
  listCredentialEvents,
  exportCredentialEventsCsv,
  listCredentialIds,
  normalizeUsage,
  runPatrol,
} from './credential-ops';
export type { EventQuery, UsageQuery } from './credential-ops';

export {
  fetchAuthState,
  fetchCaptcha,
  login,
  register,
  logout,
  changePassword,
} from './auth';

export {
  listMyKeys,
  createMyKey,
  revokeMyKey,
  getMyUsage,
  getMyLogs,
  getMyModels,
  listMySessions,
  revokeMySession,
} from './me';

/**
 * C-ME-API: the logs query type lives in `types.ts` (a DTO mirror like every other wire
 * shape) and is re-exported here: the member panels import functions *and* types from here.
 */
export type { MyLogsQuery } from '@/components/console/types';

export { getWebhook, putWebhook, deleteWebhook, testWebhook } from './alerts';
export type { WebhookInput } from './alerts';

/**
 * The member Studio's client (`/api/v1/capabilities`, `/api/v1/media/**`, `/api/me/media/**`).
 * Its request and result shapes are re-exported with it: the Studio imports functions and
 * types from here like every other panel.
 */
export {
  cancelMediaJob,
  deleteMyMediaAsset,
  generateMediaImages,
  getMediaJob,
  ingestMediaAsset,
  listMediaCapabilities,
  listMyMediaAssets,
  listMyMediaJobs,
  searchMedia,
  submitMediaVideo,
  synthesizeMediaSpeech,
} from './media';
export type {
  ImageGenerationRequest,
  ImageGenerationResult,
  IngestRequest,
  JobCancelResult,
  MyAssetsQuery,
  MyJobsQuery,
  SearchItemDto,
  SearchKind,
  SearchPageDto,
  SearchRequest,
  SpeechRequest,
  SpeechResult,
  VideoGenerationRequest,
} from './media-types';

/**
 * The media plane's admin surface (`/api/admin/capab*`, `/api/admin/media-assets*`): the
 * capability matrix, upstreams, credential pools, tests, jobs, quotas and assets.
 */
export {
  addCapabilityCredentials,
  bulkCapabilityCredentials,
  createCapabilityProvider,
  deleteCapabilityCredential,
  deleteCapabilityProvider,
  getCapabilityGrants,
  getCapabilityProvider,
  getCapabilityProviderEgress,
  listCapabilities,
  listCapabilityActivity,
  listCapabilityCredentials,
  listCapabilityEvents,
  listCapabilityPresets,
  listCapabilityProviders,
  liveTestCapabilityProvider,
  probeCapabilityProvider,
  putCapabilityGrants,
  putCapabilityProviderEgress,
  testCapabilityCredential,
  updateCapability,
  updateCapabilityCredential,
  updateCapabilityProvider,
} from './capability';
export {
  cancelCapabilityJob,
  deleteAdminMediaAsset,
  deleteCapabilityQuota,
  listAdminMediaAssets,
  listCapabilityJobs,
  listCapabilityQuotas,
  mediaAssetUrl,
  purgeAdminMediaAssets,
  putCapabilityQuota,
} from './capability-media';
export {
  getAgentConfig,
  getAgentStats,
  getAgentTiers,
  getAgentUser,
  getBreaker,
  getFastModelOptions,
  listAdminAgentRuns,
  listAgentModels,
  listAgentUsers,
  patchAgentConfig,
  patchAgentModels,
  purgeAgentUser,
  putAgentModel,
  putAgentTier,
  resetBreaker,
  revealAgentUserContent,
  setAgentUserDisabled,
  testFastModel,
} from './intelligence';
export type { AgentRunQuery, AgentUserQuery } from './intelligence';
export {
  createGuidance,
  deleteGuidance,
  dryRunGuidance,
  exportGuidance,
  getGuidanceList,
  getMemberGuidance,
  importGuidance,
  updateGuidance,
} from './guidance';
export {
  fetchCapabilitySnapshot,
  runCapabilityChain,
  runCapabilityDryRun,
} from './intelligence-capability';
export { listAgentProbes, runAgentProbe } from './intelligence-probe';
export type { ProbeOverview } from './intelligence-probe';
export { rateAgentAdvice } from './agent-feedback';
export { getAgentEffect } from './intelligence-effect';
export type { EffectArm, EffectRate, EffectView, EffectVerdict } from './intelligence-effect';

/**
 * The member "RSI Evolution" client (`/api/me/agent/**`): genes, memories, inbox, activity,
 * preview, preferences and the data export / erase.
 */
export {
  createAgentGene,
  createAgentMemory,
  deleteAgentGene,
  deleteAgentMemory,
  eraseAgentData,
  exportAgentData,
  exportAgentGenes,
  exportAgentMemories,
  getAgentGene,
  getAgentInbox,
  getAgentInboxCount,
  getAgentMemory,
  getAgentOverview,
  getAgentPrefs,
  importAgentGenes,
  importAgentMemories,
  listAgentGenes,
  listAgentMemories,
  listAgentRuns,
  listGeneRevisions,
  patchAgentPrefs,
  previewAgentInjection,
  resolveInboxItem,
  restoreGeneRevision,
  sendGeneFeedback,
  setAgentGeneStatus,
  updateAgentGene,
  updateAgentMemory,
} from './agent';
export type { GeneImportOutcome, GeneQuery, InboxCount, InboxEdits, MemoryQuery, RunQuery } from './agent';

/**
 * Subscription and billing (`/api/billing/plans`, `/api/me/subscription|orders`,
 * `/api/admin/billing/**`). The member client, the administrator client and the wire shapes
 * live in their own files; the vocabularies (plan ids, order statuses, event kinds) are
 * re-exported with them so a panel never restates a list the server owns.
 */
export {
  MY_ORDERS_PAGE_SIZE,
  buildMyOrdersQuery,
  buildQuoteQuery,
  cancelMyOrder,
  cancelMySubscription,
  createMyOrder,
  getMyOrder,
  getMySubscription,
  getSubscriptionQuote,
  listMyOrders,
  listPlanCards,
  mockPayOrder,
} from './billing';
export type { CreateOrderInput, MockOutcome, MockPayResult, MyOrdersQuery } from './billing';
export {
  ADMIN_BILLING_MAX_LIMIT,
  ADMIN_BILLING_PAGE_SIZE,
  buildAdminEventsQuery,
  buildAdminOrdersQuery,
  buildAdminSubscriptionsQuery,
  getAdminOrder,
  getAdminSubscription,
  getBillingConfig,
  getBillingOverview,
  grantSubscription,
  listAdminOrders,
  listAdminPlans,
  listAdminSubscriptions,
  listBillingEvents,
  markAdminOrderRefunded,
  adminOrdersExportUrl,
  adminSubscriptionsExportUrl,
  requeryAdminOrder,
  revokeAdminSubscription,
  testBillingConnection,
  updateAdminPlan,
  updateAdminSubscription,
  updateBillingConfig,
} from './billing-admin';
export type {
  AdminEventsQuery,
  AdminOrdersQuery,
  AdminSubscriptionsQuery,
  BillingPage,
  SubscriptionStatusFilter,
} from './billing-admin';
export {
  MODEL_TIERS,
  ORDER_DELIVERIES,
  ORDER_STATUSES,
  PAY_TYPES,
  PLAN_IDS,
  TERMINAL_ORDER_STATUSES,
} from './billing-shapes';
export type {
  CreatedOrder,
  LocalizedText,
  ModelTier,
  MySubscription,
  OrderAction,
  OrderDelivery,
  OrderDetail,
  OrderPayType,
  OrderStatus,
  OrderView,
  OrdersPage,
  PayInstruction,
  PayType,
  PaymentInfo,
  PaymentProviderId,
  PlanActions,
  PlanCard,
  PlanId,
  PlanLimits,
  PlanSummary,
  Quote,
  SubscriptionSource,
  SubscriptionState,
  SubscriptionStatus,
  UsageSnapshot,
} from './billing-shapes';
export { BILLING_EVENT_KINDS } from './billing-admin-shapes';
export type {
  AdminOrderDetail,
  AdminOrderRow,
  AdminPlan,
  AdminPlanPatch,
  AdminSubscriptionDetail,
  AdminSubscriptionRow,
  BillingConfigPatch,
  BillingConfigView,
  BillingEventKind,
  BillingEventView,
  BillingOverview,
  ConnectionResult,
  ConnectionTest,
  GrantSubscriptionInput,
  MarkRefundedInput,
  PaymentHealthView,
  RequeryResult,
  RevenueDay,
  UpdateSubscriptionInput,
  ZpayConfigView,
} from './billing-admin-shapes';

/**
 * The platform skill library (`/api/me/skills/**` and `/api/admin/skills/**`): a member's own
 * rows, the platform library, the review queue, the four settings numbers, the dry run, the
 * statistics and the import jobs. The DTO interfaces are re-exported with the endpoints, so a
 * panel imports functions and types from one place and never from a block file.
 */
export {
  applySkillImport,
  cancelSkillImport,
  createAdminSkill,
  createMySkill,
  createSkillImport,
  deleteAdminSkill,
  deleteAdminSkillFile,
  deleteMySkill,
  deleteMySkillFile,
  dryRunSkillSelection,
  exportAdminSkills,
  exportMySkills,
  getAdminSkill,
  getMySkill,
  getSkillImport,
  getSkillSettings,
  getSkillStats,
  clearAdminSkillFlag,
  clearMySkillFlag,
  importAdminSkills,
  importMySkills,
  listAdminSkillRevisions,
  listAdminSkills,
  listAdminSkillShares,
  listMySkillImports,
  listMySkillRevisions,
  listMySkills,
  listMySkillShares,
  listSkillOffers,
  mintAdminSkillShare,
  mintMySkillShare,
  offerMySkill,
  promoteGeneToSkill,
  putAdminSkillFile,
  putMySkillFile,
  putSkillSettings,
  rateAdminSkill,
  rateMySkill,
  resolveSkillOffer,
  restoreAdminSkillRevision,
  restoreMySkillRevision,
  revokeAdminSkillShare,
  revokeMySkillShare,
  setAdminSkillEnabled,
  setAdminSkillPinned,
  setAdminSkillState,
  setMySkillEnabled,
  setMySkillPinned,
  setMySkillState,
  updateAdminSkill,
  updateMySkill,
  uploadSkillFile,
} from './skills';
export type {
  SkillFeedbackVerdict,
  SkillInputBody,
  SkillOfferAction,
  SkillQuery,
  SkillStateValue,
  SkillStatsDays,
} from './skills';
export { SKILL_FEEDBACK_VERDICTS } from './skills-shapes';

/**
 * Graph workflows (`/api/me/graphs/**`, `/api/admin/graphs/**`): CRUD, the zero-side-effect
 * validate and preview verbs, the revisions, the triggers, the runs and the planning jobs.
 * The DTOs are re-exported here for the same reason the skill ones are: a panel imports
 * functions and types from one module and never from a block file.
 */
export {
  adoptTemplate,
  applyPlanJob,
  createMyGraph,
  deleteMyGraph,
  exportMyGraph,
  getGraphSettings,
  getGraphStats,
  getMyGraph,
  getPlanJob,
  getRunTimeline,
  importMyGraph,
  listAdminGraphs,
  listMyGraphs,
  listMyRevisions,
  listMyRuns,
  listMyTriggers,
  listTemplates,
  planMyGraph,
  revertMyGraph,
  saveGraphSettings,
  saveMyTriggers,
  setAdminGraphState,
  setMyGraphState,
  simulateMyGraph,
  updateMyGraph,
  validateMyGraph,
} from './graph';
export type {
  GraphListResult,
  GraphQuery,
  GraphStateAction,
  GraphWriteBody,
} from './graph';
export type {
  GraphConditionOpView,
  GraphConditionView,
  GraphDefinitionView,
  GraphDetailView,
  GraphEdgeView,
  GraphEndReasonView,
  GraphFormView,
  GraphIssueView,
  GraphNodeKindView,
  GraphNodeView,
  GraphPlanJobView,
  GraphRevisionView,
  GraphRunStatusView,
  GraphRunTimelineView,
  GraphRunView,
  GraphScopeView,
  GraphSettingsView,
  GraphSimulateView,
  GraphStatsView,
  GraphStatusView,
  GraphStepOutcomeView,
  GraphStepView,
  GraphSummaryView,
  GraphTriggerView,
  GraphValidateView,
} from '@/components/console/graphs/graph-types';
export type {
  PoolWarningView,
  SkillAdminDetail,
  SkillAdminRow,
  SkillApplicabilityView,
  SkillCapsView,
  SkillConfigView,
  SkillDetail,
  SkillDraftView,
  SkillDryRunPickView,
  SkillOriginView,
  SkillReadinessCheckView,
  SkillReadinessLevel,
  SkillReadinessView,
  SkillSignalView,
  SkillFeedbackOutcome,
  SkillDryRunView,
  SkillFileView,
  SkillImportErrorCode,
  SkillImportStatus,
  SkillImportView,
  SkillOfferView,
  SkillPackOutcome,
  SkillReasonView,
  SkillRevisionActor,
  SkillRevisionView,
  SkillRow,
  SkillScopeValue,
  SkillSettingsView,
  SkillShareStateValue,
  SkillShareView,
  SkillSourceValue,
  SkillStatsDayView,
  SkillStatsView,
  SkillStatusValue,
  SkillUploadView,
} from './skills-shapes';
