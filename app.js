/**
 * ============================================================================
 * 飯腳數簿 (LunchSplit) — Frontend Application Logic
 * ============================================================================
 */
(() => {
  'use strict';

  const STORAGE_KEYS = {
    BILLS: 'lunchsplit_bills_v1',
    COLLEAGUES: 'lunchsplit_colleagues_v1',
    SHARED_RESTAURANTS: 'lunchsplit_shared_restaurants_v1',
    SETTINGS: 'lunchsplit_settings_v1',
    SESSION_UNLOCKED: 'lunchsplit_session_unlocked_v2',
    SESSION_TOKEN: 'lunchsplit_session_token_v2',
    SESSION_USER: 'lunchsplit_session_user_v2'
  };

  const DEFAULT_CFG = window.APP_CONFIG || {};

  // ==================== Application State ====================

  const initialSettings = loadSettings();

  const state = {
    activeView: 'dashboard',
    dashboardFilter: 'unpaid', // 'unpaid' | 'paid' | 'all'
    historyQuery: '',
    expandedDebtPeople: new Set(),
    expandedHistoryBills: new Set(),
    expandedReportBills: new Set(),
    syncStatus: 'local', // 'local' | 'syncing' | 'ok' | 'err'
    syncMessage: '本機模式',
    isUnlocked: false,

    report: {
      preset: 'last-30', // 'this-week' | 'last-week' | 'this-month' | 'last-30' | 'all-time' | 'custom'
      startDate: '',
      endDate: '',
      scope: 'mine', // 'mine' | 'all'
      restSort: 'visits', // 'visits' | 'mySpend' | 'totalSpend'
      timelineOrder: 'desc' // 'desc' | 'asc'
    },

    settings: initialSettings,
    currentUser: initialSettings.currentUser || null,
    adminUsers: [],
    adminUsersLoaded: false,
    adminAuditLogs: [],
    adminAuditLogsLoaded: false,
    adminBackupStatus: null,
    adminBackupLoaded: false,
    sharedAiEnabled: false,
    adminSharedAiStatus: null,
    adminSharedAiLoaded: false,
    colleagues: loadColleagues(),
    bills: loadBills(),
    sharedRestaurants: loadSharedRestaurants(),

    draft: createEmptyDraft(initialSettings.myName),
    currentWaMessage: ''
  };

  // ==================== Storage Helpers ====================

  const AI_MODEL_PRESETS = {
    openrouter: [
      { value: 'openrouter/free', label: 'openrouter/free（免費智能自動分流・自動揀最穩視覺模型）' },
      { value: 'google/gemma-4-26b-a4b-it:free', label: 'google/gemma-4-26b-a4b-it:free（免費・Gemma 4 視覺）' },
      { value: 'google/gemma-4-31b-it:free', label: 'google/gemma-4-31b-it:free（免費・Gemma 4 大模型）' },
      { value: 'nvidia/nemotron-3.5-super-vl:free', label: 'nvidia/nemotron-3.5-super-vl:free（免費・Nemotron 3.5 視覺）' },
      { value: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', label: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free（免費備用・Omni 視覺）' },
      { value: 'google/gemini-2.5-flash', label: 'google/gemini-2.5-flash（付費極平・最穩定秒出）' },
      { value: 'qwen/qwen2.5-vl-72b-instruct', label: 'qwen/qwen2.5-vl-72b-instruct（付費・中文單據強）' },
      { value: 'openai/gpt-4o-mini', label: 'openai/gpt-4o-mini（付費・穩定快速）' }
    ],
    gemini: [
      { value: 'gemini-2.5-flash', label: 'gemini-2.5-flash（推薦・快準省額度）' },
      { value: 'gemini-2.5-flash-lite', label: 'gemini-2.5-flash-lite（超快輕量）' },
      { value: 'gemini-2.5-pro', label: 'gemini-2.5-pro（複雜手寫單推薦）' }
    ],
    custom: [
      { value: 'glm-4.6v-flash', label: 'Z.ai / 智譜 glm-4.6v-flash（免費視覺模型・推薦）' },
      { value: 'glm-4v-flash', label: '智譜中國版 glm-4v-flash（免費視覺模型）' },
      { value: 'qwen-vl-plus', label: '阿里雲通義千問 qwen-vl-plus' },
      { value: 'gpt-4o-mini', label: 'OpenAI gpt-4o-mini' }
    ]
  };

  const OPENROUTER_FREE_VISION_FALLBACKS = [
    'openrouter/free',
    'google/gemma-4-26b-a4b-it:free',
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3.5-super-vl:free',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free'
  ];

  const DAILY_NUTRITION_RDA = {
    male: { label: '男性', kcal: 2200, protein: 65 },
    female: { label: '女性', kcal: 1800, protein: 50 }
  };

  function loadSettings() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS) || '{}');
    } catch (e) {
      saved = {};
    }
    const rememberDevice = Boolean(saved.rememberDevice);
    let sessionToken = '';
    let sessionUser = null;
    try {
      sessionToken = sessionStorage.getItem(STORAGE_KEYS.SESSION_TOKEN) || '';
      const rawUser = sessionStorage.getItem(STORAGE_KEYS.SESSION_USER);
      if (rawUser) sessionUser = JSON.parse(rawUser);
    } catch (e) {}

    const aiProvider = saved.aiProvider || DEFAULT_CFG.AI_PROVIDER || 'openrouter';
    const legacyKey = saved.geminiApiKey ?? DEFAULT_CFG.GEMINI_API_KEY ?? '';
    const aiApiKey = saved.aiApiKey ?? DEFAULT_CFG.AI_API_KEY ?? legacyKey;
    const defaultModel = aiProvider === 'gemini' ? 'gemini-2.5-flash' : (DEFAULT_CFG.AI_MODEL || 'nvidia/nemotron-3.5-super-vl:free');
    const aiModel = saved.aiModel || (aiProvider === 'gemini' ? saved.geminiModel : '') || defaultModel;

    return {
      gasUrl: saved.gasUrl ?? DEFAULT_CFG.GAS_WEBAPP_URL ?? '',
      lastUsername: saved.lastUsername || '',
      sessionToken: sessionToken || (rememberDevice ? (saved.sessionToken || '') : ''),
      currentUser: sessionUser || (rememberDevice ? (saved.currentUser || null) : null),
      rememberDevice,
      aiProvider,
      aiApiKey,
      aiModel,
      aiCustomEndpoint: saved.aiCustomEndpoint ?? DEFAULT_CFG.AI_CUSTOM_ENDPOINT ?? '',
      myName: saved.myName || DEFAULT_CFG.MY_NAME || '我',
      gender: saved.gender === 'female' ? 'female' : 'male',
      paymentNote: saved.paymentNote ?? DEFAULT_CFG.PAYMENT_NOTE ?? '方便嘅話可以 PayMe / FPS 過數畀我，唔該晒！🙏',
      paymeLink: saved.paymeLink ?? DEFAULT_CFG.PAYME_LINK ?? '',
      fpsType: saved.fpsType ?? DEFAULT_CFG.FPS_TYPE ?? '',
      fpsValue: saved.fpsValue ?? DEFAULT_CFG.FPS_VALUE ?? '',
      fpsBankCode: saved.fpsBankCode ?? DEFAULT_CFG.FPS_BANK_CODE ?? '',
      fpsPayeeName: saved.fpsPayeeName ?? DEFAULT_CFG.FPS_PAYEE_NAME ?? '',
      includePayLink: saved.includePayLink !== false
    };
  }

  function saveSettingsLocal() {
    const toPersist = {
      ...state.settings,
      // 只有用戶明確勾選「記住呢部私人裝置」先會將臨時 Session Token 寫入 localStorage（絕不儲存明文密碼）
      sessionToken: state.settings.rememberDevice ? state.settings.sessionToken : '',
      currentUser: state.settings.rememberDevice ? state.currentUser : null
    };
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(toPersist));
    try {
      if (state.settings.sessionToken) {
        sessionStorage.setItem(STORAGE_KEYS.SESSION_TOKEN, state.settings.sessionToken);
      } else {
        sessionStorage.removeItem(STORAGE_KEYS.SESSION_TOKEN);
      }
      if (state.currentUser) {
        sessionStorage.setItem(STORAGE_KEYS.SESSION_USER, JSON.stringify(state.currentUser));
      } else {
        sessionStorage.removeItem(STORAGE_KEYS.SESSION_USER);
      }
    } catch (e) {}
  }

  function loadColleagues() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.COLLEAGUES);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return uniqueNames(parsed);
      }
    } catch (e) {}
    return uniqueNames(DEFAULT_CFG.DEFAULT_COLLEAGUES || ['陳大文', '李小美', '張志明']);
  }

  function saveColleaguesLocal() {
    localStorage.setItem(STORAGE_KEYS.COLLEAGUES, JSON.stringify(state.colleagues));
  }

  function loadBills() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.BILLS) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveBillsLocal() {
    localStorage.setItem(STORAGE_KEYS.BILLS, JSON.stringify(state.bills));
  }

  function loadSharedRestaurants() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.SHARED_RESTAURANTS) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveSharedRestaurantsLocal() {
    localStorage.setItem(STORAGE_KEYS.SHARED_RESTAURANTS, JSON.stringify(state.sharedRestaurants));
  }

  const RATING_CAPTIONS = {
    0: '未評分',
    1: '1★ 伏・唔再去',
    2: '2★ 一般般',
    3: '3★ 正常飯堂',
    4: '4★ 好食・會回頭',
    5: '5★ 必食愛店！'
  };

  function parseBillMeta(bill) {
    const rawNotes = String((bill && bill.notes) || '');
    const distMatch = rawNotes.match(/\[地區:([^\]]+)\]/);
    const rateMatch = rawNotes.match(/\[評分:([1-5])\]/);
    const epayMatch = rawNotes.match(/\[電子支付:(可|否)\]/);
    const district = String((bill && bill.district) || (distMatch ? distMatch[1] : '')).trim();
    const rawRate = Number((bill && bill.rating) || (rateMatch ? rateMatch[1] : 0));
    const rating = rawRate >= 1 && rawRate <= 5 ? Math.round(rawRate) : 0;
    const rawEpay = (bill && bill.epay) || (epayMatch ? (epayMatch[1] === '可' ? 'yes' : 'no') : '');
    const epay = rawEpay === 'yes' || rawEpay === 'no' ? rawEpay : '';
    const cleanNotes = rawNotes
      .replace(/\s*\[地區:[^\]]+\]/g, '')
      .replace(/\s*\[評分:[1-5]\]/g, '')
      .replace(/\s*\[電子支付:(可|否)\]/g, '')
      .trim();
    return { district, rating, epay, cleanNotes };
  }

  function composeBillNotes(cleanNotes, district, rating, epay) {
    const base = String(cleanNotes || '')
      .replace(/\s*\[地區:[^\]]+\]/g, '')
      .replace(/\s*\[評分:[1-5]\]/g, '')
      .replace(/\s*\[電子支付:(可|否)\]/g, '')
      .trim();
    const tags = [];
    const dist = String(district || '').trim();
    const rate = Number(rating) || 0;
    if (dist) tags.push(`[地區:${dist}]`);
    if (rate >= 1 && rate <= 5) tags.push(`[評分:${Math.round(rate)}]`);
    if (epay === 'yes') tags.push('[電子支付:可]');
    else if (epay === 'no') tags.push('[電子支付:否]');
    return [base, tags.join('')].filter(Boolean).join(' ');
  }

  function renderEpayBadge(epay) {
    if (epay === 'yes') return '<span class="epay-pill epay-yes">💳 電子支付</span>';
    if (epay === 'no') return '<span class="epay-pill epay-no">💵 只收現金</span>';
    return '';
  }

  function formatEpayLabel(epay) {
    if (epay === 'yes') return '接受電子支付';
    if (epay === 'no') return '只收現金';
    return '';
  }

  function formatStarsDisplay(rating) {
    const r = Math.round(Number(rating) || 0);
    if (r < 1) return '';
    return '★'.repeat(r) + '☆'.repeat(5 - r);
  }

  /**
   * 合併「我自己的評分」＋「所有同事透過連結提交嘅評分」，計算該張單真實平均星數
   */
  function getBillCombinedRating(bill) {
    const meta = parseBillMeta(bill);
    const myName = (state && state.settings && state.settings.myName) || '我';
    const byRater = {};

    if (meta.rating >= 1 && meta.rating <= 5) {
      byRater[myName] = { rater: myName, rating: meta.rating, comment: '', isOwner: true };
    }

    const remoteRatings = Array.isArray(bill && bill.ratings) ? bill.ratings : [];
    remoteRatings.forEach((r) => {
      const score = Math.round(Number(r.rating) || 0);
      const rater = String(r.colleagueName || '').trim();
      if (!rater || score < 1 || score > 5) return;
      byRater[rater] = {
        rater,
        rating: score,
        comment: String(r.comment || '').trim(),
        isOwner: rater === myName
      };
    });

    const entries = Object.values(byRater);
    const count = entries.length;
    const sum = entries.reduce((acc, e) => acc + e.rating, 0);
    const avg = count > 0 ? Math.round((sum / count) * 10) / 10 : 0;
    return { avg, count, sum, entries };
  }

  function createEmptyDraft(myNameOverride) {
    const today = getTodayString();
    const myName = myNameOverride || (typeof state !== 'undefined' && state.settings && state.settings.myName) || DEFAULT_CFG.MY_NAME || '我';
    return {
      id: '',
      isEditing: false,
      restaurantName: '',
      district: '',
      rating: 0,
      epay: '',
      date: today,
      notes: '',
      serviceChargeRate: 10,
      discountType: 'amount', // 'amount' | 'percent'
      discountValue: 0,
      scAfterDiscount: false,
      ocrDetectedTotal: null,
      selectedDiners: [myName],
      items: [
        { id: uid('item'), name: '', qty: 1, unitPrice: 0, diners: [] }
      ],
      receiptPreviewUrl: '',
      receiptImagePayload: null, // { base64, mimeType, sizeKB }
      existingReceiptUrl: '',
      existingReceiptFileId: '',
      existingPaidMap: {} // colleagueName -> { paid, paidAt }
    };
  }

  // ==================== Utility Functions ====================

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function getTodayString() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function round2(n) {
    return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
  }

  function formatMoney(n) {
    const val = round2(n);
    // 顯示精準到小數點後 1 位（若第 2 位非 0 則顯示 2 位）
    const fixed2 = val.toFixed(2);
    if (fixed2.endsWith('0')) {
      return `$${val.toFixed(1)}`;
    }
    return `$${fixed2}`;
  }

  function uniqueNames(arr) {
    const out = [];
    const seen = new Set();
    arr.forEach((n) => {
      const s = String(n || '').trim();
      if (s && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    });
    return out;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isCloudConfigured() {
    return Boolean(state.settings.gasUrl && state.settings.gasUrl.trim() && state.settings.sessionToken && state.settings.sessionToken.trim());
  }

  let toastTimer = null;
  function showToast(msg, duration = 2600) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('show');
    }, duration);
  }

  function setSyncIndicator(status, label) {
    state.syncStatus = status;
    state.syncMessage = label;
    const pills = [
      { btn: document.getElementById('mobile-sync-btn'), lbl: document.getElementById('mobile-sync-label') },
      { btn: document.getElementById('desktop-sync-btn'), lbl: document.getElementById('desktop-sync-label') }
    ];
    pills.forEach(({ btn, lbl }) => {
      if (!btn || !lbl) return;
      btn.classList.remove('cloud-ok', 'cloud-syncing', 'cloud-err');
      if (status === 'ok') btn.classList.add('cloud-ok');
      if (status === 'syncing') btn.classList.add('cloud-syncing');
      if (status === 'err') btn.classList.add('cloud-err');
      lbl.textContent = label;
    });
  }

  // ==================== Google Apps Script API (CORS-Safe) ====================

  /**
   * 關鍵防 CORS 設定：
   * 使用 Content-Type: text/plain;charset=utf-8 傳送 JSON 字串 + redirect: "follow"
   * 避免瀏覽器發出 OPTIONS Preflight 導致 Apps Script 報 CORS 錯誤。
   */
  async function gasPost(action, extraPayload = {}, opts = {}) {
    const url = (state.settings.gasUrl || '').trim();
    if (!url) {
      throw new Error('尚未設定 Google Apps Script URL');
    }
    if (!opts.anonymous && !isCloudConfigured()) {
      throw new Error('尚未登入帳號，請先登入');
    }

    const bodyObj = {
      action,
      ...extraPayload
    };
    if (!opts.anonymous) {
      bodyObj.sessionToken = state.settings.sessionToken.trim();
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify(bodyObj),
      redirect: 'follow'
    });

    if (!response.ok) {
      throw new Error(`HTTP 錯誤 ${response.status}`);
    }

    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('Apps Script 回傳格式非 JSON，請檢查部署權限是否設為「所有人 (Anyone)」');
    }

    if (!json.ok) {
      const err = new Error(json.message || json.error || '雲端操作失敗');
      err.code = json.error || 'SERVER_ERROR';
      if (!opts.anonymous && (err.code === 'UNAUTHORIZED' || err.code === 'LOCKED_OUT' || err.code === 'ACCOUNT_DISABLED') && state.isUnlocked) {
        lockApp(false, err.message, true);
      }
      throw err;
    }

    return json;
  }

  const DEFAULT_PAYMENT_NOTE = DEFAULT_CFG.PAYMENT_NOTE || '方便嘅話可以 PayMe / FPS 過數畀我，唔該晒！🙏';

  function getLocalPaymentConfigPayload() {
    return {
      paymeLink: normalizePayMeUrl(state.settings.paymeLink || ''),
      fpsType: ['fps_id', 'mobile', 'email'].includes(state.settings.fpsType) ? state.settings.fpsType : '',
      fpsValue: String(state.settings.fpsValue || '').trim(),
      fpsBankCode: (state.settings.fpsType === 'mobile' || state.settings.fpsType === 'email')
        ? String(state.settings.fpsBankCode || '').replace(/[^\d]/g, '').slice(0, 3)
        : '',
      fpsPayeeName: String(state.settings.fpsPayeeName || '').trim(),
      includePayLink: state.settings.includePayLink !== false,
      paymentNote: String(state.settings.paymentNote || '').trim()
    };
  }

  function resetLocalPaymentSettings() {
    state.settings.paymeLink = '';
    state.settings.fpsType = '';
    state.settings.fpsValue = '';
    state.settings.fpsBankCode = '';
    state.settings.fpsPayeeName = '';
    state.settings.includePayLink = true;
    state.settings.paymentNote = DEFAULT_PAYMENT_NOTE;
  }

  function applyUserPaymentConfig(user, { allowAutoMigrate = false } = {}) {
    if (!user || typeof user !== 'object') return;
    const cfg = user.paymentConfig;
    if (cfg && typeof cfg === 'object') {
      state.settings.paymeLink = normalizePayMeUrl(cfg.paymeLink || '');
      state.settings.fpsType = ['fps_id', 'mobile', 'email'].includes(cfg.fpsType) ? cfg.fpsType : '';
      state.settings.fpsValue = state.settings.fpsType ? String(cfg.fpsValue || '').trim() : '';
      state.settings.fpsBankCode = (state.settings.fpsType === 'mobile' || state.settings.fpsType === 'email')
        ? String(cfg.fpsBankCode || '').replace(/[^\d]/g, '').slice(0, 3)
        : '';
      state.settings.fpsPayeeName = String(cfg.fpsPayeeName || '').trim();
      state.settings.includePayLink = cfg.includePayLink !== false;
      if (typeof cfg.paymentNote === 'string' && cfg.paymentNote.trim()) {
        state.settings.paymentNote = cfg.paymentNote.trim();
      }
      return;
    }

    // 向下兼容：若同一帳號本機已有舊 PayMe / FPS 設定但雲端仍空白，自動背景幫用戶遷移上雲端
    if (allowAutoMigrate && isCloudConfigured() && hasPaymentMethodConfigured(state.settings)) {
      syncPaymentSettingsToCloud(true);
    }
  }

  async function syncPaymentSettingsToCloud(silent = false) {
    if (!isCloudConfigured()) return false;
    try {
      const res = await gasPost('savePaymentSettings', {
        paymentConfig: getLocalPaymentConfigPayload()
      });
      if (res.data && res.data.user) {
        state.currentUser = res.data.user;
        saveSettingsLocal();
      }
      return true;
    } catch (err) {
      if (!silent) {
        showToast(`已儲存於本機，但雲端同步失敗：${err.message}`, 4000);
      }
      return false;
    }
  }

  async function syncPullFromCloud(silent = false) {
    if (!isCloudConfigured()) {
      setSyncIndicator('local', '本機模式');
      return false;
    }

    setSyncIndicator('syncing', '同步中…');
    try {
      const res = await gasPost('getAllData');
      if (res.data) {
        if (res.data.user) {
          const sameAccount = !state.settings.lastUsername || state.settings.lastUsername === res.data.user.username;
          state.currentUser = res.data.user;
          if (!sameAccount) {
            resetLocalPaymentSettings();
          }
          applyUserPaymentConfig(res.data.user, { allowAutoMigrate: sameAccount });
          saveSettingsLocal();
        }
        if (Array.isArray(res.data.bills)) {
          state.bills = res.data.bills;
          saveBillsLocal();
        }
        if (Array.isArray(res.data.colleagues)) {
          state.colleagues = uniqueNames(res.data.colleagues);
          saveColleaguesLocal();
        }
        if (Array.isArray(res.data.sharedRestaurants)) {
          state.sharedRestaurants = res.data.sharedRestaurants;
          saveSharedRestaurantsLocal();
        }
        if (typeof res.data.sharedAiEnabled === 'boolean') {
          state.sharedAiEnabled = res.data.sharedAiEnabled;
        }
      }
      setSyncIndicator('ok', '雲端已同步');
      renderAll();
      if (!silent) showToast('已從 Google Sheets 同步最新紀錄');
      return true;
    } catch (err) {
      console.error('Cloud sync failed:', err);
      setSyncIndicator('err', '同步失敗');
      if (!silent) showToast(`雲端同步失敗：${err.message}`, 4000);
      return false;
    }
  }

  // ==================== Image Compression & Gemini Vision OCR ====================

  function compressImageFile(file, maxDimension = 1400, quality = 0.78) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('讀取圖片失敗'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('無法解碼圖片檔案'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDimension || height > maxDimension) {
            if (width >= height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          const mimeType = 'image/jpeg';
          const dataUrl = canvas.toDataURL(mimeType, quality);
          const base64 = dataUrl.split(',')[1];
          const sizeKB = Math.round((base64.length * 3) / 4 / 1024);

          resolve({ dataUrl, base64, mimeType, sizeKB });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function buildReceiptOcrPrompt() {
    return [
      '你係一位專精香港及亞洲餐廳收據嘅 OCR 記賬助手。請仔細分析呢張收據相片，並嚴格只輸出 JSON（不要加 markdown 代碼塊或任何額外解釋文字）。',
      'JSON 結構必須如下：',
      '{',
      '  "restaurantName": "餐廳名稱（若睇唔清請留空字串）",',
      '  "district": "餐廳所在香港地區（例如：觀塘、中環、尖沙咀、銅鑼灣，可從收據地址推斷；睇唔出留空字串）",',
      '  "epay": "若收據印有 Visa/Master/Octopus/PayMe/Alipay/FPS 等電子支付填 yes，若寫明只收現金填 no，睇唔出留空字串",',
      '  "date": "YYYY-MM-DD（若無日期請留空字串）",',
      '  "items": [',
      '    { "name": "食物或飲品名稱", "qty": 1, "unitPrice": 58 }',
      '  ],',
      '  "serviceChargeRate": 10,',
      '  "serviceChargeAmount": 0,',
      '  "discountAmount": 0,',
      '  "totalAmount": 0',
      '}',
      '規則：',
      '1. 若某項寫「2 x $45 = $90」，qty 填 2，unitPrice 填 45。',
      '2. 若有茶位費、打包費、加錢轉凍飲（例如 $3）等收費項目，請單獨列為一個項目。',
      '3. 價錢為 $0 / $0.00 嘅免費口味附註（例如「L少甜」「L少冰」「L中辣」「L拉麵」「L小甜小冰」「LT $0.00」等）請勿單獨列作 item，可直接忽略或附註喺所屬主菜名稱括號內。',
      '4. 若單據有「加一」或「10% Service Charge」，serviceChargeRate 填 10；沒有則填 0。',
      '5. discountAmount 必須只填真正嘅「折扣 / Discount / 優惠 / 現金券 / 減免」正數金額（例如減 $30 填 30）；無折扣一律填 0。⚠️ 切勿將「八達通餘額 / 餘額 / 找贖 / 實收 / 扣除金額 / 現金付款 / Balance / Change / Tendered」誤當作 discountAmount！',
      '6. totalAmount 填單據嘅「合計 / 總金額 / Total」（實付總額），切勿填八達通餘額或找贖。',
      '7. 所有金額必須為純數字（不要帶 $ 符號）。'
    ].join('\n');
  }

  function extractJsonObject(rawText) {
    const cleaned = String(rawText || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/```json\s*/gi, '')
      .replace(/```/g, '')
      .trim();
    try {
      return JSON.parse(cleaned);
    } catch (e) {
      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      }
      throw new Error('無法解析 AI 回傳嘅 JSON 格式');
    }
  }

  async function callOpenAICompatibleVision(endpoint, apiKey, model, base64, mimeType, isOpenRouter = false) {
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    };
    if (isOpenRouter) {
      headers['HTTP-Referer'] = window.location.origin || 'https://lunchsplit.app';
      headers['X-Title'] = 'LunchSplit';
    }

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.1,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: buildReceiptOcrPrompt() },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${mimeType};base64,${base64}`
                }
              }
            ]
          }
        ]
      })
    });

    if (!resp.ok) {
      const errTxt = await resp.text();
      if (resp.status === 401) throw new Error('API Key 無效或未正確複製 (401)');
      if (resp.status === 402) throw new Error('帳戶餘額不足 (402)：可改選 :free 免費模型或增值少少');
      if (resp.status === 429) throw new Error('免費模型暫時繁忙或超過速率限制 (429)，請稍候再試或改用其他模型');
      if (resp.status === 404) throw new Error(`搵唔到模型「${model}」(404)，請喺設定更換其他模型 ID`);
      if (resp.status === 503 || resp.status === 502 || resp.status === 504) {
        throw new Error(`模型供應商暫時故障 (${resp.status})：${errTxt.slice(0, 140)}`);
      }
      throw new Error(`AI API 錯誤 (${resp.status})：${errTxt.slice(0, 180)}`);
    }

    const data = await resp.json();
    const msgObj = data?.choices?.[0]?.message || {};
    const content = msgObj.content;
    const rawText = Array.isArray(content)
      ? content.map((part) => (typeof part === 'string' ? part : part.text || '')).join('\n')
      : (content || msgObj.reasoning || '');

    if (!rawText) {
      throw new Error('AI 沒有回傳任何識別文字');
    }
    return {
      parsed: extractJsonObject(rawText),
      actualModel: data?.model || model
    };
  }

  async function callGeminiDirect(base64, mimeType) {
    const apiKey = state.settings.aiApiKey.trim();
    const model = state.settings.aiModel || 'gemini-2.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: buildReceiptOcrPrompt() },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: base64
                }
              }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json'
        }
      })
    });

    if (!resp.ok) {
      const errTxt = await resp.text();
      throw new Error(`Gemini API 錯誤 (${resp.status})：${errTxt.slice(0, 180)}`);
    }

    const data = await resp.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Gemini 沒有回傳任何識別文字');
    }

    return extractJsonObject(rawText);
  }

  function showOcrBanner(message, { loading = false, isError = false } = {}) {
    const banner = document.getElementById('ocr-status-banner');
    const spinner = document.getElementById('ocr-spinner');
    const text = document.getElementById('ocr-status-text');
    banner.classList.add('visible');
    banner.classList.toggle('error', isError);
    spinner.style.display = loading ? 'inline-block' : 'none';
    text.textContent = message;
  }

  function hideOcrBanner() {
    document.getElementById('ocr-status-banner').classList.remove('visible');
  }

  async function handleReceiptFileSelected(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('請選擇圖片檔案（JPG / PNG / HEIC）');
      return;
    }

    try {
      showOcrBanner('正在壓縮單據相片以加快識別及省流量…', { loading: true });
      const compressed = await compressImageFile(file);
      state.draft.receiptPreviewUrl = compressed.dataUrl;
      state.draft.receiptImagePayload = {
        base64: compressed.base64,
        mimeType: compressed.mimeType,
        sizeKB: compressed.sizeKB
      };
      renderReceiptPreview();
      await runOcrOnDraftReceipt();
    } catch (err) {
      showOcrBanner(`處理圖片失敗：${err.message}`, { isError: true });
    }
  }

  async function runOcrOnDraftReceipt() {
    const payload = state.draft.receiptImagePayload;
    if (!payload || !payload.base64) {
      showToast('請先影相或上傳單據相片');
      return;
    }

    const provider = state.settings.aiProvider || 'openrouter';
    const apiKey = (state.settings.aiApiKey || '').trim();
    const model = (state.settings.aiModel || '').trim() || (provider === 'gemini' ? 'gemini-2.5-flash' : 'openrouter/free');
    const hasLocalKey = Boolean(apiKey);
    const hasCloud = isCloudConfigured();

    if (!hasLocalKey && !hasCloud) {
      showOcrBanner('尚未填寫 AI API Key：請前往「設定與同步」輸入 OpenRouter API Key，或手動輸入食物項目。', { isError: true });
      return;
    }

    const providerLabel = provider === 'openrouter' ? 'OpenRouter AI' : provider === 'gemini' ? 'Gemini AI' : '自訂視覺 AI';
    showOcrBanner(`${providerLabel}（${model}）正在分析單據（約需 3–10 秒）…`, { loading: true });
    try {
      let parsed;
      let usedModel = model;
      if (hasLocalKey) {
        if (provider === 'openrouter') {
          const isFreeMode = model === 'openrouter/free' || model.endsWith(':free');
          const candidates = isFreeMode
            ? [model, ...OPENROUTER_FREE_VISION_FALLBACKS.filter((m) => m !== model)]
            : [model];
          let lastErr = null;
          const triedErrors = [];
          for (let i = 0; i < candidates.length; i++) {
            const candidate = candidates[i];
            if (i > 0) {
              showOcrBanner(`上一個模型暫時故障／繁忙，自動切換備用免費模型（${candidate}）…`, { loading: true });
            }
            try {
              const res = await callOpenAICompatibleVision(
                'https://openrouter.ai/api/v1/chat/completions',
                apiKey,
                candidate,
                payload.base64,
                payload.mimeType,
                true
              );
              parsed = res.parsed;
              usedModel = res.actualModel || candidate;
              lastErr = null;
              break;
            } catch (e) {
              lastErr = e;
              const shortReason = (e.message || '').match(/\(\d{3}\)/)?.[0] || '錯誤';
              triedErrors.push(`${candidate} ${shortReason}`);
              const isFatalAuthOrBilling = /\(401\)|\(402\)/.test(e.message || '');
              if (isFatalAuthOrBilling || i === candidates.length - 1) {
                if (!isFatalAuthOrBilling && candidates.length > 1) {
                  throw new Error(`已自動嘗試 ${candidates.length} 個免費視覺模型均暫時繁忙或維護中（${triedErrors.join(' → ')}）。建議稍候 1 分鐘重試，或於設定轉用極平付費模型 google/gemini-2.5-flash。`);
                }
                throw e;
              }
            }
          }
          if (lastErr) throw lastErr;
        } else if (provider === 'custom') {
          const customEndpoint = (state.settings.aiCustomEndpoint || '').trim();
          if (!customEndpoint) {
            throw new Error('請先喺「設定與同步」填寫自訂 API Endpoint URL');
          }
          const relayViaGas = async () => {
            showOcrBanner(`正在經 Google Apps Script 後端安全轉發（${model}）…`, { loading: true });
            const res = await gasPost('ocrReceipt', {
              provider: 'custom',
              endpoint: customEndpoint,
              apiKey,
              model,
              imageBase64: payload.base64,
              mimeType: payload.mimeType,
              promptText: buildReceiptOcrPrompt()
            });
            return { parsed: res.data, actualModel: model };
          };

          // api.z.ai 伺服器有瀏覽器 CORS 限制，若已連接雲端後端則直接經 Apps Script 轉發
          if (/^https:\/\/api\.z\.ai\//i.test(customEndpoint) && hasCloud) {
            const relayRes = await relayViaGas();
            parsed = relayRes.parsed;
            usedModel = relayRes.actualModel || model;
          } else {
            try {
              const customRes = await callOpenAICompatibleVision(
                customEndpoint,
                apiKey,
                model,
                payload.base64,
                payload.mimeType,
                false
              );
              parsed = customRes.parsed;
              usedModel = customRes.actualModel || model;
            } catch (directErr) {
              const isCorsOrNetwork = /failed to fetch|networkerror|load failed|cors/i.test(directErr?.message || '');
              if (isCorsOrNetwork && hasCloud) {
                const relayRes = await relayViaGas();
                parsed = relayRes.parsed;
                usedModel = relayRes.actualModel || model;
              } else {
                throw directErr;
              }
            }
          }
        } else {
          parsed = await callGeminiDirect(payload.base64, payload.mimeType);
        }
      } else {
        showOcrBanner('正在使用「團隊共用 AI（後端安全通道）」識別單據，請稍候…', { loading: true });
        const res = await gasPost('ocrReceipt', {
          imageBase64: payload.base64,
          mimeType: payload.mimeType,
          model,
          promptText: buildReceiptOcrPrompt()
        });
        parsed = res.data;
        if (parsed && parsed._usedModel) {
          usedModel = parsed._sharedAi ? `團隊共用 ${parsed._usedModel}` : parsed._usedModel;
        }
      }

      const ocrFixes = applyOcrResultToDraft(parsed);
      const fixNotes = [];
      if (ocrFixes?.correctedFalseDiscount > 0) {
        fixNotes.push(`已自動過濾誤讀嘅餘額／找贖數值 $${ocrFixes.correctedFalseDiscount.toFixed(1)}`);
      }
      if (ocrFixes?.correctedFalseSc) {
        fixNotes.push('已自動修正免加一');
      }
      if (ocrFixes?.filteredZeroCount > 0) {
        fixNotes.push(`已隱藏 ${ocrFixes.filteredZeroCount} 項 $0 附註`);
      }
      const fixSuffix = fixNotes.length > 0 ? `（${fixNotes.join('・')}）` : '';
      showOcrBanner(`單據識別完成（使用 ${usedModel}）${fixSuffix}！請核對項目名稱與價錢，然後點選「邊個食咗」。`);
      showToast('AI 單據識別完成！');
    } catch (err) {
      console.error('OCR Error:', err);
      showOcrBanner(`AI 識別失敗：${err.message}（你仍可手動修改或新增項目）`, { isError: true });
    }
  }

  function applyOcrResultToDraft(ocr) {
    const fixes = { filteredZeroCount: 0, correctedFalseDiscount: 0, correctedFalseSc: false };
    if (!ocr || typeof ocr !== 'object') return fixes;
    if (ocr.restaurantName) state.draft.restaurantName = String(ocr.restaurantName).trim();
    if (ocr.district) state.draft.district = String(ocr.district).trim();
    if (ocr.epay === 'yes' || ocr.epay === 'no') state.draft.epay = ocr.epay;
    if (ocr.date && /^\d{4}-\d{2}-\d{2}$/.test(String(ocr.date))) {
      state.draft.date = String(ocr.date);
    }

    let scRate = Number(ocr.serviceChargeRate);
    scRate = (!isNaN(scRate) && scRate >= 0) ? scRate : 0;

    let discAmt = Math.abs(Number(ocr.discountAmount || 0));
    discAmt = (!isNaN(discAmt) && discAmt > 0) ? round2(discAmt) : 0;

    const totalNum = Number(ocr.totalAmount);
    const detectedTotal = !isNaN(totalNum) && totalNum > 0 ? round2(totalNum) : null;
    state.draft.ocrDetectedTotal = detectedTotal;

    if (Array.isArray(ocr.items) && ocr.items.length > 0) {
      const normalizedItems = ocr.items.map((it) => {
        const qty = Math.max(1, Number(it.qty) || 1);
        const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
        return {
          id: uid('item'),
          name: String(it.name || '').trim() || '未命名食物',
          qty,
          unitPrice,
          diners: []
        };
      });
      const paidItems = normalizedItems.filter((it) => it.unitPrice > 0);
      if (paidItems.length > 0 && paidItems.length < normalizedItems.length) {
        fixes.filteredZeroCount = normalizedItems.length - paidItems.length;
        state.draft.items = paidItems;
      } else {
        state.draft.items = normalizedItems;
      }
    }

    // 數學自動防呆核對：防止 AI 將「八達通餘額 / 找贖 / 實收」誤填為折扣，或無加一單據誤加 10%
    if (detectedTotal !== null && Array.isArray(state.draft.items) && state.draft.items.length > 0) {
      const subtotal = round2(state.draft.items.reduce((sum, it) => sum + round2(it.qty * it.unitPrice), 0));
      if (subtotal > 0) {
        const calcTotal = (rate, disc) => round2(Math.max(0, subtotal + round2((subtotal * rate) / 100) - disc));
        const errCurrent = Math.abs(calcTotal(scRate, discAmt) - detectedTotal);
        if (discAmt > 0) {
          const errNoDisc = Math.abs(calcTotal(scRate, 0) - detectedTotal);
          if (errNoDisc <= 0.5 && errCurrent > 1.0) {
            fixes.correctedFalseDiscount = discAmt;
            discAmt = 0;
          }
        }
        if (scRate > 0) {
          const errNow = Math.abs(calcTotal(scRate, discAmt) - detectedTotal);
          const errNoSc = Math.abs(calcTotal(0, discAmt) - detectedTotal);
          if (errNoSc <= 0.5 && errNow > 1.0) {
            fixes.correctedFalseSc = true;
            scRate = 0;
          }
        }
      }
    }

    state.draft.serviceChargeRate = scRate;
    if (discAmt > 0) {
      state.draft.discountType = 'amount';
      state.draft.discountValue = discAmt;
    } else {
      state.draft.discountValue = 0;
    }

    renderBillWorkspace();
    return fixes;
  }

  function loadSimulatedOcrReceipt() {
    const myName = state.settings.myName || '我';
    const sampleDiners = uniqueNames([myName, '陳大文', '李小美', '張志明']);
    sampleDiners.forEach((n) => {
      if (n !== myName && !state.colleagues.includes(n)) {
        state.colleagues.push(n);
      }
    });
    saveColleaguesLocal();

    state.draft.restaurantName = '太興燒味餐廳（中環店）';
    state.draft.district = '中環';
    state.draft.rating = 4;
    state.draft.date = getTodayString();
    state.draft.serviceChargeRate = 10;
    state.draft.discountType = 'amount';
    state.draft.discountValue = 20;
    state.draft.scAfterDiscount = false;
    state.draft.ocrDetectedTotal = 365.0;
    state.draft.notes = '模擬單據測試（匯豐卡滿 $300 減 $20）';
    state.draft.selectedDiners = sampleDiners;
    state.draft.items = [
      { id: uid('item'), name: '燒鵝瀨粉', qty: 1, unitPrice: 72, diners: ['陳大文'] },
      { id: uid('item'), name: '冰鎮奶茶', qty: 2, unitPrice: 24, diners: ['陳大文', myName] },
      { id: uid('item'), name: '叉燒煎蛋飯', qty: 1, unitPrice: 66, diners: [myName] },
      { id: uid('item'), name: '瑞士雞翼撈丁', qty: 1, unitPrice: 68, diners: ['李小美'] },
      { id: uid('item'), name: '乾炒牛河', qty: 1, unitPrice: 74, diners: ['張志明'] },
      { id: uid('item'), name: '郊外油菜（大）', qty: 1, unitPrice: 22, diners: sampleDiners.slice() }
    ];

    showOcrBanner('已載入模擬香港茶餐廳單據！你可以試下改價錢、點選 Share 同睇右邊/下面即時分賬及每人卡路里。');
    renderBillWorkspace();
    showToast('已載入模擬單據');
  }

  // ==================== Proportional Split Math Engine ====================

  function calculateDraftSummary() {
    const d = state.draft;
    const myName = state.settings.myName || '我';

    const itemsWithTotals = d.items.map((item) => {
      const qty = Math.max(0, Number(item.qty) || 0);
      const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
      const lineTotal = round2(qty * unitPrice);
      const validDiners = (item.diners || []).filter((name) => d.selectedDiners.includes(name));
      return { ...item, qty, unitPrice, lineTotal, diners: validDiners };
    });

    const subtotal = round2(itemsWithTotals.reduce((acc, it) => acc + it.lineTotal, 0));

    let discountAmount = 0;
    const discVal = Math.max(0, Number(d.discountValue) || 0);
    if (d.discountType === 'percent') {
      discountAmount = round2(subtotal * (Math.min(100, discVal) / 100));
    } else {
      discountAmount = round2(Math.min(subtotal, discVal));
    }

    const scRate = Math.max(0, Number(d.serviceChargeRate) || 0);
    const scBase = d.scAfterDiscount ? Math.max(0, subtotal - discountAmount) : subtotal;
    const serviceChargeAmount = round2(scBase * (scRate / 100));
    const totalAmount = round2(subtotal - discountAmount + serviceChargeAmount);

    // 計算每人食物小計、明細清單，以及逐人估算卡路里 / 蛋白質
    const personMap = {};
    d.selectedDiners.forEach((name) => {
      personMap[name] = {
        colleagueName: name,
        isSelf: name === myName,
        foodSubtotal: 0,
        kcal: 0,
        protein: 0,
        itemsLines: []
      };
    });

    let unassignedItemsCount = 0;
    itemsWithTotals.forEach((it) => {
      if (it.lineTotal <= 0 && !it.name.trim()) return;
      if (it.diners.length === 0) {
        unassignedItemsCount++;
        return;
      }
      const perPersonShare = it.lineTotal / it.diners.length;
      const shareTag = it.diners.length > 1 ? ` (${it.diners.length}人Share)` : '';
      const qtyTag = it.qty > 1 ? ` ×${it.qty}` : '';
      const est = estimateDishNutrition(it.name);
      const portionQty = (it.qty || 1) / it.diners.length;
      const perPersonKcal = est.kcal * portionQty;
      const perPersonProtein = est.protein * portionQty;

      it.diners.forEach((name) => {
        if (!personMap[name]) return;
        personMap[name].foodSubtotal += perPersonShare;
        personMap[name].kcal += perPersonKcal;
        personMap[name].protein += perPersonProtein;
        personMap[name].itemsLines.push(`• ${it.name || '食物'}${qtyTag}${shareTag} ${formatMoney(perPersonShare)}`);
      });
    });

    const splits = d.selectedDiners.map((name) => {
      const p = personMap[name];
      const foodSub = round2(p.foodSubtotal);
      const ratio = subtotal > 0 ? p.foodSubtotal / subtotal : 0;
      const scShare = round2(serviceChargeAmount * ratio);
      const discShare = round2(discountAmount * ratio);
      const finalAmt = round2(foodSub - discShare + scShare);

      const prevPaid = d.existingPaidMap[name];
      const paid = p.isSelf ? true : Boolean(prevPaid && prevPaid.paid);
      const paidAt = p.isSelf ? new Date().toISOString() : (prevPaid?.paidAt || '');

      return {
        id: uid('split'),
        colleagueName: name,
        isSelf: p.isSelf,
        foodSubtotal: foodSub,
        serviceChargeShare: scShare,
        discountShare: discShare,
        finalAmount: finalAmt,
        kcal: Math.round(p.kcal),
        protein: round2(p.protein),
        paid,
        paidAt,
        itemsSummary: p.itemsLines.join('\n')
      };
    });

    const collectibleTotal = round2(
      splits.filter((s) => !s.isSelf).reduce((acc, s) => acc + s.finalAmount, 0)
    );

    return {
      itemsWithTotals,
      subtotal,
      serviceChargeRate: scRate,
      serviceChargeAmount,
      discountType: d.discountType,
      discountValue: discVal,
      discountAmount,
      totalAmount,
      collectibleTotal,
      unassignedItemsCount,
      splits
    };
  }

  // ==================== Debt Aggregation & WhatsApp Generator ====================

  function aggregateDebtsByColleague() {
    const map = {};

    state.bills.forEach((bill) => {
      (bill.splits || []).forEach((sp) => {
        if (sp.isSelf || sp.finalAmount <= 0) return;
        const name = sp.colleagueName;
        if (!name) return;

        if (!map[name]) {
          map[name] = {
            colleagueName: name,
            unpaidTotal: 0,
            paidTotal: 0,
            unpaidCount: 0,
            paidCount: 0,
            meals: []
          };
        }

        const entry = map[name];
        const mealObj = {
          billId: bill.id,
          date: bill.date || '',
          restaurantName: bill.restaurantName || '未命名餐廳',
          receiptUrl: bill.receiptUrl || '',
          serviceChargeRate: bill.serviceChargeRate || 0,
          foodSubtotal: Number(sp.foodSubtotal || 0),
          serviceChargeShare: Number(sp.serviceChargeShare || 0),
          discountShare: Number(sp.discountShare || 0),
          finalAmount: Number(sp.finalAmount || 0),
          paid: Boolean(sp.paid),
          paidAt: sp.paidAt || '',
          itemsSummary: sp.itemsSummary || ''
        };

        entry.meals.push(mealObj);
        if (mealObj.paid) {
          entry.paidTotal = round2(entry.paidTotal + mealObj.finalAmount);
          entry.paidCount++;
        } else {
          entry.unpaidTotal = round2(entry.unpaidTotal + mealObj.finalAmount);
          entry.unpaidCount++;
        }
      });
    });

    return Object.values(map).sort((a, b) => {
      if (b.unpaidTotal !== a.unpaidTotal) return b.unpaidTotal - a.unpaidTotal;
      return a.colleagueName.localeCompare(b.colleagueName, 'zh-Hant');
    });
  }

  function encodeRateShareData(colleagueName, meals) {
    const gasUrl = (state.settings.gasUrl || '').trim();
    const gasMatch = gasUrl.match(/^https:\/\/script\.google\.com\/macros\/s\/([^/]+)\/exec$/);
    const seenBill = new Set();
    const compactMeals = [];
    meals.forEach((m) => {
      if (!m.billId || seenBill.has(m.billId)) return;
      seenBill.add(m.billId);
      const bill = state.bills.find((b) => b.id === m.billId);
      const meta = bill ? parseBillMeta(bill) : { district: '' };
      compactMeals.push([
        String(m.billId),
        String(m.restaurantName || '餐廳').trim(),
        String(m.date || '').slice(0, 10),
        String(meta.district || '').trim()
      ]);
    });
    const payload = {
      ...(gasMatch ? { s: gasMatch[1] } : { u: gasUrl }),
      c: String(colleagueName || '').trim(),
      m: compactMeals.slice(0, 20)
    };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeRateShareData(encoded) {
    try {
      let b64 = String(encoded || '').replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const obj = JSON.parse(new TextDecoder().decode(bytes));
      const gasUrl = obj && obj.s
        ? `https://script.google.com/macros/s/${obj.s}/exec`
        : String((obj && obj.u) || '');
      if (!obj || !gasUrl || !obj.c || !Array.isArray(obj.m)) return null;
      const meals = obj.m
        .filter((row) => Array.isArray(row) && row[0] && row[1])
        .map((row) => ({
          billId: String(row[0]),
          restaurantName: String(row[1]),
          date: String(row[2] || ''),
          district: String(row[3] || ''),
          openRiceUrl: buildOpenRiceUrl(String(row[1]))
        }));
      return { gasUrl, colleagueName: String(obj.c), meals };
    } catch (e) {
      return null;
    }
  }

  function buildPublicRatingUrl(colleagueName, targetMeals) {
    if (!state.settings.gasUrl || !state.settings.gasUrl.trim() || !targetMeals || targetMeals.length === 0) {
      return '';
    }
    const token = encodeRateShareData(colleagueName, targetMeals);
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?rate=${token}`;
  }

  // ==================== HK FPS EMVCo QR & PayMe Dedicated Payment Page (?pay=...) ====================

  const HK_FPS_BANK_NAMES = {
    '004': '滙豐銀行 HSBC',
    '024': '恒生銀行 Hang Seng',
    '012': '中國銀行（香港）BOCHK',
    '003': '渣打銀行 Standard Chartered',
    '016': '星展銀行 DBS',
    '015': '東亞銀行 BEA',
    '006': '花旗銀行 Citibank',
    '020': '招商永隆銀行 CMB Wing Lung',
    '018': '中信銀行（國際）CNCBI',
    '028': '大眾銀行 Public Bank',
    '035': '華僑銀行 OCBC HK',
    '040': '大新銀行 Dah Sing',
    '041': '創興銀行 Chong Hing',
    '009': '中國建設銀行（亞洲）CCB Asia',
    '072': '中國工商銀行（亞洲）ICBC Asia',
    '387': '眾安銀行 ZA Bank',
    '389': 'Mox Bank',
    '390': 'WeLab Bank',
    '388': 'Livi Bank',
    '391': '富融銀行 Fusion Bank',
    '392': 'PAObank',
    '393': '螞蟻銀行 Ant Bank',
    '395': '天星銀行 Airstar',
    '954': 'PayMe',
    '931': 'AlipayHK',
    '930': 'WeChat Pay HK',
    '948': '八達通銀包 Octopus',
    '935': 'Tap & Go 拍住賞'
  };

  function normalizePayMeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    // 支援直接貼上 PayMe App 分享嘅整段文字（例如「撳呢度 PayMe 畀我 https://payme.hsbc/xxxx」）
    const urlMatch = s.match(/https?:\/\/[^\s"'<>）)】，,。！!？?]+/i);
    if (urlMatch) return urlMatch[0];
    const bareMatch = s.match(/payme\.hsbc\/[^\s"'<>）)】，,。！!？?]+/i);
    if (bareMatch) return `https://${bareMatch[0]}`;
    if (/^payme\.hsbc/i.test(s)) return `https://${s.split(/\s+/)[0]}`;
    return '';
  }

  function normalizeHkMobileForFps(raw) {
    const digits = String(raw || '').replace(/[^\d]/g, '');
    if (digits.length === 8) return `+852-${digits}`;
    if (digits.length === 11 && digits.startsWith('852')) return `+852-${digits.slice(3)}`;
    return String(raw || '').trim();
  }

  function emvTlv(id, value) {
    const s = String(value ?? '');
    return `${id}${String(s.length).padStart(2, '0')}${s}`;
  }

  function crc16CcittFalse(str) {
    let crc = 0xffff;
    for (let i = 0; i < str.length; i++) {
      crc ^= (str.charCodeAt(i) & 0xff) << 8;
      for (let j = 0; j < 8; j++) {
        crc = (crc & 0x8000) ? (((crc << 1) ^ 0x1021) & 0xffff) : ((crc << 1) & 0xffff);
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  function buildHkFpsQrPayload({ fpsType, fpsValue, bankCode = '', amount = 0, payeeName = '', refLabel = '' }) {
    const type = String(fpsType || '').trim();
    const val = String(fpsValue || '').trim();
    if (!type || !val) return '';

    let accountInfo = emvTlv('00', 'hk.com.hkicl');
    if (type === 'fps_id') {
      const cleanId = val.replace(/[^\d]/g, '');
      if (!cleanId) return '';
      // 按香港金管局 HKQR 規格：使用 FPS ID（02）時不填銀行代碼（01）
      accountInfo += emvTlv('02', cleanId);
    } else if (type === 'mobile') {
      const cleanBank = String(bankCode || '').replace(/[^\d]/g, '');
      if (cleanBank.length === 3) accountInfo += emvTlv('01', cleanBank);
      accountInfo += emvTlv('03', normalizeHkMobileForFps(val));
    } else if (type === 'email') {
      const cleanBank = String(bankCode || '').replace(/[^\d]/g, '');
      if (cleanBank.length === 3) accountInfo += emvTlv('01', cleanBank);
      accountInfo += emvTlv('04', val);
    } else {
      return '';
    }

    const numAmt = Number(amount);
    const hasAmount = Number.isFinite(numAmt) && numAmt > 0;
    const asciiName = String(payeeName || '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, 25) || 'NA';

    let payload = '';
    payload += emvTlv('00', '01');
    payload += emvTlv('01', hasAmount ? '12' : '11');
    payload += emvTlv('26', accountInfo);
    payload += emvTlv('52', '0000');
    payload += emvTlv('53', '344'); // HKD (ISO 4217)
    if (hasAmount) payload += emvTlv('54', numAmt.toFixed(2));
    payload += emvTlv('58', 'HK');
    payload += emvTlv('59', asciiName);
    payload += emvTlv('60', 'HK');

    const cleanRef = String(refLabel || '').replace(/[^A-Za-z0-9\-_.]/g, '').slice(0, 25);
    if (cleanRef) {
      payload += emvTlv('62', emvTlv('05', cleanRef));
    }

    payload += '6304';
    payload += crc16CcittFalse(payload);
    return payload;
  }

  // Pure-JS ISO/IEC 18004 QR Code Generator (Version 1-10, Byte Mode, ECC Level M)
  const QR_VERSIONS_M = [
    null,
    { total: 26, data: 16, ecPerBlock: 10, g1: [1, 16], g2: [0, 0], align: [] },
    { total: 44, data: 28, ecPerBlock: 16, g1: [1, 28], g2: [0, 0], align: [6, 18] },
    { total: 70, data: 44, ecPerBlock: 26, g1: [1, 44], g2: [0, 0], align: [6, 22] },
    { total: 100, data: 64, ecPerBlock: 18, g1: [2, 32], g2: [0, 0], align: [6, 26] },
    { total: 134, data: 86, ecPerBlock: 24, g1: [2, 43], g2: [0, 0], align: [6, 30] },
    { total: 172, data: 108, ecPerBlock: 16, g1: [4, 27], g2: [0, 0], align: [6, 34] },
    { total: 196, data: 124, ecPerBlock: 18, g1: [4, 31], g2: [0, 0], align: [6, 22, 38] },
    { total: 242, data: 154, ecPerBlock: 22, g1: [2, 38], g2: [2, 39], align: [6, 24, 42] },
    { total: 292, data: 182, ecPerBlock: 22, g1: [3, 36], g2: [2, 37], align: [6, 26, 46] },
    { total: 346, data: 216, ecPerBlock: 26, g1: [4, 43], g2: [1, 44], align: [6, 28, 50] }
  ];

  const QR_GF_EXP = new Uint8Array(512);
  const QR_GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      QR_GF_EXP[i] = x;
      QR_GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) QR_GF_EXP[i] = QR_GF_EXP[i - 255];
  })();

  function qrGfMul(a, b) {
    return a === 0 || b === 0 ? 0 : QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]];
  }

  function qrRsRemainder(dataBytes, ecLen) {
    let gen = [1];
    for (let i = 0; i < ecLen; i++) {
      const next = new Array(gen.length + 1).fill(0);
      const factor = QR_GF_EXP[i];
      for (let j = 0; j < gen.length; j++) {
        next[j] ^= gen[j];
        next[j + 1] ^= qrGfMul(gen[j], factor);
      }
      gen = next;
    }
    const res = new Uint8Array(ecLen);
    for (let i = 0; i < dataBytes.length; i++) {
      const factor = dataBytes[i] ^ res[0];
      res.copyWithin(0, 1);
      res[ecLen - 1] = 0;
      for (let j = 0; j < ecLen; j++) {
        res[j] ^= qrGfMul(gen[j + 1], factor);
      }
    }
    return res;
  }

  function generateQrMatrix(text) {
    const bytes = new TextEncoder().encode(String(text || ''));
    let version = 0;
    for (let v = 1; v <= 10; v++) {
      const ccBits = v < 10 ? 8 : 16;
      if (4 + ccBits + bytes.length * 8 <= QR_VERSIONS_M[v].data * 8) {
        version = v;
        break;
      }
    }
    if (!version) throw new Error('QR 資料長度超出支援範圍');

    const spec = QR_VERSIONS_M[version];
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    pushBits(0b0100, 4);
    pushBits(bytes.length, version < 10 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
    pushBits(0, Math.min(4, spec.data * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataCodewords.push(b);
    }
    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (dataCodewords.length < spec.data) {
      dataCodewords.push(padBytes[padIdx++ % 2]);
    }

    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    const addBlocks = (count, len) => {
      for (let i = 0; i < count; i++) {
        const blk = dataCodewords.slice(offset, offset + len);
        offset += len;
        dataBlocks.push(blk);
        ecBlocks.push(qrRsRemainder(blk, spec.ecPerBlock));
      }
    };
    addBlocks(spec.g1[0], spec.g1[1]);
    addBlocks(spec.g2[0], spec.g2[1]);

    const interleaved = [];
    const maxBlockLen = Math.max(...dataBlocks.map((b) => b.length));
    for (let i = 0; i < maxBlockLen; i++) {
      for (const blk of dataBlocks) if (i < blk.length) interleaved.push(blk[i]);
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
      for (const blk of ecBlocks) interleaved.push(blk[i]);
    }

    const size = version * 4 + 17;
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
    const base = Array.from({ length: size }, () => new Uint8Array(size));
    const setFunc = (r, c, dark) => {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      isFunc[r][c] = 1;
      base[r][c] = dark ? 1 : 0;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r0 + dr, c0 + dc, inOuter && (onBorder || inCenter));
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    const alignCoords = spec.align;
    for (let i = 0; i < alignCoords.length; i++) {
      for (let j = 0; j < alignCoords.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === alignCoords.length - 1) || (i === alignCoords.length - 1 && j === 0)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setFunc(alignCoords[i] + dr, alignCoords[j] + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }

    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFunc(8, i, false);
        setFunc(i, 8, false);
      }
    }
    for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, false);
    for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, false);
    setFunc(size - 8, 8, true);

    if (version >= 7) {
      let rem = version << 12;
      for (let i = 17; i >= 12; i--) if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
      const vBits = (version << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const bit = Boolean((vBits >> i) & 1);
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }

    const allBits = [];
    for (const byte of interleaved) {
      for (let i = 7; i >= 0; i--) allBits.push((byte >> i) & 1);
    }
    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = right - dx;
          if (!isFunc[r][c]) base[r][c] = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
        }
      }
      upward = !upward;
    }

    const maskFns = [
      (r, c) => (r + c) % 2 === 0,
      (r) => r % 2 === 0,
      (_, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
      (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
      (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    ];

    const coords1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];

    let bestGrid = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      const grid = base.map((row) => row.slice());
      const fn = maskFns[m];
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!isFunc[r][c] && fn(r, c)) grid[r][c] ^= 1;
        }
      }
      const data = (0b00 << 3) | (m & 7);
      let rem = data << 10;
      for (let i = 14; i >= 10; i--) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
      const fmt = ((data << 10) | rem) ^ 0x5412;
      for (let i = 0; i < 15; i++) {
        const bit = (fmt >> (14 - i)) & 1;
        const [r1, c1] = coords1[i];
        grid[r1][c1] = bit;
        if (i < 7) grid[size - 1 - i][8] = bit;
        else grid[8][size - 15 + i] = bit;
      }

      let score = 0;
      for (let r = 0; r < size; r++) {
        let run = 1;
        for (let c = 1; c < size; c++) {
          if (grid[r][c] === grid[r][c - 1]) {
            run++;
            if (run === 5) score += 3;
            else if (run > 5) score += 1;
          } else run = 1;
        }
      }
      for (let c = 0; c < size; c++) {
        let run = 1;
        for (let r = 1; r < size; r++) {
          if (grid[r][c] === grid[r - 1][c]) {
            run++;
            if (run === 5) score += 3;
            else if (run > 5) score += 1;
          } else run = 1;
        }
      }
      for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
          const v = grid[r][c];
          if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
        }
      }
      if (score < bestScore) {
        bestScore = score;
        bestGrid = grid;
      }
    }
    return { size, version, modules: bestGrid };
  }

  function renderQrToCanvas(canvas, text, pixelSize = 240) {
    if (!canvas || !text) return false;
    try {
      const qr = generateQrMatrix(text);
      const quiet = 4;
      const totalMods = qr.size + quiet * 2;
      const cell = Math.max(2, Math.floor(pixelSize / totalMods));
      const dim = totalMods * cell;
      canvas.width = dim;
      canvas.height = dim;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, dim, dim);
      ctx.fillStyle = '#111827';
      for (let r = 0; r < qr.size; r++) {
        for (let c = 0; c < qr.size; c++) {
          if (qr.modules[r][c]) {
            ctx.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
          }
        }
      }
      return true;
    } catch (err) {
      console.error('QR render failed:', err);
      return false;
    }
  }

  function downloadFpsQrCardPng({ payload, amount, payeeName, colleagueName, fpsLabel }) {
    if (!payload) return;
    const qr = generateQrMatrix(payload);
    const quiet = 4;
    const totalMods = qr.size + quiet * 2;
    const cell = 8;
    const qrDim = totalMods * cell;
    const padX = 48;
    const cardW = qrDim + padX * 2;
    const cardH = qrDim + 230;

    const canvas = document.createElement('canvas');
    canvas.width = cardW;
    canvas.height = cardH;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#f0fdfa';
    ctx.fillRect(0, 0, cardW, cardH);

    // Header bar
    ctx.fillStyle = '#0f766e';
    ctx.fillRect(0, 0, cardW, 74);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px "Noto Sans TC", "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('轉數快 FPS 收款碼（自動填銀碼）', cardW / 2, 47);

    // Amount
    ctx.fillStyle = '#0f766e';
    ctx.font = '800 38px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
    ctx.fillText(`HK$${Number(amount).toFixed(2)}`, cardW / 2, 128);

    // White QR box
    const qrX = padX;
    const qrY = 148;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(qrX, qrY, qrDim, qrDim);
    ctx.fillStyle = '#111827';
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          ctx.fillRect(qrX + (c + quiet) * cell, qrY + (r + quiet) * cell, cell, cell);
        }
      }
    }

    // Footer text
    ctx.fillStyle = '#334155';
    ctx.font = '600 18px "Noto Sans TC", sans-serif';
    const line1 = `收款人：${payeeName || '—'}${colleagueName ? ` · 付款人：${colleagueName}` : ''}`;
    ctx.fillText(line1, cardW / 2, qrY + qrDim + 34);
    ctx.fillStyle = '#64748b';
    ctx.font = '500 16px "Noto Sans TC", sans-serif';
    ctx.fillText(fpsLabel || '打開銀行 App → 轉數快掃碼 → 從相簿匯入', cardW / 2, qrY + qrDim + 62);

    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    const safeCol = String(colleagueName || 'FPS').replace(/[^\w\u4e00-\u9fff-]/g, '');
    a.download = `FPS收款_${safeCol}_HKD${Number(amount).toFixed(2)}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('📥 已儲存轉數快收款 QR 圖片！');
  }

  function hasPaymentMethodConfigured(settingsObj = state.settings) {
    const payme = normalizePayMeUrl(settingsObj.paymeLink);
    const hasFps = Boolean(settingsObj.fpsType && String(settingsObj.fpsValue || '').trim());
    return Boolean(payme || hasFps);
  }

  function extractGasScriptId(gasUrl) {
    const m = String(gasUrl || '').trim().match(/\/macros\/s\/([^/?#]+)\/exec/i);
    return m ? m[1] : '';
  }

  function buildGasUrlFromScriptId(scriptId) {
    const clean = String(scriptId || '').trim().replace(/[^A-Za-z0-9_-]/g, '');
    return clean ? `https://script.google.com/macros/s/${clean}/exec` : '';
  }

  function buildHubPayloadObject(colleagueName, targetMeals, total) {
    const paymeLink = state.settings.includePayLink ? normalizePayMeUrl(state.settings.paymeLink) : '';
    const hasFps = state.settings.includePayLink && Boolean(state.settings.fpsType && String(state.settings.fpsValue || '').trim());
    return {
      payeeName: (state.settings.fpsPayeeName || state.settings.myName || '我').trim().slice(0, 30),
      colleagueName: String(colleagueName || '').trim().slice(0, 30),
      amount: round2(Number(total) || 0),
      paymeLink,
      fpsType: hasFps ? String(state.settings.fpsType) : '',
      fpsValue: hasFps ? String(state.settings.fpsValue).trim() : '',
      fpsBankCode: hasFps && state.settings.fpsType !== 'fps_id'
        ? String(state.settings.fpsBankCode || '').replace(/[^\d]/g, '').slice(0, 3)
        : '',
      meals: (Array.isArray(targetMeals) ? targetMeals : []).slice(0, 12).map((m) => ({
        billId: String(m.billId || '').trim(),
        date: String(m.date || '').slice(0, 10),
        restaurantName: String(m.restaurantName || '餐廳').trim().slice(0, 40),
        amount: round2(Number(m.finalAmount) || 0),
        receiptUrl: /^https?:\/\//i.test(String(m.receiptUrl || '').trim()) ? String(m.receiptUrl).trim() : ''
      })),
      note: String(state.settings.paymentNote || '').trim().slice(0, 140)
    };
  }

  function encodePayShareData(data) {
    const payload = {
      n: String(data.payeeName || '').trim().slice(0, 30),
      c: String(data.colleagueName || '').trim().slice(0, 30),
      a: round2(Number(data.amount) || 0)
    };
    const payme = normalizePayMeUrl(data.paymeLink);
    if (payme) payload.p = payme;
    if (data.fpsType && String(data.fpsValue || '').trim()) {
      payload.ft = String(data.fpsType);
      payload.fv = String(data.fpsValue).trim();
      if (data.fpsType !== 'fps_id' && data.fpsBankCode) {
        payload.fb = String(data.fpsBankCode).replace(/[^\d]/g, '').slice(0, 3);
      }
    }
    const sid = extractGasScriptId(data.gasUrl || '');
    if (sid) payload.g = sid;
    if (Array.isArray(data.meals) && data.meals.length > 0) {
      payload.m = data.meals.slice(0, 8).map((m) => [
        String(m.date || '').slice(0, 10),
        String(m.restaurantName || '餐廳').trim().slice(0, 30),
        round2(Number(m.finalAmount ?? m.amount) || 0),
        /^https?:\/\//i.test(String(m.receiptUrl || '').trim()) ? String(m.receiptUrl).trim() : '',
        String(m.billId || '').trim()
      ]);
    }
    if (data.note && String(data.note).trim()) {
      payload.nt = String(data.note).trim().slice(0, 120);
    }
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodePayShareData(encoded) {
    try {
      let b64 = String(encoded || '').replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const obj = JSON.parse(new TextDecoder().decode(bytes));
      if (!obj || typeof obj !== 'object') return null;
      const amount = round2(Number(obj.a) || 0);
      const paymeLink = normalizePayMeUrl(obj.p || '');
      const fpsType = ['fps_id', 'mobile', 'email'].includes(obj.ft) ? obj.ft : '';
      const fpsValue = fpsType ? String(obj.fv || '').trim() : '';
      const fpsBankCode = fpsType && fpsType !== 'fps_id' ? String(obj.fb || '').replace(/[^\d]/g, '').slice(0, 3) : '';
      if (!paymeLink && !fpsValue) return null;
      const meals = Array.isArray(obj.m)
        ? obj.m
            .filter((row) => Array.isArray(row) && row.length >= 3)
            .map((row) => ({
              billId: String(row[4] || '').trim(),
              date: String(row[0] || ''),
              restaurantName: String(row[1] || ''),
              amount: round2(Number(row[2]) || 0),
              receiptUrl: /^https?:\/\//i.test(String(row[3] || '').trim()) ? String(row[3]).trim() : ''
            }))
        : [];
      return {
        payeeName: String(obj.n || '').trim() || '飯腳',
        colleagueName: String(obj.c || '').trim(),
        amount,
        paymeLink,
        fpsType,
        fpsValue,
        fpsBankCode,
        gasUrl: buildGasUrlFromScriptId(obj.g || '') || String(DEFAULT_CFG.GAS_WEBAPP_URL || '').trim(),
        meals,
        note: String(obj.nt || '').trim()
      };
    } catch (e) {
      return null;
    }
  }

  function buildPublicPaymentUrl(colleagueName, targetMeals, total) {
    if (!state.settings.includePayLink || !hasPaymentMethodConfigured() || !(total > 0)) {
      return '';
    }
    const token = encodePayShareData({
      payeeName: (state.settings.fpsPayeeName || state.settings.myName || '我').trim(),
      colleagueName,
      amount: total,
      paymeLink: state.settings.paymeLink,
      fpsType: state.settings.fpsType,
      fpsValue: state.settings.fpsValue,
      fpsBankCode: state.settings.fpsBankCode,
      gasUrl: state.settings.gasUrl,
      meals: targetMeals,
      note: state.settings.paymentNote
    });
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?pay=${token}`;
  }

  function renderPublicPayHub(rawData, gasUrl = '') {
    const errBox = document.getElementById('public-pay-error');
    const contentBox = document.getElementById('public-pay-content');
    const loadingBox = document.getElementById('public-pay-loading');
    if (loadingBox) loadingBox.style.display = 'none';

    if (!rawData || typeof rawData !== 'object') {
      if (contentBox) contentBox.style.display = 'none';
      if (errBox) {
        errBox.textContent = '專屬頁連結無效、已過期或已損毀，請聯絡收款人重新發送。';
        errBox.classList.add('visible');
      }
      return;
    }

    const decoded = {
      payeeName: String(rawData.payeeName || '').trim() || '飯腳',
      colleagueName: String(rawData.colleagueName || '').trim(),
      amount: round2(Number(rawData.amount) || 0),
      paymeLink: normalizePayMeUrl(rawData.paymeLink || ''),
      fpsType: ['fps_id', 'mobile', 'email'].includes(rawData.fpsType) ? rawData.fpsType : '',
      fpsValue: String(rawData.fpsValue || '').trim(),
      fpsBankCode: String(rawData.fpsBankCode || '').replace(/[^\d]/g, '').slice(0, 3),
      meals: Array.isArray(rawData.meals)
        ? rawData.meals.map((m) => ({
            billId: String(m.billId || '').trim(),
            date: String(m.date || ''),
            restaurantName: String(m.restaurantName || '餐廳'),
            amount: round2(Number(m.amount ?? m.finalAmount) || 0),
            receiptUrl: /^https?:\/\//i.test(String(m.receiptUrl || '').trim()) ? String(m.receiptUrl).trim() : ''
          }))
        : [],
      note: String(rawData.note || '').trim()
    };

    if (contentBox) contentBox.style.display = 'block';
    if (errBox) errBox.classList.remove('visible');

    const amtFixed = decoded.amount.toFixed(2);
    const greetEl = document.getElementById('public-pay-greeting');
    const amtEl = document.getElementById('public-pay-amount');
    const payeeEl = document.getElementById('public-pay-payee');
    const copyAmtBtn = document.getElementById('btn-public-copy-amount');

    if (greetEl) greetEl.textContent = decoded.colleagueName ? `Hi ${decoded.colleagueName}，今次飯錢應付` : '今次飯錢應付總額';
    if (amtEl) amtEl.textContent = `HK$${amtFixed}`;
    if (payeeEl) payeeEl.textContent = `收款人：${decoded.payeeName}`;
    if (copyAmtBtn) {
      copyAmtBtn.textContent = `📋 一鍵複製銀碼（${amtFixed}）`;
      copyAmtBtn.onclick = async () => {
        const ok = await copyTextToClipboard(amtFixed);
        showToast(ok ? `已複製銀碼 ${amtFixed}！` : '無法複製，請手動輸入銀碼');
      };
    }

    // PayMe Section
    const paymeBox = document.getElementById('public-pay-payme-box');
    if (decoded.paymeLink) {
      const openPaymeBtn = document.getElementById('btn-public-open-payme');
      if (paymeBox) paymeBox.style.display = 'block';
      if (openPaymeBtn) {
        openPaymeBtn.onclick = async () => {
          await copyTextToClipboard(amtFixed);
          showToast(`已複製銀碼 ${amtFixed}，正在打開 PayMe…`, 3000);
          setTimeout(() => {
            window.location.href = decoded.paymeLink;
          }, 220);
        };
      }
    } else if (paymeBox) {
      paymeBox.style.display = 'none';
    }

    // FPS Dynamic QR Section
    const fpsBox = document.getElementById('public-pay-fps-box');
    if (decoded.fpsType && decoded.fpsValue && decoded.amount > 0) {
      const refDate = getTodayString().replace(/-/g, '');
      const fpsPayload = buildHkFpsQrPayload({
        fpsType: decoded.fpsType,
        fpsValue: decoded.fpsValue,
        bankCode: decoded.fpsBankCode,
        amount: decoded.amount,
        payeeName: decoded.payeeName,
        refLabel: `LUNCH${refDate}`
      });

      const qrCanvas = document.getElementById('public-pay-qr-canvas');
      const qrCaption = document.getElementById('public-pay-qr-caption');
      const fpsMeta = document.getElementById('public-pay-fps-meta');
      const saveQrBtn = document.getElementById('btn-public-save-qr');
      const copyFpsBtn = document.getElementById('btn-public-copy-fps');

      if (fpsPayload && renderQrToCanvas(qrCanvas, fpsPayload, 240)) {
        if (fpsBox) fpsBox.style.display = 'block';
        if (qrCaption) qrCaption.textContent = `✅ 已自動預設金額：HK$${amtFixed}`;

        const typeLabel = decoded.fpsType === 'fps_id' ? 'FPS 識別碼' : (decoded.fpsType === 'mobile' ? '轉數快手機號碼' : '轉數快電郵');
        const displayVal = decoded.fpsType === 'mobile' ? normalizeHkMobileForFps(decoded.fpsValue) : decoded.fpsValue;
        const bankLabel = decoded.fpsBankCode ? (HK_FPS_BANK_NAMES[decoded.fpsBankCode] || `銀行編號 ${decoded.fpsBankCode}`) : (decoded.fpsType === 'fps_id' ? 'FPS ID 自動對應銀行' : '預設收款銀行');
        if (fpsMeta) {
          fpsMeta.innerHTML = `
            <div><strong>${escapeHtml(typeLabel)}：</strong><code>${escapeHtml(displayVal)}</code></div>
            <div><strong>收款機構：</strong>${escapeHtml(bankLabel)}</div>
          `;
        }
        if (saveQrBtn) {
          saveQrBtn.onclick = () => {
            downloadFpsQrCardPng({
              payload: fpsPayload,
              amount: decoded.amount,
              payeeName: decoded.payeeName,
              colleagueName: decoded.colleagueName,
              fpsLabel: `${typeLabel}: ${displayVal} (${bankLabel})`
            });
          };
        }
        if (copyFpsBtn) {
          const copyVal = decoded.fpsType === 'mobile' ? decoded.fpsValue.replace(/[^\d]/g, '').replace(/^852/, '') : decoded.fpsValue;
          copyFpsBtn.onclick = async () => {
            const ok = await copyTextToClipboard(copyVal);
            showToast(ok ? `已複製 ${typeLabel}：${copyVal}` : '無法複製，請手動複製');
          };
        }
      }
    } else if (fpsBox) {
      fpsBox.style.display = 'none';
    }

    // Meals Breakdown + Receipt Icon Buttons
    const mealsBox = document.getElementById('public-pay-meals-box');
    const mealsList = document.getElementById('public-pay-meals-list');
    if (decoded.meals.length > 0) {
      if (mealsBox) mealsBox.style.display = 'block';
      if (mealsList) {
        mealsList.innerHTML = decoded.meals
          .map((m) => `
            <div class="pay-meal-row">
              <span>${escapeHtml(m.date ? `${m.date} · ` : '')}${escapeHtml(m.restaurantName)}</span>
              <span class="pay-meal-right">
                ${m.receiptUrl ? `<a class="pay-meal-receipt-btn" href="${escapeHtml(m.receiptUrl)}" target="_blank" rel="noopener noreferrer">🧾 單據 ↗</a>` : ''}
                <strong>${formatMoney(m.amount)}</strong>
              </span>
            </div>
          `)
          .join('');
      }
    } else if (mealsBox) {
      mealsBox.style.display = 'none';
    }

    // Embedded 1-5 Star Restaurant Rating Box (when gasUrl & billIds are available)
    const rateBox = document.getElementById('public-pay-rate-box');
    const rateList = document.getElementById('public-pay-rate-list');
    const rateSubmitBtn = document.getElementById('btn-public-pay-submit-ratings');
    const rateDoneEl = document.getElementById('public-pay-rate-done');
    const rateableMeals = [];
    const seenBillIds = new Set();
    decoded.meals.forEach((m) => {
      if (m.billId && !seenBillIds.has(m.billId)) {
        seenBillIds.add(m.billId);
        rateableMeals.push({
          billId: m.billId,
          date: m.date,
          restaurantName: m.restaurantName,
          rating: 0,
          comment: ''
        });
      }
    });

    if (rateBox && rateList && rateSubmitBtn && gasUrl && decoded.colleagueName && rateableMeals.length > 0) {
      rateBox.style.display = 'block';
      if (rateDoneEl) rateDoneEl.style.display = 'none';
      rateSubmitBtn.style.display = 'inline-flex';
      rateSubmitBtn.disabled = false;
      rateSubmitBtn.textContent = '⭐ 提交我嘅評分';

      const renderEmbeddedRateCards = () => {
        rateList.innerHTML = rateableMeals
          .map((m, idx) => {
            const starsHtml = [1, 2, 3, 4, 5]
              .map((s) => `<button type="button" class="star-btn ${m.rating >= s ? 'filled' : ''}" data-hub-rate-idx="${idx}" data-star="${s}" aria-label="${s} 星">★</button>`)
              .join('');
            return `
              <div class="rate-card" style="background:#ffffff; border:1px solid #fde68a; border-radius:12px; padding:10px 12px; margin-bottom:8px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
                  <div>
                    <div style="font-weight:800; font-size:14px;">${escapeHtml(m.restaurantName)}</div>
                    <div style="font-size:12px; color:var(--ink-muted);">${escapeHtml(m.date)}</div>
                  </div>
                  <div class="star-picker" style="display:flex; gap:2px;">${starsHtml}</div>
                </div>
                <input
                  type="text"
                  class="input"
                  style="min-height:36px; font-size:13px;"
                  data-hub-rate-comment-idx="${idx}"
                  placeholder="可選：留一句簡短食評（例如：好味 / 抵食）"
                  value="${escapeHtml(m.comment)}"
                />
              </div>
            `;
          })
          .join('');
      };

      renderEmbeddedRateCards();

      rateList.onclick = (e) => {
        const btn = e.target.closest('.star-btn[data-hub-rate-idx]');
        if (!btn) return;
        const idx = Number(btn.dataset.hubRateIdx);
        const star = Number(btn.dataset.star);
        if (isNaN(idx) || !rateableMeals[idx]) return;
        rateableMeals[idx].rating = rateableMeals[idx].rating === star ? 0 : star;
        renderEmbeddedRateCards();
      };

      rateList.oninput = (e) => {
        const idxAttr = e.target.dataset.hubRateCommentIdx;
        if (idxAttr === undefined) return;
        const idx = Number(idxAttr);
        if (rateableMeals[idx]) rateableMeals[idx].comment = e.target.value;
      };

      rateSubmitBtn.onclick = async () => {
        const toSend = rateableMeals
          .filter((m) => m.rating >= 1 && m.rating <= 5)
          .map((m) => ({
            billId: m.billId,
            rating: m.rating,
            comment: (m.comment || '').trim()
          }));

        if (toSend.length === 0) {
          showToast('請至少幫一間餐廳撳 1 至 5 星再提交！');
          return;
        }

        const origText = rateSubmitBtn.textContent;
        rateSubmitBtn.disabled = true;
        rateSubmitBtn.textContent = '正在提交評分…';
        try {
          const resp = await fetch(gasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'submitPublicRatings',
              colleagueName: decoded.colleagueName,
              ratings: toSend
            }),
            redirect: 'follow'
          });
          if (!resp.ok) throw new Error(`HTTP 錯誤 ${resp.status}`);
          const text = await resp.text();
          let json;
          try {
            json = JSON.parse(text);
          } catch (e) {
            throw new Error('後端未更新評分支援或部署權限有誤');
          }
          if (!json.ok) throw new Error(json.message || json.error || '提交失敗');

          rateList.style.display = 'none';
          rateSubmitBtn.style.display = 'none';
          if (rateDoneEl) {
            rateDoneEl.textContent = `✅ 多謝 ${decoded.colleagueName}！已記錄 ${json.data?.savedCount || toSend.length} 間餐廳評分。`;
            rateDoneEl.style.display = 'block';
          }
          showToast('⭐ 評分已成功提交！');
        } catch (err) {
          showToast(`評分提交失敗：${err.message}`, 4000);
          rateSubmitBtn.disabled = false;
          rateSubmitBtn.textContent = origText;
        }
      };
    } else if (rateBox) {
      rateBox.style.display = 'none';
    }

    const noteEl = document.getElementById('public-pay-note');
    if (decoded.note && noteEl) {
      noteEl.textContent = decoded.note;
      noteEl.style.display = 'block';
    } else if (noteEl) {
      noteEl.style.display = 'none';
    }
  }

  function initPublicPayMode(encoded) {
    document.body.classList.remove('is-locked');
    document.body.classList.add('is-public-pay');
    const decoded = decodePayShareData(encoded);
    renderPublicPayHub(decoded, decoded ? (decoded.gasUrl || '') : '');
  }

  async function initPublicShortLinkMode(code, scriptIdParam = '') {
    document.body.classList.remove('is-locked');
    document.body.classList.add('is-public-pay');

    const errBox = document.getElementById('public-pay-error');
    const contentBox = document.getElementById('public-pay-content');
    const loadingBox = document.getElementById('public-pay-loading');
    if (contentBox) contentBox.style.display = 'none';
    if (errBox) errBox.classList.remove('visible');
    if (loadingBox) loadingBox.style.display = 'block';

    const gasUrl =
      buildGasUrlFromScriptId(scriptIdParam) ||
      String(DEFAULT_CFG.GAS_WEBAPP_URL || '').trim() ||
      String(state.settings.gasUrl || '').trim();

    if (!gasUrl) {
      if (loadingBox) loadingBox.style.display = 'none';
      if (errBox) {
        errBox.textContent = '無法連接後端讀取短連結資料（缺少後端網址參數），請聯絡收款人重新發送。';
        errBox.classList.add('visible');
      }
      return;
    }

    try {
      const resp = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'getShortLink', code }),
        redirect: 'follow'
      });
      if (!resp.ok) throw new Error(`HTTP 錯誤 ${resp.status}`);
      const text = await resp.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch (e) {
        throw new Error('後端未更新短連結支援，請聯絡收款人更新 Apps Script');
      }
      if (!json.ok || !json.data || !json.data.payload) {
        throw new Error(json.message || '找不到此短連結或連結已過期');
      }
      if (json.data.type === 'wheel') {
        initSharedWheelModeFromData(json.data.payload);
        return;
      }
      renderPublicPayHub(json.data.payload, gasUrl);
    } catch (err) {
      if (loadingBox) loadingBox.style.display = 'none';
      if (errBox) {
        errBox.textContent = `載入失敗：${err.message}`;
        errBox.classList.add('visible');
      }
    }
  }

  function buildWhatsAppMessage(personSummary, includePaid = false, opts = {}) {
    const includeHubLink = opts.includeHubLink !== undefined ? Boolean(opts.includeHubLink) : true;
    const includeInlineReceipts = Boolean(opts.includeInlineReceipts);
    const hubUrl = String(opts.hubUrl || '').trim();
    const hubStatusNote = String(opts.hubStatusNote || '').trim();

    const targetMeals = includePaid
      ? personSummary.meals
      : personSummary.meals.filter((m) => !m.paid);

    const total = round2(targetMeals.reduce((acc, m) => acc + m.finalAmount, 0));
    const lines = [
      `Hi ${personSummary.colleagueName}，同你對下最近食飯條數 🍜`,
      ''
    ];

    targetMeals.forEach((m) => {
      lines.push(`📅 ${m.date}｜${m.restaurantName}`);
      if (m.itemsSummary) {
        lines.push(m.itemsSummary);
      }
      const adjParts = [];
      if (m.serviceChargeShare > 0) adjParts.push(`加一 +${formatMoney(m.serviceChargeShare)}`);
      if (m.discountShare > 0) adjParts.push(`折扣 -${formatMoney(m.discountShare)}`);
      const adjNote = adjParts.length > 0 ? `（${adjParts.join('，')}）` : '';
      lines.push(`→ 小計：${formatMoney(m.finalAmount)}${adjNote}`);
      if (m.receiptUrl && (includeInlineReceipts || (!includeHubLink && !hubUrl))) {
        lines.push(`🧾 單據：${m.receiptUrl}`);
      }
      lines.push('');
    });

    lines.push(`💰 總共：${formatMoney(total)}`);

    if (includeHubLink) {
      const hasPay = state.settings.includePayLink && hasPaymentMethodConfigured() && total > 0;
      const hasReceipts = targetMeals.some((m) => Boolean(m.receiptUrl));
      const hasRate = isCloudConfigured() && targetMeals.some((m) => Boolean(m.billId));
      const features = [];
      if (hasPay) features.push('PayMe/FPS過數');
      if (hasReceipts) features.push('睇單據');
      if (hasRate) features.push('餐廳評分');
      const featText = features.length > 0 ? `（${features.join('・')}）` : '';

      if (hubUrl) {
        lines.push('');
        lines.push(`🔗 專屬頁${featText}：`);
        lines.push(hubUrl);
        if (hasRate) {
          lines.push('⭐ 撳入上面條連結即可過數、睇單據，同埋順手幫今次餐廳評分（1–5星）！');
        }
      } else if (hubStatusNote) {
        lines.push('');
        lines.push(`🔗 專屬頁${featText}：${hubStatusNote}`);
      }

      if (state.settings.paymentNote && state.settings.paymentNote.trim()) {
        lines.push(state.settings.paymentNote.trim());
      }
    } else {
      const payUrl = buildPublicPaymentUrl(personSummary.colleagueName, targetMeals, total);
      if (payUrl) {
        const hasPayme = Boolean(normalizePayMeUrl(state.settings.paymeLink));
        const hasFps = Boolean(state.settings.fpsType && String(state.settings.fpsValue || '').trim());
        const payLabel = hasPayme && hasFps
          ? '💳 專屬付款頁（PayMe 連結 ＋ FPS 自動填銀碼 QR Code）：'
          : (hasFps ? '💳 專屬付款頁（FPS 自動填銀碼 QR Code）：' : '💳 專屬付款頁（PayMe 快捷過數）：');
        lines.push('');
        lines.push(payLabel);
        lines.push(payUrl);
      }

      if (state.settings.paymentNote && state.settings.paymentNote.trim()) {
        lines.push(state.settings.paymentNote.trim());
      }

      const rateUrl = buildPublicRatingUrl(personSummary.colleagueName, targetMeals);
      if (rateUrl) {
        lines.push('');
        lines.push(`⭐ 順手幫今次食過嘅餐廳評個分（1–5星），計埋大家平均分幫下次揀飯堂：`);
        lines.push(rateUrl);
      }
    }

    return lines.join('\n');
  }

  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {}

    // Fallback for older mobile browsers / non-HTTPS local testing
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch (err) {
      document.body.removeChild(ta);
      return false;
    }
  }

  // ==================== Mutations (Save / Toggle Paid / Delete) ====================

  async function handleSaveBill() {
    const d = state.draft;
    const summary = calculateDraftSummary();

    const nonEmptyItems = summary.itemsWithTotals.filter((it) => it.name.trim() || it.lineTotal > 0);
    if (nonEmptyItems.length === 0) {
      showToast('請至少輸入一項食物及價錢');
      return;
    }

    if (summary.unassignedItemsCount > 0) {
      const ok = window.confirm(`仲有 ${summary.unassignedItemsCount} 項食物未揀「邊個食咗」，呢幾項唔會計入任何人條數。確定照樣儲存嗎？`);
      if (!ok) return;
    }

    const btn = document.getElementById('btn-save-bill');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = isCloudConfigured() ? '正在上傳單據及同步雲端…' : '儲存中…';

    const billId = d.id || uid('bill');
    const nowIso = new Date().toISOString();

    const billObj = {
      id: billId,
      date: d.date || getTodayString(),
      restaurantName: d.restaurantName.trim() || '未命名餐廳',
      district: (d.district || '').trim(),
      rating: Number(d.rating) || 0,
      epay: d.epay || '',
      subtotal: summary.subtotal,
      serviceChargeRate: summary.serviceChargeRate,
      serviceChargeAmount: summary.serviceChargeAmount,
      discountType: summary.discountType,
      discountValue: summary.discountValue,
      discountAmount: summary.discountAmount,
      totalAmount: summary.totalAmount,
      payerName: state.settings.myName || '我',
      receiptUrl: d.existingReceiptUrl || '',
      receiptFileId: d.existingReceiptFileId || '',
      notes: composeBillNotes(d.notes, d.district, d.rating, d.epay),
      createdAt: d.isEditing ? (state.bills.find((b) => b.id === billId)?.createdAt || nowIso) : nowIso,
      updatedAt: nowIso,
      items: nonEmptyItems.map((it) => ({
        id: it.id,
        name: it.name.trim() || '食物',
        qty: it.qty,
        unitPrice: it.unitPrice,
        lineTotal: it.lineTotal,
        diners: it.diners
      })),
      splits: summary.splits.filter((sp) => sp.foodSubtotal > 0 || sp.finalAmount > 0)
    };

    try {
      if (isCloudConfigured()) {
        setSyncIndicator('syncing', '上傳中…');
        const res = await gasPost('saveBill', {
          bill: billObj,
          receiptImage: d.receiptImagePayload
            ? { base64: d.receiptImagePayload.base64, mimeType: d.receiptImagePayload.mimeType }
            : null
        });
        if (res.data) {
          if (res.data.receiptUrl) billObj.receiptUrl = res.data.receiptUrl;
          if (res.data.receiptFileId) billObj.receiptFileId = res.data.receiptFileId;
        }
        setSyncIndicator('ok', '雲端已同步');
      }

      // 更新本機狀態
      const idx = state.bills.findIndex((b) => b.id === billId);
      if (idx > -1) {
        state.bills[idx] = billObj;
      } else {
        state.bills.unshift(billObj);
      }
      state.bills.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
      saveBillsLocal();

      // 重設草稿並跳去追數總覽
      state.draft = createEmptyDraft();
      renderAll();
      switchView('dashboard');
      showToast(isCloudConfigured() ? '已儲存並同步到 Google Sheets + Drive！' : '已儲存到本機數簿！');
    } catch (err) {
      console.error('Save bill error:', err);
      setSyncIndicator('err', '同步失敗');
      showToast(`雲端儲存失敗：${err.message}`, 4500);
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  async function toggleSingleSplitPaid(billId, colleagueName) {
    const bill = state.bills.find((b) => b.id === billId);
    if (!bill) return;
    const split = (bill.splits || []).find((s) => s.colleagueName === colleagueName && !s.isSelf);
    if (!split) return;

    const nextPaid = !split.paid;
    split.paid = nextPaid;
    split.paidAt = nextPaid ? new Date().toISOString() : '';
    saveBillsLocal();
    renderAll();
    showToast(nextPaid ? `已標記 ${colleagueName} 呢餐「已收款」` : `已改回 ${colleagueName} 呢餐「未收款」`);

    if (isCloudConfigured()) {
      setSyncIndicator('syncing', '同步狀態…');
      try {
        await gasPost('toggleSplitPaid', { billId, colleagueName, paid: nextPaid });
        setSyncIndicator('ok', '雲端已同步');
      } catch (err) {
        setSyncIndicator('err', '同步失敗');
        showToast(`雲端更新失敗：${err.message}`, 3500);
      }
    }
  }

  async function markColleagueAllPaid(colleagueName, paid) {
    const nowIso = paid ? new Date().toISOString() : '';
    state.bills.forEach((bill) => {
      (bill.splits || []).forEach((sp) => {
        if (!sp.isSelf && sp.colleagueName === colleagueName) {
          sp.paid = paid;
          sp.paidAt = nowIso;
        }
      });
    });
    saveBillsLocal();
    renderAll();
    showToast(paid ? `已將 ${colleagueName} 所有賬目標記為「已收款」` : `已重設 ${colleagueName} 為「未收款」`);

    if (isCloudConfigured()) {
      setSyncIndicator('syncing', '同步狀態…');
      try {
        await gasPost('markColleagueAllPaid', { colleagueName, paid });
        setSyncIndicator('ok', '雲端已同步');
      } catch (err) {
        setSyncIndicator('err', '同步失敗');
        showToast(`雲端更新失敗：${err.message}`, 3500);
      }
    }
  }

  async function deleteBillById(billId) {
    const bill = state.bills.find((b) => b.id === billId);
    if (!bill) return;
    const ok = window.confirm(`確定要刪除「${bill.date} ${bill.restaurantName}」呢張賬單？（連同相關分賬紀錄一併刪除）`);
    if (!ok) return;

    state.bills = state.bills.filter((b) => b.id !== billId);
    saveBillsLocal();
    renderAll();
    showToast('已刪除賬單');

    if (isCloudConfigured()) {
      setSyncIndicator('syncing', '刪除中…');
      try {
        await gasPost('deleteBill', { billId });
        setSyncIndicator('ok', '雲端已同步');
      } catch (err) {
        setSyncIndicator('err', '同步失敗');
        showToast(`雲端刪除失敗：${err.message}`, 3500);
      }
    }
  }

  function loadBillIntoEditor(billId) {
    const bill = state.bills.find((b) => b.id === billId);
    if (!bill) return;

    const myName = state.settings.myName || '我';
    const existingPaidMap = {};
    const dinerNames = [];
    (bill.splits || []).forEach((sp) => {
      dinerNames.push(sp.colleagueName);
      existingPaidMap[sp.colleagueName] = { paid: Boolean(sp.paid), paidAt: sp.paidAt || '' };
    });
    (bill.items || []).forEach((it) => {
      (it.diners || []).forEach((n) => dinerNames.push(n));
    });

    const meta = parseBillMeta(bill);
    state.draft = {
      id: bill.id,
      isEditing: true,
      restaurantName: bill.restaurantName || '',
      district: meta.district,
      rating: meta.rating,
      epay: meta.epay,
      date: bill.date || getTodayString(),
      notes: meta.cleanNotes,
      serviceChargeRate: Number(bill.serviceChargeRate || 0),
      discountType: bill.discountType || 'amount',
      discountValue: Number(bill.discountValue || 0),
      scAfterDiscount: false,
      ocrDetectedTotal: Number(bill.totalAmount || 0) || null,
      selectedDiners: uniqueNames([myName, ...dinerNames]),
      items: (bill.items || []).map((it) => ({
        id: it.id || uid('item'),
        name: it.name || '',
        qty: Number(it.qty || 1),
        unitPrice: Number(it.unitPrice || 0),
        diners: Array.isArray(it.diners) ? [...it.diners] : []
      })),
      receiptPreviewUrl: '',
      receiptImagePayload: null,
      existingReceiptUrl: bill.receiptUrl || '',
      existingReceiptFileId: bill.receiptFileId || '',
      existingPaidMap
    };

    hideOcrBanner();
    renderBillWorkspace();
    switchView('new-bill');
    showToast('已載入賬單，修改完按儲存即可更新');
  }

  async function syncColleaguesToCloud() {
    saveColleaguesLocal();
    if (!isCloudConfigured()) return;
    try {
      await gasPost('saveColleagues', { colleagues: state.colleagues });
    } catch (err) {
      console.warn('Sync colleagues warning:', err);
    }
  }

  function loadDemoBillsToDashboard() {
    if (state.bills.length > 0) {
      const ok = window.confirm('目前已有賬單紀錄，要額外加入 2 筆示範食飯紀錄嚟體驗追數總覽嗎？');
      if (!ok) return;
    }

    const myName = state.settings.myName || '我';
    const d1 = getTodayString();
    const yesterday = new Date(Date.now() - 86400000 * 2).toISOString().slice(0, 10);

    const demoBills = [
      {
        id: uid('demo_bill'),
        date: d1,
        restaurantName: '太興燒味餐廳',
        subtotal: 268,
        serviceChargeRate: 10,
        serviceChargeAmount: 26.8,
        discountType: 'amount',
        discountValue: 0,
        discountAmount: 0,
        totalAmount: 294.8,
        payerName: myName,
        receiptUrl: '',
        receiptFileId: '',
        notes: '午市同事飯局（示範資料） [地區:中環][評分:4]',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        items: [
          { id: uid('i'), name: '燒鵝瀨粉', qty: 1, unitPrice: 72, lineTotal: 72, diners: ['陳大文'] },
          { id: uid('i'), name: '凍奶茶', qty: 1, unitPrice: 24, lineTotal: 24, diners: ['陳大文'] },
          { id: uid('i'), name: '叉燒油雞飯', qty: 1, unitPrice: 68, lineTotal: 68, diners: ['李小美'] },
          { id: uid('i'), name: '乾炒牛河', qty: 1, unitPrice: 74, lineTotal: 74, diners: [myName] },
          { id: uid('i'), name: '郊外油菜', qty: 1, unitPrice: 30, lineTotal: 30, diners: ['陳大文', '李小美', myName] }
        ],
        splits: [
          { id: uid('s'), colleagueName: '陳大文', isSelf: false, foodSubtotal: 106, serviceChargeShare: 10.6, discountShare: 0, finalAmount: 116.6, paid: false, paidAt: '', itemsSummary: '• 燒鵝瀨粉 $72.0\n• 凍奶茶 $24.0\n• 郊外油菜 (3人Share) $10.0' },
          { id: uid('s'), colleagueName: '李小美', isSelf: false, foodSubtotal: 78, serviceChargeShare: 7.8, discountShare: 0, finalAmount: 85.8, paid: false, paidAt: '', itemsSummary: '• 叉燒油雞飯 $68.0\n• 郊外油菜 (3人Share) $10.0' },
          { id: uid('s'), colleagueName: myName, isSelf: true, foodSubtotal: 84, serviceChargeShare: 8.4, discountShare: 0, finalAmount: 92.4, paid: true, paidAt: new Date().toISOString(), itemsSummary: '• 乾炒牛河 $74.0\n• 郊外油菜 (3人Share) $10.0' }
        ]
      },
      {
        id: uid('demo_bill'),
        date: yesterday,
        restaurantName: '譚仔三哥米線',
        subtotal: 230,
        serviceChargeRate: 0,
        serviceChargeAmount: 0,
        discountType: 'amount',
        discountValue: 0,
        discountAmount: 0,
        totalAmount: 230,
        payerName: myName,
        receiptUrl: '',
        receiptFileId: '',
        notes: '免加一（示範資料） [地區:觀塘][評分:5]',
        createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
        updatedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
        items: [
          { id: uid('i'), name: '過橋米線', qty: 1, unitPrice: 64, lineTotal: 64, diners: ['陳大文'] },
          { id: uid('i'), name: '三哥水煮湯肥牛米線', qty: 1, unitPrice: 56, lineTotal: 56, diners: ['張志明'] },
          { id: uid('i'), name: '麻辣三小辣米線', qty: 1, unitPrice: 54, lineTotal: 54, diners: [myName] },
          { id: uid('i'), name: '土匪雞翼（大）', qty: 1, unitPrice: 56, lineTotal: 56, diners: ['陳大文', '張志明'] }
        ],
        splits: [
          { id: uid('s'), colleagueName: '陳大文', isSelf: false, foodSubtotal: 92, serviceChargeShare: 0, discountShare: 0, finalAmount: 92, paid: false, paidAt: '', itemsSummary: '• 過橋米線 $64.0\n• 土匪雞翼（大） (2人Share) $28.0' },
          { id: uid('s'), colleagueName: '張志明', isSelf: false, foodSubtotal: 84, serviceChargeShare: 0, discountShare: 0, finalAmount: 84, paid: true, paidAt: new Date().toISOString(), itemsSummary: '• 三哥水煮湯肥牛米線 $56.0\n• 土匪雞翼（大） (2人Share) $28.0' },
          { id: uid('s'), colleagueName: myName, isSelf: true, foodSubtotal: 54, serviceChargeShare: 0, discountShare: 0, finalAmount: 54, paid: true, paidAt: new Date().toISOString(), itemsSummary: '• 麻辣三小辣米線 $54.0' }
        ]
      }
    ];

    state.bills = [...demoBills, ...state.bills];
    saveBillsLocal();
    state.expandedDebtPeople.add('陳大文');
    renderAll();
    showToast('已載入示範賬目！試下撳「一鍵複製追數訊息」或 Toggle 收款掣');
  }

  // ==================== Rendering Functions ====================

  function renderAll() {
    renderAccountChrome();
    renderDashboard();
    renderBillWorkspace();
    renderHistory();
    renderReport();
    renderSettings();
  }

  function renderDashboard() {
    const people = aggregateDebtsByColleague();
    const unpaidPeople = people.filter((p) => p.unpaidCount > 0);
    const totalUnpaid = round2(unpaidPeople.reduce((acc, p) => acc + p.unpaidTotal, 0));
    const totalUnpaidMeals = unpaidPeople.reduce((acc, p) => acc + p.unpaidCount, 0);

    document.getElementById('hero-total-unpaid').textContent = formatMoney(totalUnpaid);
    document.getElementById('hero-unpaid-people').textContent = `${unpaidPeople.length} 人`;
    document.getElementById('hero-unpaid-meals').textContent = `${totalUnpaidMeals} 筆`;

    // 更新導覽未清數人數徽章
    ['mob-unpaid-badge', 'side-unpaid-badge'].forEach((id) => {
      const badge = document.getElementById(id);
      if (!badge) return;
      badge.textContent = String(unpaidPeople.length);
      badge.classList.toggle('hidden', unpaidPeople.length === 0);
    });

    // 篩選顯示名單
    let filtered = people;
    if (state.dashboardFilter === 'unpaid') {
      filtered = people.filter((p) => p.unpaidCount > 0);
    } else if (state.dashboardFilter === 'paid') {
      filtered = people.filter((p) => p.paidCount > 0 && p.unpaidCount === 0);
    }

    const container = document.getElementById('debt-cards-container');
    if (filtered.length === 0) {
      const emptyMsg =
        state.bills.length === 0
          ? { title: '仲未有任何食飯分賬紀錄', desc: '撳上面「影單開新賬」影低收據自動分賬，或者先載入示範賬目試玩。' }
          : state.dashboardFilter === 'unpaid'
            ? { title: '全部同事都找晒數喇！🎉', desc: '目前冇任何未收款項，你可切換去「已找數」翻查過往紀錄。' }
            : { title: '呢個分類暫時冇紀錄', desc: '切換其他篩選條件或開一張新單。' };

      container.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-icon">${state.dashboardFilter === 'unpaid' && state.bills.length > 0 ? '✓' : '🍜'}</div>
          <h3 class="empty-title">${emptyMsg.title}</h3>
          <p class="empty-desc">${emptyMsg.desc}</p>
        </div>
      `;
      return;
    }

    container.innerHTML = filtered
      .map((person) => {
        const isSettled = person.unpaidCount === 0;
        const isExpanded = state.expandedDebtPeople.has(person.colleagueName);
        const initial = person.colleagueName.slice(0, 1);
        const visibleMeals =
          state.dashboardFilter === 'unpaid'
            ? person.meals.filter((m) => !m.paid)
            : person.meals;

        const mealsHtml = visibleMeals
          .map((m) => {
            const adjParts = [];
            if (m.serviceChargeShare > 0) adjParts.push(`加一 +${formatMoney(m.serviceChargeShare)}`);
            if (m.discountShare > 0) adjParts.push(`折扣 -${formatMoney(m.discountShare)}`);
            const adjLine = adjParts.length > 0 ? `<div class="field-hint" style="margin-top:2px;">${adjParts.join(' · ')}</div>` : '';

            return `
              <div class="meal-row">
                <div class="meal-row-top">
                  <div>
                    <div class="meal-title">${escapeHtml(m.restaurantName)}</div>
                    <div class="meal-date">${escapeHtml(m.date)}</div>
                  </div>
                  <div style="text-align:right;">
                    <strong class="num" style="font-size:16px;">${formatMoney(m.finalAmount)}</strong>
                    ${adjLine}
                  </div>
                </div>
                ${m.itemsSummary ? `<div class="meal-items-summary">${escapeHtml(m.itemsSummary)}</div>` : ''}
                <div class="meal-row-footer">
                  <div>
                    ${m.receiptUrl ? `<a class="receipt-link" href="${escapeHtml(m.receiptUrl)}" target="_blank" rel="noopener noreferrer">🧾 查看 Google Drive 原單 ↗</a>` : `<span class="field-hint">無原圖連結</span>`}
                  </div>
                  <button
                    class="paid-toggle ${m.paid ? 'is-paid' : ''}"
                    type="button"
                    data-action="toggle-meal-paid"
                    data-bill-id="${escapeHtml(m.billId)}"
                    data-person="${escapeHtml(person.colleagueName)}"
                    aria-pressed="${m.paid ? 'true' : 'false'}"
                  >
                    <span class="toggle-track"><span class="toggle-thumb"></span></span>
                    <span>${m.paid ? '已收款' : '未收款'}</span>
                  </button>
                </div>
              </div>
            `;
          })
          .join('');

        return `
          <article class="debt-card ${isSettled ? 'is-settled' : ''}">
            <div class="debt-card-header" data-action="toggle-expand-person" data-person="${escapeHtml(person.colleagueName)}">
              <div class="debt-person">
                <div class="avatar ${isSettled ? 'settled' : ''}">${escapeHtml(initial)}</div>
                <div>
                  <div class="debt-name">${escapeHtml(person.colleagueName)}</div>
                  <div class="debt-meta">
                    ${isSettled ? `共 ${person.paidCount} 餐已全數找清` : `${person.unpaidCount} 餐未找數 · 撳入睇明細 ${isExpanded ? '▴' : '▾'}`}
                  </div>
                </div>
              </div>
              <div class="debt-amount-box">
                <div class="debt-total num ${isSettled ? 'settled' : ''}">
                  ${isSettled ? formatMoney(person.paidTotal) : formatMoney(person.unpaidTotal)}
                </div>
                <span class="debt-status-tag ${isSettled ? 'settled' : ''}">
                  ${isSettled ? '已清數' : '待收款'}
                </span>
              </div>
            </div>

            <div class="debt-actions">
              <button
                class="btn btn-sm btn-whatsapp"
                type="button"
                data-action="open-wa-modal"
                data-person="${escapeHtml(person.colleagueName)}"
              >
                複製追數訊息
              </button>
              <button
                class="btn btn-sm ${isSettled ? 'btn-secondary' : 'btn-outline'}"
                type="button"
                data-action="mark-all-paid"
                data-person="${escapeHtml(person.colleagueName)}"
                data-next-paid="${isSettled ? 'false' : 'true'}"
              >
                ${isSettled ? '改回未收款' : '全部標記已收款'}
              </button>
            </div>

            <div class="debt-meals ${isExpanded ? '' : 'collapsed'}">
              ${mealsHtml}
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderReceiptPreview() {
    const wrap = document.getElementById('receipt-preview-wrap');
    const thumbBox = wrap.querySelector('.receipt-thumb-box');
    const img = document.getElementById('receipt-preview-img');
    const info = document.getElementById('receipt-size-info');

    if (state.draft.receiptPreviewUrl) {
      wrap.classList.add('visible');
      if (thumbBox) thumbBox.style.display = 'flex';
      img.src = state.draft.receiptPreviewUrl;
      const kb = state.draft.receiptImagePayload?.sizeKB || 0;
      info.textContent = `已壓縮為 JPEG（約 ${kb} KB），儲存賬單時會自動上傳至 Google Drive`;
    } else if (state.draft.existingReceiptUrl) {
      wrap.classList.add('visible');
      if (thumbBox) thumbBox.style.display = 'none';
      img.removeAttribute('src');
      info.innerHTML = `已有雲端原圖：<a class="receipt-link" href="${escapeHtml(state.draft.existingReceiptUrl)}" target="_blank" rel="noopener noreferrer">開啟 Google Drive 原圖 ↗</a>`;
    } else {
      wrap.classList.remove('visible');
      if (thumbBox) thumbBox.style.display = 'flex';
      img.removeAttribute('src');
      info.textContent = '';
    }
  }

  function renderBillWorkspace() {
    const d = state.draft;
    const myName = state.settings.myName || '我';

    document.getElementById('new-bill-heading').textContent = d.isEditing ? '編輯賬單及重新分賬' : '影單及快速分賬';
    document.getElementById('bill-restaurant').value = d.restaurantName;
    document.getElementById('bill-district').value = d.district || '';
    document.getElementById('bill-date').value = d.date;
    document.getElementById('bill-notes').value = d.notes;
    renderStarRatingControl(d.rating || 0);
    renderEpayControl(d.epay || '');
    document.getElementById('input-sc-rate').value = d.serviceChargeRate;
    document.getElementById('select-discount-type').value = d.discountType;
    document.getElementById('input-discount-val').value = d.discountValue;
    document.getElementById('check-sc-after-discount').checked = Boolean(d.scAfterDiscount);

    // 高亮 0% / 10% 快捷按鈕
    const btnSc0 = document.getElementById('btn-sc-0');
    const btnSc10 = document.getElementById('btn-sc-10');
    btnSc0.className = `btn btn-sm ${Number(d.serviceChargeRate) === 0 ? 'btn-primary' : 'btn-outline'}`;
    btnSc10.className = `btn btn-sm ${Number(d.serviceChargeRate) === 10 ? 'btn-primary' : 'btn-outline'}`;

    renderReceiptPreview();

    // 渲染同枱同事快捷按鈕
    const allChoices = uniqueNames([myName, ...state.colleagues, ...d.selectedDiners]);
    const chipsContainer = document.getElementById('bill-diners-chips');
    chipsContainer.innerHTML = allChoices
      .map((name) => {
        const selected = d.selectedDiners.includes(name);
        const isSelf = name === myName;
        return `
          <button
            class="chip ${selected ? 'selected' : ''} ${isSelf ? 'self-chip' : ''}"
            type="button"
            data-action="toggle-bill-diner"
            data-name="${escapeHtml(name)}"
          >
            <span>${selected ? '✓ ' : ''}${escapeHtml(name)}${isSelf ? '（自己）' : ''}</span>
          </button>
        `;
      })
      .join('');

    // 渲染食物項目清單
    const itemsContainer = document.getElementById('items-editor-list');
    itemsContainer.innerHTML = d.items
      .map((item, idx) => {
        const lineTotal = round2((Number(item.qty) || 0) * (Number(item.unitPrice) || 0));
        const validDiners = (item.diners || []).filter((n) => d.selectedDiners.includes(n));
        const isUnassigned = validDiners.length === 0 && (item.name.trim() || lineTotal > 0);
        const allSelected = d.selectedDiners.length > 0 && validDiners.length === d.selectedDiners.length;

        const dinerPills = d.selectedDiners
          .map((name) => {
            const active = validDiners.includes(name);
            return `
              <button
                class="chip chip-sm ${active ? 'selected' : ''} ${name === myName ? 'self-chip' : ''}"
                type="button"
                data-action="toggle-item-diner"
                data-item-idx="${idx}"
                data-name="${escapeHtml(name)}"
              >
                ${escapeHtml(name)}
              </button>
            `;
          })
          .join('');

        return `
          <div class="item-card ${isUnassigned ? 'unassigned' : ''}" data-item-idx="${idx}">
            <div class="item-top-grid">
              <input
                class="input"
                type="text"
                placeholder="食物 / 飲品名稱（例如：燒鵝瀨粉）"
                value="${escapeHtml(item.name)}"
                data-item-field="name"
                data-item-idx="${idx}"
              />
              <button
                class="btn btn-icon btn-danger-ghost"
                type="button"
                data-action="remove-item"
                data-item-idx="${idx}"
                title="刪除此項目"
                aria-label="刪除此項目"
              >✕</button>
            </div>

            <div class="item-inputs-row">
              <input
                class="input num"
                type="number"
                min="1"
                step="1"
                value="${item.qty}"
                data-item-field="qty"
                data-item-idx="${idx}"
                aria-label="數量"
                title="數量"
              />
              <input
                class="input num"
                type="number"
                min="0"
                step="0.1"
                placeholder="單價 ($)"
                value="${item.unitPrice === 0 ? '' : item.unitPrice}"
                data-item-field="unitPrice"
                data-item-idx="${idx}"
                aria-label="單價"
                title="單價"
              />
              <div class="item-line-total num" id="item-total-${idx}">${formatMoney(lineTotal)}</div>
            </div>

            <div class="item-diners-bar">
              <div class="item-diners-label">
                <span id="item-share-label-${idx}">
                  ${isUnassigned ? '<span class="unassigned-warn">⚠ 請揀邊個食咗</span>' : validDiners.length > 1 ? `${validDiners.length} 人平分 · 每人 ${formatMoney(lineTotal / validDiners.length)}` : validDiners.length === 1 ? `${escapeHtml(validDiners[0])} 獨食` : '點選同事分賬'}
                </span>
                <button
                  class="chip chip-sm chip-all"
                  type="button"
                  data-action="toggle-item-all-diners"
                  data-item-idx="${idx}"
                >
                  ${allSelected ? '取消全選' : '全體 Share'}
                </button>
              </div>
              <div class="chips-wrap">${dinerPills}</div>
            </div>
          </div>
        `;
      })
      .join('');

    renderLiveSplitSummary();

    const saveHint = document.getElementById('save-mode-hint');
    saveHint.textContent = isCloudConfigured()
      ? '已連接 Google Apps Script：儲存後會即時同步至 Google Sheets 及上傳單據相片至 Google Drive。'
      : '目前為本機儲存模式；前往「設定同步」連接 Apps Script 後即可跨裝置雲端同步。';
  }

  function renderStarRatingControl(rating) {
    const r = Number(rating) || 0;
    document.querySelectorAll('#bill-rating-stars .star-btn').forEach((btn) => {
      const starVal = Number(btn.dataset.star);
      btn.classList.toggle('active', starVal <= r);
    });
    const cap = document.getElementById('bill-rating-caption');
    if (cap) cap.textContent = RATING_CAPTIONS[r] || '未評分';
  }

  function renderEpayControl(epay) {
    const val = epay === 'yes' || epay === 'no' ? epay : '';
    document.querySelectorAll('#bill-epay-group [data-epay]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.epay === val);
    });
  }

  /**
   * 逐張單、逐位食客精準計算個人卡路里（kcal）與蛋白質（g）
   */
  function calculateBillNutritionByPerson(bill) {
    const items = Array.isArray(bill.items) ? bill.items : [];
    const splits = Array.isArray(bill.splits) ? bill.splits : [];
    const myName = state.settings.myName || '我';
    const byPerson = {};

    const ensurePerson = (name, isSelfFlag) => {
      if (!byPerson[name]) {
        byPerson[name] = {
          name,
          isSelf: Boolean(isSelfFlag || name === myName),
          kcal: 0,
          protein: 0,
          dishes: []
        };
      }
      if (isSelfFlag) byPerson[name].isSelf = true;
      return byPerson[name];
    };

    splits.forEach((sp) => {
      if (sp.colleagueName) ensurePerson(sp.colleagueName, sp.isSelf);
    });

    items.forEach((it) => {
      const diners = Array.isArray(it.diners) ? it.diners : [];
      if (diners.length === 0) return;
      const shareCount = diners.length;
      const qty = Math.max(1, Number(it.qty) || 1);
      const portionQty = qty / shareCount;
      const est = estimateDishNutrition(it.name);
      const k = est.kcal * portionQty;
      const p = est.protein * portionQty;

      diners.forEach((dinerName) => {
        const rec = ensurePerson(dinerName, dinerName === myName);
        rec.kcal += k;
        rec.protein += p;
        rec.dishes.push({
          name: it.name || '食物',
          qty,
          shareCount,
          kcal: Math.round(k),
          protein: round2(p)
        });
      });
    });

    Object.values(byPerson).forEach((rec) => {
      rec.kcal = Math.round(rec.kcal);
      rec.protein = round2(rec.protein);
    });

    return byPerson;
  }

  function renderLiveSplitSummary() {
    const summary = calculateDraftSummary();
    const d = state.draft;

    document.getElementById('calc-bill-total').textContent = formatMoney(summary.totalAmount);
    document.getElementById('summary-grand-total').textContent = formatMoney(summary.totalAmount);
    document.getElementById('summary-collectible-total').textContent = formatMoney(summary.collectibleTotal);

    const reconcileBadge = document.getElementById('ocr-reconcile-badge');
    if (d.ocrDetectedTotal !== null && d.ocrDetectedTotal > 0) {
      const diff = round2(summary.totalAmount - d.ocrDetectedTotal);
      reconcileBadge.style.display = 'inline-block';
      if (Math.abs(diff) <= 0.5) {
        reconcileBadge.className = 'reconcile-diff match';
        reconcileBadge.textContent = `✓ 與單據總額 ${formatMoney(d.ocrDetectedTotal)} 吻合`;
      } else {
        reconcileBadge.className = 'reconcile-diff mismatch';
        reconcileBadge.textContent = `單據原總額 ${formatMoney(d.ocrDetectedTotal)}（相差 ${diff > 0 ? '+' : ''}${formatMoney(diff)}）`;
      }
    } else {
      reconcileBadge.style.display = 'none';
    }

    const unassignedHint = document.getElementById('unassigned-count-hint');
    unassignedHint.textContent =
      summary.unassignedItemsCount > 0 ? `尚有 ${summary.unassignedItemsCount} 項未分配` : '全部項目已分配';
    unassignedHint.style.color = summary.unassignedItemsCount > 0 ? 'var(--amber-primary)' : 'var(--brand-primary)';

    const list = document.getElementById('split-preview-list');
    if (summary.splits.length === 0) {
      list.innerHTML = `<div class="field-hint">請先揀選同枱食飯同事並為食物分配人選。</div>`;
      return;
    }

    list.innerHTML = summary.splits
      .map((sp) => {
        const parts = [`食物 ${formatMoney(sp.foodSubtotal)}`];
        if (sp.serviceChargeShare > 0) parts.push(`加一 +${formatMoney(sp.serviceChargeShare)}`);
        if (sp.discountShare > 0) parts.push(`折扣 -${formatMoney(sp.discountShare)}`);

        return `
          <div class="split-person-row ${sp.isSelf ? 'is-self' : ''}">
            <div>
              <div class="split-person-name">
                <span>${escapeHtml(sp.colleagueName)}</span>
                ${sp.isSelf ? '<span class="self-badge">自己食・免追數</span>' : ''}
              </div>
              <div class="split-person-detail num">${parts.join(' · ')}</div>
              <div class="person-nutri-line">
                <span class="meta-pill kcal num">🔥 約 ${sp.kcal || 0} kcal</span>
                <span class="meta-pill protein num">💪 蛋白質 ${sp.protein || 0} g</span>
              </div>
            </div>
            <div class="split-person-total num">${formatMoney(sp.finalAmount)}</div>
          </div>
        `;
      })
      .join('');
  }

  function renderHistory() {
    const q = state.historyQuery.trim().toLowerCase();
    const filtered = state.bills.filter((b) => {
      if (!q) return true;
      const meta = parseBillMeta(b);
      const inRest = (b.restaurantName || '').toLowerCase().includes(q);
      const inDist = (meta.district || '').toLowerCase().includes(q);
      const inEpay = formatEpayLabel(meta.epay).toLowerCase().includes(q);
      const inDate = (b.date || '').toLowerCase().includes(q);
      const inDiners = (b.splits || []).some((s) => (s.colleagueName || '').toLowerCase().includes(q));
      return inRest || inDist || inEpay || inDate || inDiners;
    });

    const container = document.getElementById('history-list-container');
    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🧾</div>
          <h3 class="empty-title">${q ? '搵唔到相關賬單' : '暫時未有歷史賬單'}</h3>
          <p class="empty-desc">${q ? '試下搜尋其他餐廳名、地區或同事名。' : '去「影單分賬」記低你第一餐同事飯局！'}</p>
        </div>
      `;
      return;
    }

    container.innerHTML = filtered
      .map((bill) => {
        const meta = parseBillMeta(bill);
        const combinedRating = getBillCombinedRating(bill);
        const nutritionMap = calculateBillNutritionByPerson(bill);
        const isOpen = state.expandedHistoryBills.has(bill.id);
        const others = (bill.splits || []).filter((s) => !s.isSelf && s.finalAmount > 0);
        const paidCount = others.filter((s) => s.paid).length;
        const allPaid = others.length === 0 || paidCount === others.length;

        const splitsRows = (bill.splits || [])
          .map((sp) => {
            const nutri = nutritionMap[sp.colleagueName] || { kcal: 0, protein: 0 };
            return `
              <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 0; border-bottom:1px dashed var(--border-subtle);">
                <div>
                  <strong style="font-size:14px;">${escapeHtml(sp.colleagueName)}</strong>
                  ${sp.isSelf ? '<span class="self-badge" style="margin-left:6px;">自己</span>' : ''}
                  <div class="field-hint">${escapeHtml(sp.itemsSummary || '').replace(/\n/g, ' / ')}</div>
                  <div class="person-nutri-line">
                    <span class="meta-pill kcal num">🔥 約 ${nutri.kcal} kcal</span>
                    <span class="meta-pill protein num">💪 蛋白質 ${nutri.protein} g</span>
                  </div>
                </div>
                <div style="display:flex; align-items:center; gap:10px; flex-shrink:0;">
                  <strong class="num">${formatMoney(sp.finalAmount)}</strong>
                  ${
                    sp.isSelf
                      ? '<span class="field-hint">免追數</span>'
                      : `<button
                          class="paid-toggle ${sp.paid ? 'is-paid' : ''}"
                          type="button"
                          data-action="toggle-meal-paid"
                          data-bill-id="${escapeHtml(bill.id)}"
                          data-person="${escapeHtml(sp.colleagueName)}"
                        >
                          <span class="toggle-track"><span class="toggle-thumb"></span></span>
                          <span>${sp.paid ? '已收款' : '未收款'}</span>
                        </button>`
                  }
                </div>
              </div>
            `;
          })
          .join('');

        const ratersHtml = combinedRating.count > 0
          ? `<div class="raters-breakdown-box">
              ${combinedRating.entries.map((r) => `<span class="rater-chip">${escapeHtml(r.rater)} ${r.rating}★${r.comment ? ` · ${escapeHtml(r.comment)}` : ''}</span>`).join('')}
            </div>`
          : '';

        return `
          <article class="bill-card">
            <div class="bill-card-head" data-action="toggle-history-bill" data-bill-id="${escapeHtml(bill.id)}">
              <div>
                <div class="bill-restaurant" style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                  <span>${escapeHtml(bill.restaurantName)}</span>
                  ${meta.district ? `<span class="district-pill">📍 ${escapeHtml(meta.district)}</span>` : ''}
                  ${combinedRating.avg > 0 ? `<span class="rating-pill">★ ${combinedRating.avg}${combinedRating.count > 1 ? ` (${combinedRating.count}人)` : ''}</span>` : ''}
                  ${renderEpayBadge(meta.epay)}
                  <a class="openrice-link" href="${escapeHtml(buildOpenRiceUrl(bill.restaurantName))}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">OpenRice ↗</a>
                </div>
                <div class="bill-date-row">
                  <span>${escapeHtml(bill.date)}</span>
                  <span class="bill-progress-pill ${allPaid ? 'done' : ''}">
                    ${allPaid ? '已全部收齊' : `${paidCount}/${others.length} 位同事已找`}
                  </span>
                  ${bill.receiptUrl ? '<span>🧾 有原圖</span>' : ''}
                </div>
              </div>
              <div style="text-align:right;">
                <strong class="num" style="font-size:18px;">${formatMoney(bill.totalAmount)}</strong>
                <div class="field-hint">${isOpen ? '收起 ▴' : '展開 ▾'}</div>
              </div>
            </div>
            <div class="bill-card-body ${isOpen ? 'open' : ''}">
              ${meta.cleanNotes ? `<div class="field-hint">備註：${escapeHtml(meta.cleanNotes)}</div>` : ''}
              ${ratersHtml}
              <div>${splitsRows}</div>
              <div class="bill-detail-actions">
                ${
                  bill.receiptUrl
                    ? `<a class="btn btn-sm btn-outline" href="${escapeHtml(bill.receiptUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">查看 Google Drive 原圖 ↗</a>`
                    : ''
                }
                <button class="btn btn-sm btn-secondary" type="button" data-action="edit-bill" data-bill-id="${escapeHtml(bill.id)}">修改賬單</button>
                <button class="btn btn-sm btn-danger-ghost" type="button" data-action="delete-bill" data-bill-id="${escapeHtml(bill.id)}">刪除</button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  // ==================== Dining History Report Engine ====================

  function buildOpenRiceUrl(restaurantName) {
    const clean = String(restaurantName || '')
      .replace(/[（(][^）)]*(店|分店|廣場|中心|商場)[）)]/g, '')
      .trim() || String(restaurantName || '').trim();
    return `https://www.openrice.com/zh/hongkong/restaurants?what=${encodeURIComponent(clean)}`;
  }

  function formatLocalDate(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function computeDateRangePreset(preset) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayStr = formatLocalDate(today);

    if (preset === 'this-week') {
      const dayOfWeek = today.getDay(); // 0=Sun, 1=Mon...
      const diffToMon = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      const mon = new Date(today);
      mon.setDate(today.getDate() - diffToMon);
      return { startDate: formatLocalDate(mon), endDate: todayStr };
    }

    if (preset === 'last-week') {
      const dayOfWeek = today.getDay();
      const diffToMon = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      const thisMon = new Date(today);
      thisMon.setDate(today.getDate() - diffToMon);
      const lastMon = new Date(thisMon);
      lastMon.setDate(thisMon.getDate() - 7);
      const lastSun = new Date(thisMon);
      lastSun.setDate(thisMon.getDate() - 1);
      return { startDate: formatLocalDate(lastMon), endDate: formatLocalDate(lastSun) };
    }

    if (preset === 'this-month') {
      const first = new Date(today.getFullYear(), today.getMonth(), 1);
      return { startDate: formatLocalDate(first), endDate: todayStr };
    }

    if (preset === 'all-time') {
      const validDates = state.bills.map((b) => b.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
      const start = validDates.length > 0 ? validDates[0] : formatLocalDate(new Date(today.getFullYear(), 0, 1));
      const end = validDates.length > 0 && validDates[validDates.length - 1] > todayStr ? validDates[validDates.length - 1] : todayStr;
      return { startDate: start, endDate: end };
    }

    // Default: last-30
    const start30 = new Date(today);
    start30.setDate(today.getDate() - 29);
    return { startDate: formatLocalDate(start30), endDate: todayStr };
  }

  /**
   * 內置香港及亞洲常見菜式營養估算表（不改動 Google Sheets 欄位即可為所有歷史賬單統計個人攝取量）
   */
  const HK_NUTRITION_RULES = [
    { re: /茶位|茶芥|打包|盒費|外賣盒|加一|服務費|service|tip|紙巾|醬料/i, kcal: 0, protein: 0 },
    { re: /凍飲|轉凍|少甜|走甜|加底/i, kcal: 60, protein: 1 },
    { re: /齋啡|美式|americano|espresso|清茶|烏龍|綠茶|水|water|soda/i, kcal: 10, protein: 0 },
    { re: /奶茶|鴛鴦|阿華田|好立克|朱古力|latte|拿鐵|mocha|milk\s*tea|cocoa/i, kcal: 190, protein: 5 },
    { re: /檸茶|檸水|檸蜜|柑桔|lemon|汽水|可樂|雪碧|cola|sprite|juice|果汁|飲品|drink/i, kcal: 110, protein: 0 },
    { re: /燒鵝|燒鴨|roast\s*(goose|duck)/i, kcal: 780, protein: 34 },
    { re: /燒肉|腩仔|roast\s*pork|五花/i, kcal: 760, protein: 30 },
    { re: /叉燒|char\s*siu|bbq\s*pork/i, kcal: 720, protein: 32 },
    { re: /切雞|油雞|海南雞|白切雞|豉油雞|手撕雞|口水雞|hainanese|chicken\s*rice/i, kcal: 660, protein: 38 },
    { re: /乾炒牛河|炒河|炒麵|炒烏冬|stir[\s-]*fried.*noodle|pad\s*thai|kuay\s*teow|rad\s*hna|貴刁|炒金邊粉/i, kcal: 760, protein: 26 },
    { re: /焗豬扒|焗飯|baked\s*(pork|rice|chicken)/i, kcal: 900, protein: 36 },
    { re: /冬蔭|tom\s*yum|酸辣.*海鮮|seafood\s*noodle|海鮮.*麵|海鮮.*粉/i, kcal: 540, protein: 32 },
    { re: /過橋米線|米線|瀨粉|河粉|湯麵|車仔麵|雲吞麵|牛腩麵|pho|ramen|拉麵|烏冬|udon/i, kcal: 560, protein: 26 },
    { re: /撈丁|公仔麵|即食麵|instant\s*noodle|出前一丁|拌麵|撈麵/i, kcal: 640, protein: 22 },
    { re: /炒飯|揚州|蛋白炒飯|fried\s*rice/i, kcal: 740, protein: 24 },
    { re: /咖喱|咖哩|curry/i, kcal: 780, protein: 28 },
    { re: /牛扒|豬扒|雞扒|魚柳|steak|cutlet|pork\s*chop|chicken\s*chop|salmon|三文魚|鰻魚/i, kcal: 640, protein: 42 },
    { re: /漢堡|burger|三文治|sandwich|潛艇堡|wrap/i, kcal: 620, protein: 26 },
    { re: /意粉|pasta|spaghetti|carbonara|bolognese|lasagna|薄餅|pizza/i, kcal: 660, protein: 24 },
    { re: /壽司|sushi|刺身|sashimi|poke|魚生飯|丼|donburi|定食|bento/i, kcal: 580, protein: 32 },
    { re: /素|vegetarian|vegan|齋|雜菜|豆腐|tofu/i, kcal: 460, protein: 16 },
    { re: /油菜|時菜|菜心|芥蘭|生菜|通菜|西蘭花|沙律|salad|vegetable/i, kcal: 160, protein: 5 },
    { re: /雞翼|雞翅|chicken\s*wing|雞塊|炸雞|karaage|唐揚/i, kcal: 420, protein: 28 },
    { re: /西多士|多士|菠蘿油|蛋撻|蛋糕|甜品|cake|toast|waffle|dessert|布甸|糖水/i, kcal: 400, protein: 8 },
    { re: /粥|congee|腸粉|點心|燒賣|蝦餃|叉燒包|dim\s*sum|小籠包|餃子|dumpling/i, kcal: 380, protein: 16 },
    { re: /小食|薯條|春卷|魚蛋|燒賣|fries|snack|春捲|蝦餅|魚餅|串燒|satay/i, kcal: 350, protein: 12 },
    { re: /湯|soup|例湯|羅宋湯|忌廉湯/i, kcal: 150, protein: 7 },
    { re: /飯|rice/i, kcal: 680, protein: 26 },
    { re: /麵|粉|noodle/i, kcal: 560, protein: 22 }
  ];

  function estimateDishNutrition(itemName) {
    const name = String(itemName || '').trim();
    if (!name) return { kcal: 0, protein: 0 };
    for (let i = 0; i < HK_NUTRITION_RULES.length; i++) {
      if (HK_NUTRITION_RULES[i].re.test(name)) {
        return { kcal: HK_NUTRITION_RULES[i].kcal, protein: HK_NUTRITION_RULES[i].protein };
      }
    }
    return { kcal: 540, protein: 22 };
  }

  function computeDiningReportData() {
    if (!state.report.startDate || !state.report.endDate) {
      const rng = computeDateRangePreset(state.report.preset || 'last-30');
      state.report.startDate = rng.startDate;
      state.report.endDate = rng.endDate;
    }

    const startDate = state.report.startDate;
    const endDate = state.report.endDate;
    const scope = state.report.scope || 'mine';
    const myName = state.settings.myName || '我';
    const genderKey = state.settings.gender === 'female' ? 'female' : 'male';
    const rda = DAILY_NUTRITION_RDA[genderKey];

    const entries = [];

    state.bills.forEach((bill) => {
      const meta = parseBillMeta(bill);
      const nutritionByPerson = calculateBillNutritionByPerson(bill);
      const bDate = String(bill.date || '').slice(0, 10);
      if (startDate && bDate < startDate) return;
      if (endDate && bDate > endDate) return;

      const splits = Array.isArray(bill.splits) ? bill.splits : [];
      const items = Array.isArray(bill.items) ? bill.items : [];

      const mySplit = splits.find((s) => s.isSelf) || splits.find((s) => s.colleagueName === myName) || null;
      const selfNames = new Set([myName]);
      if (mySplit && mySplit.colleagueName) selfNames.add(mySplit.colleagueName);
      if (bill.payerName) selfNames.add(bill.payerName);

      // 整理我本人有份食嘅食物及估算營養
      const myItems = [];
      let myKcal = 0;
      let myProtein = 0;

      items.forEach((it) => {
        const diners = Array.isArray(it.diners) ? it.diners : [];
        const hasMe = diners.some((n) => selfNames.has(n));
        if (!hasMe) return;

        const shareCount = Math.max(1, diners.length);
        const qty = Math.max(1, Number(it.qty) || 1);
        const lineTotal = round2(Number(it.lineTotal) || qty * (Number(it.unitPrice) || 0));
        const myPortionQty = qty / shareCount;
        const est = estimateDishNutrition(it.name);
        const itemKcal = Math.round(est.kcal * myPortionQty);
        const itemProtein = round2(est.protein * myPortionQty);

        myKcal += itemKcal;
        myProtein = round2(myProtein + itemProtein);
        myItems.push({
          name: it.name || '食物',
          qty,
          shareCount,
          myCost: round2(lineTotal / shareCount),
          kcal: itemKcal,
          protein: itemProtein
        });
      });

      const mySpend = mySplit ? round2(Number(mySplit.finalAmount) || 0) : 0;
      const participated = Boolean(mySplit && mySpend > 0) || myItems.length > 0;
      if (scope === 'mine' && !participated) return;

      const companions = uniqueNames(
        splits
          .filter((s) => !s.isSelf && !selfNames.has(s.colleagueName))
          .map((s) => s.colleagueName)
      );

      const combinedRating = getBillCombinedRating(bill);
      entries.push({
        bill,
        date: bDate,
        restaurantName: (bill.restaurantName || '未命名餐廳').trim(),
        district: meta.district,
        epay: meta.epay,
        rating: combinedRating.avg,
        ratingCount: combinedRating.count,
        ratingSum: combinedRating.sum,
        ratingEntries: combinedRating.entries,
        cleanNotes: meta.cleanNotes,
        openRiceUrl: buildOpenRiceUrl(bill.restaurantName || '餐廳'),
        totalAmount: round2(Number(bill.totalAmount) || 0),
        mySpend,
        participated,
        companions,
        myItems,
        myKcal: Math.round(myKcal),
        myProtein: round2(myProtein),
        nutritionByPerson
      });
    });

    // 排序時間軸
    entries.sort((a, b) => {
      const cmp = (a.date || '').localeCompare(b.date || '') || (a.bill.createdAt || '').localeCompare(b.bill.createdAt || '');
      return state.report.timelineOrder === 'asc' ? cmp : -cmp;
    });

    // 匯總 KPI
    const mealCount = entries.length;
    const totalUpfront = round2(entries.reduce((acc, e) => acc + e.totalAmount, 0));
    const myTotalSpend = round2(entries.reduce((acc, e) => acc + e.mySpend, 0));
    const colleaguesUpfront = round2(Math.max(0, totalUpfront - myTotalSpend));
    const participatedCount = entries.filter((e) => e.participated).length;
    const avgMySpend = participatedCount > 0 ? round2(myTotalSpend / participatedCount) : 0;

    const totalKcal = Math.round(entries.reduce((acc, e) => acc + e.myKcal, 0));
    const totalProtein = round2(entries.reduce((acc, e) => acc + e.myProtein, 0));
    const avgKcal = participatedCount > 0 ? Math.round(totalKcal / participatedCount) : 0;
    const avgProtein = participatedCount > 0 ? round2(totalProtein / participatedCount) : 0;
    const avgKcalPct = rda.kcal > 0 ? Math.round((avgKcal / rda.kcal) * 100) : 0;
    const avgProteinPct = rda.protein > 0 ? Math.round((avgProtein / rda.protein) * 100) : 0;

    // 常去餐廳排行統計（含地區、電子支付與所有有評分者嘅真實平均星級）
    const restMap = {};
    entries.forEach((e) => {
      const key = e.restaurantName;
      if (!restMap[key]) {
        restMap[key] = {
          restaurantName: key,
          district: e.district || '',
          epay: e.epay || '',
          ratingSum: 0,
          ratingCount: 0,
          avgRating: 0,
          openRiceUrl: e.openRiceUrl,
          visits: 0,
          mySpend: 0,
          totalSpend: 0,
          lastDate: e.date
        };
      }
      restMap[key].visits++;
      restMap[key].mySpend = round2(restMap[key].mySpend + e.mySpend);
      restMap[key].totalSpend = round2(restMap[key].totalSpend + e.totalAmount);
      if (e.district && (!restMap[key].district || e.date >= restMap[key].lastDate)) {
        restMap[key].district = e.district;
      }
      if (e.epay && (!restMap[key].epay || e.date >= restMap[key].lastDate)) {
        restMap[key].epay = e.epay;
      }
      if (e.ratingCount > 0) {
        restMap[key].ratingSum += e.ratingSum;
        restMap[key].ratingCount += e.ratingCount;
        restMap[key].avgRating = Math.round((restMap[key].ratingSum / restMap[key].ratingCount) * 10) / 10;
      }
      if (e.date > restMap[key].lastDate) restMap[key].lastDate = e.date;
    });

    const sortKey = state.report.restSort || 'visits';
    const topRestaurants = Object.values(restMap).sort((a, b) => {
      if (b[sortKey] !== a[sortKey]) return b[sortKey] - a[sortKey];
      if (b.visits !== a.visits) return b.visits - a.visits;
      return b.mySpend - a.mySpend;
    });

    return {
      startDate,
      endDate,
      scope,
      rda,
      genderKey,
      mealCount,
      participatedCount,
      uniqueRestaurantCount: topRestaurants.length,
      totalUpfront,
      myTotalSpend,
      colleaguesUpfront,
      avgMySpend,
      totalKcal,
      totalProtein,
      avgKcal,
      avgProtein,
      avgKcalPct,
      avgProteinPct,
      topRestaurants,
      entries
    };
  }

  // ==================== Random Restaurant Picker ("今日唔知食乜好？") ====================

  let lastPickedRestaurantName = '';
  let pickerSpinTimer = null;

  function getAllRestaurantsCatalog() {
    const myName = state.settings.myName || '我';
    const localMap = {};

    state.bills.forEach((bill) => {
      const name = String(bill.restaurantName || '').trim();
      if (!name || name === '未命名餐廳') return;
      const meta = parseBillMeta(bill);
      const combinedRating = getBillCombinedRating(bill);
      const splits = Array.isArray(bill.splits) ? bill.splits : [];
      const mySplit = splits.find((s) => s.isSelf) || splits.find((s) => s.colleagueName === myName);
      const mySpend = mySplit ? Number(mySplit.finalAmount || 0) : 0;
      const bDate = String(bill.date || '').slice(0, 10);

      if (!localMap[name]) {
        localMap[name] = {
          restaurantName: name,
          district: meta.district || '',
          epay: meta.epay || '',
          ratingSum: 0,
          ratingCount: 0,
          avgRating: 0,
          visits: 0,
          mySpendSum: 0,
          avgMySpend: 0,
          lastDate: bDate,
          openRiceUrl: buildOpenRiceUrl(name)
        };
      }

      const rec = localMap[name];
      rec.visits++;
      rec.mySpendSum = round2(rec.mySpendSum + mySpend);
      rec.avgMySpend = round2(rec.mySpendSum / rec.visits);
      if (meta.district && (!rec.district || bDate >= rec.lastDate)) {
        rec.district = meta.district;
      }
      if (meta.epay && (!rec.epay || bDate >= rec.lastDate)) {
        rec.epay = meta.epay;
      }
      if (combinedRating.count > 0) {
        rec.ratingSum += combinedRating.sum;
        rec.ratingCount += combinedRating.count;
        rec.avgRating = Math.round((rec.ratingSum / rec.ratingCount) * 10) / 10;
      }
      if (bDate > rec.lastDate) rec.lastDate = bDate;
    });

    // 若已從雲端拉取全體共用餐廳庫，以此為基礎並疊加本人嘅平均花費與剛新增嘅餐廳
    const mergedMap = {};
    if (Array.isArray(state.sharedRestaurants) && state.sharedRestaurants.length > 0) {
      state.sharedRestaurants.forEach((sr) => {
        const name = String(sr.restaurantName || '').trim();
        if (!name || name === '未命名餐廳') return;
        mergedMap[name] = {
          restaurantName: name,
          district: sr.district || '',
          epay: sr.epay || '',
          avgRating: Number(sr.avgRating || 0),
          ratingCount: Number(sr.ratingCount || 0),
          visits: Number(sr.visits || 0),
          avgMySpend: 0,
          lastDate: sr.lastDate || '',
          openRiceUrl: buildOpenRiceUrl(name)
        };
      });
    }

    Object.keys(localMap).forEach((name) => {
      const loc = localMap[name];
      if (!mergedMap[name]) {
        mergedMap[name] = loc;
      } else {
        mergedMap[name].avgMySpend = loc.avgMySpend;
        if (loc.district && (!mergedMap[name].district || loc.lastDate >= mergedMap[name].lastDate)) {
          mergedMap[name].district = loc.district;
        }
        if (loc.epay && (!mergedMap[name].epay || loc.lastDate >= mergedMap[name].lastDate)) {
          mergedMap[name].epay = loc.epay;
        }
        if (mergedMap[name].ratingCount === 0 && loc.ratingCount > 0) {
          mergedMap[name].avgRating = loc.avgRating;
          mergedMap[name].ratingCount = loc.ratingCount;
        }
      }
    });

    return Object.values(mergedMap).sort((a, b) => b.avgRating - a.avgRating || b.visits - a.visits);
  }

  function getFilteredPickerCandidates() {
    const catalog = getAllRestaurantsCatalog();
    const selDist = document.getElementById('picker-district')?.value || 'all';
    const minRating = Number(document.getElementById('picker-min-rating')?.value || 0);
    const selEpay = document.getElementById('picker-epay')?.value || 'all';

    return catalog.filter((r) => {
      if (selDist === '__untagged__') {
        if (r.district) return false;
      } else if (selDist !== 'all') {
        if (r.district !== selDist) return false;
      }
      if (minRating > 0 && r.avgRating < minRating) return false;
      if (selEpay === 'yes' && r.epay !== 'yes') return false;
      if (selEpay === 'no' && r.epay !== 'no') return false;
      return true;
    });
  }

  function renderRandomPicker() {
    const distSelect = document.getElementById('picker-district');
    const countEl = document.getElementById('picker-candidate-count');
    const spinBtn = document.getElementById('btn-spin-restaurant');
    if (!distSelect || !countEl || !spinBtn) return;

    const catalog = getAllRestaurantsCatalog();
    const poolBadge = document.getElementById('picker-pool-badge');
    if (poolBadge) {
      if (Array.isArray(state.sharedRestaurants) && state.sharedRestaurants.length > 0) {
        poolBadge.style.display = 'inline-flex';
        poolBadge.textContent = `🌐 全體共用餐廳庫（共 ${catalog.length} 間）`;
      } else {
        poolBadge.style.display = 'none';
      }
    }
    const prevValue = distSelect.value || 'all';

    // 整理全部出現過嘅地區及餐廳數量
    const distCounts = {};
    let untaggedCount = 0;
    catalog.forEach((r) => {
      if (r.district) {
        distCounts[r.district] = (distCounts[r.district] || 0) + 1;
      } else {
        untaggedCount++;
      }
    });

    const sortedDistricts = Object.keys(distCounts).sort((a, b) => distCounts[b] - distCounts[a]);
    let optionsHtml = `<option value="all">全部地區（共 ${catalog.length} 間）</option>`;
    sortedDistricts.forEach((d) => {
      optionsHtml += `<option value="${escapeHtml(d)}">📍 ${escapeHtml(d)}（${distCounts[d]} 間）</option>`;
    });
    if (untaggedCount > 0) {
      optionsHtml += `<option value="__untagged__">未標記地區（${untaggedCount} 間）</option>`;
    }

    distSelect.innerHTML = optionsHtml;
    const hasPrev = [...distSelect.options].some((o) => o.value === prevValue);
    distSelect.value = hasPrev ? prevValue : 'all';

    const candidates = getFilteredPickerCandidates();
    countEl.textContent = `符合條件：${candidates.length} 間餐廳`;
    countEl.style.color = candidates.length > 0 ? 'var(--brand-primary)' : 'var(--amber-primary)';
    spinBtn.disabled = candidates.length === 0;
    const shareBtn = document.getElementById('btn-share-wheel-link');
    if (shareBtn) shareBtn.disabled = candidates.length === 0;
  }

  // ==================== Canvas Roulette Wheel Engine ====================

  const WHEEL_PALETTE = [
    '#0f766e', // Jade
    '#d97706', // Warm Amber
    '#0d9488', // Deep Teal
    '#c2410c', // Terracotta
    '#15803d', // Forest Green
    '#b45309', // Ochre
    '#1e293b', // Slate Ink
    '#0369a1'  // Deep Ocean
  ];

  function createWheelController({ canvasId, pointerId, spinBtns = [], onSpinStart, onSpinEnd }) {
    let items = [];
    let currentAngle = 0;
    let isSpinning = false;
    let animFrameId = null;
    let lastTickSlice = -1;

    function getCanvas() {
      return document.getElementById(canvasId);
    }

    function triggerPointerTick() {
      const ptr = document.getElementById(pointerId);
      if (!ptr) return;
      ptr.classList.add('tick');
      setTimeout(() => ptr.classList.remove('tick'), 65);
    }

    function truncateLabel(text, maxChars) {
      const s = String(text || '').trim();
      return s.length > maxChars ? s.slice(0, maxChars - 1) + '…' : s;
    }

    function draw(angle = currentAngle) {
      const canvas = getCanvas();
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const displaySize = Math.max(240, Math.round(canvas.clientWidth || 330));
      const targetPx = Math.round(displaySize * dpr);
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx;
        canvas.height = targetPx;
      }

      const ctx = canvas.getContext('2d');
      ctx.save();
      ctx.scale(dpr, dpr);
      const size = displaySize;
      const cx = size / 2;
      const cy = size / 2;
      const outerR = size / 2 - 4;
      const wheelR = outerR - 8;

      ctx.clearRect(0, 0, size, size);

      // 外環金屬邊框
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.fillStyle = '#1c1917';
      ctx.fill();

      const count = items.length;
      if (count === 0) {
        ctx.beginPath();
        ctx.arc(cx, cy, wheelR, 0, Math.PI * 2);
        ctx.fillStyle = '#e7e3da';
        ctx.fill();
        ctx.fillStyle = '#78716c';
        ctx.font = '700 14px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('暫無符合條件餐廳', cx, cy);
        ctx.restore();
        return;
      }

      const sliceAngle = (Math.PI * 2) / count;

      for (let i = 0; i < count; i++) {
        const startA = angle + i * sliceAngle;
        const endA = startA + sliceAngle;
        const fill = WHEEL_PALETTE[i % WHEEL_PALETTE.length];

        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, wheelR, startA, endA);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();

        ctx.strokeStyle = 'rgba(255,255,255,0.65)';
        ctx.lineWidth = 2;
        ctx.stroke();

        // 繪製餐廳名稱文字
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(startA + sliceAngle / 2);
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffffff';
        const fontSize = count <= 6 ? 14 : count <= 10 ? 12.5 : 11;
        const maxChars = count <= 6 ? 10 : count <= 10 ? 8 : 7;
        ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", "Noto Sans TC", sans-serif`;
        ctx.shadowColor = 'rgba(0,0,0,0.35)';
        ctx.shadowBlur = 3;
        const maxTextWidth = Math.max(40, wheelR - 58);
        ctx.fillText(truncateLabel(items[i].restaurantName, maxChars), wheelR - 14, 0, maxTextWidth);
        ctx.restore();
      }

      // 外環小金釘裝飾
      const pegCount = Math.max(count, 12);
      for (let p = 0; p < pegCount; p++) {
        const pegA = angle + (p * Math.PI * 2) / pegCount;
        const px = cx + Math.cos(pegA) * (wheelR + 4);
        const py = cy + Math.sin(pegA) * (wheelR + 4);
        ctx.beginPath();
        ctx.arc(px, py, 2.3, 0, Math.PI * 2);
        ctx.fillStyle = p % 2 === 0 ? '#fbbf24' : '#f5f2eb';
        ctx.fill();
      }

      // 中心內圈陰影裝飾
      ctx.beginPath();
      ctx.arc(cx, cy, 38, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(28, 25, 23, 0.22)';
      ctx.fill();

      ctx.restore();
    }

    function setButtonsDisabled(disabled) {
      spinBtns.forEach((id) => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = disabled || items.length === 0;
      });
    }

    function setItems(list) {
      cancelAnimationFrame(animFrameId);
      isSpinning = false;
      // 最多放 16 個扇區保持手機文字清晰
      items = Array.isArray(list) ? list.slice(0, 16) : [];
      currentAngle = 0;
      lastTickSlice = -1;
      setButtonsDisabled(false);
      draw(currentAngle);
    }

    function spin() {
      if (isSpinning || items.length === 0) return;
      isSpinning = true;
      setButtonsDisabled(true);
      if (onSpinStart) onSpinStart();

      const count = items.length;
      const sliceAngle = (Math.PI * 2) / count;

      // 選出今次幸運餐廳（盡量唔好連續兩次同一個）
      let eligibleIdx = items.map((_, i) => i);
      if (count > 1 && lastPickedRestaurantName) {
        const alt = eligibleIdx.filter((i) => items[i].restaurantName !== lastPickedRestaurantName);
        if (alt.length > 0) eligibleIdx = alt;
      }
      const winnerIdx = eligibleIdx[Math.floor(Math.random() * eligibleIdx.length)];
      const winner = items[winnerIdx];

      // 12 點方向係 1.5 * Math.PI；令 winnerIdx 扇區精準停喺 12 點指針下
      const jitter = (Math.random() - 0.5) * sliceAngle * 0.48;
      const targetMod = (((1.5 * Math.PI - (winnerIdx + 0.5) * sliceAngle + jitter) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const currentMod = ((currentAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      let deltaMod = targetMod - currentMod;
      if (deltaMod <= 0) deltaMod += Math.PI * 2;

      const extraSpins = (6 + Math.floor(Math.random() * 3)) * Math.PI * 2;
      const startAngle = currentAngle;
      const totalDelta = extraSpins + deltaMod;
      const duration = 4000;
      const t0 = performance.now();

      function step(now) {
        const elapsed = now - t0;
        const progress = Math.min(1, elapsed / duration);
        // easeOutQuint：起步快、臨停緩慢扣人心弦
        const eased = 1 - Math.pow(1 - progress, 5);
        currentAngle = startAngle + totalDelta * eased;
        draw(currentAngle);

        // 偵測跨過扇區邊界時輕微撥動指針
        const normPointer = (((1.5 * Math.PI - currentAngle) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const curSlice = Math.floor(normPointer / sliceAngle) % count;
        if (curSlice !== lastTickSlice) {
          lastTickSlice = curSlice;
          triggerPointerTick();
        }

        if (progress < 1) {
          animFrameId = requestAnimationFrame(step);
        } else {
          isSpinning = false;
          lastPickedRestaurantName = winner.restaurantName;
          setButtonsDisabled(false);
          if (onSpinEnd) onSpinEnd(winner);
        }
      }

      animFrameId = requestAnimationFrame(step);
    }

    return { setItems, draw, spin, isSpinning: () => isSpinning };
  }

  // ==================== Shareable Public Wheel URL Codec ====================

  function encodeWheelShareData(restaurants, filterLabel) {
    const compact = {
      t: filterLabel || '今日食乜好？',
      r: restaurants.slice(0, 30).map((x) => [
        String(x.restaurantName || '').trim(),
        String(x.district || '').trim(),
        Number(x.avgRating || 0),
        Number(x.avgMySpend || 0),
        x.epay === 'yes' ? 'y' : x.epay === 'no' ? 'n' : ''
      ])
    };
    const jsonStr = JSON.stringify(compact);
    const bytes = new TextEncoder().encode(jsonStr);
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeWheelShareData(encoded) {
    try {
      let b64 = String(encoded || '')
        .replace(/\s+/g, '')
        .replace(/[^A-Za-z0-9+/_=-]/g, '')
        .replace(/-/g, '+')
        .replace(/_/g, '/');
      if (!b64) return null;
      while (b64.length % 4) b64 += '=';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const jsonStr = new TextDecoder().decode(bytes);
      const obj = JSON.parse(jsonStr);
      if (!obj || !Array.isArray(obj.r)) return null;
      const restaurants = obj.r
        .filter((row) => Array.isArray(row) && row[0])
        .map((row) => ({
          restaurantName: String(row[0]).trim(),
          district: String(row[1] || '').trim(),
          avgRating: Number(row[2] || 0),
          avgMySpend: Number(row[3] || 0),
          epay: row[4] === 'y' ? 'yes' : row[4] === 'n' ? 'no' : '',
          visits: 0,
          openRiceUrl: buildOpenRiceUrl(String(row[0]).trim())
        }));
      return { title: String(obj.t || '今日食乜好？'), restaurants };
    } catch (e) {
      return null;
    }
  }

  function buildShareableWheelUrl(candidates) {
    const selDist = document.getElementById('picker-district')?.value || 'all';
    const minRating = Number(document.getElementById('picker-min-rating')?.value || 0);
    const selEpay = document.getElementById('picker-epay')?.value || 'all';
    const parts = [];
    if (selDist && selDist !== 'all' && selDist !== '__untagged__') parts.push(selDist);
    if (minRating > 0) parts.push(`${minRating}星以上`);
    if (selEpay === 'yes') parts.push('電子支付');
    else if (selEpay === 'no') parts.push('現金');
    const label = parts.length > 0 ? `${parts.join('・')}飯堂輪盤` : '同事食飯幸運輪盤';

    const token = encodeWheelShareData(candidates, label);
    const base = `${window.location.origin}${window.location.pathname}`;
    return { url: `${base}?wheel=${token}`, label };
  }

  async function handleShareWheelLink() {
    const candidates = getFilteredPickerCandidates();
    if (candidates.length === 0) {
      showToast('目前篩選條件下冇符合嘅餐廳，請先放寬地區或星級條件');
      return;
    }

    const { url: fallbackUrl, label } = buildShareableWheelUrl(candidates);
    const canCreateShort = isCloudConfigured();
    const seq = ++waShortLinkSeq;

    // 關閉輪盤彈窗（如開啟中）並切換至分享預覽彈窗（解決手機等待短連結後瀏覽器封鎖自動複製問題）
    document.getElementById('wheel-modal')?.classList.remove('open');
    currentWaModalState = null;
    currentWaQrContext = null;

    const optBar = document.querySelector('#wa-modal .wa-opt-bar');
    if (optBar) optBar.style.display = 'none';
    const qrWrap = document.getElementById('wa-modal-qr-wrap');
    const dlQrBtn = document.getElementById('btn-wa-download-qr');
    if (qrWrap) qrWrap.style.display = 'none';
    if (dlQrBtn) dlQrBtn.style.display = 'none';

    const modalTitleEl = document.getElementById('wa-modal-title');
    if (modalTitleEl) modalTitleEl.textContent = `🎡 分享餐廳輪盤：${label}`;

    const applyWheelSharePreview = (url, { isShort = false, pending = false, failed = false } = {}) => {
      const shareMsg = `🎡 今日唔知食乜好？一齊轉下呢個「${label}」（共 ${candidates.length} 間心水餐廳，抽完直接睇 OpenRice）：\n${url}`;
      state.currentWaMessage = shareMsg;

      const previewEl = document.getElementById('wa-message-preview');
      if (previewEl) previewEl.textContent = shareMsg;

      const waOpenEl = document.getElementById('btn-wa-open');
      if (waOpenEl) waOpenEl.href = `https://api.whatsapp.com/send?text=${encodeURIComponent(shareMsg)}`;

      const payTools = document.getElementById('wa-pay-tools');
      const openPayEl = document.getElementById('btn-wa-open-pay-page');
      const titleEl = document.getElementById('wa-pay-tools-title');
      const subEl = document.getElementById('wa-pay-tools-sub');

      if (payTools) payTools.style.display = 'flex';
      if (openPayEl) {
        openPayEl.href = url;
        openPayEl.textContent = '👁️ 預覽輪盤頁 ↗';
        openPayEl.style.display = 'inline-flex';
      }
      if (titleEl) {
        if (isShort) {
          titleEl.textContent = `🔗 已產生輪盤短連結（共 ${candidates.length} 間餐廳）`;
        } else if (pending) {
          titleEl.textContent = `⏳ 正在產生輪盤短連結（共 ${candidates.length} 間餐廳）…`;
        } else {
          titleEl.textContent = `🎡 輪盤連結已就緒（共 ${candidates.length} 間餐廳）`;
        }
      }
      if (subEl) {
        if (isShort) {
          subEl.textContent = '可直接按下方「直接開 WhatsApp」發送，或「一鍵複製訊息」貼落群組';
        } else if (failed) {
          subEl.textContent = '已自動使用離線輪盤連結，可直接按「直接開 WhatsApp」或「一鍵複製訊息」';
        } else {
          subEl.textContent = '同事免登入撳入即轉輪盤；你亦可先按「預覽輪盤頁」試轉';
        }
      }
    };

    applyWheelSharePreview(fallbackUrl, { isShort: false, pending: canCreateShort });
    document.getElementById('wa-modal')?.classList.add('open');

    if (!canCreateShort) {
      copyTextToClipboard(state.currentWaMessage).then((ok) => {
        if (ok) showToast('已複製輪盤邀請訊息！亦可直接按「直接開 WhatsApp」');
      });
      return;
    }

    try {
      const wheelPayload = {
        title: label,
        restaurants: candidates.slice(0, 30).map((x) => ({
          restaurantName: String(x.restaurantName || '').trim(),
          district: String(x.district || '').trim(),
          avgRating: Number(x.avgRating || 0),
          avgMySpend: Number(x.avgMySpend || 0),
          epay: x.epay === 'yes' ? 'yes' : x.epay === 'no' ? 'no' : ''
        }))
      };
      const res = await gasPost('createShortLink', { type: 'wheel', payload: wheelPayload });
      if (waShortLinkSeq !== seq) return;
      const code = res && res.data && res.data.code ? String(res.data.code).trim() : '';
      if (code) {
        const base = `${window.location.origin}${window.location.pathname}`;
        const defaultGas = String(DEFAULT_CFG.GAS_WEBAPP_URL || '').trim();
        const currentGas = String(state.settings.gasUrl || '').trim();
        const scriptId = extractGasScriptId(currentGas);
        const shortUrl = (defaultGas && defaultGas === currentGas) || !scriptId
          ? `${base}?s=${code}`
          : `${base}?s=${code}&g=${scriptId}`;
        applyWheelSharePreview(shortUrl, { isShort: true, pending: false });
        const copied = await copyTextToClipboard(state.currentWaMessage);
        showToast(
          copied
            ? '🔗 已產生輪盤短連結並複製！可直接貼去 WhatsApp'
            : '🔗 輪盤短連結已就緒！請按「直接開 WhatsApp」或「一鍵複製訊息」',
          3500
        );
      } else {
        applyWheelSharePreview(fallbackUrl, { isShort: false, pending: false, failed: true });
      }
    } catch (e) {
      if (waShortLinkSeq !== seq) return;
      applyWheelSharePreview(fallbackUrl, { isShort: false, pending: false, failed: true });
    }
  }

  function renderWinnerHtml(rest, { includeCopyResult = true, isShared = false } = {}) {
    const resCopyBtnId = isShared ? 'btn-shared-copy-winner' : 'btn-modal-copy-winner';
    return `
      <div class="field-hint" style="font-weight:800; color:var(--brand-primary);">🎉 幸運輪盤結果 — 今日就食呢間！</div>
      <div class="picker-winner-name">${escapeHtml(rest.restaurantName)}</div>
      <div class="picker-winner-meta">
        ${rest.district ? `<span class="district-pill">📍 ${escapeHtml(rest.district)}</span>` : ''}
        ${rest.avgRating > 0 ? `<span class="rating-pill">${formatStarsDisplay(rest.avgRating)} ${rest.avgRating}★</span>` : ''}
        ${renderEpayBadge(rest.epay)}
        ${rest.visits > 0 ? `<span class="meta-pill num">去過 ${rest.visits} 次</span>` : ''}
        ${rest.avgMySpend > 0 ? `<span class="meta-pill num">人均約 ${formatMoney(rest.avgMySpend)}</span>` : ''}
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <a class="btn btn-sm btn-primary" href="${escapeHtml(rest.openRiceUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none; flex:1;">去 OpenRice 睇地址 / 食評 ↗</a>
        ${includeCopyResult ? `<button id="${resCopyBtnId}" class="btn btn-sm btn-outline" type="button">複製結果貼 WhatsApp</button>` : ''}
      </div>
    `;
  }

  // 內置彈窗輪盤控制器
  const modalWheel = createWheelController({
    canvasId: 'modal-wheel-canvas',
    pointerId: 'modal-wheel-pointer',
    spinBtns: ['btn-modal-wheel-spin', 'btn-modal-spin-again'],
    onSpinStart: () => {
      document.getElementById('modal-wheel-winner')?.classList.remove('visible');
    },
    onSpinEnd: (winner) => {
      const box = document.getElementById('modal-wheel-winner');
      if (box) {
        box.innerHTML = renderWinnerHtml(winner, { includeCopyResult: true, isShared: false });
        box.classList.add('visible');
        document.getElementById('btn-modal-copy-winner')?.addEventListener('click', async () => {
          const msg = `🎡 今日食飯輪盤抽中咗：【${winner.restaurantName}】${winner.district ? `（${winner.district}）` : ''}${winner.avgRating ? ` ★${winner.avgRating}` : ''}\n🍽️ OpenRice：${winner.openRiceUrl}`;
          const ok = await copyTextToClipboard(msg);
          showToast(ok ? '已複製抽籤結果及 OpenRice 連結！' : '複製失敗');
        });
      }
      // 同步顯示喺背後卡片方便關閉後參考
      const cardBox = document.getElementById('picker-result-box');
      const cardContent = document.getElementById('picker-result-content');
      if (cardBox && cardContent) {
        cardContent.innerHTML = renderWinnerHtml(winner, { includeCopyResult: false });
        cardBox.classList.add('visible');
        cardBox.classList.remove('spinning');
      }
    }
  });

  function spinRandomRestaurant() {
    const candidates = getFilteredPickerCandidates();
    if (candidates.length === 0) {
      showToast('目前篩選條件下冇符合嘅餐廳，試下調低最低評分或揀「全部地區」！');
      return;
    }

    const selDist = document.getElementById('picker-district')?.value || 'all';
    const minRating = Number(document.getElementById('picker-min-rating')?.value || 0);
    const descParts = [];
    if (selDist !== 'all' && selDist !== '__untagged__') descParts.push(`地區：${selDist}`);
    if (minRating > 0) descParts.push(`${minRating}★ 或以上`);
    descParts.push(`共 ${candidates.length} 間候選`);
    document.getElementById('wheel-modal-subtitle').textContent = descParts.join(' · ');

    document.getElementById('modal-wheel-winner')?.classList.remove('visible');
    document.getElementById('wheel-modal').classList.add('open');

    // 等 Modal 顯示後再繪製 HiDPI Canvas 並立即自動開轉
    requestAnimationFrame(() => {
      modalWheel.setItems(candidates);
      modalWheel.spin();
    });
  }

  // ==================== Public Shared Wheel Mode (?wheel=... / ?s=...) ====================

  let sharedWheelAllRestaurants = [];
  let sharedWheelEventsBound = false;
  const sharedWheel = createWheelController({
    canvasId: 'shared-wheel-canvas',
    pointerId: 'shared-wheel-pointer',
    spinBtns: ['btn-shared-wheel-spin', 'btn-shared-wheel-spin-main'],
    onSpinStart: () => {
      document.getElementById('shared-wheel-winner')?.classList.remove('visible');
    },
    onSpinEnd: (winner) => {
      const box = document.getElementById('shared-wheel-winner');
      if (!box) return;
      box.innerHTML = renderWinnerHtml(winner, { includeCopyResult: true, isShared: true });
      box.classList.add('visible');
      document.getElementById('btn-shared-copy-winner')?.addEventListener('click', async () => {
        const msg = `🎡 今日食飯輪盤抽中咗：【${winner.restaurantName}】${winner.district ? `（${winner.district}）` : ''}${winner.avgRating ? ` ★${winner.avgRating}` : ''}\n🍽️ OpenRice：${winner.openRiceUrl}`;
        const ok = await copyTextToClipboard(msg);
        showToast(ok ? '已複製抽籤結果及 OpenRice 連結！' : '複製失敗');
      });
    }
  });

  function applySharedWheelFilters() {
    const selDist = document.getElementById('shared-picker-district')?.value || 'all';
    const minRating = Number(document.getElementById('shared-picker-min-rating')?.value || 0);

    const filtered = sharedWheelAllRestaurants.filter((r) => {
      if (selDist !== 'all' && r.district !== selDist) return false;
      if (minRating > 0 && r.avgRating < minRating) return false;
      return true;
    });

    sharedWheel.setItems(filtered);
    document.getElementById('shared-wheel-winner')?.classList.remove('visible');

    const pillsEl = document.getElementById('shared-wheel-pills');
    if (pillsEl) {
      pillsEl.innerHTML = filtered.length > 0
        ? filtered.map((r) => `<span class="wheel-mini-chip">${escapeHtml(r.restaurantName)}${r.avgRating > 0 ? ` ★${r.avgRating}` : ''}</span>`).join('')
        : '<span class="field-hint">此篩選條件暫無餐廳，請調低評分或揀「全部地區」</span>';
    }
  }

  function initSharedWheelModeFromData(rawData) {
    document.body.classList.remove('is-locked', 'is-public-pay', 'is-public-rate');
    document.body.classList.add('is-shared-wheel');

    const rawList = rawData && Array.isArray(rawData.restaurants) ? rawData.restaurants : [];
    const restaurants = rawList
      .filter((r) => r && String(r.restaurantName || '').trim())
      .map((r) => {
        const name = String(r.restaurantName).trim();
        return {
          restaurantName: name,
          district: String(r.district || '').trim(),
          avgRating: Number(r.avgRating || 0),
          avgMySpend: Number(r.avgMySpend || 0),
          epay: r.epay === 'yes' ? 'yes' : r.epay === 'no' ? 'no' : '',
          visits: Number(r.visits || 0),
          openRiceUrl: r.openRiceUrl || buildOpenRiceUrl(name)
        };
      });

    if (restaurants.length === 0) {
      document.getElementById('shared-wheel-title').textContent = '輪盤連結無效或已損毀';
      document.getElementById('shared-wheel-subtitle').textContent = '連結可能喺傳送時被截斷，請叫分享畀你嘅同事重新複製一次完整連結。';
      document.getElementById('btn-shared-wheel-spin').disabled = true;
      document.getElementById('btn-shared-wheel-spin-main').disabled = true;
      sharedWheel.setItems([]);
      return;
    }

    sharedWheelAllRestaurants = restaurants;
    document.getElementById('shared-wheel-title').textContent = String(rawData.title || '今日食乜好？幸運輪盤');
    document.getElementById('shared-wheel-subtitle').textContent = `共 ${restaurants.length} 間精選餐廳 · 撳一下轉動輪盤即刻決定！`;

    // 若分享清單包含多個地區或有星級，顯示篩選器方便同事再微調
    const districts = uniqueNames(restaurants.map((r) => r.district).filter(Boolean));
    const hasRatings = restaurants.some((r) => r.avgRating > 0);
    const filtersWrap = document.getElementById('shared-wheel-filters');
    if (districts.length > 1 || hasRatings) {
      if (filtersWrap) filtersWrap.style.display = 'grid';
      const distSel = document.getElementById('shared-picker-district');
      if (distSel) {
        distSel.innerHTML =
          `<option value="all">全部地區（${restaurants.length} 間）</option>` +
          districts.map((d) => `<option value="${escapeHtml(d)}">📍 ${escapeHtml(d)}</option>`).join('');
        distSel.onchange = applySharedWheelFilters;
      }
      const minRatingSel = document.getElementById('shared-picker-min-rating');
      if (minRatingSel) minRatingSel.onchange = applySharedWheelFilters;
    } else if (filtersWrap) {
      filtersWrap.style.display = 'none';
    }

    if (!sharedWheelEventsBound) {
      sharedWheelEventsBound = true;
      document.getElementById('btn-shared-wheel-spin')?.addEventListener('click', () => sharedWheel.spin());
      document.getElementById('btn-shared-wheel-spin-main')?.addEventListener('click', () => sharedWheel.spin());
      window.addEventListener('resize', () => sharedWheel.draw());
    }

    // 立即繪製一次，再於排版穩定及字體載入後補繪，避免手機 WebView / WhatsApp 內置瀏覽器空白
    applySharedWheelFilters();
    requestAnimationFrame(() => sharedWheel.draw());
    setTimeout(() => sharedWheel.draw(), 160);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => sharedWheel.draw()).catch(() => {});
    }
  }

  function initSharedWheelMode(encodedParam) {
    const decoded = decodeWheelShareData(encodedParam);
    initSharedWheelModeFromData(decoded);
  }

  // ==================== Public Colleague Rating Mode (?rate=...) ====================

  function initPublicRateMode(encodedParam) {
    document.body.classList.remove('is-locked');
    document.body.classList.add('is-public-rate');

    const decoded = decodeRateShareData(encodedParam);
    const listEl = document.getElementById('public-rate-list');
    const submitBtn = document.getElementById('btn-submit-public-ratings');
    const errBox = document.getElementById('public-rate-error');
    const successBox = document.getElementById('public-rate-success');

    const showRateErr = (msg) => {
      if (!errBox) return;
      errBox.textContent = msg || '';
      errBox.classList.toggle('visible', Boolean(msg));
    };

    if (!decoded || decoded.meals.length === 0) {
      document.getElementById('public-rate-title').textContent = '評分連結無效或已過期';
      document.getElementById('public-rate-subtitle').textContent = '請叫發追數訊息畀你嘅同事重新複製一次完整連結。';
      submitBtn.style.display = 'none';
      return;
    }

    document.getElementById('public-rate-title').textContent = `Hi ${decoded.colleagueName}，幫餐廳評個分！`;
    document.getElementById('public-rate-subtitle').textContent =
      `共 ${decoded.meals.length} 間餐廳 · 你嘅 1–5 星會計入大家嘅平均星數，幫之後抽飯堂更準！`;

    const draftRatings = decoded.meals.map((m) => ({
      ...m,
      rating: 0,
      comment: ''
    }));

    function renderRateCards() {
      listEl.innerHTML = draftRatings
        .map((m, idx) => {
          const starsHtml = [1, 2, 3, 4, 5]
            .map(
              (s) =>
                `<button class="star-btn ${s <= m.rating ? 'active' : ''}" type="button" data-rate-idx="${idx}" data-star="${s}" aria-label="${s} 星">★</button>`
            )
            .join('');
          return `
            <div class="rate-meal-item ${m.rating > 0 ? 'rated' : ''}">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                  <strong style="font-size:15.5px;">${escapeHtml(m.restaurantName)}</strong>
                  ${m.district ? `<span class="district-pill">📍 ${escapeHtml(m.district)}</span>` : ''}
                </div>
                <a class="openrice-link" href="${escapeHtml(m.openRiceUrl)}" target="_blank" rel="noopener noreferrer">OpenRice ↗</a>
              </div>
              <div class="field-hint">📅 用餐日期：${escapeHtml(m.date || '最近')}</div>
              <div class="star-rating-row">
                ${starsHtml}
                <span class="star-rating-caption">${RATING_CAPTIONS[m.rating] || '未評分'}</span>
              </div>
              <input
                class="input"
                type="text"
                maxlength="120"
                placeholder="簡短食評（選填，例如：燒鵝好脆、性價比高）"
                value="${escapeHtml(m.comment)}"
                data-rate-comment-idx="${idx}"
                style="min-height:38px; font-size:13.5px;"
              />
            </div>
          `;
        })
        .join('');
    }

    renderRateCards();

    listEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.star-btn[data-rate-idx]');
      if (!btn) return;
      const idx = Number(btn.dataset.rateIdx);
      const star = Number(btn.dataset.star);
      if (isNaN(idx) || !draftRatings[idx]) return;
      draftRatings[idx].rating = draftRatings[idx].rating === star ? 0 : star;
      showRateErr('');
      renderRateCards();
    });

    listEl.addEventListener('input', (e) => {
      const idxAttr = e.target.dataset.rateCommentIdx;
      if (idxAttr === undefined) return;
      const idx = Number(idxAttr);
      if (draftRatings[idx]) draftRatings[idx].comment = e.target.value;
    });

    submitBtn.addEventListener('click', async () => {
      const toSend = draftRatings
        .filter((m) => m.rating >= 1 && m.rating <= 5)
        .map((m) => ({
          billId: m.billId,
          rating: m.rating,
          comment: (m.comment || '').trim()
        }));

      if (toSend.length === 0) {
        showRateErr('請至少幫一間餐廳撳 1 至 5 星再提交！');
        return;
      }

      const origText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = '正在提交評分到 Google Sheets…';
      showRateErr('');

      try {
        const resp = await fetch(decoded.gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'submitPublicRatings',
            colleagueName: decoded.colleagueName,
            ratings: toSend
          }),
          redirect: 'follow'
        });

        if (!resp.ok) throw new Error(`HTTP 錯誤 ${resp.status}`);
        const text = await resp.text();
        let json;
        try {
          json = JSON.parse(text);
        } catch (parseErr) {
          throw new Error('後端未更新評分支援或部署權限有誤');
        }
        if (!json.ok) {
          throw new Error(json.message || json.error || '提交失敗');
        }

        listEl.style.display = 'none';
        submitBtn.style.display = 'none';
        successBox.style.display = 'block';
        document.getElementById('public-rate-success-desc').textContent =
          `已成功記錄 ${decoded.colleagueName} 對 ${json.data?.savedCount || toSend.length} 間餐廳嘅評分，系統會自動計算大家嘅平均星數！`;
      } catch (err) {
        showRateErr(`提交失敗：${err.message}`);
        submitBtn.disabled = false;
        submitBtn.textContent = origText;
      }
    });
  }

  function renderReport() {
    renderRandomPicker();
    const r = computeDiningReportData();

    // 同步控制項狀態
    document.getElementById('report-start-date').value = r.startDate;
    document.getElementById('report-end-date').value = r.endDate;

    document.querySelectorAll('[data-report-preset]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.reportPreset === state.report.preset);
    });
    document.querySelectorAll('[data-report-scope]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.reportScope === state.report.scope);
    });
    document.querySelectorAll('[data-report-gender]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.reportGender === r.genderKey);
    });
    document.querySelectorAll('[data-rest-sort]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.restSort === state.report.restSort);
    });
    const orderBtn = document.getElementById('btn-toggle-timeline-order');
    if (orderBtn) {
      orderBtn.textContent = state.report.timelineOrder === 'asc' ? '由舊至新 ↑' : '最新優先 ↓';
    }

    // 更新 KPI 卡片
    document.getElementById('report-kpi-my-spend').textContent = formatMoney(r.myTotalSpend);
    document.getElementById('report-kpi-total-upfront').textContent = formatMoney(r.totalUpfront);
    document.getElementById('report-kpi-avg-spend').textContent = formatMoney(r.avgMySpend);
    document.getElementById('report-kpi-meal-count').textContent = `${r.mealCount} 餐`;
    document.getElementById('report-kpi-rest-count').textContent = `橫跨 ${r.uniqueRestaurantCount} 間不同餐廳`;
    document.getElementById('report-kpi-colleagues-note').textContent = `幫同事墊支總額：${formatMoney(r.colleaguesUpfront)}`;

    document.getElementById('report-kpi-total-kcal').textContent = `${r.totalKcal.toLocaleString()} kcal`;
    document.getElementById('report-kpi-avg-kcal').textContent = `平均 ${r.avgKcal} kcal/餐（佔${r.rda.label}每日建議 ${r.avgKcalPct}%）`;
    document.getElementById('report-bar-kcal').style.width = `${Math.min(100, r.avgKcalPct)}%`;

    document.getElementById('report-kpi-total-protein').textContent = `${r.totalProtein} g`;
    document.getElementById('report-kpi-avg-protein').textContent = `平均 ${r.avgProtein} g/餐（佔${r.rda.label}每日建議 ${r.avgProteinPct}%）`;
    document.getElementById('report-bar-protein').style.width = `${Math.min(100, r.avgProteinPct)}%`;

    // 渲染常去餐廳排行
    const restContainer = document.getElementById('report-top-restaurants');
    if (r.topRestaurants.length === 0) {
      restContainer.innerHTML = `<div class="field-hint" style="padding:18px 0; text-align:center;">此篩選時段內未有食飯紀錄，可試下切換「全部時期」或調整日期。</div>`;
    } else {
      const sortKey = state.report.restSort || 'visits';
      const maxMetric = Math.max(1, ...r.topRestaurants.map((x) => x[sortKey]));

      restContainer.innerHTML = r.topRestaurants
        .map((rest, idx) => {
          const pct = Math.max(8, Math.round((rest[sortKey] / maxMetric) * 100));
          const rankClass = idx === 0 ? 'top-1' : idx === 1 ? 'top-2' : '';
          return `
            <div class="top-rest-item">
              <div class="top-rest-head">
                <div style="display:flex; align-items:center; gap:6px; min-width:0; flex-wrap:wrap;">
                  <span class="rank-badge ${rankClass}">#${idx + 1}</span>
                  <strong style="font-size:14.5px;">${escapeHtml(rest.restaurantName)}</strong>
                  ${rest.district ? `<span class="district-pill">📍 ${escapeHtml(rest.district)}</span>` : ''}
                  ${rest.avgRating > 0 ? `<span class="rating-pill">★ ${rest.avgRating}${rest.ratingCount > 1 ? ` (${rest.ratingCount}人)` : ''}</span>` : ''}
                  ${renderEpayBadge(rest.epay)}
                  <a class="openrice-link" href="${escapeHtml(rest.openRiceUrl)}" target="_blank" rel="noopener noreferrer">OpenRice ↗</a>
                </div>
                <strong class="num" style="font-size:14px; color:var(--brand-primary); flex-shrink:0;">${rest.visits} 次</strong>
              </div>
              <div class="top-rest-bar-track">
                <div class="top-rest-bar-fill" style="width:${pct}%;"></div>
              </div>
              <div style="display:flex; justify-content:space-between; font-size:12px; color:var(--ink-muted);" class="num">
                <span>我花費：<strong>${formatMoney(rest.mySpend)}</strong></span>
                <span>全單總額：${formatMoney(rest.totalSpend)}</span>
              </div>
            </div>
          `;
        })
        .join('');
    }

    // 渲染食飯足跡時間軸（含逐張單、逐位食客營養統計 + 多人評分明細）
    const timelineEl = document.getElementById('report-timeline-list');
    if (r.entries.length === 0) {
      timelineEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📊</div>
          <h3 class="empty-title">呢段時期暫時冇食飯紀錄</h3>
          <p class="empty-desc">試下撳上方「全部時期」或放寬日期範圍，亦可以切換「全部已墊支賬單」。</p>
        </div>
      `;
      return;
    }

    timelineEl.innerHTML = r.entries
      .map((entry) => {
        const bill = entry.bill;
        const isOpen = state.expandedReportBills.has(bill.id);
        const myDishesText =
          entry.myItems.length > 0
            ? entry.myItems
                .map((it) => `${it.name}${it.shareCount > 1 ? ` (${it.shareCount}人Share)` : ''} ${formatMoney(it.myCost)}`)
                .join('、')
            : '（此單沒有標記個人食物明細）';

        // 逐位同枱食客嘅花費、食咗咩同估算卡路里/蛋白質
        const perPersonRows = (bill.splits || [])
          .map((sp) => {
            const pNutri = entry.nutritionByPerson[sp.colleagueName] || { kcal: 0, protein: 0, dishes: [] };
            const dishListStr = pNutri.dishes.length > 0
              ? pNutri.dishes.map((d) => `${d.name}${d.shareCount > 1 ? `(${d.shareCount}人Share)` : ''}`).join('、')
              : (sp.itemsSummary || '').replace(/\n/g, ' / ');
            return `
              <div class="per-person-nutri-row">
                <div>
                  <strong style="font-size:13.5px;">${escapeHtml(sp.colleagueName)}</strong>
                  ${sp.isSelf ? '<span class="self-badge" style="margin-left:5px;">自己</span>' : ''}
                  <div class="field-hint" style="margin-top:2px;">${escapeHtml(dishListStr || '無項目明細')}</div>
                  <div class="person-nutri-line">
                    <span class="meta-pill kcal num">🔥 約 ${pNutri.kcal} kcal</span>
                    <span class="meta-pill protein num">💪 蛋白質 ${pNutri.protein} g</span>
                  </div>
                </div>
                <strong class="num" style="font-size:14px; color:var(--brand-primary); flex-shrink:0;">${formatMoney(sp.finalAmount)}</strong>
              </div>
            `;
          })
          .join('');

        const allItemsRows = (bill.items || [])
          .map((it) => {
            const dinersStr = Array.isArray(it.diners) && it.diners.length > 0 ? it.diners.join('、') : '未分配';
            const est = estimateDishNutrition(it.name);
            const qty = Math.max(1, Number(it.qty) || 1);
            return `
              <div class="timeline-item-row">
                <div>
                  <strong>${escapeHtml(it.name || '食物')}</strong>${qty > 1 ? ` ×${qty}` : ''}
                  <div class="field-hint">食客：${escapeHtml(dinersStr)} · 整碟約 ${Math.round(est.kcal * qty)} kcal / 蛋白 ${round2(est.protein * qty)}g</div>
                </div>
                <strong class="num">${formatMoney(it.lineTotal ?? qty * (it.unitPrice || 0))}</strong>
              </div>
            `;
          })
          .join('');

        const ratersBreakdownHtml = entry.ratingCount > 0
          ? `<div class="raters-breakdown-box">
              ${entry.ratingEntries.map((rt) => `<span class="rater-chip">${escapeHtml(rt.rater)} ${rt.rating}★${rt.comment ? ` · ${escapeHtml(rt.comment)}` : ''}</span>`).join('')}
            </div>`
          : '';

        return `
          <article class="timeline-card">
            <div class="timeline-head" data-action="toggle-report-bill" data-bill-id="${escapeHtml(bill.id)}">
              <div class="timeline-top">
                <div>
                  <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    <strong style="font-size:15px;">${escapeHtml(entry.restaurantName)}</strong>
                    ${entry.district ? `<span class="district-pill">📍 ${escapeHtml(entry.district)}</span>` : ''}
                    ${entry.rating > 0 ? `<span class="rating-pill">★ ${entry.rating}${entry.ratingCount > 1 ? ` (${entry.ratingCount}人)` : ''}</span>` : ''}
                    ${renderEpayBadge(entry.epay)}
                    <a class="openrice-link" href="${escapeHtml(entry.openRiceUrl)}" target="_blank" rel="noopener noreferrer" data-stop-expand="1">OpenRice ↗</a>
                  </div>
                  <div class="field-hint" style="margin-top:2px;">
                    📅 ${escapeHtml(entry.date)} · ${entry.companions.length > 0 ? `同枱：${escapeHtml(entry.companions.join('、'))}` : '個人用餐'}
                  </div>
                </div>
                <div style="text-align:right; flex-shrink:0;">
                  <strong class="num" style="font-size:16px; color:var(--brand-primary);">${formatMoney(entry.mySpend)}</strong>
                  <div class="field-hint num">全單 ${formatMoney(entry.totalAmount)}</div>
                </div>
              </div>

              <div class="timeline-my-dishes">
                <strong>我食咗：</strong>${escapeHtml(myDishesText)}
              </div>

              <div class="timeline-meta-chips">
                <span class="meta-pill kcal num">🔥 我約 ${entry.myKcal} kcal</span>
                <span class="meta-pill protein num">💪 我蛋白質 ${entry.myProtein} g</span>
                <span class="meta-pill" style="margin-left:auto;">${isOpen ? '收起明細 ▴' : '睇每人營養與全單 ▾'}</span>
              </div>
            </div>

            <div class="timeline-body ${isOpen ? 'open' : ''}">
              ${entry.cleanNotes ? `<div class="field-hint">備註：${escapeHtml(entry.cleanNotes)}</div>` : ''}
              ${ratersBreakdownHtml}
              ${
                perPersonRows
                  ? `<div>
                      <div style="font-size:12px; font-weight:800; color:var(--ink-secondary); margin-bottom:6px;">👥 今餐每人花費及營養統計（按各人所點份量計算）</div>
                      <div class="per-person-box">${perPersonRows}</div>
                    </div>`
                  : ''
              }
              <div>
                <div style="font-size:12px; font-weight:800; color:var(--ink-secondary); margin-bottom:4px;">🍽️ 全單食物明細</div>
                ${allItemsRows || '<div class="field-hint">無項目明細</div>'}
              </div>
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding-top:8px; border-top:1px dashed var(--border-subtle); font-size:12.5px; color:var(--ink-secondary);">
                <span class="num">小計 ${formatMoney(bill.subtotal)} · 加一(${bill.serviceChargeRate || 0}%) +${formatMoney(bill.serviceChargeAmount)} · 折扣 -${formatMoney(bill.discountAmount)}</span>
                ${
                  bill.receiptUrl
                    ? `<a class="receipt-link" href="${escapeHtml(bill.receiptUrl)}" target="_blank" rel="noopener noreferrer">🧾 查看 Google Drive 原單 ↗</a>`
                    : ''
                }
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function buildDiningReportText(r) {
    const scopeLabel = r.scope === 'mine' ? '只計我有份食' : '全部已墊支賬單';
    const lines = [
      `📊 飯腳數簿・食飯統計報告`,
      `📅 時段：${r.startDate} 至 ${r.endDate}（${scopeLabel}）`,
      ``,
      `【時段總覽】`,
      `• 總餐數：${r.mealCount} 餐（橫跨 ${r.uniqueRestaurantCount} 間餐廳）`,
      `• 我個人實際花費：${formatMoney(r.myTotalSpend)}（平均 ${formatMoney(r.avgMySpend)} / 餐）`,
      `• 全單墊支總額：${formatMoney(r.totalUpfront)}（代墊同事 ${formatMoney(r.colleaguesUpfront)}）`,
      `• 個人估算卡路里：共 ${r.totalKcal.toLocaleString()} kcal（平均 ${r.avgKcal} kcal/餐，佔${r.rda.label}每日建議 ${r.avgKcalPct}%）`,
      `• 個人估算蛋白質：共 ${r.totalProtein} g（平均 ${r.avgProtein} g/餐，佔${r.rda.label}每日建議 ${r.avgProteinPct}%）`,
      ``
    ];

    if (r.topRestaurants.length > 0) {
      lines.push(`【常去餐廳排行】`);
      r.topRestaurants.forEach((rest, idx) => {
        const distTag = rest.district ? ` [${rest.district}]` : '';
        const starTag = rest.avgRating > 0 ? ` ★${rest.avgRating}` : '';
        const epayTag = rest.epay ? ` [${formatEpayLabel(rest.epay)}]` : '';
        lines.push(`${idx + 1}. ${rest.restaurantName}${distTag}${starTag}${epayTag} — ${rest.visits} 次｜我花費 ${formatMoney(rest.mySpend)}（全單 ${formatMoney(rest.totalSpend)}）`);
      });
      lines.push(``);
    }

    if (r.entries.length > 0) {
      lines.push(`【食飯足跡明細】`);
      r.entries.forEach((e) => {
        const distTag = e.district ? ` [${e.district}]` : '';
        const starTag = e.rating ? ` ★${e.rating}` : '';
        const epayTag = e.epay ? ` [${formatEpayLabel(e.epay)}]` : '';
        const comp = e.companions.length > 0 ? `同枱：${e.companions.join('、')}` : '自己食';
        const dishes = e.myItems.length > 0
          ? e.myItems.map((it) => `${it.name}${it.shareCount > 1 ? `(${it.shareCount}人Share)` : ''}`).join('、')
          : '無個人項目';
        lines.push(`• ${e.date}｜${e.restaurantName}${distTag}${starTag}${epayTag}（${comp}）`);
        lines.push(`  我食咗：${dishes}`);
        lines.push(`  個人花費：${formatMoney(e.mySpend)}（全單 ${formatMoney(e.totalAmount)}）｜約 ${e.myKcal} kcal / 蛋白質 ${e.myProtein}g`);
      });
    }

    return lines.join('\n');
  }

  function exportDiningReportCsv(r) {
    if (r.entries.length === 0) {
      showToast('此篩選時段內冇紀錄可匯出');
      return;
    }

    const csvEscape = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const headers = [
      '日期',
      '餐廳名稱',
      '地區',
      '評分(1-5星)',
      '可否電子支付',
      '同枱同事',
      '我點的食物',
      '全單金額(HKD)',
      '個人實際花費(HKD)',
      '個人估算卡路里(kcal)',
      '個人估算蛋白質(g)',
      '備註',
      'OpenRice連結',
      'GoogleDrive單據連結'
    ];

    const rows = r.entries.map((e) => {
      const dishes = e.myItems
        .map((it) => `${it.name}${it.shareCount > 1 ? ` (${it.shareCount}人Share)` : ''} $${it.myCost}`)
        .join(' ; ');
      return [
        e.date,
        e.restaurantName,
        e.district || '',
        e.rating || '',
        formatEpayLabel(e.epay),
        e.companions.join('、'),
        dishes,
        e.totalAmount,
        e.mySpend,
        e.myKcal,
        e.myProtein,
        e.cleanNotes || '',
        e.openRiceUrl,
        e.bill.receiptUrl || ''
      ].map(csvEscape).join(',');
    });

    const csvContent = '\uFEFF' + [headers.map(csvEscape).join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `飯腳數簿_食飯報告_${r.startDate}_至_${r.endDate}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`已匯出 CSV 報告（共 ${r.entries.length} 餐）！`);
  }

  function renderAiProviderFields(provider, currentModel) {
    const prov = provider || 'openrouter';
    const customWrap = document.getElementById('custom-endpoint-field');
    const keyLabel = document.getElementById('label-ai-key');
    const keyInput = document.getElementById('setting-ai-key');
    const keyHint = document.getElementById('hint-ai-key');
    const presetSelect = document.getElementById('setting-ai-model-preset');
    const modelInput = document.getElementById('setting-ai-model');

    customWrap.style.display = prov === 'custom' ? 'flex' : 'none';

    if (prov === 'openrouter') {
      keyLabel.textContent = 'OpenRouter API Key';
      keyInput.placeholder = 'sk-or-v1-...（去 openrouter.ai/keys 免費建立）';
      keyHint.innerHTML = 'API Key 只會儲存喺你嘅瀏覽器本機（localStorage），唔會寫入公開程式碼。可前往 <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer" style="color:var(--brand-primary); font-weight:700;">openrouter.ai/keys</a> 免費註冊並建立 Key（香港免 VPN 直連）。';
    } else if (prov === 'gemini') {
      keyLabel.textContent = 'Google Gemini API Key';
      keyInput.placeholder = 'AIzaSy...（需位於支援地區）';
      keyHint.textContent = 'API Key 只會儲存喺瀏覽器本機（localStorage）；若於受限地區，請轉用 OpenRouter。';
    } else {
      keyLabel.textContent = '自訂供應商 API Key';
      keyInput.placeholder = '輸入該平台嘅 Bearer API Key';
      keyHint.textContent = '支援任何相容 OpenAI Chat Completions 視覺格式嘅供應商（例如智譜 AI、阿里雲通義千問、OpenAI）。';
    }

    const presets = AI_MODEL_PRESETS[prov] || AI_MODEL_PRESETS.openrouter;
    presetSelect.innerHTML =
      presets.map((p) => `<option value="${escapeHtml(p.value)}">${escapeHtml(p.label)}</option>`).join('') +
      '<option value="__custom__">自訂其他模型 ID（於下方手動輸入）</option>';

    const effectiveModel = currentModel || presets[0].value;
    const matched = presets.some((p) => p.value === effectiveModel);
    presetSelect.value = matched ? effectiveModel : '__custom__';
    modelInput.value = effectiveModel;
  }

  function renderAccountChrome() {
    const user = state.currentUser;
    const desktopBadge = document.getElementById('desktop-account-badge');
    const mobileSub = document.getElementById('mobile-account-sub');
    if (user && user.username) {
      const label = user.displayName || user.username;
      const roleIcon = user.role === 'admin' ? '👑' : '👤';
      if (desktopBadge) {
        desktopBadge.innerHTML = `<span>${roleIcon} ${escapeHtml(label)}</span><span class="account-role-pill ${user.role === 'admin' ? '' : 'role-user'}">${user.role === 'admin' ? '管理員' : escapeHtml(user.username)}</span>`;
      }
      if (mobileSub) {
        mobileSub.textContent = `${roleIcon} ${label}（${user.username}）`;
      }
    } else {
      if (desktopBadge) desktopBadge.innerHTML = '<span>👤 未登入</span>';
      if (mobileSub) mobileSub.textContent = '同事食飯分賬・追數';
    }
  }

  function renderAdminUsersList() {
    const listEl = document.getElementById('admin-users-list');
    if (!listEl) return;
    if (!state.adminUsersLoaded) {
      listEl.innerHTML = '<div class="field-hint">正在載入帳號列表…</div>';
      return;
    }
    if (!Array.isArray(state.adminUsers) || state.adminUsers.length === 0) {
      listEl.innerHTML = '<div class="field-hint">暫無帳號紀錄。</div>';
      return;
    }

    const me = state.currentUser?.username || '';
    listEl.innerHTML = state.adminUsers
      .map((u) => {
        const isSelf = u.username === me;
        const roleBadge = u.role === 'admin'
          ? '<span class="account-role-pill">管理員</span>'
          : '<span class="account-role-pill role-user">一般用戶</span>';
        const statusBadge = u.active
          ? '<span class="status-pill-active">啟用中</span>'
          : '<span class="status-pill-disabled">已停用</span>';
        const toggleBtn = isSelf
          ? ''
          : `<button class="btn btn-sm ${u.active ? 'btn-danger-ghost' : 'btn-outline'}" type="button" data-admin-action="toggle-active" data-username="${escapeHtml(u.username)}" data-active="${u.active ? '1' : '0'}">${u.active ? '停用' : '啟用'}</button>`;

        return `
          <div class="admin-user-row ${u.active ? '' : 'is-disabled'}">
            <div class="admin-user-info">
              <div class="admin-user-title">
                <span>${escapeHtml(u.displayName || u.username)}</span>
                <code style="font-size:12px; color:var(--ink-secondary);">${escapeHtml(u.username)}</code>
                ${roleBadge}
                ${statusBadge}
                ${isSelf ? '<span class="field-hint">(目前登入)</span>' : ''}
              </div>
              <div class="admin-user-meta">已記錄 ${Number(u.billCount || 0)} 張賬單</div>
            </div>
            <div class="admin-user-actions">
              <button class="btn btn-sm btn-secondary" type="button" data-admin-action="reset-pass" data-username="${escapeHtml(u.username)}">重設密碼</button>
              ${toggleBtn}
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function loadAdminUsers(silent = true) {
    if (!state.currentUser || state.currentUser.role !== 'admin' || !isCloudConfigured()) return;
    try {
      const res = await gasPost('adminListUsers');
      state.adminUsers = Array.isArray(res.data?.users) ? res.data.users : [];
      state.adminUsersLoaded = true;
      renderAdminUsersList();
      if (!silent) showToast(`已載入 ${state.adminUsers.length} 個帳號`);
    } catch (err) {
      state.adminUsersLoaded = true;
      const listEl = document.getElementById('admin-users-list');
      if (listEl) listEl.innerHTML = `<div class="field-hint" style="color:var(--danger);">無法載入帳號列表：${escapeHtml(err.message)}</div>`;
      if (!silent) showToast(`載入帳號列表失敗：${err.message}`, 3600);
    }
  }

  async function handleChangePassword() {
    const curr = document.getElementById('setting-curr-pass').value;
    const next = document.getElementById('setting-new-pass').value;
    const confirm = document.getElementById('setting-confirm-pass').value;

    if (!curr || !next) {
      showToast('請輸入目前密碼同新密碼');
      return;
    }
    if (next.length < 6) {
      showToast('新密碼至少需要 6 個字元');
      return;
    }
    if (next !== confirm) {
      showToast('兩次輸入嘅新密碼唔一致');
      return;
    }

    const btn = document.getElementById('btn-change-password');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '更新中…';
    try {
      const res = await gasPost('changePassword', { currentPassword: curr, newPassword: next });
      if (res.data?.sessionToken) {
        state.settings.sessionToken = res.data.sessionToken;
        saveSettingsLocal();
      }
      document.getElementById('setting-curr-pass').value = '';
      document.getElementById('setting-new-pass').value = '';
      document.getElementById('setting-confirm-pass').value = '';
      showToast('密碼已成功更新！');
    } catch (err) {
      showToast(`更新密碼失敗：${err.message}`, 4000);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  }

  async function handleSaveAccountEmail() {
    if (!isCloudConfigured()) {
      showToast('請先連接雲端後端先可以儲存重設電郵');
      return;
    }
    const emailEl = document.getElementById('setting-account-email');
    const email = (emailEl?.value || '').trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showToast('請輸入有效嘅電郵地址（例如 name@gmail.com）');
      return;
    }
    const btn = document.getElementById('btn-save-account-email');
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '儲存中…';
    }
    try {
      const res = await gasPost('saveAccountRecovery', { email });
      if (res.data && res.data.user) {
        state.currentUser = res.data.user;
        saveSettingsLocal();
      }
      renderSettings();
      showToast(email ? `✅ 已綁定重設密碼電郵：${email}` : '已清除綁定電郵');
    } catch (err) {
      showToast(`儲存失敗：${err.message}`, 4000);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  }

  async function handleGenerateRecoveryCode() {
    if (!isCloudConfigured()) {
      showToast('請先連接雲端後端先可以產生個人復原碼');
      return;
    }
    if (state.currentUser?.hasRecoveryCode) {
      const ok = window.confirm('你已經有一組個人復原碼。重新產生會令舊復原碼即時失效，確定要產生新嘅嗎？');
      if (!ok) return;
    }
    const btn = document.getElementById('btn-generate-recovery-code');
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '產生中…';
    }
    try {
      const res = await gasPost('saveAccountRecovery', { generateRecoveryCode: true });
      if (res.data && res.data.user) {
        state.currentUser = res.data.user;
        saveSettingsLocal();
      }
      const code = res.data && res.data.recoveryCode ? String(res.data.recoveryCode) : '';
      renderSettings();
      const box = document.getElementById('recovery-code-display');
      const valEl = document.getElementById('recovery-code-value');
      if (box && valEl && code) {
        valEl.textContent = code;
        box.style.display = 'block';
      }
      showToast('🔑 已產生全新個人復原碼！請即刻複製並妥善保存', 4200);
    } catch (err) {
      showToast(`產生復原碼失敗：${err.message}`, 4000);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  }

  async function handleAdminCreateUser() {
    const username = document.getElementById('admin-new-username').value.trim().toLowerCase();
    const displayName = document.getElementById('admin-new-displayname').value.trim();
    const email = (document.getElementById('admin-new-email')?.value || '').trim().toLowerCase();
    const password = document.getElementById('admin-new-password').value;
    const role = document.getElementById('admin-new-role').value;

    if (!/^[a-z0-9_.-]{2,30}$/.test(username)) {
      showToast('帳號名稱須為 2–30 位英文小寫、數字或符號 (._-)');
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showToast('重設電郵格式不正確');
      return;
    }
    if (password.length < 6) {
      showToast('初始密碼至少需要 6 個字元');
      return;
    }

    const btn = document.getElementById('btn-admin-create-user');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '建立中…';
    try {
      await gasPost('adminCreateUser', {
        username,
        displayName: displayName || username,
        email,
        password,
        role
      });
      document.getElementById('admin-new-username').value = '';
      document.getElementById('admin-new-displayname').value = '';
      const emailEl = document.getElementById('admin-new-email');
      if (emailEl) emailEl.value = '';
      document.getElementById('admin-new-password').value = '';
      document.getElementById('admin-new-role').value = 'user';
      showToast(`已成功建立帳號「${username}」！`);
      await loadAdminUsers(true);
    } catch (err) {
      showToast(`建立帳號失敗：${err.message}`, 4000);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  }

  async function handleAdminUserAction(action, username, currentActive) {
    if (!username) return;
    if (action === 'reset-pass') {
      const nextPass = window.prompt(`為帳號「${username}」設定新密碼（至少 6 位，設定後對方需重新登入）：`);
      if (nextPass === null) return;
      if (nextPass.length < 6) {
        showToast('新密碼至少需要 6 個字元');
        return;
      }
      try {
        await gasPost('adminUpdateUser', { username, newPassword: nextPass });
        showToast(`已重設「${username}」嘅密碼！`);
      } catch (err) {
        showToast(`重設失敗：${err.message}`, 4000);
      }
      return;
    }

    if (action === 'toggle-active') {
      const nextActive = !currentActive;
      const ok = window.confirm(`確定要${nextActive ? '重新啟用' : '停用'}帳號「${username}」？`);
      if (!ok) return;
      try {
        await gasPost('adminUpdateUser', { username, active: nextActive });
        showToast(`已${nextActive ? '啟用' : '停用'}帳號「${username}」`);
        await loadAdminUsers(true);
      } catch (err) {
        showToast(`更新失敗：${err.message}`, 4000);
      }
    }
  }

  function syncFpsSettingsVisibility() {
    const typeEl = document.getElementById('setting-fps-type');
    const valWrap = document.getElementById('setting-fps-value-wrap');
    const valLabel = document.getElementById('label-fps-value');
    const valInput = document.getElementById('setting-fps-value');
    const bankWrap = document.getElementById('setting-fps-bank-wrap');
    if (!typeEl) return;
    const t = typeEl.value;
    if (valWrap) valWrap.style.display = t ? '' : 'none';
    if (bankWrap) bankWrap.style.display = (t === 'mobile' || t === 'email') ? '' : 'none';
    if (valLabel && valInput) {
      if (t === 'fps_id') {
        valLabel.textContent = 'FPS 識別碼（7–9 位數字）';
        valInput.placeholder = '例如：100123456';
      } else if (t === 'mobile') {
        valLabel.textContent = '已登記 FPS 嘅香港手機號碼';
        valInput.placeholder = '例如：91234567';
      } else if (t === 'email') {
        valLabel.textContent = '已登記 FPS 嘅電郵地址';
        valInput.placeholder = '例如：yourname@gmail.com';
      }
    }
  }

  function renderSettings() {
    document.getElementById('setting-gas-url').value = state.settings.gasUrl;
    document.getElementById('setting-ai-provider').value = state.settings.aiProvider || 'openrouter';
    document.getElementById('setting-ai-endpoint').value = state.settings.aiCustomEndpoint || '';
    document.getElementById('setting-ai-key').value = state.settings.aiApiKey || '';
    renderAiProviderFields(state.settings.aiProvider || 'openrouter', state.settings.aiModel);
    document.getElementById('setting-my-name').value = state.settings.myName;
    document.getElementById('setting-gender').value = state.settings.gender || 'male';
    document.getElementById('setting-payment-note').value = state.settings.paymentNote;

    const paymeEl = document.getElementById('setting-payme-link');
    const fpsTypeEl = document.getElementById('setting-fps-type');
    const fpsValEl = document.getElementById('setting-fps-value');
    const fpsBankEl = document.getElementById('setting-fps-bank');
    const fpsNameEl = document.getElementById('setting-fps-name');
    const incPayEl = document.getElementById('setting-include-pay-link');
    if (paymeEl) paymeEl.value = state.settings.paymeLink || '';
    if (fpsTypeEl) fpsTypeEl.value = state.settings.fpsType || '';
    if (fpsValEl) fpsValEl.value = state.settings.fpsValue || '';
    if (fpsBankEl) fpsBankEl.value = state.settings.fpsBankCode || '';
    if (fpsNameEl) fpsNameEl.value = state.settings.fpsPayeeName || '';
    if (incPayEl) incPayEl.checked = state.settings.includePayLink !== false;
    syncFpsSettingsVisibility();

    const user = state.currentUser;
    const nameEl = document.getElementById('setting-account-name');
    const roleEl = document.getElementById('setting-account-role');
    const unameEl = document.getElementById('setting-account-username');
    if (nameEl && roleEl && unameEl) {
      if (user && user.username) {
        nameEl.textContent = user.displayName || user.username;
        roleEl.textContent = user.role === 'admin' ? '管理員' : '一般用戶';
        roleEl.className = `account-role-pill ${user.role === 'admin' ? '' : 'role-user'}`;
        unameEl.textContent = `帳號：${user.username}（此帳號嘅賬單、追數同報告完全獨立）`;
      } else {
        nameEl.textContent = '未登入';
        roleEl.textContent = '訪客';
        roleEl.className = 'account-role-pill role-user';
        unameEl.textContent = '帳號：—';
      }
    }

    const recEmailEl = document.getElementById('setting-account-email');
    if (recEmailEl && user) {
      recEmailEl.value = user.email || '';
    }
    const recStatusEl = document.getElementById('recovery-code-status');
    if (recStatusEl) {
      if (user && user.hasRecoveryCode) {
        recStatusEl.className = 'status-box ok';
        recStatusEl.textContent = '✅ 已啟用個人復原碼（忘記密碼時可於登入頁直接重設）';
      } else {
        recStatusEl.className = 'status-box warn';
        recStatusEl.textContent = '尚未產生個人復原碼（建議產生並記低作雙重後備）';
      }
    }

    const isAdmin = Boolean(user && user.role === 'admin');
    const adminCard = document.getElementById('admin-users-card');
    if (adminCard) {
      adminCard.style.display = isAdmin ? 'block' : 'none';
      if (isAdmin) {
        renderAdminUsersList();
      }
    }

    const backupCard = document.getElementById('admin-backup-card');
    if (backupCard) {
      backupCard.style.display = isAdmin ? 'block' : 'none';
      if (isAdmin) {
        renderAdminBackupPanel();
      }
    }

    const auditCard = document.getElementById('admin-audit-card');
    if (auditCard) {
      auditCard.style.display = isAdmin ? 'block' : 'none';
      if (isAdmin) {
        renderAdminAuditLogs();
      }
    }

    const sharedAiCard = document.getElementById('admin-shared-ai-card');
    if (sharedAiCard) {
      sharedAiCard.style.display = isAdmin ? 'block' : 'none';
      if (isAdmin) {
        renderAdminSharedAiPanel();
      }
    }

    const sharedBadge = document.getElementById('shared-ai-badge');
    if (sharedBadge) {
      sharedBadge.style.display = state.sharedAiEnabled ? 'block' : 'none';
    }

    const statusBox = document.getElementById('cloud-status-box');
    if (isCloudConfigured()) {
      statusBox.className = 'status-box ok';
      statusBox.textContent = `已登入帳號「${user?.username || '—'}」並連接雲端後端，所有記賬、收款狀態及單據相片會自動同步至你專屬嘅獨立空間。`;
    } else {
      statusBox.className = 'status-box warn';
      statusBox.textContent = '尚未登入或未設定 Web App URL，請先登入以跨裝置同步。';
    }

    const listEl = document.getElementById('settings-colleagues-list');
    if (state.colleagues.length === 0) {
      listEl.innerHTML = '<span class="field-hint">仲未有常用同事，喺上面輸入名字新增。</span>';
    } else {
      listEl.innerHTML = state.colleagues
        .map(
          (name) => `
          <span class="colleague-tag">
            <span>${escapeHtml(name)}</span>
            <button type="button" data-action="remove-colleague" data-name="${escapeHtml(name)}" aria-label="移除 ${escapeHtml(name)}">✕</button>
          </span>
        `
        )
        .join('');
    }
  }

  function formatAuditTimestamp(isoStr) {
    if (!isoStr) return '—';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr).slice(0, 19);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function formatBytesSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function triggerJsonDownload(obj, fileName) {
    const jsonStr = JSON.stringify(obj, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function syncBackupWeekdayVisibility() {
    const freqEl = document.getElementById('backup-frequency');
    const wrap = document.getElementById('backup-weekday-wrap');
    if (freqEl && wrap) {
      wrap.style.display = freqEl.value === 'weekly' ? '' : 'none';
    }
  }

  function renderAdminBackupPanel() {
    const statusBox = document.getElementById('backup-status-box');
    const listEl = document.getElementById('admin-backup-list');
    if (!statusBox || !listEl) return;

    if (!state.adminBackupLoaded) {
      statusBox.className = 'status-box warn';
      statusBox.textContent = '正在讀取 Google Drive 備份狀態與排程設定…';
      listEl.innerHTML = '<div class="field-hint">正在載入 Google Drive 備份清單…</div>';
      return;
    }

    const st = state.adminBackupStatus;
    if (!st || st._error) {
      statusBox.className = 'status-box warn';
      statusBox.textContent = `無法讀取備份狀態：${st?._error || '未知錯誤'}（請確認已部署包含完整備份功能嘅新版 Code.gs）`;
      listEl.innerHTML = '<div class="field-hint">尚未連接支援完整備份嘅後端版本。</div>';
      return;
    }

    const cfg = st.config || {};
    const folder = st.folder;

    const folderInput = document.getElementById('backup-folder-id');
    const autoCheck = document.getElementById('backup-auto-enabled');
    const freqSel = document.getElementById('backup-frequency');
    const weekdaySel = document.getElementById('backup-weekday');
    const hourSel = document.getElementById('backup-hour');
    const retentionSel = document.getElementById('backup-retention');
    const sheetCheck = document.getElementById('backup-include-sheet');

    if (folderInput && document.activeElement !== folderInput) folderInput.value = cfg.folderId || '';
    if (autoCheck) autoCheck.checked = Boolean(cfg.autoEnabled);
    if (freqSel) freqSel.value = cfg.frequency === 'weekly' ? 'weekly' : 'daily';
    if (weekdaySel) weekdaySel.value = cfg.weekday || 'SUNDAY';
    if (hourSel) hourSel.value = String(Number.isFinite(Number(cfg.hour)) ? Number(cfg.hour) : 3);
    if (retentionSel) retentionSel.value = String(Number.isFinite(Number(cfg.retention)) ? Number(cfg.retention) : 14);
    if (sheetCheck) sheetCheck.checked = cfg.includeSheetCopy !== false;
    syncBackupWeekdayVisibility();

    const dayLabelMap = {
      MONDAY: '星期一',
      TUESDAY: '星期二',
      WEDNESDAY: '星期三',
      THURSDAY: '星期四',
      FRIDAY: '星期五',
      SATURDAY: '星期六',
      SUNDAY: '星期日'
    };
    const pad2 = (n) => String(n).padStart(2, '0');
    const schedText = cfg.autoEnabled
      ? (st.triggerActive
          ? `✅ 已啟用自動備份（${cfg.frequency === 'weekly' ? `每週${dayLabelMap[cfg.weekday] || '星期日'}` : '每日'} ${pad2(cfg.hour ?? 3)}:00）`
          : '⚠️ 已勾選自動備份，但排程觸發器未啟動（請再按「儲存備份與自動排程設定」）')
      : '⏸️ 自動排程未啟用（可於下方勾選啟用每日／每週自動備份）';

    const folderHtml = folder
      ? `目標資料夾：<a href="${escapeHtml(folder.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--brand-primary); font-weight:700;">📁 ${escapeHtml(folder.name)} ↗</a>`
      : (st.folderError ? `⚠️ ${escapeHtml(st.folderError)}` : '目標資料夾：LunchSplit_Backups（自動建立）');

    const lastText = cfg.lastAt
      ? `上次備份：${escapeHtml(formatAuditTimestamp(cfg.lastAt))}${cfg.lastSummary ? `（${escapeHtml(cfg.lastSummary)}）` : ''}${cfg.lastStatus && cfg.lastStatus !== 'OK' ? ` · 狀態：${escapeHtml(cfg.lastStatus)}` : ''}`
      : '上次備份：尚未有雲端備份紀錄';

    statusBox.className = st.folderError || (cfg.lastStatus && cfg.lastStatus.startsWith('ERR')) ? 'status-box warn' : 'status-box ok';
    statusBox.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:4px;">
        <div>${folderHtml}</div>
        <div>${escapeHtml(schedText)}</div>
        <div style="font-size:12px; opacity:0.9;">${lastText}</div>
      </div>
    `;

    const backups = Array.isArray(st.backups) ? st.backups : [];
    if (backups.length === 0) {
      listEl.innerHTML = '<div class="field-hint">Google Drive 備份資料夾暫時未有 <code>.json</code> 備份檔，按上面「立即備份到 Google Drive」即可建立第一份。</div>';
      return;
    }

    listEl.innerHTML = backups
      .map((b) => {
        const badge = b.isPreRestore
          ? '<span class="audit-status-pill warn">還原前安全快照</span>'
          : '<span class="audit-status-pill ok">完整備份</span>';
        return `
          <div class="backup-history-item ${b.isPreRestore ? 'is-prerestore' : ''}">
            <div class="backup-history-meta">
              <div class="backup-history-name">
                ${badge}
                <span>${escapeHtml(b.name)}</span>
              </div>
              <div class="backup-history-sub">
                ${escapeHtml(formatAuditTimestamp(b.updatedAt))} · ${escapeHtml(formatBytesSize(b.sizeBytes))}
              </div>
            </div>
            <div class="backup-history-actions">
              <a class="btn btn-sm btn-secondary" href="${escapeHtml(b.url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">開啟 ↗</a>
              <button class="btn btn-sm btn-outline" type="button" data-backup-restore-id="${escapeHtml(b.fileId)}" data-backup-name="${escapeHtml(b.name)}">🔄 一鍵還原</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function loadAdminBackupStatus(silent = true) {
    if (!state.currentUser || state.currentUser.role !== 'admin' || !isCloudConfigured()) return;
    try {
      const res = await gasPost('adminGetBackupStatus');
      state.adminBackupStatus = res.data || null;
      state.adminBackupLoaded = true;
      renderAdminBackupPanel();
      if (!silent) showToast('已更新 Google Drive 備份狀態與歷史清單');
    } catch (err) {
      state.adminBackupStatus = { _error: err.message };
      state.adminBackupLoaded = true;
      renderAdminBackupPanel();
      if (!silent) showToast(`讀取備份狀態失敗：${err.message}`, 4000);
    }
  }

  async function handleSaveBackupSettings() {
    if (!state.currentUser || state.currentUser.role !== 'admin' || !isCloudConfigured()) {
      showToast('只有已連接雲端嘅管理員可以設定自動備份');
      return;
    }
    const btn = document.getElementById('btn-save-backup-settings');
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '儲存並設定排程中…';
    }
    try {
      const res = await gasPost('adminSaveBackupSettings', {
        folderId: document.getElementById('backup-folder-id')?.value.trim() || '',
        autoEnabled: Boolean(document.getElementById('backup-auto-enabled')?.checked),
        frequency: document.getElementById('backup-frequency')?.value || 'daily',
        weekday: document.getElementById('backup-weekday')?.value || 'SUNDAY',
        hour: Number(document.getElementById('backup-hour')?.value ?? 3),
        retention: Number(document.getElementById('backup-retention')?.value ?? 14),
        includeSheetCopy: Boolean(document.getElementById('backup-include-sheet')?.checked)
      });
      await loadAdminBackupStatus(true);
      if (res.data?.triggerWarning) {
        showToast(res.data.triggerWarning, 6000);
      } else {
        showToast('已儲存 Google Drive 備份與自動排程設定！', 3500);
      }
    } catch (err) {
      showToast(`儲存備份設定失敗：${err.message}`, 4500);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  async function handleRunDriveBackupNow() {
    if (!state.currentUser || state.currentUser.role !== 'admin' || !isCloudConfigured()) {
      showToast('只有已連接雲端嘅管理員可以執行 Google Drive 完整備份');
      return;
    }
    const btn = document.getElementById('btn-backup-drive-now');
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在備份到 Google Drive…';
    }
    try {
      const folderInputVal = document.getElementById('backup-folder-id')?.value.trim() || '';
      const payload = folderInputVal ? { folderId: folderInputVal } : {};
      const res = await gasPost('adminRunBackup', payload);
      const d = res.data || {};
      showToast(`✅ 雲端備份完成：${d.fileName || '已建立'}（${d.summary || ''}）`, 5000);
      await loadAdminBackupStatus(true);
      if (state.adminAuditLogsLoaded) loadAdminAuditLogs(true);
    } catch (err) {
      showToast(`Google Drive 備份失敗：${err.message}`, 4500);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  async function handleDownloadFullBackupLocal() {
    if (!state.currentUser || state.currentUser.role !== 'admin' || !isCloudConfigured()) {
      showToast('請先以管理員帳號連接雲端後端');
      return;
    }
    const btn = document.getElementById('btn-backup-download-local');
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在打包完整備份…';
    }
    try {
      const res = await gasPost('adminExportBackupJson');
      const fileName = res.data?.fileName || `LunchSplit_Backup_${getTodayString().replace(/-/g, '')}.json`;
      const backupObj = res.data?.backup;
      if (!backupObj) throw new Error('後端未回傳備份內容');
      triggerJsonDownload(backupObj, fileName);
      showToast(`📥 已下載完整系統備份：${fileName}`, 4000);
    } catch (err) {
      showToast(`下載完整備份失敗：${err.message}`, 4500);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  async function handleRestoreFromDriveFile(fileId, fileName) {
    if (!fileId) return;
    const confirmed = window.confirm(
      `確定要從 Google Drive 備份檔「${fileName}」執行一鍵還原？\n\n` +
      `• 系統會覆寫整個 Google Sheet（所有帳號、賬單、分賬、同事、評分及稽核日誌）。\n` +
      `• 還原前會自動先喺 Google Drive 建立一份 PreRestore 安全快照，隨時可以反悔還原返去。`
    );
    if (!confirmed) return;

    setSyncIndicator('syncing', '正在還原…');
    try {
      const res = await gasPost('adminRestoreFromDrive', { fileId });
      const d = res.data || {};
      showToast(`🔄 一鍵還原成功！${d.summary || ''}`, 5000);
      await syncPullFromCloud(true);
      await loadAdminBackupStatus(true);
      if (state.adminUsersLoaded) loadAdminUsers(true);
      if (state.adminAuditLogsLoaded) loadAdminAuditLogs(true);
    } catch (err) {
      setSyncIndicator('err', '還原失敗');
      showToast(`一鍵還原失敗：${err.message}`, 5000);
    }
  }

  async function handleUploadRestoreJsonFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed.format !== 'LunchSplitFullBackup' || !parsed.sheets) {
        showToast('此檔案唔係「完整系統備份檔」（LunchSplitFullBackup）。如果你係個人本機備份，請用下方「個人本機備份與還原」匯入。', 5500);
        return;
      }
      const c = parsed.counts || {};
      const exportedLabel = formatAuditTimestamp(parsed.exportedAt);
      const confirmed = window.confirm(
        `確定要上傳並還原呢份完整備份？\n\n` +
        `檔案：${file.name}\n` +
        `備份時間：${exportedLabel}\n` +
        `內容：賬單 ${c.Bills ?? '?'} 筆 · 明細 ${c.Items ?? '?'} · 分賬 ${c.Splits ?? '?'} · 同事 ${c.Colleagues ?? '?'} · 帳號 ${c.Users ?? '?'}\n\n` +
        `還原前系統會自動喺 Google Drive 先建立一份 PreRestore 安全快照。`
      );
      if (!confirmed) return;

      setSyncIndicator('syncing', '正在上傳還原…');
      const res = await gasPost('adminRestoreFromJson', {
        fileName: file.name,
        backup: parsed
      });
      const d = res.data || {};
      showToast(`🔄 本機備份一鍵還原成功！${d.summary || ''}`, 5000);
      await syncPullFromCloud(true);
      await loadAdminBackupStatus(true);
      if (state.adminUsersLoaded) loadAdminUsers(true);
      if (state.adminAuditLogsLoaded) loadAdminAuditLogs(true);
    } catch (err) {
      setSyncIndicator('err', '還原失敗');
      showToast(`上傳還原失敗：${err.message}`, 5000);
    }
  }

  function handlePersonalBackupExport() {
    const uname = state.currentUser?.username || 'local';
    const payload = {
      format: 'LunchSplitPersonalBackup',
      version: '1.0',
      exportedAt: new Date().toISOString(),
      username: uname,
      profile: {
        myName: state.settings.myName || '我',
        gender: state.settings.gender || 'male',
        paymentNote: state.settings.paymentNote || '',
        paymeLink: state.settings.paymeLink || '',
        fpsType: state.settings.fpsType || '',
        fpsValue: state.settings.fpsValue || '',
        fpsBankCode: state.settings.fpsBankCode || '',
        fpsPayeeName: state.settings.fpsPayeeName || '',
        includePayLink: state.settings.includePayLink !== false
      },
      colleagues: Array.isArray(state.colleagues) ? state.colleagues : [],
      bills: Array.isArray(state.bills) ? state.bills : []
    };
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const fileName = `LunchSplit_Personal_${uname}_${stamp}.json`;
    triggerJsonDownload(payload, fileName);
    showToast(`📥 已下載個人備份：${fileName}（共 ${payload.bills.length} 筆賬單）`, 4000);
  }

  async function handlePersonalBackupImport(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed.format === 'LunchSplitFullBackup') {
        showToast('呢個係管理員「完整系統備份檔」，請喺上方管理員備份區按「上傳備份檔一鍵還原」。', 5000);
        return;
      }
      if (parsed.format !== 'LunchSplitPersonalBackup' || !Array.isArray(parsed.bills)) {
        showToast('備份檔格式無效，請揀選由本 App 匯出嘅個人備份 .json 檔。', 4500);
        return;
      }

      const ok = window.confirm(
        `確定匯入呢份個人備份？\n\n` +
        `檔案：${file.name}\n` +
        `備份時間：${formatAuditTimestamp(parsed.exportedAt)}\n` +
        `包含：${parsed.bills.length} 筆賬單、${(parsed.colleagues || []).length} 位同事\n\n` +
        `注意：此操作會更新此裝置嘅本機快取；如要還原雲端 Google Sheets 全部資料，請使用上方管理員「一鍵還原」。`
      );
      if (!ok) return;

      state.bills = parsed.bills;
      if (Array.isArray(parsed.colleagues)) {
        state.colleagues = parsed.colleagues;
        saveColleaguesLocal();
      }
      if (parsed.profile) {
        if (parsed.profile.myName) state.settings.myName = parsed.profile.myName;
        if (parsed.profile.gender) state.settings.gender = parsed.profile.gender;
        if (typeof parsed.profile.paymentNote === 'string') state.settings.paymentNote = parsed.profile.paymentNote;
        if (typeof parsed.profile.paymeLink === 'string') state.settings.paymeLink = parsed.profile.paymeLink;
        if (typeof parsed.profile.fpsType === 'string') state.settings.fpsType = parsed.profile.fpsType;
        if (typeof parsed.profile.fpsValue === 'string') state.settings.fpsValue = parsed.profile.fpsValue;
        if (typeof parsed.profile.fpsBankCode === 'string') state.settings.fpsBankCode = parsed.profile.fpsBankCode;
        if (typeof parsed.profile.fpsPayeeName === 'string') state.settings.fpsPayeeName = parsed.profile.fpsPayeeName;
        if (typeof parsed.profile.includePayLink === 'boolean') state.settings.includePayLink = parsed.profile.includePayLink;
        saveSettingsLocal();
      }
      saveBillsLocal();
      renderAll();
      showToast(`✅ 已匯入個人本機備份（${state.bills.length} 筆賬單）！`, 4000);
    } catch (err) {
      showToast(`匯入個人備份失敗：${err.message}`, 4500);
    }
  }

  function renderAdminAuditLogs() {
    const listEl = document.getElementById('admin-audit-list');
    if (!listEl) return;
    if (!state.adminAuditLogsLoaded) {
      listEl.innerHTML = '<div class="field-hint">正在載入安全稽核日誌…</div>';
      return;
    }
    if (!Array.isArray(state.adminAuditLogs) || state.adminAuditLogs.length === 0) {
      listEl.innerHTML = '<div class="field-hint">暫無符合條件嘅稽核日誌紀錄。</div>';
      return;
    }

    const actionLabels = {
      login: '登入',
      logout: '登出',
      changePassword: '改密碼',
      adminCreateUser: '建立帳號',
      adminUpdateUser: '修改帳號',
      saveBill: '儲存賬單',
      deleteBill: '刪除賬單',
      submitPublicRatings: '公開評分',
      adminRunBackup: '手動雲端備份',
      autoBackup: '定時自動備份',
      preRestoreBackup: '還原前安全快照',
      adminExportBackup: '下載完整備份',
      adminSaveBackupSettings: '更新備份排程',
      adminRestoreBackup: '一鍵還原備份'
    };

    listEl.innerHTML = state.adminAuditLogs
      .map((log) => {
        const st = String(log.status || '').toUpperCase();
        const isOk = st === 'SUCCESS';
        const isDanger = st === 'LOCKED_OUT' || st === 'FORBIDDEN' || st === 'ACCOUNT_DISABLED';
        const pillCls = isOk ? 'ok' : (isDanger ? 'danger' : 'warn');
        const actLabel = actionLabels[log.action] || log.action || '操作';
        return `
          <div class="audit-log-item ${isOk ? '' : 'is-alert'}">
            <div class="audit-log-top">
              <div class="audit-log-left">
                <span class="audit-status-pill ${pillCls}">${escapeHtml(st || 'INFO')}</span>
                <strong>${escapeHtml(actLabel)}</strong>
                <code style="font-size:11.5px; color:var(--ink-secondary);">${escapeHtml(log.actor || '—')}</code>
              </div>
              <span class="audit-log-time">${escapeHtml(formatAuditTimestamp(log.timestamp))}</span>
            </div>
            <div class="audit-log-detail">${escapeHtml(log.detail || '—')}</div>
          </div>
        `;
      })
      .join('');
  }

  async function loadAdminAuditLogs(silent = true) {
    if (!state.currentUser || state.currentUser.role !== 'admin' || !isCloudConfigured()) return;
    const filter = document.getElementById('admin-audit-filter')?.value || 'all';
    try {
      const res = await gasPost('adminListAuditLogs', { limit: 80, filter });
      state.adminAuditLogs = Array.isArray(res.data?.logs) ? res.data.logs : [];
      state.adminAuditLogsLoaded = true;
      renderAdminAuditLogs();
      if (!silent) showToast(`已載入最新 ${state.adminAuditLogs.length} 筆稽核日誌`);
    } catch (err) {
      state.adminAuditLogsLoaded = true;
      const listEl = document.getElementById('admin-audit-list');
      if (listEl) listEl.innerHTML = `<div class="field-hint" style="color:var(--danger);">無法載入稽核日誌：${escapeHtml(err.message)}（請確認已部署新版 Code.gs）</div>`;
      if (!silent) showToast(`載入稽核日誌失敗：${err.message}`, 3600);
    }
  }

  // ==================== Admin Shared Backend AI Key ====================

  function syncAdminSharedAiEndpointVisibility() {
    const prov = document.getElementById('admin-shared-ai-provider')?.value || 'openrouter';
    const wrap = document.getElementById('admin-shared-ai-endpoint-wrap');
    if (wrap) wrap.style.display = prov === 'custom' ? 'flex' : 'none';
  }

  function renderAdminSharedAiPanel() {
    const statusBox = document.getElementById('admin-shared-ai-status');
    const provEl = document.getElementById('admin-shared-ai-provider');
    const epEl = document.getElementById('admin-shared-ai-endpoint');
    const modelEl = document.getElementById('admin-shared-ai-model');
    const limitEl = document.getElementById('admin-shared-ai-limit');
    if (!statusBox) return;

    const st = state.adminSharedAiStatus;
    if (!st) {
      statusBox.className = 'status-box';
      statusBox.textContent = '尚未讀取後端共用 AI 狀態…';
      syncAdminSharedAiEndpointVisibility();
      return;
    }

    if (provEl) provEl.value = st.provider || 'openrouter';
    if (epEl) epEl.value = st.endpoint || '';
    if (modelEl) modelEl.value = st.model || '';
    if (limitEl) limitEl.value = String(st.dailyLimit ?? 30);
    syncAdminSharedAiEndpointVisibility();

    if (st.configured) {
      statusBox.className = 'status-box ok';
      statusBox.innerHTML = `✅ <strong>已啟用團隊共用 AI（後端隱藏）</strong><br />供應商：<code>${escapeHtml(st.provider)}</code> · 模型：<code>${escapeHtml(st.model)}</code> · Key：<code>${escapeHtml(st.keyPreview || '已設定')}</code> · 每人每日上限：${st.dailyLimit === 0 ? '不限' : `${st.dailyLimit} 次`}`;
    } else {
      statusBox.className = 'status-box warn';
      statusBox.textContent = '尚未設定後端共用 API Key（貼入 Key 並按「安全存入後端」後，所有同事即可免填 Key 直接影單）。';
    }
  }

  async function loadAdminSharedAiStatus(silent = true) {
    if (!isCloudConfigured() || state.currentUser?.role !== 'admin') return;
    try {
      const res = await gasPost('adminGetSharedAiStatus');
      state.adminSharedAiStatus = res.data || null;
      state.adminSharedAiLoaded = true;
      state.sharedAiEnabled = Boolean(res.data && res.data.configured);
      renderAdminSharedAiPanel();
      const badge = document.getElementById('shared-ai-badge');
      if (badge) badge.style.display = state.sharedAiEnabled ? 'block' : 'none';
    } catch (err) {
      const statusBox = document.getElementById('admin-shared-ai-status');
      if (statusBox) {
        statusBox.className = 'status-box warn';
        statusBox.textContent = `後端尚未更新團隊共用 AI 支援（請先將最新 Code_複製用.txt 更新到 Apps Script）：${err.message}`;
      }
      if (!silent) showToast(`讀取共用 AI 設定失敗：${err.message}`, 4000);
    }
  }

  async function handleSaveAdminSharedAi(clearKey = false) {
    if (!isCloudConfigured() || state.currentUser?.role !== 'admin') return;
    if (clearKey && !window.confirm('確定要移除後端隱藏嘅團隊共用 AI Key 嗎？（移除後同事需填寫個人 Key 先可用 AI 影單）')) {
      return;
    }

    const provider = document.getElementById('admin-shared-ai-provider')?.value || 'openrouter';
    const endpoint = (document.getElementById('admin-shared-ai-endpoint')?.value || '').trim();
    const apiKey = (document.getElementById('admin-shared-ai-key')?.value || '').trim();
    const model = (document.getElementById('admin-shared-ai-model')?.value || '').trim();
    const dailyLimit = Number(document.getElementById('admin-shared-ai-limit')?.value || 30);

    if (!clearKey && provider === 'custom' && !endpoint) {
      showToast('揀自訂端點時請填寫 Endpoint URL');
      return;
    }

    const btn = document.getElementById(clearKey ? 'btn-clear-admin-shared-ai' : 'btn-save-admin-shared-ai');
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = clearKey ? '移除中…' : '存入後端中…';
    }

    try {
      const res = await gasPost('adminSaveSharedAiConfig', {
        provider,
        endpoint,
        apiKey,
        model,
        dailyLimit,
        clearKey
      });
      state.adminSharedAiStatus = res.data || null;
      state.adminSharedAiLoaded = true;
      state.sharedAiEnabled = Boolean(res.data && res.data.configured);
      const keyInput = document.getElementById('admin-shared-ai-key');
      if (keyInput) keyInput.value = '';
      renderAdminSharedAiPanel();
      const badge = document.getElementById('shared-ai-badge');
      if (badge) badge.style.display = state.sharedAiEnabled ? 'block' : 'none';
      showToast(clearKey ? '已移除後端團隊共用 AI Key' : '🔒 已安全存入 Apps Script 後台！所有同事依家免填 Key 即用');
    } catch (err) {
      showToast(`儲存失敗：${err.message}`, 4500);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  // ==================== Navigation & Modals ====================

  function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll('.view-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `view-${viewName}`);
    });
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    if (viewName === 'settings' && state.currentUser?.role === 'admin') {
      if (!state.adminUsersLoaded) loadAdminUsers(true);
      if (!state.adminBackupLoaded) loadAdminBackupStatus(true);
      if (!state.adminAuditLogsLoaded) loadAdminAuditLogs(true);
      if (!state.adminSharedAiLoaded) loadAdminSharedAiStatus(true);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  let currentWaQrContext = null;
  let currentWaModalState = null;
  let waShortLinkSeq = 0;

  function refreshWhatsAppModalPreview(autoCopy = false, toastMsg = '') {
    if (!currentWaModalState) return;
    const { person, includePaid, total, shortUrl, fallbackUrl, shortLinkPending } = currentWaModalState;
    const optHubEl = document.getElementById('wa-opt-hub-link');
    const optReceiptEl = document.getElementById('wa-opt-inline-receipt');
    const includeHubLink = optHubEl ? optHubEl.checked : true;
    const includeInlineReceipts = optReceiptEl ? optReceiptEl.checked : false;

    const effectiveHubUrl = shortUrl || fallbackUrl;
    const hubStatusNote = includeHubLink && shortLinkPending && !effectiveHubUrl ? '（正在產生短連結…）' : '';

    const msg = buildWhatsAppMessage(person, includePaid, {
      includeHubLink,
      includeInlineReceipts,
      hubUrl: includeHubLink ? effectiveHubUrl : '',
      hubStatusNote
    });

    state.currentWaMessage = msg;
    document.getElementById('wa-message-preview').textContent = msg;
    const waOpenEl = document.getElementById('btn-wa-open');
    if (waOpenEl) waOpenEl.href = `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;

    const payTools = document.getElementById('wa-pay-tools');
    const openPayEl = document.getElementById('btn-wa-open-pay-page');
    const titleEl = document.getElementById('wa-pay-tools-title');
    const subEl = document.getElementById('wa-pay-tools-sub');

    if (payTools && (effectiveHubUrl || currentWaQrContext)) {
      payTools.style.display = 'flex';
      if (openPayEl) {
        if (effectiveHubUrl) {
          openPayEl.href = effectiveHubUrl;
          openPayEl.style.display = 'inline-flex';
        } else {
          openPayEl.style.display = 'none';
        }
      }
      if (titleEl) {
        if (includeHubLink && shortUrl) {
          titleEl.textContent = `🔗 已合併成一條短連結（${formatMoney(total)}）`;
        } else if (includeHubLink && shortLinkPending) {
          titleEl.textContent = `⏳ 正在產生三合一短連結（${formatMoney(total)}）…`;
        } else {
          titleEl.textContent = `💳 已附上專屬付款頁（${formatMoney(total)}）`;
        }
      }
      if (subEl) {
        if (includeHubLink && shortUrl) {
          subEl.textContent = '已收起長連結！同事撳入短連結即可 PayMe / FPS 過數、睇單據同評分';
        } else if (includeHubLink && currentWaModalState.shortLinkFailed) {
          subEl.textContent = '後端尚未更新短連結功能，已自動改用離線付款頁連結（更新 Code.gs 後即自動變短連結）';
        } else {
          subEl.textContent = '同事撳入訊息連結即可用 PayMe / FPS 過數、睇單據同評分';
        }
      }
    } else if (payTools) {
      payTools.style.display = 'none';
    }

    if (autoCopy) {
      copyTextToClipboard(msg).then((ok) => {
        if (ok) showToast(toastMsg || `已複製 ${person.colleagueName} 嘅追數訊息！可直接貼上 WhatsApp`);
      });
    }
  }

  function openWhatsAppModal(colleagueName) {
    const people = aggregateDebtsByColleague();
    const person = people.find((p) => p.colleagueName === colleagueName);
    if (!person) return;

    const includePaid = person.unpaidCount === 0;
    const targetMeals = includePaid ? person.meals : person.meals.filter((m) => !m.paid);
    const total = round2(targetMeals.reduce((acc, m) => acc + m.finalAmount, 0));

    const optBar = document.querySelector('#wa-modal .wa-opt-bar');
    if (optBar) optBar.style.display = 'flex';
    const openPayEl = document.getElementById('btn-wa-open-pay-page');
    if (openPayEl) openPayEl.textContent = '👁️ 預覽專屬頁 ↗';

    document.getElementById('wa-modal-title').textContent = `追數訊息：${colleagueName}`;

    // 即時 FPS 自動填銀碼 QR 預覽
    const qrWrap = document.getElementById('wa-modal-qr-wrap');
    const qrCanvas = document.getElementById('wa-modal-qr-canvas');
    const dlQrBtn = document.getElementById('btn-wa-download-qr');
    currentWaQrContext = null;

    const hasFps = Boolean(state.settings.includePayLink && state.settings.fpsType && String(state.settings.fpsValue || '').trim() && total > 0);
    if (hasFps) {
      const payeeName = (state.settings.fpsPayeeName || state.settings.myName || '我').trim();
      const refDate = getTodayString().replace(/-/g, '');
      const fpsPayload = buildHkFpsQrPayload({
        fpsType: state.settings.fpsType,
        fpsValue: state.settings.fpsValue,
        bankCode: state.settings.fpsBankCode,
        amount: total,
        payeeName,
        refLabel: `LUNCH${refDate}`
      });
      if (fpsPayload && renderQrToCanvas(qrCanvas, fpsPayload, 112)) {
        if (qrWrap) qrWrap.style.display = 'block';
        if (dlQrBtn) dlQrBtn.style.display = 'inline-flex';
        const typeLabel = state.settings.fpsType === 'fps_id' ? 'FPS ID' : (state.settings.fpsType === 'mobile' ? 'FPS 手機' : 'FPS 電郵');
        const bankLabel = state.settings.fpsBankCode ? (HK_FPS_BANK_NAMES[state.settings.fpsBankCode] || state.settings.fpsBankCode) : '轉數快';
        currentWaQrContext = {
          payload: fpsPayload,
          amount: total,
          payeeName,
          colleagueName,
          fpsLabel: `${typeLabel}: ${state.settings.fpsValue} (${bankLabel})`
        };
      } else {
        if (qrWrap) qrWrap.style.display = 'none';
        if (dlQrBtn) dlQrBtn.style.display = 'none';
      }
    } else {
      if (qrWrap) qrWrap.style.display = 'none';
      if (dlQrBtn) dlQrBtn.style.display = 'none';
    }

    const fallbackUrl = buildPublicPaymentUrl(colleagueName, targetMeals, total) || buildPublicRatingUrl(colleagueName, targetMeals);
    const seq = ++waShortLinkSeq;
    const canCreateShort = isCloudConfigured() && (total > 0 || targetMeals.length > 0);

    currentWaModalState = {
      person,
      includePaid,
      targetMeals,
      total,
      shortUrl: '',
      fallbackUrl,
      shortLinkPending: canCreateShort,
      shortLinkFailed: false,
      seq
    };

    refreshWhatsAppModalPreview(!canCreateShort);
    document.getElementById('wa-modal').classList.add('open');

    if (canCreateShort) {
      const hubPayload = buildHubPayloadObject(colleagueName, targetMeals, total);
      gasPost('createShortLink', { type: 'pay_hub', payload: hubPayload })
        .then((res) => {
          if (!currentWaModalState || currentWaModalState.seq !== seq) return;
          const code = res && res.data && res.data.code ? String(res.data.code).trim() : '';
          if (code) {
            const base = `${window.location.origin}${window.location.pathname}`;
            const defaultGas = String(DEFAULT_CFG.GAS_WEBAPP_URL || '').trim();
            const currentGas = String(state.settings.gasUrl || '').trim();
            const scriptId = extractGasScriptId(currentGas);
            const shortUrl = (defaultGas && defaultGas === currentGas) || !scriptId
              ? `${base}?s=${code}`
              : `${base}?s=${code}&g=${scriptId}`;
            currentWaModalState.shortUrl = shortUrl;
            currentWaModalState.shortLinkPending = false;
            refreshWhatsAppModalPreview(true, `🔗 已產生三合一短連結並複製 ${colleagueName} 嘅追數訊息！`);
          } else {
            currentWaModalState.shortLinkPending = false;
            currentWaModalState.shortLinkFailed = true;
            refreshWhatsAppModalPreview(true);
          }
        })
        .catch(() => {
          if (!currentWaModalState || currentWaModalState.seq !== seq) return;
          currentWaModalState.shortLinkPending = false;
          currentWaModalState.shortLinkFailed = true;
          refreshWhatsAppModalPreview(true);
        });
    }
  }

  function closeModals() {
    document.getElementById('wa-modal').classList.remove('open');
    document.getElementById('lightbox-modal').classList.remove('open');
    document.getElementById('wheel-modal')?.classList.remove('open');
  }

  // ==================== Event Listeners ====================

  function bindEvents() {
    // Navigation buttons (mobile bottom bar + desktop sidebar)
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Sync buttons
    ['mobile-sync-btn', 'desktop-sync-btn', 'history-refresh-btn'].forEach((id) => {
      document.getElementById(id)?.addEventListener('click', () => {
        if (!isCloudConfigured()) {
          switchView('settings');
          showToast('請先填寫 Apps Script URL 及通行碼啟用雲端同步');
          return;
        }
        syncPullFromCloud(false);
      });
    });

    // Dashboard controls
    document.getElementById('hero-new-bill-btn').addEventListener('click', () => {
      switchView('new-bill');
    });
    document.getElementById('btn-quick-random-lunch')?.addEventListener('click', () => {
      switchView('report');
      renderRandomPicker();
      document.getElementById('random-picker-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    document.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.dashboardFilter = btn.dataset.filter;
        document.querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        renderDashboard();
      });
    });

    document.getElementById('load-demo-data-btn').addEventListener('click', loadDemoBillsToDashboard);

    // Dashboard delegated clicks
    document.getElementById('debt-cards-container').addEventListener('click', (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;
      const action = target.dataset.action;

      if (action === 'toggle-expand-person') {
        const name = target.dataset.person;
        if (state.expandedDebtPeople.has(name)) state.expandedDebtPeople.delete(name);
        else state.expandedDebtPeople.add(name);
        renderDashboard();
      } else if (action === 'toggle-meal-paid') {
        e.stopPropagation();
        toggleSingleSplitPaid(target.dataset.billId, target.dataset.person);
      } else if (action === 'mark-all-paid') {
        e.stopPropagation();
        markColleagueAllPaid(target.dataset.person, target.dataset.nextPaid === 'true');
      } else if (action === 'open-wa-modal') {
        e.stopPropagation();
        openWhatsAppModal(target.dataset.person);
      }
    });

    // Receipt upload / camera / drag-drop
    const inputCamera = document.getElementById('input-camera');
    const inputGallery = document.getElementById('input-gallery');
    document.getElementById('btn-open-camera').addEventListener('click', () => inputCamera.click());
    document.getElementById('btn-open-gallery').addEventListener('click', () => inputGallery.click());
    inputCamera.addEventListener('change', (e) => {
      handleReceiptFileSelected(e.target.files?.[0]);
      e.target.value = '';
    });
    inputGallery.addEventListener('change', (e) => {
      handleReceiptFileSelected(e.target.files?.[0]);
      e.target.value = '';
    });

    const captureZone = document.getElementById('capture-zone');
    captureZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      captureZone.classList.add('drag-over');
    });
    captureZone.addEventListener('dragleave', () => captureZone.classList.remove('drag-over'));
    captureZone.addEventListener('drop', (e) => {
      e.preventDefault();
      captureZone.classList.remove('drag-over');
      handleReceiptFileSelected(e.dataTransfer?.files?.[0]);
    });

    document.getElementById('receipt-preview-img').addEventListener('click', (e) => {
      if (!e.target.src) return;
      document.getElementById('lightbox-img').src = e.target.src;
      document.getElementById('lightbox-modal').classList.add('open');
    });
    document.getElementById('btn-reanalyze-ocr').addEventListener('click', runOcrOnDraftReceipt);
    document.getElementById('btn-remove-receipt').addEventListener('click', () => {
      state.draft.receiptPreviewUrl = '';
      state.draft.receiptImagePayload = null;
      state.draft.existingReceiptUrl = '';
      hideOcrBanner();
      renderReceiptPreview();
    });
    document.getElementById('demo-ocr-btn').addEventListener('click', loadSimulatedOcrReceipt);

    // Bill info inputs
    document.getElementById('bill-restaurant').addEventListener('input', (e) => {
      state.draft.restaurantName = e.target.value;
    });
    document.getElementById('bill-district').addEventListener('input', (e) => {
      state.draft.district = e.target.value;
    });
    document.getElementById('bill-rating-stars').addEventListener('click', (e) => {
      const btn = e.target.closest('.star-btn');
      if (!btn) return;
      const clicked = Number(btn.dataset.star) || 0;
      state.draft.rating = state.draft.rating === clicked ? 0 : clicked;
      renderStarRatingControl(state.draft.rating);
    });
    document.getElementById('bill-epay-group').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-epay]');
      if (!btn) return;
      state.draft.epay = btn.dataset.epay || '';
      renderEpayControl(state.draft.epay);
    });
    document.getElementById('bill-date').addEventListener('change', (e) => {
      state.draft.date = e.target.value;
    });
    document.getElementById('bill-notes').addEventListener('input', (e) => {
      state.draft.notes = e.target.value;
    });

    // Bill diners selection & quick add
    document.getElementById('bill-diners-chips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="toggle-bill-diner"]');
      if (!btn) return;
      const name = btn.dataset.name;
      if (state.draft.selectedDiners.includes(name)) {
        state.draft.selectedDiners = state.draft.selectedDiners.filter((n) => n !== name);
      } else {
        state.draft.selectedDiners.push(name);
      }
      renderBillWorkspace();
    });

    document.getElementById('btn-select-all-colleagues').addEventListener('click', () => {
      const myName = state.settings.myName || '我';
      state.draft.selectedDiners = uniqueNames([myName, ...state.colleagues]);
      renderBillWorkspace();
    });

    const addQuickColleague = () => {
      const input = document.getElementById('input-quick-colleague');
      const name = input.value.trim();
      if (!name) return;
      if (name !== state.settings.myName && !state.colleagues.includes(name)) {
        state.colleagues.push(name);
        syncColleaguesToCloud();
      }
      if (!state.draft.selectedDiners.includes(name)) {
        state.draft.selectedDiners.push(name);
      }
      input.value = '';
      renderBillWorkspace();
      renderSettings();
      showToast(`已新增同事「${name}」`);
    };
    document.getElementById('btn-quick-add-colleague').addEventListener('click', addQuickColleague);
    document.getElementById('input-quick-colleague').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addQuickColleague();
      }
    });

    // Items editor (delegated input + click)
    document.getElementById('btn-add-item').addEventListener('click', () => {
      state.draft.items.push({ id: uid('item'), name: '', qty: 1, unitPrice: 0, diners: [] });
      renderBillWorkspace();
    });

    const itemsList = document.getElementById('items-editor-list');
    itemsList.addEventListener('input', (e) => {
      const field = e.target.dataset.itemField;
      if (!field) return;
      const idx = Number(e.target.dataset.itemIdx);
      const item = state.draft.items[idx];
      if (!item) return;

      if (field === 'name') {
        item.name = e.target.value;
      } else if (field === 'qty') {
        item.qty = Math.max(0, Number(e.target.value) || 0);
      } else if (field === 'unitPrice') {
        item.unitPrice = Math.max(0, Number(e.target.value) || 0);
      }

      const lineTotal = round2((Number(item.qty) || 0) * (Number(item.unitPrice) || 0));
      const totalEl = document.getElementById(`item-total-${idx}`);
      if (totalEl) totalEl.textContent = formatMoney(lineTotal);
      const validDiners = (item.diners || []).filter((n) => state.draft.selectedDiners.includes(n));
      const shareEl = document.getElementById(`item-share-label-${idx}`);
      if (shareEl) {
        const isUnassigned = validDiners.length === 0 && (item.name.trim() || lineTotal > 0);
        shareEl.innerHTML = isUnassigned
          ? '<span class="unassigned-warn">⚠ 請揀邊個食咗</span>'
          : validDiners.length > 1
            ? `${validDiners.length} 人平分 · 每人 ${formatMoney(lineTotal / validDiners.length)}`
            : validDiners.length === 1
              ? `${escapeHtml(validDiners[0])} 獨食`
              : '點選同事分賬';
      }
      renderLiveSplitSummary();
    });

    itemsList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const idx = Number(btn.dataset.itemIdx);
      const item = state.draft.items[idx];
      if (!item) return;

      if (action === 'remove-item') {
        state.draft.items.splice(idx, 1);
        if (state.draft.items.length === 0) {
          state.draft.items.push({ id: uid('item'), name: '', qty: 1, unitPrice: 0, diners: [] });
        }
        renderBillWorkspace();
      } else if (action === 'toggle-item-diner') {
        const name = btn.dataset.name;
        if (item.diners.includes(name)) {
          item.diners = item.diners.filter((n) => n !== name);
        } else {
          item.diners.push(name);
        }
        renderBillWorkspace();
      } else if (action === 'toggle-item-all-diners') {
        const valid = item.diners.filter((n) => state.draft.selectedDiners.includes(n));
        if (valid.length === state.draft.selectedDiners.length) {
          item.diners = [];
        } else {
          item.diners = [...state.draft.selectedDiners];
        }
        renderBillWorkspace();
      }
    });

    // Service charge & discount controls
    document.getElementById('btn-sc-0').addEventListener('click', () => {
      state.draft.serviceChargeRate = 0;
      renderBillWorkspace();
    });
    document.getElementById('btn-sc-10').addEventListener('click', () => {
      state.draft.serviceChargeRate = 10;
      renderBillWorkspace();
    });
    document.getElementById('input-sc-rate').addEventListener('input', (e) => {
      state.draft.serviceChargeRate = Math.max(0, Number(e.target.value) || 0);
      document.getElementById('btn-sc-0').className = `btn btn-sm ${state.draft.serviceChargeRate === 0 ? 'btn-primary' : 'btn-outline'}`;
      document.getElementById('btn-sc-10').className = `btn btn-sm ${state.draft.serviceChargeRate === 10 ? 'btn-primary' : 'btn-outline'}`;
      renderLiveSplitSummary();
    });
    document.getElementById('select-discount-type').addEventListener('change', (e) => {
      state.draft.discountType = e.target.value;
      renderLiveSplitSummary();
    });
    document.getElementById('input-discount-val').addEventListener('input', (e) => {
      state.draft.discountValue = Math.max(0, Number(e.target.value) || 0);
      renderLiveSplitSummary();
    });
    document.getElementById('check-sc-after-discount').addEventListener('change', (e) => {
      state.draft.scAfterDiscount = e.target.checked;
      renderLiveSplitSummary();
    });

    // Reset & Save bill
    document.getElementById('reset-bill-btn').addEventListener('click', () => {
      state.draft = createEmptyDraft();
      hideOcrBanner();
      renderBillWorkspace();
      showToast('已清空表單');
    });
    document.getElementById('btn-save-bill').addEventListener('click', handleSaveBill);

    // History view controls
    document.getElementById('history-search-input').addEventListener('input', (e) => {
      state.historyQuery = e.target.value;
      renderHistory();
    });
    document.getElementById('history-list-container').addEventListener('click', (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;
      const action = target.dataset.action;

      if (action === 'toggle-history-bill') {
        const id = target.dataset.billId;
        if (state.expandedHistoryBills.has(id)) state.expandedHistoryBills.delete(id);
        else state.expandedHistoryBills.add(id);
        renderHistory();
      } else if (action === 'toggle-meal-paid') {
        e.stopPropagation();
        toggleSingleSplitPaid(target.dataset.billId, target.dataset.person);
      } else if (action === 'edit-bill') {
        e.stopPropagation();
        loadBillIntoEditor(target.dataset.billId);
      } else if (action === 'delete-bill') {
        e.stopPropagation();
        deleteBillById(target.dataset.billId);
      }
    });

    // Settings view controls
    document.getElementById('btn-save-sync-settings').addEventListener('click', async () => {
      state.settings.gasUrl = document.getElementById('setting-gas-url').value.trim();
      saveSettingsLocal();
      renderSettings();

      if (!isCloudConfigured()) {
        setSyncIndicator('local', '本機模式');
        showToast('請重新登入以連接新網址');
        return;
      }

      setSyncIndicator('syncing', '測試連線…');
      try {
        const res = await gasPost('ping');
        showToast(res.message || '連線成功！正在拉取雲端資料…');
        await syncPullFromCloud(true);
      } catch (err) {
        setSyncIndicator('err', '連線失敗');
        showToast(`連線失敗：${err.message}`, 4500);
      }
    });

    document.getElementById('btn-pull-cloud').addEventListener('click', () => syncPullFromCloud(false));

    document.getElementById('btn-switch-account')?.addEventListener('click', () => {
      lockApp(false);
      showToast('已登出目前帳號，請輸入另一組帳號密碼登入');
    });

    document.getElementById('btn-change-password')?.addEventListener('click', handleChangePassword);
    document.getElementById('btn-save-account-email')?.addEventListener('click', handleSaveAccountEmail);
    document.getElementById('btn-generate-recovery-code')?.addEventListener('click', handleGenerateRecoveryCode);
    document.getElementById('btn-copy-recovery-code')?.addEventListener('click', async () => {
      const code = document.getElementById('recovery-code-value')?.textContent || '';
      if (!code) return;
      const ok = await copyTextToClipboard(code);
      showToast(ok ? `已複製個人復原碼：${code}` : '無法自動複製，請長按選取文字複製');
    });
    document.getElementById('btn-admin-refresh-users')?.addEventListener('click', () => loadAdminUsers(false));
    document.getElementById('btn-admin-refresh-backup')?.addEventListener('click', () => loadAdminBackupStatus(false));
    document.getElementById('admin-shared-ai-provider')?.addEventListener('change', syncAdminSharedAiEndpointVisibility);
    document.getElementById('btn-save-admin-shared-ai')?.addEventListener('click', () => handleSaveAdminSharedAi(false));
    document.getElementById('btn-clear-admin-shared-ai')?.addEventListener('click', () => handleSaveAdminSharedAi(true));
    document.getElementById('btn-backup-drive-now')?.addEventListener('click', handleRunDriveBackupNow);
    document.getElementById('btn-backup-download-local')?.addEventListener('click', handleDownloadFullBackupLocal);
    document.getElementById('btn-save-backup-settings')?.addEventListener('click', handleSaveBackupSettings);
    document.getElementById('backup-frequency')?.addEventListener('change', syncBackupWeekdayVisibility);
    document.getElementById('btn-backup-upload-restore')?.addEventListener('click', () => {
      const inp = document.getElementById('backup-restore-file-input');
      if (inp) {
        inp.value = '';
        inp.click();
      }
    });
    document.getElementById('backup-restore-file-input')?.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleUploadRestoreJsonFile(file);
    });
    document.getElementById('admin-backup-list')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-backup-restore-id]');
      if (!btn) return;
      handleRestoreFromDriveFile(btn.dataset.backupRestoreId, btn.dataset.backupName || '');
    });
    document.getElementById('btn-personal-backup-export')?.addEventListener('click', handlePersonalBackupExport);
    document.getElementById('btn-personal-backup-import')?.addEventListener('click', () => {
      const inp = document.getElementById('personal-backup-file-input');
      if (inp) {
        inp.value = '';
        inp.click();
      }
    });
    document.getElementById('personal-backup-file-input')?.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handlePersonalBackupImport(file);
    });
    document.getElementById('btn-admin-refresh-audit')?.addEventListener('click', () => loadAdminAuditLogs(false));
    document.getElementById('admin-audit-filter')?.addEventListener('change', () => loadAdminAuditLogs(true));
    document.getElementById('btn-admin-create-user')?.addEventListener('click', handleAdminCreateUser);
    document.getElementById('admin-users-list')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-admin-action]');
      if (!btn) return;
      handleAdminUserAction(btn.dataset.adminAction, btn.dataset.username, btn.dataset.active === '1');
    });

    document.getElementById('setting-ai-provider').addEventListener('change', (e) => {
      const nextProv = e.target.value;
      const defaultModel = (AI_MODEL_PRESETS[nextProv] && AI_MODEL_PRESETS[nextProv][0]?.value) || '';
      renderAiProviderFields(nextProv, defaultModel);
    });

    document.getElementById('setting-ai-model-preset').addEventListener('change', (e) => {
      if (e.target.value && e.target.value !== '__custom__') {
        document.getElementById('setting-ai-model').value = e.target.value;
      }
    });

    document.getElementById('setting-ai-model').addEventListener('input', (e) => {
      const prov = document.getElementById('setting-ai-provider').value;
      const presets = AI_MODEL_PRESETS[prov] || [];
      const val = e.target.value.trim();
      document.getElementById('setting-ai-model-preset').value = presets.some((p) => p.value === val) ? val : '__custom__';
    });

    document.getElementById('btn-save-ai-settings').addEventListener('click', () => {
      state.settings.aiProvider = document.getElementById('setting-ai-provider').value;
      state.settings.aiCustomEndpoint = document.getElementById('setting-ai-endpoint').value.trim();
      state.settings.aiApiKey = document.getElementById('setting-ai-key').value.trim();
      state.settings.aiModel = document.getElementById('setting-ai-model').value.trim() || 'google/gemini-2.5-flash';
      saveSettingsLocal();
      showToast('已儲存 AI 單據識別設定！');
    });

    document.getElementById('btn-test-ai-key').addEventListener('click', async () => {
      const prov = document.getElementById('setting-ai-provider').value;
      const apiKey = document.getElementById('setting-ai-key').value.trim();
      if (!apiKey) {
        showToast('請先貼上 API Key');
        return;
      }
      if (prov === 'openrouter') {
        showToast('正在驗證 OpenRouter API Key…');
        try {
          const resp = await fetch('https://openrouter.ai/api/v1/auth/key', {
            headers: { Authorization: `Bearer ${apiKey}` }
          });
          if (!resp.ok) throw new Error(`驗證失敗 (HTTP ${resp.status})`);
          const json = await resp.json();
          const label = json?.data?.label ? `（${json.data.label}）` : '';
          showToast(`OpenRouter API Key 有效${label}！可以直接影單識別`, 3500);
        } catch (err) {
          showToast(`OpenRouter Key 驗證失敗：${err.message}`, 4000);
        }
      } else {
        showToast('已就緒！可直接去「影單分賬」上傳單據測試識別');
      }
    });

    document.getElementById('setting-fps-type')?.addEventListener('change', syncFpsSettingsVisibility);

    document.getElementById('btn-save-payment-settings')?.addEventListener('click', async () => {
      const rawPayme = (document.getElementById('setting-payme-link')?.value || '').trim();
      if (rawPayme && !normalizePayMeUrl(rawPayme)) {
        showToast('PayMe 連結格式唔正確，請貼上完整網址（例如：https://payme.hsbc/你的ID）', 4200);
        return;
      }
      const fpsType = document.getElementById('setting-fps-type')?.value || '';
      const fpsValue = (document.getElementById('setting-fps-value')?.value || '').trim();
      const fpsBankCode = document.getElementById('setting-fps-bank')?.value || '';
      if (fpsType && !fpsValue) {
        showToast('請輸入你嘅轉數快識別碼、手機號碼或電郵', 3500);
        document.getElementById('setting-fps-value')?.focus();
        return;
      }
      if (fpsType === 'fps_id' && fpsValue.replace(/[^\d]/g, '').length < 7) {
        showToast('FPS 識別碼一般為 7–9 位數字，請檢查後再儲存', 3800);
        return;
      }
      if (fpsType === 'mobile') {
        const digits = fpsValue.replace(/[^\d]/g, '');
        if (!(digits.length === 8 || (digits.length === 11 && digits.startsWith('852')))) {
          showToast('請輸入有效嘅 8 位香港手機號碼', 3800);
          return;
        }
      }
      if (fpsType === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fpsValue)) {
        showToast('請輸入有效嘅電郵地址', 3800);
        return;
      }

      state.settings.paymeLink = normalizePayMeUrl(rawPayme);
      state.settings.fpsType = fpsType;
      state.settings.fpsValue = fpsType ? fpsValue : '';
      state.settings.fpsBankCode = (fpsType === 'mobile' || fpsType === 'email') ? fpsBankCode : '';
      state.settings.fpsPayeeName = (document.getElementById('setting-fps-name')?.value || '').trim();
      state.settings.includePayLink = Boolean(document.getElementById('setting-include-pay-link')?.checked);
      saveSettingsLocal();
      renderSettings();

      const saveBtn = document.getElementById('btn-save-payment-settings');
      if (isCloudConfigured()) {
        const orig = saveBtn ? saveBtn.textContent : '';
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = '同步至雲端中…';
        }
        try {
          const synced = await syncPaymentSettingsToCloud(false);
          if (synced) {
            showToast('✅ 已儲存並同步至你帳號嘅雲端收款設定（換手機／電腦登入會自動帶出）！', 3800);
          }
        } finally {
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = orig;
          }
        }
      } else {
        showToast('✅ 已儲存 PayMe / FPS 收款設定！追數時會自動產生專屬付款頁');
      }
    });

    document.getElementById('btn-preview-payment-page')?.addEventListener('click', () => {
      const draftSettings = {
        paymeLink: normalizePayMeUrl(document.getElementById('setting-payme-link')?.value || ''),
        fpsType: document.getElementById('setting-fps-type')?.value || '',
        fpsValue: (document.getElementById('setting-fps-value')?.value || '').trim(),
        fpsBankCode: document.getElementById('setting-fps-bank')?.value || '',
        fpsPayeeName: (document.getElementById('setting-fps-name')?.value || '').trim() || state.settings.myName || '我'
      };
      if (!hasPaymentMethodConfigured(draftSettings)) {
        showToast('請先填寫 PayMe 連結或 FPS 收款方式再預覽', 3500);
        return;
      }
      const token = encodePayShareData({
        payeeName: draftSettings.fpsPayeeName,
        colleagueName: '測試同事',
        amount: 88.5,
        paymeLink: draftSettings.paymeLink,
        fpsType: draftSettings.fpsType,
        fpsValue: draftSettings.fpsValue,
        fpsBankCode: draftSettings.fpsBankCode,
        meals: [{ date: getTodayString(), restaurantName: '測試午餐（預覽）', finalAmount: 88.5 }],
        note: state.settings.paymentNote
      });
      const base = `${window.location.origin}${window.location.pathname}`;
      window.open(`${base}?pay=${token}`, '_blank', 'noopener,noreferrer');
    });

    document.getElementById('btn-wa-download-qr')?.addEventListener('click', () => {
      if (currentWaQrContext) {
        downloadFpsQrCardPng(currentWaQrContext);
      }
    });

    document.getElementById('btn-save-profile-settings').addEventListener('click', () => {
      const oldName = state.settings.myName;
      const newName = document.getElementById('setting-my-name').value.trim() || '我';
      state.settings.myName = newName;
      state.settings.gender = document.getElementById('setting-gender').value === 'female' ? 'female' : 'male';
      state.settings.paymentNote = document.getElementById('setting-payment-note').value;
      saveSettingsLocal();
      if (isCloudConfigured()) {
        syncPaymentSettingsToCloud(true);
      }
      if (state.draft.selectedDiners.includes(oldName)) {
        state.draft.selectedDiners = state.draft.selectedDiners.map((n) => (n === oldName ? newName : n));
      }
      renderAll();
      showToast('已儲存個人稱呼、性別標準及追數範本');
    });

    // Random Restaurant Picker Controls
    ['picker-district', 'picker-min-rating', 'picker-epay'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => {
        const candidates = getFilteredPickerCandidates();
        const countEl = document.getElementById('picker-candidate-count');
        const spinBtn = document.getElementById('btn-spin-restaurant');
        const shareBtn = document.getElementById('btn-share-wheel-link');
        if (countEl) {
          countEl.textContent = `符合條件：${candidates.length} 間餐廳`;
          countEl.style.color = candidates.length > 0 ? 'var(--brand-primary)' : 'var(--amber-primary)';
        }
        if (spinBtn) spinBtn.disabled = candidates.length === 0;
        if (shareBtn) shareBtn.disabled = candidates.length === 0;
        document.getElementById('picker-result-box')?.classList.remove('visible');
      });
    });

    document.getElementById('btn-spin-restaurant')?.addEventListener('click', spinRandomRestaurant);
    document.getElementById('btn-share-wheel-link')?.addEventListener('click', handleShareWheelLink);
    document.getElementById('wheel-modal-close')?.addEventListener('click', closeModals);
    document.getElementById('wheel-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'wheel-modal') closeModals();
    });
    document.getElementById('btn-modal-wheel-spin')?.addEventListener('click', () => modalWheel.spin());
    document.getElementById('btn-modal-spin-again')?.addEventListener('click', () => modalWheel.spin());
    document.getElementById('btn-modal-share-wheel')?.addEventListener('click', handleShareWheelLink);

    // Dining History Report Controls
    document.querySelectorAll('[data-report-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.reportPreset;
        state.report.preset = preset;
        const rng = computeDateRangePreset(preset);
        state.report.startDate = rng.startDate;
        state.report.endDate = rng.endDate;
        renderReport();
      });
    });

    document.getElementById('report-start-date').addEventListener('change', (e) => {
      state.report.preset = 'custom';
      state.report.startDate = e.target.value;
      renderReport();
    });

    document.getElementById('report-end-date').addEventListener('change', (e) => {
      state.report.preset = 'custom';
      state.report.endDate = e.target.value;
      renderReport();
    });

    document.querySelectorAll('[data-report-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.report.scope = btn.dataset.reportScope;
        renderReport();
      });
    });

    document.querySelectorAll('[data-report-gender]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.gender = btn.dataset.reportGender === 'female' ? 'female' : 'male';
        saveSettingsLocal();
        renderReport();
        renderSettings();
      });
    });

    document.querySelectorAll('[data-rest-sort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.report.restSort = btn.dataset.restSort;
        renderReport();
      });
    });

    document.getElementById('btn-toggle-timeline-order').addEventListener('click', () => {
      state.report.timelineOrder = state.report.timelineOrder === 'desc' ? 'asc' : 'desc';
      renderReport();
    });

    document.getElementById('report-timeline-list').addEventListener('click', (e) => {
      if (e.target.closest('[data-stop-expand="1"]') || e.target.closest('a')) return;
      const head = e.target.closest('[data-action="toggle-report-bill"]');
      if (!head) return;
      const billId = head.dataset.billId;
      if (state.expandedReportBills.has(billId)) state.expandedReportBills.delete(billId);
      else state.expandedReportBills.add(billId);
      renderReport();
    });

    document.getElementById('btn-copy-report-text').addEventListener('click', async () => {
      const r = computeDiningReportData();
      if (r.entries.length === 0) {
        showToast('此篩選時段內未有紀錄可複製');
        return;
      }
      const txt = buildDiningReportText(r);
      const ok = await copyTextToClipboard(txt);
      showToast(ok ? '已複製文字版食飯報告！可直接貼上 WhatsApp / 記事本' : '複製失敗');
    });

    document.getElementById('btn-export-report-csv').addEventListener('click', () => {
      const r = computeDiningReportData();
      exportDiningReportCsv(r);
    });

    const addSettingColleague = () => {
      const input = document.getElementById('setting-new-colleague');
      const name = input.value.trim();
      if (!name) return;
      if (!state.colleagues.includes(name)) {
        state.colleagues.push(name);
        syncColleaguesToCloud();
        renderAll();
        showToast(`已加入常用同事「${name}」`);
      }
      input.value = '';
    };
    document.getElementById('btn-setting-add-colleague').addEventListener('click', addSettingColleague);
    document.getElementById('setting-new-colleague').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addSettingColleague();
      }
    });

    document.getElementById('settings-colleagues-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="remove-colleague"]');
      if (!btn) return;
      const name = btn.dataset.name;
      state.colleagues = state.colleagues.filter((n) => n !== name);
      syncColleaguesToCloud();
      renderAll();
      showToast(`已移除「${name}」`);
    });

    // Modals
    document.getElementById('wa-modal-close').addEventListener('click', closeModals);
    document.getElementById('lightbox-close').addEventListener('click', closeModals);
    document.getElementById('wa-modal').addEventListener('click', (e) => {
      if (e.target.id === 'wa-modal') closeModals();
    });
    document.getElementById('lightbox-modal').addEventListener('click', (e) => {
      if (e.target.id === 'lightbox-modal') closeModals();
    });
    document.getElementById('btn-wa-copy').addEventListener('click', async () => {
      const ok = await copyTextToClipboard(state.currentWaMessage);
      showToast(ok ? '已複製追數訊息！' : '複製失敗，請手動選取文字');
    });
    document.getElementById('wa-opt-hub-link')?.addEventListener('change', () => {
      refreshWhatsAppModalPreview(false);
    });
    document.getElementById('wa-opt-inline-receipt')?.addEventListener('change', () => {
      refreshWhatsAppModalPreview(false);
    });

    // Auth Lock Screen & Lock/Wipe Controls
    document.getElementById('btn-toggle-lock-url').addEventListener('click', () => {
      const field = document.getElementById('lock-url-field');
      const isHidden = field.style.display === 'none';
      field.style.display = isHidden ? 'flex' : 'none';
      if (isHidden) document.getElementById('lock-gas-url').focus();
    });

    document.getElementById('auth-lock-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await handleUnlockSubmit();
    });

    document.getElementById('btn-open-forgot-password')?.addEventListener('click', () => {
      toggleForgotPanel(true);
    });
    document.getElementById('btn-back-to-login')?.addEventListener('click', () => {
      toggleForgotPanel(false);
    });
    document.querySelectorAll('.forgot-tab[data-forgot-method]').forEach((btn) => {
      btn.addEventListener('click', () => setForgotMethod(btn.dataset.forgotMethod));
    });
    document.getElementById('btn-send-reset-otp')?.addEventListener('click', handleSendResetOtp);
    document.getElementById('auth-forgot-panel')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await handleCompleteForgotReset();
    });

    ['mobile-lock-btn', 'desktop-lock-btn'].forEach((id) => {
      document.getElementById(id)?.addEventListener('click', () => {
        lockApp(false);
        showToast('已登出帳號，下次進入需重新輸入帳號密碼');
      });
    });

    document.getElementById('btn-wipe-logout')?.addEventListener('click', () => {
      const ok = window.confirm('確定登出並清除此裝置儲存嘅所有本機快取、登入憑證及 API Key？（Google Sheets 雲端資料完全唔受影響）');
      if (!ok) return;
      lockApp(true);
      showToast('已安全登出並清除此裝置所有本機資料！', 3200);
    });
  }

  // ==================== Auth Lock Gate & Self-Service Forgot Password ====================

  let currentForgotMethod = 'otp';

  function showForgotStatus(msg) {
    const box = document.getElementById('forgot-status-box');
    if (!box) return;
    if (msg) {
      box.textContent = msg;
      box.style.display = 'block';
    } else {
      box.textContent = '';
      box.style.display = 'none';
    }
  }

  function setForgotMethod(method) {
    currentForgotMethod = method === 'recovery' ? 'recovery' : 'otp';
    document.querySelectorAll('.forgot-tab[data-forgot-method]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.forgotMethod === currentForgotMethod);
    });
    const sendRow = document.getElementById('forgot-otp-send-row');
    const codeLabel = document.getElementById('label-forgot-code');
    const codeInput = document.getElementById('forgot-code');
    if (sendRow) sendRow.style.display = currentForgotMethod === 'otp' ? 'flex' : 'none';
    if (codeLabel) {
      codeLabel.textContent = currentForgotMethod === 'recovery' ? '個人復原碼（Recovery Code）' : '電郵 6 位數驗證碼';
    }
    if (codeInput) {
      codeInput.value = '';
      codeInput.placeholder = currentForgotMethod === 'recovery' ? '例如：LS-ABCD-EFGH-JKLM' : '輸入電郵收到嘅 6 位數字';
    }
    showLockError('');
    showForgotStatus('');
  }

  function toggleForgotPanel(showForgot) {
    const loginForm = document.getElementById('auth-lock-form');
    const forgotForm = document.getElementById('auth-forgot-panel');
    if (!loginForm || !forgotForm) return;
    showLockError('');
    showForgotStatus('');

    if (showForgot) {
      loginForm.style.display = 'none';
      forgotForm.style.display = 'grid';
      const loginUname = (document.getElementById('lock-username')?.value || '').trim();
      const idInput = document.getElementById('forgot-identifier');
      if (idInput && !idInput.value.trim() && loginUname) {
        idInput.value = loginUname;
      }
      document.getElementById('forgot-code').value = '';
      document.getElementById('forgot-new-pass').value = '';
      document.getElementById('forgot-confirm-pass').value = '';
      setForgotMethod(currentForgotMethod);
      setTimeout(() => idInput?.focus(), 50);
    } else {
      forgotForm.style.display = 'none';
      loginForm.style.display = 'grid';
      setTimeout(() => document.getElementById('lock-passcode')?.focus(), 50);
    }
  }

  function getLockGasUrl() {
    return (
      document.getElementById('lock-gas-url')?.value ||
      state.settings.gasUrl ||
      DEFAULT_CFG.GAS_WEBAPP_URL ||
      ''
    ).trim();
  }

  async function postPublicAuthAction(url, bodyObj) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(bodyObj),
      redirect: 'follow'
    });
    if (!resp.ok) throw new Error(`HTTP 錯誤 ${resp.status}`);
    const text = await resp.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('無法解析後端回應，請確認 Apps Script Web App 網址正確');
    }
    if (!json.ok) {
      throw new Error(json.message || json.error || '操作失敗');
    }
    return json;
  }

  async function handleSendResetOtp() {
    const url = getLockGasUrl();
    const identifier = (document.getElementById('forgot-identifier')?.value || '').trim();
    if (!url) {
      showLockError('請先返回填寫 Apps Script Web App URL（以 /exec 結尾）。');
      return;
    }
    if (!identifier) {
      showLockError('請輸入你嘅帳號名稱或已綁定電郵。');
      return;
    }

    const btn = document.getElementById('btn-send-reset-otp');
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在寄出驗證碼…';
    }
    showLockError('');
    showForgotStatus('');

    try {
      const json = await postPublicAuthAction(url, {
        action: 'requestPasswordReset',
        identifier
      });
      const masked = json.data?.maskedEmail || '已綁定電郵';
      showForgotStatus(`✅ 已寄出 6 位數驗證碼至 ${masked}（15 分鐘內有效），請檢查收件箱或垃圾郵件！`);
      document.getElementById('forgot-code')?.focus();
    } catch (err) {
      showLockError(err.message || '寄送驗證碼失敗');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  }

  async function handleCompleteForgotReset() {
    const url = getLockGasUrl();
    const identifier = (document.getElementById('forgot-identifier')?.value || '').trim();
    const code = (document.getElementById('forgot-code')?.value || '').trim();
    const newPassword = document.getElementById('forgot-new-pass')?.value || '';
    const confirmPassword = document.getElementById('forgot-confirm-pass')?.value || '';

    if (!url) {
      showLockError('請先返回填寫 Apps Script Web App URL（以 /exec 結尾）。');
      return;
    }
    if (!identifier) {
      showLockError('請輸入帳號名稱或已綁定電郵。');
      return;
    }
    if (!code) {
      showLockError(currentForgotMethod === 'recovery' ? '請輸入個人復原碼。' : '請輸入電郵收到嘅 6 位數驗證碼。');
      return;
    }
    if (newPassword.length < 6) {
      showLockError('新密碼至少需要 6 個字元。');
      return;
    }
    if (newPassword !== confirmPassword) {
      showLockError('兩次輸入嘅新密碼不一致。');
      return;
    }

    const btn = document.getElementById('btn-submit-forgot-reset');
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在重設密碼…';
    }
    showLockError('');

    try {
      const json = await postPublicAuthAction(url, {
        action: 'completePasswordReset',
        identifier,
        method: currentForgotMethod,
        code,
        newPassword
      });
      const resetUname = json.data?.username || '';
      toggleForgotPanel(false);
      if (resetUname) {
        const unameEl = document.getElementById('lock-username');
        if (unameEl) unameEl.value = resetUname;
      }
      showToast(json.data?.message || '✅ 密碼已重設成功！請使用新密碼登入', 4800);
    } catch (err) {
      showLockError(err.message || '重設密碼失敗');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  }

  function showLockError(msg) {
    const box = document.getElementById('lock-error-box');
    if (!box) return;
    if (msg) {
      box.textContent = msg;
      box.classList.add('visible');
    } else {
      box.textContent = '';
      box.classList.remove('visible');
    }
  }

  function renderLockScreen(errorMsg = '') {
    const loginForm = document.getElementById('auth-lock-form');
    const forgotForm = document.getElementById('auth-forgot-panel');
    if (loginForm) loginForm.style.display = 'grid';
    if (forgotForm) forgotForm.style.display = 'none';
    showForgotStatus('');

    const hasUrl = Boolean(state.settings.gasUrl && state.settings.gasUrl.trim());
    document.getElementById('lock-gas-url').value = state.settings.gasUrl || '';
    const usernameInput = document.getElementById('lock-username');
    if (usernameInput) {
      usernameInput.value = state.settings.lastUsername || '';
    }
    document.getElementById('lock-passcode').value = '';
    document.getElementById('lock-remember-device').checked = Boolean(state.settings.rememberDevice);

    document.getElementById('lock-url-field').style.display = hasUrl ? 'none' : 'flex';
    document.getElementById('lock-url-saved-row').style.display = hasUrl ? 'flex' : 'none';
    showLockError(errorMsg);

    setTimeout(() => {
      const target = !hasUrl
        ? document.getElementById('lock-gas-url')
        : (usernameInput && !usernameInput.value.trim() ? usernameInput : document.getElementById('lock-passcode'));
      target?.focus();
    }, 60);
  }

  function unlockAppUi() {
    state.isUnlocked = true;
    document.body.classList.remove('is-locked');
    try {
      sessionStorage.setItem(STORAGE_KEYS.SESSION_UNLOCKED, '1');
      if (state.settings.sessionToken) {
        sessionStorage.setItem(STORAGE_KEYS.SESSION_TOKEN, state.settings.sessionToken);
      }
      if (state.currentUser) {
        sessionStorage.setItem(STORAGE_KEYS.SESSION_USER, JSON.stringify(state.currentUser));
      }
    } catch (e) {}
    renderAll();
  }

  function lockApp(wipeLocal = false, errorMsg = '', skipServerLogout = false) {
    const prevToken = state.settings.sessionToken;
    const prevUrl = state.settings.gasUrl;

    // 靜默通知後端撤銷舊 Session Token（不阻塞登出介面）
    if (!skipServerLogout && prevToken && prevUrl) {
      fetch(prevUrl.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'logout', sessionToken: prevToken }),
        redirect: 'follow'
      }).catch(() => {});
    }

    state.isUnlocked = false;
    state.currentUser = null;
    state.adminUsers = [];
    state.adminUsersLoaded = false;
    state.adminAuditLogs = [];
    state.adminAuditLogsLoaded = false;
    state.adminBackupStatus = null;
    state.adminBackupLoaded = false;
    state.expandedDebtPeople.clear();
    state.expandedHistoryBills.clear();
    state.expandedReportBills.clear();
    document.body.classList.add('is-locked');

    try {
      sessionStorage.removeItem(STORAGE_KEYS.SESSION_UNLOCKED);
      sessionStorage.removeItem(STORAGE_KEYS.SESSION_TOKEN);
      sessionStorage.removeItem(STORAGE_KEYS.SESSION_USER);
    } catch (e) {}

    // 登出即清除本機賬單及同事快取，防止同機切換另一帳號時見到上一位用戶嘅資料
    localStorage.removeItem(STORAGE_KEYS.BILLS);
    localStorage.removeItem(STORAGE_KEYS.COLLEAGUES);
    localStorage.removeItem(STORAGE_KEYS.SHARED_RESTAURANTS);
    state.bills = [];
    state.colleagues = [];
    state.sharedRestaurants = [];

    if (wipeLocal) {
      localStorage.removeItem(STORAGE_KEYS.SETTINGS);
      state.settings = loadSettings();
      state.settings.gasUrl = '';
      state.settings.lastUsername = '';
      state.settings.sessionToken = '';
      state.settings.currentUser = null;
      state.settings.aiApiKey = '';
      state.settings.rememberDevice = false;
      state.draft = createEmptyDraft(state.settings.myName);
    } else {
      state.settings.rememberDevice = false;
      state.settings.sessionToken = '';
      state.settings.currentUser = null;
      resetLocalPaymentSettings();
      saveSettingsLocal();
      state.draft = createEmptyDraft(state.settings.myName);
    }

    closeModals();
    renderLockScreen(errorMsg);
  }

  async function handleUnlockSubmit() {
    const url = document.getElementById('lock-gas-url').value.trim();
    const username = (document.getElementById('lock-username')?.value || '').trim().toLowerCase();
    const password = document.getElementById('lock-passcode').value;
    const remember = document.getElementById('lock-remember-device').checked;

    if (!url) {
      showLockError('請先輸入你嘅 Google Apps Script Web App URL（以 /exec 結尾）。');
      document.getElementById('lock-url-field').style.display = 'flex';
      return;
    }
    if (!username) {
      showLockError('請輸入帳號名稱（例如：admin）。');
      document.getElementById('lock-username')?.focus();
      return;
    }
    if (!password) {
      showLockError('請輸入登入密碼。');
      document.getElementById('lock-passcode')?.focus();
      return;
    }

    const btn = document.getElementById('btn-unlock-app');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '正在驗證帳號及密碼…';
    showLockError('');

    const prevUrl = state.settings.gasUrl;
    const prevUsername = state.settings.lastUsername;
    state.settings.gasUrl = url;

    try {
      const res = await gasPost('login', { username, password }, { anonymous: true });
      const loginData = res.data || {};
      if (!loginData.sessionToken || !loginData.user) {
        throw new Error('後端未回傳有效登入憑證，請確認已完成 Code.gs v2.0 重新部署');
      }

      // 若切換到不同帳號，重設目前分賬草稿、收款設定與稱呼，防止殘留舊帳號資料
      const isSwitchedAccount = Boolean(prevUsername && prevUsername !== loginData.user.username);
      if (isSwitchedAccount) {
        state.bills = [];
        state.colleagues = [];
        state.settings.myName = loginData.user.displayName || '我';
        resetLocalPaymentSettings();
      } else if (!state.settings.myName || state.settings.myName === '我') {
        state.settings.myName = loginData.user.displayName || '我';
      }

      state.settings.lastUsername = loginData.user.username;
      state.settings.sessionToken = loginData.sessionToken;
      state.settings.rememberDevice = remember;
      state.currentUser = loginData.user;
      applyUserPaymentConfig(loginData.user, { allowAutoMigrate: !isSwitchedAccount });
      state.adminUsers = [];
      state.adminUsersLoaded = false;
      state.adminAuditLogs = [];
      state.adminAuditLogsLoaded = false;
      state.adminBackupStatus = null;
      state.adminBackupLoaded = false;
      state.draft = createEmptyDraft(state.settings.myName);

      saveSettingsLocal();
      unlockAppUi();
      await syncPullFromCloud(true);
      showToast(`歡迎返嚟，${loginData.user.displayName || loginData.user.username}！`);
    } catch (err) {
      state.settings.gasUrl = prevUrl || url;
      showLockError(err.message || '登入失敗，請檢查帳號名稱同密碼');
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  // ==================== Bootstrap ====================

  async function init() {
    // 0a. 若網址附帶 ?s=... 短連結參數，直接進入「三合一專屬頁」（PayMe ＋ FPS QR ＋ 單據 ＋ 餐廳評分，免登入）
    const urlParams = new URLSearchParams(window.location.search);
    const shortCodeParam = urlParams.get('s');
    if (shortCodeParam) {
      initPublicShortLinkMode(shortCodeParam, urlParams.get('g') || '');
      return;
    }

    // 0b. 若網址附帶 ?pay=... 參數，直接進入「專屬飯錢付款頁」（PayMe 連結 ＋ FPS 自動填銀碼 QR Code，免登入）
    const publicPayParam = urlParams.get('pay');
    if (publicPayParam) {
      initPublicPayMode(publicPayParam);
      return;
    }

    // 1. 若網址附帶 ?rate=... 參數，直接進入「公開同事餐廳評分頁」（免登入，零私人賬目資料）
    const publicRateParam = urlParams.get('rate');
    if (publicRateParam) {
      initPublicRateMode(publicRateParam);
      return;
    }

    // 2. 若網址附帶 ?wheel=... 參數，直接進入「公開分享幸運輪盤模式」（免登入，零私人賬目資料）
    const sharedWheelParam = urlParams.get('wheel');
    if (sharedWheelParam) {
      initSharedWheelMode(sharedWheelParam);
      return;
    }

    bindEvents();

    const hasSessionUnlock = (() => {
      try {
        return sessionStorage.getItem(STORAGE_KEYS.SESSION_UNLOCKED) === '1';
      } catch (e) {
        return false;
      }
    })();

    if (hasSessionUnlock && isCloudConfigured()) {
      unlockAppUi();
      syncPullFromCloud(true);
      return;
    }

    if (state.settings.rememberDevice && isCloudConfigured()) {
      // 私人裝置先即刻以本機快取解鎖（避免由 WhatsApp 切換返嚟時因短暫網絡喚醒失敗而報錯或被登出）
      unlockAppUi();
      try {
        await gasPost('ping');
        await syncPullFromCloud(true);
      } catch (err) {
        if (err && (err.code === 'UNAUTHORIZED' || err.code === 'LOCKED_OUT' || err.code === 'ACCOUNT_DISABLED')) {
          lockApp(false, err.message || '登入憑證已失效，請重新輸入帳號及密碼登入', true);
        } else {
          // 網絡短暫中斷（例如剛從 WhatsApp 返回）：保持解鎖並於 1.5 秒後靜默重試同步
          setSyncIndicator('syncing', '重新連線中…');
          setTimeout(() => {
            if (state.isUnlocked && isCloudConfigured()) {
              syncPullFromCloud(true);
            }
          }, 1500);
        }
      }
      return;
    }

    // 預設鎖定畫面，必須先通過帳號密碼登入驗證先可以進入
    document.body.classList.add('is-locked');
    renderLockScreen();
  }

  // 從 WhatsApp 或其他 App 返回本頁時，確保介面乾淨且於需要時自動靜默重新同步
  document.getElementById('btn-wa-open')?.addEventListener('click', () => {
    setTimeout(() => closeModals(), 150);
  });

  window.addEventListener('pageshow', (e) => {
    if (e.persisted && state.isUnlocked && isCloudConfigured()) {
      syncPullFromCloud(true);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.isUnlocked && state.syncStatus === 'err' && isCloudConfigured()) {
      setTimeout(() => syncPullFromCloud(true), 600);
    }
  });

  init();
})();
