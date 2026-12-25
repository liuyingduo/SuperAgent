<a id="top"></a>

<div align="center">

<br />

<img src="./build/icon.png" alt="玄枢 SuperAgent" width="120" />

<h1>玄枢 · SuperAgent</h1>

<p>
  <strong>说一句话，替你立项、派人干活、操控电脑、连通微信的 macOS 超级智能体桌面端</strong>
</p>

<p>
  <sub>Voice-first macOS SuperAgent · Multi-Agent Orchestrator · Native Sky Computer-Use · Multi-Channel IM Gateway</sub>
</p>

<br />

<p>
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-050505?style=flat-square&logo=apple&logoColor=E9F1F6" alt="macOS Apple Silicon" />
  <img src="https://img.shields.io/badge/Electron-45-0B0B0C?style=flat-square&logo=electron&logoColor=5AA4AE" alt="Electron 45" />
  <img src="https://img.shields.io/badge/React-19-0B0B0C?style=flat-square&logo=react&logoColor=3DE1AD" alt="React 19" />
  <img src="https://img.shields.io/badge/Swift-Native%20AX-0B0B0C?style=flat-square&logo=swift&logoColor=D98A3D" alt="Swift Native" />
  <img src="https://img.shields.io/badge/Brain-DeepSeek%20V4-0B0B0C?style=flat-square&labelColor=141416&color=8BA3C7" alt="DeepSeek V4" />
  <img src="https://img.shields.io/badge/Voice-Qwen--Audio%203.0-0B0B0C?style=flat-square&labelColor=141416&color=CCA4E3" alt="Qwen-Audio 3.0" />
</p>

<p>
  <a href="#-核心能力">核心能力</a> &nbsp;·&nbsp;
  <a href="#-sky-模式用嘴操控电脑">Sky 语音控电脑</a> &nbsp;·&nbsp;
  <a href="#-系统架构">系统架构</a> &nbsp;·&nbsp;
  <a href="#-编程智能体调度">编程智能体</a> &nbsp;·&nbsp;
  <a href="#-全平台消息网关">消息网关</a> &nbsp;·&nbsp;
  <a href="#-快速开始">快速开始</a> &nbsp;·&nbsp;
  <a href="#-东方色彩美学">传统色美学</a>
</p>

<br />

</div>

---

> **什么是玄枢？**
>
> 「玄枢」取意天枢运转之所。它不是又一个聊天框，而是一座常驻你 Mac 桌面的**个人智能体中枢**：
> - 平时轻触**中央光球**，用自然语音交代想法——玄枢自动为你**立项、拆解待办**，并在**浑天仪看板**中实时呈现子智能体的运转动态；
> - 遇到真正要动手的开发工作，它直接调度你本机的 **Claude Code / Codex / OpenCode / Antigravity** 在后台写代码、跑测试；
> - 按下 <kbd>⌃</kbd><kbd>⌥</kbd><kbd>Space</kbd> 进入 **Sky 模式**，主窗口隐去，刘海处亮起灵动光岛——只管动嘴，玄枢替你操作整台 Mac；
> - 出门在外，通过**微信、飞书、钉钉或企业微信**发一段语音、一张截图或一份扫描件，任务照常在家里电脑上跑完，成果原路发回手机。

<br />

