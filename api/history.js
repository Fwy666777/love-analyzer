/**
 * Vercel Serverless Function — /api/history
 * 分析历史列表
 */

const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'GET') return res.status(405).json({ error: '仅支持 GET' });

    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: '未登录' });

    try {
        const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
            headers: { 'apikey': process.env.SUPABASE_ANON_KEY || serviceKey, 'Authorization': `Bearer ${token}` }
        });
        if (!userResp.ok) return res.status(401).json({ error: '登录已过期' });
        const user = await userResp.json();

        const urlParams = new URLSearchParams(req.url?.split('?')[1] || '');
        const page = parseInt(urlParams.get('page') || '1');
        const limit = Math.min(parseInt(urlParams.get('limit') || '20'), 50);
        const offset = (page - 1) * limit;

        // 获取分析历史（带女生名）
        const resp = await fetch(`${supabaseUrl}/rest/v1/message_analysis?user_id=eq.${user.id}&select=*,girls(name)&order=created_at.desc&limit=${limit}&offset=${offset}`, {
            headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
        });
        const data = await resp.json();

        // 总数
        const countResp = await fetch(`${supabaseUrl}/rest/v1/message_analysis?user_id=eq.${user.id}&select=id`, {
            headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}`, 'Prefer': 'count=exact' }
        });
        const total = parseInt(countResp.headers.get('content-range')?.split('/')[1] || '0');

        return res.status(200).json({
            items: (data || []).map(d => ({
                id: d.id,
                girl_name: d.girls?.name || null,
                interest_score: d.interest_score,
                relationship_stage: d.relationship_stage,
                suggested_reply: d.suggested_reply?.substring(0, 80),
                strategy: d.strategy?.substring(0, 80),
                created_at: d.created_at
            })),
            total, page, limit
        });
    } catch (err) {
        console.error('History error:', err.message);
        return res.status(500).json({ error: '查询失败' });
    }
}
