/**
 * Vercel Serverless Function — /api/settings
 * 处理用户设置：API Key 验证、偏好配置
 */

const DEEPSEEK_API_BASE = 'https://api.deepseek.com/v1';

async function getUserId(req) {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (!token) throw new Error('未登录');
    const supabaseUrl = process.env.SUPABASE_URL;
    const resp = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { 'apikey': process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY, 'Authorization': `Bearer ${token}` }
    });
    if (!resp.ok) throw new Error('登录已过期');
    const user = await resp.json();
    return user.id;
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(200).end();

    try {
        await getUserId(req); // Verify auth for all endpoints

        const path = req.url?.replace('/api/settings/', '').replace('/api/settings', '') || '';
        const action = path.split('?')[0].trim();

        let body = {};
        if (req.method === 'POST') {
            body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
        }

        if (req.method === 'POST' && action === 'validate-key') {
            return await handleValidateKey(res, body);
        }

        if (req.method === 'GET' && action === 'status') {
            return res.status(200).json({
                server_key_configured: !!process.env.DEEPSEEK_API_KEY,
                api_base: process.env.DEEPSEEK_API_BASE || DEEPSEEK_API_BASE,
                model: process.env.DEEPSEEK_MODEL || 'deepseek-chat'
            });
        }

        return res.status(404).json({ error: '未知操作' });
    } catch (err) {
        if (err.message.includes('登录')) return res.status(401).json({ error: err.message });
        return res.status(500).json({ error: err.message });
    }
}

async function handleValidateKey(res, body) {
    const { api_key, api_base } = body;
    if (!api_key || api_key.length < 10) {
        return res.status(400).json({ valid: false, error: 'API Key 格式无效' });
    }

    const base = api_base || DEEPSEEK_API_BASE;

    try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        const resp = await fetch(`${base}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${api_key}`
            },
            body: JSON.stringify({
                model: 'deepseek-chat',
                messages: [{ role: 'user', content: 'hi' }],
                max_tokens: 5
            }),
            signal: controller.signal
        });

        clearTimeout(timeout);

        if (resp.ok) {
            return res.status(200).json({ valid: true, message: 'API Key 验证成功' });
        }

        const errData = await resp.json().catch(() => ({}));
        if (resp.status === 401) {
            return res.status(200).json({ valid: false, error: 'API Key 无效，请检查后重试' });
        }
        if (resp.status === 403) {
            return res.status(200).json({ valid: false, error: 'API Key 无权限，请检查账户余额' });
        }
        return res.status(200).json({
            valid: false,
            error: errData.error?.message || `验证失败 (${resp.status})`
        });
    } catch (err) {
        if (err.name === 'AbortError') {
            return res.status(200).json({ valid: false, error: '连接超时，请检查 API Base URL' });
        }
        return res.status(200).json({ valid: false, error: '网络连接失败，请检查 API Base URL' });
    }
}