## ✨ 核心能力

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🎙️ 全链路自然语音交互</h3>
      <p>内置 VAD 语音活动检测与分句流式朗读。基于阿里云百炼 <b>Qwen-Audio 3.0</b>（流式 ASR + TTS），说完即懂、边生成边开口；未配置百炼时自动回退 macOS 系统语音。</p>
    </td>
    <td width="50%" valign="top">
      <h3>🧠 主 / 子智能体协同编排</h3>
      <p><b>DeepSeek Flash</b> 担任高速主大脑，实时响应并管理项目与待办；<b>DeepSeek V4-Pro</b>（深度思考）作为异步子智能体在后台执行调研与写作，支持多轮追问返工，交付物沉淀至 <code>~/Documents/玄枢/</code>。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🌌 Sky 模式 · 语音实时操控电脑</h3>
      <p>接入百炼实时语音/全模态模型，配合原生 <b>Swift 无障碍操控引擎（<code>xs-hand</code>）</b>与视觉坐标兜底，附带刘海灵动岛浮层、鼠标移动即刻接管与高危操作倒计时保护。</p>
    </td>
    <td width="50%" valign="top">
      <h3>💻 本机编程智能体统一调度</h3>
      <p>无缝委派 <b>Claude Code</b>、<b>Codex</b>、<b>OpenCode</b>、<b>Antigravity</b> 执行真实工程任务。支持<b>编辑 / 只读</b>双模式，应用内可一键探测、安装、终端认证、连通测试与切换服务商。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>💬 多平台 IM 消息网关</h3>
      <p>原生打通<b>微信（扫码绑定）</b>、<b>飞书</b>、<b>钉钉</b>、<b>企业微信</b>，与桌面共用同一大脑和看板。支持陌生人配对码审批、图片/PDF/扫描件/Word/视频/语音解析，以及交付文件自动回传。</p>
    </td>
    <td width="50%" valign="top">
      <h3>🗂️ 百万上下文记忆 & 定时任务</h3>
      <p>按 1M Token 窗口自动压缩早期对话到 <code>对话记忆/</code>，按项目维护 <code>项目概况.md</code> 与 <code>工作日志/</code>；支持一次性与周期性定时提醒/定时自动任务，电脑休眠唤醒后自动补触发。</p>
    </td>
  </tr>
</table>

<br />

## 🌌 Sky 模式：用嘴操控电脑

按下全局快捷键 <kbd>⌃</kbd> + <kbd>⌥</kbd> + <kbd>Space</kbd>（或点击界面入口），即可随时唤出 / 退出 Sky 模式：

```mermaid
flowchart LR
    A["🎙️ 实时语音流<br/>PCM 16kHz"] --> B["☁️ 百炼 Realtime WS<br/>Qwen-Audio 3.0 / Qwen3.8-Omni"]
    B -->|Function Call| C{"双通道感知与执行"}
    C -->|主通道 · 极速精准| D["⚡ 原生 Swift xs-hand<br/>macOS Accessibility UI 树"]
    C -->|兜底 · 游戏/画布/图片| E["👁️ 截屏 + 视觉模型<br/>qwen3.8-flash 坐标定位"]
    D --> F{"🛡️ 安全门控"}
    E --> F
    F -->|常规操作| G["🖱️ 执行点击 / 输入 / 快捷键 / 菜单"]
    F -->|发送 · 删除 · 支付等| H["⏳ 倒计时确认<br/>Esc / 开口 / 动鼠标即取消"]
    G -->|每次操作后自动回传新快照| B
    B -->|重型任务 delegate| I["🧠 玄枢主工作台 & 编程智能体"]
```

- **AX 树优先 + 视觉兜底**：原生 Swift 引擎直接解析前台窗口与弹窗（兼容 Chromium / Electron）生成 `#编号` 控件列表，快且准；遇到无控件树的画布、图片或游戏自动回退视觉定位。
- **刘海灵动岛浮层**：全屏透明无焦点窗口，贴合 MacBook 刘海形态；开启 `setContentProtection` 确保截屏时不拍入自身；每次操作以传统色流光与彗星轨迹标出落点。
- **人机协同与硬安全**：
  - **开口即打断**：语音活动触发立即中止当前播报与未完成动作；
  - **动鼠标即接管**：50ms 级光标监测，手动移动鼠标超过 3px 立即交还控制权；
  - **高危操作倒计时**：识别发送、删除、付款、退出登录及聊天软件回车发送，默认等待 `3s`（可自定义）供随时喊停。

<br />

## 🏛️ 系统架构

