import { jsonResponse, verifySessionToken, extractBearerToken } from './_auth.js';

const DEFAULT_REPO = 'toto914801377-blip/gravity-room-menu';
const DEFAULT_BRANCH = 'main';

function bumpVersion(oldVersion) {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000); // 北京时间 UTC+8
  const prefix = `${now.getUTCFullYear()}.${now.getUTCMonth() + 1}`;
  const m = String(oldVersion || '').match(/^(\d{4}\.\d{1,2})\.(\d+)$/);
  if (m && m[1] === prefix) {
    return `${prefix}.${Number(m[2]) + 1}`;
  }
  return `${prefix}.1`;
}

function isSafeImagePath(p) {
  return /^images\/(drinks|food)\/[a-zA-Z0-9_-]+\.(webp|jpg|jpeg|png)$/.test(String(p || ''));
}

async function ghApi(repo, token, endpoint, options = {}) {
  const res = await fetch(`https://api.github.com/repos/${repo}${endpoint}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'gravity-room-menu-admin',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const msg = data?.message || `GitHub API HTTP ${res.status}`;
    throw new Error(`${msg} (${endpoint})`);
  }
  return data;
}

/**
 * POST /api/publish — 原子化单次提交：同时上传全部变更图片 + 双份 menu-config.json，
 * 自动触发一次 Cloudflare Pages 重新部署（约 20 秒全球生效）。
 */
export async function onRequestPost({ request, env }) {
  if (!env.ADMIN_PASSWORD || !env.GITHUB_TOKEN) {
    return jsonResponse(
      {
        ok: false,
        error: 'Cloudflare Pages 环境变量尚未配置完整（需要 ADMIN_PASSWORD 与 GITHUB_TOKEN）。',
      },
      503
    );
  }

  const token = extractBearerToken(request);
  const authorized = await verifySessionToken(token, env.ADMIN_PASSWORD);
  if (!authorized) {
    return jsonResponse({ ok: false, error: '登录已过期或未授权，请重新输入门店密码' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: '提交数据解析失败' }, 400);
  }

  const config = body?.config;
  const uploads = Array.isArray(body?.uploads) ? body.uploads : [];

  if (!config || !config.drinks || !Array.isArray(config.drinks.pages) || !config.food) {
    return jsonResponse({ ok: false, error: '菜单配置结构不完整' }, 400);
  }

  if (config.drinks.pages.length === 0) {
    return jsonResponse({ ok: false, error: '酒单至少需要保留 1 页' }, 400);
  }

  // 安全校验所有上传文件路径与大小
  for (const item of uploads) {
    if (!isSafeImagePath(item?.path) || typeof item?.base64 !== 'string' || item.base64.length < 32) {
      return jsonResponse({ ok: false, error: `非法图片路径或内容：${item?.path || '未知'}` }, 400);
    }
    // 单张压缩后 WebP 限制在 1.5MB 以内，防止误传超大未压缩文件
    if (item.base64.length > 2_100_000) {
      return jsonResponse({ ok: false, error: `图片 ${item.path} 体积过大，请重新选择` }, 400);
    }
  }

  const repo = env.GITHUB_REPO || DEFAULT_REPO;
  const branch = env.GITHUB_BRANCH || DEFAULT_BRANCH;
  const ghToken = env.GITHUB_TOKEN;

  try {
    // 1. 获取当前分支最新 Commit 与 Tree SHA
    const refData = await ghApi(repo, ghToken, `/git/ref/heads/${branch}`);
    const latestCommitSha = refData.object.sha;
    const commitData = await ghApi(repo, ghToken, `/git/commits/${latestCommitSha}`);
    const baseTreeSha = commitData.tree.sha;

    // 2. 自动递增版本号，并整理酒单页码顺序
    const nextVersion = bumpVersion(config.version);
    const normalizedConfig = {
      ...config,
      version: nextVersion,
      drinks: {
        ...config.drinks,
        widthCm: Number(config.drinks.widthCm) || 20,
        pages: config.drinks.pages.map((p, idx) => ({
          order: idx + 1,
          title: String(p.title || `第 ${idx + 1} 页`).trim(),
          image: String(p.image || '').replace(/^\.?\//, ''),
          heightCm: Number(Number(p.heightCm).toFixed(1)) || Number((13 + idx * 1.5).toFixed(1)),
        })),
      },
    };
    const configText = JSON.stringify(normalizedConfig, null, 2) + '\n';

    // 3. 并行创建所有新图片 Blob + 配置文件 Blob
    const treeEntries = [];

    const uploadedBlobs = await Promise.all(
      uploads.map(async (item) => {
        const blob = await ghApi(repo, ghToken, '/git/blobs', {
          method: 'POST',
          body: { content: item.base64, encoding: 'base64' },
        });
        return {
          path: `public/${item.path}`,
          mode: '100644',
          type: 'blob',
          sha: blob.sha,
        };
      })
    );
    treeEntries.push(...uploadedBlobs);

    const configBlob = await ghApi(repo, ghToken, '/git/blobs', {
      method: 'POST',
      body: { content: configText, encoding: 'utf-8' },
    });
    treeEntries.push(
      { path: 'menu-config.json', mode: '100644', type: 'blob', sha: configBlob.sha },
      { path: 'public/menu-config.json', mode: '100644', type: 'blob', sha: configBlob.sha }
    );

    // 4. 基于原 Tree 创建新 Tree -> 新 Commit -> 推进分支指针（单次原子发布）
    const newTree = await ghApi(repo, ghToken, '/git/trees', {
      method: 'POST',
      body: { base_tree: baseTreeSha, tree: treeEntries },
    });

    const summary =
      uploads.length > 0
        ? `chore(admin): 手机端更新 ${uploads.length} 张菜单图并升级至 v${nextVersion}`
        : `chore(admin): 手机端更新菜单配置并升级至 v${nextVersion}`;

    const newCommit = await ghApi(repo, ghToken, '/git/commits', {
      method: 'POST',
      body: {
        message: summary,
        tree: newTree.sha,
        parents: [latestCommitSha],
      },
    });

    await ghApi(repo, ghToken, `/git/refs/heads/${branch}`, {
      method: 'PATCH',
      body: { sha: newCommit.sha },
    });

    return jsonResponse({
      ok: true,
      version: nextVersion,
      commitSha: newCommit.sha.slice(0, 7),
      uploadedCount: uploads.length,
      config: normalizedConfig,
    });
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: `发布失败：${err.message || '未知错误'}`,
      },
      500
    );
  }
}
