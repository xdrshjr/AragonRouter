# 接线员系列落地页素材

本包按当前落地页的文件名与显示尺寸导出。主角取自上一级目录的 01-switchboard.png。六张选定角色原图及其英文提示词位于上一级目录，三张新插画的英文提示词在本目录 prompts.md。

| 位置 | 文件 | 尺寸与画面 |
| --- | --- | --- |
| 首屏 | landing/hero-evolution.png | 1440 × 900。接线员将蓝色插头接入胸前六孔面板。 |
| 六项能力 | landing/rsi-forge.png | 1600 × 800。同一台机器人从空接口、装入模块到六个模块就位。 |
| RSI 回路 | landing/rsi-loop.png | 1200 × 800。蓝色线缆连接记忆卡、技能卡架、检查镜和回注插座。 |
| 页尾 | landing/closing-band.png | 2048 × 768。线缆沿底部延伸，右侧的接线员将其接入插座。 |
| 社交分享 | landing/open-graph.jpg | 1200 × 630。石墨色底、品牌字标与接线员。 |
| 归档截图 | screenshot-01.png | 旧版首页使用的控制台概览。 |
| 导航与页脚 | brand-mark.png、brand/ | 项目现用品牌图标、响应式尺寸及深浅色字标。 |
| 浏览器与主屏幕 | app-icons/ | 对应 src/app/icon.png 和 src/app/apple-icon.png。 |

前三张插画各有相同构图的 -on-light.png 浅色版。页尾横幅由两种主题共用。能力雷达和基准图表由页面组件绘制。

本目录是当前落地页的定稿来源。运行 `python design/build-landing-assets.py` 同步八张图片到 `public/landing/`。
