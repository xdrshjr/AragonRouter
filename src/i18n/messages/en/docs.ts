/** Public reference copy, shared by the reader and downloadable artifacts. */
export const docs = {
  'docs.title': 'API documentation',
  'docs.subtitle': 'Connect your applications and agents through one gateway.',
  'docs.metaTitle': 'API documentation',
  'docs.search': 'Search documentation',
  'docs.searchPlaceholder': 'Search endpoints, fields, or topics…',
  'docs.searchResults': '{count} sections',
  'docs.noResults': 'No matching sections. Try a different term.',
  'docs.clearSearch': 'Clear search',
  'docs.toc': 'On this page',
  'docs.copySection': 'Copy section',
  'docs.copyAll': 'Copy reference',
  'docs.copyAgent': 'Copy for agent',
  'docs.copyCode': 'Copy code',
  'docs.copyCommand': 'Copy command',
  'docs.copied': 'Copied',
  'docs.copyFailed': 'Copy failed',
  'docs.manualCopy': 'Select all and copy manually',
  'docs.downloadReference': 'Download reference',
  'docs.downloadSkill': 'Download SKILL.md',
  'docs.parameters': 'Parameters',
  'docs.field': 'Field',
  'docs.type': 'Type',
  'docs.required': 'Required',
  'docs.optional': 'Optional',
  'docs.description': 'Description',
  'docs.response': 'Response',
  'docs.authentication': 'Authentication',
  'docs.agentTitle': 'Bring your agent',
  'docs.agentDescription': "Install a project skill with a ready-to-use personal connection, " +
    "or download the public reference.",
  'docs.agentTarget': 'Agent target',
  'docs.installShell': 'Command shell',
  'docs.installCommand': 'Project installation command',
  'docs.installNote': 'Run in your project directory. Requires Node.js 22.5 or later.',
  'docs.agentSectionLink': 'How Agent augmentation behaves for callers',
  'docs.agentNext': "Open Install to configure your gateway address and personal key together. " +
    "No additional environment setup is needed.",
  'docs.originPending': 'Resolving this gateway address…',
  'docs.publicBadge': 'Public reference',
  'docs.language': 'Example language',
  'docs.overview': 'Overview',
  'docs.requestExample': 'Request example',
  'docs.successStatus': 'Success status',
  'docs.relatedOperations': 'Related operations',
  'docs.group.start': 'Get started',
  'docs.group.llm': 'Language models',
  'docs.group.generate': 'Media generation',
  'docs.group.search': 'Asset search',
  'docs.group.workflow': 'Workflows',
  'docs.group.agent': 'Agent integration',
  'docs.quickstart.title': 'Your first request',
  'docs.quickstart.summary':
    'Discover a model, set your gateway key, and make one deliberate request.',
  'docs.quickstart.body':
    'Sign in and issue your own ar- key in My credentials. Registration may be ' +
    'disabled; contact the administrator when needed. Set ARAGON_BASE_URL to the ' +
    'gateway origin and ARAGON_API_KEY in your runtime. Discover models and ' +
    'capabilities before generating. Reading this page and installing the skill ' +
    'consume no quota.',
  'docs.authentication.title': 'Authentication and ownership',
  'docs.authentication.summary': 'Keep gateway credentials in the calling environment.',
  'docs.authentication.body':
    'All scripts send Authorization: Bearer using ARAGON_API_KEY. LLM routes also ' +
    'accept x-api-key, but not a session cookie alone. Media routes and capabilities ' +
    'additionally accept console sessions. Revoked keys and disabled or deleted ' +
    'accounts return 401. Call from your backend or agent environment; cross-origin ' +
    'browser CORS access is not provided. Never forward the gateway key to external ' +
    'asset URLs.',
  'docs.authentication.ownership':
    'Administrators and their keys can manage all jobs and assets. Ordinary accounts ' +
    'can manage their account records using any of their valid keys. Records without ' +
    'a user belong only to their originating system key; a system key is not an ' +
    'administrator. Unknown and unauthorized resources both return 404.',
  'docs.agentRouter.title': 'Agent augmentation',
  'docs.agentRouter.summary': 'Models that carry reflection, genes and memory from the router.',
  'docs.agentRouter.body':
    'For models an administrator has switched on, the router appends a short advisory block to the end of your last user message: notes you saved, relevant experience and, in long tasks, a second opinion from a fast reviewer. Your request is otherwise unchanged and the response is never rewritten. Send x-aragon-agent: off to skip it for one request, and x-aragon-conversation to separate conversations that start with the same text. An administrator may also publish organization guidance, read-only notes such as house style or terminology, which ride in the same block when they apply to your model and plan; the same header opts out, and text that must always apply belongs in the route system prompt instead.',
  'docs.agentRouter.headers':
    'When a request was augmented, the response carries x-aragon-agent with counts only, for example "reflection; guidance=1; gene=2; memory=3" (guidance counts organization guidance). GET /api/v1/agent reports what would apply to your key. After a preflight wait the value ends with "; wait=<ms>".',
  'docs.agentRouter.waiting':
    'By default the reviewer runs after your response and its advice reaches the next request, so latency is unchanged. An administrator may instead choose preflight: only on a request that ends with a tool result, the router waits for the reviewer up to a limit the administrator sets, then forwards the request either way. When it waited, the header ends with "; wait=<ms>", for example "reflection; gene=2; wait=1840", and the request log duration includes that wait. GET /api/v1/agent shows reflectionMode per model ("after" or "preflight").',
  'docs.agentRouter.remember':
    'In a chat message, start a line with #remember followed by the text and the router saves it to your memory and has the model confirm in one sentence. Text that looks like a secret is refused and not saved.',
  'docs.agentRouter.troubleshoot':
    'No x-aragon-agent header usually means one of: the model is not switched on for your tier, your master switch is off, an administrator disabled the layer for you, the daily fast-model allowance is used up, the conversation has no user message to attach to, or the fast model is temporarily unavailable. Send x-aragon-agent: off to see whether the augmentation caused a problem. If an augmented request is answered with HTTP 400, ask the administrator to run the compatibility check for that model; the router never retries a request without the augmentation.',
  'docs.capabilityHints.title': 'Capability hints',
  'docs.capabilityHints.summary':
    'Your Agent learns about image, video, speech and stock-media generation from the router, with nothing installed.',
  'docs.capabilityHints.body':
    'When an administrator switches capability hints on and your request clearly asks for an image, a video, a voice-over or stock media, the router appends a short block to your last user message that names the matching AragonRouter capability, the one HTTP call that uses it and how to fetch the result. Most requests get nothing, so the extra context is zero. The block never changes your instructions or tool permissions; when task triage is on (below) it is worded as a directive about the task instead of optional documentation. A client that cannot send an HTTP POST receives one sentence that points to the Studio page instead. If an AragonRouter Skill is already installed, it keeps priority.',
  'docs.capabilityHints.pass':
    'The block carries a capability pass: arp1.… in the Authorization bearer header, valid for about 20 minutes, for the capabilities named in the block only, and only for the generation, search, ingest, job-read and asset-read endpoints. It reads and writes only what its own key produced and cannot call the LLM endpoints, delete assets or cancel jobs. It may appear in the logs of your model provider, like the rest of the request.',
  'docs.capabilityHints.control':
    'Send x-aragon-capabilities: off to skip the block for one request (x-aragon-agent: off skips every augmentation). Members can switch it off under Agent settings; it needs reflection to be on. The response header x-aragon-agent adds capability=<n> when a block was attached.',
  'docs.capabilityHints.triage':
    'Task triage: when a new task arrives from a client that can run shell commands or scripts, the router can ask the fast model about it in the same request, so a need the keyword list cannot see (for example a landing page that needs a hero image) is attached to that very request. The router waits for the fast model for a bounded time (waitMs, 2.5 s by default); if the keyword list already matched, triage runs in the background and its answer rides the next request. The response header x-aragon-agent then carries a triage=<outcome> segment with one of five words: hit, none, timeout, late or detached. While the Agent has not called the capability yet, short reminder blocks repeat the call shape (at most 5 reminders over 12 requests) because the block is not part of your client history. Each triaged task costs one fast-model call and sends the task text to the fast-model provider; text that looks like a secret is skipped. The router has not verified that real clients follow the block.',
  'docs.capabilityHints.menu':
    'When a task reaches the router from a client with a shell or script tool, and nothing more specific speaks for that task, the router attaches one short deterministic menu (under 320 characters, at most once per task) naming the capabilities this key may use today, one HTTP path each. It needs no fast model, causes no wait and carries no capability pass: use the same API key as this LLM connection, or read GET /api/v1/capabilities for the shapes. It is background knowledge, so it says only "use one if the task needs it". A deployment can switch it off, and then every request is byte-for-byte what it was before this block existed.',
  'docs.capabilityHints.closure':
    'When a capability call fails, the router answers the next request of that task with the smallest block that changes what the Agent does next, chosen from the error code in the tool result: a fresh pass when the old one expired, the request fields once per task when the body was malformed, one "wait or tell the user" line plus a few quiet requests when the call was rate limited or out of quota, one "retry it now, it was free" line when the error body says retryable: true (the request never reached the upstream), or a final sentence with the Studio as the way out when this key can never make that call. The codes a failed job reports (job.error.code, for example submission_unknown) are classified the same way, and the capability they belong to is read from the job body itself. The response header x-aragon-agent does not change shape; the block is bounded per task and never repeats itself. The router has not verified that real clients surface the error body it reads.',
  'docs.capabilityHints.shell':
    'The call line follows the shell the client exposes. With only PowerShell available it reads: use curl.exe (not the curl alias) or Invoke-RestMethod, write the JSON body to a file and send it with --data-binary "@file.json". x-aragon-capabilities: off still switches off everything described here, triage and reminders included.',
  'docs.capabilityHints.guide':
    'GET /api/v1/capabilities/{id}/guide returns the full guide of one capability as Markdown (at most 6 KB), including your own limits and quota. The block links to it; nothing fetches it for you.',
  'docs.discovery.title': 'Discover models and capabilities',
  'docs.discovery.summary': 'Read live availability, limits, and personal quota before calling.',
  'docs.discovery.body':
    'GET /api/v1/models returns object=list with data entries containing id, object, ' +
    'owned_by, provider and optional display_name. An empty list is valid. Choose ' +
    'the matching endpoint for openai or anthropic. A route provider does not reveal ' +
    'its protocol: ask the administrator and send the public model id. The gateway ' +
    'does not translate protocols.',
  'docs.discovery.plan':
    'GET /api/v1/plan returns the plan of the key owner (plan, period, limits, usage, exempt). ' +
    'Monthly requests, monthly tokens and requests per minute are counted on the two LLM ' +
    'endpoints only; a refused call answers 429 with plan_quota_exceeded or plan_rate_limited ' +
    'before any upstream is contacted. The 429 body carries error.code, plan, limit, window, ' +
    'resets_at (quota) or retry_after_s (per minute) and upgrade_url. A quota refusal sends ' +
    'x-should-retry: false (do not retry until resets_at); a per-minute refusal sends ' +
    'Retry-After. Read usage.resetsAt to know when the window rolls over. ' +
    'Administrators and system keys answer exempt=true with zero limits.',
  'docs.discovery.limits':
    'GET /api/v1/capabilities returns six entries with id, kind, label, enabled, ' +
    'available, unavailableReason, limits and quota. available does not guarantee ' +
    'quota or future success. Image limits.models contains string ids; video models ' +
    'are objects with id, label, profile, modes, resolutions, maxRefImages, ' +
    'supportsLastFrame and supportsCameraFixed. Use object.id, not the object. TTS ' +
    'limits.voices also contains objects: use voices[].id or defaultVoice. Empty ' +
    'defaults do not authorize guessing a model or voice. Built-in video ' +
    'descriptions do not prove entitlement.',
  'docs.openai.title': 'OpenAI compatible messages',
  'docs.openai.summary': 'Use chat/completions with a discovered public model id.',
  'docs.openai.body':
    'Send model and messages, with max_tokens:64 for the minimal example. Read ' +
    'choices[0].message.content. Success retains the upstream OpenAI response shape. ' +
    'Gateway errors use type=error and error.type/message. An optional OpenAI SDK ' +
    'uses base_url=ORIGIN + /api/v1 and max_retries=0. Do not repeat /v1 or send an ' +
    'internal route target id.',
  'docs.anthropic.title': 'Anthropic messages',
  'docs.anthropic.summary': 'Use messages with max_tokens and the native Anthropic response.',
  'docs.anthropic.body':
    'Send model, messages and max_tokens. The example sends anthropic-version: ' +
    '2023-06-01; the gateway can supply its configured default when absent. Read ' +
    'text blocks in content. The optional Anthropic SDK uses base_url=ORIGIN + /api ' +
    'and max_retries=0, since the SDK appends /v1/messages. Model support follows ' +
    'the selected upstream protocol.',
  'docs.streaming.title': 'Streaming responses',
  'docs.streaming.summary': 'Handle complete SSE events and detect truncated generations.',
  'docs.streaming.body':
    'Set stream:true and Accept:text/event-stream. SSE events end at blank lines, ' +
    'not at network chunk boundaries; data may span multiple lines and UTF-8 ' +
    'characters may span chunks. OpenAI ends with [DONE]; Anthropic ends with ' +
    'message_stop, while error is a failure. EOF before a terminal marker means a ' +
    'possibly truncated generation. Preserve received text and do not automatically ' +
    'resubmit. curl displays raw events; Python requires requests and Node.js ' +
    'requires 22.5 or later with an .mjs file.',
  'docs.image.title': 'Generate images',
  'docs.image.summary': 'Generate one or more images and handle partial success safely.',
  'docs.image.body':
    'prompt is required, with a factory maximum of 2000 characters. count defaults ' +
    'to 1 and ranges from 1 to 4. size comes from limits.sizes, factory default ' +
    '2048x2048; model must be configured and serviceable. watermark defaults to true.' +
    ' referenceImage accepts one HTTPS URL, image data URI or owned gateway asset ' +
    'path, subject to SSRF, ownership and size checks. Use count and referenceImage ' +
    'rather than upstream n or image fields.',
  'docs.image.billing':
    'HTTP 200 contains data.assets, failed, optional errors, model and latencyMs. A ' +
    'partial result is still 200: use completed assets and never resend the entire ' +
    'batch merely because failed is positive. Quota is reserved by count and ' +
    'refunded only for failures the server determines refundable. Disconnects, ' +
    'submission_unknown, and storage failures after delivery may remain billed; ' +
    'neither assets.length nor failed proves the final debit. Check authenticated ' +
    'quota after uncertainty.',
  'docs.video.title': 'Generate videos',
  'docs.video.summary': 'Submit once, save the job id, then read the existing task.',
  'docs.video.body':
    'prompt is required (factory maximum 2000). Defaults: mode=description, ' +
    'duration=5 seconds (integer 4–12), aspectRatio=16:9 (also 9:16 or 1:1), ' +
    'resolution=720p (also 480p or 1080p), watermark=false, cameraFixed=false. ' +
    'Choose options from the selected live model descriptor. A 202 response may ' +
    'already contain a failed job: inspect status/error and save data.job.id ' +
    'immediately. There are no completion webhooks or global idempotency keys.',
  'docs.video.frames':
    'keyframe requires firstFrameUrl; lastFrameUrl is allowed only if the model ' +
    'supports it, and referenceImageUrls must be absent. reference uses ' +
    'referenceImageUrls with a product maximum of 8, often lower by model. ' +
    'description normally has no images; its compatibility form accepts up to two ' +
    'referenceImageUrls and normalizes them to keyframes. Explicit ' +
    'firstFrameUrl/lastFrameUrl in description is rejected. Gateway reference images ' +
    'require sides 300–6000px and aspect ratio 0.4–2.5.',
  'docs.tts.title': 'Synthesize speech',
  'docs.tts.summary': 'Receive a protected MP3 asset or consume audio bytes.',
  'docs.tts.body':
    'text is required, factory maximum 1000 characters; use live limits.maxChars. ' +
    'Choose voice from defaultVoice or voices[].id. speed defaults to 1; recommended ' +
    '0.5–2. The adapter accepts finite 0.1–3 and clamps to 0.5–2, while values ' +
    'outside 0.1–3 are invalid. response=url (default) returns data.asset, voice and ' +
    'durationMs; response=stream returns audio/mpeg. No format selector is provided: ' +
    'output is MP3. A failure before streaming may be JSON; check HTTP and MIME ' +
    'before writing bytes. Streaming ends after at most 300 seconds and normal EOF ' +
    'cannot prove semantic audio completeness.',
  'docs.imageSearch.title': 'Search images',
  'docs.imageSearch.summary': 'Find images, preserve attribution, and use opaque pagination.',
  'docs.imageSearch.body':
    'Send query (1–200 characters) and optional perPage (default 20, factory maximum ' +
    '30). orientation is landscape, portrait or squarish; color/orderBy follow live ' +
    'limits. Items contain id, description, width, height, color, thumbUrl, ' +
    'previewUrl, downloadUrl, author, pageUrl and optional downloadLocation. Keep ' +
    'attribution and original downloadLocation when saving Unsplash material.',
  'docs.videoSearch.title': 'Search videos',
  'docs.videoSearch.summary': 'Find video previews and download locations.',
  'docs.videoSearch.body':
    'query is required (maximum 200); perPage defaults to 20 with factory maximum 80.' +
    ' orientation is landscape, portrait or mixed. Items contain id, width, height, ' +
    'durationMs, thumbUrl, previewUrl, downloadUrl, author and pageUrl. Search does ' +
    'not save items into your asset library.',
  'docs.audioSearch.title': 'Search sound effects',
  'docs.audioSearch.summary': 'Find preview-quality audio with its author and license.',
  'docs.audioSearch.body':
    'query is required (maximum 200); perPage defaults to 20 with factory maximum ' +
    '150. Discover audioType, sort, minDurationSeconds and maxDurationSeconds in ' +
    'limits. Items contain id, name, description, durationMs, tags, license, author, ' +
    'previewUrl, downloadUrl, pageUrl and optional waveformUrl, sizeBytes, channels ' +
    'and sampleRate. These are previews; OAuth original-quality downloads are not ' +
    'promised.',
  'docs.search.pagination':
    'Search returns data.items,total,hasMore,nextCursor,attribution. Resend ' +
    'nextCursor unchanged with the same query and filters; do not parse it or invent ' +
    'a page number. A disabled upstream can invalidate a cursor (400 ' +
    'invalid_cursor): restart from the first page. Preserve service and author ' +
    'attribution. External downloadUrl requests must not inherit gateway credentials.',
  'docs.jobs.title': 'Read and cancel jobs',
  'docs.jobs.summary': 'Bound polling by the task deadline and retry reads only.',
  'docs.jobs.body':
    'Queued/running are live; succeeded/failed/expired/cancelled are terminal. phase ' +
    'is presentation progress, not a terminal state. Poll with ARAGON_JOB_ID ' +
    'separately from generation. Require a valid epoch-millisecond deadlineAt; use ' +
    'min(deadlineAt+60s, start+121min). Begin at 2 seconds, increasing to 10. Before ' +
    'every request and wait, recompute remaining budget; GET timeout is at most 30 ' +
    'seconds and remaining time. An earlier deadline tightens the budget. Missing ' +
    'deadline stops with the saved id.',
  'docs.jobs.retry':
    'Stop on 401/403/404 and other nonrecoverable 4xx. For 429 honor valid ' +
    'Retry-After seconds or HTTP-date, default 10 seconds, within the total budget. ' +
    'Retry only GET after network failures or 502/503/504, stopping after 5 ' +
    'consecutive failures; valid responses reset that count. Always retain the job ' +
    'id on errors, timeout or interruption. succeeded with asset=null means no asset ' +
    'currently available; do not regenerate automatically.',
  'docs.jobs.cancel':
    'Cancel returns 202 with data.job, upstreamStillRunning:true and notice. ' +
    'Cancellation is local: upstream work and billing may continue, quota is not ' +
    'refunded. Cancelling a terminal task returns 409 job_already_finished. A task ' +
    'error is distinct from HTTP failure and stops automatic polling.',
  'docs.assets.title': 'Download and delete assets',
  'docs.assets.summary': 'Protected gateway paths return bytes, not JSON.',
  'docs.assets.body':
    'Asset URLs are relative protected paths, not public sharing links. Resolve ' +
    'against the chosen origin, require exactly that origin, no userinfo/query/hash ' +
    'and one encoded nonempty id after /api/v1/media/assets/. Send the gateway key ' +
    'only there and refuse redirects. GET supports Range (206), If-None-Match (304 ' +
    'reuses a local copy) and 416 (correct the range); the basic example requires ' +
    '200. DELETE returns 204 with no body; authorized repeat deletion is 204. ' +
    'Explicit deletion immediately reclaims files with no remaining references.',
  'docs.ingest.title': 'Save search material',
  'docs.ingest.summary': 'Save allowed CDN results with real attribution.',
  'docs.ingest.body':
    'sourceUrl is required, trimmed maximum 2048, and must belong to a CDN allowed ' +
    'by an enabled search upstream; this is not a general URL downloader. Pass ' +
    'attribution.text and attribution.url from the result. text is cleaned, trimmed ' +
    'and truncated to 200; url must be http(s), maximum 512. Attribution is ' +
    'recommended, not server-required. source is inferred by the server. There is no ' +
    'title parameter: asset title comes from cleaned attribution.text or null. ' +
    'Forward original downloadLocation for Unsplash download accounting; never ' +
    'fabricate it.',
  'docs.ingest.billing':
    'A successful save returns 201 with data.asset and consumes one additional unit ' +
    'of the matching search capability, separate from the search call. Saving shares ' +
    'generation concurrency slots: save serially to reduce 429 responses.',
  'docs.errors.title': 'Quota, errors, and retries',
  'docs.errors.summary': 'Preserve uncertainty and avoid duplicate paid submissions.',
  'docs.errors.body':
    'quota contains unit,dailyLimit,used,remaining,resetsAt. dailyLimit=0 and ' +
    'remaining=null mean unlimited. Quota resets at UTC midnight; display resetsAt ' +
    'in local time. Images count per image, videos per video, TTS per thousand JS ' +
    'string characters rounded up, search per call. Changing your own key does not ' +
    'bypass account quota. LLM errors and media errors have different envelopes; ' +
    'media errors carry error.code/message and sometimes field; internal_error can ' +
    'also occur.',
  'docs.errors.retry':
    'Disable SDK/client automatic retries. Model/capability discovery, job GET and ' +
    'asset GET allow bounded retries. Search consumes quota: retry only after an ' +
    'explicitly recoverable rejection. Never blindly resend generation after a ' +
    'timeout, disconnect, 502/504 or submission_unknown; it may already be billed. ' +
    'Preserve request/job information, ask the user when another paid action is ' +
    'needed. Ordinary requests use a 600-second client timeout; requests timeout ' +
    'limits connect/read waits rather than an exact total wall clock. Stopping the ' +
    'local connection does not cancel upstream billing.',
  'docs.agent.title': 'Agent Skill installation',
  'docs.agent.summary': "Install reusable knowledge and a private project connection in one step.",
  'docs.agent.body': "Open /console/install, choose Codex, Claude Code, Cursor or Generic, " +
    "then generate and copy the instructions to your agent. The short-lived ticket creates a " +
    "dedicated personal key; the installer verifies public artifacts and writes the skill, " +
    "reference, runtime and project connection. Use --upgrade for verified unchanged earlier " +
    "versions. Modified or unknown files are preserved as conflicts. Use --replace-credentials " +
    "only for an explicit connection replacement. Installation runs discovery without paid " +
    "generation. Generic agents must explicitly read SKILL.md.",
  'docs.agent.connection': "connection.json schemaVersion 2 contains only public metadata, a " +
    "fixed credentialsFile path and skill/reference/runtime/gitignore SHA-256 hashes. The " +
    "private .local/credentials.json stores the baseUrl and personal key together. " +
    "scripts/aragon.mjs reads this pair automatically, independent of cwd, and ignores " +
    "conflicting environment variables. Corrupt private configuration fails closed. Secrets " +
    "and recovery files are protected and Git-ignored; Windows requires native ACL support. " +
    "Revoke connections on the Install page or in My credentials. Legacy installs without the " +
    "local runtime may keep using ARAGON_BASE_URL and ARAGON_API_KEY, or upgrade from " +
    "/console/install.",
  'docs.agentPrompt': "For an automatically configured project connection, open " +
    "{origin}/console/install, sign in, generate the account-linked instructions, and execute " +
    "those exact instructions in the current project. Do not ask the user to manually set " +
    "ARAGON_API_KEY for this connected installation. Review the installer before executing it; " +
    "never print tickets or credentials. After installation, read the selected " +
    "aragon-router-api/SKILL.md and run its scripts/aragon.mjs doctor. Public manifest: " +
    "{origin}/api/docs/manifest?lang={lang}. Verify sizes and SHA-256 before writing SKILL.md, " +
    "references/api-reference.md or the key-free connection.json. Choose .agents/skills for " +
    "Codex, .claude/skills for Claude Code, .cursor/skills for Cursor or .aragon/skills for " +
    "Generic. A public docs-only download contains no personal connection and must not be " +
    "reported as configured. Existing legacy environment examples remain compatible. Preserve " +
    "custom files and report conflicts. Do not run paid generation as an installation test. If " +
    "terminal execution or automatic discovery is unavailable, report that limitation and " +
    "explicitly read the installed SKILL.md.",
  'docs.skill.description':
    'Use when the user wants to call language models, generate images/video/speech, ' +
    'or search media through AragonRouter.',
  'docs.skill.steps': "Read only the relevant sections of references/api-reference.md. Prefer " +
    "the installed scripts/aragon.mjs tool: run doctor to validate the connection and discover " +
    "capabilities without generation, then request --method GET --path /api/v1/models for " +
    "models. Use request for both LLM protocols, image/video/speech generation, " +
    "image/video/sound search, job polling and asset downloads; POST accepts --json-file or " +
    "--json-stdin, downloads support --output. Use current model names, voices, limits and " +
    "quota from discovery. Submit video once, retain its job id, then poll that job. Never " +
    "print or copy private credentials; the tool reads its own project connection. Preserve " +
    "attribution and report actual results. Follow the reference retry rules and do not repeat " +
    "unknown paid submissions. If the local tool is absent, use the reference " +
    "environment-variable examples, or upgrade from the gateway installation page. Do not " +
    "require additional environment setup for an automatically connected installation.",
  'docs.field.model': 'Public model id from live discovery; empty examples must be replaced.',
  'docs.field.messages': 'Messages in the selected upstream protocol.',
  'docs.field.maxTokens': 'Maximum generated tokens; example budget 64.',
  'docs.field.stream': 'Use SSE when true; handle event framing and terminal markers.',
  'docs.field.prompt': 'Nonempty prompt; factory maximum 2000 characters.',
  'docs.field.count': 'Integer 1–4. Quota is initially reserved by count.',
  'docs.field.size': 'Choose a size from live limits.sizes.',
  'docs.field.watermark': 'Whether the selected model applies a watermark.',
  'docs.field.referenceImage': 'One HTTPS URL, image data URI or owned gateway asset.',
  'docs.field.mode': 'description, keyframe or reference; subject to model limits.',
  'docs.field.duration': 'Integer seconds 4–12; use selected model limits.',
  'docs.field.aspectRatio': '16:9, 9:16 or 1:1, subject to model support.',
  'docs.field.resolution': '480p, 720p or 1080p, subject to model support.',
  'docs.field.cameraFixed': 'Requires selected model support.',
  'docs.field.firstFrame': 'Required only in keyframe mode.',
  'docs.field.lastFrame': 'Optional keyframe tail if supported.',
  'docs.field.references': 'Reference images; product maximum 8, model may allow fewer.',
  'docs.field.text': 'Nonempty text, limited by live maxChars.',
  'docs.field.voice': 'String id from voices[].id or defaultVoice.',
  'docs.field.speed': 'Recommended 0.5–2; finite 0.1–3 accepted and clamped.',
  'docs.field.response': 'url returns JSON; stream returns audio/mpeg.',
  'docs.field.query': 'Nonempty search query, maximum 200 characters.',
  'docs.field.perPage': 'Default 20; maximum depends on capability limits.',
  'docs.field.cursor': 'Opaque nextCursor, resent unchanged with original filters.',
  'docs.field.orientation': 'Choose orientation from this capability limits.',
  'docs.field.filter': 'Choose supported filter values from live limits.',
  'docs.field.id': 'Opaque resource id, encoded as one URL path segment.',
  'docs.field.capabilityId': 'Capability id: ai_image, ai_video, tts, image_search, video_search or audio_search.',
  'docs.field.lang': 'Language of the headings, en or zh-CN.',
  'docs.field.shell': 'Shell the example command is written for: posix or powershell.',
  'docs.field.sourceUrl': 'Allowed search CDN URL, trimmed maximum 2048 characters.',
  'docs.field.attribution': 'Recommended real source attribution; text≤200, http(s) url≤512.',
  'docs.field.downloadLocation': 'Original Unsplash downloadLocation, never fabricated.',
  'docs.example.json': 'JSON request',
  'docs.example.stream': 'Incremental streaming',
  'docs.example.binary': 'Download bytes',
  'docs.example.poll': 'Read-only job polling',
  'docs.example.partial': 'Partial image result',
  'docs.example.uncertain': 'Possibly billed image failure',
  'docs.example.empty': 'Empty response',
  'docs.example.note':
    'Set the runtime variables before running. Refuse redirects and preserve errors.',
  'docs.example.modelNote':
    'Replace REPLACE_WITH_DISCOVERED_MODEL with a supported public model id.',
  'docs.example.binaryNote':
    'Check HTTP and MIME before publishing the complete file; preserve an existing ' +
    'target on failure.',
  'docs.error.invalidRequest': 'Correct message/field; do not repeat unchanged input.',
  'docs.error.textTooLong': 'Split according to live maxChars; each synthesis is metered.',
  'docs.error.invalidCursor': 'Discard the cursor and restart the original search.',
  'docs.error.noCredential': 'Administrator probe only: configure a credential.',
  'docs.error.confirmRequired': 'Administrator live test only: billing confirmation is required.',
  'docs.error.authentication': 'Check your gateway key and account status.',
  'docs.error.disabled': 'Contact the administrator; repeated calls cannot enable this capability.',
  'docs.error.tier': 'Ask the administrator to grant your account tier access.',
  'docs.error.notFound': 'Stop reading: missing, expired or unauthorized; never enumerate ids.',
  'docs.error.finished': 'Read the job and handle its existing terminal state.',
  'docs.error.scope': 'Administrator quota scope changed; refresh before modifying.',
  'docs.error.conflict': 'Administrator configuration conflict; refresh and correct it.',
  'docs.error.requestLarge': 'Reduce JSON or inline-image size.',
  'docs.error.assetLarge': 'Choose a smaller asset or output.',
  'docs.error.storage': 'Delete your unneeded assets or contact the administrator.',
  'docs.error.unsupported': 'Use a supported image, audio or video format.',
  'docs.error.content': 'Revise user content; never resubmit automatically.',
  'docs.error.quota': 'Wait until quota.resetsAt or request an increased limit.',
  'docs.error.inflight': 'Wait for current work, then honor Retry-After.',
  'docs.error.jobs': 'Wait for existing video jobs to finish and retain their ids.',
  'docs.error.rate':
    'Honor Retry-After; generate again only after a confirmed pre-submission ' +
    'rejection.',
  'docs.error.probe': 'Administrator probe only: wait for Retry-After.',
  'docs.error.upstream':
    'The body carries retryable: true when the request never left the gateway (nothing was '
    + 'billed) and false when the provider already answered. Bounded read retries are '
    + 'allowed; never repeat uncertain generation.',
  'docs.error.invalidResponse': 'Preserve request/job information and contact the administrator.',
  'docs.error.notConfigured': 'Contact the administrator; this is not a client parameter error.',
  'docs.error.unavailable': 'Refresh discovery and avoid frequent retries.',
  'docs.error.egress':
    'The body carries retryable: true when no request was handed to the tunnel. Contact '
    + 'the administrator about gateway egress.',
  'docs.error.timeout': 'Generation may be submitted; query the saved job, do not resubmit.',
  'docs.job.unknown':
    'Retain the job id; submission and billing may have occurred. Stop polling this ' +
    'failed task.',
  'docs.job.failed': 'Report the generation failure; let the user decide whether to create again.',
  'docs.job.expired': 'The upstream task expired; retain the id and report the terminal result.',
  'docs.job.deadline':
    'The gateway stopped waiting at its deadline; preserve the task information.',
  'docs.job.download': 'The generated result could not be stored; never fabricate an asset URL.',
  'docs.job.invalid': 'The upstream task result was unreadable; retain the error and id.',

  'docs.skills.title': 'Platform skills',
  'docs.skills.summary':
    'Short instructions the router delivers with your own requests, with nothing installed.',
  'docs.skills.body':
    'GET /api/v1/skills lists the skills a key may receive: the platform library plus the ' +
    "key owner's own published skills, filtered by plan, by model and by enabled. Each entry " +
    'carries slug, name, description, when, tags, version, scope and units, where units is ' +
    'the cost of the full card so a client can decide whether to expand it. GET ' +
    '/api/v1/skills/{slug} returns one skill as text/markdown, with an ETag and a private ' +
    'one-minute cache; sending If-None-Match answers 304. Neither call spends quota, and a ' +
    'slug that belongs to someone else answers exactly like one that does not exist.',
  'docs.skills.headers':
    'Two request headers tune the delivery of one call. x-aragon-skills: off skips skills for ' +
    'that request only - it lowers, it never raises. x-aragon-skills: slug-a,slug-b promotes ' +
    'up to three skills for that request; promotion changes order only, so every gate ' +
    '(enabled, status, scope, plan, model, the card ceiling and the budget) still applies, ' +
    'and an unknown slug is ignored silently.',
  'docs.skills.segment':
    'When skills rode along, the response header x-aragon-agent gains a skill=<n> segment ' +
    'with the number of cards placed; the segments that were already there keep their ' +
    'meaning and their order. The request log stores the same placement in agent_applied as ' +
    'an s<n> run. GET /api/v1/agent reports what would apply to this key before you send ' +
    'anything.',
  'docs.skills.feedback':
    'POST /api/v1/skills/{slug}/feedback records one verdict about a card that was delivered: ' +
    'helped, misleading, not_applicable or outdated, with an optional note of up to 200 ' +
    'characters. It answers counts only - helped, misleading, flagged, pinCleared - never the ' +
    'skill itself. Three verdicts per skill per key per day; the fourth answers 409 ' +
    'SKILL_LIMIT_REACHED. A verdict never switches a skill off: at most it flags it for review, ' +
    'which costs its pin slot and nothing else. A slug that belongs to somebody else answers the ' +
    'same 404 as one that does not exist.',
  'docs.field.skillSlug': 'The slug of a skill this key can read.',
  'docs.field.verdict':
    'One of helped, misleading, not_applicable or outdated. not_applicable means the card was ' +
    'irrelevant to the task (a retrieval problem), not that the content is wrong.',
  'docs.field.verdictNote': 'An optional short note, at most 200 characters.',

  'docs.graphs.title': 'Workflow runs',
  'docs.graphs.summary':
    'Read which workflows a key may use, then read and drive one run of it.',
  'docs.graphs.body':
    'GET /api/v1/graphs lists the workflows this key can hit right now: the name, the status, '
    + 'how it triggers and the id of its last run. It never returns the workflow body - that '
    + 'arrives compiled into the envelope the gateway attaches to your own requests - and it never '
    + 'lists another account\'s workflows. GET /api/v1/graphs/runs/{runId} answers where a run is: '
    + 'the current step, its goal, the sentence that completes it, how many steps are done, and the '
    + 'two or three paths that leave it. Both calls spend no quota.',
  'docs.graphs.events':
    'POST /api/v1/graphs/runs/{runId}/events with an outcome of ok, blocked or skipped reports that '
    + 'a step is finished; only ok advances the run, because the gateway cannot guess which path a '
    + 'blocked step should have taken. Reporting the same (runId, step, outcome) again answers 200 '
    + 'without advancing twice, so a retried call is always safe. POST /api/v1/graphs/runs/{runId}/'
    + 'abandon gives up explicitly. A run that is already finished answers 409 GRAPH_RUN_FINISHED.',

  'docs.field.runId': 'The run id from the workflow list or from the attached envelope.',
  'docs.field.outcome':
    'One of ok, blocked or skipped. ok advances the run by one step; the other two are recorded and '
    + 'leave the run where it is.',
  'docs.field.note': 'An optional sentence the platform may use to judge the step.',

} as const;
