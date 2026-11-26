import type { DocOperation, DocSection } from './types';
import { AGENT_OPERATIONS } from './agent-operations';
import { GRAPH_OPERATIONS } from './graph-operations';
import { LLM_OPERATIONS } from './llm-operations';
import { MEDIA_OPERATIONS } from './media-operations';
import { RESOURCE_OPERATIONS } from './resource-operations';

export const DOCS_VERSION = '1.11.0';

const OPERATIONS: readonly DocOperation[] = [
  ...LLM_OPERATIONS, ...AGENT_OPERATIONS, ...MEDIA_OPERATIONS, ...RESOURCE_OPERATIONS,
  ...GRAPH_OPERATIONS,
];

function findOperations(...ids: readonly string[]): readonly DocOperation[] {
  return ids.map((id) => {
    const operation = OPERATIONS.find((candidate) => candidate.id === id);
    if (!operation) throw new Error(`Unregistered documentation operation: ${id}`);
    return operation;
  });
}

const SECTIONS = [
  { id: 'quickstart', groupKey: 'docs.group.start', titleKey: 'docs.quickstart.title',
    summaryKey: 'docs.quickstart.summary', paragraphKeys: ['docs.quickstart.body'],
    operations: [], relatedOperationIds: ['models', 'openai-chat'] },
  { id: 'authentication', groupKey: 'docs.group.start', titleKey: 'docs.authentication.title',
    summaryKey: 'docs.authentication.summary',
    paragraphKeys: ['docs.authentication.body', 'docs.authentication.ownership'], operations: [] },
  { id: 'discovery', groupKey: 'docs.group.start', titleKey: 'docs.discovery.title',
    summaryKey: 'docs.discovery.summary', paragraphKeys: ['docs.discovery.body',
      'docs.discovery.limits'], operations: findOperations('models', 'capabilities', 'plan') },
  { id: 'llm-openai', groupKey: 'docs.group.llm', titleKey: 'docs.openai.title',
    summaryKey: 'docs.openai.summary', paragraphKeys: ['docs.openai.body'],
    operations: findOperations('openai-chat') },
  { id: 'llm-anthropic', groupKey: 'docs.group.llm', titleKey: 'docs.anthropic.title',
    summaryKey: 'docs.anthropic.summary', paragraphKeys: ['docs.anthropic.body'],
    operations: findOperations('anthropic-messages') },
  { id: 'llm-agent', groupKey: 'docs.group.llm', titleKey: 'docs.agentRouter.title',
    summaryKey: 'docs.agentRouter.summary',
    paragraphKeys: ['docs.agentRouter.body', 'docs.agentRouter.headers',
      'docs.agentRouter.waiting', 'docs.agentRouter.remember', 'docs.agentRouter.troubleshoot'],
    operations: findOperations('agent-status') },
  { id: 'capability-hints', groupKey: 'docs.group.llm', titleKey: 'docs.capabilityHints.title',
    summaryKey: 'docs.capabilityHints.summary',
    paragraphKeys: ['docs.capabilityHints.body', 'docs.capabilityHints.pass',
      'docs.capabilityHints.control', 'docs.capabilityHints.triage',
      'docs.capabilityHints.menu', 'docs.capabilityHints.closure',
      'docs.capabilityHints.shell'],
    operations: findOperations('capability-guide'), relatedOperationIds: ['capabilities'] },
  { id: 'llm-streaming', groupKey: 'docs.group.llm', titleKey: 'docs.streaming.title',
    summaryKey: 'docs.streaming.summary', paragraphKeys: ['docs.streaming.body'], operations: [],
    relatedOperationIds: ['openai-chat', 'anthropic-messages'] },
  { id: 'skills', groupKey: 'docs.group.llm', titleKey: 'docs.skills.title',
    summaryKey: 'docs.skills.summary',
    paragraphKeys: ['docs.skills.body', 'docs.skills.headers', 'docs.skills.segment'],
    operations: findOperations('skills-index', 'skill-full', 'skill-feedback'),
    relatedOperationIds: ['agent-status'] },
  { id: 'graphs', groupKey: 'docs.group.llm', titleKey: 'docs.graphs.title',
    summaryKey: 'docs.graphs.summary',
    paragraphKeys: ['docs.graphs.body', 'docs.graphs.events'],
    operations: findOperations('graphs-index', 'graph-run', 'graph-report', 'graph-abandon'),
    relatedOperationIds: ['agent-status'] },
  { id: 'ai-image', groupKey: 'docs.group.generate', titleKey: 'docs.image.title',
    summaryKey: 'docs.image.summary', paragraphKeys: ['docs.image.body', 'docs.image.billing'],
    operations: findOperations('image-generation') },
  { id: 'ai-video', groupKey: 'docs.group.generate', titleKey: 'docs.video.title',
    summaryKey: 'docs.video.summary', paragraphKeys: ['docs.video.body', 'docs.video.frames'],
    operations: findOperations('video-generation'), relatedOperationIds: ['get-job'] },
  { id: 'tts', groupKey: 'docs.group.generate', titleKey: 'docs.tts.title',
    summaryKey: 'docs.tts.summary', paragraphKeys: ['docs.tts.body'],
    operations: findOperations('speech') },
  { id: 'image-search', groupKey: 'docs.group.search', titleKey: 'docs.imageSearch.title',
    summaryKey: 'docs.imageSearch.summary',
    paragraphKeys: ['docs.imageSearch.body', 'docs.search.pagination'],
    operations: findOperations('images-search') },
  { id: 'video-search', groupKey: 'docs.group.search', titleKey: 'docs.videoSearch.title',
    summaryKey: 'docs.videoSearch.summary',
    paragraphKeys: ['docs.videoSearch.body', 'docs.search.pagination'],
    operations: findOperations('videos-search') },
  { id: 'audio-search', groupKey: 'docs.group.search', titleKey: 'docs.audioSearch.title',
    summaryKey: 'docs.audioSearch.summary',
    paragraphKeys: ['docs.audioSearch.body', 'docs.search.pagination'],
    operations: findOperations('sounds-search') },
  { id: 'jobs', groupKey: 'docs.group.workflow', titleKey: 'docs.jobs.title',
    summaryKey: 'docs.jobs.summary',
    paragraphKeys: ['docs.jobs.body', 'docs.jobs.retry', 'docs.jobs.cancel'],
    operations: findOperations('get-job', 'cancel-job') },
  { id: 'assets', groupKey: 'docs.group.workflow', titleKey: 'docs.assets.title',
    summaryKey: 'docs.assets.summary', paragraphKeys: ['docs.assets.body'],
    operations: findOperations('get-asset', 'delete-asset') },
  { id: 'ingest', groupKey: 'docs.group.workflow', titleKey: 'docs.ingest.title',
    summaryKey: 'docs.ingest.summary', paragraphKeys: ['docs.ingest.body', 'docs.ingest.billing'],
    operations: findOperations('ingest') },
  { id: 'quotas-errors', groupKey: 'docs.group.workflow', titleKey: 'docs.errors.title',
    summaryKey: 'docs.errors.summary', paragraphKeys: ['docs.errors.body', 'docs.errors.retry'],
    operations: [] },
  { id: 'agent-skill', groupKey: 'docs.group.agent', titleKey: 'docs.agent.title',
    summaryKey: 'docs.agent.summary', paragraphKeys: ['docs.agent.body', 'docs.agent.connection'],
    operations: [] },
] as const satisfies readonly DocSection[];

/** Stable typed content for both public readers and portable reference exports. */
export function getApiDocSections(): readonly DocSection[] { return SECTIONS; }

/** The canonical client-operation set, with no workflow duplication. */
export function getDocOperations(): readonly DocOperation[] { return OPERATIONS; }
