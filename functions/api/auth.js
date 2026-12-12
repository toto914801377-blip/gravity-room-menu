import {
  jsonResponse,
  verifyPassword,
  createSessionToken,
  verifySessionToken,
  extractBearerToken,
} from './_auth.js';

/**
 * GET /api/auth — 检查当前会话与环境变量就绪状态
 */
export async function onRequestGet({ request, env }) {
  const configured = Boolean(env.ADMIN_PASSWORD && env.GITHUB_TOKEN);
  const token = extractBearerToken(request);
  const authenticated =
    configured && token ? await verifySessionToken(token, env.ADMIN_PASSWORD) : false;

  return jsonResponse({
    ok: true,
    configured,
    missing: {
      ADMIN_PASSWORD: !env.ADMIN_PASSWORD,
      GITHUB_TOKEN: !env.GITHUB_TOKEN,
    },
    authenticated,
  });
}

/**
 * POST /api/auth — 校验门店口令并签发 12 小时管理令牌
 */
export async function onRequestPost({ request, env }) {
  if (!env.ADMIN_PASSWORD) {
    return jsonResponse(
      {
        ok: false,
        error: '后台尚未配置 ADMIN_PASSWORD 环境变量，请先在 Cloudflare Pages 设置中添加。',
      },
      503
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: '请求格式无效' }, 400);
  }

  const password = String(body?.password || '').trim();
  const matched = await verifyPassword(password, env.ADMIN_PASSWORD);

  if (!matched) {
    return jsonResponse({ ok: false, error: '门店管理密码不正确，请重试' }, 401);
  }

  const token = await createSessionToken(env.ADMIN_PASSWORD);
  return jsonResponse({
    ok: true,
    token,
    githubReady: Boolean(env.GITHUB_TOKEN),
  });
}
