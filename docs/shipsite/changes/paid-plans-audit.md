# 免费与付费套餐基线审计

基线：`79b56cdc9039a42674ddb1a756a4b86a538caf04`。本记录只描述本次提供的源码和配置，**不是部署状态、支付接通或测试通过的证明**。标记为待核实的事项不能作为已完成能力宣传。

## 免费处理与导出

- **源码已实现，端到端待验证**：`src/ClientApp.jsx` 的 `Upload` 接受 MP4、MOV、WebM，文件上限为 500 × 1024 × 1024 字节；编辑器通过 `src/chroma.js` 的 `detectGreen`、`keyFrame` 和 `stabilizeAlpha` 在浏览器内预览和调整绿幕。首页和定价页宣称免费透明 WebM 最高 720p、30 秒、无水印。
- 实际导出不是纯本地：`Editor.exportVideo` 调用 `exportWebmThroughServer`，通过 `/api/auth/guest` 获取访客令牌，再请求 `/api/uploads/create`、上传源文件、创建 `/api/exports/webm` 并轮询下载链接。`encodeTransparentWebm` 虽存在，但当前普通导出路径未调用它。预览本地不代表导出不上传；首页 FAQ 的上传说明需要纠正。
- `src/ClientApp.jsx` 标准 WebM 前端在超过 30.01 秒时报错；`shared/pricing.ts` 的标准 720p WebM 限制为 30 秒、费用为 0。边界容差及后端实际校验必须一起验证。720p 背景 MP4 也是 0 Credits，但前端要求 Google 登录、最多 30 秒并依赖云端服务。
- 前端虽展示 1080p 标准 WebM 最多 60 秒，但 `exportVideo` 在进入 1080p 分支前对所有非 Express WebM 拒绝超过 30.01 秒，后续还有同样的 30 秒检查；与 `shared/pricing.ts` 和定价页的 60 秒说明冲突。不能据共享函数单独宣称该路径可用。
- `backend/schema.sql` 的 `transparent_exports.duration_seconds` 上限为 30 秒，而 `backend/migrations/0002_transparent_exports.sql` 的建表定义是 60 秒；需要以目标 D1 的实际 schema 和迁移历史为准。`backend/migrations/0007_webm_encoder_route.sql` 增加编码路由字段，不证明编码器可用。

## 套餐、周期和权益

| 页面展示 | 价格和周期 | 页面月额度 | 证据与状态 |
| --- | --- | --- | --- |
| Free | $0 | 0 Credits | `src/ClientApp.jsx` 的 `PricingPage`；免费处理与下载仍需真实验证 |
| Starter | $9.99 / 月 | 200 Credits | 同上及 `SUBSCRIPTION_PLANS`；PayPal 实际计划金额、币种和周期未核实 |
| Creator | $24.99 / 月 | 1,000 Credits | 同上；实际 PayPal 配置未核实 |
| Pro | $49.99 / 月 | 2,000 Credits | 同上；实际 PayPal 配置未核实 |

这些金额是前端展示值，不是已确认的实际收费价格；`shared/pricing.ts` 只定义 Credits 计算和时长，不定义套餐价格。后续应以经核对的 PayPal 计划金额、币种、周期和服务端计划映射为收费依据，再统一页面和服务端；不一致时禁止发起购买。

`shared/pricing.ts` 规定按每 5 秒向上取整：1080p MP4/透明 WebM 每块 2 Credits，Express WebM 每块 5 Credits，AI Enhance 每块 13 Credits；720p 普通导出为 0。MP4 限 30 秒，1080p WebM 限 60 秒。`src/ClientApp.jsx` 分别展示和调用这些路径，但有独立硬编码，必须防止漂移；Express 和 AI 都依赖服务端及外部处理服务，不能仅凭按钮认定可用。定价页的费率表没有列出 Express。

页面和 Credits Guide 声明自然月末到期、同月购买/升级额度累加、进行中预留额度受保护、下月按当前有效套餐发放（`src/ClientApp.jsx` 的 `PricingPage`、`CreditsGuidePage`）。`backend/migrations/0004_monthly_credit_expiry.sql` 仅可证明增加 `credit_period` 并初始化历史余额；不能据此证明结转和升级逻辑运行正确。`backend/schema.sql` 定义用户套餐、订阅状态、支付记录、余额及预留、带唯一幂等键的流水，以及导出和作业表；表结构不等于授权、记账或失败释放逻辑已验证。

