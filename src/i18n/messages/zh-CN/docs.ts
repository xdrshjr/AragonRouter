import type { docs as EnDocs } from '@/i18n/messages/en/docs';

export const docs: Record<keyof typeof EnDocs, string> = {
  'docs.title': '调用文档',
  'docs.subtitle': '通过一个网关连接应用与 Agent。',
  'docs.metaTitle': 'API 调用文档',
  'docs.search': '搜索文档',
  'docs.searchPlaceholder': '搜索接口、字段或主题…',
  'docs.searchResults': '{count} 个章节',
  'docs.noResults': '没有匹配章节，请尝试其他关键词。',
  'docs.clearSearch': '清空搜索',
  'docs.toc': '文档目录',
  'docs.copySection': '复制章节',
  'docs.copyAll': '复制全文',
  'docs.copyAgent': '复制给 Agent',
  'docs.copyCode': '复制代码',
  'docs.copyCommand': '复制命令',
  'docs.copied': '已复制',
  'docs.copyFailed': '复制失败',
  'docs.manualCopy': '全选后手动复制',
  'docs.downloadReference': '下载完整文档',
  'docs.downloadSkill': '下载技能文件',
  'docs.parameters': '请求参数',
  'docs.field': '字段',
  'docs.type': '类型',
  'docs.required': '必填',
  'docs.optional': '可选',
  'docs.description': '说明',
  'docs.response': '响应',
  'docs.authentication': '身份认证',
  'docs.agentTitle': '让 Agent 学会调用',
  'docs.agentDescription': "安装项目级 Skill 并自动配置个人连接，也可下载公开参考文档。",
  'docs.agentTarget': 'Agent 目标',
  'docs.installShell': '命令环境',
  'docs.installCommand': '项目安装命令',
  'docs.installNote': '请在项目目录执行，需要 Node.js 22.5 或更新版本。',
  'docs.agentSectionLink': '了解 Agent 加持对调用方的影响',
  'docs.agentNext': "前往安装页面，一次配置网关地址和个人 Key，无需额外设置环境变量。",
  'docs.originPending': '正在确认当前网关地址…',
  'docs.publicBadge': '公开参考文档',
  'docs.language': '示例语言',
  'docs.overview': '概述',
  'docs.requestExample': '请求示例',
  'docs.successStatus': '成功状态',
  'docs.relatedOperations': '相关操作',
  'docs.group.start': '开始接入',
  'docs.group.llm': '文本模型',
  'docs.group.generate': 'AI 生成',
  'docs.group.search': '素材检索',
  'docs.group.workflow': '工作流',
  'docs.group.agent': 'Agent 接入',
  'docs.quickstart.title': '发起第一次调用',
  'docs.quickstart.summary': '发现可用模型，设置自己的网关凭证，再按需发起请求。',
  'docs.quickstart.body':
    '登录后，在「我的凭证」签发自己的 ar- Key。注册可能关闭，此时联系管理员开通。运行环境中设置 ARAGON_BASE_URL 为网关 ' +
    'origin，并设置 ARAGON_API_KEY。先发现模型及能力，再执行实际生成。阅读文档和安装 Skill 不消耗额度。',
  'docs.authentication.title': '认证与记录归属',
  'docs.authentication.summary': '将网关凭证保留在实际调用环境中。',
  'docs.authentication.body':
    '示例统一从 ARAGON_API_KEY 读取 Key，发送 Authorization: Bearer。LLM 也接受 x-api-key，但仅有会话 ' +
    'Cookie 不够。媒体与能力发现另外接受控制台会话。已撤销的 Key、已禁用或删除的账号返回 401。请从后端或 Agent 环境调用，当前不提供跨域浏览器 ' +
    'CORS 接入。绝不把网关凭证转发到外站素材 URL。',
  'docs.authentication.ownership':
    '管理员会话及其所属 Key 可以管理所有任务和资产。普通账号可用自己的任一有效 Key 管理本账号记录。没有 user 的记录仅属于原生产系统级 ' +
    'Key；系统级 Key 不等于管理员。未知和无权访问的资源都返回 404。',
  'docs.agentRouter.title': 'Agent 加持',
  'docs.agentRouter.summary': '带有路由站反思、基因与记忆能力的模型。',
  'docs.agentRouter.body':
    '对管理员开启的模型，路由站会在你最后一条用户消息的末尾追加一小段建议性内容：你保存的记忆、相关经验，以及长任务里快速评审者给出的第二意见。请求的其余部分保持不变，响应也不会被改写。发送 x-aragon-agent: off 可对单次请求关闭；用 x-aragon-conversation 区分开头相同的不同会话。管理员还可以发布“组织指引”（只读的团队规范、术语等），在适用于你的模型和档位时与上述内容一起放进同一个块；同一个退出头同样适用，必须始终生效的文本应当写进路由的系统提示。',
  'docs.agentRouter.headers':
    '请求被加持时，响应会带 x-aragon-agent，只含计数，例如 “reflection; guidance=1; gene=2; memory=3”（guidance 为组织指引条数）。GET /api/v1/agent 会告诉你这把 Key 会得到什么。发生预检等待后，该值会以 “; wait=<毫秒>” 结尾。',
  'docs.agentRouter.waiting':
    '默认情况下评审在响应之后运行，建议会在下一次请求时送达，延迟不变。管理员也可以选择“预检”：仅在以工具结果结尾的请求上，路由站会最多等待管理员设定的时长，无论是否拿到建议都会继续转发。发生等待时，响应头会以 “; wait=<毫秒>” 结尾，例如 “reflection; gene=2; wait=1840”，请求日志的耗时包含这段等待。GET /api/v1/agent 会逐模型给出 reflectionMode（“after” 或 “preflight”）。',
  'docs.agentRouter.remember':
    '在聊天消息中以 #记住（或 #remember）开头写一句话，路由站会把后面的内容保存到你的记忆，并让模型用一句话确认。看起来像密钥的内容会被拒绝，不会保存。',
  'docs.agentRouter.troubleshoot':
    '响应没有 x-aragon-agent 头，通常是以下原因之一：该模型未对你的档位开启、你关闭了总开关、管理员停用了你的 Agent 加持、今日快速模型额度已用完、对话里没有可附加的用户消息，或快速模型暂时不可用。发送 x-aragon-agent: off 可以确认问题是否由加持引起。如果被加持的请求返回 HTTP 400，请让管理员对该模型运行“兼容性自检”；路由站不会去掉加持后重发请求。',
  'docs.capabilityHints.title': '能力提示',
  'docs.capabilityHints.summary': '无需安装任何东西，你的 Agent 就能从路由站得知图像、视频、语音与素材能力。',
  'docs.capabilityHints.body':
    '管理员开启能力提示后，当你的请求明确需要图像、视频、配音或素材时，路由站会在最后一条用户消息末尾附上一小段说明：对应的 AragonRouter 能力、使用它的那一个 HTTP 调用，以及怎么取结果。绝大多数请求什么都不会附加，额外上下文为零。这段说明不会改变你的指令或工具权限；开启任务分诊（见下）后，它的措辞是针对该任务的指令，而不是可选文档。不能发送 HTTP POST 的客户端只会收到一句指向 Studio 页面的提示。若项目里已安装 AragonRouter Skill，则优先使用 Skill。',
  'docs.capabilityHints.pass':
    '说明里带有一枚能力通行证：arp1.…，放在 Authorization 的 Bearer 中，约 20 分钟有效，只限说明里列出的能力，且只能访问生成、检索、导入、任务读取与资产读取接口。它只能读写自己那把 Key 产生的内容，不能调用 LLM 接口、删除资产或取消任务。与请求的其余部分一样，它可能出现在你的模型供应商的日志里。',
  'docs.capabilityHints.control':
    '发送 x-aragon-capabilities: off 可对单次请求关闭这段说明（x-aragon-agent: off 会关闭全部加持）。成员可在 Agent 设置中关闭它；它依赖「反思」处于开启状态。附加了说明时，响应头 x-aragon-agent 会追加 capability=<n>。',
  'docs.capabilityHints.triage':
    '任务分诊：当带 shell 或脚本执行器的客户端发来新任务时，路由站可以在同一个请求里就这个任务问一次快速模型，于是关键词表看不见的需求（例如需要主视觉的落地页）也会附在这个请求上。路由站最多等待快速模型一段有限时间（waitMs，默认 2.5 秒）；关键词表已命中时，分诊转到后台，结论随下一个请求送达。响应头 x-aragon-agent 会追加 triage=<结果> 段，取值只有五个词：hit、none、timeout、late、detached。Agent 还没调用该能力时，会补发简短的提醒块重复调用形状（12 个请求内最多 5 次），因为这段说明不在你的客户端历史里。每个被分诊的任务消耗一次快速模型调用，并把任务文本发给快速模型的供应商；看起来像密钥的文本会被跳过。真实客户端是否照着这段说明去调，路由站并未验证。',
  'docs.capabilityHints.menu':
    '当带 shell 或脚本工具的客户端把一个任务发到网关，而没有更具体的内容替这个任务说话时，网关会附上一块简短的确定性菜单（不超过 320 字符，每个任务至多一次），只列出这把 Key 当前能用的能力与各自的 HTTP 路径。它不需要快速模型、不产生等待，也不携带通行证：用的是这条 LLM 连接的同一把 API Key，形状见 GET /api/v1/capabilities。它只是背景知识，所以只说「需要时再调用」。部署可以关掉它，关掉后每个请求都与这块出现之前逐字节相同。',
  'docs.capabilityHints.closure':
    '能力调用失败后，网关会对该任务的下一个请求补一块最有可能改变 Agent 下一步动作的内容，依据工具结果里的错误码选择：通行证过期就换一枚新的；请求体不对就补一次字段表（每个任务一次）；被限流或配额用尽就补一句「稍后再试」并安静若干轮；错误信封里 retryable: true（请求根本没有发出去）就补一句「这一次没发出、没计费，现在可以免费重试一次」；这把 Key 永远调不通就补一句终态并把 Studio 作为出口。任务级失败（job.error.code，例如 submission_unknown）按同一套规则分类，归属的能力直接取响应体里的 capability 字段。响应头 x-aragon-agent 的形状不变；块按任务设上限，绝不重复自己。网关未验证真实客户端是否会把它读取的错误体回显出来。',
  'docs.capabilityHints.shell':
    '调用行跟随客户端暴露的 shell。只有 PowerShell 时它写作：使用 curl.exe（不是 curl 别名）或 Invoke-RestMethod，把 JSON 请求体写入文件，再用 --data-binary "@file.json" 发送。x-aragon-capabilities: off 仍会关闭这里描述的一切，包括分诊与提醒。',
  'docs.capabilityHints.guide':
    'GET /api/v1/capabilities/{id}/guide 以 Markdown 返回某项能力的完整指南（不超过 6 KB），包含你自己的限额与配额。说明里附有它的链接，但不会替你去取。',
  'docs.discovery.title': '发现模型与能力',
  'docs.discovery.summary': '调用前读取实时可用性、参数限制与个人额度。',
  'docs.discovery.body':
    'GET /api/v1/models 返回 object=list，data 中包含 id、object、owned_by、provider 及可选 ' +
    'display_name。空列表合法。openai 与 anthropic 选择对应端点。provider=route ' +
    '不能判断协议，应询问管理员并发送公开模型 id；网关不做跨协议转换。',
  'docs.discovery.plan':
    'GET /api/v1/plan 返回密钥所有者的套餐信息（plan、period、limits、usage、exempt）。' +
    '每月请求数、每月 Token 数和每分钟请求数只在两个 LLM 入口上计数；被拒绝的调用在触达任何上游之前' +
    '返回 429（plan_quota_exceeded 或 plan_rate_limited）。429 响应体含 error.code、plan、limit、window、' +
    'resets_at（额度）或 retry_after_s（每分钟）与 upgrade_url；额度用尽带 x-should-retry: false' +
    '（在 resets_at 之前不要重试），每分钟限流带 Retry-After。读取 usage.resetsAt 可知额度窗口何时重置。' +
    '管理员与系统级密钥返回 exempt=true 且限额为 0。',
  'docs.discovery.limits':
    'GET /api/v1/capabilities 返回六项，包含 id、kind、label、enabled、available、unavailableReas' +
    'on、limits 和 quota。available 不保证额度或未来调用成功。图片 limits.models 是字符串 id 数组；视频模型是含 ' +
    'id、label、profile、modes、resolutions、maxRefImages、supportsLastFrame、supportsCamera' +
    'Fixed 的对象，传 object.id。TTS limits.voices 也是对象数组，传 voices[].id 或 ' +
    'defaultVoice。默认项为空时不要猜测。视频内置模型描述不代表实例已开通。',
  'docs.openai.title': 'OpenAI 兼容消息',
  'docs.openai.summary': '通过 chat/completions 调用发现到的公开模型。',
  'docs.openai.body':
    '传 model 和 messages；最小示例设置 max_tokens:64。读取 choices[0].message.content。成功保留 ' +
    'OpenAI 原生响应形状，网关错误为 type=error 与 error.type/message。可选 OpenAI SDK 的 base_url 为 ' +
    'ORIGIN + /api/v1，并设置 max_retries=0；不要重复 /v1，也不要发送内部路由 target id。',
  'docs.anthropic.title': 'Anthropic 消息',
  'docs.anthropic.summary': '通过 messages 和 max_tokens 使用原生 Anthropic 协议。',
  'docs.anthropic.body':
    '传 model、messages 和 max_tokens。示例带 anthropic-version: ' +
    '2023-06-01，缺省时网关可注入部署默认版本。读取 content 中的文本块。可选 Anthropic SDK 的 base_url 为 ORIGIN ' +
    '+ /api，SDK 会追加 /v1/messages，并设置 max_retries=0。模型参数遵循选定上游协议。',
  'docs.streaming.title': '流式响应',
  'docs.streaming.summary': '按完整 SSE 事件消费，识别生成中断。',
  'docs.streaming.body':
    '设置 stream:true 及 Accept:text/event-stream。SSE 事件以空行分隔，不以网络 chunk 分隔；data ' +
    '可跨多行，UTF-8 字符可跨块。OpenAI 以 [DONE] 结束；Anthropic 以 message_stop 结束，error ' +
    '为失败。没有终止标记即 EOF 表示可能截断，应保留已有输出，不自动重新提交。curl 显示原始事件；Python 依赖 requests，Node.js ' +
    '需要 22.5 或更新版本并以 .mjs 运行。',
  'docs.image.title': '图片生成',
  'docs.image.summary': '生成图片，并妥善处理局部成功与扣量不确定性。',
  'docs.image.body':
    'prompt 必填，出厂最长 2000 字符。count 默认 1，整数 1–4。size 取 limits.sizes，出厂默认 ' +
    '2048x2048；model 必须已配置且能服务。watermark 默认 true。referenceImage 可为单张 HTTPS URL、image ' +
    'data URI 或本人网关资产路径，受 SSRF、归属和大小校验。使用 count/referenceImage，而非上游 n/image 字段。',
  'docs.image.billing':
    'HTTP 200 包含 data.assets、failed、可选 errors、model 和 latencyMs。局部成功仍为 ' +
    '200；使用已完成资产，不因 failed 大于零重发整个批次。额度按 count ' +
    '预占，仅服务端认定可退款时返还。断线、submission_unknown、上游交付后存储失败等仍可能计费，assets.length 和 failed ' +
    '都不能证明最终扣量。不确定时查询鉴权配额。',
  'docs.video.title': '视频生成',
  'docs.video.summary': '只提交一次，保存任务 id，再读取已有任务。',
  'docs.video.body':
    'prompt 必填，出厂最长 2000。默认 mode=description，duration=5 秒（整数 ' +
    '4–12），aspectRatio=16:9（另有 9:16、1:1），resolution=720p（另有 ' +
    '480p、1080p），watermark=false、cameraFixed=false。具体值以模型实时能力为准。202 响应可能已含 failed ' +
    '任务，应立即检查 status/error 并保存 data.job.id。当前没有完成 Webhook 或全局幂等键。',
  'docs.video.frames':
    'keyframe 必须传 firstFrameUrl，模型支持时可传 lastFrameUrl，不能同时传 ' +
    'referenceImageUrls。reference 使用 referenceImageUrls，产品最多 8 张，模型可能更少。description ' +
    '通常不带图；兼容形式允许最多两项 referenceImageUrls 并归一为首尾帧，但直接传 firstFrameUrl/lastFrameUrl ' +
    '会拒绝。本站参考图要求每边 300–6000px、比例 0.4–2.5。',
  'docs.tts.title': '语音合成',
  'docs.tts.summary': '取得受保护的 MP3 资产，或消费音频字节。',
  'docs.tts.body':
    'text 必填，出厂最长 1000，以 limits.maxChars 为准。voice 取 defaultVoice 或 voices[].id。speed ' +
    '默认 1，建议 0.5–2；适配器接受有限数值 0.1–3 并夹到 0.5–2，超出 0.1–3 才无效。response=url（默认）返回 data.' +
    'asset、voice、durationMs；stream 返回 audio/mpeg。没有 format 选择项，固定 MP3。流开始前失败可能为 ' +
    'JSON，应先检查 HTTP/MIME。流最长 300 秒，正常 EOF 也不能证明音频语义完整。',
  'docs.imageSearch.title': '图片检索',
  'docs.imageSearch.summary': '检索图片，保留署名，使用不透明游标翻页。',
  'docs.imageSearch.body':
    'query 必填，1–200 字符；perPage 默认 20，出厂上限 30。orientation 为 landscape、portrait 或 ' +
    'squarish，color/orderBy 取 limits。item 包含 id、description、width、height、color、thumbU' +
    'rl、previewUrl、downloadUrl、author、pageUrl 及可选 downloadLocation。保存 Unsplash ' +
    '素材时保留真实署名和原始 downloadLocation。',
  'docs.videoSearch.title': '视频检索',
  'docs.videoSearch.summary': '查找视频预览与素材下载位置。',
  'docs.videoSearch.body':
    'query 必填，最长 200；perPage 默认 20，出厂上限 80。orientation 为 landscape、portrait 或 ' +
    'mixed。item 包含 id、width、height、durationMs、thumbUrl、previewUrl、downloadUrl、author、' +
    'pageUrl。检索不会自动保存到资产库。',
  'docs.audioSearch.title': '音效检索',
  'docs.audioSearch.summary': '检索带作者和许可信息的预览音质音效。',
  'docs.audioSearch.body':
    'query 必填，最长 200；perPage 默认 20，出厂上限 150。audioType、sort、minDurationSeconds、maxDura' +
    'tionSeconds 取 limits。item 包含 id、name、description、durationMs、tags、license、author、' +
    'previewUrl、downloadUrl、pageUrl 及可选 waveformUrl、sizeBytes、channels、sampleRate。结果为' +
    '预览音质，不承诺 OAuth 原文件下载。',
  'docs.search.pagination':
    '检索返回 data.items、total、hasMore、nextCursor、attribution。使用原 query 与筛选原样回传 ' +
    'nextCursor，不解析或编造 page。上游停用可导致 400 invalid_cursor，此时从第一页重搜。保留服务商及作者署名；外站 ' +
    'downloadUrl 请求不携带网关凭证。',
  'docs.jobs.title': '任务查询与取消',
  'docs.jobs.summary': '按任务截止时间限制轮询，只重试读取。',
  'docs.jobs.body':
    'queued/running 为非终态；succeeded/failed/expired/cancelled 为终态，phase 仅展示进度。以 ' +
    'ARAGON_JOB_ID 单独轮询，不重复生成。deadlineAt 必须为合法 epoch 毫秒，总预算为 min(deadlineAt+60 秒, ' +
    '开始+121 分钟)。间隔从 2 秒增至最多 10 秒，每次请求和等待前重算预算，GET 最多 30 秒且不超剩余时间。更早截止时间只能收紧预算；缺失 ' +
    'deadline 时保留 id 并停止。',
  'docs.jobs.retry':
    '401/403/404 及其他不可恢复 4xx 停止。429 遵循合法 Retry-After 秒数或 HTTP-date，缺省 10 ' +
    '秒且受总预算限制。网络失败及 502/503/504 只重试 GET，连续 5 次失败后停止，有效响应重置计数。错误、超时和中断都保留 job ' +
    'id。succeeded 但 asset=null 表示当前没有可用资产，不自动重新生成。',
  'docs.jobs.cancel':
    '取消返回 202，含 data.job、upstreamStillRunning:true 和 ' +
    'notice。仅本地取消，上游可能继续运行收费，额度不退；终态取消返回 409 job_already_finished。job.error 与 HTTP ' +
    '错误不同，出现任务错误应停止自动轮询。',
  'docs.assets.title': '资产下载与删除',
  'docs.assets.summary': '受保护的网关路径返回文件字节，而非 JSON。',
  'docs.assets.body':
    '资产 URL 为受保护相对路径，不是公开分享链接。以选定 origin 解析，必须同源且无 ' +
    'userinfo/query/hash，/api/v1/media/assets/ 后仅一个编码非空 id 段。仅向此路径发送网关凭证，并拒绝重定向。GET ' +
    '支持 Range（206）、If-None-Match（304 复用本地副本）及 416（修正范围），基础示例只接受 200。DELETE 为 204 空 ' +
    'body，有权重复删除仍为 204。显式删除立即回收无其他引用的文件。',
  'docs.ingest.title': '保存检索素材',
  'docs.ingest.summary': '保存允许的 CDN 素材，并传递真实署名。',
  'docs.ingest.body':
    'sourceUrl 必填，trim 后最长 2048，仅限启用检索上游允许的素材 CDN，不是通用下载器。传结果的 attribution.' +
    'text/url。text 清理控制字符、trim 并截到 200；url 为 http(s)，最长 512。署名推荐填写，但非服务端必填。source ' +
    '由服务端推导。没有 title 参数，标题取处理后的 attribution.text 或 null。Unsplash 原样传 ' +
    'downloadLocation 完成记账，不可伪造。',
  'docs.ingest.billing':
    '保存成功为 201，包含 data.asset，另消耗匹配检索能力的 1 单位额度，与搜索分别计量。保存与生成共用并发槽，建议串行保存以减少 429。',
  'docs.errors.title': '配额、错误与重试',
  'docs.errors.summary': '保留提交不确定性，避免重复付费生成。',
  'docs.errors.body':
    'quota 包含 unit、dailyLimit、used、remaining、resetsAt；dailyLimit=0、remaining=null ' +
    '表示不限。UTC 自然日重置，resetsAt 可按本地时间展示。图片按张、视频按条、TTS 按 JS 字符串长度每千向上取整、检索按次。更换本人的 Key ' +
    '不能绕过账号配额。LLM 与媒体错误信封不同；媒体错误为 error.code/message，可能含 field，也可能出现 internal_error。',
  'docs.errors.retry':
    '关闭 SDK/客户端自动重试。模型及能力发现、任务 GET、资产 GET 可有限重试。检索消耗额度，仅在明确收到可恢复拒绝时重试。生成请求发送后超时、断线、50' +
    '2/504 或 submission_unknown 不盲目重发，可能已计费；保留请求/任务信息，需要再次付费操作时交用户决定。普通请求客户端超时为 600 ' +
    '秒；requests timeout 限连接/读取等待，并非精确总墙钟上限。关闭本地连接不取消上游计费。',
  'docs.agent.title': 'Agent Skill 安装',
  'docs.agent.summary': "一次安装，获得可复用的调用知识和项目私有连接。",
  'docs.agent.body': "打开 /console/install，选择 Codex、Claude Code、Cursor 或通用目标，生成并复制指令给 " +
    "Agent。短时票据会兑换专属个人 Key，安装器校验公开产物并写入 Skill、参考文档、调用工具和项目连接。--upgrade " +
    "只升级摘要未变的受支持旧版；自定义或未知文件会报冲突并保留。仅在明确替换连接时使用 --replace-credentials。安装只检查发现接口，不执行付费生成；通用 " +
    "Agent 需显式读取 SKILL.md。",
  'docs.agent.connection': "connection.json schemaVersion 2 仅包含公开元数据、固定 credentialsFile 路径及 " +
    "skill/reference/runtime/gitignore 摘要；私有 .local/credentials.json 成对保存 baseUrl 和个人 " +
    "Key。scripts/aragon.mjs 不依赖当前工作目录，自动读取该连接，忽略冲突的环境变量；私有配置损坏时直接失败。凭据和恢复文件受权限保护且被 Git " +
    "忽略，Windows 必须支持原生 ACL。可在安装页或个人密钥页吊销连接。没有本地工具的旧版可继续使用 ARAGON_BASE_URL 和 ARAGON_API_KEY，或从 " +
    "/console/install 升级。",
  'docs.agentPrompt': "如需自动配置当前项目连接，请打开 {origin}/console/install，登录后生成账号关联的安装指令，并在当前项目执行该指令；不要再" +
    "要求用户手动设置 ARAGON_API_KEY。执行前先审阅安装器，不得输出票据或凭据。成功后读取对应 aragon-router-api/SKILL.md，并运行 " +
    "scripts/aragon.mjs doctor。公开清单：{origin}/api/docs/manifest?lang={lang}。写入 " +
    "SKILL.md、references/api-reference.md 和无密钥的 connection.json 前，校验大小与 SHA-256。Codex 使用 " +
    ".agents/skills，Claude Code 使用 .claude/skills，Cursor 使用 .cursor/skills，通用目标使用 " +
    ".aragon/skills。只下载公开文档不会取得个人连接，不得声称已完成配置；已配置的旧版环境变量示例仍兼容。保留自定义文件并报告冲突。不要用付费生成验证安装；无法执行终端或自" +
    "动发现时，请如实说明限制并显式读取已安装的 SKILL.md。",
  'docs.skill.description': '当用户希望通过 AragonRouter 调用文本模型、生成图片/视频/语音或检索素材时使用。',
  'docs.skill.steps': "先阅读 references/api-reference.md 中与任务相关的章节。优先使用已安装的 " +
    "scripts/aragon.mjs：先运行 doctor 检查连接并发现能力（不生成），再用 request --method GET --path " +
    "/api/v1/models 发现模型。通过 request 调用双协议 LLM、图片/视频/语音生成、图片/视频/音效检索、任务轮询和资产下载；POST 使用 " +
    "--json-file 或 --json-stdin，下载可用 --output。模型、音色、限制和配额以实时发现为准。视频只提交一次并保存任务 " +
    "id，再轮询同一任务。工具自动读取本项目连接，不得打印或复制私有凭据。保留署名并如实报告结果；按参考文档重试，不重复结果未知的付费提交。若没有本地工具，可使用参考文档中的环境变量示" +
    "例，或前往网关安装页升级；自动连接的安装无需额外配置环境变量。",
  'docs.field.model': '实时发现的公开模型 id，示例占位必须替换。',
  'docs.field.messages': '按选定上游协议构造消息。',
  'docs.field.maxTokens': '最大生成 token 数，示例预算为 64。',
  'docs.field.stream': 'true 时为 SSE，按事件边界与终止标记处理。',
  'docs.field.prompt': '非空提示词，出厂最长 2000 字符。',
  'docs.field.count': '整数 1–4，额度先按此数量预占。',
  'docs.field.size': '从实时 limits.sizes 选择尺寸。',
  'docs.field.watermark': '是否由所选模型添加水印。',
  'docs.field.referenceImage': '单张 HTTPS URL、image data URI 或本人网关资产。',
  'docs.field.mode': 'description、keyframe 或 reference，受模型能力约束。',
  'docs.field.duration': '整数秒数 4–12，以所选模型限制为准。',
  'docs.field.aspectRatio': '16:9、9:16 或 1:1，以模型支持为准。',
  'docs.field.resolution': '480p、720p 或 1080p，以模型支持为准。',
  'docs.field.cameraFixed': '需要所选模型支持镜头固定。',
  'docs.field.firstFrame': '仅 keyframe 模式必填。',
  'docs.field.lastFrame': '支持时可选的关键帧尾图。',
  'docs.field.references': '参考图，产品最多 8 张，模型可能更少。',
  'docs.field.text': '非空文本，最大长度取实时 maxChars。',
  'docs.field.voice': 'voices[].id 或 defaultVoice 中的字符串 id。',
  'docs.field.speed': '建议 0.5–2，有限数值 0.1–3 可接受并夹限。',
  'docs.field.response': 'url 返回 JSON，stream 返回 audio/mpeg。',
  'docs.field.query': '非空检索词，最长 200 字符。',
  'docs.field.perPage': '默认 20，上限取对应能力 limits。',
  'docs.field.cursor': '不透明 nextCursor，原筛选下原样回传。',
  'docs.field.orientation': '从当前能力 limits 选择方向。',
  'docs.field.filter': '从实时 limits 选择支持的筛选值。',
  'docs.field.id': '不透明资源 id，编码为单个 URL 路径段。',
  'docs.field.capabilityId': '能力 id：ai_image、ai_video、tts、image_search、video_search 或 audio_search。',
  'docs.field.lang': '标题语言，en 或 zh-CN。',
  'docs.field.shell': '示例命令面向的 shell：posix 或 powershell。',
  'docs.field.sourceUrl': '允许的检索 CDN URL，trim 后最长 2048 字符。',
  'docs.field.attribution': '建议传真实署名：text≤200，http(s) url≤512。',
  'docs.field.downloadLocation': '原始 Unsplash downloadLocation，不自行构造。',
  'docs.example.json': 'JSON 请求',
  'docs.example.stream': '增量流式读取',
  'docs.example.binary': '下载文件字节',
  'docs.example.poll': '只读任务轮询',
  'docs.example.partial': '图片局部成功',
  'docs.example.uncertain': '可能计费的图片失败',
  'docs.example.empty': '空响应',
  'docs.example.note': '运行前设置环境变量，拒绝重定向并保留错误。',
  'docs.example.modelNote': '请将 REPLACE_WITH_DISCOVERED_MODEL 替换为支持的公开模型 id。',
  'docs.example.binaryNote': '检查 HTTP/MIME，完整消费后才发布文件，失败时保留已有目标。',
  'docs.error.invalidRequest': '根据 message/field 修正，不重发相同无效参数。',
  'docs.error.textTooLong': '按实时 maxChars 拆分，每次合成独立计量。',
  'docs.error.invalidCursor': '丢弃游标，以原 query 从第一页重搜。',
  'docs.error.noCredential': '仅管理员探针：配置可用凭证。',
  'docs.error.confirmRequired': '仅管理员实测：需要费用确认。',
  'docs.error.authentication': '检查自己的网关 Key 和账号状态。',
  'docs.error.disabled': '联系管理员，重复调用不能开启能力。',
  'docs.error.tier': '请管理员为当前档位授权。',
  'docs.error.notFound': '停止读取：不存在、失效或无权，勿枚举 id。',
  'docs.error.finished': '重新读取任务并处理已有终态。',
  'docs.error.scope': '管理配额作用域变化，刷新后再修改。',
  'docs.error.conflict': '管理配置冲突，刷新对象并修正。',
  'docs.error.requestLarge': '缩小 JSON 或内联图片体积。',
  'docs.error.assetLarge': '选择较小素材或产物。',
  'docs.error.storage': '删除本人无用资产或联系管理员。',
  'docs.error.unsupported': '改用支持的图片、音频或视频格式。',
  'docs.error.content': '修改用户内容，勿自动重复提交。',
  'docs.error.quota': '等到 quota.resetsAt 或请求提高额度。',
  'docs.error.inflight': '等待当前任务结束，再按 Retry-After 重试。',
  'docs.error.jobs': '等待已有视频终态，并保留其 id。',
  'docs.error.rate': '遵循 Retry-After，仅明确未提交的拒绝可重试生成。',
  'docs.error.probe': '仅管理员探针：等待 Retry-After。',
  'docs.error.upstream':
    '信封带 retryable: true 表示请求根本没有离开网关（未计费），false 表示上游已经处理过。'
    + '读取可有限重试，提交不明的生成不重发。',
  'docs.error.invalidResponse': '保留请求/任务信息并联系管理员。',
  'docs.error.notConfigured': '联系管理员，非客户端参数错误。',
  'docs.error.unavailable': '刷新发现结果，避免高频重试。',
  'docs.error.egress':
    '信封带 retryable: true 表示请求没有交给隧道（一个字节都没发出）。联系管理员处理网关出网。',
  'docs.error.timeout': '可能已提交，查询保存的任务，不重提。',
  'docs.job.unknown': '保留 id，可能已提交并计费，停止轮询此失败任务。',
  'docs.job.failed': '报告生成失败，由用户决定是否再次创作。',
  'docs.job.expired': '上游任务已到期，保留 id 并报告终态。',
  'docs.job.deadline': '网关达到截止时间，保留任务信息。',
  'docs.job.download': '产物未能落库，不伪造资产 URL。',
  'docs.job.invalid': '上游任务结果无法解析，保留错误及 id。',

  'docs.skills.title': '平台技能',
  'docs.skills.summary': '网关随你自己的请求送达的简短说明，客户端无需安装任何东西。',
  'docs.skills.body':
    'GET /api/v1/skills 列出这个 Key 可能收到的技能：平台技能库加上 Key 属主自己已发布的技能，' +
    '再按档位、模型与 enabled 过滤。每条包含 slug、name、description、when、tags、version、scope 与 ' +
    'units，其中 units 是完整卡的单位成本，客户端据此决定要不要展开。GET /api/v1/skills/{slug} 以 ' +
    'text/markdown 返回一条技能，带 ETag 与一分钟私有缓存；请求带 If-None-Match 命中时回 304。' +
    '两个调用都不消耗额度，别人的 slug 与不存在的 slug 返回完全相同的响应。',
  'docs.skills.headers':
    '两个请求头用来调整单次调用的送达。x-aragon-skills: off 只对这一次请求关闭技能——它只能降级，' +
    '不能升级。x-aragon-skills: slug-a,slug-b 最多提升三条技能的排序；提升只改顺序，' +
    'enabled、状态、作用域、档位、模型、张数上限与预算这些闸门照旧生效，未知 slug 会被静默忽略。',
  'docs.skills.segment':
    '技能确实随请求送达时，响应头 x-aragon-agent 会增加 skill=<n> 段，n 为放置的张数；' +
    '原有各段的含义与顺序不变。请求日志把同样的放置记在 agent_applied 的 s<n> 段里。' +
    '发送之前可以先用 GET /api/v1/agent 看这个 Key 会得到什么。',
  'docs.skills.feedback':
    'POST /api/v1/skills/{slug}/feedback 记录针对已送达卡片的一次判定：helped、misleading、' +
    'not_applicable 或 outdated，可带最多 200 字的备注。响应只回计数——helped、misleading、' +
    'flagged、pinCleared——不回技能本体。同一把 Key 对同一技能每天三次，第四次回 409 ' +
    'SKILL_LIMIT_REACHED。判定永远不会关闭技能：最多只会打上待复核标记，代价仅是失去置顶位。' +
    '别人的 slug 与不存在的 slug 返回完全相同的 404。',
  'docs.field.skillSlug': '这把 Key 能读到的技能 slug。',
  'docs.field.verdict':
    'helped、misleading、not_applicable、outdated 之一。not_applicable 指卡片与本次任务无关' +
    '（检索问题），而不是内容写错了。',
  'docs.field.verdictNote': '可选的一句备注，最多 200 字。',

  'docs.graphs.title': '图工作流运行',
  'docs.graphs.summary': '查这把 Key 能用哪些图，再读取并推进其中一次运行。',
  'docs.graphs.body':
    'GET /api/v1/graphs 列出这把 Key 此刻可触发的图：名称、状态、触发方式与上次运行的 id。' +
    '它不返回图的正文——正文由网关编译成信封附在你自己的请求里——也永远不会列出别人账号的图。' +
    'GET /api/v1/graphs/runs/{runId} 回答一次运行在哪：当前步骤、它的目标、什么算做完、已完成几步，' +
    '以及离开它的两三条路径。两个调用都不消耗额度。',
  'docs.graphs.events':
    'POST /api/v1/graphs/runs/{runId}/events 以 ok、blocked 或 skipped 上报某一步结束；只有 ok 会推进运行，' +
    '因为网关无法猜测被阻塞的那一步本该走哪条路径。重复上报同一个 (runId, 步骤, outcome) 仍回 200，' +
    '不会推进两次，因此重试永远是安全的。POST /api/v1/graphs/runs/{runId}/abandon 显式放弃。' +
    '已经结束的运行上报会回 409 GRAPH_RUN_FINISHED。',

  'docs.field.runId': '图列表或附上的信封里给出的运行 id。',
  'docs.field.outcome':
    'ok、blocked、skipped 之一。ok 让运行前进一步；另外两个只记录，运行停在原地。',
  'docs.field.note': '可选的一句话，平台可能用它对这一步做判定。',
};