```mermaid
flowchart TB
    subgraph Entry["交互入口"]
        UI["🖥️ 桌面主窗口<br/>中央光球 · 浑天仪 · 看板"]
        Voice["🎙️ 本地语音链路<br/>VAD 录音 · 分句流式 TTS"]
        SkyUI["🌌 Sky 刘海浮层<br/>实时全双工语音操控"]
        IM["💬 消息网关<br/>微信 · 飞书 · 钉钉 · 企微"]
        Cron["⏰ 定时引擎<br/>一次性 / 周期提醒与任务"]
    end

    subgraph Core["玄枢主进程 · src/main/"]
        Orch["🧠 Orchestrator 主智能体编排<br/>DeepSeek Flash · 工具调度 · 队列管理"]
        Ctx["📚 记忆与上下文<br/>1M 窗口自动压缩 · 项目工作日志"]
        Media["📎 多模态媒体管道<br/>图片 · PDF / 扫描件 · 视频抽帧 · 语音"]
        Store["💾 本地持久化<br/>xuanshu.json"]
    end

    subgraph Workers["执行层"]
        Sub["✨ 异步子智能体<br/>DeepSeek V4-Pro 深度思考"]
        Coder["💻 编程智能体 CLI<br/>Claude Code · Codex · OpenCode · Antigravity"]
        Hand["🖐️ 原生 Swift xs-hand<br/>AXUIElement · CGEvent · PDFKit · AVFoundation"]
        FS["📂 只读文件系统<br/>目录浏览 · 搜索 · 敏感文件自动屏蔽"]
    end

    UI & Voice & Cron --> Orch
    IM --> Media --> Orch
    SkyUI <--> Hand
    SkyUI -.->|长任务委派| Orch
    Orch <--> Ctx & Store
    Orch --> Sub & Coder & FS
```

<br />

## 🤖 模型配置一览

所有模型均可在应用内 **设置（<kbd>⌘</kbd> + <kbd>,</kbd>）** 中自由调整：

| 场景 | 服务商 | 默认模型 | 说明 |
| :--- | :--- | :--- | :--- |
| **主对话大脑** | DeepSeek | `deepseek-flash` | 指向最新 V4.1-Flash，响应迅捷，语音对话默认跳过思考更跟手 |
| **后台子智能体** | DeepSeek | `deepseek-v4-pro` | 默认开启深度思考，负责调研、规划、写作与长文交付 |
| **语音识别 (ASR)** | 阿里云百炼 | `qwen-audio-3.0-asr-flash` | 方言与口音识别准确，支撑桌面语音与 IM 语音转写 |
| **语音合成 (TTS)** | 阿里云百炼 | `qwen-audio-3.0-tts-plus` | 流式合成、分句抢跑播报（默认音色：`龙安灵心` / `龙安鲁风`） |
| **Sky 实时对话** | 阿里云百炼 | `qwen-audio-3.0-realtime-plus` | 填写业务空间 ID 时自动升级全模态 `qwen3.8-omni-flash-realtime` |
| **屏幕与图片视觉** | 阿里云百炼 | `qwen3.8-flash` | Sky 看图定位、IM 图片 / 扫描件 PDF / 视频抽帧理解共用 |

<br />

## 💻 编程智能体调度

遇到需要写代码、改仓库、排查报错或跑测试的任务，玄枢会自动委派给本机已安装的编程智能体在后台流式执行，并实时同步进度到看板与聊天中：

| 工具 | 厂商 | 一键安装命令 | 后台流式调用 | 定位 |
| :--- | :--- | :--- | :--- | :--- |
| **Claude Code** | Anthropic | `curl -fsSL https://claude.ai/install.sh \| bash` | `claude -p … --output-format stream-json` | 复杂工程、跨文件重构、疑难排查（支持本机 / CC Switch / DeepSeek 接口） |
| **Codex** | OpenAI | `npm install -g @openai/codex` | `codex exec --json …` | 按需求实现功能、修复缺陷、代码审查 |
| **OpenCode** | SST (开源) | `npm install -g opencode-ai` | `opencode run --format json …` | 开源免费，可自由接入任意模型 |
| **Antigravity** | Google | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | `agy -p … --output-format stream-json` | Gemini 驱动，擅长前端界面、网页与多模态任务 |

> - **编辑 / 只读双模式**：问它“看看这个仓库”时自动启用只读模式不改代码；编辑模式下亦不会向你的代码仓库乱写总结类报告文件。
> - **支持多轮继续**：已交付或中断的工程师会保留 Session 上下文，可直接追加指令让同一位工程师返工或接着做。

<br />

## 💬 全平台消息网关

在 **「设置 › 消息渠道」** 中启用网关，手机上随时给玄枢派活：

