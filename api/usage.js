/**
 * Vercel Serverless Function — /api/usage
 * 查询用户今日剩余次数
 */

async function supabaseQuery(url, key, table, query) {
    const resp = await fetch(`${url}/rest/v1/${table}${query}`, {
        headers: { 'apikey': key, 'Authorization': `Bearer ${key}` }
    });
    return resp.json();
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(200).end();

    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: '未登录' });

    const supabaseUrl = process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    try {
        // 验证用户
        const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
            headers: { 'apikey': process.env.SUPABASE_ANON_KEY || serviceKey, 'Authorization': `Bearer ${token}` }
        });
        if (!userResp.ok) return res.status(401).json({ error: '登录已过期' });
        const user = await userResp.json();

        // 查询会员状态
        const users = await supabaseQuery(supabaseUrl, serviceKey, 'users', `?id=eq.${user.id}&select=membership_level,membership_expires_at`);
        const profile = users?.[0] || {};
        const now = new Date();
        const isPro = profile.membership_level === 'pro' && profile.membership_expires_at && new Date(profile.membership_expires_at) > now;

        if (isPro) {
            return res.status(200).json({ is_pro: true, remaining: 999, daily_limit: 0 });
        }

        // 免费用户：查询今日使用次数
        const today = new Date().toISOString().split('T')[0];
        const records = await supabaseQuery(supabaseUrl, serviceKey, 'usage_records', `?user_id=eq.${user.id}&usage_date=eq.${today}`);
        const used = records?.[0]?.count || 0;
        const dailyLimit = 10;
        const remaining = Math.max(0, dailyLimit - used);

        return res.status(200).json({ is_pro: false, remaining, daily_limit: dailyLimit, used });
    } catch (err) {
        console.error('Usage error:', err.message);
        return res.status(500).json({ error: '查询失败' });
    }
}
