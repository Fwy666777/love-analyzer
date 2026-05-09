# LoveScope AI 商业化 SaaS 架构规划

## 零、技术选型决策

| 层级 | 选择 | 理由 |
|------|------|------|
| **数据库** | Supabase (PostgreSQL) | 用户指定推荐；自带 Auth、RLS、REST API |
| **认证** | Supabase Auth (email/password) | 自带 JWT、邮箱验证、OAuth 预留 |
| **后端 API** | Vercel Serverless Functions | 与现有 `/api/chat` 一致，零成本冷启动 |
| **前端** | 模块化 SPA (HTML+CSS+JS) | 保持简单，拆分为 auth.html / app.html / pro.html |
| **AI** | DeepSeek API (via `/api/chat`) | 已在用 |
| **部署** | Vercel + Supabase Cloud | 均免费额度起步 |

---

## 一、整体架构图

```mermaid
graph TB
    subgraph Frontend["前端 SPA"]
        LOGIN["auth.html<br/>注册/登录"]
        APP["app.html<br/>主聊天分析页"]
        PRO["pro.html<br/>会员页面"]
    end
    
    subgraph Vercel["Vercel Serverless"]
        AUTH_API["/api/auth/*<br/>注册/登录/Token"]
        CHAT_API["/api/chat<br/>AI 代理+次数校验"]
        USAGE_API["/api/usage<br/>查询剩余次数"]
        MEMBER_API["/api/membership<br/>会员状态"]
        GIRL_API["/api/girls/*<br/>女生档案 CRUD"]
        HISTORY_API["/api/history<br/>分析历史"]
    end
    
    subgraph Supabase["Supabase"]
        DB["PostgreSQL<br/>users/girls/profiles/history/usage/membership"]
        AUTH["Supabase Auth<br/>JWT / email login"]
        RLS["Row Level Security<br/>数据隔离"]
    end
    
    LOGIN --> AUTH
    LOGIN --> AUTH_API
    APP --> CHAT_API
    APP --> GIRL_API
    APP --> HISTORY_API
    APP --> USAGE_API
    PRO --> MEMBER_API
    
    CHAT_API --> DB
    AUTH_API --> AUTH
    USAGE_API --> DB
    GIRL_API --> DB
    HISTORY_API --> DB
    MEMBER_API --> DB
    
    CHAT_API --> DeepSeek["DeepSeek API"]
```

---

## 二、数据库 Schema

```sql
-- 1. 用户表（Supabase Auth 自带 auth.users，扩展用 public.users）
CREATE TABLE public.users (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    username TEXT UNIQUE,
    display_name TEXT DEFAULT '',
    avatar_url TEXT DEFAULT '',
    membership_level TEXT DEFAULT 'free',
    membership_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- 2. 女生档案
CREATE TABLE public.girls (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    age INTEGER,
    personality TEXT DEFAULT '',
    reply_speed TEXT DEFAULT '',
    security_level TEXT DEFAULT '',
    emotional_stability TEXT DEFAULT '',
    favorite_topics TEXT[] DEFAULT '{}',
    attraction_level INTEGER DEFAULT 50,
    relationship_stage TEXT DEFAULT 'unknown',
    portrait TEXT DEFAULT '',
    last_chat_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- 3. 女生长期档案（AI 逐次更新的结构化数据）
CREATE TABLE public.girl_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    girl_id UUID NOT NULL REFERENCES public.girls(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    version INTEGER DEFAULT 1,
    emotion_trend JSONB DEFAULT '{}',
    interest_trend JSONB DEFAULT '{}',
    known_patterns JSONB DEFAULT '[]',
    risk_flags JSONB DEFAULT '[]',
    strength_points JSONB DEFAULT '[]',
    weakness_points JSONB DEFAULT '[]',
    ai_summary TEXT DEFAULT '',
    source_chat_id UUID,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 4. 聊天历史
CREATE TABLE public.chat_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    girl_id UUID REFERENCES public.girls(id) ON DELETE SET NULL,
    chat_type TEXT DEFAULT 'text',
    raw_content TEXT NOT NULL,
    parsed_messages JSONB DEFAULT '[]',
    ocr_text TEXT,
    source_platform TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 5. AI 分析记录
CREATE TABLE public.message_analysis (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    chat_id UUID REFERENCES public.chat_history(id) ON DELETE CASCADE,
    girl_id UUID REFERENCES public.girls(id) ON DELETE SET NULL,
    emotion_analysis JSONB DEFAULT '{}',
    interest_score INTEGER,
    relationship_stage TEXT DEFAULT '',
    problems JSONB DEFAULT '[]',
    suggested_reply TEXT DEFAULT '',
    next_steps JSONB DEFAULT '[]',
    risk_assessment JSONB DEFAULT '{}',
    psychological_analysis TEXT DEFAULT '',
    attraction_analysis TEXT DEFAULT '',
    strategy TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 6. 使用次数记录
CREATE TABLE public.usage_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    usage_date DATE DEFAULT CURRENT_DATE,
    count INTEGER DEFAULT 1,
    updated_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE(user_id, usage_date)
);

-- 7. 会员记录
CREATE TABLE public.membership (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    plan TEXT DEFAULT 'free',
    status TEXT DEFAULT 'active',
    started_at TIMESTAMPTZ DEFAULT now(),
    expires_at TIMESTAMPTZ,
    payment_method TEXT DEFAULT '',
    transaction_id TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT now()
);

-- Row Level Security
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.girls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.girl_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_analysis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users own data" ON public.users USING (auth.uid() = id);
CREATE POLICY "Users own girls" ON public.girls USING (auth.uid() = user_id);
CREATE POLICY "Users own profiles" ON public.girl_profiles USING (auth.uid() = user_id);
CREATE POLICY "Users own history" ON public.chat_history USING (auth.uid() = user_id);
CREATE POLICY "Users own analysis" ON public.message_analysis USING (auth.uid() = user_id);
CREATE POLICY "Users own usage" ON public.usage_records USING (auth.uid() = user_id);

CREATE INDEX idx_girls_user ON public.girls(user_id);
CREATE INDEX idx_chat_user ON public.chat_history(user_id, created_at DESC);
CREATE INDEX idx_analysis_user ON public.message_analysis(user_id, created_at DESC);
CREATE INDEX idx_usage_user_date ON public.usage_records(user_id, usage_date);
```

