/**
 * The member Studio (`/console/media`): English copy.
 *
 * Written for a member, never for an operator: nothing here names an upstream, a credential, a
 * host or a provider, and every error line says what went wrong and what to do next. Keys use
 * camelCase segments only (the dictionary test rejects underscores).
 */
export const media = {
  // Page shell
  'media.page.title': 'Studio',
  'media.page.eyebrow': 'Create',
  'media.page.description':
    'Make images, video and speech, or find stock media. Everything you make is kept in My assets.',
  'media.page.loadFailedTitle': 'The Studio could not be loaded',
  'media.page.retry': 'Try again',
  'media.page.loading': 'Loading the Studio',

  // Tabs
  'media.tabs.label': 'Studio sections',
  'media.tabs.choose': 'Choose a section',
  'media.tabs.image': 'Image',
  'media.tabs.video': 'Video',
  'media.tabs.voice': 'Voice',
  'media.tabs.search': 'Search',
  'media.tabs.library': 'My assets',

  // Capability names (quota meter and notices)
  'media.cap.aiImage': 'Images',
  'media.cap.aiVideo': 'Video',
  'media.cap.tts': 'Speech',
  'media.cap.imageSearch': 'Image search',
  'media.cap.videoSearch': 'Video search',
  'media.cap.audioSearch': 'Sound search',

  // Quota meter
  'media.quota.heading': 'Used today',
  'media.quota.resets': 'Resets at 00:00 UTC',
  'media.quota.resetsAt': 'Quota resets at {time}',
  'media.quota.unitImage': 'images',
  'media.quota.unitVideo': 'videos',
  'media.quota.unitThousandChars': 'k chars',
  'media.quota.unitSearch': 'searches',
  'media.quota.count': '{used} of {limit} {unit}',
  'media.quota.unlimited': '{used} {unit}, no limit',
  'media.quota.exhaustedNote': 'Today’s limit is used up.',
  'media.quota.insufficientNote':
    'Only {remaining} left today and this needs {cost}. Lower it, or wait for the reset.',
  'media.quota.srExhausted': 'limit reached',
  'media.quota.srWarning': 'almost used up',
  'media.quota.srOk': 'within the limit',

  // Unavailable states
  'media.unavailable.disabledTitle': 'Turned off',
  'media.unavailable.disabledBody': 'An administrator has turned this feature off.',
  'media.unavailable.tierDeniedTitle': 'Not included in your plan',
  'media.unavailable.tierDeniedBody':
    'Your account tier does not include this yet. Ask an administrator to open it for you.',
  'media.unavailable.notConfiguredTitle': 'Not set up yet',
  'media.unavailable.notConfiguredBody':
    'An administrator has not set this up yet. Please check back later.',
  'media.unavailable.otherSections': 'The other sections keep working.',

  // Shared form issues
  'media.issue.promptRequired': 'Write a prompt first.',
  'media.issue.promptTooLong': 'The prompt is longer than {max} characters.',
  'media.issue.referenceInvalid':
    'Use a link that starts with http, an asset from My assets, or upload an image.',
  'media.issue.modeUnsupported': 'Pick a mode the selected model supports.',
  'media.issue.firstFrameRequired': 'Add a first frame, or switch to another mode.',
  'media.issue.frameInvalid':
    'Use a link that starts with http, an asset from My assets, or upload an image.',
  'media.issue.referencesRequired': 'Add at least one reference image.',
  'media.issue.referencesTooMany': 'This model takes at most {max} reference images.',
  'media.issue.textRequired': 'Enter some text first.',
  'media.issue.textTooLong': 'The text is longer than {max} characters.',
  'media.issue.queryRequired': 'Type what you are looking for.',
  'media.issue.queryTooLong': 'The search is longer than {max} characters.',

  // Reference image input
  'media.reference.placeholder': 'Paste an image link',
  'media.reference.upload': 'Upload',
  'media.reference.clear': 'Remove',
  'media.reference.fromAssets': 'An asset from My assets',
  'media.reference.uploaded': 'Uploaded image',
  'media.reference.tooLarge': 'That file is over {max} MB. Paste a link to it instead.',
  'media.reference.unsupported': 'Choose a JPEG, PNG or WebP image.',
  'media.reference.readFailed': 'The file could not be read. Try another one.',
  'media.reference.previewAlt': 'Selected reference',

  // Image tab
  'media.image.formLabel': 'Image settings',
  'media.image.promptLabel': 'Prompt',
  'media.image.promptPlaceholder': 'Describe the picture: subject, style, light and mood',
  'media.image.sizeLabel': 'Size',
  'media.image.countLabel': 'How many',
  'media.image.countHint': 'Each image counts once toward your daily limit.',
  'media.image.watermarkLabel': 'Add a watermark',
  'media.image.referenceLabel': 'Reference image',
  'media.image.referenceHint':
    'Optional, one image at most. To combine several pictures, merge them into one first.',
  'media.image.generate': 'Generate',
  'media.image.generating': 'Generating',
  'media.image.emptyTitle': 'Your images appear here',
  'media.image.emptyBody':
    'Write a prompt and press Generate. Every result is saved to My assets automatically.',
  'media.image.pending': 'Creating {count} image(s). This usually takes a few seconds.',
  'media.image.batchReady': '{ok} of {total} images ready',
  'media.image.retryFailed': 'Retry the failed ones',
  'media.image.earlier': 'Earlier in this session',
  'media.image.toastDone': 'Images ready',
  'media.image.toastPartial': '{ok} of {total} images are ready',
  'media.image.toastFailed': 'Generation failed',

  // Video tab
  'media.video.formLabel': 'Video settings',
  'media.video.promptLabel': 'Prompt',
  'media.video.promptPlaceholder': 'Describe the scene and how the camera moves',
  'media.video.modeLabel': 'Mode',
  'media.video.modeDescription': 'Text to video',
  'media.video.modeKeyframe': 'First and last frame',
  'media.video.modeReference': 'Reference images',
  'media.video.modeDescriptionHint': 'Describe the scene. No pictures needed.',
  'media.video.modeKeyframeHint': 'Animate from a first frame to an optional last frame.',
  'media.video.modeReferenceHint': 'Guide the look with up to {max} reference images.',
  'media.video.modeBlockedModel': 'The selected model does not support this mode.',
  'media.video.modeBlockedReferences': 'The selected model does not take reference images.',
  'media.video.modelLabel': 'Model',
  'media.video.durationLabel': 'Duration',
  'media.video.durationValue': '{seconds} s',
  'media.video.resolutionLabel': 'Resolution',
  'media.video.aspectLabel': 'Aspect ratio',
  'media.video.aspectFollowsFrame': 'The picture of your first frame decides the aspect ratio.',
  'media.video.watermarkLabel': 'Add a watermark',
  'media.video.cameraFixedLabel': 'Keep the camera still',
  'media.video.firstFrameLabel': 'First frame',
  'media.video.lastFrameLabel': 'Last frame',
  'media.video.lastFrameHint': 'Optional.',
  'media.video.lastFrameBlocked': 'The selected model cannot use a last frame.',
  'media.video.referencesLabel': 'Reference images',
  'media.video.referencesCount': '{count} of {max} images',
  'media.video.referenceAdd': 'Add an image',
  'media.video.referenceRemove': 'Remove reference {index}',
  'media.video.referenceItem': 'Reference {index}',
  'media.video.submit': 'Create video',
  'media.video.submitting': 'Submitting',
  'media.video.costNote':
    'Counts as one video toward your daily limit. Cancelling a job does not give it back.',
  'media.video.emptyTitle': 'Your videos appear here',
  'media.video.emptyBody':
    'Submit a prompt. A video takes a few minutes, and the job keeps running if you leave ' +
    'this page.',
  'media.video.toastSubmitted': 'Video job submitted',
  'media.video.toastFailed': 'The video could not be submitted',
  'media.video.handoffFirst': 'Your asset is now the first frame',
  'media.video.handoffLast': 'Your asset is now the last frame',
  'media.video.handoffBlockedMode': 'The selected model cannot use frames. Pick another model.',
  'media.video.handoffBlockedLast': 'The selected model cannot use a last frame.',

  // Job card
  'media.job.statusQueued': 'Queued',
  'media.job.statusRunning': 'Running',
  'media.job.statusSucceeded': 'Done',
  'media.job.statusFailed': 'Failed',
  'media.job.statusExpired': 'Timed out',
  'media.job.statusCancelled': 'Cancelled',
  'media.job.phaseQueued': 'Queued',
  'media.job.phaseGenerating': 'Generating',
  'media.job.phaseDownloading': 'Saving',
  'media.job.phaseReady': 'Done',
  'media.job.phasesLabel': 'Job progress',
  'media.job.elapsed': 'Elapsed {time}',
  'media.job.announce': 'Video job: {status}',
  'media.job.cancel': 'Cancel job',
  'media.job.cancelTitle': 'Cancel the video "{name}"?',
  'media.job.cancelBody':
    'The job stops here, but the video task itself is not cancelled: it keeps running in ' +
    'the background and is still billed. Your daily quota is not refunded.',
  'media.job.cancelConfirm': 'Cancel the job',
  'media.job.cancelKeep': 'Keep it running',
  'media.job.toastCancelled': 'Job cancelled',
  'media.job.toastCancelFailed': 'The job could not be cancelled',
  'media.job.reuse': 'Use these settings',
  'media.job.refresh': 'Refresh',
  'media.job.pollFailed': 'This job could not be refreshed right now.',
  'media.job.expiredNote': 'The job timed out. You can submit it again.',
  'media.job.cancelledNote':
    'You cancelled this job. The video task may still finish in the background.',
  'media.job.videoLabel': 'Generated video',
  'media.job.details': '{duration} s, {resolution}, {ratio}',

  // Voice tab
  'media.voice.formLabel': 'Voice settings',
  'media.voice.textLabel': 'Text',
  'media.voice.textPlaceholder': 'Type or paste what the voice should say',
  'media.voice.voiceLabel': 'Voice',
  'media.voice.searchLabel': 'Search voices',
  'media.voice.searchPlaceholder': 'Search by name or style',
  'media.voice.noMatch': 'No voice matches this search. Clear it to see every voice.',
  'media.voice.langZh': 'Chinese',
  'media.voice.langEn': 'English',
  'media.voice.langOther': 'Other',
  'media.voice.speedLabel': 'Speed',
  'media.voice.speedValue': '{speed}x',
  'media.voice.speedHint': 'Below 1 is slower, above 1 is faster.',
  'media.voice.costNote': 'Uses {units} of your daily speech quota, one unit per 1,000 characters.',
  'media.voice.submit': 'Synthesize',
  'media.voice.submitting': 'Synthesizing',
  'media.voice.emptyTitle': 'Your audio appears here',
  'media.voice.emptyBody':
    'Enter some text, pick a voice and press Synthesize. The clip is saved to My assets.',
  'media.voice.pending': 'Synthesizing your clip. This usually takes a few seconds.',
  'media.voice.resultVoice': 'Voice: {voice}',
  'media.voice.earlier': 'Earlier in this session',
  'media.voice.toastDone': 'Audio ready',
  'media.voice.toastFailed': 'Synthesis failed',

  // Search tab
  'media.search.kindLabel': 'What to search',
  'media.search.kindImages': 'Images',
  'media.search.kindVideos': 'Videos',
  'media.search.kindSounds': 'Sounds',
  'media.search.queryLabel': 'Search',
  'media.search.queryPlaceholder': 'Search free stock media, for example mountain sunrise',
  'media.search.submit': 'Search',
  'media.search.searching': 'Searching',
  'media.search.filtersLabel': 'Filters',
  'media.search.any': 'Any',
  'media.search.groupOrientation': 'Orientation',
  'media.search.groupColor': 'Colour',
  'media.search.groupOrderBy': 'Order',
  'media.search.groupAudioType': 'Type',
  'media.search.groupSort': 'Sort by',
  'media.search.groupDuration': 'Length',
  'media.search.emptyTitle': 'Search free stock media',
  'media.search.emptyBody':
    'Find photos, clips and sounds, then save the ones you like to My assets.',
  'media.search.noResultsTitle': 'Nothing found',
  'media.search.noResultsBody': 'Try different words, or remove a filter.',
  'media.search.failedTitle': 'The search failed',
  'media.search.resultCount': '{count} results',
  'media.search.loadMore': 'Load more',
  'media.search.loadingMore': 'Loading',
  'media.search.save': 'Save to my assets',
  'media.search.saving': 'Saving',
  'media.search.saved': 'Saved',
  'media.search.toastSaved': 'Saved to My assets',
  'media.search.toastSaveFailed': 'Could not save the file',
  'media.search.previewQuality': 'Preview quality. Save the file to keep the original.',
  'media.search.attributionLabel': 'Credit',
  'media.search.attributionFallback':
    'These results come from a third-party media catalogue. Check the licence before reusing.',
  'media.search.attributionLink': 'Source',
  'media.search.byAuthor': 'by {author}',
  'media.search.license': 'Licence: {license}',
  'media.search.openSource': 'Open the source page',
  'media.search.playPreview': 'Play preview',
  'media.search.noPreview': 'No preview',
  'media.search.resultImageAlt': 'Search result',
  'media.search.savedHint': 'Find it under My assets.',

  // Search filter values
  'media.filter.landscape': 'Landscape',
  'media.filter.portrait': 'Portrait',
  'media.filter.squarish': 'Square',
  'media.filter.mixed': 'Any shape',
  'media.filter.relevant': 'Most relevant',
  'media.filter.latest': 'Latest',
  'media.filter.blackAndWhite': 'Black and white',
  'media.filter.black': 'Black',
  'media.filter.white': 'White',
  'media.filter.yellow': 'Yellow',
  'media.filter.orange': 'Orange',
  'media.filter.red': 'Red',
  'media.filter.purple': 'Purple',
  'media.filter.magenta': 'Magenta',
  'media.filter.green': 'Green',
  'media.filter.teal': 'Teal',
  'media.filter.blue': 'Blue',
  'media.filter.music': 'Music',
  'media.filter.soundEffect': 'Sound effects',
  'media.filter.speech': 'Speech',
  'media.filter.ambient': 'Ambient',
  'media.filter.nature': 'Nature',
  'media.filter.score': 'Best match',
  'media.filter.downloadsDesc': 'Most downloaded',
  'media.filter.ratingDesc': 'Best rated',
  'media.filter.createdDesc': 'Newest',
  'media.filter.createdAsc': 'Oldest',
  'media.filter.durationAsc': 'Shortest',
  'media.filter.durationDesc': 'Longest',
  'media.filter.under10': 'Under 10 s',
  'media.filter.to60': '10 s to 1 min',
  'media.filter.to300': '1 to 5 min',
  'media.filter.over300': 'Over 5 min',

  // My assets
  'media.library.assetsTitle': 'Files',
  'media.library.assetsHint':
    'Everything you generated or saved. Files are removed automatically when their time is up.',
  'media.library.kindLabel': 'Type',
  'media.library.kindAll': 'All',
  'media.library.kindImage': 'Images',
  'media.library.kindVideo': 'Videos',
  'media.library.kindAudio': 'Audio',
  'media.library.assetsEmptyTitle': 'No files yet',
  'media.library.assetsEmptyBody':
    'Generate something, or save a search result, and it will appear here.',
  'media.library.jobsTitle': 'Video jobs',
  'media.library.jobsHint': 'Your recent video jobs. Running ones update on their own.',
  'media.library.statusLabel': 'Status',
  'media.library.statusAll': 'All',
  'media.library.jobsEmptyTitle': 'No video jobs yet',
  'media.library.jobsEmptyBody': 'Create a video in the Video section and its job is listed here.',
  'media.library.loadMore': 'Load more',
  'media.library.loadingMore': 'Loading',
  'media.library.refresh': 'Refresh',
  'media.library.loadFailedTitle': 'Could not load this list',

  // Asset card and viewer
  'media.asset.open': 'Open',
  'media.asset.download': 'Download',
  'media.asset.copyLink': 'Copy link',
  'media.asset.toastCopied': 'Link copied',
  'media.asset.toastCopyFailed': 'Could not copy the link',
  'media.asset.delete': 'Delete',
  'media.asset.deleteTitle': 'Delete {name}?',
  'media.asset.deleteBody':
    'It is removed from My assets and its link stops working. This cannot be undone.',
  'media.asset.deleteConfirm': 'Delete file',
  'media.asset.toastDeleted': 'File deleted',
  'media.asset.toastDeleteFailed': 'The file could not be deleted',
  'media.asset.useReference': 'Use as reference image',
  'media.asset.useFirstFrame': 'Use as first frame',
  'media.asset.useLastFrame': 'Use as last frame',
  'media.asset.toastReference': 'Set as the reference image',
  'media.asset.expiresDays': 'Expires in {count} d',
  'media.asset.expiresHours': 'Expires in {count} h',
  'media.asset.expiresMinutes': 'Expires in {count} min',
  'media.asset.expiresSoon': 'Expires in under a minute',
  'media.asset.expired': 'Expired',
  'media.asset.kept': 'Kept',
  'media.asset.untitled': 'Untitled',
  'media.asset.actions': 'Actions for {name}',
  'media.viewer.label': 'Image viewer',
  'media.viewer.close': 'Close viewer',
  'media.viewer.previous': 'Previous image',
  'media.viewer.next': 'Next image',
  'media.viewer.position': '{index} of {total}',

  // Request errors (spec 7.5): what went wrong, and what to do next
  'media.error.generic': 'Something went wrong. Please try again in a moment.',
  'media.error.network': 'Could not reach the server. Check your connection and try again.',
  'media.error.invalidRequest':
    'The request was not accepted: something in the form is missing or invalid. Check it ' +
    'and try again.',
  'media.error.textTooLong':
    'The text is too long for one clip. Shorten it or split it into parts.',
  'media.error.invalidCursor':
    'This page of results is no longer available. Search again to start from the top.',
  'media.error.noCredential': 'This action is not available right now. Try again later.',
  'media.error.confirmRequired':
    'This action needs a confirmation first. Confirm it and try again.',
  'media.error.authenticationError': 'You are signed out, or your session ended. Sign in again.',
  'media.error.capabilityDisabled': 'An administrator has turned this feature off.',
  'media.error.tierDenied':
    'Your account tier does not include this feature yet. Ask an administrator to open it.',
  'media.error.notFound': 'That item no longer exists, or it is not yours. Refresh the list.',
  'media.error.jobAlreadyFinished': 'The job already finished, so there is nothing left to cancel.',
  'media.error.scopeChanged': 'The data changed while you were looking. Refresh and try again.',
  'media.error.conflict':
    'That clashes with something that already exists. Change it and try again.',
  'media.error.requestTooLarge': 'The request is too large. Use a smaller image or shorter text.',
  'media.error.assetTooLarge': 'The file is too large to keep. Use a smaller one.',
  'media.error.storageQuotaExceeded':
    'Your storage is full. Delete files you no longer need in My assets, then try again.',
  'media.error.unsupportedMedia': 'That file type is not supported.',
  'media.error.contentRejected':
    'The content was rejected by the safety check. Try another prompt.',
  'media.error.quotaExceeded': 'Today\'s quota is used up. It resets at 00:00 UTC.',
  'media.error.tooManyInflight':
    'Too many requests are running at once. Wait for one to finish, then try again.',
  'media.error.tooManyJobs':
    'You already have the maximum number of active video jobs. Wait for one to finish or ' +
    'cancel it.',
  'media.error.upstreamRateLimited': 'The service is busy right now. Wait a moment and try again.',
  'media.error.probeThrottled': 'Please wait a few seconds before trying again.',
  'media.error.upstreamUnavailable':
    'The service did not answer properly. Try again in a moment.',
  'media.error.invalidProviderResponse': 'The service returned something unusable. Try again.',
  'media.error.capabilityNotConfigured':
    'An administrator has not set this feature up yet. Please check back later.',
  'media.error.capabilityUnavailable':
    'This feature is temporarily unavailable. Try again later, or contact an administrator.',
  'media.error.egressUnavailable': 'This feature is temporarily unreachable. Try again later.',
  'media.error.upstreamTimeout': 'The service took too long to answer. Try again.',

  // Job errors: the six task-level codes a video job can end with
  'media.jobError.submissionUnknown':
    'Result unknown: we could not confirm the job was accepted, and it may still be running. ' +
    'Check with an administrator before submitting again, or you may be billed twice.',
  'media.jobError.upstreamGenerationFailed':
    'The video could not be generated. Change the prompt or the settings and submit it again.',
  'media.jobError.upstreamTaskExpired':
    'The job timed out before it finished. You can submit it again.',
  'media.jobError.localDeadlineExceeded':
    'The job ran past its time limit and timed out. You can submit it again.',
  'media.jobError.assetDownloadFailed':
    'The video was generated but could not be saved. Submit it again.',
  'media.jobError.invalidProviderResponse':
    'The service returned an unusable result. Submit the job again.',

  // Code examples under each form: the words around the code, never the code itself
  'media.snippet.title': 'Code examples',
  'media.snippet.description':
    'The request this form would send right now, ready to run from a terminal or a script.',
  'media.snippet.languageLabel': 'Example language',
  'media.snippet.codeLabel': 'Example in {language}',
  'media.snippet.copy': 'Copy',
  'media.snippet.copyExample': 'Copy the {language} example',
  'media.snippet.toastCopied': 'Example copied',
  'media.snippet.toastCopyFailed': 'Could not copy. Select the example and copy it by hand.',
  'media.snippet.stepSubmit': 'Step 1: submit the job',
  'media.snippet.stepPoll': 'Step 2: read the job until it finishes',
  'media.snippet.omittedNote':
    'A long inline image (a data: URI) is shown as "<omitted N chars>". Put your own link or ' +
    'data there.',
  'media.snippet.keyNote': 'Replace {variable} with a key you created in {link}.',

  // Logs and overview integration (capability-neutral, shown to every role)
  'media.logs.capabilityLabel': 'Capability',
  'media.logs.capabilityAny': 'Any capability',
  'media.logs.capabilityAria': 'Filter by media capability',
  'media.logs.badgeTitle': 'Media capability: {name}',
  'media.overview.title': 'Media capabilities',
  'media.overview.description':
    'Calls, errors, quota units used and median latency per capability in this window.',
  'media.overview.calls': 'Calls',
  'media.overview.errors': 'Errors',
  'media.overview.latency': 'Median latency',
  'media.overview.units': 'Usage',
  'media.overview.unitsImage': 'images',
  'media.overview.unitsVideo': 'videos',
  'media.overview.unitsThousandChars': 'k chars',
  'media.overview.unitsSearch': 'searches',
  'media.overview.tableLabel': 'Media capability usage',
} as const;
