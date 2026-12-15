# 模块依赖关系

本图表示当前代码的主要调用与共享契约，不是部署拓扑图。

```mermaid
flowchart TD
    Page[app/page.tsx] --> AuthClient[lib/auth.ts]
    Page --> ChatUI[components/ChatInterface.tsx]
    Page --> AuthAPI[app/api/auth]
    VerifyAPI[app/api/auth/verify] --> ServerAuth[lib/server-auth.ts]
    AuthAPI --> ServerAuth
    ChatUI --> Input[components/InputArea.tsx]
    ChatUI --> StreamHook[hooks/useChatStream.ts]
    ChatUI --> HistoryHook[hooks/useChatHistory.ts]
    ChatUI --> MessageList[components/MessageList.tsx]
    StreamHook --> AuthClient
    StreamHook --> ChatAPI[app/api/chat/route.ts]
    ChatAPI --> ServerAuth
    ChatAPI --> Gemini[Google GenAI SDK]
    ChatAPI --> Types[lib/types.ts]
    StreamHook --> Types
    HistoryHook --> Types
    MessageList --> Types
    HistoryHook --> Storage[lib/storage.ts]
    Storage --> IDB[(Browser IndexedDB)]
    Layout[app/layout.tsx] --> SW[public/sw.js]
    SW --> Cache[(Browser Cache Storage)]
```

## 关键契约边

| 提供方 → 消费方 | 共享内容 | 变更时联动检查 |
| --- | --- | --- |
| `app/api/chat/route.ts` → `hooks/useChatStream.ts` | POST 请求体、HTTP 错误、SSE 帧及终止方式 | `API_CONTRACTS.md`、`lib/types.ts`、Hook 解析与错误分支 |
| `lib/types.ts` → 流处理、UI、持久化 | `Message`、`ChatRequestBody`、`SSEEvent` | `lib/storage.ts` 验证、`useChatHistory.ts` 比较、API 映射、MessageList 渲染 |
| `app/api/auth*` → `lib/server-auth.ts` → 浏览器调用方 | 密码请求、Bearer 格式、Token 格式/TTL、状态码和响应体 | 登录页、`lib/auth.ts`、`useChatStream.ts` 未授权处理 |
| `InputArea.tsx` → `useChatStream.ts` → `chat/route.ts` | 图片 data URL、压缩、数量与字节上限 | 客户端文件过滤/压缩、历史图片选择、服务端 base64 解码和校验 |
| `ChatInterface.tsx` ↔ `useChatStream.ts` ↔ `useChatHistory.ts` | 同一个消息数组、流状态、异步历史加载和保存 | 加载完成标记、发送锁、取消、重新生成、清空、延迟保存 |
| `app/layout.tsx` → `public/sw.js` → Cache Storage | 注册条件、预缓存资源、缓存名与版本、请求策略 | 更新缓存键/资源清单、旧缓存清理、离线行为 |

## 高耦合边界与注意事项

- **SSE 不是单文件功能。** 服务端当前以 `data: JSON` 发出 `content`、`thought`、`grounding`、`error`，并以 `[DONE]` 字符串结束；客户端按换行缓冲解析。修改格式必须同步 Hook 与类型定义。
- **Message 同时是 UI 模型和存储值。** 当前 `lib/storage.ts` 直接持久化 `Message[]`。类型扩展还须同步验证和 `areMessagesEqual`，否则历史可能筛掉记录或变更检测可能漏掉更新。
- **认证错误文本存在耦合。** `/api/chat` 无效/缺失凭证时返回纯文本 `Unauthorized`；客户端对这个精确文本执行会话重置。更改响应格式时同步客户端分支。
- **图片门槛分布在三层。** 客户端原图上传过滤与压缩、请求中图片筛选、服务端数据 URL/MIME/字节验证分别执行；不要把客户端校验当作服务端安全边界。
- **历史状态存在时序耦合。** `useChatHistory` 返回 `isHistoryLoaded` 并支持 `isStreaming` 选项；`ChatInterface` 将加载标记作为独立 `canSend` 传给 `InputArea`。加载完成前，发送处理器会保留草稿并提前返回，发送按钮禁用；`disabled` 仍只控制流式生成时的输入禁用和停止按钮。回归时检查延迟历史读取期间不能发送，加载完成后可以发送。
- **Service Worker 有独立缓存生命周期。** 当前缓存版本常量位于 `public/sw.js`；修改资源或策略时必须检查激活阶段删除旧缓存的过滤逻辑。

## 修改边界

尽量将变更限制在所属层；跨边界时同时更新调用方和对应契约文档。对持久化和协议变更，优先设计兼容/迁移路径并按回归矩阵验证，不要只更新类型或单端实现。
