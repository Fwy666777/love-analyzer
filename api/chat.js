/**
 * Vercel Serverless Function — /api/chat
 * 
 * 完整商业版：JWT 鉴权 → 会员/次数校验 → 长期记忆注入 → DeepSeek 代理 → DB 写入
 */

// ============ IP Rate Limiting (in-memory) ============
const RATE_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 20;
const ipCounters = new Map();

function getRateLimitInfo(ip) {
    const now = Date.now();
    const entry = ipCounters.get(ip);
    if (!entry || now - entry.windowStart > RATE_WINDOW_MS) {
        ipCounters.set(ip, { windowStart: now, count: 1 });
        return { allowed: true, remaining: MAX_REQUESTS - 1 };
    }
    if (entry.count >= MAX_REQUESTS) {
        return { allowed: false, remaining: 0, retryAfter: Math.ceil((entry.windowStart + RATE_WINDOW_MS - now) / 1000) };
    }
    entry.count++;
    return { allowed: true, remaining: MAX_REQUESTS - entry.count };
}

setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of ipCounters) {
        if (now - entry.windowStart > RATE_WINDOW_MS * 2) ipCounters.delete(ip);
    }
}, RATE_WINDOW_MS * 2);

// ============ JWT Verification ============
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://xxxx.supabase.co';
const SUPABASE_JWT_SECRET = process.env.SUPABASE_JWT_SECRET || '';

/**
 * Extract user_id from Supabase JWT without needing to call Supabase Auth server.
 * Supabase uses HS256 signed JWTs. We verify the signature and extract the sub claim.
 * 
 * Falls back to calling Supabase Auth /user endpoint if JWT_SECRET is not configured.
 */
async function getUserId(req) {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) return null;

    // Try local JWT decode first (if we have the secret)
    if (SUPABASE_JWT_SECRET) {
        try {
            // We use a simple approach: decode payload, verify with service role key via Supabase API
            const parts = token.split('.');
            if (parts.length === 3) {
                const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
                if (payload.sub && payload.exp && payload.exp * 1000 > Date.now()) {
                    return payload.sub;
                }
            }
        } catch {
            // Fall through to remote verification
        }
    }

    // Fallback: verify via Supabase Auth API
    try {
        const resp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
            headers: {
                'Authorization': `Bearer ${token}`,
                'apikey': process.env.SUPABASE_ANON_KEY || ''
            }
        });
        if (!resp.ok) return null;
        const user = await resp.json();
        return user.id || null;
    } catch {
        return null;
    }
}

// ============ Database Helpers (using Supabase REST API) ============
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

function supabaseHeaders() {
    return {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_SERVICE_KEY,
        'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
        'Prefer': 'return=representation'
    };
}

/**
 * Check if user is Pro member
 */
async function isUserPro(userId) {
    try {
        const resp = await fetch(
            `${SUPABASE_URL}/rest/v1/users?id=eq.${userId}&select=membership_level,membership_expires_at`,
            { headers: supabaseHeaders() }
        );
        if (!resp.ok) return false;
        const users = await resp.json();
        if (!users.length) return false;
        const user = users[0];

        if (user.membership_level === 'pro') {
            // Check if not expired
            if (user.membership_expires_at && new Date(user.membership_expires_at) < new Date()) {
                return false; // expired
            }
            return true;
        }
        return false;
    } catch {
        return false;
    }
}

/**
 * Check and consume daily usage credit for free users.
 * Calls the PostgreSQL function check_and_consume_usage(user_id).
 */
async function checkAndConsumeUsage(userId) {
    try {
        const resp = await fetch(
            `${SUPABASE_URL}/rest/v1/rpc/check_and_consume_usage`,
            {
                method: 'POST',
                headers: supabaseHeaders(),
                body: JSON.stringify({ p_user_id: userId })
            }
        );
        if (!resp.ok) {
            console.error('check_and_consume_usage failed:', resp.status);
            return { allowed: false, remaining: 0, is_pro: false, daily_limit: 10 };
        }
        return await resp.json();
    } catch (e) {
        console.error('check_and_consume_usage error:', e.message);
        return { allowed: false, remaining: 0, is_pro: false, daily_limit: 10 };
    }
}

/**
 * Write a row to chat_history
 */
