/**
 * LoveScope AI — 全局命名空间与 Supabase 初始化
 * 
 * 使用方式：每个 HTML 页面引入此文件后，
 * 通过 window.LoveScope.supabase 访问客户端
 */

(function () {
    'use strict';

    // ============ 配置 ============
    // 部署时替换为实际的 Supabase URL 和 anon key
    const DEFAULT_SUPABASE_URL = 'https://fkbhtkzrevhdpaxtpdhy.supabase.co';
    const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_kEzM3-la4g9zZNyDIXxVrg_Wz619wjM';

    const storedUrl = localStorage.getItem('ls_supabase_url');
    const storedKey = localStorage.getItem('ls_supabase_anon_key');

    const supabaseUrl = storedUrl || DEFAULT_SUPABASE_URL;
    const supabaseKey = storedKey || DEFAULT_SUPABASE_ANON_KEY;

    // 初始化 supabase 客户端
    let supabaseClient = null;
    if (window.supabase && window.supabase.createClient) {
        supabaseClient = window.supabase.createClient(supabaseUrl, supabaseKey);
    }

    // ============ 命名空间 ============
    window.LoveScope = {
        supabase: supabaseClient,
        supabaseUrl: supabaseUrl,
        supabaseKey: supabaseKey,

        // 登录的 user 对象（由 auth.js 管理）
        currentUser: null,

        // === API Key Settings (user-provided DeepSeek key) ===
        getUserApiKey() {
            try {
                const settings = JSON.parse(localStorage.getItem('ls_user_settings') || '{}');
                return {
                    key: settings.api_key || '',
                    base: settings.api_base || '',
                    model: settings.model || 'deepseek-chat',
                    useCustom: settings.use_custom_key || false
                };
            } catch { return { key: '', base: '', model: 'deepseek-chat', useCustom: false }; }
        },

        setUserApiKey(key, base, model) {
            try {
                const settings = JSON.parse(localStorage.getItem('ls_user_settings') || '{}');
                settings.api_key = key || '';
                settings.api_base = base || '';
                settings.model = model || 'deepseek-chat';
                settings.use_custom_key = !!key;
                localStorage.setItem('ls_user_settings', JSON.stringify(settings));
            } catch {}
        },

        clearUserApiKey() {
            try {
                const settings = JSON.parse(localStorage.getItem('ls_user_settings') || '{}');
                settings.api_key = '';
                settings.api_base = '';
                settings.use_custom_key = false;
                localStorage.setItem('ls_user_settings', JSON.stringify(settings));
            } catch {}
        },

        getUserSettings() {
            try {
                return JSON.parse(localStorage.getItem('ls_user_settings') || '{}');
            } catch { return {}; }
        },

        setUserSettings(settings) {
            const existing = this.getUserSettings();
            const merged = { ...existing, ...settings };
            localStorage.setItem('ls_user_settings', JSON.stringify(merged));
        },

        // 从 localStorage 恢复 session
        async restoreSession() {
            if (!this.supabase) return null;
            try {
                const { data, error } = await this.supabase.auth.getSession();
                if (error || !data.session) {
                    // 尝试从 localStorage 恢复
                    const saved = localStorage.getItem('ls_session');
                    if (saved) {
                        const parsed = JSON.parse(saved);
                        this.currentUser = parsed.user || null;
                        return this.currentUser;
                    }
                    return null;
                }
                this.currentUser = data.session.user;
                localStorage.setItem('ls_session', JSON.stringify(data.session));
                return this.currentUser;
            } catch (e) {
                console.warn('Session restore failed:', e.message);
                return null;
            }
        },

        // 检查是否已登录
        isLoggedIn() {
            return !!this.currentUser;
        },

        // 登出
        async logout() {
            if (this.supabase) {
                await this.supabase.auth.signOut();
            }
            this.currentUser = null;
            localStorage.removeItem('ls_session');
            localStorage.removeItem('ls_user');
        },

        // 重定向到登录页
        goToAuth() {
            window.location.href = '/auth.html';
        },

        // 重定向到主页
        goToApp() {
            window.location.href = '/app.html';
        }
    };

    // ============ API 请求封装 ============
    window.LoveScope.api = {
        /**
         * 通用 API 请求
         * @param {string} path - API 路径 (如 '/api/auth/login')
         * @param {object} options - fetch options
         * @returns {Promise<object>}
         */
        async request(path, options = {}) {
            const headers = {
                'Content-Type': 'application/json',
                ...(options.headers || {})
            };

            // 附带 JWT token（如果有）
            const session = localStorage.getItem('ls_session');
            if (session) {
                try {
                    const parsed = JSON.parse(session);
                    if (parsed.access_token) {
                        headers['Authorization'] = `Bearer ${parsed.access_token}`;
                    }
                } catch { }
            }

            const resp = await fetch(path, { ...options, headers });
            const data = await resp.json().catch(() => ({}));

            if (!resp.ok) {
                const err = new Error(data.error || `请求失败 (${resp.status})`);
                err.status = resp.status;
                err.data = data;
                throw err;
            }

            return data;
        },

        get(path) { return this.request(path, { method: 'GET' }); },
        post(path, body) { return this.request(path, { method: 'POST', body: JSON.stringify(body) }); },
        put(path, body) { return this.request(path, { method: 'PUT', body: JSON.stringify(body) }); },
        del(path) { return this.request(path, { method: 'DELETE' }); }
    };

    console.log(
        '%c💜 LoveScope AI %cv4 %c已就绪',
        'font-size:14px;color:#a78bfa;',
        'color:#9898b0;',
        'color:#545468;'
    );
})();