## 购买和配置

- **前端源码存在**：`AccountPage` 登录后向 `/api/paypal/subscription/create` 提交套餐，收到 `approvalUrl` 才跳转；`PaymentResultPage` 仅根据路由展示结果，不查询支付状态。其成功页直接称付款成功，任何人访问该 URL 均可能看到这一文案，不能作为支付或权益凭证。取消页也不能单独证明服务端状态。
- **文档声明，服务端行为待逐项核实**：`backend/README.md` 描述 PayPal 月订阅、签名验证和 webhook 幂等，及取消接口 `/api/subscription/cancel`、回调 `/api/webhooks/paypal`。本次可见内容不足以确认具体事件、金额核对、授予时机、重复投递、失败或取消的实现，不能把 README 当运行证据。
- `backend/.env.example` 只列出空的 `GOOGLE_CLIENT_ID`、`JWT_SECRET`、`PAYPAL_CLIENT_ID`、`PAYPAL_CLIENT_SECRET`、`PAYPAL_WEBHOOK_ID` 和三个 `PAYPAL_PLAN_*_MONTHLY` 等变量，示例模式为 sandbox；不证明任何凭据已存在。README 要求创建 PayPal sandbox app、产品、计划和 webhook，并配置 D1、R2、队列及上传凭据；fal.ai payload 仍需 sandbox 验证。生产凭据、实际计划与 webhook 订阅、域名/API 路由和 secrets 均须由环境负责人核对，不要记录秘密值。
- `wrangler.jsonc` 有网站域名路由，`backend/wrangler.modal-staging.toml` 有暂存 D1/R2 绑定及 Modal 编码地址；这些仅是配置文本，不能证明资源、服务、路由或编码器已部署、连通和正常运行。
- `backend/README.md` 的 AI 费用写为每 5 秒 20 Credits，而 `shared/pricing.ts`、`backend/schema.sql` 的 provider 配置和前端均为 13；需要统一文档和服务端实际计算，不能将旧 README 作为价格依据。

## 测试证据与缺口

`tests/paid-webm-pricing.test.js` 对共享函数检查 720p 免费、1080p WebM 的 10/30/60 秒费用和时长，以及 MP4 的 30 秒上限与费用；`package.json` 和 `backend/package.json` 分别定义前后端测试命令。这些测试源码不是执行记录，也未覆盖真实浏览器下载、PayPal 支付或回调授权。

本次可见快照未包含部分已索引文件的正文，尤其是服务端入口、服务端价格、主 Worker 配置、初始及付费 WebM 迁移和其余测试；因此不能断言后端授予、失败/取消处理、全部限制或测试覆盖。后续应在同一基线复核这些文件和目标环境 schema，再补齐本清单；不要用示例配置推断已部署。

## 后续实现与验收契约

1. 保留不订阅即可使用的绿幕预览及 720p 透明 WebM 下载，明确文件大小、时长、登录、上传和无水印条件；修正 1080p 30/60 秒及 schema 差异。用真实样片验证访客上传、处理、下载、透明度和边界失败。
2. 将价格、币种、计费周期、额度及功能限制集中管理，并与 PayPal 实际计划核对。页面应区分可用功能、依赖及尚未接通的能力，说明 Express 的费用；不能把未验证的 AI 或编码器宣传为可用。
3. 服务端以可信支付服务确认和已验证的 webhook 为依据关联用户、订阅、计划和支付；仅成功付款且匹配预期金额、币种、周期时幂等授予对应权益。返回 URL、用户参数、取消或失败不能授予。处理重复、乱序、重试、续费、取消、退款及失败，账本和余额更新须可追溯且一致。
4. 服务端独立验证用户、余额、限制及资源归属，预留、成功消费和失败释放须幂等；定义月末过期、升级、预留跨月及取消后的规则并与展示一致。数据库变更先读取目标 schema 和迁移历史，避免重复重建或丢账。
5. 使用隔离的 PayPal sandbox、真实测试账户及配置，验证成功、失败、取消、重复和乱序回调、权益解锁与消费/释放，并留存脱敏的事件、账本和下载结果；再由负责人验证生产配置。缺少凭据或外部服务时明确标记阻塞，不得声称购买流程完成。
