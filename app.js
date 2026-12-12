/* ==========================================================================
   GRAVITY ROOM · 质引力 — 交互核心逻辑
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     1. 数据配置（10 页酒单 1:1 物理尺寸比例 + 5 页餐单资源）
     ------------------------------------------------------------------------ */
  const DRINK_PAGES = [
    { id: 1, title: '封面', heightCm: 13.0, src: './images/drinks/01-cover.webp' },
    { id: 2, title: '创意咖啡 / 无酒精特调', heightCm: 14.5, src: './images/drinks/02-coffee-mocktail.webp' },
    { id: 3, title: '小众经典', heightCm: 16.0, src: './images/drinks/03-rare-classics.webp' },
    { id: 4, title: '好奇心选集', heightCm: 17.5, src: './images/drinks/04-curiosity.webp' },
    { id: 5, title: '十年之选', heightCm: 19.0, src: './images/drinks/05-decade.webp' },
    { id: 6, title: '季节上新 · 液态共振', heightCm: 20.5, src: './images/drinks/06-seasonal.webp' },
    { id: 7, title: '精酿啤酒', heightCm: 22.0, src: './images/drinks/07-craft-beer.webp' },
    { id: 8, title: '自然酒 1', heightCm: 23.5, src: './images/drinks/08-natural-wine-1.webp' },
    { id: 9, title: '自然酒 2', heightCm: 25.0, src: './images/drinks/09-natural-wine-2.webp' },
    { id: 10, title: '单一麦芽威士忌', heightCm: 26.5, src: './images/drinks/10-whisky.webp' },
  ];

  const ALL_PRELOAD_IMAGES = [
    ...DRINK_PAGES.map((p) => p.src),
    './images/food/01-cover.webp',
    './images/food/02-left.webp',
    './images/food/03-center.webp',
    './images/food/04-right.webp',
    './images/food/05-guide.webp',
  ];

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

      // 触摸状态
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

      // 双击识别
      this.lastTapTime = 0;
      this.lastTapX = 0;
      this.lastTapY = 0;
      this.tapMoved = false;

      // 桌面鼠标拖拽（放大态）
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
      // 允许以合理边距自由浏览放大后的酒款/菜品小字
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

      // 将点击坐标平滑映射到新缩放倍率下的中心偏移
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
      const dx = t2.clientX - t1.clientX;
      const dy = t2.clientY - t1.clientY;
      return Math.hypot(dx, dy);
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

          // 以双指起始中点为锚点缩放并跟随双指平移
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

        // 双击局部放大判定（避开按钮、黑条索引热区等交互元素）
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

      // 桌面端：双击局部放大
      this.viewport.addEventListener('dblclick', (e) => {
        if (!this.canDoubleTap(e.target)) return;
        e.preventDefault();
        if (this.isZoomed()) {
          this.reset(true);
        } else {
          this.zoomAtPoint(e.clientX, e.clientY, this.doubleTapScale);
        }
      });

      // 桌面端：滚轮放大缩小
      this.viewport.addEventListener('wheel', (e) => {
        if (!e.ctrlKey && !e.metaKey && !this.isZoomed()) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.14 : 0.88;
        this.zoomAtPoint(e.clientX, e.clientY, this.scale * factor);
      }, { passive: false });

      // 桌面端：放大态鼠标拖拽平移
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
     3. 门店酒单控制器（10 页阶梯式上翻 + 60ms 错峰直达 + 双钉收拢）
     ------------------------------------------------------------------------ */
  class DrinksMenu {
    constructor() {
      this.stage = document.getElementById('sheetsStage');
      this.dock = document.getElementById('flippedDock');
      this.dockPages = document.getElementById('dockPages');
      this.dockHint = document.getElementById('dockHint');
      this.dockCoverBtn = document.getElementById('dockCoverBtn');
      this.whisper = document.getElementById('drinksWhisper');

      this.currentIndex = 0;
      this.sheets = [];
      this.staggerTimers = [];

      // 初始化酒单缩放控制器（点击下方黑条索引与顶部叠层按钮时不触发双击放大）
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

      this._buildSheets();
      this._updateDock();
      this._bindInteractions();
    }

    _buildSheets() {
      const frag = document.createDocumentFragment();
      DRINK_PAGES.forEach((page, idx) => {
        const sheet = document.createElement('div');
        sheet.className = 'drink-sheet' + (idx === 0 ? ' is-current' : '');
        sheet.dataset.index = String(idx);
        sheet.style.setProperty('--ratio', (page.heightCm / 20).toFixed(4));
        sheet.style.zIndex = String(30 - idx);

        const img = document.createElement('img');
        img.src = page.src;
        img.alt = page.title;
        img.draggable = false;
        img.decoding = 'async';
        if (idx <= 2) {
          img.loading = 'eager';
        }
        sheet.appendChild(img);

        // 底部露出的黑色阶梯索引条点击热区（首页封面无底条无需热区）
        if (idx > 0) {
          const hotspot = document.createElement('button');
          hotspot.type = 'button';
          hotspot.className = 'sheet-tab-hotspot';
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

      // 根据翻起页数生成真实细微纸张叠层边线（最多渲染 5 层避免占高）
      const visualLayers = Math.min(count, 5);
      this.dockPages.innerHTML = '';
      for (let i = 0; i < visualLayers; i++) {
        const edge = document.createElement('span');
        edge.className = 'dock-paper-edge';
        const shrink = (visualLayers - 1 - i) * 0.45;
        edge.style.width = `${(100 - shrink).toFixed(2)}%`;
        this.dockPages.appendChild(edge);
      }

      if (count > 0) {
        const prevTitle = DRINK_PAGES[count - 1].title.split(' ')[0];
        this.dockHint.textContent = `翻回 · ${prevTitle}`;
      }
    }

    /**
     * 翻至指定页码（支持 60ms 错峰级联翻起/回落）
     */
    jumpTo(targetIndex, staggerMs = 60) {
      const clamped = Math.max(0, Math.min(DRINK_PAGES.length - 1, targetIndex));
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
        // 向上翻起：上方几页以 60ms 错峰顺滑掀翻直达目标页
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
        // 向下翻回：从最近一页起逆序顺滑回落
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
      if (this.currentIndex < DRINK_PAGES.length - 1) {
        this.jumpTo(this.currentIndex + 1, 60);
      }
    }

    prev() {
      if (this.currentIndex > 0) {
        this.jumpTo(this.currentIndex - 1, 50);
      }
    }

    _bindInteractions() {
      // 点击顶部收拢叠层 -> 翻回上一页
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

      // 点击「回到封面」 -> 错峰顺滑全部翻回封面
      this.dockCoverBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.jumpTo(0, 42);
      });

      // 触摸上下滑动翻页（带实时 300g 卡纸跟手掀起效果 + 防误触）
      let startX = 0;
      let startY = 0;
      let startTime = 0;
      let tracking = false;
      let direction = null; // 'up' | 'down'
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
          // 防误触：仅当纵向位移明显大于横向时判定为翻页
          if (Math.abs(dy) > Math.abs(dx) * 1.25) {
            direction = dy < 0 ? 'up' : 'down';
            this._wasDragging = true;
          } else {
            tracking = false;
            return;
          }
        }

        if (preventDefaultFn) preventDefaultFn();

        if (direction === 'up' && this.currentIndex < DRINK_PAGES.length - 1 && activeSheet) {
          const pull = Math.max(0, -dy);
          // 物理阻尼映射：随上滑实时掀翻卡纸，最大跟手角度 68°
          const angle = Math.min(68, pull * 0.36);
          activeSheet.classList.add('is-dragging');
          activeSheet.style.transform = `rotateX(${angle.toFixed(2)}deg)`;
        }
      };

      const onGestureEnd = (x, y) => {
        if (!tracking) return;
        const dy = y - startY;
        const dt = Math.max(16, performance.now() - startTime);
        const vy = dy / dt; // px / ms

        if (activeSheet) {
          activeSheet.classList.remove('is-dragging');
          activeSheet.style.transform = '';
        }

        if (direction === 'up' && this.currentIndex < DRINK_PAGES.length - 1) {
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

      // 桌面端鼠标轻扫翻页支持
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
     4. 门店餐单控制器（3D 三折展开仪式 + 单折聚焦滑动 + 全景 / 店铺指南）
     ------------------------------------------------------------------------ */
  class FoodMenu {
    constructor() {
      this.trifoldStage = document.getElementById('foodTrifoldStage');
      this.trifoldBook = document.getElementById('trifoldBook');
      this.coverWhisper = document.getElementById('foodCoverWhisper');

      this.focusStage = document.getElementById('foodFocusStage');
      this.focusViewport = document.getElementById('focusCarouselViewport');
      this.focusTrack = document.getElementById('focusTrack');
      this.focusDots = Array.from(document.querySelectorAll('#focusDots .focus-dot'));

      this.panoramaStage = document.getElementById('foodPanoramaStage');
      this.panoPanels = Array.from(document.querySelectorAll('.pano-panel'));

      this.bottomBar = document.getElementById('foodBottomBar');
      this.btnCloseCover = document.getElementById('btnCloseCover');
      this.btnPanorama = document.getElementById('btnPanorama');
      this.btnShopGuide = document.getElementById('btnShopGuide');

      // 状态：'closed' | 'animating' | 'focus' | 'panorama'
      this.state = 'closed';
      this.slideIndex = 0; // 0:左折 1:中折 2:右折 3:店铺指南
      this.slideCount = 4;
      this.animTimer = null;

      // 单折聚焦与三折全景各自拥有独立的双指/双击无损缩放控制器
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

      this._updateUnfoldScale();
      this._bindEvents();
      window.addEventListener('resize', () => this._updateUnfoldScale());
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
      this.btnShopGuide.classList.toggle('is-active', this.state === 'focus' && this.slideIndex === 3);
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

    /**
     * 轻点封面 -> 触发 3D 三折展开仪式，随后顺滑进入单折聚焦阅读
     */
    openFromCover() {
      if (this.state !== 'closed') return;
      clearTimeout(this.animTimer);
      this.state = 'animating';
      this._updateUnfoldScale();

      this.coverWhisper.classList.add('is-hidden');
      this.trifoldBook.classList.remove('is-closed');
      this.trifoldBook.classList.add('is-unfolding');

      // 等待三折 3D 舒展完成后，丝滑切换入手机端舒适单折聚焦视图
      this.animTimer = setTimeout(() => {
        this.slideIndex = 0;
        this._applySlidePosition(false);
        this.showFocus(0);
      }, 860);
    }

    /**
     * 合起封面 -> 反向 3D 折叠回植物线稿封面
     */
    closeToCover() {
      if (this.state === 'closed' || this.state === 'animating') return;
      clearTimeout(this.animTimer);
      this.resetZooms();
      this.state = 'animating';
      this._updateBottomBarUI();

      // 先展示展开态三折舞台，下一帧合拢呈现真实合页动画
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
        // 再次点击「三折全景」返回单折聚焦视图
        this.showFocus(this.slideIndex > 2 ? 0 : this.slideIndex);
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
      this.showFocus(3);
    }

    _bindEvents() {
      // 轻点封面展开
      this.trifoldBook.addEventListener('click', () => {
        if (this.state === 'closed') {
          this.openFromCover();
        }
      });

      // 底部极简控制条
      this.btnCloseCover.addEventListener('click', () => this.closeToCover());
      this.btnPanorama.addEventListener('click', () => this.showPanorama());
      this.btnShopGuide.addEventListener('click', () => this.showShopGuide());

      // 页码小圆点点击直达
      this.focusDots.forEach((dot) => {
        dot.addEventListener('click', () => {
          const idx = Number(dot.dataset.slide);
          this.resetZooms();
          this.slideIndex = idx;
          this._applySlidePosition(true);
        });
      });

      // 三折全景下轻点任一折（非双击缩放）可快速切入该折的放大聚焦视图
      let panoTapTimer = null;
      this.panoPanels.forEach((panel) => {
        panel.addEventListener('click', () => {
          if (this.panoZoom.isZoomed()) return;
          if (panoTapTimer) {
            // 双击时交给 ZoomController 放大，不跳转聚焦
            clearTimeout(panoTapTimer);
            panoTapTimer = null;
            return;
          }
          const idx = Number(panel.dataset.gotoSlide);
          panoTapTimer = setTimeout(() => {
            panoTapTimer = null;
            if (!this.panoZoom.isZoomed() && this.state === 'panorama') {
              this.showFocus(idx);
            }
          }, 260);
        });
      });

      // 单折聚焦模式：左右顺滑滑动切换（缩放态自动让渡给单指平移）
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

        // 首尾边缘柔和阻尼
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

      // 桌面端鼠标左右拖动切换折页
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
     5. 顶部胶囊切换与全局初始化
     ------------------------------------------------------------------------ */
  const drinksMenu = new DrinksMenu();
  const foodMenu = new FoodMenu();

  const modeCapsule = document.getElementById('modeCapsule');
  const capsuleBtns = Array.from(modeCapsule.querySelectorAll('.capsule-btn'));
  const drinksView = document.getElementById('drinksView');
  const foodView = document.getElementById('foodView');

  let currentMode = 'drinks';

  function switchMode(mode) {
    if (mode === currentMode) return;
    currentMode = mode;

    // 切换时自动复位缩放状态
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

  // 键盘方向键支持（方便桌面演示与快捷浏览）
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

  /* ------------------------------------------------------------------------
     6. 后台静默预解码所有 WebP 原图 + 注册离线 PWA Service Worker
     ------------------------------------------------------------------------ */
  function warmupImages() {
    const start = () => {
      ALL_PRELOAD_IMAGES.forEach((src) => {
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
      setTimeout(start, 350);
    }
  }

  window.addEventListener('load', () => {
    warmupImages();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    }
  });
})();
