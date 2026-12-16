# 玄枢 · SuperAgent

一个可以语音对话的超级智能体桌面应用（macOS）。玄枢理解你的意图，替你立项、拆解待办，并派遣子智能体在后台完成工作，交付物写入 `~/Documents/玄枢/<项目名>/`。

## 模型

| 用途 | 服务 | 默认模型 |
| --- | --- | --- |
| 主对话 | DeepSeek | `deepseek-flash`（指向最新的 V4.1-Flash） |
| 子智能体 | DeepSeek | `deepseek-v4-pro`（开启深度思考） |
| 语音识别 | 阿里云百炼 | `qwen-audio-3.0-asr-flash` |
| 语音合成 | 阿里云百炼 | `qwen-audio-3.0-tts-plus`（音色：龙安灵心 / 龙安鲁风） |

## 编程智能体

真正需要动手的编程工作（写代码、改仓库、跑命令与测试）会委派给本机的编程智能体，在后台执行：

| 工具 | 一键安装命令 | 后台调用方式 |
| --- | --- | --- |
| Claude Code | `curl -fsSL https://claude.ai/install.sh \| bash` | `claude -p … --output-format stream-json` |
| Codex | `npm install -g @openai/codex` | `codex exec --json …` |
| OpenCode | `npm install -g opencode-ai` | `opencode run --format json …` |
| Antigravity | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | `agy -p … --output-format stream-json` |

在「设置 › 编程智能体」中可以探测、一键安装、打开终端认证和测试连通。账号与服务商切换交给 CC Switch 等工具，玄枢沿用本机配置；Claude Code 也可以改用 DeepSeek 接口。

API Key 在应用内「设置」（⌘,）中填写，仅保存在本机：`~/Library/Application Support/玄枢 SuperAgent/xuanshu.json`。
未配置百炼时，语音回复会回退到 macOS 系统语音（语音识别仍需百炼）。

## 消息渠道

「设置 › 消息渠道」可以把玄枢接到微信（扫码绑定）、飞书、钉钉、企业微信机器人上，像网关一样在手机上直接对话。陌生人需要配对码、经你批准后才能对话；子智能体完成后，结果会发回到发起的那个聊天里。

## 上下文与记忆

- 主对话按 DeepSeek 官方 100 万 tokens 的上下文窗口计算，用到 90% 时自动把早期对话压缩成摘要（窗口与阈值可在设置中调整）；输入框旁的圆环显示用量，点击可立即压缩。
- 每个项目在 `~/Documents/玄枢/<项目名>/` 下有 `项目概况.md` 和按日期写入的 `工作日志/YYYY-MM-DD.md`；压缩掉的对话摘要存放在 `对话记忆/`。主对话需要时会自己翻阅。

## 文件与只读模式

主对话可以直接浏览目录、读取和查找文件（只读，自动屏蔽密钥、凭证等敏感文件）。委派编程智能体时可选只读模式，只分析不改动；编辑模式下也不会往你的目录里写总结报告类文件。

## 开发

```bash
npm install
npm run dev          # 启动开发版（热更新）
npm run dist:mac     # 打包 dmg / zip 到 dist/
npx vite --config vite.preview.config.ts   # 仅在浏览器中预览界面（演示数据）
```

## 结构

- `src/main/` 主进程：`orchestrator.ts`（主智能体与子智能体调度、工具）、`llm.ts`（DeepSeek 流式调用）、`voice.ts`（百炼语音）、`store.ts`（本地持久化）
- `src/renderer/` 界面：`Orb.tsx`（中央光球）、`Constellation.tsx`（浑天仪式智能体动态）、`voice/`（录音、语音活动检测、分句朗读）
- `src/shared/palette.ts` 中国传统色：翡翠、琥珀、木兰、东方既白、天水碧、海棠红、藤黄、丁香、群青、竹青
