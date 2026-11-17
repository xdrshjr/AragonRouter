/**
 * The Volcano TTS voice catalog (spec §4.3).
 *
 * The 2.0 rows are `VOICES` of Ecliptrix's `scripts/migrate_voices_to_2_0.py`; the 1.0 rows
 * are the `*_moon_bigtts` / `*_mars_bigtts` members of `VoiceType` in `models/tts_models.py`
 * (the seven "legacy short name" members of that enum are not V3 voices and are left out).
 * Labels and categories are the upstream's own Chinese display strings, copied verbatim.
 *
 * A voice is bound to a product generation, and a generation to a `resourceId`: asking a
 * 1.0 resource for a 2.0 voice fails upstream, so the catalog is filtered per instance.
 */

export type VoiceGeneration = '1.0' | '2.0';

export interface TtsVoice {
  id: string;
  label: string;
  category: string;
  language: 'zh-CN' | 'en-US';
  generation: VoiceGeneration;
}

/** `resource_id` values the upstream accepts (`X-Api-Resource-Id`). */
export const TTS_RESOURCE_IDS = ['seed-tts-2.0', 'seed-tts-1.0', 'seed-tts-1.0-concurr'] as const;
export const DEFAULT_TTS_RESOURCE_ID = 'seed-tts-2.0';

/** Out-of-table voices are allowed (the upstream adds voices), but must look like an id. */
export const VOICE_ID_PATTERN = '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$';

const VOICE_ID_REGEXP = new RegExp(VOICE_ID_PATTERN);

export const DEFAULT_VOICE_BY_GENERATION: Readonly<Record<VoiceGeneration, string>> = {
  '2.0': 'zh_male_shaonianzixin_uranus_bigtts',
  '1.0': 'zh_male_shaonianzixin_moon_bigtts',
};

/** The one character a billed credential probe synthesises (spec §4.8). */
export const TTS_PROBE_TEXT = '好';

type VoiceRow = readonly [id: string, label: string, category: string];

