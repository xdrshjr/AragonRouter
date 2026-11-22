import type { Lexicon } from '@/lib/agent/capability/lexicon-types';

/** Words that make an "image" something other than a picture to generate. */
const IMAGE_VETO =
  /docker|容器|镜像|image\s?tag|base image|resize|compress|crop|convert|ocr|describe|analy[sz]e|识别|压缩|裁剪|缩放|转换|图表|图谱|图层|地图|流程图|架构图|示意图|时序图|思维导图|折线图|柱状图|饼图|甘特图|截图|看图|读图|mermaid|uml|er图|上传|组件|轮播|画廊|相册/i;

const VIDEO_VETO =
  /ffmpeg|encode|transcode|trim|codec|subtitle|<video|剪辑|转码|压缩|字幕|播放器|下载|网站|平台|应用|系统|功能|接口|页面|模块|css|keyframes|按钮|组件|过渡|前端|loading/i;

const SPEECH_VETO = /语音识别|转写|asr|stt|whisper|识别|听写|speech recognition/i;

const AUDIO_VETO = /播放器|功能|组件|代码|autoplay|开关|静音|音量|howler/i;

const SEARCH_VETO =
  /在(仓库|代码库|项目|目录|文件夹|工作区)(里|中|内)|grep|图片(文件|路径|格式|引用)|重复|未使用|git|提交|文件名/i;

/** Chinese intent rules (spec CA appendix C). Written for precision, not for recall. */
export const ZH_LEXICON: Lexicon = [
  {
    id: 'ai_image',
    rule: 'zh.image.draw',
    strong:
      /(画|绘制|生成|制作|设计|做)(一|几|两|三)?(张|幅|个|套|份)?[^，。！？\n]{0,12}(图片|图像|插画|海报|头像|壁纸|logo|封面|配图|表情包|插图|主视觉|图)/i,
    veto: IMAGE_VETO,
  },
  {
    id: 'ai_image',
    rule: 'zh.image.measure',
    // "出一张…图" and "画一张…": a measure word makes the verb a request for one picture.
    strong:
      /(出|来|画|绘)(一|几|两|三)(张|幅|套)[^，。！？\n]{0,12}(图片|图像|插画|海报|头像|壁纸|封面|配图|图)|(画|绘)(一|几|两|三)(张|幅)/i,
    veto: IMAGE_VETO,
  },
  {
    id: 'ai_image',
    rule: 'zh.image.model',
    strong: /文生图|AI\s?(绘图|作画|画图|生图)|图像生成|生成式绘画/i,
    veto: IMAGE_VETO,
  },
  {
    id: 'ai_video',
    rule: 'zh.video.make',
    strong: /(生成|制作|做|创作)(一|几|个)?(段|个|条)?[^，。！？\n]{0,10}(视频|短片|动画|短视频)/i,
    veto: VIDEO_VETO,
  },
  {
    id: 'ai_video',
    rule: 'zh.video.model',
    strong: /文生视频|图生视频|AI\s?视频/i,
    veto: VIDEO_VETO,
  },
  {
    id: 'tts',
    rule: 'zh.tts.speak',
    strong: /朗读|配音|语音合成|转成?语音|念出来|读出来|旁白|文字转语音|文本转语音|读一遍|念一遍/i,
    veto: SPEECH_VETO,
  },
  {
    id: 'image_search',
    rule: 'zh.image_search.find',
    strong: /(找|搜|搜索|查找|检索|搜集)[^，。！？\n]{0,10}(图片|照片|壁纸|图库|配图)|找图|搜图/i,
    veto: SEARCH_VETO,
  },
  {
    id: 'image_search',
    rule: 'zh.image_search.stock',
    strong: /(免费|无版权|商用)(的)?(图片|照片)|图库素材/i,
    veto: SEARCH_VETO,
  },
  {
    id: 'video_search',
    rule: 'zh.video_search.find',
    strong: /(找|搜|搜索|查找)[^，。！？\n]{0,10}(视频素材|视频片段|素材视频|空镜|实拍)|b-?roll/i,
    veto: SEARCH_VETO,
  },
  {
    id: 'audio_search',
    rule: 'zh.audio_search.find',
    strong: /音效|环境音|背景音乐|配乐|BGM/i,
    veto: AUDIO_VETO,
  },
];
