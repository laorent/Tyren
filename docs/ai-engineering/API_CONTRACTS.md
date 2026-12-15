# API 与 SSE 契约

本文记录当前 Route Handlers 与客户端的实际接口。TypeScript 类型仅提供编译期约束；服务端运行时校验以 `app/api/*/route.ts` 中实现为准。

## 认证接口

### `POST /api/auth`

- 请求 JSON：`{ "password": string }`。
- 成功：HTTP 200，JSON `{ "token": string }`。
- 错误：HTTP 400（无效 JSON 或缺少/空密码）、401（密码无效）、429（登录失败次数超限，并带 `Retry-After`）、500（服务端未配置或内部错误）。
- `app/page.tsx` 从响应读取 `token`，再交给 `lib/auth.ts` 按“记住登录”选择 localStorage 或 sessionStorage。

### `POST /api/auth/verify`

- 请求头：`Authorization: Bearer <token>`；请求不依赖 JSON body。
- 成功：HTTP 200，JSON `{ "valid": true }`。
- 缺失或无效 Token：HTTP 401，JSON `{ "error": "Unauthorized" }` 或 `{ "error": "Invalid token" }`。
- Token 是 `timestamp.signature` 格式的 HMAC-SHA256 签名值；默认有效期 24 小时，可由 `AUTH_TOKEN_TTL_HOURS` 配置。服务端以当前 `WEB_ACCESS_PASSWORD` 验证签名。

## `POST /api/chat`

### 请求

- 请求头：`Content-Type: application/json`、`Authorization: Bearer <token>`。
- JSON 形状：

```ts
{
  messages: Array<{
    role: string;       // 服务端仅接受 "user" 或 "assistant"
    content: string;
    images?: string[];  // data URL
  }>;
  searchEnabled: boolean;
  thinkingEnabled: boolean;
}
```

- 当前客户端发送最近最多 12 条消息，并在整个请求中最多保留 5 张图片。服务端允许最多 20 条消息、每条内容最多 50,000 字符、每条最多 5 张图片且每请求最多 5 张。
- 当前服务端运行时校验 `messages`、角色、文本、图片数组、data URL MIME、单图及总图片字节；TypeScript 声明中的 `searchEnabled` 和 `thinkingEnabled` 未在 `validateRequest` 中作显式布尔类型校验。客户端当前发送布尔值，新增调用方时须注意。
- 客户端上传入口允许原始文件最大 10 MiB、每条最多 5 张，随后将图片缩放至最长边 1200 并输出 JPEG/WebP。服务端检查的是压缩后 data URL 解码字节：单图最多 4 MiB、请求总量最多 12 MiB；服务端 MIME 解析器接受 PNG、JPEG/JPG、WebP、GIF。
- 服务端还将 API Key 从 `GEMINI_API_KEY` 读取；普通/思考模型分别可由 `GEMINI_MODEL` / `GEMINI_THINKING_MODEL` 覆盖默认值。

### HTTP 错误与流响应

- 缺失/无效 Bearer Token：HTTP 401，纯文本 `Unauthorized`。客户端根据此响应文本清理失效登录态；不要只改服务端格式。
- JSON 解析、请求字段校验等流启动前错误以非 2xx HTTP 状态和 JSON `{ "error": string }` 返回。
- 成功路径响应头为 `Content-Type: text/event-stream`、`Cache-Control: no-cache`、`Connection: keep-alive`。聊天流创建为 Node.js Route Handler；当前代码配置 120 秒最大执行时间。
- Gemini 流处理期间出现的错误会写入 SSE `error` 数据并关闭流；由于此时 HTTP 流已开始，错误通过数据帧表达，而非改写初始 HTTP 状态。

## SSE 帧格式

每个事件使用 `data: <JSON>\n\n`。当前服务端可发出：

| 数据对象 | 含义 | 客户端处理 |
| --- | --- | --- |
| `{ "content": string }` | 助手正文增量 | 累积正文并刷新助手消息 |
| `{ "thought": string }` | 思考内容增量 | 累积思考内容并刷新消息 |
| `{ "grounding": GroundingMetadata }` | Google Search grounding 元数据 | 更新当前助手消息来源 |
| `{ "error": string }` | 流内错误的人类可读信息 | 客户端抛出并显示错误，同时按现有逻辑保留已累积文本 |
| `[DONE]` | 字符串结束哨兵，不是 JSON 对象 | 当前客户端忽略该帧；服务端随后关闭流，Reader 的 `done` 标记表示结束 |

`lib/types.ts` 的 `SSEEvent` union 只覆盖四种 JSON 对象，不包含字符串 `[DONE]`。解析器必须保留跨网络 chunk 的行缓冲能力；不能假定一次 `reader.read()` 对应一个完整事件。

## 中止和兼容要求

- 浏览器向 `/api/chat` 请求传递 `AbortSignal`；服务端将请求取消传播到 Gemini，并在取消后结束流处理。
- 新增事件字段或终止方式时，同步修改 `lib/types.ts`、服务端发帧、客户端解析与消息展示，并更新回归矩阵。
- 若改变 401 body、JSON 错误格式或 SSE 错误表达，检查 `useChatStream.ts` 中的会话重置、状态映射和局部回复保留行为。