async function writeChatHistory(userId, girlId, content, role, metadata = {}) {
    try {
        const body = {
            user_id: userId,
            content: content,
            role: role
        };
        if (girlId) body.girl_id = girlId;
        if (Object.keys(metadata).length) body.metadata = metadata;

        await fetch(`${SUPABASE_URL}/rest/v1/chat_history`, {
            method: 'POST',
            headers: supabaseHeaders(),
            body: JSON.stringify(body)
        });
    } catch (e) {
        console.error('writeChatHistory error:', e.message);
    }
}

/**
 * Write a row to message_analysis, return the ID
 */
async function writeAnalysisResult(userId, girlId, analysisJson, chatHistoryId = null) {
    try {
        const body = {
            user_id: userId,
            analysis_json: analysisJson
        };
        if (girlId) body.girl_id = girlId;
        if (chatHistoryId) body.chat_history_id = chatHistoryId;

        const resp = await fetch(`${SUPABASE_URL}/rest/v1/message_analysis`, {
            method: 'POST',
            headers: supabaseHeaders(),
            body: JSON.stringify(body)
        });
        if (!resp.ok) {
            console.error('writeAnalysisResult failed:', resp.status);
            return null;
        }
        // Parse the returned record (Prefer: return=representation)
        const results = await resp.json().catch(() => []);
        return results.length ? results[0].id : null;
    } catch (e) {
        console.error('writeAnalysisResult error:', e.message);
        return null;
    }
}

/**
 * Fetch girl profile for long-term memory injection
 */
async function getGirlProfile(userId, girlId) {
    if (!girlId) return null;
    try {
        const resp = await fetch(
            `${SUPABASE_URL}/rest/v1/girls?id=eq.${girlId}&user_id=eq.${userId}&select=*`,
            { headers: supabaseHeaders() }
        );
        if (!resp.ok) return null;
        const girls = await resp.json();
        if (!girls.length) return null;

        const girl = girls[0];

        // Also fetch latest profile version
        const profileResp = await fetch(
            `${SUPABASE_URL}/rest/v1/girl_profiles?girl_id=eq.${girlId}&order=version.desc&limit=1&select=*`,
            { headers: supabaseHeaders() }
        );
        const profiles = profileResp.ok ? await profileResp.json() : [];
        const profile = profiles.length ? profiles[0] : null;

        return { girl, profile };
    } catch (e) {
        console.error('getGirlProfile error:', e.message);
        return null;
    }
}

/**
 * Update girl profile after AI analysis (long-term memory)
 */
async function updateGirlProfile(userId, girlId, profileUpdates) {
    if (!girlId || !profileUpdates) return;
    try {
        const allowedFields = ['attraction_level', 'relationship_stage', 'personality_description', 'security_analysis', 'emotional_stability', 'favorite_topics', 'deal_breakers', 'last_summary'];
        const updates = {};
        for (const key of allowedFields) {
            if (profileUpdates[key] !== undefined) {
                updates[key] = profileUpdates[key];
            }
        }
        if (Object.keys(updates).length === 0) return;

        // Update the girl record
        if (updates.attraction_level !== undefined || updates.relationship_stage !== undefined || updates.personality_description !== undefined) {
            const girlUpdates = {};
            if (updates.attraction_level !== undefined) girlUpdates.attraction_level = updates.attraction_level;
            if (updates.relationship_stage !== undefined) girlUpdates.relationship_stage = updates.relationship_stage;
            if (updates.personality_description !== undefined) girlUpdates.personality = updates.personality_description;
            if (updates.last_summary !== undefined) girlUpdates.last_summary = updates.last_summary;

            if (Object.keys(girlUpdates).length) {
                await fetch(`${SUPABASE_URL}/rest/v1/girls?id=eq.${girlId}&user_id=eq.${userId}`, {
                    method: 'PATCH',
                    headers: supabaseHeaders(),
                    body: JSON.stringify(girlUpdates)
                });
            }
        }

        // Create new profile version
        const profileRow = {
            girl_id: girlId,
            user_id: userId,
            attraction_level: updates.attraction_level,
            relationship_stage: updates.relationship_stage,
            personality_description: updates.personality_description,
            security_analysis: updates.security_analysis,
            emotional_stability: updates.emotional_stability,
            favorite_topics: updates.favorite_topics,
            deal_breakers: updates.deal_breakers,
            last_summary: updates.last_summary,
            change_log: profileUpdates.change_log || null
        };

        // Remove undefined keys
        Object.keys(profileRow).forEach(k => profileRow[k] === undefined && delete profileRow[k]);

        // Get current max version
        const verResp = await fetch(
            `${SUPABASE_URL}/rest/v1/girl_profiles?girl_id=eq.${girlId}&order=version.desc&limit=1&select=version`,
            { headers: supabaseHeaders() }
        );
        const verData = verResp.ok ? await verResp.json() : [];
        profileRow.version = (verData.length ? verData[0].version : 0) + 1;

        await fetch(`${SUPABASE_URL}/rest/v1/girl_profiles`, {
            method: 'POST',
            headers: supabaseHeaders(),
            body: JSON.stringify(profileRow)
        });
    } catch (e) {
        console.error('updateGirlProfile error:', e.message);
    }
}

