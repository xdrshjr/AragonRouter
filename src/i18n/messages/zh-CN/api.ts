import type { api as EnApi } from '@/i18n/messages/en/api';

/** Simplified Chinese display copy for the two translatable transport messages. */
export const api: Record<keyof typeof EnApi, string> = {
  'api.sessionExpired': '登录已过期，请重新登录。',
  'api.adminRequired': '需要管理员权限。请让管理员为你的账号授予管理员角色。',
  'api.mediaError.invalidRequest': '请求被拒绝：某个字段缺失或不合法。请检查表单后重试。',
  'api.mediaError.textTooLong': '文本超过了该音色允许的长度。请缩短文本，或分段合成。',
  'api.mediaError.invalidCursor': '翻页位置已失效，或上游已被停用。请重新加载列表。',
  'api.mediaError.noCredential': '该上游没有可用于测试的凭证。请先在凭证池中添加 Key。',
  'api.mediaError.confirmRequired': '该样例会产生费用。请勾选确认框后再运行。',
  'api.mediaError.authenticationError': '你尚未登录，或会话已结束。请重新登录。',
  'api.mediaError.capabilityDisabled': '该能力已被关闭。管理员可在「能力管理」中重新开启。',
  'api.mediaError.tierDenied': '你的账号档位暂未开通此能力。请联系管理员为该档位开放。',
  'api.mediaError.notFound': '该项目不存在，或不属于你。请刷新列表。',
  'api.mediaError.jobAlreadyFinished': '任务已经结束，无需再取消。',
  'api.mediaError.scopeChanged': '凭证集合在你查看之后发生了变化。请核对最新数量后重试。',
  'api.mediaError.conflict': '该名称已被占用，请换一个名称。',
  'api.mediaError.requestTooLarge': '请求体过大。请减少单次发送的数据量。',
  'api.mediaError.assetTooLarge': '文件超过了允许的产物大小。请换一个更小的文件。',
  'api.mediaError.storageQuotaExceeded': '该账号的存储空间已用完。请删除旧产物后重试。',
  'api.mediaError.unsupportedMedia': '不支持该文件类型。请使用常见的图片、视频或音频格式。',
  'api.mediaError.contentRejected': '上游拒绝了该内容。请修改提示词后重试。',
  'api.mediaError.quotaExceeded': '今日额度已用完，将在 UTC 零点重置；管理员也可以调高额度。',
  'api.mediaError.tooManyInflight': '同时进行的请求过多。请等其中一个完成后再试。',
  'api.mediaError.tooManyJobs': '进行中的视频任务过多。请等其中一个完成后再提交。',
  'api.mediaError.upstreamRateLimited': '该上游的所有凭证都被限流。请稍后重试，或添加更多 Key。',
  'api.mediaError.probeThrottled': '为保护上游，测试被限流。请等待几秒后再测。',
  'api.mediaError.upstreamUnavailable':
    '无法连接上游，或上游返回了错误。请稍后重试；持续出现时请查看服务商状态页。',
  'api.mediaError.invalidProviderResponse':
    '上游返回了无法使用的结果。请重试；持续出现请反馈给服务商。',
  'api.mediaError.capabilityNotConfigured': '该能力尚未配置。需要管理员添加上游和 Key。',
  'api.mediaError.capabilityUnavailable':
    '该上游的所有凭证都已失效（无效、欠费或未开通）。请到「能力管理」检查。',
  'api.mediaError.egressUnavailable': '该上游没有可用的出网节点。请检查机场绑定，或允许直连回落。',
  'api.mediaError.upstreamTimeout': '上游响应超时。请重试，或调大上游的超时时间。',
  'api.jobError.submissionUnknown':
    '无法确认上游是否已接收该任务。重试前请先到服务商控制台确认，否则可能重复计费。',
  'api.jobError.upstreamGenerationFailed': '上游生成失败。请修改提示词或重试。',
  'api.jobError.upstreamTaskExpired': '上游任务在完成前已过期。请重新提交。',
  'api.jobError.localDeadlineExceeded': '任务超出了时限。请重新提交。',
  'api.jobError.assetDownloadFailed': '上游已完成，但结果下载失败。请重试该任务。',
};
