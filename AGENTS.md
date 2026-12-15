# Tyren 项目开发规则

本文件适用于整个仓库。涉及具体模块时，也要先阅读 `docs/ai-engineering/` 下对应的地图、契约和回归矩阵。文档描述当前代码快照；代码变化后应同步更新相关文档。

## 保护工作区

- 修改前先运行 `git status --short --branch`，确认已有修改和未跟踪文件；只处理当前任务涉及的文件，不覆盖、回滚或清理其他工作。
- 未经用户明确要求，不运行 `git reset`、`git checkout`、`git clean` 等可能丢弃工作内容的命令。
- GitHub 提交或推送须有用户对该次操作的明确授权。
- 只做用户要求的范围。文档任务不得顺带修改业务代码、依赖或部署设置。

## 项目边界

- 这是 Next.js App Router 聊天应用。浏览器端组件与 Hooks、`app/api/` 路由、`lib/` 支撑模块和 `public/sw.js` 各有明确职责；不要假设仓库另有 NestJS 服务端或服务端数据库。
- 先查 `docs/ai-engineering/PROJECT_MAP.md` 与 `MODULE_DEPENDENCIES.md`，再定位受影响调用方。不要仅凭 TypeScript 类型推断运行时已校验某字段。
- 环境变量名称和用途以 `.env.example`、读取该变量的代码及 README 为准；不得把密钥值写入源码、日志、文档或提交。

## 跨模块契约

- 修改 `/api/chat` 请求、响应状态或 SSE 事件时，联动检查 `app/api/chat/route.ts`、`hooks/useChatStream.ts`、`lib/types.ts` 及消息渲染逻辑，并更新 `API_CONTRACTS.md` 和 `REGRESSION_MATRIX.md`。保留现有 `data:` 帧格式、事件字段、错误处理及 `[DONE]` 结束哨兵，除非任务明确要求变更。
- 修改 `Message` 字段时，同时检查 `lib/types.ts`、`lib/storage.ts` 的读取验证和旧数据迁移、`hooks/useChatHistory.ts` 的相等比较与保存逻辑、API 映射以及 UI 消费方。持久化格式变更须设计兼容或迁移路径；IndexedDB 结构变更须同步升级版本和 `onupgradeneeded` 逻辑。
- 修改认证时，同时核对 `/api/auth`、`/api/auth/verify`、`lib/server-auth.ts`、`lib/auth.ts`、登录页面和聊天请求。响应文本/JSON、HTTP 状态、Bearer 头和浏览器存储方式均是调用契约。
- 修改图片大小、类型或数量时，联动检查 `components/InputArea.tsx` 的上传/压缩、`hooks/useChatStream.ts` 的请求筛选和 `app/api/chat/route.ts` 的服务端校验。服务端限制是最终边界，文档要明确客户端原始文件限制与服务端压缩后数据限制并不相同。
- 修改发送、停止、重试、历史加载或清空逻辑时，检查异步历史是否加载完成、发送重入锁、AbortSignal、未完成回复保留、保存定时器和页面隐藏时 flush。竞态行为须有针对性回归验证；不要将尚未验证的竞态假设写成已修复。
- 修改 `public/sw.js` 的预缓存资源、缓存分类或缓存键时，评估并同步 `CACHE_VERSION`、`ICON_VERSION`、清理旧缓存逻辑及注册入口 `app/layout.tsx`。API 请求当前走网络，不要无意间让其进入缓存策略。

## 验证与文档

- 当前 `package.json` 提供 `npm run lint` 与 `npm run build`，没有仓库内测试套件或 `test` 脚本。按用户授权和任务范围选择验证；不要声称未运行的检查已通过。
- 新增或变更跨层行为时，在回归矩阵记录需要检查的调用方和预期行为；报告中区分代码事实、静态推断与部署相关假设。
- 避免无关重构和重复的常量定义。若为避免客户端/服务端限制漂移而调整常量归属，应单独说明变更范围并验证所有消费者。