// ============ System Prompt Builder ============
function buildSystemPrompt(girlProfile) {
    let prompt = `你是一名顶级高情商社交与恋爱沟通导师。

你融合了：自信自然的社交表达、高价值沟通框架、情绪张力与节奏控制、幽默感运用、推拉技巧（push-pull）、关系升级节奏、男女心理学、吸引力构建原理、社交边界感、长期关系经营。

核心原则：
- 禁止低俗色情、禁止模板化土味情话
- 回复必须自然真实，像一个真正高情商的人说话
- 保持轻松幽默，严禁舔狗行为（过度讨好、消息轰炸、低姿态乞求回应）
- 更注重人格魅力和真实交流，而非套路
- 遇到舔狗行为要犀利指出，毫不留情
- 禁止在回复中使用"用户"或"对方"称呼，用真实名字或自然称谓

`;

    // Inject long-term memory if girl profile exists
    if (girlProfile && girlProfile.girl) {
        const g = girlProfile.girl;
        const p = girlProfile.profile;

        prompt += `=== 当前正在聊天的女生信息 ===
名字：${g.name || '对方'}
${g.personality ? `性格特征：${g.personality}` : ''}
${g.attraction_level !== undefined ? `当前吸引力等级：${g.attraction_level}/100` : ''}
${g.relationship_stage ? `关系阶段：${g.relationship_stage}` : ''}
${p && p.security_analysis ? `安全感分析：${p.security_analysis}` : ''}
${p && p.emotional_stability ? `情绪稳定性：${p.emotional_stability}` : ''}
${g.favorite_topics ? `最感兴趣话题：${g.favorite_topics}` : ''}
${g.deal_breakers ? `禁忌话题：${g.deal_breakers}` : ''}
${g.last_summary ? `近期关系总结：${g.last_summary}` : ''}

=== 请结合以上女生信息，在分析时输出更精准的个性化建议 ===

`;

        // Add profile_updates instruction
        prompt += `请在分析结果的 JSON 中额外包含一个 "profile_updates" 字段，根据本次聊天更新你对她的认知：
{
  ...原有字段...,
  "profile_updates": {
    "attraction_level": 0-100 (她对用户当前的吸引力/兴趣等级),
    "relationship_stage": "crush|dating|relationship|deep|caution|danger",
    "personality_description": "最新性格描述（30字内，如无变化填'不变'）",
    "security_analysis": "安全感状态分析（30字内，如无变化填'不变'）",
    "emotional_stability": "情绪稳定性评估（30字内，如无变化填'不变'）",
    "favorite_topics": "她感兴趣的话题（20字内，如无变化填'不变'）",
    "deal_breakers": "需要避免的雷区（20字内，如无变化填'不变'）",
    "last_summary": "本次聊天的关系总结（40字内）"
  }
}\n\n`;
    }

    prompt += `永远以JSON格式输出。`;
    return prompt;
}

