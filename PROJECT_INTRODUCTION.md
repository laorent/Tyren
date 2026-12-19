# Tyren｜让一个问题，走完整条回答之路

> 输入从浏览器出发，经过 Tyren 的流式接口抵达 Gemini；答案一段段回来，历史留在当前浏览器。

Tyren 是一个可以自行部署的 AI 对话应用。它把模型选择、联网搜索、图片输入和聊天界面放在一条清楚的链路里，让你能按自己的部署环境配置入口与模型。

## 一次对话的路线

```mermaid
flowchart LR
    Person[你提出问题] --> Browser[Tyren 聊天界面]
    Browser --> Route[Next.js Chat Route]
    Route --> Gemini[Google Gemini]
    Gemini --> Stream[SSE 分段返回]
    Stream --> Browser
    Browser --> History[(本机浏览器 IndexedDB)]
```

提问会发送到 Tyren 的服务端接口，再由服务端请求 Gemini。模型生成时，回答通过 SSE 流回到页面；聊天历史保存在浏览器 IndexedDB。项目没有服务端聊天数据库，也没有跨设备云端同步。

## 三种对话节奏

### 直接回答

普通对话使用 `GEMINI_MODEL`。回复按生成进度逐段显示，长回答不用等到模型全部完成才出现。

### 展开思路

开启思考模式后，Tyren 使用 `GEMINI_THINKING_MODEL`，并显示模型返回的思考内容。推理等级可通过 `GEMINI_THINKING_LEVEL` 调整。

### 带着搜索回答

开启联网搜索后，Tyren 会启用 Google Search grounding，并在回答中展示模型返回的来源和搜索词。若思考模式关闭，搜索请求使用 `GEMINI_SEARCH_MODEL`；未单独配置时回退到 `GEMINI_MODEL`。思考模式与搜索同时开启时，思考模型优先，搜索工具仍保持开启。

## 不只接收纯文本

- **图片**：每条消息最多 5 张。浏览器会缩放和压缩图片，再由服务端校验压缩后的内容。
- **代码**：Markdown 代码块支持语法高亮、复制和下载。
- **公式与表格**：支持 KaTeX 数学公式和 GFM 表格。
- **未完成的回答**：停止或流中断时，页面保留已经收到的内容；正常结束由 `[DONE]` 标记确认。

## 数据放在哪里

聊天历史保存在当前浏览器的 IndexedDB 中。刷新后可以继续查看当前会话，但清除浏览器站点数据会影响本机历史。生成回答时，提问内容和所选图片会经过 Tyren 服务端发送给 Gemini；开启搜索时，请求还会使用 Google Search 工具。

访问入口由部署环境中的 `WEB_ACCESS_PASSWORD` 保护。Gemini API Key 配置在服务端环境变量中，不需要放进浏览器代码。

## 为浏览器准备的体验

Tyren 支持亮色与暗色主题，也可以作为 PWA 安装。Service Worker 会缓存页面外壳和静态资源，并为导航提供离线回退；登录、发送消息和模型生成仍需要网络。

## 技术一览

| 部分 | 技术 | 负责的事 |
| --- | --- | --- |
| 页面与交互 | Next.js App Router、React、TypeScript | 登录、聊天输入、消息展示和设置 |
| 流式对话 | Next.js Route Handler、SSE、Google GenAI SDK | 请求校验、模型调用、增量响应和取消 |
| 本地历史 | IndexedDB | 保存当前浏览器中的聊天消息 |
| 安装与缓存 | Web App Manifest、Service Worker | PWA 安装和静态资源缓存 |

## 开始使用

需要 Node.js 22 或更新版本、npm 和 Gemini API Key。先按 [README 的本地运行指南](README.md#本地运行) 配置 `.env.local`，再启动开发服务器：

```bash
npm ci
npm run dev
```

需要部署时，可将仓库导入 Vercel，并在项目环境变量中设置 `GEMINI_API_KEY` 与 `WEB_ACCESS_PASSWORD`。完整变量说明、模型选择顺序和部署步骤见 [README](README.md)。

---

**Tyren 的取向很简单：回答可以来自模型，控制权和本地历史仍放在使用者手边。**
