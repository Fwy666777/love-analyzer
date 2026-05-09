-- ============================================================
-- LoveScope AI — 数据库 Schema (Supabase PostgreSQL)
-- Phase 1: 全部 7 张表 + RLS + 索引 + 触发器
-- ============================================================

-- 1. 用户扩展表（Supabase Auth 自带 auth.users）
CREATE TABLE IF NOT EXISTS public.users (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    username TEXT UNIQUE,
    display_name TEXT DEFAULT '',
    avatar_url TEXT DEFAULT '',
    membership_level TEXT DEFAULT 'free' CHECK (membership_level IN ('free','pro')),
    membership_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- 2. 女生档案表
CREATE TABLE IF NOT EXISTS public.girls (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    age INTEGER,
    personality TEXT DEFAULT '',
    reply_speed TEXT DEFAULT '',
    security_level TEXT DEFAULT '',
    emotional_stability TEXT DEFAULT '',
    favorite_topics TEXT[] DEFAULT '{}',
    attraction_level INTEGER DEFAULT 50 CHECK (attraction_level >= 0 AND attraction_level <= 100),
    relationship_stage TEXT DEFAULT 'unknown' CHECK (relationship_stage IN ('unknown','crush','dating','relationship','deep','caution','danger')),
    portrait TEXT DEFAULT '',
    last_chat_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- 3. 女生长期档案（AI 逐次更新的结构化历史）
CREATE TABLE IF NOT EXISTS public.girl_profiles (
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

-- 4. 聊天历史表
CREATE TABLE IF NOT EXISTS public.chat_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    girl_id UUID REFERENCES public.girls(id) ON DELETE SET NULL,
    chat_type TEXT DEFAULT 'text' CHECK (chat_type IN ('text','screenshot','freeform')),
    raw_content TEXT NOT NULL,
    parsed_messages JSONB DEFAULT '[]',
    ocr_text TEXT,
    source_platform TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 5. AI 分析记录表
CREATE TABLE IF NOT EXISTS public.message_analysis (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    chat_id UUID REFERENCES public.chat_history(id) ON DELETE CASCADE,
    girl_id UUID REFERENCES public.girls(id) ON DELETE SET NULL,
    emotion_analysis JSONB DEFAULT '{}',
    interest_score INTEGER CHECK (interest_score >= 0 AND interest_score <= 100),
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

-- 6. 每日使用次数
CREATE TABLE IF NOT EXISTS public.usage_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    usage_date DATE DEFAULT CURRENT_DATE,
    count INTEGER DEFAULT 1,
    updated_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE(user_id, usage_date)
);

-- 7. 会员记录
CREATE TABLE IF NOT EXISTS public.membership (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    plan TEXT DEFAULT 'free' CHECK (plan IN ('free','pro')),
    status TEXT DEFAULT 'active' CHECK (status IN ('active','expired','cancelled')),
    started_at TIMESTAMPTZ DEFAULT now(),
    expires_at TIMESTAMPTZ,
    payment_method TEXT DEFAULT '',
    transaction_id TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT now()
);

-- ============================================================
-- Row Level Security（用户只能读写自己的数据）
-- ============================================================

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.girls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.girl_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_analysis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership ENABLE ROW LEVEL SECURITY;

-- 允许用户读写自己的行
CREATE POLICY "owner_users" ON public.users FOR ALL USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
CREATE POLICY "owner_girls" ON public.girls FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_girl_profiles" ON public.girl_profiles FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_chat_history" ON public.chat_history FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_message_analysis" ON public.message_analysis FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_usage_records" ON public.usage_records FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "owner_membership" ON public.membership FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- ============================================================
-- 索引
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_girls_user ON public.girls(user_id);
CREATE INDEX IF NOT EXISTS idx_girls_stage ON public.girls(user_id, relationship_stage);
CREATE INDEX IF NOT EXISTS idx_girl_profiles_girl ON public.girl_profiles(girl_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_chat_history_user ON public.chat_history(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_history_girl ON public.chat_history(girl_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_analysis_user ON public.message_analysis(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_analysis_girl ON public.message_analysis(girl_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_records_date ON public.usage_records(user_id, usage_date);
CREATE INDEX IF NOT EXISTS idx_membership_user ON public.membership(user_id);
CREATE INDEX IF NOT EXISTS idx_membership_expires ON public.membership(expires_at) WHERE status = 'active';

-- ============================================================
-- 触发器：user.created_at 自动设置
-- ============================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.users (id, username, display_name, membership_level)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'username', split_part(NEW.email, '@', 1)),
        COALESCE(NEW.raw_user_meta_data->>'display_name', ''),
        'free'
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 当 auth.users 新增时自动创建 public.users
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- 每日重置次数函数（由 Vercel API 调用或 cron job 触发）
-- ============================================================

CREATE OR REPLACE FUNCTION public.check_and_consume_usage(p_user_id UUID)
RETURNS JSONB AS $$
DECLARE
    today_record RECORD;
    user_record RECORD;
    is_pro BOOLEAN;
    daily_limit INT := 10;
    remaining INT;
BEGIN
    -- 获取用户会员状态
    SELECT membership_level,
           CASE WHEN membership_expires_at > now() THEN true ELSE false END AS is_active
    INTO user_record
    FROM public.users WHERE id = p_user_id;

    is_pro := user_record.membership_level = 'pro' AND user_record.is_active;

    IF is_pro THEN
        RETURN jsonb_build_object('allowed', true, 'remaining', 999, 'is_pro', true, 'daily_limit', 0);
    END IF;

    -- 免费用户：检查/创建今日记录
    SELECT * INTO today_record
    FROM public.usage_records
    WHERE user_id = p_user_id AND usage_date = CURRENT_DATE;

    IF today_record IS NULL THEN
        INSERT INTO public.usage_records (user_id, usage_date, count) VALUES (p_user_id, CURRENT_DATE, 1);
        remaining := daily_limit - 1;
        RETURN jsonb_build_object('allowed', true, 'remaining', remaining, 'is_pro', false, 'daily_limit', daily_limit);
    END IF;

    IF today_record.count >= daily_limit THEN
        RETURN jsonb_build_object('allowed', false, 'remaining', 0, 'is_pro', false, 'daily_limit', daily_limit, 'message', '今日次数已用完，明天自动重置或升级 Pro');
    END IF;

    -- 消耗一次
    UPDATE public.usage_records
    SET count = count + 1, updated_at = now()
    WHERE id = today_record.id;

    remaining := daily_limit - today_record.count - 1;
    RETURN jsonb_build_object('allowed', true, 'remaining', remaining, 'is_pro', false, 'daily_limit', daily_limit);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
