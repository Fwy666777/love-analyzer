/**
 * Vercel Serverless Function — /api/girls
 * 女生档案 CRUD
 */

const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function getUserId(req) {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (!token) throw new Error('未登录');
    const resp = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { 'apikey': process.env.SUPABASE_ANON_KEY || serviceKey, 'Authorization': `Bearer ${token}` }
    });
    if (!resp.ok) throw new Error('登录已过期');
    const user = await resp.json();
    return user.id;
}

async function supabaseReq(path, method, body) {
    const opts = {
        method,
        headers: { 'Content-Type': 'application/json', 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
    };
    if (body) opts.body = JSON.stringify(body);
    const resp = await fetch(`${supabaseUrl}${path}`, opts);
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.message || 'Database error');
    return data;
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(200).end();

    try {
        const userId = await getUserId(req);
        const path = req.url?.replace('/api/girls/', '').replace('/api/girls', '') || '';
        const girlId = path.split('?')[0].trim();
        let body = {};
        if (['POST', 'PUT'].includes(req.method)) {
            body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
        }

        switch (req.method) {
            case 'GET': {
                if (girlId) {
                    // 获取单个女生详情（含 profiles）
                    const girls = await supabaseReq(`/rest/v1/girls?id=eq.${girlId}&user_id=eq.${userId}&select=*`, 'GET');
                    if (!girls.length) return res.status(404).json({ error: '档案不存在' });
                    const profiles = await supabaseReq(`/rest/v1/girl_profiles?girl_id=eq.${girlId}&order=version.desc&limit=5`, 'GET');
                    return res.status(200).json({ girl: girls[0], profiles });
                }
                const girls = await supabaseReq(`/rest/v1/girls?user_id=eq.${userId}&order=updated_at.desc&select=*`, 'GET');
                return res.status(200).json({ girls: girls || [] });
            }
            case 'POST': {
                const g = await supabaseReq('/rest/v1/girls', 'POST', {
                    user_id: userId,
                    name: body.name || '',
                    age: body.age || null,
                    personality: body.personality || '',
                    relationship_stage: 'unknown',
                    attraction_level: 50
                });
                return res.status(201).json({ girl: g?.[0] || g });
            }
            case 'PUT': {
                if (!girlId) return res.status(400).json({ error: '缺少 girl_id' });
                const existing = await supabaseReq(`/rest/v1/girls?id=eq.${girlId}&user_id=eq.${userId}`, 'GET');
                if (!existing.length) return res.status(404).json({ error: '档案不存在' });
                // 只允许更新特定字段
                const allowed = ['name', 'age', 'personality', 'reply_speed', 'security_level', 'emotional_stability', 'favorite_topics', 'attraction_level', 'relationship_stage', 'last_chat_at'];
                const update = {};
                for (const key of allowed) if (body[key] !== undefined) update[key] = body[key];
                update.updated_at = new Date().toISOString();
                await supabaseReq(`/rest/v1/girls?id=eq.${girlId}&user_id=eq.${userId}`, 'PATCH', update);
                // 如果有档案更新，创建新版本
                if (body.personality || body.attraction_level || body.relationship_stage || body.security_level || body.emotional_stability) {
                    await supabaseReq('/rest/v1/girl_profiles', 'POST', {
                        girl_id: girlId, user_id: userId,
                        ai_summary: JSON.stringify({
                            personality: body.personality,
                            attraction_level: body.attraction_level,
                            relationship_stage: body.relationship_stage
                        }),
                        version: existing[0].version ? existing[0].version + 1 : 2
                    });
                }
                return res.status(200).json({ success: true });
            }
            case 'DELETE': {
                if (!girlId) return res.status(400).json({ error: '缺少 girl_id' });
                await supabaseReq(`/rest/v1/girls?id=eq.${girlId}&user_id=eq.${userId}`, 'DELETE');
                return res.status(200).json({ success: true });
            }
            default:
                return res.status(405).json({ error: 'Method not allowed' });
        }
    } catch (err) {
        console.error('Girls error:', err.message);
        if (err.message.includes('登录')) return res.status(401).json({ error: err.message });
        return res.status(500).json({ error: err.message });
    }
}