---

## 三、项目文件结构

```
love-analyzer/
├── index.html              # 路由入口（检测登录态，重定向）
├── auth.html               # 注册/登录页
├── app.html                # 主聊天分析页（ChatGPT 风格）
├── pro.html                # 会员升级页
├── user-center.html        # 用户中心
├── css/
│   ├── base.css
│   ├── auth.css
│   ├── app.css
│   └── pro.css
├── js/
│   ├── supabase.js         # Supabase 客户端
│   ├── auth.js             # 认证逻辑
│   ├── api.js              # API 封装
│   ├── chat.js             # 聊天 UI
│   ├── analysis.js         # 结果渲染
│   ├── ocr.js              # Tesseract.js
│   ├── girls.js            # 女生档案
│   ├── usage.js            # 次数管理
│   └── utils.js
├── api/
│   ├── chat.js             # [已有] AI 代理+次数校验
│   ├── auth.js             # 注册/登录
│   ├── usage.js            # 次数查询
│   ├── girls.js            # 档案 CRUD
│   ├── history.js          # 历史列表
│   └── membership.js       # 会员状态
├── vercel.json             # 路由配置
├── schema.sql              # 建库脚本
└── plans/
    └── saas-plan.md        # 本文档
```

---

## 四、API 设计

### 4.1 认证 `/api/auth`

| Method | Path | Body | 说明 |
|--------|------|------|------|
| POST | `/api/auth/register` | `{email, password, username}` | 注册 → JWT |
| POST | `/api/auth/login` | `{email, password}` | 登录 → JWT |
| POST | `/api/auth/logout` | — | 登出 |
| GET | `/api/auth/me` | — | 获取当前用户 |

### 4.2 聊天分析 `/api/chat` [已有，需升级]

| Method | Path | Body | 说明 |
|--------|------|------|------|
| POST | `/api/chat` | `{messages, girl_id?, save_history?}` | JWT鉴权 → 校验次数 → AI → 保存 |

### 4.3 次数 `/api/usage`

| Method | Path | 说明 |
|--------|------|------|
| GET | `/api/usage` | `{daily_limit, used, remaining, is_pro}` |

### 4.4 女生档案 `/api/girls`

| Method | Path | 说明 |
|--------|------|------|
| GET | `/api/girls` | 列表 |
| POST | `/api/girls` | 创建 |
| GET | `/api/girls/:id` | 详情+历史 |
| PUT | `/api/girls/:id` | 更新 |
| DELETE | `/api/girls/:id` | 删除 |

### 4.5 历史 `/api/history`

| Method | Path | 说明 |
|--------|------|------|
| GET | `/api/history?girl_id=&page=` | 分页历史 |

### 4.6 会员 `/api/membership`

| Method | Path | 说明 |
|--------|------|------|
| GET | `/api/membership` | 状态 |
| POST | `/api/membership/upgrade` | 升级（预留支付） |

---

## 五、AI 长期记忆系统

### 5.1 核心流程

