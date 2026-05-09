/**
 * Vercel Serverless Function — /api/auth
 * 处理注册、登录、登出、获取当前用户
 * 使用 Supabase Auth
 */

function getSupabaseClient() {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
        throw new Error('Supabase 环境变量未配置');
    }
    // 使用 service_role key 绕过 RLS，在后端管理用户
    return { url, key };
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const { url, key } = getSupabaseClient();

    // 解析路径: /api/auth/register -> register
    const path = req.url?.replace('/api/auth/', '') || '';
    const action = path.split('?')[0].trim() || 'me';

    try {
        // 解析 body
        let body = {};
        if (req.method === 'POST') {
            body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
        }

        switch (req.method) {
            case 'POST': {
                if (action === 'register') {
                    return await handleRegister(res, url, key, body);
                }
                if (action === 'login') {
                    return await handleLogin(res, url, key, body);
                }
                if (action === 'logout') {
                    return await handleLogout(res, url, body, req);
                }
                return res.status(404).json({ error: '未知操作' });
            }
            case 'GET': {
                if (action === 'me') {
                    return await handleMe(res, url, req);
                }
                return res.status(404).json({ error: '未知操作' });
            }
            default:
                return res.status(405).json({ error: '仅支持 GET/POST' });
        }
    } catch (err) {
        console.error('Auth error:', err.message);
        return res.status(500).json({ error: err.message || '服务器错误' });
    }
}

async function handleRegister(res, url, key, body) {
    const { email, password, username } = body;
    if (!email || !password) {
        return res.status(400).json({ error: '邮箱和密码不能为空' });
    }
    if (!email.includes('@')) {
        return res.status(400).json({ error: '邮箱格式不正确' });
    }
    if (password.length < 6) {
        return res.status(400).json({ error: '密码至少6位' });
    }

    // 调用 Supabase Auth 注册
    const resp = await fetch(`${url}/auth/v1/signup`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'apikey': key,
            'Authorization': `Bearer ${key}`
        },
        body: JSON.stringify({
            email,
            password,
            data: {
                username: username || email.split('@')[0],
                display_name: username || email.split('@')[0]
            }
        })
    });

    const data = await resp.json();
    if (!resp.ok) {
        return res.status(resp.status).json({ error: data.msg || data.error_description || '注册失败' });
    }

    return res.status(200).json({
        user: data.user,
        session: data.session,
        token: data.session?.access_token
    });
}

async function handleLogin(res, url, key, body) {
    const { email, password } = body;
    if (!email || !password) {
        return res.status(400).json({ error: '邮箱和密码不能为空' });
    }

    const resp = await fetch(`${url}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'apikey': key
        },
        body: JSON.stringify({ email, password })
    });

    const data = await resp.json();
    if (!resp.ok) {
        return res.status(resp.status).json({ error: data.error_description || '登录失败，请检查邮箱和密码' });
    }

    // 获取用户信息
    const userResp = await fetch(`${url}/auth/v1/user`, {
        headers: {
            'apikey': key,
            'Authorization': `Bearer ${data.access_token}`
        }
    });
    const userData = await userResp.json();

    return res.status(200).json({
        user: userData,
        session: data,
        token: data.access_token
    });
}

async function handleLogout(res, url, body, req) {
    const token = (req.headers.authorization || '').replace('Bearer ', '');

    if (token) {
        await fetch(`${url}/auth/v1/logout`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'apikey': url === process.env.SUPABASE_URL ? process.env.SUPABASE_SERVICE_ROLE_KEY : '',
                'Authorization': `Bearer ${token}`
            }
        }).catch(() => {});
    }

    return res.status(200).json({ success: true });
}

async function handleMe(res, url, req) {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (!token) {
        return res.status(401).json({ error: '未登录' });
    }

    const resp = await fetch(`${url}/auth/v1/user`, {
        headers: {
            'apikey': process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
            'Authorization': `Bearer ${token}`
        }
    });

    const userData = await resp.json();
    if (!resp.ok) {
        return res.status(401).json({ error: '登录已过期' });
    }

    // 获取用户扩展信息（会员状态等）
    let profile = null;
    try {
        const profileResp = await fetch(`${url}/rest/v1/users?id=eq.${userData.id}&select=*`, {
            headers: {
                'apikey': process.env.SUPABASE_SERVICE_ROLE_KEY,
                'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`
            }
        });
        const profiles = await profileResp.json();
        if (profiles && profiles.length > 0) {
            profile = profiles[0];
        }
    } catch { }

    return res.status(200).json({
        user: {
            id: userData.id,
            email: userData.email,
            ...(profile || {})
        }
    });
}
