import type {
  AssetDto,
  AssetKind,
  Attribution,
  JobDto,
  JobStatus,
} from '@/components/console/capability-types';

/**
 * Request and result types of the member Studio client (`./media`). The readers that build
 * the results from a payload live in `./media-shapes`.
 */

/** The three search kinds, as the path segment of `POST /api/v1/media/search/{kind}`. */
export type SearchKind = 'images' | 'videos' | 'sounds';

export interface ImageGenerationRequest {
  prompt: string;
  size?: string;
  count?: number;
  watermark?: boolean;
  referenceImage?: string;
  model?: string;
}

export interface ImageGenerationResult {
  assets: AssetDto[];
  failed: number;
  errors: Array<{ code: string; message: string }>;
  model: string | null;
  latencyMs: number;
}

export interface VideoGenerationRequest {
  prompt: string;
  model?: string;
  mode?: string;
  duration?: number;
  aspectRatio?: string;
  resolution?: string;
  watermark?: boolean;
  cameraFixed?: boolean;
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  referenceImageUrls?: string[];
}

export interface JobCancelResult {
  job: JobDto;
  upstreamStillRunning: boolean;
  notice: string | null;
}

export interface SpeechRequest {
  text: string;
  voice?: string;
  speed?: number;
  response: 'url';
}

export interface SpeechResult {
  asset: AssetDto;
  voice: string | null;
  durationMs: number | null;
}

/** The filters every search kind may carry; each kind reads only its own. */
export interface SearchRequest {
  query: string;
  cursor?: string;
  perPage?: number;
  orientation?: string;
  color?: string;
  orderBy?: string;
  audioType?: string;
  sort?: string;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
}

/** One catalogue result, flattened so the grid does not care which kind produced it. */
export interface SearchItemDto {
  id: string;
  title: string | null;
  description: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  color: string | null;
  thumbUrl: string | null;
  previewUrl: string | null;
  downloadUrl: string | null;
  authorName: string | null;
  authorUrl: string | null;
  pageUrl: string | null;
  downloadLocation: string | null;
  tags: string[];
  license: string | null;
  waveformUrl: string | null;
}

export interface SearchPageDto {
  items: SearchItemDto[];
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
  attribution: Attribution | null;
}

export interface IngestRequest {
  sourceUrl: string;
  attribution?: { text?: string; url?: string };
  downloadLocation?: string;
}

/** Filters of the member's own asset list (`GET /api/me/media/assets`). */
export interface MyAssetsQuery {
  kind?: AssetKind | '';
  limit?: number;
  cursor?: string | null;
}

/** Filters of the member's own job list (`GET /api/me/media/jobs`). */
export interface MyJobsQuery {
  status?: JobStatus | '';
  limit?: number;
  cursor?: string | null;
}
