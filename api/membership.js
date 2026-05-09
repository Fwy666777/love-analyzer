/**
 * Vercel Serverless Function — /api/membership
 * 会员状态查询与升级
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
    return resp.json();
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(200).end();

    try {
        const user = await getUserId(req);
        const userId = user.id;

        // 查询当前会员状态
        const userResp = await fetch(`${supabaseUrl}/rest/v1/users?id=eq.${userId}&select=membership_level,membership_expires_at`, {
            headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
        });
        const profiles = await userResp.json();
        const profile = profiles?.[0] || {};
        const now = new Date();
        const isActive = profile.membership_level === 'pro' && profile.membership_expires_at && new Date(profile.membership_expires_at) > now;

        if (req.method === 'GET') {
            return res.status(200).json({
                is_pro: isActive,
                plan: isActive ? 'pro' : 'free',
                expires_at: profile.membership_expires_at || null,
                user: { email: user.email, display_name: user.user_metadata?.display_name || '' }
            });
        }

        if (req.method === 'POST') {
            const path = req.url?.replace('/api/membership/', '') || '';
            const action = path.split('?')[0].trim();

            if (action === 'upgrade') {
                // 预留支付接口 — 当前直接升级
                const expiresAt = new Date();
                expiresAt.setMonth(expiresAt.getMonth() + 1);

                // 更新用户
                await fetch(`${supabaseUrl}/rest/v1/users?id=eq.${userId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json', 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` },
                    body: JSON.stringify({ membership_level: 'pro', membership_expires_at: expiresAt.toISOString() })
                });

                // 创建会员记录
                await fetch(`${supabaseUrl}/rest/v1/membership`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` },
                    body: JSON.stringify({ user_id: userId, plan: 'pro', status: 'active', expires_at: expiresAt.toISOString(), payment_method: 'manual' })
                });

                return res.status(200).json({ success: true, is_pro: true, expires_at: expiresAt.toISOString() });
            }

            return res.status(404).json({ error: '未知操作' });
        }

        return res.status(405).json({ error: 'Method not allowed' });
    } catch (err) {
        console.error('Membership error:', err.message);
        if (err.message.includes('登录')) return res.status(401).json({ error: err.message });
        return res.status(500).json({ error: err.message });
    }
}
