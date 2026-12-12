/* ==========================================================================
   GRAVITY ROOM · 质引力 — 交互核心逻辑（100% 由 menu-config.json 驱动）
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     1. 兜底默认配置（仅在极端无法读取 menu-config.json 时启用）
     ------------------------------------------------------------------------ */
  const FALLBACK_CONFIG = {
    version: '2026.12.1',
    brand: 'GRAVITY ROOM · 质引力',
    tableBackground: 'images/table-bg.webp',
    drinks: {
      widthCm: 20,
      pages: [
        { order: 1, title: '封面', image: 'images/drinks/drink_01.webp', heightCm: 13.0 },
        { order: 2, title: '创意咖啡 / 无酒精特调', image: 'images/drinks/drink_02.webp', heightCm: 14.5 },
        { order: 3, title: '小众经典', image: 'images/drinks/drink_03.webp', heightCm: 16.0 },
        { order: 4, title: '好奇心选集', image: 'images/drinks/drink_04.webp', heightCm: 17.5 },
        { order: 5, title: '十年之选', image: 'images/drinks/drink_05.webp', heightCm: 19.0 },
        { order: 6, title: '季节上新 · 液态共振', image: 'images/drinks/drink_06.webp', heightCm: 20.5 },
        { order: 7, title: '精酿啤酒', image: 'images/drinks/drink_07.webp', heightCm: 22.0 },
        { order: 8, title: '自然酒 1', image: 'images/drinks/drink_08.webp', heightCm: 23.5 },
        { order: 9, title: '自然酒 2', image: 'images/drinks/drink_09.webp', heightCm: 25.0 },
        { order: 10, title: '单一麦芽威士忌', image: 'images/drinks/drink_10.webp', heightCm: 26.5 },
      ],
    },
    food: {
      cover: { title: '餐单封面', image: 'images/food/food_01.webp' },
      panels: [
        { order: 1, title: '先来一点 · 一起吃', image: 'images/food/food_02.webp' },
        { order: 2, title: '炉火与热锅 · 毕节这一口', image: 'images/food/food_03.webp' },
        { order: 3, title: '一碗一盘 · 最后一点甜', image: 'images/food/food_04.webp' },
      ],
      guide: { title: '店铺指南', image: 'images/food/food_05.webp' },
    },
  };

  function resolveAssetUrl(relativePath, version) {
    const clean = String(relativePath || '').replace(/^\.?\//, '');
    const v = encodeURIComponent(version || '1');
    return `./${clean}?v=${v}`;
  }

  async function loadMenuConfig() {
    try {
      const res = await fetch('./menu-config.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !data.drinks || !Array.isArray(data.drinks.pages) || !data.food) {
        throw new Error('Invalid config structure');
      }
      return data;
    } catch {
      return FALLBACK_CONFIG;
    }
  }

  const zoomResetBtn = document.getElementById('zoomResetBtn');
  let activeZoomController = null;

  function syncZoomResetButton(controller) {
    if (controller && controller.isZoomed()) {
      activeZoomController = controller;
      zoomResetBtn.classList.add('is-visible');
    } else if (!activeZoomController || activeZoomController === controller) {
      activeZoomController = null;
      zoomResetBtn.classList.remove('is-visible');
    }
  }

  zoomResetBtn.addEventListener('click', () => {
    if (activeZoomController) {
      activeZoomController.reset(true);
    }
  });

  /* ------------------------------------------------------------------------
     2. 通用双指捏合 + 双击局部放大 + 单指平移引擎（60fps）
     ------------------------------------------------------------------------ */
  class ZoomController {
    constructor(viewport, canvas, options = {}) {
      this.viewport = viewport;
      this.canvas = canvas;
      this.minScale = 1;
      this.maxScale = options.maxScale || 3.6;
      this.doubleTapScale = options.doubleTapScale || 2.35;
      this.canDoubleTap = options.canDoubleTap || (() => true);
      this.onScaleChange = options.onScaleChange || (() => {});

      this.scale = 1;
      this.tx = 0;
      this.ty = 0;

      this.pinching = false;
      this.panning = false;
      this.pinchStartDist = 0;
      this.pinchStartScale = 1;
      this.pinchStartTx = 0;
      this.pinchStartTy = 0;
      this.pinchMidX = 0;
      this.pinchMidY = 0;

      this.panStartX = 0;
      this.panStartY = 0;
      this.panOriginTx = 0;
      this.panOriginTy = 0;

      this.lastTapTime = 0;
      this.lastTapX = 0;
      this.lastTapY = 0;
      this.tapMoved = false;

      this.mouseDragging = false;

      this._bindEvents();
    }

    isZoomed() {
      return this.scale > 1.03;
    }

    isPinching() {
      return this.pinching;
    }

    clampTranslation(tx, ty, scale) {
      if (scale <= 1.001) return { tx: 0, ty: 0 };
      const vpRect = this.viewport.getBoundingClientRect();
      const maxX = (vpRect.width * (scale - 1)) / 2 + 24;
      const maxY = (vpRect.height * (scale - 1)) / 2 + 40;
      return {
        tx: Math.max(-maxX, Math.min(maxX, tx)),
        ty: Math.max(-maxY, Math.min(maxY, ty)),
      };
    }

    apply(animate = false) {
      if (animate) {
        this.canvas.classList.add('is-animating');
      } else {
        this.canvas.classList.remove('is-animating');
      }
      this.canvas.style.transform = `translate3d(${this.tx.toFixed(2)}px, ${this.ty.toFixed(2)}px, 0) scale(${this.scale.toFixed(4)})`;
      syncZoomResetButton(this);
      this.onScaleChange(this.scale);
    }

    reset(animate = true) {
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
      this.apply(animate);
    }

    zoomAtPoint(clientX, clientY, targetScale) {
      const vpRect = this.viewport.getBoundingClientRect();
      const cx = vpRect.left + vpRect.width / 2;
      const cy = vpRect.top + vpRect.height / 2;

      const nextScale = Math.max(this.minScale, Math.min(this.maxScale, targetScale));
      if (nextScale <= 1.02) {
        this.reset(true);
        return;
      }

      const relX = (clientX - cx - this.tx) / this.scale;
      const relY = (clientY - cy - this.ty) / this.scale;
      const rawTx = (clientX - cx) - relX * nextScale;
      const rawTy = (clientY - cy) - relY * nextScale;
      const clamped = this.clampTranslation(rawTx, rawTy, nextScale);

      this.scale = nextScale;
      this.tx = clamped.tx;
      this.ty = clamped.ty;
      this.apply(true);
    }

    _dist(t1, t2) {
      return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    }

    _bindEvents() {
      this.viewport.addEventListener('touchstart', (e) => {
        if (e.touches.length === 2) {
          e.preventDefault();
          this.pinching = true;
          this.panning = false;
          this.tapMoved = true;
          const [t1, t2] = e.touches;
          this.pinchStartDist = this._dist(t1, t2) || 1;
          this.pinchStartScale = this.scale;
          this.pinchStartTx = this.tx;
          this.pinchStartTy = this.ty;
          this.pinchMidX = (t1.clientX + t2.clientX) / 2;
          this.pinchMidY = (t1.clientY + t2.clientY) / 2;
          this.canvas.classList.remove('is-animating');
        } else if (e.touches.length === 1) {
          this.tapMoved = false;
          const t = e.touches[0];
          this.panStartX = t.clientX;
          this.panStartY = t.clientY;
          if (this.isZoomed()) {
            this.panning = true;
            this.panOriginTx = this.tx;
            this.panOriginTy = this.ty;
            this.canvas.classList.remove('is-animating');
          }
        }
      }, { passive: false });

      this.viewport.addEventListener('touchmove', (e) => {
        if (this.pinching && e.touches.length === 2) {
          e.preventDefault();
          const [t1, t2] = e.touches;
          const dist = this._dist(t1, t2);
          const ratio = dist / this.pinchStartDist;
          const nextScale = Math.max(0.92, Math.min(this.maxScale, this.pinchStartScale * ratio));

          const midX = (t1.clientX + t2.clientX) / 2;
          const midY = (t1.clientY + t2.clientY) / 2;
          const vpRect = this.viewport.getBoundingClientRect();
          const cx = vpRect.left + vpRect.width / 2;
          const cy = vpRect.top + vpRect.height / 2;

          const anchorX = (this.pinchMidX - cx - this.pinchStartTx) / this.pinchStartScale;
          const anchorY = (this.pinchMidY - cy - this.pinchStartTy) / this.pinchStartScale;

          const rawTx = (midX - cx) - anchorX * nextScale;
          const rawTy = (midY - cy) - anchorY * nextScale;

          this.scale = nextScale;
          if (nextScale > 1) {
            const clamped = this.clampTranslation(rawTx, rawTy, nextScale);
            this.tx = clamped.tx;
            this.ty = clamped.ty;
          } else {
            this.tx = 0;
            this.ty = 0;
          }
          this.apply(false);
          return;
        }

        if (e.touches.length === 1) {
          const t = e.touches[0];
          const dx = t.clientX - this.panStartX;
          const dy = t.clientY - this.panStartY;
          if (Math.hypot(dx, dy) > 8) {
            this.tapMoved = true;
          }
          if (this.panning && this.isZoomed()) {
            e.preventDefault();
            const clamped = this.clampTranslation(this.panOriginTx + dx, this.panOriginTy + dy, this.scale);
            this.tx = clamped.tx;
            this.ty = clamped.ty;
            this.apply(false);
          }
        }
      }, { passive: false });

      this.viewport.addEventListener('touchend', (e) => {
        if (this.pinching && e.touches.length < 2) {
          this.pinching = false;
          if (this.scale < 1.06) {
            this.reset(true);
          } else {
            const clamped = this.clampTranslation(this.tx, this.ty, this.scale);
            this.tx = clamped.tx;
            this.ty = clamped.ty;
            this.apply(true);
          }
          return;
        }

        this.panning = false;

        if (e.touches.length === 0 && !this.tapMoved && e.changedTouches.length === 1) {
          const target = e.target;
          if (!this.canDoubleTap(target)) return;

          const t = e.changedTouches[0];
          const now = Date.now();
          const dt = now - this.lastTapTime;
          const dist = Math.hypot(t.clientX - this.lastTapX, t.clientY - this.lastTapY);

          if (dt < 300 && dist < 34) {
            this.lastTapTime = 0;
            if (this.isZoomed()) {
              this.reset(true);
            } else {
              this.zoomAtPoint(t.clientX, t.clientY, this.doubleTapScale);
            }
          } else {
            this.lastTapTime = now;
            this.lastTapX = t.clientX;
            this.lastTapY = t.clientY;
          }
        }
      }, { passive: true });

      this.viewport.addEventListener('dblclick', (e) => {
        if (!this.canDoubleTap(e.target)) return;
        e.preventDefault();
        if (this.isZoomed()) {
          this.reset(true);
        } else {
          this.zoomAtPoint(e.clientX, e.clientY, this.doubleTapScale);
        }
      });

      this.viewport.addEventListener('wheel', (e) => {
        if (!e.ctrlKey && !e.metaKey && !this.isZoomed()) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.14 : 0.88;
        this.zoomAtPoint(e.clientX, e.clientY, this.scale * factor);
      }, { passive: false });

      this.viewport.addEventListener('mousedown', (e) => {
        if (!this.isZoomed() || e.button !== 0) return;
        this.mouseDragging = true;
        this.panStartX = e.clientX;
        this.panStartY = e.clientY;
        this.panOriginTx = this.tx;
        this.panOriginTy = this.ty;
        this.canvas.classList.remove('is-animating');
      });

      window.addEventListener('mousemove', (e) => {
        if (!this.mouseDragging) return;
        const dx = e.clientX - this.panStartX;
        const dy = e.clientY - this.panStartY;
        const clamped = this.clampTranslation(this.panOriginTx + dx, this.panOriginTy + dy, this.scale);
        this.tx = clamped.tx;
        this.ty = clamped.ty;
        this.apply(false);
      });

      window.addEventListener('mouseup', () => {
        this.mouseDragging = false;
      });
    }
  }

  /* ------------------------------------------------------------------------
     3. 门店酒单控制器（自动依据 menu-config.json 增减页数、重算物理比例与阶梯热区）
     ------------------------------------------------------------------------ */
  class DrinksMenu {
    constructor(config) {
      this.stage = document.getElementById('sheetsStage');
      this.dock = document.getElementById('flippedDock');
      this.dockPages = document.getElementById('dockPages');
      this.dockHint = document.getElementById('dockHint');
      this.dockCoverBtn = document.getElementById('dockCoverBtn');
      this.whisper = document.getElementById('drinksWhisper');

      this.currentIndex = 0;
      this.pages = [];
      this.sheets = [];
      this.staggerTimers = [];

      this.zoom = new ZoomController(
        document.getElementById('drinksZoomViewport'),
        document.getElementById('drinksZoomCanvas'),
        {
          maxScale: 3.6,
          doubleTapScale: 2.35,
          canDoubleTap: (target) => {
            if (!target) return true;
            return !target.closest('.sheet-tab-hotspot, .flipped-dock, button');
          },
        }
      );

      this.renderFromConfig(config);
      this._bindInteractions();
    }

    renderFromConfig(config) {
      this._clearStaggerTimers();
      this.zoom.reset(false);
      this.currentIndex = 0;
      this.sheets = [];
      this.stage.innerHTML = '';

      const widthCm = Number(config.drinks?.widthCm) || 20;
      const version = config.version || '1';
      const sortedPages = [...(config.drinks?.pages || [])].sort(
        (a, b) => (a.order ?? 999) - (b.order ?? 999)
      );
      this.pages = sortedPages;

      if (sortedPages.length === 0) return;

      // 自动计算最长页比例与石板整体高宽比（增减任意页数都不溢出、不裁切）
      const maxHeightCm = Math.max(...sortedPages.map((p) => Number(p.heightCm) || 13));
      const maxRatio = maxHeightCm / widthCm;
      // 石板上下边距 + 顶部双钉装帧区约占 0.175W
      const boardTotalRatio = maxRatio + 0.175;

      document.documentElement.style.setProperty('--sheets-max-ratio', maxRatio.toFixed(4));
      document.documentElement.style.setProperty('--board-total-ratio', boardTotalRatio.toFixed(4));

      const frag = document.createDocumentFragment();
      const baseZ = sortedPages.length + 20;

      sortedPages.forEach((page, idx) => {
        const heightCm = Number(page.heightCm) || (13 + idx * 1.5);
        const sheet = document.createElement('div');
        sheet.className = 'drink-sheet' + (idx === 0 ? ' is-current' : '');
        sheet.dataset.index = String(idx);
        sheet.style.setProperty('--ratio', (heightCm / widthCm).toFixed(4));
        sheet.style.zIndex = String(baseZ - idx);

        const img = document.createElement('img');
        img.src = resolveAssetUrl(page.image, version);
        img.alt = page.title || `第 ${idx + 1} 页`;
        img.draggable = false;
        img.decoding = 'async';
        if (idx <= 2) {
          img.loading = 'eager';
        }
        sheet.appendChild(img);

        // 根据与上一页的真实高度差自动计算底部阶梯黑条热区（严格不越界，杜绝遮挡）
        if (idx > 0) {
          const prevHeightCm = Number(sortedPages[idx - 1].heightCm) || (heightCm - 1.5);
          const stepCm = Math.max(0.8, heightCm - prevHeightCm);
          const safeStepRatio = (stepCm / widthCm) * 0.94;

          const hotspot = document.createElement('button');
          hotspot.type = 'button';
          hotspot.className = 'sheet-tab-hotspot';
          hotspot.style.setProperty('--step-ratio', safeStepRatio.toFixed(4));
          hotspot.setAttribute('aria-label', `直达${page.title}`);
          hotspot.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.zoom.isZoomed() || this._wasDragging) return;
            this.jumpTo(idx);
          });
          sheet.appendChild(hotspot);
        }

        frag.appendChild(sheet);
        this.sheets.push(sheet);
      });

      this.stage.appendChild(frag);
      this._updateDock();
    }

    _clearStaggerTimers() {
      this.staggerTimers.forEach((id) => clearTimeout(id));
      this.staggerTimers = [];
    }

    _dismissWhisper() {
      if (this.whisper) {
        this.whisper.classList.add('is-hidden');
      }
    }

    _updateCurrentClass() {
      this.sheets.forEach((el, idx) => {
        el.classList.toggle('is-current', idx === this.currentIndex);
      });
    }

    _updateDock() {
      const count = this.currentIndex;
      this.dock.classList.toggle('has-flipped', count > 0);
      this.dockCoverBtn.classList.toggle('is-visible', count >= 2);

      const visualLayers = Math.min(count, 5);
      this.dockPages.innerHTML = '';
      for (let i = 0; i < visualLayers; i++) {
        const edge = document.createElement('span');
        edge.className = 'dock-paper-edge';
        const shrink = (visualLayers - 1 - i) * 0.45;
        edge.style.width = `${(100 - shrink).toFixed(2)}%`;
        this.dockPages.appendChild(edge);
      }

      if (count > 0 && this.pages[count - 1]) {
        const prevTitle = String(this.pages[count - 1].title || '').split(' ')[0];
        this.dockHint.textContent = `翻回 · ${prevTitle}`;
      }
    }

    jumpTo(targetIndex, staggerMs = 60) {
      const clamped = Math.max(0, Math.min(this.pages.length - 1, targetIndex));
      if (clamped === this.currentIndex) return;

      this._dismissWhisper();
      this._clearStaggerTimers();

      if (this.zoom.isZoomed()) {
        this.zoom.reset(true);
      }

      const from = this.currentIndex;
      this.currentIndex = clamped;
      this._updateCurrentClass();

      if (clamped > from) {
        for (let i = from; i < clamped; i++) {
          const delay = (i - from) * staggerMs;
          const timer = setTimeout(() => {
            this.sheets[i].style.transform = '';
            this.sheets[i].classList.remove('is-dragging');
            this.sheets[i].classList.add('is-flipped');
          }, delay);
          this.staggerTimers.push(timer);
        }
      } else {
        for (let i = from - 1; i >= clamped; i--) {
          const delay = (from - 1 - i) * Math.min(staggerMs, 48);
          const timer = setTimeout(() => {
            this.sheets[i].style.transform = '';
            this.sheets[i].classList.remove('is-dragging');
            this.sheets[i].classList.remove('is-flipped');
          }, delay);
          this.staggerTimers.push(timer);
        }
      }

      this._updateDock();
    }

    next() {
      if (this.currentIndex < this.pages.length - 1) {
        this.jumpTo(this.currentIndex + 1, 60);
      }
    }

    prev() {
      if (this.currentIndex > 0) {
        this.jumpTo(this.currentIndex - 1, 50);
      }
    }

    _bindInteractions() {
      this.dock.addEventListener('click', (e) => {
        if (e.target.closest('#dockCoverBtn')) return;
        e.stopPropagation();
        this.prev();
      });

      this.dock.addEventListener('keydown', (e) => {
        if (e.target.closest('#dockCoverBtn')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.prev();
        }
      });

      this.dockCoverBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.jumpTo(0, 42);
      });

      let startX = 0;
      let startY = 0;
      let startTime = 0;
      let tracking = false;
      let direction = null;
      let activeSheet = null;
      this._wasDragging = false;

      const onGestureStart = (x, y) => {
        if (this.zoom.isZoomed() || this.zoom.isPinching()) return;
        startX = x;
        startY = y;
        startTime = performance.now();
        tracking = true;
        direction = null;
        activeSheet = this.sheets[this.currentIndex];
        this._wasDragging = false;
      };

      const onGestureMove = (x, y, preventDefaultFn) => {
        if (!tracking) return;
        if (this.zoom.isZoomed() || this.zoom.isPinching()) {
          onGestureCancel();
          return;
        }

        const dx = x - startX;
        const dy = y - startY;

        if (!direction) {
          if (Math.hypot(dx, dy) < 10) return;
          if (Math.abs(dy) > Math.abs(dx) * 1.25) {
            direction = dy < 0 ? 'up' : 'down';
            this._wasDragging = true;
          } else {
            tracking = false;
            return;
          }
        }

        if (preventDefaultFn) preventDefaultFn();

        if (direction === 'up' && this.currentIndex < this.pages.length - 1 && activeSheet) {
          const pull = Math.max(0, -dy);
          const angle = Math.min(68, pull * 0.36);
          activeSheet.classList.add('is-dragging');
          activeSheet.style.transform = `rotateX(${angle.toFixed(2)}deg)`;
        }
      };

      const onGestureEnd = (x, y) => {
        if (!tracking) return;
        const dy = y - startY;
        const dt = Math.max(16, performance.now() - startTime);
        const vy = dy / dt;

        if (activeSheet) {
          activeSheet.classList.remove('is-dragging');
          activeSheet.style.transform = '';
        }

        if (direction === 'up' && this.currentIndex < this.pages.length - 1) {
          if (dy < -42 || vy < -0.34) {
            this.next();
          }
        } else if (direction === 'down' && this.currentIndex > 0) {
          if (dy > 42 || vy > 0.34) {
            this.prev();
          }
        }

        tracking = false;
        direction = null;
        activeSheet = null;
        setTimeout(() => {
          this._wasDragging = false;
        }, 60);
      };

      const onGestureCancel = () => {
        if (activeSheet) {
          activeSheet.classList.remove('is-dragging');
          activeSheet.style.transform = '';
        }
        tracking = false;
        direction = null;
        activeSheet = null;
      };

      this.stage.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) {
          onGestureCancel();
          return;
        }
        onGestureStart(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: true });

      this.stage.addEventListener('touchmove', (e) => {
        if (e.touches.length !== 1) {
          onGestureCancel();
          return;
        }
        onGestureMove(e.touches[0].clientX, e.touches[0].clientY, () => e.preventDefault());
      }, { passive: false });

      this.stage.addEventListener('touchend', (e) => {
        if (e.changedTouches.length === 1) {
          onGestureEnd(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
        } else {
          onGestureCancel();
        }
      }, { passive: true });

      this.stage.addEventListener('touchcancel', onGestureCancel, { passive: true });

      let mouseDown = false;
      this.stage.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('.sheet-tab-hotspot')) return;
        mouseDown = true;
        onGestureStart(e.clientX, e.clientY);
      });
      window.addEventListener('mousemove', (e) => {
        if (!mouseDown) return;
        onGestureMove(e.clientX, e.clientY);
      });
      window.addEventListener('mouseup', (e) => {
        if (!mouseDown) return;
        mouseDown = false;
        onGestureEnd(e.clientX, e.clientY);
      });
    }
  }

  /* ------------------------------------------------------------------------
     4. 门店餐单控制器（根据 menu-config.json 动态渲染封面、三折页与店铺指南）
     ------------------------------------------------------------------------ */
  class FoodMenu {
    constructor(config) {
      this.trifoldStage = document.getElementById('foodTrifoldStage');
      this.trifoldBook = document.getElementById('trifoldBook');
      this.coverWhisper = document.getElementById('foodCoverWhisper');

      this.focusStage = document.getElementById('foodFocusStage');
      this.focusViewport = document.getElementById('focusCarouselViewport');
      this.focusTrack = document.getElementById('focusTrack');
      this.focusDotsContainer = document.getElementById('focusDots');
      this.focusDots = [];

      this.panoramaStage = document.getElementById('foodPanoramaStage');
      this.panoramaSpread = document.getElementById('panoramaSpread');

      this.bottomBar = document.getElementById('foodBottomBar');
      this.btnCloseCover = document.getElementById('btnCloseCover');
      this.btnPanorama = document.getElementById('btnPanorama');
      this.btnShopGuide = document.getElementById('btnShopGuide');

      this.state = 'closed';
      this.slideIndex = 0;
      this.slideCount = 4;
      this.guideSlideIndex = 3;
      this.animTimer = null;

      this.focusZoom = new ZoomController(
        document.getElementById('foodFocusZoomViewport'),
        document.getElementById('foodFocusZoomCanvas'),
        {
          maxScale: 3.6,
          doubleTapScale: 2.25,
          canDoubleTap: (target) => !target?.closest('button'),
        }
      );

      this.panoZoom = new ZoomController(
        document.getElementById('foodPanoZoomViewport'),
        document.getElementById('foodPanoZoomCanvas'),
        {
          maxScale: 4.0,
          doubleTapScale: 2.6,
          canDoubleTap: (target) => !target?.closest('button'),
        }
      );

      this.renderFromConfig(config);
      this._updateUnfoldScale();
      this._bindEvents();
      window.addEventListener('resize', () => this._updateUnfoldScale());
    }

    renderFromConfig(config) {
      const version = config.version || '1';
      const food = config.food || FALLBACK_CONFIG.food;
      const panels = [...(food.panels || [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
      const cover = food.cover || FALLBACK_CONFIG.food.cover;
      const guide = food.guide || null;

      // 1. 绑定 3D 三折舞台图片
      const coverImg = document.getElementById('trifoldCoverImg');
      const leftImg = document.getElementById('trifoldLeftImg');
      const centerImg = document.getElementById('trifoldCenterImg');
      const rightImg = document.getElementById('trifoldRightImg');
      const guideImg = document.getElementById('trifoldGuideImg');

      coverImg.src = resolveAssetUrl(cover.image, version);
      coverImg.alt = cover.title || '餐单封面';
      if (panels[0]) {
        leftImg.src = resolveAssetUrl(panels[0].image, version);
        leftImg.alt = panels[0].title || '餐单第一折';
      }
      if (panels[1]) {
        centerImg.src = resolveAssetUrl(panels[1].image, version);
        centerImg.alt = panels[1].title || '餐单第二折';
      }
      if (panels[2]) {
        rightImg.src = resolveAssetUrl(panels[2].image, version);
        rightImg.alt = panels[2].title || '餐单第三折';
      }
      if (guide) {
        guideImg.src = resolveAssetUrl(guide.image, version);
        guideImg.alt = guide.title || '店铺指南';
      }

      // 2. 动态生成单折聚焦卡片与指示圆点（内页 + 店铺指南）
      const slides = [...panels];
      if (guide) {
        this.guideSlideIndex = slides.length;
        slides.push(guide);
      } else {
        this.guideSlideIndex = Math.max(0, slides.length - 1);
      }
      this.slideCount = slides.length;

      this.focusTrack.innerHTML = '';
      this.focusDotsContainer.innerHTML = '';
      this.focusDots = [];

      slides.forEach((item, idx) => {
        const slide = document.createElement('article');
        slide.className = 'focus-slide';
        slide.dataset.slide = String(idx);
        slide.innerHTML = `<div class="paper-card"><img src="${resolveAssetUrl(item.image, version)}" alt="${item.title || ''}" draggable="false" decoding="async" /></div>`;
        this.focusTrack.appendChild(slide);

        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'focus-dot' + (idx === 0 ? ' is-active' : '');
        dot.dataset.slide = String(idx);
        dot.setAttribute('aria-label', item.title || `第 ${idx + 1} 页`);
        dot.addEventListener('click', () => {
          this.resetZooms();
          this.slideIndex = idx;
          this._applySlidePosition(true);
        });
        this.focusDotsContainer.appendChild(dot);
        this.focusDots.push(dot);
      });

      // 3. 动态生成三折全景视图
      this.panoramaSpread.innerHTML = '';
      let panoTapTimer = null;
      panels.forEach((panel, idx) => {
        const div = document.createElement('div');
        const posClass = idx === 0 ? 'pano-left' : idx === panels.length - 1 ? 'pano-right' : 'pano-center';
        div.className = `pano-panel ${posClass}`;
        div.dataset.gotoSlide = String(idx);

        let creases = '';
        if (idx > 0) creases += '<div class="crease-shadow crease-left" aria-hidden="true"></div>';
        if (idx < panels.length - 1) creases += '<div class="crease-shadow crease-right" aria-hidden="true"></div>';
        div.innerHTML = `<img src="${resolveAssetUrl(panel.image, version)}" alt="${panel.title || ''}" draggable="false" decoding="async" />${creases}`;

        div.addEventListener('click', () => {
          if (this.panoZoom.isZoomed()) return;
          if (panoTapTimer) {
            clearTimeout(panoTapTimer);
            panoTapTimer = null;
            return;
          }
          panoTapTimer = setTimeout(() => {
            panoTapTimer = null;
            if (!this.panoZoom.isZoomed() && this.state === 'panorama') {
              this.showFocus(idx);
            }
          }, 260);
        });

        this.panoramaSpread.appendChild(div);
      });

      this.btnShopGuide.style.display = guide ? '' : 'none';
      this.slideIndex = Math.min(this.slideIndex, Math.max(0, this.slideCount - 1));
      this._applySlidePosition(false);
    }

    _updateUnfoldScale() {
      const panelW = this.trifoldBook.offsetWidth / 3;
      if (panelW > 0) {
        const vw = window.innerWidth;
        const idealScale = Math.min(0.92, (vw * 0.92) / (panelW * 3));
        this.trifoldBook.style.setProperty('--unfold-scale', idealScale.toFixed(3));
      }
    }

    resetZooms() {
      this.focusZoom.reset(false);
      this.panoZoom.reset(false);
    }

    _updateBottomBarUI() {
      const showBar = this.state === 'focus' || this.state === 'panorama';
      this.bottomBar.classList.toggle('is-visible', showBar);
      this.btnPanorama.classList.toggle('is-active', this.state === 'panorama');
      this.btnShopGuide.classList.toggle('is-active', this.state === 'focus' && this.slideIndex === this.guideSlideIndex);
    }

    _applySlidePosition(animate = true) {
      if (animate) {
        this.focusTrack.classList.remove('is-dragging');
      } else {
        this.focusTrack.classList.add('is-dragging');
      }
      this.focusTrack.style.transform = `translate3d(${-this.slideIndex * 100}vw, 0, 0)`;
      this.focusDots.forEach((dot, i) => {
        dot.classList.toggle('is-active', i === this.slideIndex);
      });
      this._updateBottomBarUI();
    }

    openFromCover() {
      if (this.state !== 'closed') return;
      clearTimeout(this.animTimer);
      this.state = 'animating';
      this._updateUnfoldScale();

      this.coverWhisper.classList.add('is-hidden');
      this.trifoldBook.classList.remove('is-closed');
      this.trifoldBook.classList.add('is-unfolding');

      this.animTimer = setTimeout(() => {
        this.slideIndex = 0;
        this._applySlidePosition(false);
        this.showFocus(0);
      }, 860);
    }

    closeToCover() {
      if (this.state === 'closed' || this.state === 'animating') return;
      clearTimeout(this.animTimer);
      this.resetZooms();
      this.state = 'animating';
      this._updateBottomBarUI();

      this.focusStage.classList.remove('is-visible');
      this.focusStage.setAttribute('aria-hidden', 'true');
      this.panoramaStage.classList.remove('is-visible');
      this.panoramaStage.setAttribute('aria-hidden', 'true');

      this._updateUnfoldScale();
      this.trifoldBook.classList.remove('is-closed');
      this.trifoldBook.classList.add('is-unfolding');
      this.trifoldStage.classList.add('is-visible');

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          this.trifoldBook.classList.remove('is-unfolding');
          this.trifoldBook.classList.add('is-closed');
        });
      });

      this.animTimer = setTimeout(() => {
        this.state = 'closed';
        this.coverWhisper.classList.remove('is-hidden');
        this._updateBottomBarUI();
      }, 720);
    }

    showFocus(targetSlide = this.slideIndex) {
      clearTimeout(this.animTimer);
      this.resetZooms();
      this.state = 'focus';
      this.slideIndex = Math.max(0, Math.min(this.slideCount - 1, targetSlide));

      this.trifoldStage.classList.remove('is-visible');
      this.panoramaStage.classList.remove('is-visible');
      this.panoramaStage.setAttribute('aria-hidden', 'true');

      this.focusStage.classList.add('is-visible');
      this.focusStage.setAttribute('aria-hidden', 'false');
      this._applySlidePosition(true);
    }

    showPanorama() {
      clearTimeout(this.animTimer);
      this.resetZooms();
      if (this.state === 'panorama') {
        this.showFocus(this.slideIndex >= this.guideSlideIndex ? 0 : this.slideIndex);
        return;
      }

      this.state = 'panorama';
      this.trifoldStage.classList.remove('is-visible');
      this.focusStage.classList.remove('is-visible');
      this.focusStage.setAttribute('aria-hidden', 'true');

      this.panoramaStage.classList.add('is-visible');
      this.panoramaStage.setAttribute('aria-hidden', 'false');
      this._updateBottomBarUI();
    }

    showShopGuide() {
      clearTimeout(this.animTimer);
      this.resetZooms();
      this.showFocus(this.guideSlideIndex);
    }

    _bindEvents() {
      this.trifoldBook.addEventListener('click', () => {
        if (this.state === 'closed') {
          this.openFromCover();
        }
      });

      this.btnCloseCover.addEventListener('click', () => this.closeToCover());
      this.btnPanorama.addEventListener('click', () => this.showPanorama());
      this.btnShopGuide.addEventListener('click', () => this.showShopGuide());

      let startX = 0;
      let startY = 0;
      let startTime = 0;
      let swiping = false;
      let lockedAxis = null;

      const onSwipeStart = (x, y) => {
        if (this.state !== 'focus' || this.focusZoom.isZoomed() || this.focusZoom.isPinching()) return;
        startX = x;
        startY = y;
        startTime = performance.now();
        swiping = true;
        lockedAxis = null;
      };

      const onSwipeMove = (x, y, preventDefaultFn) => {
        if (!swiping) return;
        if (this.focusZoom.isZoomed() || this.focusZoom.isPinching()) {
          swiping = false;
          this._applySlidePosition(true);
          return;
        }

        const dx = x - startX;
        const dy = y - startY;

        if (!lockedAxis) {
          if (Math.hypot(dx, dy) < 8) return;
          if (Math.abs(dx) > Math.abs(dy) * 1.1) {
            lockedAxis = 'x';
            this.focusTrack.classList.add('is-dragging');
          } else {
            swiping = false;
            return;
          }
        }

        if (preventDefaultFn) preventDefaultFn();

        let dampedDx = dx;
        if ((this.slideIndex === 0 && dx > 0) || (this.slideIndex === this.slideCount - 1 && dx < 0)) {
          dampedDx = dx * 0.28;
        }
        const offsetPx = -this.slideIndex * window.innerWidth + dampedDx;
        this.focusTrack.style.transform = `translate3d(${offsetPx.toFixed(1)}px, 0, 0)`;
      };

      const onSwipeEnd = (x) => {
        if (!swiping) return;
        swiping = false;
        if (lockedAxis === 'x') {
          const dx = x - startX;
          const dt = Math.max(16, performance.now() - startTime);
          const vx = dx / dt;

          if ((dx < -54 || vx < -0.32) && this.slideIndex < this.slideCount - 1) {
            this.slideIndex += 1;
          } else if ((dx > 54 || vx > 0.32) && this.slideIndex > 0) {
            this.slideIndex -= 1;
          }
          this._applySlidePosition(true);
        }
        lockedAxis = null;
      };

      this.focusViewport.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) {
          swiping = false;
          this._applySlidePosition(true);
          return;
        }
        onSwipeStart(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: true });

      this.focusViewport.addEventListener('touchmove', (e) => {
        if (e.touches.length !== 1) return;
        onSwipeMove(e.touches[0].clientX, e.touches[0].clientY, () => e.preventDefault());
      }, { passive: false });

      this.focusViewport.addEventListener('touchend', (e) => {
        if (e.changedTouches.length === 1) {
          onSwipeEnd(e.changedTouches[0].clientX);
        }
      }, { passive: true });

      let mouseSwiping = false;
      this.focusViewport.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || this.focusZoom.isZoomed()) return;
        mouseSwiping = true;
        onSwipeStart(e.clientX, e.clientY);
      });
      window.addEventListener('mousemove', (e) => {
        if (!mouseSwiping) return;
        onSwipeMove(e.clientX, e.clientY);
      });
      window.addEventListener('mouseup', (e) => {
        if (!mouseSwiping) return;
        mouseSwiping = false;
        onSwipeEnd(e.clientX);
      });
    }
  }

  /* ------------------------------------------------------------------------
     5. 应用启动：加载 menu-config.json -> 初始化菜单 -> 注册智能 PWA 缓存
     ------------------------------------------------------------------------ */
  function collectAllImageUrls(config) {
    const version = config.version || '1';
    const urls = [];
    if (config.tableBackground) urls.push(resolveAssetUrl(config.tableBackground, version));
    (config.drinks?.pages || []).forEach((p) => urls.push(resolveAssetUrl(p.image, version)));
    if (config.food?.cover?.image) urls.push(resolveAssetUrl(config.food.cover.image, version));
    (config.food?.panels || []).forEach((p) => urls.push(resolveAssetUrl(p.image, version)));
    if (config.food?.guide?.image) urls.push(resolveAssetUrl(config.food.guide.image, version));
    return urls;
  }

  function warmupImages(urls) {
    const start = () => {
      urls.forEach((src) => {
        const img = new Image();
        img.src = src;
        if (img.decode) {
          img.decode().catch(() => {});
        }
      });
    };
    if ('requestIdleCallback' in window) {
      window.requestIdleCallback(start, { timeout: 1200 });
    } else {
      setTimeout(start, 300);
    }
  }

  async function bootstrap() {
    const config = await loadMenuConfig();
    let currentVersion = config.version || '1';

    if (config.brand) {
      document.title = config.brand;
    }

    if (config.tableBackground) {
      const wood = document.getElementById('tableWood');
      if (wood) {
        wood.style.backgroundImage = `url("${resolveAssetUrl(config.tableBackground, currentVersion)}")`;
      }
    }

    const drinksMenu = new DrinksMenu(config);
    const foodMenu = new FoodMenu(config);

    const modeCapsule = document.getElementById('modeCapsule');
    const capsuleBtns = Array.from(modeCapsule.querySelectorAll('.capsule-btn'));
    const drinksView = document.getElementById('drinksView');
    const foodView = document.getElementById('foodView');

    let currentMode = 'drinks';

    function switchMode(mode) {
      if (mode === currentMode) return;
      currentMode = mode;

      drinksMenu.zoom.reset(false);
      foodMenu.resetZooms();

      modeCapsule.classList.toggle('is-food', mode === 'food');
      capsuleBtns.forEach((btn) => {
        const active = btn.dataset.mode === mode;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });

      drinksView.classList.toggle('is-active', mode === 'drinks');
      drinksView.setAttribute('aria-hidden', String(mode !== 'drinks'));
      foodView.classList.toggle('is-active', mode === 'food');
      foodView.setAttribute('aria-hidden', String(mode !== 'food'));

      if (mode === 'food') {
        requestAnimationFrame(() => foodMenu._updateUnfoldScale());
      }
    }

    capsuleBtns.forEach((btn) => {
      btn.addEventListener('click', () => switchMode(btn.dataset.mode));
    });

    window.addEventListener('keydown', (e) => {
      if (currentMode === 'drinks') {
        if (e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === ' ') {
          e.preventDefault();
          drinksMenu.next();
        } else if (e.key === 'ArrowDown' || e.key === 'PageUp') {
          e.preventDefault();
          drinksMenu.prev();
        }
      } else if (currentMode === 'food' && foodMenu.state === 'focus') {
        if (e.key === 'ArrowRight') {
          foodMenu.showFocus(foodMenu.slideIndex + 1);
        } else if (e.key === 'ArrowLeft') {
          foodMenu.showFocus(foodMenu.slideIndex - 1);
        }
      }
    });

    warmupImages(collectAllImageUrls(config));

    // 注册离线 PWA Service Worker，并监听菜单版本热更新通知
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
      navigator.serviceWorker.addEventListener('message', async (event) => {
        if (event.data?.type === 'MENU_UPDATED' && event.data.version && event.data.version !== currentVersion) {
          const freshConfig = await loadMenuConfig();
          if (freshConfig.version && freshConfig.version !== currentVersion) {
            currentVersion = freshConfig.version;
            drinksMenu.renderFromConfig(freshConfig);
            foodMenu.renderFromConfig(freshConfig);
            warmupImages(collectAllImageUrls(freshConfig));
          }
        }
      });
    }
  }

  bootstrap();
})();
