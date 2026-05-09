# 🚀 LoveScope AI — 部署指南

## 前置条件

- Vercel 账号（已绑定 GitHub/GitLab/Bitbucket）
- Supabase 项目（已创建）
- DeepSeek API Key（[platform.deepseek.com](https://platform.deepseek.com)）

---

## 第一步：Supabase 数据库初始化

1. 登录 [Supabase Dashboard](https://app.supabase.com) → 进入你的项目
2. 打开 **SQL Editor** → **New query**
3. 复制 [`schema.sql`](./schema.sql) 全部内容，粘贴并执行
4. 验证：左侧 **Table Editor** 应出现 7 张表：
   - `profiles` — 用户信息（auth.users 的扩展）
   - `memberships` — 会员订阅
   - `daily_usage` — 每日使用统计
   - `girls` — 女生档案
   - `girl_profile_versions` — 档案版本历史
   - `chat_history` — 聊天记录
   - `message_analysis` — 分析结果
5. 确认 RLS 已启用：每张表右上角显示 RLS 标签

### 获取 Supabase 密钥

在 Supabase Dashboard → **Settings** → **API** 获取：

| 变量名 | 位置 | 说明 |
|--------|------|------|
| `SUPABASE_URL` | Project URL | 形如 `https://xxxx.supabase.co` |
| `SUPABASE_ANON_KEY` | anon/public key | 前端 + 后端鉴权用 |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key | **仅后端**，绕过 RLS |

在 **Settings** → **API** → **JWT Settings** 获取：

| 变量名 | 位置 | 说明 |
|--------|------|------|
| `SUPABASE_JWT_SECRET` | JWT Secret | 用于后端验证 JWT |

---

## 第二步：Vercel 环境变量配置

### 方式 A：Vercel Dashboard（推荐）

1. 登录 [Vercel Dashboard](https://vercel.com)
2. 进入项目 → **Settings** → **Environment Variables**
3. 添加以下 6 个变量：

| Key | Value | Environments |
|-----|-------|-------------|
| `SUPABASE_URL` | `https://xxxx.supabase.co` | Production, Preview, Development |
| `SUPABASE_ANON_KEY` | `eyJh...` (anon key) | Production, Preview, Development |
| `SUPABASE_SERVICE_ROLE_KEY` | `eyJh...` (service_role key) | Production, Preview, Development |
| `SUPABASE_JWT_SECRET` | `xxxx...` (JWT secret) | Production, Preview, Development |
| `DEEPSEEK_API_KEY` | `sk-...` | Production, Preview, Development |
| `DEEPSEEK_API_BASE` | `https://api.deepseek.com/v1` | Production, Preview, Development |

### 方式 B：Vercel CLI

```bash
vercel env add SUPABASE_URL
vercel env add SUPABASE_ANON_KEY
vercel env add SUPABASE_SERVICE_ROLE_KEY
vercel env add SUPABASE_JWT_SECRET
vercel env add DEEPSEEK_API_KEY
vercel env add DEEPSEEK_API_BASE
```

---

## 第三步：代码中的配置替换

### 3.1 前端 Supabase 配置

编辑 [`js/lovescope.js`](./js/lovescope.js)：

```javascript
// 替换第 13-14 行为你的实际 Supabase 信息
const DEFAULT_SUPABASE_URL = 'https://xxxx.supabase.co';  // ← 替换
const DEFAULT_SUPABASE_ANON_KEY = 'eyJh...';               // ← 替换（anon key）
```

### 3.2 后端 API 配置

所有 `api/*.js` 文件已通过 `process.env.*` 读取环境变量，**无需修改**。

---

## 第四步：部署到 Vercel

### 方式 A：Git 自动部署（推荐）

```bash
# 在项目根目录
cd love-analyzer
git init
git add .
git commit -m "LoveScope AI — 完整商业版 v1.0"
```

然后在 Vercel Dashboard → **Add New Project** → 导入 Git 仓库 → 设置：

| 配置项 | 值 |
|--------|-----|
| Framework | Other |
| Root Directory | `love-analyzer` |
| Build Command | (留空) |
| Output Directory | (留空) |
| Install Command | (留空) |

部署后 Vercel 会自动根据 `vercel.json` 配置路由和 Serverless Functions。

### 方式 B：Vercel CLI

```bash
npm install -g vercel
cd love-analyzer
vercel login
vercel
# 按提示选择项目，确认 vercel.json 配置
vercel --prod
```

### 方式 C：手动导入 GitHub

1. 将 `love-analyzer/` 目录推送到 GitHub 仓库根目录
2. Vercel → Import → 选择仓库
3. 自动检测到 `vercel.json`，确认部署

---

## 第五步：端到端测试清单

### 5.1 基础访问测试

| 测试项 | URL | 预期结果 |
|--------|-----|---------|
| 首页 | `/` → 重定向 | 未登录→跳转 `/auth.html` |
| 登录页 | `/auth.html` | 显示登录/注册表单 |
| 主应用 | `/app.html` | 未登录→跳转 `/auth.html`；已登录→显示分析界面 |
| 会员页 | `/pro.html` | 已登录→显示会员方案对比 |
| 用户中心 | `/user-center.html` | 已登录→显示个人数据面板 |
| 静态资源 | `/js/lovescope.js` | 返回 JS 文件（200） |

### 5.2 认证系统测试

| 测试项 | 步骤 | 预期结果 |
|--------|------|---------|
| 注册 | `/auth.html` → 填写邮箱+密码 → 注册 | 自动登录，3秒后跳转 `/app.html` |
| 登录 | `/auth.html` → 邮箱+密码 → 登录 | 跳转 `/app.html` |
| 自动登录 | 关闭浏览器 → 重新打开 | 自动恢复 session，无需重新登录 |
| 登出 | 用户中心 → 退出登录 | 清除 session，跳转 `/auth.html` |

### 5.3 API 端点测试

```bash
# 注册（替换为实际邮箱）
curl -X POST https://你的域名/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"Test123456"}'

# 登录获取 token
curl -X POST https://你的域名/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"Test123456"}'

# 查询使用次数（替换 token）
curl https://你的域名/api/usage \
  -H "Authorization: Bearer 你的JWT_TOKEN"

# 查询女生列表
curl https://你的域名/api/girls \
  -H "Authorization: Bearer 你的JWT_TOKEN"
```

### 5.4 AI 分析测试

| 测试项 | 步骤 | 预期结果 |
|--------|------|---------|
| 文字分析 | 输入聊天记录 → 发送 | 显示思考动画 → 完整分析结果（关系阶段、情感评分、建议） |
| 截图分析 | 上传聊天截图 → 发送 | 显示OCR进度 → OCR识别结果 → 平台检测 → AI分析 |
| 免费次数限制 | 连续分析 10 次 | 第 11 次提示"今日免费次数已用完" |
| 打字机效果 | 等待 AI 回复 | 文字逐字出现，带光标闪烁 |
| 思考动画 | 发送消息后立即 | 显示 5 阶段思考进度（解析、身份、情感、兴趣、策略） |

### 5.5 会员系统测试

| 测试项 | 步骤 | 预期结果 |
|--------|------|---------|
| 会员页访问 | `/pro.html` | 显示免费/Pro方案对比 |
| 升级点击 | 点击"立即升级" | 显示支付确认（当前为模拟） |
| Pro标识 | 用户中心 | 显示 "💜 LoveScope Pro" |

### 5.6 长期记忆测试

| 测试项 | 步骤 | 预期结果 |
|--------|------|---------|
| 新建女生档案 | 侧边栏 → 添加女生 | 输入姓名+特质 → 保存成功 |
| 选中女生后分析 | 选择女生 → 分析聊天 | 分析结果包含该女生历史档案信息 |
| 档案自动更新 | 多次分析同一女生 | 档案信息自动累积更新 |

---

## 环境变量快速参考

| 变量 | 用途 | 安全级别 |
|------|------|---------|
| `SUPABASE_URL` | Supabase 项目 URL | 可暴露前端 |
| `SUPABASE_ANON_KEY` | RLS 保护的匿名密钥 | 可暴露前端 |
| `SUPABASE_SERVICE_ROLE_KEY` | 绕过 RLS 的服务端密钥 | ⚠️ **仅后端** |
| `SUPABASE_JWT_SECRET` | JWT 签名密钥 | ⚠️ **仅后端** |
| `DEEPSEEK_API_KEY` | AI 模型 API 密钥 | ⚠️ **仅后端** |
| `DEEPSEEK_API_BASE` | AI API 基础 URL | ⚠️ **仅后端** |

---

## 故障排查

| 问题 | 可能原因 | 解决方案 |
|------|---------|---------|
| 首页白屏 | Supabase 未连接 | 检查 `js/lovescope.js` 中的 URL/Key |
| API 500 | 环境变量未配置 | 检查 Vercel Dashboard 环境变量 |
| 认证失败 | JWT 密钥不一致 | 确认 `SUPABASE_JWT_SECRET` 与 Supabase 一致 |
| 次数不扣减 | RLS 阻止写入 | 确认 `daily_usage` 表 RLS policy 已启用 |
| 数据库错误 | schema 未执行 | 重新在 Supabase SQL Editor 执行 `schema.sql` |
| DeepSeek 超时 | 网络或 API 问题 | 检查 `DEEPSEEK_API_KEY` 有效性 |
| OCR 不工作 | Tesseract CDN 未加载 | 检查网络 → `https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js` |

---

## 后续优化建议

1. **支付集成**：接入 Stripe / 支付宝 / 微信支付，替换 `api/membership.js` 中的模拟逻辑
2. **CDN 加速**：将静态资源上传到 CDN
3. **日志监控**：集成 Sentry / Logtail 进行错误追踪
4. **分析缓存**：相同聊天内容返回缓存结果，节省 API 调用
5. **移动端 PWA**：添加 Service Worker + manifest.json，支持离线访问
