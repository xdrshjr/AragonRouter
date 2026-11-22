import type { Lexicon } from '@/lib/agent/capability/lexicon-types';

const IMAGE_VETO =
  /docker|container|base image|image tag|resize|compress|crop|convert|ocr|describe|analy[sz]e|<img|pull request|screenshot|diagram|chart|flowchart|svg|smaller|larger|responsive|lazy|alt text|\balt\b|css|gallery|carousel|component|upload|viewer|dockerfile/i;

const VIDEO_VETO =
  /ffmpeg|encode|transcode|trim|codec|subtitle|<video|player|upload|embed|component|css|keyframes|react|stream|download|pipeline|\bhls\b/i;

const SPEECH_VETO =
  /speech recognition|\basr\b|\bstt\b|transcribe|whisper|transcription|\bapi\b|library|\bsdk\b|\bnpm\b|\bpip\b|package/i;

const AUDIO_VETO = /implement|volume|\bmute|autoplay|player|toggle|settings|component|howler|web audio/i;

const SEARCH_VETO =
  /\b(in|inside|within|across) (the |this |my )?(repo|repository|codebase|project|directory|folder|src|workspace)\b|\bgrep\b|\bgit\b|commit|file ?names?|\bpaths?\b|duplicate|unused/i;

/** English intent rules (spec CA appendix C). Written for precision, not for recall. */
export const EN_LEXICON: Lexicon = [
  {
    id: 'ai_image',
    rule: 'en.image.make',
    strong:
      /\b(generate|create|make|draw|design|render|paint|produce)\b[^.\n]{0,40}\b(images?|pictures?|illustrations?|posters?|logos?|avatars?|wallpapers?|artwork|thumbnails?|portraits?)\b/i,
    veto: IMAGE_VETO,
  },
  {
    id: 'ai_image',
    rule: 'en.image.model',
    strong: /text[- ]to[- ]image|ai (image|art) generat/i,
    veto: IMAGE_VETO,
  },
  {
    id: 'ai_video',
    rule: 'en.video.make',
    strong:
      /\b(generate|create|make|produce)\b[^.\n]{0,30}\b(videos?|clips?|animations?|short films?|trailers?)\b/i,
    veto: VIDEO_VETO,
  },
  {
    id: 'ai_video',
    rule: 'en.video.model',
    strong: /text[- ]to[- ]video|image[- ]to[- ]video/i,
    veto: VIDEO_VETO,
  },
  {
    id: 'tts',
    rule: 'en.tts.speak',
    strong:
      /text[- ]to[- ]speech|\btts\b|read\b[^.\n]{0,30}\b(aloud|out loud)\b|voice[- ]?overs?|\bnarrat(e|ion)\b|\b(convert|turn|make)\b[^.\n]{0,30}\b(into|to)\b[^.\n]{0,10}\b(speech|audio|voice)\b/i,
    veto: SPEECH_VETO,
  },
  {
    id: 'image_search',
    rule: 'en.image_search.find',
    strong:
      /\bstock (photos?|images?|pictures?)\b|\b(find|search for|look for|source)\b[^.\n]{0,30}\b(photos?|pictures?|stock images?)\b/i,
    veto: SEARCH_VETO,
  },
  {
    id: 'video_search',
    rule: 'en.video_search.find',
    strong:
      /\bstock (video|footage|clips?)\b|\bb-?roll\b|\b(find|search for|source)\b[^.\n]{0,20}\b(video clips?|footage)\b/i,
    veto: SEARCH_VETO,
  },
  {
    id: 'audio_search',
    rule: 'en.audio_search.find',
    strong:
      /sound effects?|\bsfx\b|ambient (sound|audio|noise)s?|background music|\bfoley\b|royalty[- ]free (music|sounds?)/i,
    veto: AUDIO_VETO,
  },
];
