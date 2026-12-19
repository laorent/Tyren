<div align="center">
  <img src="public/icon-512.svg" alt="Tyren logo" width="104" />
  <h1>Tyren</h1>
  <p>一个可以自行部署的 Gemini AI 对话应用</p>
  <p>
    <img src="https://img.shields.io/badge/Next.js-16-black?logo=next.js" alt="Next.js 16" />
    <img src="https://img.shields.io/badge/React-19-149eca?logo=react" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs" alt="Node.js 22 or newer" />
  </p>
</div>

Tyren 使用 Next.js App Router 和 Google Gemini API，提供流式对话、思考模式、Google Search grounding、图片输入和可安装的 PWA 界面。聊天记录保存在当前浏览器的 IndexedDB 中，不需要单独部署数据库。

## 功能

| 功能 | 说明 |
| --- | --- |
| 流式对话 | 实时显示 Gemini 回复；支持停止生成、重新生成，并在流中断时保留已收到的部分回复。 |
| 思考模式 | 可切换思考模式，显示模型返回的思考内容；模型和推理等级可通过环境变量配置。 |
| 联网搜索 | 可为请求开启 Google Search grounding，并在回答中展示来源和相关搜索词。 |
| 图片输入 | 每条消息最多添加 5 张图片；浏览器会缩放并压缩图片后再发送。 |
| 内容渲染 | 支持 Markdown、GFM 表格、数学公式、代码语法高亮，以及代码复制和下载。 |
| 本地历史 | 在浏览器 IndexedDB 保存当前会话，刷新页面后可继续查看。 |
| PWA 与主题 | 支持安装到设备、亮色/暗色主题和基础离线页面回退。聊天 API 本身仍需网络连接。 |

## 工作方式

```mermaid
flowchart LR
    User[浏览器用户] --> UI[Next.js / React 聊天界面]
    UI --> Hooks[流处理与历史 Hooks]
    Hooks --> API[Next.js Route Handlers]
    API --> Gemini[Google Gemini API]
    Hooks --> IDB[(浏览器 IndexedDB)]
    SW[Service Worker] --> Cache[(浏览器缓存)]
    UI -. 注册 .-> SW
```

登录、聊天和 Gemini 调用由 Next.js Route Handlers 处理。聊天内容会发送到部署此应用的服务端，再由服务端请求 Gemini；聊天历史则保存在用户浏览器中。项目没有服务端聊天数据库或多设备云端同步。

## 本地运行

### 环境要求

- Node.js 22 或更新版本
- npm
- Google Gemini API Key

### 安装

```bash
git clone https://github.com/laorent/Tyren.git
cd Tyren
npm ci
```

复制环境变量模板。PowerShell：

```powershell
Copy-Item .env.example .env.local
```

macOS / Linux：

```bash
cp .env.example .env.local
```

编辑 `.env.local`，至少填写 `GEMINI_API_KEY` 和 `WEB_ACCESS_PASSWORD`，然后启动：

```bash
npm run dev
```

打开 [http://localhost:3000](http://localhost:3000)。

## 环境变量

| 变量 | 必填 | 默认值 | 用途 |
| --- | :---: | --- | --- |
| `GEMINI_API_KEY` | 是 | — | 服务端调用 Gemini 所需的 API Key。 |
| `WEB_ACCESS_PASSWORD` | 是 | — | 访问 Tyren 登录页面时使用的密码。 |
| `AUTH_TOKEN_TTL_HOURS` | 否 | `24` | 登录 Token 的有效时长，单位为小时。 |
| `GEMINI_MODEL` | 否 | `gemini-2.5-flash` | 普通对话使用的模型。 |
| `GEMINI_SEARCH_MODEL` | 否 | 与 `GEMINI_MODEL` 相同 | 开启联网搜索时使用的模型；可单独设置。 |
| `GEMINI_THINKING_MODEL` | 否 | `gemini-3.7-flash` | 思考模式使用的模型。 |
| `GEMINI_THINKING_LEVEL` | 否 | `high` | 思考模式等级，可设为 `low`、`medium` 或 `high`。 |

模型选择顺序：开启思考模式时使用 `GEMINI_THINKING_MODEL`；否则，开启联网搜索时使用 `GEMINI_SEARCH_MODEL`，未设置则回退到 `GEMINI_MODEL`；两种模式都关闭时使用 `GEMINI_MODEL`。思考模式和联网搜索同时开启时，思考模型优先，搜索功能仍会启用。

请勿将真实 Key 或密码提交到 Git。`.env*` 文件已由 `.gitignore` 忽略，`.env.example` 仅包含占位值。

## 部署到 Vercel

1. 将仓库导入 Vercel。
2. 在项目的 **Settings → Environment Variables** 中配置 `GEMINI_API_KEY` 与 `WEB_ACCESS_PASSWORD`，并按需配置模型和 Token 有效期。
3. 部署项目并访问分配的域名。

聊天 Route Handler 使用 Node.js Runtime，并声明最长执行时间为 120 秒。Service Worker 会在非 localhost 主机注册；它不会缓存 `/api/` 请求。部署后若模型返回 429 或 503，请检查 Gemini 配额、模型可用性和 Vercel 函数日志。

## 图片限制

- 每条消息最多 5 张图片。
- 浏览器端原始图片上限为每张 10 MiB；图片会缩放到最长边不超过 1200 像素，并转换为 JPEG 或 WebP。
- 服务端仍会校验压缩后的图片数据：单张最多 4 MiB，每个请求图片总量最多 12 MiB。

客户端压缩便于减少请求体积；服务端校验才是最终限制。

## 常用命令

```bash
npm run dev    # 本地开发
npm run lint   # ESLint 检查
npm run build  # 生产构建
npm start      # 启动生产构建
```

## 项目结构

```text
app/                 页面、根布局和 API Route Handlers
components/          聊天、消息、输入和主题组件
hooks/               流式响应与聊天历史状态
lib/                 类型、认证和 IndexedDB 存储
public/              PWA 图标、manifest 和 Service Worker
```

## PWA 与离线行为

在支持 PWA 的浏览器中，可以通过浏览器菜单将 Tyren 安装到设备。Service Worker 会缓存应用外壳和静态资源，并为导航请求提供离线回退；发送消息、登录和模型生成仍需要网络连接。