const VOICES_2_0: readonly VoiceRow[] = [
  ['zh_female_vv_uranus_bigtts', 'Vivi 2.0', '通用场景'],
  ['zh_female_xiaohe_uranus_bigtts', '小何 2.0', '通用场景'],
  ['zh_male_m191_uranus_bigtts', '云舟 2.0', '通用场景'],
  ['zh_male_taocheng_uranus_bigtts', '小天 2.0', '通用场景'],
  ['zh_male_liufei_uranus_bigtts', '刘飞 2.0', '通用场景'],
  ['zh_female_sophie_uranus_bigtts', '魅力苏菲 2.0', '通用场景'],
  ['zh_female_qingxinnvsheng_uranus_bigtts', '清新女声 2.0', '通用场景'],
  ['zh_female_cancan_uranus_bigtts', '知性灿灿 2.0', '角色扮演'],
  ['zh_female_sajiaoxuemei_uranus_bigtts', '撒娇学妹 2.0', '角色扮演'],
  ['zh_female_tianmeixiaoyuan_uranus_bigtts', '甜美小源 2.0', '通用场景'],
  ['zh_female_tianmeitaozi_uranus_bigtts', '甜美桃子 2.0', '通用场景'],
  ['zh_female_shuangkuaisisi_uranus_bigtts', '爽快思思 2.0', '通用场景'],
  ['zh_female_peiqi_uranus_bigtts', '佩奇猪 2.0', '视频配音'],
  ['zh_female_linjianvhai_uranus_bigtts', '邻家女孩 2.0', '通用场景'],
  ['zh_male_shaonianzixin_uranus_bigtts', '少年梓辛/Brayan 2.0', '通用场景'],
  ['zh_male_sunwukong_uranus_bigtts', '猴哥 2.0', '视频配音'],
  ['zh_female_yingyujiaoxue_uranus_bigtts', 'Tina老师 2.0', '教育场景'],
  ['zh_female_kefunvsheng_uranus_bigtts', '暖阳女声 2.0', '客服场景'],
  ['zh_female_xiaoxue_uranus_bigtts', '儿童绘本 2.0', '有声阅读'],
  ['zh_male_dayi_uranus_bigtts', '大壹 2.0', '视频配音'],
  ['zh_female_mizai_uranus_bigtts', '黑猫侦探社咪仔 2.0', '视频配音'],
  ['zh_female_jitangnv_uranus_bigtts', '鸡汤女 2.0', '视频配音'],
  ['zh_female_meilinvyou_uranus_bigtts', '魅力女友 2.0', '通用场景'],
  ['zh_female_liuchangnv_uranus_bigtts', '流畅女声 2.0', '视频配音'],
  ['zh_male_ruyayichen_uranus_bigtts', '儒雅逸辰 2.0', '视频配音'],
  ['en_male_tim_uranus_bigtts', 'Tim', '多语种'],
  ['en_female_dacey_uranus_bigtts', 'Dacey', '多语种'],
  ['en_female_stokie_uranus_bigtts', 'Stokie', '多语种'],
  ['zh_female_wenroumama_uranus_bigtts', '温柔妈妈 2.0', '通用场景'],
  ['zh_male_jieshuoxiaoming_uranus_bigtts', '解说小明 2.0', '通用场景'],
  ['zh_female_tvbnv_uranus_bigtts', 'TVB女声 2.0', '通用场景'],
  ['zh_male_yizhipiannan_uranus_bigtts', '译制片男 2.0', '通用场景'],
  ['zh_female_qiaopinv_uranus_bigtts', '俏皮女声 2.0', '通用场景'],
  ['zh_female_zhishuaiyingzi_uranus_bigtts', '直率英子 2.0', '角色扮演'],
  ['zh_male_linjiananhai_uranus_bigtts', '邻家男孩 2.0', '通用场景'],
  ['zh_male_silang_uranus_bigtts', '四郎 2.0', '角色扮演'],
  ['zh_male_ruyaqingnian_uranus_bigtts', '儒雅青年 2.0', '通用场景'],
  ['zh_male_qingcang_uranus_bigtts', '擎苍 2.0', '角色扮演'],
  ['zh_male_xionger_uranus_bigtts', '熊二 2.0', '角色扮演'],
  ['zh_female_yingtaowanzi_uranus_bigtts', '樱桃丸子 2.0', '角色扮演'],
  ['zh_male_wennuanahu_uranus_bigtts', '温暖阿虎/Alvin 2.0', '通用场景'],
  ['zh_male_naiqimengwa_uranus_bigtts', '奶气萌娃 2.0', '通用场景'],
  ['zh_female_popo_uranus_bigtts', '婆婆 2.0', '通用场景'],
  ['zh_female_gaolengyujie_uranus_bigtts', '高冷御姐 2.0', '通用场景'],
  ['zh_male_aojiaobazong_uranus_bigtts', '傲娇霸总 2.0', '通用场景'],
  ['zh_male_lanyinmianbao_uranus_bigtts', '懒音绵宝 2.0', '角色扮演'],
  ['zh_male_fanjuanqingnian_uranus_bigtts', '反卷青年 2.0', '通用场景'],
  ['zh_female_wenroushunv_uranus_bigtts', '温柔淑女 2.0', '通用场景'],
  ['zh_female_gufengshaoyu_uranus_bigtts', '古风少御 2.0', '角色扮演'],
  ['zh_male_huolixiaoge_uranus_bigtts', '活力小哥 2.0', '通用场景'],
  ['zh_male_baqiqingshu_uranus_bigtts', '霸气青叔 2.0', '有声阅读'],
  ['zh_male_xuanyijieshuo_uranus_bigtts', '悬疑解说 2.0', '有声阅读'],
  ['zh_female_mengyatou_uranus_bigtts', '萌丫头/Cutey 2.0', '通用场景'],
  ['zh_female_tiexinnvsheng_uranus_bigtts', '贴心女声/Candy 2.0', '通用场景'],
  ['zh_female_jitangmei_uranus_bigtts', '鸡汤妹妹/Hope 2.0', '通用场景'],
  ['zh_male_cixingjieshuonan_uranus_bigtts', '磁性解说男声/Morgan 2.0', '通用场景'],
  ['zh_male_liangsangmengzai_uranus_bigtts', '亮嗓萌仔 2.0', '通用场景'],
  ['zh_female_kailangjiejie_uranus_bigtts', '开朗姐姐 2.0', '通用场景'],
  ['zh_male_gaolengchenwen_uranus_bigtts', '高冷沉稳 2.0', '通用场景'],
  ['zh_male_shenyeboke_uranus_bigtts', '深夜播客 2.0', '通用场景'],
  ['zh_male_lubanqihao_uranus_bigtts', '鲁班七号 2.0', '角色扮演'],
  ['zh_female_jiaochuannv_uranus_bigtts', '娇喘女声 2.0', '通用场景'],
  ['zh_female_linxiao_uranus_bigtts', '林潇 2.0', '角色扮演'],
  ['zh_female_lingling_uranus_bigtts', '玲玲姐姐 2.0', '角色扮演'],
  ['zh_female_chunribu_uranus_bigtts', '春日部姐姐 2.0', '角色扮演'],
  ['zh_male_tangseng_uranus_bigtts', '唐僧 2.0', '角色扮演'],
  ['zh_male_zhuangzhou_uranus_bigtts', '庄周 2.0', '角色扮演'],
  ['zh_male_kailangdidi_uranus_bigtts', '开朗弟弟 2.0', '通用场景'],
  ['zh_male_zhubajie_uranus_bigtts', '猪八戒 2.0', '角色扮演'],
  ['zh_female_ganmaodianyin_uranus_bigtts', '感冒电音姐姐 2.0', '角色扮演'],
  ['zh_female_chanmeinv_uranus_bigtts', '谄媚女声 2.0', '通用场景'],
  ['zh_female_nvleishen_uranus_bigtts', '女雷神 2.0', '角色扮演'],
  ['zh_female_qinqienv_uranus_bigtts', '亲切女声 2.0', '通用场景'],
  ['zh_male_kuailexiaodong_uranus_bigtts', '快乐小东 2.0', '通用场景'],
  ['zh_male_kailangxuezhang_uranus_bigtts', '开朗学长 2.0', '通用场景'],
  ['zh_male_youyoujunzi_uranus_bigtts', '悠悠君子 2.0', '通用场景'],
  ['zh_female_wenjingmaomao_uranus_bigtts', '文静毛毛 2.0', '通用场景'],
  ['zh_female_zhixingnv_uranus_bigtts', '知性女声 2.0', '通用场景'],
  ['zh_male_qingshuangnanda_uranus_bigtts', '清爽男大 2.0', '通用场景'],
  ['zh_male_yuanboxiaoshu_uranus_bigtts', '渊博小叔 2.0', '通用场景'],
  ['zh_male_yangguangqingnian_uranus_bigtts', '阳光青年 2.0', '通用场景'],
  ['zh_female_qingchezizi_uranus_bigtts', '清澈梓梓 2.0', '通用场景'],
  ['zh_female_tianmeiyueyue_uranus_bigtts', '甜美悦悦 2.0', '通用场景'],
  ['zh_female_xinlingjitang_uranus_bigtts', '心灵鸡汤 2.0', '通用场景'],
  ['zh_male_wenrouxiaoge_uranus_bigtts', '温柔小哥 2.0', '通用场景'],
  ['zh_female_roumeinvyou_uranus_bigtts', '柔美女友 2.0', '通用场景'],
  ['zh_male_dongfanghaoran_uranus_bigtts', '东方浩然 2.0', '通用场景'],
  ['zh_female_wenrouxiaoya_uranus_bigtts', '温柔小雅 2.0', '通用场景'],
  ['zh_male_tiancaitongsheng_uranus_bigtts', '天才童声 2.0', '通用场景'],
  ['zh_female_wuzetian_uranus_bigtts', '武则天 2.0', '角色扮演'],
  ['zh_female_gujie_uranus_bigtts', '顾姐 2.0', '角色扮演'],
  ['zh_male_guanggaojieshuo_uranus_bigtts', '广告解说 2.0', '通用场景'],
  ['zh_female_shaoergushi_uranus_bigtts', '少儿故事 2.0', '有声阅读'],
  ['saturn_zh_female_tiaopigongzhu_tob', '调皮公主', '角色扮演'],
  ['saturn_zh_female_keainvsheng_tob', '可爱女生', '角色扮演'],
  ['saturn_zh_male_shuanglangshaonian_tob', '爽朗少年', '角色扮演'],
  ['saturn_zh_male_tiancaitongzhuo_tob', '天才同桌', '角色扮演'],
  ['saturn_zh_female_cancan_tob', '知性灿灿', '角色扮演'],
  ['saturn_zh_female_qingyingduoduo_cs_tob', '轻盈朵朵 2.0', '客服场景'],
  ['saturn_zh_female_wenwanshanshan_cs_tob', '温婉珊珊 2.0', '客服场景'],
  ['saturn_zh_female_reqingaina_cs_tob', '热情艾娜 2.0', '客服场景'],
  ['saturn_zh_male_qingxinmumu_cs_tob', '清新沐沐 2.0', '客服场景'],
];