- **四端覆盖**：微信（扫码绑定）、飞书、钉钉、企业微信机器人，统一接入同一主大脑与看板。
- **安全配对机制**：默认采用 `pairing` 策略——陌生人发消息会生成 6 位配对码，须你在桌面端批准后方可对话，防止越权操作本机文件与编程工具。
- **富媒体全理解**：
  - 🖼️ **图片 & 截图**：自动交由视觉模型识别内容；
  - 📄 **PDF / Word / 扫描件**：原生提取文字，无文字层的扫描件自动由 `xs-hand` 渲染页面后交视觉模型识读；
  - 🎬 **短视频**：原生 `AVFoundation` 均匀抽帧并结合视觉模型理解画面；
  - 🎤 **语音消息**：自动转写，且支持在渠道允许时附带 Opus 语音回复。
- **成果自动回传**：从聊天里派出的后台子智能体完成后，总结与生成的交付物文件会自动发回原会话。

<br />

## 🗂️ 工作区、记忆与隐私

玄枢坚持**本地优先**设计，所有个人数据与密钥完全留在你的电脑上：

```text
~/Documents/玄枢/
├── <项目名>/
│   ├── 项目概况.md                  # 项目目标与背景
│   ├── 工作日志/
│   │   └── 2026-12-25.md           # 每日需求、派单与交付记录
│   └── <交付物文件>                 # 子智能体产出的报告、文档等
├── 对话记忆/                        # 上下文达阈值时自动归档的历史摘要
└── 收件箱/
    └── YYYY-MM-DD/                 # 消息渠道收到的图片、语音、文档归档
```

- **本机密钥存储**：所有 API Key 与配置仅保存在 `~/Library/Application Support/玄枢 SuperAgent/xuanshu.json`。
- **只读文件安全屏蔽**：主对话内置的 `list_dir` / `read_file` / `find_files` 严格只读，且自动屏蔽 `.env`、私钥、凭证等敏感文件。
- **1M 上下文自动压缩**：输入框旁的圆环实时展示 Token 占用，达到阈值（默认 `90%`）自动压缩早期对话，也可点击随时手动压缩。

<br />

## 🚀 快速开始

### 环境要求

- **系统**：macOS（Apple Silicon `arm64` 优先）
- **运行时**：Node.js 20+
- **原生构建依赖**：Xcode Command Line Tools（用于编译 `native/xs-hand.swift`，执行 `xcode-select --install` 即可）

### 安装与运行

```bash
# 1. 克隆仓库
git clone https://github.com/liuyingduo/SuperAgent.git
cd SuperAgent

# 2. 安装依赖
npm install

# 3. 编译原生 Swift 操控组件（Sky 模式与 PDF/视频处理依赖）
npm run build:hand

# 4. 启动桌面开发版（支持热更新）
npm run dev
```

### 其他常用命令

| 命令 | 说明 |
| :--- | :--- |
| `npm run dev` | 启动 Electron 开发版（热更新） |
| `npm run build:hand` | 编译 `native/xs-hand.swift` 到 `resources/bin/xs-hand` |
| `npm run dist:mac` | 编译原生组件并打包 macOS `arm64` `.dmg` / `.zip` 至 `dist/` |
| `npm run typecheck` | 运行 TypeScript 全量类型检查 |
| `npx vite --config vite.preview.config.ts` | 仅在浏览器中预览界面（内置演示数据，无需配置 Key） |

<details>
<summary><b>⚙️ 首次运行配置与权限指引（点击展开）</b></summary>

1. **填写 API Key**：启动应用后按 <kbd>⌘</kbd> + <kbd>,</kbd> 打开设置，填入 **DeepSeek API Key**（必需）与 **阿里云百炼 API Key**（语音交互、图片识别与 Sky 模式需要）。
2. **麦克风权限**：首次开启语音对话或 Sky 模式时，在系统弹窗中允许玄枢访问麦克风。
3. **Sky 模式系统权限**：如需语音操控桌面，在「系统设置 › 隐私与安全性」中为玄枢开启：
   - **辅助功能**（必需：读取界面控件并模拟点击与输入）
   - **录屏与系统录音**（可选：开启后支持视觉看图定位画布/图片与全模态推帧）

</details>

<br />

## 📁 项目结构