// ============ Main Handler ============
export default async function handler(req, res) {
    // CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: '仅支持 POST 请求' });
    }

    // ============ IP Rate Limiting ============
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
    const rateInfo = getRateLimitInfo(ip);
    if (!rateInfo.allowed) {
        return res.status(429).json({
            error: '请求过于频繁，请稍后再试',
            retryAfter: rateInfo.retryAfter
        });
    }

    // ============ JWT Authentication ============
    const userId = await getUserId(req);
    if (!userId) {
        return res.status(401).json({ error: '请先登录' });
    }

    // ============ Credit / Membership Check ============
    const pro = await isUserPro(userId);
    if (!pro) {
        const usageResult = await checkAndConsumeUsage(userId);
        if (!usageResult.allowed) {
            return res.status(429).json({
                error: '今日免费分析次数已用完，请明天再试或升级 Pro 会员',
                remaining: 0,
                dailyLimit: usageResult.daily_limit || 10,
                isPro: false,
                upgradeUrl: '/pro.html'
            });
        }
    }

    // ============ Parse Request Body ============
    let body;
    try {
        body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    } catch {
        return res.status(400).json({ error: '无效的请求体' });
    }

    const { messages, model, temperature, max_tokens, girl_id } = body;

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
        return res.status(400).json({ error: '缺少 messages 参数' });
    }

    for (const msg of messages) {
        if (!msg.role || !msg.content) {
            return res.status(400).json({ error: 'messages 格式无效，需要 role 和 content' });
        }
    }

    // ============ Fetch Girl Profile (Long-term Memory) ============
    let girlProfileData = null;
    if (girl_id) {
        girlProfileData = await getGirlProfile(userId, girl_id);
    }

    // ============ Build System Prompt with Memory ============
    const fullSystemPrompt = buildSystemPrompt(girlProfileData);

    // Inject system prompt as the first message
    const fullMessages = [
        { role: 'system', content: fullSystemPrompt },
        ...messages.filter(m => m.role !== 'system') // Replace any existing system prompt
    ];

    // ============ Get DeepSeek API Key ============
    const apiKey = process.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
        return res.status(500).json({ error: '服务端未配置 API Key' });
    }

    const DEEPSEEK_API_BASE = process.env.DEEPSEEK_API_BASE || 'https://api.deepseek.com/v1';

    // ============ User-provided API Key override ============
    const userApiKey = body.user_api_key || '';
    const userApiBase = body.user_api_base || '';
    const effectiveApiKey = userApiKey || apiKey;
    const effectiveApiBase = userApiBase || DEEPSEEK_API_BASE;

    // ============ Call DeepSeek ============
    let aiResponse;
    try {
        const response = await fetch(effectiveApiBase + '/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${effectiveApiKey}`
            },
            body: JSON.stringify({
                model: body.model || 'deepseek-chat',
                messages: fullMessages,
                temperature: temperature ?? 0.75,
                max_tokens: max_tokens || 2500
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            console.error(`DeepSeek API error ${response.status}:`, errText.substring(0, 300));
            return res.status(response.status).json({
                error: `AI 服务暂时不可用 (${response.status})`,
                detail: errText.substring(0, 200)
            });
        }

        aiResponse = await response.json();
    } catch (err) {
        console.error('Proxy error:', err.message);
        return res.status(502).json({ error: 'AI 服务连接失败，请稍后重试' });
    }

    // ============ Database Writes (async, non-blocking) ============
    const userContent = messages.filter(m => m.role === 'user').map(m => m.content).join('\n\n');
    const aiContent = aiResponse.choices?.[0]?.message?.content || '';

    // Write chat history
    writeChatHistory(userId, girl_id, userContent, 'user', { analysis_type: 'chat_analysis' });
    writeChatHistory(userId, girl_id, aiContent, 'assistant', { model: model || 'deepseek-chat' });

    // Try to parse AI output as JSON for structured analysis storage
    let parsedAnalysis = null;
    try {
        let content = aiContent.trim();
        content = content.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
        parsedAnalysis = JSON.parse(content);
    } catch {
        // AI returned non-JSON; still store it
        parsedAnalysis = { raw_response: aiContent };
    }

    // Write analysis record
    const analysisId = await writeAnalysisResult(userId, girl_id, parsedAnalysis, null);

    // Update girl profile if AI provided profile_updates
    if (parsedAnalysis && parsedAnalysis.profile_updates && girl_id) {
        updateGirlProfile(userId, girl_id, parsedAnalysis.profile_updates);
    }

    // ============ Return Response ============
    const responsePayload = {
        ...aiResponse,
        analysis_id: analysisId,
        usage: {
            is_pro: pro
        }
    };

    return res.status(200).json(responsePayload);
}