const VOICES_1_0: readonly VoiceRow[] = [
  ['zh_male_shaonianzixin_moon_bigtts', '少年梓辛/Brayan', '通用场景'],
  ['zh_female_linjianvhai_moon_bigtts', '邻家女孩', '通用场景'],
  ['zh_male_yuanboxiaoshu_moon_bigtts', '渊博小叔', '通用场景'],
  ['zh_male_yangguangqingnian_moon_bigtts', '阳光青年', '通用场景'],
  ['zh_female_shuangkuaisisi_moon_bigtts', '爽快思思/Skye', '通用场景'],
  ['zh_female_tianmeixiaoyuan_moon_bigtts', '甜美小源', '通用场景'],
  ['zh_female_qingchezizi_moon_bigtts', '清澈梓梓', '通用场景'],
  ['zh_male_jieshuoxiaoming_moon_bigtts', '解说小明', '通用场景'],
  ['zh_female_kailangjiejie_moon_bigtts', '开朗姐姐', '通用场景'],
  ['zh_male_linjiananhai_moon_bigtts', '邻家男孩', '通用场景'],
  ['zh_female_tianmeiyueyue_moon_bigtts', '甜美悦悦', '通用场景'],
  ['zh_female_xinlingjitang_moon_bigtts', '心灵鸡汤', '通用场景'],
  ['zh_female_cancan_mars_bigtts', '灿灿', '通用场景'],
  ['zh_female_zhixingnvsheng_mars_bigtts', '知性女声', '通用场景'],
  ['zh_female_qingxinnvsheng_mars_bigtts', '清新女声', '通用场景'],
  ['zh_male_qingshuangnanda_mars_bigtts', '清爽男大', '通用场景'],
  ['zh_female_tiexinnvsheng_mars_bigtts', '贴心女声', '通用场景'],
  ['zh_female_wanqudashu_moon_bigtts', '湾区大叔', '趣味方言'],
  ['zh_female_daimengchuanmei_moon_bigtts', '呆萌川妹', '趣味方言'],
  ['zh_male_guozhoudege_moon_bigtts', '广州德哥', '趣味方言'],
  ['zh_male_beijingxiaoye_moon_bigtts', '北京小爷', '趣味方言'],
  ['zh_male_haoyuxiaoge_moon_bigtts', '浩宇小哥', '趣味方言'],
  ['zh_male_guangxiyuanzhou_moon_bigtts', '广西远舟', '趣味方言'],
  ['zh_female_meituojieer_moon_bigtts', '妹坨洁儿', '趣味方言'],
  ['zh_male_yuzhouzixuan_moon_bigtts', '豫州子轩', '趣味方言'],
  ['zh_male_jingqiangkanye_moon_bigtts', '京腔侃爷/Harmony', '趣味方言'],
  ['zh_female_meilinvyou_moon_bigtts', '魅力女友', '角色扮演'],
  ['zh_male_shenyeboke_moon_bigtts', '深夜播客', '角色扮演'],
  ['zh_female_yuanyoushaoer_moon_bigtts', '元气少儿', '角色扮演'],
  ['zh_male_chengshuxiaoshu_moon_bigtts', '成熟小叔', '角色扮演'],
  ['zh_female_keaishaoer_moon_bigtts', '可爱少儿', '角色扮演'],
  ['zh_male_jiatingdaddy_moon_bigtts', '家庭Daddy', '角色扮演'],
  ['zh_female_wennuannvsheng_moon_bigtts', '温暖女声', '角色扮演'],
  ['zh_male_cixiangjiazhang_moon_bigtts', '慈祥家长', '角色扮演'],
  ['zh_male_zhuanyexinwen_mars_bigtts', '专业新闻', '播报解说'],
  ['zh_female_zhuanyexinwen_mars_bigtts', '专业新闻', '播报解说'],
  ['en_female_anna_mars_bigtts', 'Anna', '播报解说'],
  ['en_male_john_mars_bigtts', 'John', '播报解说'],
  ['zh_male_ruyaqingnian_mars_bigtts', '儒雅青年', '有声阅读'],
  ['zh_female_wenzhizhuren_mars_bigtts', '文质主人', '有声阅读'],
];