```mermaid
sequenceDiagram
    participant U as 用户
    participant F as 前端 app.html
    participant A as /api/chat
    participant D as DeepSeek
    participant S as Supabase
    
    U->>F: 粘贴聊天 + 选择女生
    F->>A: POST /api/chat {messages, girl_id}
    A->>S: 获取 girl_profiles 长期记忆
    A->>A: 拼接 SYSTEM_PROMPT + 档案JSON
    A->>D: Chat Completion 含完整上下文
    D-->>A: AI 分析结果
    A->>S: 保存 message_analysis
    A->>A: 解析 profile_updates
    A->>S: UPSERT girl_profiles version+1
    A-->>F: {analysis, updated_profile}
    F->>U: 展示结果 + 侧边栏更新
```

### 5.2 带长期记忆的 SYSTEM_PROMPT

当有女生档案时，System Prompt 注入：

```
[女生长期档案]
名字: {name}
性格: {personality}
安全感: {security_level}
情绪稳定性: {emotional_stability}
兴趣度趋势: {interest_trend}
已知模式: {known_patterns}
风险标签: {risk_flags}
当前阶段: {relationship_stage}
好感度: {attraction_level}/100

请在分析时结合以上档案，并在JSON中包含 profile_updates。
```

### 5.3 AI 输出格式升级

```json
{
  "emotion": {
    "positive": 70, "neutral": 20, "negative": 10,
    "summary": "...",
    "subconscious": "潜意识分析",
    "testing": false,
    "losing_interest": false,
    "insecure": false,
    "emotional_volatile": false,
    "avoidant_personality": false,
    "has_window": true
  },
  "interest": { "score": 65, "trend": "rising" },
  "stage": { "stage": "dating", "progress_pct": 45 },
  "attraction": { "change": "+5", "risk": "low" },
  "problems": [{ "type": "neediness", "severity": "medium" }],
  "reply": "自然高情商回复",
  "strategy": "当前最优策略",
  "forbidden_actions": ["禁止踩雷1", "禁止踩雷2"],
  "next_steps": ["建议1", "建议2"],
  "risk": { "level": "low", "warnings": [] },
  "profile_updates": {
    "personality": "更新判断",
    "attraction_level": 68,
    "relationship_stage": "dating",
    "new_patterns": ["新模式"],
    "new_risks": ["新风险"]
  }
}
```

---

## 六、前端页面设计

### 6.1 auth.html — 登录/注册

全屏居中卡片，紫色渐变 Logo，tab 切换登录/注册。

### 6.2 app.html — 核心分析页（三栏布局）

- 左侧：女生列表 + 档案详情（桌面固定/移动抽屉）
- 中央：ChatGPT 风格聊天区
- 底部：输入栏（文字+截图上传）

### 6.3 pro.html — 会员升级页

对比卡片：免费 vs Pro，29元/月权益展示，[升级到 Pro] 按钮。

### 6.4 user-center.html — 用户中心

头像、昵称、会员状态、今日次数、历史列表、女生档案列表。

---

## 七、环境变量

```
Vercel:
  DEEPSEEK_API_KEY=sk-xxx
  SUPABASE_URL=https://xxxx.supabase.co
  SUPABASE_SERVICE_ROLE_KEY=sb-xxx
  SUPABASE_ANON_KEY=sb-xxx

Supabase:
  (SQL 导入 schema.sql)
```

---

## 八、安全设计

| 层级 | 实现 |
|------|------|
| 前端无 Key | `/api/chat` 代理 |
| JWT 鉴权 | Supabase Auth → 每 API 验证 |
| 次数校验 | usage_records 表 + 每日重置 |
| 速率限制 | 20次/分/用户 |
| RLS | Supabase 行级安全 |
| 密码加密 | Supabase Auth bcrypt |

---

## 九、实施顺序

### Phase 1: Supabase 初始化
- 创建 Supabase 项目，导入 schema.sql

### Phase 2: 认证系统
- `api/auth.js` + `js/supabase.js` + `js/auth.js` + `auth.html`

### Phase 3: 项目文件拆分
- CSS 拆分，vercel.json 更新，index.html 路由入口

### Phase 4: 升级 `/api/chat`
- JWT 鉴权 + 次数校验 + 数据库写入 + 长期记忆整合

### Phase 5: 女生档案系统
- `api/girls.js` + `js/girls.js` + 左侧面板 UI

### Phase 6: AI 长期记忆
- SYSTEM_PROMPT 升级 + profile_updates 解析 + 档案自动更新

### Phase 7: 用户中心 + 次数
- `api/usage.js` + `api/history.js` + `user-center.html`

### Phase 8: 会员系统
- `api/membership.js` + `pro.html` + 支付预留

### Phase 9: UI 全面升级
- 打字机效果 + 思考动画 + 深色UI打磨 + 移动端适配

### Phase 10: 截图分析增强
- 多平台OCR + 自动身份识别 + 上传进度

### Phase 11: 部署
- Vercel 环境变量 + 部署 + 端到端测试
