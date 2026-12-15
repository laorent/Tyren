# IndexedDB 与消息持久化结构

Tyren 没有服务端聊天数据库。对话持久化由浏览器 IndexedDB 完成，封装在 `lib/storage.ts`，由 `hooks/useChatHistory.ts` 调用。

## 当前 IndexedDB 布局

| 项目 | 当前值 | 定义位置 |
| --- | --- | --- |
| 数据库名 | `tyren_db` | `lib/storage.ts` |
| 数据库版本 | `1` | `lib/storage.ts` |
| Object Store | `chat_history` | `onupgradeneeded` 创建，无 keyPath |
| 当前记录 key | `current_session` | `HISTORY_KEY` |
| 记录值 | `Message[]` 整体数组 | `saveChatHistory` 使用 `store.put(messages, HISTORY_KEY)` |
| 旧 localStorage key | `tyren_chat_history` | 仅用于迁移/清理 |

这是一份单会话快照，不是按 conversation id 分组的数据库，也没有服务端同步或跨标签页协调层。

## 持久化的 Message 形状

`lib/types.ts` 的 `Message` 字段如下：

| 字段 | 类型 | 持久化校验 |
| --- | --- | --- |
| `id` | `string` | 必须是字符串 |
| `role` | `'user' \| 'assistant'` | 必须匹配其中之一 |
| `content` | `string` | 必须是字符串 |
| `timestamp` | `number` | 必须是有限数值 |
| `thought` | `string?` | 缺省或字符串 |
| `images` | `string[]?` | 缺省或全部为字符串 |
| `grounding` | `GroundingMetadata?` | 缺省或非 null 对象；目前不深入验证嵌套字段 |

`GroundingMetadata` 当前可包含 `groundingChunks`（其中 `web.title`、`web.uri` 为可选字段）、`webSearchQueries` 和 `searchEntryPoint` 的可选渲染内容。图片字符串是 data URL；完整接口字段见 `lib/types.ts`，不要在迁移代码中臆造其他字段。

## 读写与迁移行为

- `loadChatHistory()` 从 `chat_history/current_session` 读取数组，并过滤不符合 `isValidMessage` 的元素。
- IndexedDB 无有效记录时，读取旧 localStorage key，解析数组并过滤消息，然后尽力写入 IndexedDB。IndexedDB 读取失败时也尝试从 localStorage 迁移。
- `saveChatHistory()` 写入完整消息数组；`clearChatHistory()` 删除当前 key 并清理旧 key。
- `useChatHistory()` 初始 `messages` 为空，异步读取后设置 `isHistoryLoaded`；保存前会等待这个状态，并使用 debounce、页面隐藏/卸载 flush。
- 当前 `useChatHistory` 支持 `isStreaming` 选项，用于区分流式更新保存和流结束 flush；当前 `ChatInterface` 调用未传入该选项。`ChatInterface` 消费 `isHistoryLoaded` 并通过独立 `canSend` 阻止历史加载完成前发送；此时 `InputArea` 保留草稿、发送按钮禁用，`disabled` 仍用于生成中显示停止按钮。回归检查应覆盖延迟 IndexedDB 读取期间尝试发送，以及读取完成后发送。
- 旧数据迁移在 JSON 解析成功后即移除旧 key，再检查顶层数组和消息形状；变更迁移时，应覆盖格式错误和部分无效记录场景。

## 修改存储结构的规则

1. 给 `Message` 增删字段时，同步审查 `lib/types.ts`、`lib/storage.ts:isValidMessage`、`hooks/useChatHistory.ts:areMessagesEqual`、API 请求映射和 UI 渲染。
2. 改数据库名、store、keyPath 或对象仓库时，设计旧数据兼容方案，并更新 `DB_VERSION` 与 `onupgradeneeded`；不要只改常量。
3. 若记录形状变化但 IndexedDB 物理结构不变，仍需说明旧记录如何读取/迁移；当前存储值没有独立的 `schemaVersion`。
4. 对保存/清除并发、首次加载竞态、页面隐藏 flush 与 localStorage 回退加入回归矩阵验证。
5. 当前聊天数据和图片 data URL 存放在浏览器本地 IndexedDB，未加密；不要在工程文档或日志复制用户数据。
