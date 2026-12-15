# Tyren 项目架构地图

本文按当前仓库代码梳理项目，不描述未发现的后端服务或数据库。文件路径相对于仓库根目录。

## 项目概况

- **应用框架：** Next.js App Router；聊天 UI 使用 React 客户端组件和 Hooks。
- **服务端：** `app/api/` 中的 Route Handlers；聊天路由声明 Node.js runtime，使用 `@google/genai` 调用 Gemini。
- **持久化：** 聊天记录保存在浏览器 IndexedDB；不是服务端数据库。
- **离线支持：** `public/sw.js` 实现 PWA 请求缓存策略，由根布局注册。
- **运行基线：** `package.json` 要求 Node.js `>=22`；锁文件当前包含 Next.js `16.4.6`、React `19.3.1`、`@google/genai` `3.9.0`。以当前 lockfile 为版本事实来源。
- **工程检查：** 当前提供 `npm run lint`、`npm run build`；仓库未发现测试套件或 CI workflow。该项目状态来自静态检查，不代表运行结果。

## 目录职责

| 路径 | 职责 |
| --- | --- |
| `app/page.tsx` | 登录状态检查、登录提交、认证后加载聊天界面 |
| `app/layout.tsx` | 根布局、全局样式和主题设置；在非 localhost 环境注册 Service Worker |
| `app/api/auth/route.ts` | 校验访问密码、进程内登录失败计数并签发 Token |
| `app/api/auth/verify/route.ts` | 验证 Bearer Token |
| `app/api/chat/route.ts` | 校验聊天请求、构造 Gemini 输入并返回 SSE 流 |
| `components/ChatInterface.tsx` | 组合输入框、消息列表和聊天 Hooks；保存联网/思考模式偏好 |
| `components/InputArea.tsx` | 文本输入、图片选择/压缩、发送或停止操作 |
| `components/MessageList.tsx` | 对话消息、Markdown、代码、思考内容、来源和重新生成操作 |
| `hooks/useChatStream.ts` | `/api/chat` 请求、SSE 解析、消息增量更新、取消与重新生成 |
| `hooks/useChatHistory.ts` | 异步加载、比较、节流保存和清除聊天历史 |
| `lib/types.ts` | 消息、请求、Gemini 输入片段和 SSE 事件的 TypeScript 类型 |
| `lib/auth.ts` | 浏览器 Token 的 session/local storage 读取、写入和清除 |
| `lib/server-auth.ts` | Token HMAC 签发/验证、密码比较、Bearer 解析 |
| `lib/storage.ts` | IndexedDB 包装、消息形状筛选、旧 localStorage 数据迁移 |
| `public/sw.js` | 预缓存、运行期缓存、旧缓存清理和离线回退 |
| `public/manifest.json`、`public/icon-*` | PWA manifest 与图标 |
| `docs/ai-engineering/` | 架构、契约、持久化和回归边界文档 |

## 主要调用链

### 登录与令牌

1. `app/page.tsx` 从 `lib/auth.ts` 读取浏览器 Token。
2. 若已有 Token，页面 POST `/api/auth/verify`，以 `Authorization: Bearer …` 验证；否则提交密码到 `/api/auth`。
3. `/api/auth` 使用 `lib/server-auth.ts` 校验 `WEB_ACCESS_PASSWORD` 并签发 Token；页面把 Token 写入 sessionStorage 或 localStorage。
4. 登录成功后页面加载 `components/ChatInterface.tsx`。聊天 Hook 后续也从 `lib/auth.ts` 取 Token。

### 聊天与流式响应

1. `ChatInterface` 把输入和模式控制连接到 `InputArea`、`MessageList`、`useChatStream` 与 `useChatHistory`。
2. `InputArea` 返回文本及压缩后的图片；`useChatStream` 创建乐观消息，向 `/api/chat` 发送 JSON 和 Bearer Token。
3. `app/api/chat/route.ts` 验证 Token、解析/校验消息、选用模型和工具，调用 Gemini 流式接口。
4. 服务端把正文、思考内容、搜索 grounding 或错误编码为 SSE；Hook 解析并更新共享的 `Message[]`；`MessageList` 渲染消息，`useChatHistory` 将其保存到 IndexedDB。

### 历史与离线资源

- `useChatHistory` 调用 `lib/storage.ts`，IndexedDB 当前只保存一个 `current_session` 数组；首次读取时尝试迁移 `tyren_chat_history` 旧 localStorage 数据。
- `app/layout.tsx` 注册 `/sw.js`。Service Worker 对 `/api/` 请求直接走网络，对 Next 静态哈希资源使用 Cache-First，对导航使用 Network-First，对其他 GET 资源使用 Stale-While-Revalidate。

## 阅读顺序

跨层修改先读 `MODULE_DEPENDENCIES.md`，变更请求/事件时读 `API_CONTRACTS.md`，变更消息或存储时读 `DATABASE_MAP.md`，提交代码前按 `REGRESSION_MATRIX.md` 检查相关边界。
