/* ==========================================================================
   GRAVITY ROOM · 质引力 — 手机端门店管理后台逻辑
   支持：相册直选 -> 手机本地压缩高清 WebP -> 增删排序改名 -> 一键原子发布
   ========================================================================== */

(() => {
  'use strict';

  const SESSION_KEY = 'gravity_admin_token';

  const loginScreen = document.getElementById('loginScreen');
  const setupNotice = document.getElementById('setupNotice');
  const loginForm = document.getElementById('loginForm');
  const passwordInput = document.getElementById('passwordInput');
  const loginBtn = document.getElementById('loginBtn');
  const loginError = document.getElementById('loginError');

  const adminApp = document.getElementById('adminApp');
  const versionChip = document.getElementById('versionChip');
  const logoutBtn = document.getElementById('logoutBtn');
  const statusBanner = document.getElementById('statusBanner');

  const tabBtns = Array.from(document.querySelectorAll('.tab-btn'));
  const panelDrinks = document.getElementById('panelDrinks');
  const panelFood = document.getElementById('panelFood');

  const drinksList = document.getElementById('drinksList');
  const foodList = document.getElementById('foodList');
  const autoHeightBtn = document.getElementById('autoHeightBtn');
  const addDrinkBtn = document.getElementById('addDrinkBtn');

  const publishSummary = document.getElementById('publishSummary');
  const publishBtn = document.getElementById('publishBtn');
  const hiddenFileInput = document.getElementById('hiddenFileInput');

  let authToken = sessionStorage.getItem(SESSION_KEY) || '';
  let config = null;
  let originalSnapshot = '';
  // key: 'images/drinks/drink_06.webp', value: { base64, previewUrl, origKB, outKB, format }
  const pendingUploads = new Map();
  let pendingFileTarget = null; // { targetPath, onDone }
  let isPublishing = false;

  /* ------------------------------------------------------------------------
     1. 手机浏览器端高清 WebP 压缩引擎（宽度上限 1600px，体积自动控制在 340KB 内）
     ------------------------------------------------------------------------ */
  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      if (typeof createImageBitmap === 'function') {
        createImageBitmap(file)
          .then((bmp) => resolve({ source: bmp, width: bmp.width, height: bmp.height, cleanup: () => bmp.close() }))
          .catch(() => fallbackLoad());
      } else {
        fallbackLoad();
      }

      function fallbackLoad() {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          resolve({
            source: img,
            width: img.naturalWidth,
            height: img.naturalHeight,
            cleanup: () => URL.revokeObjectURL(url),
          });
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error('无法读取所选图片，请换一张 JPG/PNG 重试'));
        };
        img.src = url;
      }
    });
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    });
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const comma = dataUrl.indexOf(',');
        resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
      };
      reader.onerror = () => reject(new Error('图片编码失败'));
      reader.readAsDataURL(blob);
    });
  }

  async function compressImageInBrowser(file, maxWidth = 1600, maxKB = 345) {
    const loaded = await loadImageFromFile(file);
    try {
      const scale = loaded.width > maxWidth ? maxWidth / loaded.width : 1;
      const outW = Math.max(1, Math.round(loaded.width * scale));
      const outH = Math.max(1, Math.round(loaded.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(loaded.source, 0, 0, outW, outH);

      // 检测当前手机浏览器是否原生支持 WebP 编码；若老款 iOS 不支持则优雅回退高压缩 JPEG
      let mime = 'image/webp';
      const probe = await canvasToBlob(canvas, 'image/webp', 0.85);
      if (!probe || probe.type !== 'image/webp') {
        mime = 'image/jpeg';
      }

      let quality = 0.9;
      let blob = null;
      while (quality >= 0.7) {
        blob = await canvasToBlob(canvas, mime, quality);
        if (blob && blob.size <= maxKB * 1024) break;
        quality = Number((quality - 0.04).toFixed(2));
      }

      if (!blob) throw new Error('图片压缩失败');
      const base64 = await blobToBase64(blob);
      const previewUrl = URL.createObjectURL(blob);

      return {
        base64,
        previewUrl,
        origKB: Math.round(file.size / 1024),
        outKB: (blob.size / 1024).toFixed(1),
        width: outW,
        height: outH,
        format: mime === 'image/webp' ? 'WebP' : 'JPG',
      };
    } finally {
      loaded.cleanup();
    }
  }

  /* ------------------------------------------------------------------------
     2. 工具函数与状态管理
     ------------------------------------------------------------------------ */
  function showBanner(type, html) {
    statusBanner.className = `status-banner ${type === 'error' ? 'is-error' : 'is-success'}`;
    statusBanner.innerHTML = html;
    statusBanner.hidden = false;
  }

  function hideBanner() {
    statusBanner.hidden = true;
  }

  function nextDrinkPath() {
    const used = new Set();
    (config.drinks?.pages || []).forEach((p) => {
      const m = String(p.image || '').match(/drink_(\d+)\./i);
      if (m) used.add(Number(m[1]));
    });
    let num = 1;
    while (used.has(num)) num += 1;
    return `images/drinks/drink_${String(num).padStart(2, '0')}.webp`;
  }

  function hasUnsavedChanges() {
    if (!config) return false;
    return pendingUploads.size > 0 || JSON.stringify(config) !== originalSnapshot;
  }

  function syncPublishBar() {
    const dirty = hasUnsavedChanges();
    const imgCount = pendingUploads.size;
    if (!dirty) {
      publishSummary.textContent = '当前与线上版本一致';
      publishSummary.classList.remove('has-changes');
      publishBtn.disabled = true;
      return;
    }

    const parts = [];
    if (imgCount > 0) parts.push(`${imgCount} 张新图已压缩就绪`);
    if (JSON.stringify(config) !== originalSnapshot) parts.push('配置已调整');
    publishSummary.textContent = `${parts.join(' · ')}，点击右侧发布`;
    publishSummary.classList.add('has-changes');
    publishBtn.disabled = isPublishing;
  }

  function pickPhotoFor(targetPath, onDone) {
    pendingFileTarget = { targetPath, onDone };
    hiddenFileInput.value = '';
    hiddenFileInput.click();
  }

  hiddenFileInput.addEventListener('change', async () => {
    const file = hiddenFileInput.files?.[0];
    if (!file || !pendingFileTarget) return;
    const { targetPath, onDone } = pendingFileTarget;
    pendingFileTarget = null;

    hideBanner();
    try {
      showBanner('success', `⏳ 正在压缩图片「${file.name}」…`);
      const compressed = await compressImageInBrowser(file, 1600, 345);
      const prev = pendingUploads.get(targetPath);
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);

      pendingUploads.set(targetPath, compressed);
      hideBanner();
      if (onDone) onDone(compressed);
      renderAll();
    } catch (err) {
      showBanner('error', `❌ ${err.message || '图片处理失败'}`);
    }
  });

  /* ------------------------------------------------------------------------
     3. 渲染酒单与餐单管理卡片
     ------------------------------------------------------------------------ */
  function getPreviewSrc(imgPath) {
    const pending = pendingUploads.get(imgPath);
    if (pending) return pending.previewUrl;
    if (!imgPath) return '';
    return `../${imgPath}?v=${encodeURIComponent(config.version || '1')}`;
  }

  function renderDrinks() {
    drinksList.innerHTML = '';
    const pages = config.drinks.pages;

    pages.forEach((page, idx) => {
      const pending = pendingUploads.get(page.image);
      const card = document.createElement('article');
      card.className = 'menu-card' + (pending ? ' is-modified' : '');

      const previewSrc = getPreviewSrc(page.image);
      const isNewWithoutImg = page._isNew && !pending;

      card.innerHTML = `
        <div class="card-thumb-wrap">
          ${
            isNewWithoutImg
              ? '<div class="card-thumb-placeholder">请点右侧<br>选择图片</div>'
              : `<img src="${previewSrc}" alt="${page.title}" loading="lazy" />`
          }
          <span class="card-order-tag">第 ${idx + 1} 页</span>
        </div>
        <div class="card-body">
          <div class="card-row">
            <input type="text" class="field-title" value="${escapeAttr(page.title)}" placeholder="阶梯黑条标题" aria-label="标题" />
            <label class="height-wrap">
              <input type="number" step="0.5" min="10" max="40" class="field-height" value="${page.heightCm}" aria-label="物理高度" />
              <span>cm</span>
            </label>
          </div>
          <div class="card-file-meta ${pending ? 'is-ready' : ''}">
            ${
              pending
                ? `已优化：${pending.origKB}KB → ${pending.outKB}KB (${pending.width}×${pending.height} ${pending.format})`
                : page.image
            }
          </div>
          <div class="card-actions">
            <button type="button" class="btn-upload">${isNewWithoutImg ? '选择图片' : '更换图片'}</button>
            <button type="button" class="btn-mini btn-up" ${idx === 0 ? 'disabled' : ''}>上移</button>
            <button type="button" class="btn-mini btn-down" ${idx === pages.length - 1 ? 'disabled' : ''}>下移</button>
            <button type="button" class="btn-mini is-danger btn-del" ${pages.length <= 1 ? 'disabled' : ''}>删除</button>
          </div>
        </div>
      `;

      const titleInput = card.querySelector('.field-title');
      const heightInput = card.querySelector('.field-height');
      const uploadBtn = card.querySelector('.btn-upload');
      const upBtn = card.querySelector('.btn-up');
      const downBtn = card.querySelector('.btn-down');
      const delBtn = card.querySelector('.btn-del');

      titleInput.addEventListener('input', () => {
        page.title = titleInput.value;
        syncPublishBar();
      });

      heightInput.addEventListener('change', () => {
        const val = parseFloat(heightInput.value);
        if (!Number.isNaN(val) && val >= 10 && val <= 40) {
          page.heightCm = Number(val.toFixed(1));
          syncPublishBar();
        }
      });

      uploadBtn.addEventListener('click', () => {
        pickPhotoFor(page.image, () => {
          delete page._isNew;
        });
      });

      upBtn.addEventListener('click', () => {
        if (idx === 0) return;
        [pages[idx - 1], pages[idx]] = [pages[idx], pages[idx - 1]];
        pages.forEach((p, i) => (p.order = i + 1));
        renderAll();
      });

      downBtn.addEventListener('click', () => {
        if (idx >= pages.length - 1) return;
        [pages[idx], pages[idx + 1]] = [pages[idx + 1], pages[idx]];
        pages.forEach((p, i) => (p.order = i + 1));
        renderAll();
      });

      delBtn.addEventListener('click', () => {
        if (pages.length <= 1) return;
        if (!confirm(`确认删除第 ${idx + 1} 页「${page.title}」吗？`)) return;
        pendingUploads.delete(page.image);
        pages.splice(idx, 1);
        pages.forEach((p, i) => (p.order = i + 1));
        renderAll();
      });

      drinksList.appendChild(card);
    });
  }

  function renderFood() {
    foodList.innerHTML = '';
    const items = [
      { label: '餐单封面', ref: config.food.cover },
      ...config.food.panels.map((p, i) => ({ label: `内页第 ${i + 1} 折`, ref: p })),
    ];
    if (config.food.guide) {
      items.push({ label: '店铺指南', ref: config.food.guide });
    }

    items.forEach(({ label, ref }) => {
      const pending = pendingUploads.get(ref.image);
      const card = document.createElement('article');
      card.className = 'menu-card' + (pending ? ' is-modified' : '');

      card.innerHTML = `
        <div class="card-thumb-wrap">
          <img src="${getPreviewSrc(ref.image)}" alt="${ref.title}" loading="lazy" />
          <span class="card-order-tag">${label}</span>
        </div>
        <div class="card-body">
          <div class="card-row">
            <input type="text" class="field-title" value="${escapeAttr(ref.title)}" placeholder="页面名称" aria-label="页面名称" />
          </div>
          <div class="card-file-meta ${pending ? 'is-ready' : ''}">
            ${
              pending
                ? `已优化：${pending.origKB}KB → ${pending.outKB}KB (${pending.width}×${pending.height} ${pending.format})`
                : ref.image
            }
          </div>
          <div class="card-actions">
            <button type="button" class="btn-upload">更换图片</button>
          </div>
        </div>
      `;

      const titleInput = card.querySelector('.field-title');
      const uploadBtn = card.querySelector('.btn-upload');

      titleInput.addEventListener('input', () => {
        ref.title = titleInput.value;
        syncPublishBar();
      });

      uploadBtn.addEventListener('click', () => {
        pickPhotoFor(ref.image);
      });

      foodList.appendChild(card);
    });
  }

  function escapeAttr(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function renderAll() {
    versionChip.textContent = `版本 ${config.version}`;
    renderDrinks();
    renderFood();
    syncPublishBar();
  }

  /* ------------------------------------------------------------------------
     4. 交互操作：新增页、重排等距高度、一键发布上线
     ------------------------------------------------------------------------ */
  autoHeightBtn.addEventListener('click', () => {
    config.drinks.pages.forEach((p, i) => {
      p.heightCm = Number((13.0 + i * 1.5).toFixed(1));
    });
    renderAll();
    showBanner('success', '已按 13.0cm 起每页递增 1.5cm 自动重排全部物理高度，别忘了点击底部「一键发布上线」。');
  });

  addDrinkBtn.addEventListener('click', () => {
    const pages = config.drinks.pages;
    const maxH = pages.reduce((acc, p) => Math.max(acc, Number(p.heightCm) || 13), 11.5);
    const newPath = nextDrinkPath();
    const nextOrder = pages.length + 1;
    const newPage = {
      order: nextOrder,
      title: `新增酒单页 ${nextOrder}`,
      image: newPath,
      heightCm: Number((maxH + 1.5).toFixed(1)),
      _isNew: true,
    };
    pages.push(newPage);
    renderAll();
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  });

  publishBtn.addEventListener('click', async () => {
    if (isPublishing || !hasUnsavedChanges()) return;

    const missingImgPage = config.drinks.pages.find((p) => p._isNew && !pendingUploads.has(p.image));
    if (missingImgPage) {
      showBanner('error', `⚠️ 「${missingImgPage.title}」还没有选择图片，请先点「选择图片」或删除该页。`);
      return;
    }

    isPublishing = true;
    publishBtn.disabled = true;
    const oldText = publishBtn.textContent;
    publishBtn.textContent = '发布中…';
    hideBanner();

    try {
      const cleanConfig = JSON.parse(JSON.stringify(config));
      cleanConfig.drinks.pages.forEach((p) => delete p._isNew);

      const uploads = Array.from(pendingUploads.entries()).map(([path, data]) => ({
        path,
        base64: data.base64,
      }));

      const res = await fetch('/api/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ config: cleanConfig, uploads }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (res.status === 401) {
          logout();
          loginError.textContent = data.error || '登录已过期，请重新输入密码';
          return;
        }
        throw new Error(data.error || `发布失败 (HTTP ${res.status})`);
      }

      // 发布成功：清理待上传队列并刷新当前版本快照
      pendingUploads.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
      pendingUploads.clear();

      config = data.config;
      originalSnapshot = JSON.stringify(config);
      renderAll();

      showBanner(
        'success',
        `✅ 发布成功！版本号已升至 <strong>${data.version}</strong>（更新 ${data.uploadedCount} 张图片），约 20 秒后生效，老客人扫码将自动刷新。<a href="../" target="_blank" rel="noopener">打开线上菜单 →</a>`
      );
    } catch (err) {
      showBanner('error', `❌ ${err.message || '网络异常，发布失败，请重试'}`);
    } finally {
      isPublishing = false;
      publishBtn.textContent = oldText;
      syncPublishBar();
    }
  });

  // Tab 切换
  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      tabBtns.forEach((b) => {
        const active = b.dataset.tab === tab;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      panelDrinks.classList.toggle('is-active', tab === 'drinks');
      panelFood.classList.toggle('is-active', tab === 'food');
    });
  });

  /* ------------------------------------------------------------------------
     5. 登录鉴权与初始化加载
     ------------------------------------------------------------------------ */
  function logout() {
    authToken = '';
    sessionStorage.removeItem(SESSION_KEY);
    adminApp.hidden = true;
    loginScreen.hidden = false;
    passwordInput.value = '';
  }

  logoutBtn.addEventListener('click', logout);

  async function enterAdmin() {
    try {
      const res = await fetch(`../menu-config.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('无法读取 menu-config.json');
      config = await res.json();
      originalSnapshot = JSON.stringify(config);
      loginScreen.hidden = true;
      adminApp.hidden = false;
      renderAll();
    } catch (err) {
      loginError.textContent = err.message || '加载菜单配置失败';
    }
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = passwordInput.value.trim();
    if (!password) return;

    loginError.textContent = '';
    loginBtn.disabled = true;
    loginBtn.textContent = '验证中…';

    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '密码验证失败');
      }
      authToken = data.token;
      sessionStorage.setItem(SESSION_KEY, authToken);
      await enterAdmin();
      if (!data.githubReady) {
        showBanner('error', '⚠️ 已进入后台，但 Cloudflare 环境变量尚未填写 GITHUB_TOKEN，暂无法一键发布。');
      }
    } catch (err) {
      loginError.textContent = err.message || '无法连接验证服务，请确认已部署至 Cloudflare Pages';
    } finally {
      loginBtn.disabled = false;
      loginBtn.textContent = '进入管理后台';
    }
  });

  async function init() {
    try {
      const res = await fetch('/api/auth', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
        cache: 'no-store',
      });
      if (res.ok) {
        const state = await res.json();
        setupNotice.hidden = Boolean(state.configured);
        if (state.authenticated) {
          await enterAdmin();
          return;
        }
      }
    } catch {
      // 本地静态预览无 /api 时展示登录界面
    }
    loginScreen.hidden = false;
  }

  init();
})();