function toVoices(rows: readonly VoiceRow[], generation: VoiceGeneration): TtsVoice[] {
  return rows.map(([id, label, category]) => ({
    id,
    label,
    category,
    language: id.startsWith('en_') ? 'en-US' : 'zh-CN',
    generation,
  }));
}

/** Every catalogued voice, 2.0 first. */
export const TTS_VOICES: readonly TtsVoice[] = [
  ...toVoices(VOICES_2_0, '2.0'),
  ...toVoices(VOICES_1_0, '1.0'),
];

const VOICE_BY_ID: ReadonlyMap<string, TtsVoice> = new Map(
  TTS_VOICES.map((voice) => [voice.id, voice]),
);

/** The product generation a `resource_id` serves (`seed-tts-1.0*` is 1.0, the rest 2.0). */
export function generationForResource(resourceId: string): VoiceGeneration {
  return resourceId.startsWith('seed-tts-1.0') ? '1.0' : '2.0';
}

/** Whether `value` has the shape of a voice id (table membership is not required). */
export function isValidVoiceId(value: unknown): value is string {
  return typeof value === 'string' && VOICE_ID_REGEXP.test(value);
}

/**
 * The generation of a voice, or `null` when it cannot be told. A catalogued voice answers
 * from the table; a new upstream voice is recognised by the naming scheme of its line.
 */
export function generationOfVoice(voiceId: string): VoiceGeneration | null {
  const known = VOICE_BY_ID.get(voiceId);
  if (known) return known.generation;
  if (voiceId.endsWith('_uranus_bigtts') || /^saturn_.+_tob$/.test(voiceId)) return '2.0';
  if (voiceId.endsWith('_moon_bigtts') || voiceId.endsWith('_mars_bigtts')) return '1.0';
  return null;
}

/** The catalog an instance bound to `resourceId` may offer. */
export function voicesForResource(resourceId: string): readonly TtsVoice[] {
  const generation = generationForResource(resourceId);
  return TTS_VOICES.filter((voice) => voice.generation === generation);
}

/** A voice that is valid for `resourceId`, for the one-character billed probe. */
export function probeVoiceFor(resourceId: string): string {
  return generationForResource(resourceId) === '2.0'
    ? 'zh_female_qingxinnvsheng_uranus_bigtts'
    : 'zh_female_linjianvhai_moon_bigtts';
}
