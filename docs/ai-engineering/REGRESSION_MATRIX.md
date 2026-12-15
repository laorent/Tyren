# 跨模块回归矩阵

本矩阵把跨层边界转成可执行的检查场景。当前有一项 Node 内置测试运行器与 TypeScript AST 结构测试：`tests/verification/history-load-guard.test.mjs`；仓库没有专用 test 脚本或 React runtime harness。该结构测试不能验证 React 与延迟 IndexedDB 读取期间的运行时交互。历史加载前的发送门禁已接入，延迟读取期间的交互仍需按本矩阵验证；下列场景是回归检查基线，不表示运行时检查已通过。

| 变更领域 | 关键场景 | 预期检查点 | 受影响模块 |
| --- | --- | --- | --- |
| SSE 正常流 | 正文分多 chunk 到达；chunk 边界落在 JSON 或换行中间 | 所有 `content` 增量按序拼接，无丢字/重复；结束哨兵与 Reader 完成行为一致 | `app/api/chat/route.ts`、`hooks/useChatStream.ts`、`lib/types.ts` |
| SSE 附加事件 | 开启思考与搜索，收到 `thought`、`grounding` | 思考和来源进入对应助手消息并能渲染；更新消息类型时持久化可保留 | `route.ts`、`useChatStream.ts`、`MessageList.tsx`、`storage.ts` |
| SSE 错误与取消 | 首个 token 前错误、已输出部分文本后错误、用户停止/关闭连接 | 前置错误保持 HTTP JSON 契约；流内错误保持 SSE 契约；停止后停止上游生成并保留已收到内容 | `route.ts`、`useChatStream.ts`、错误提示组件 |
| 登录成功/失败 | 密码正确、错误、缺失；限流后重试 | `/api/auth` 状态/JSON 与页面处理一致，成功 Token 按持久化选择写入 | `app/page.tsx`、`app/api/auth/route.ts`、`lib/auth.ts`、`server-auth.ts` |
| Token 校验 | 有效、过期、篡改、缺失 Token；聊天请求遇到 401 | verify 与 chat 均以 Bearer 头校验；精确 `Unauthorized` 分支仍会清理浏览器会话 | `/api/auth/verify`、`/api/chat`、`lib/server-auth.ts`、`lib/auth.ts`、`useChatStream.ts` |
| 图片限制 | 5 张上限、原始文件 10 MiB、压缩输出 MIME、单图/总字节边界 | UI 提示、请求保留筛选、服务端 MIME 解码/4 MiB 单图/12 MiB 总量限制一致；超限请求在服务端被拒绝 | `InputArea.tsx`、`useChatStream.ts`、`app/api/chat/route.ts` |
| 历史首次载入 | IndexedDB 延迟读取期间尝试发送；读取完成后发送 | 加载完成前发送按钮禁用，直接触发发送处理器也会提前返回且保留草稿；加载完成后发送正常，旧历史不会被新消息的空快照覆盖 | `ChatInterface.tsx`、`InputArea.tsx`、`useChatHistory.ts`、`lib/storage.ts` |
| 消息发送重入 | 慢速生成中重复发送；停止后立即发送或重新生成 | 锁、loading UI、输入草稿清理和 AbortSignal 状态一致；被拒绝的发送不能静默清空草稿 | `InputArea.tsx`、`ChatInterface.tsx`、`useChatStream.ts` |
| IndexedDB 持久化 | 保存/刷新恢复正文、thought、图片和 grounding；字段升级；旧 localStorage 迁移 | 新旧结构符合 `Message` 校验；相等比较能发现字段更新；DB 版本升级有迁移路径 | `lib/types.ts`、`lib/storage.ts`、`useChatHistory.ts`、`MessageList.tsx` |
| 保存时序 | 流式更新 debounce、流结束 flush、pagehide/unmount、清除与未完成保存交错 | 最终状态被保存，清除不会被过期定时保存复活；检查当前 Hook 调用是否传递 `isStreaming` | `ChatInterface.tsx`、`useChatHistory.ts`、`lib/storage.ts` |
| PWA 资源 | 更新预缓存图标/manifest、缓存策略或资源路径；已有旧缓存 | 新资源可安装并加载；缓存版本变更后旧缓存清理正确；API 不被缓存；导航离线回退仍符合预期 | `app/layout.tsx`、`public/sw.js`、`public/manifest.json`、`public/icon-*` |
| 工程门禁 | 跨层修改提交前 | 按授权运行 `npm run lint` 与 `npm run build`；存在 AST 结构测试但没有专用 test 脚本或 React runtime harness，不能据此认定运行时回归已覆盖 | `package.json`、`tests/verification/history-load-guard.test.mjs`、相关变更模块 |

## 已知静态风险与修复后检查点

- 首次历史加载期间的发送保护已接入：`ChatInterface` 将 `isHistoryLoaded` 传为独立 `canSend`，`InputArea` 在处理器内拦截并禁用发送按钮。仍需按上表检查延迟 IndexedDB 读取、草稿保留和加载完成后的发送行为；该描述是代码状态，不代表运行测试结果。
- `useChatHistory` 支持流状态参数，但当前界面调用未传；流结束的专门 flush 分支因此需要检查。
- `stopGeneration` 先关闭 loading UI，发送重入标记在流处理结束时才释放；停止后立即发送是需要验证的窄竞态。
- IndexedDB 只使用 `current_session` 一个记录键；多标签页同时写入可能发生覆盖，当前没有跨标签页同步机制。

## 执行约定

按改动范围选择矩阵行，不要求每次修改都跑全部场景。若检查失败，报告复现步骤、影响模块和是否已有自动化覆盖；新增自动化测试时再更新对应测试路径和本矩阵。