```text
SuperAgent/
├── native/
│   └── xs-hand.swift               # macOS 原生操控、PDF 渲染与视频抽帧可执行源码
├── src/
│   ├── main/                       # Electron 主进程
│   │   ├── index.ts                # 应用入口、窗口、IPC 与全局快捷键
│   │   ├── orchestrator.ts         # 主/子智能体调度中心与工具集
│   │   ├── llm.ts                  # DeepSeek 流式对话与工具调用
│   │   ├── voice.ts                # 阿里云百炼 ASR / 流式 TTS / Opus 语音
│   │   ├── vision.ts               # 多模态视觉看图（Sky 定位 & IM 图片/视频）
│   │   ├── coders.ts               # Claude Code / Codex / OpenCode / Antigravity 集成
│   │   ├── context.ts              # 1M 上下文计量与自动摘要压缩
│   │   ├── journal.ts              # 项目概况与按日工作日志记忆
│   │   ├── reminders.ts            # 定时提醒与周期自动任务引擎
│   │   ├── fstools.ts              # 本地只读文件工具与敏感信息防护
│   │   ├── store.ts                # 本地 JSON 持久化与状态广播
│   │   ├── sky/                    # Sky 模式（实时全双工 WebSocket + xs-hand 桥接）
│   │   └── gateway/                # 微信 / 飞书 / 钉钉 / 企业微信消息网关与媒体管道
│   ├── preload/                    # 安全上下文桥接层
│   ├── renderer/                   # React 19 前端界面
│   │   ├── src/components/         # Orb（光球）、Constellation（浑天仪）、看板与设置
│   │   ├── src/voice/              # 浏览器端 VAD 录音与分句流式朗读
│   │   └── src/overlay/            # Sky 模式全屏透明刘海浮层与实时音频
│   └── shared/
│       ├── types.ts                # 主/渲染进程共享类型定义
│       └── palette.ts              # 中国传统色体系
├── build/                          # 应用图标、macOS Entitlements 与签名脚本
├── electron.vite.config.ts         # Electron-Vite 构建配置
└── electron-builder.yml            # macOS 打包配置
```

<br />

## 🎨 东方色彩美学

玄枢界面以纯黑玄墨（`#050505` / `#0B0B0C` / `#141416`）为底，取十种微调明度的**中国传统色**标识不同项目、子智能体与 Sky 运行态，使暗色空间依旧温润通透：

<div align="center">

<p>
  <img src="https://img.shields.io/badge/翡翠-%233DE1AD-3DE1AD?style=flat-square&labelColor=0B0B0C" alt="翡翠" />
  <img src="https://img.shields.io/badge/琥珀-%23D98A3D-D98A3D?style=flat-square&labelColor=0B0B0C" alt="琥珀" />
  <img src="https://img.shields.io/badge/木兰-%23D9A6C8-D9A6C8?style=flat-square&labelColor=0B0B0C" alt="木兰" />
  <img src="https://img.shields.io/badge/东方既白-%238BA3C7-8BA3C7?style=flat-square&labelColor=0B0B0C" alt="东方既白" />
  <img src="https://img.shields.io/badge/天水碧-%235AA4AE-5AA4AE?style=flat-square&labelColor=0B0B0C" alt="天水碧" />
</p>
<p>
  <img src="https://img.shields.io/badge/海棠红-%23DB5A6B-DB5A6B?style=flat-square&labelColor=0B0B0C" alt="海棠红" />
  <img src="https://img.shields.io/badge/藤黄-%23FFB61E-FFB61E?style=flat-square&labelColor=0B0B0C" alt="藤黄" />
  <img src="https://img.shields.io/badge/丁香-%23CCA4E3-CCA4E3?style=flat-square&labelColor=0B0B0C" alt="丁香" />
  <img src="https://img.shields.io/badge/群青-%234C8DAE-4C8DAE?style=flat-square&labelColor=0B0B0C" alt="群青" />
  <img src="https://img.shields.io/badge/竹青-%238FAE73-8FAE73?style=flat-square&labelColor=0B0B0C" alt="竹青" />
</p>

</div>

---

<div align="center">

<sub><strong>玄枢 · SuperAgent</strong> — 以声启枢，万务自成</sub>
<br /><br />
<a href="#top">⬆ 回到顶部</a>

</div>
