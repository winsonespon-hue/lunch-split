/**
 * ============================================================================
 * 同事食飯分賬及記賬系統 — Google Apps Script 後端 (Code.gs v2.0 多帳號獨立記賬版)
 * ============================================================================
 * 功能：
 * 1. 多帳號獨立記賬（Users 工作表）：
 *    - 帳號名稱 + 密碼登入（後端以隨機鹽值 + SHA-256 雜湊儲存，不存明文）
 *    - 30 日可撤銷 Session Token 驗證（前端無需儲存密碼）
 *    - 每個帳號嘅 Bills / Items / Splits / Colleagues 完全獨立隔離
 *    - 餐廳評分 &「今日唔知食乜好」共用全體去識別化餐廳庫（不含任何私人金額或單據）
 *    - 僅管理員（admin）可於網頁或 Google Sheet 建立／停用／重設帳號（不開放自行註冊）
 * 2. 自動升級舊資料：
 *    - 首次升級會自動建立 admin 帳號（密碼沿用你原有嘅 PASSCODE）
 *    - 所有原有賬單及同事名單自動歸入 admin，零資料遺失！
 * 3. 自動將單據相片（Base64）存檔至 Google Drive「Receipt_Images」資料夾。
 * 4. 防暴力破解（每帳號連續輸錯 5 次鎖定 15 分鐘）+ LockService 防併發衝突。
 * 5. 支援 text/plain;charset=utf-8 JSON 請求，避免瀏覽器 CORS Preflight 問題。
 * ============================================================================
 */

// ==================== 基本設定（請按需要修改） ====================

// 首次建立 admin 帳號時嘅預設初始密碼：
// 建議喺 Apps Script「專案設定 > 指令碼屬性」設定 PASSCODE；若未設則會使用以下預設值。
// （建立 admin 帳號後，之後改密碼可直接喺網頁「設定 > 修改密碼」更改。）
const DEFAULT_PASSCODE = '123456';

// 預設管理員帳號名稱（所有升級前嘅舊賬單會自動歸屬此帳號）
const DEFAULT_ADMIN_USERNAME = 'admin';

// 安全防暴力破解設定：同一帳號連續輸錯 5 次密碼即鎖定 15 分鐘（900 秒）
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 900;

// 登入 Session Token 有效日數（30 日）
const SESSION_TTL_DAYS = 30;
const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

// Google Drive 存放單據相片嘅資料夾名稱
const RECEIPT_FOLDER_NAME = 'Receipt_Images';

// 單據相片權限設定：
// false = 僅限你本人 Google 帳號檢視（預設）
// true  = 知道連結嘅人可以檢視
const RECEIPT_ANYONE_WITH_LINK = false;

// 公開評分防洗版限流（每 5 分鐘：同一同事最多 8 次、全站最多 30 次）
const PUBLIC_RATING_WINDOW_SECONDS = 300;
const PUBLIC_RATING_MAX_PER_COLLEAGUE = 8;
const PUBLIC_RATING_MAX_GLOBAL = 30;

// 稽核日誌（AuditLog）最多保留行數，避免試算表無限膨脹
const AUDIT_LOG_MAX_ROWS = 2000;

// 完整備份設定
const DEFAULT_BACKUP_FOLDER_NAME = 'LunchSplit_Backups';
const BACKUP_FILE_PREFIX = 'LunchSplit_Backup_';
const BACKUP_PRERESTORE_PREFIX = 'LunchSplit_PreRestore_';
const BACKUP_SHEET_PREFIX = 'LunchSplit_Sheet_';
const BACKUP_TRIGGER_HANDLER = 'runScheduledFullBackup';

// 短連結設定（付款・睇單・評分三合一短網址）
const SHORT_LINKS_MAX_ROWS = 500;
const SHORT_LINK_TTL_DAYS = 90;

// 工作表名稱定義
const SHEET_USERS = 'Users';
const SHEET_BILLS = 'Bills';
const SHEET_ITEMS = 'Items';
const SHEET_SPLITS = 'Splits';
const SHEET_COLLEAGUES = 'Colleagues';
const SHEET_RATINGS = 'Ratings';
const SHEET_AUDIT_LOG = 'AuditLog';
const SHEET_SHORT_LINKS = 'ShortLinks';
const ALL_BACKUP_SHEETS = [
  SHEET_USERS,
  SHEET_BILLS,
  SHEET_ITEMS,
  SHEET_SPLITS,
  SHEET_COLLEAGUES,
  SHEET_RATINGS,
  SHEET_AUDIT_LOG,
  SHEET_SHORT_LINKS
];

// ==================== HTTP 入口點 ====================

/**
 * GET 請求：基本連線健康檢查（唔會洩漏任何記賬或帳號資料）
 */
function doGet() {
  return jsonResponse({
    ok: true,
    service: 'LunchSplit GAS Backend',
    version: '2.3.0-backup-cors-shortlinks',
    timestamp: new Date().toISOString(),
    message: '服務正常運作中（支援完整備份、Z.ai CORS 轉發及三合一短網址）。'
  });
}

/**
 * POST 請求：所有前端讀寫操作均經此入口
 * 前端必須用 Content-Type: text/plain;charset=utf-8 傳送 JSON 字串並加上 redirect: "follow"
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: 'EMPTY_BODY', message: '請求內容為空' });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonResponse({ ok: false, error: 'INVALID_JSON', message: '無法解析 JSON 格式：' + parseErr.message });
    }

    const action = payload.action;
    if (!action) {
      return jsonResponse({ ok: false, error: 'MISSING_ACTION', message: '缺少 action 參數' });
    }

    // 0. 公開短連結讀取入口（免登入，僅回傳該短代碼對應嘅公開付款／單據／評分頁資料）
    if (action === 'getShortLink') {
      ensureSheetsInitialized();
      const shortData = handleGetShortLink(payload);
      if (!shortData) {
        return jsonResponse({ ok: false, error: 'NOT_FOUND', message: '找不到此短連結或連結已過期' });
      }
      return jsonResponse({ ok: true, data: shortData });
    }

    // 1. 公開評分提交入口（免登入，僅限為已存在嘅 billId 寫入 1-5 星評分，絕不回傳私人資料）
    if (action === 'submitPublicRatings') {
      const pubLock = LockService.getScriptLock();
      if (!pubLock.tryLock(20000)) {
        return jsonResponse({ ok: false, error: 'LOCK_TIMEOUT', message: '系統忙碌中，請稍後重試' });
      }
      try {
        ensureSheetsInitialized();
        const res = handleSubmitPublicRatings(payload);
        return jsonResponse({ ok: true, data: res });
      } finally {
        pubLock.releaseLock();
      }
    }

    // 2. 帳號密碼登入（免 Session Token）
    if (action === 'login') {
      const loginLock = LockService.getScriptLock();
      if (!loginLock.tryLock(20000)) {
        return jsonResponse({ ok: false, error: 'LOCK_TIMEOUT', message: '系統忙碌中，請稍後重試' });
      }
      try {
        ensureSheetsInitialized();
        const loginRes = handleLogin(payload);
        if (!loginRes.ok) {
          return jsonResponse(loginRes);
        }
        return jsonResponse({ ok: true, data: loginRes.data });
      } finally {
        loginLock.releaseLock();
      }
    }

    // 3. 登出（撤銷目前 Session Token）
    if (action === 'logout') {
      const logoutLock = LockService.getScriptLock();
      if (logoutLock.tryLock(15000)) {
        try {
          ensureSheetsInitialized();
          handleLogout(payload);
        } finally {
          logoutLock.releaseLock();
        }
      }
      return jsonResponse({ ok: true, message: '已登出' });
    }

    // 3b. 忘記密碼：寄送電郵 6 位數驗證碼（公開入口・具冷卻與次數限制）
    if (action === 'requestPasswordReset') {
      const resetLock = LockService.getScriptLock();
      if (!resetLock.tryLock(20000)) {
        return jsonResponse({ ok: false, error: 'LOCK_TIMEOUT', message: '系統忙碌中，請稍後重試' });
      }
      try {
        ensureSheetsInitialized();
        const resetRes = handleRequestPasswordReset(payload);
        return jsonResponse({ ok: true, data: resetRes });
      } finally {
        resetLock.releaseLock();
      }
    }

    // 3c. 忘記密碼：以電郵驗證碼或個人復原碼完成重設（公開入口・防暴力破解）
    if (action === 'completePasswordReset') {
      const resetLock = LockService.getScriptLock();
      if (!resetLock.tryLock(20000)) {
        return jsonResponse({ ok: false, error: 'LOCK_TIMEOUT', message: '系統忙碌中，請稍後重試' });
      }
      try {
        ensureSheetsInitialized();
        const doneRes = handleCompletePasswordReset(payload);
        return jsonResponse({ ok: true, data: doneRes });
      } finally {
        resetLock.releaseLock();
      }
    }

    // 4. 其餘所有操作必須驗證 Session Token
    ensureSheetsInitialized();
    const auth = authenticateSession(payload);
    if (!auth.ok) {
      return jsonResponse(auth);
    }

    const currentUser = auth.user;

    // 唯讀操作
    if (action === 'ping') {
      return jsonResponse({
        ok: true,
        message: '連線及登入狀態驗證成功！',
        user: sanitizeUser(currentUser),
        spreadsheetUrl: currentUser.role === 'admin' ? SpreadsheetApp.getActiveSpreadsheet().getUrl() : '',
        hasServerGeminiKey: Boolean(PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY'))
      });
    }

    if (action === 'getAllData') {
      const data = readAllData(currentUser.username);
      data.user = sanitizeUser(currentUser);
      data.sharedAiEnabled = Boolean(readSharedAiConfig().apiKey);
      return jsonResponse({ ok: true, data: data });
    }

    if (action === 'ocrReceipt') {
      const ocrResult = handleServerSideOcr(payload, currentUser);
      return jsonResponse({ ok: true, data: ocrResult });
    }

    if (action === 'adminGetSharedAiStatus') {
      if (currentUser.role !== 'admin') {
        return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以檢視團隊共用 AI 設定' });
      }
      const aiStatus = handleAdminGetSharedAiStatus();
      return jsonResponse({ ok: true, data: aiStatus });
    }

    if (action === 'adminListUsers') {
      if (currentUser.role !== 'admin') {
        return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以檢視帳號列表' });
      }
      const users = handleAdminListUsers();
      return jsonResponse({ ok: true, data: { users: users } });
    }

    if (action === 'adminListAuditLogs') {
      if (currentUser.role !== 'admin') {
        return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以檢視稽核日誌' });
      }
      const logs = handleAdminListAuditLogs(payload);
      return jsonResponse({ ok: true, data: { logs: logs } });
    }

    if (action === 'adminGetBackupStatus') {
      if (currentUser.role !== 'admin') {
        return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以檢視備份設定與歷史' });
      }
      const status = handleAdminGetBackupStatus();
      return jsonResponse({ ok: true, data: status });
    }

    if (action === 'adminExportBackupJson') {
      if (currentUser.role !== 'admin') {
        return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以匯出完整系統備份' });
      }
      const exported = handleAdminExportBackupJson(currentUser);
      return jsonResponse({ ok: true, data: exported });
    }

    // 寫入類操作使用 LockService 防併發衝突
    const lock = LockService.getScriptLock();
    const hasLock = lock.tryLock(25000);
    if (!hasLock) {
      return jsonResponse({ ok: false, error: 'LOCK_TIMEOUT', message: '系統忙碌中，請稍後重試' });
    }

    try {
      switch (action) {
        case 'saveBill': {
          const savedBill = handleSaveBill(payload, currentUser.username);
          return jsonResponse({ ok: true, data: savedBill });
        }
        case 'toggleSplitPaid': {
          const updated = handleToggleSplitPaid(payload, currentUser.username);
          return jsonResponse({ ok: true, data: updated });
        }
        case 'markColleagueAllPaid': {
          const result = handleMarkColleagueAllPaid(payload, currentUser.username);
          return jsonResponse({ ok: true, data: result });
        }
        case 'deleteBill': {
          const deleted = handleDeleteBill(payload, currentUser.username);
          return jsonResponse({ ok: true, data: deleted });
        }
        case 'saveColleagues': {
          const colleagues = handleSaveColleagues(payload, currentUser.username);
          return jsonResponse({ ok: true, data: colleagues });
        }
        case 'createShortLink': {
          const createdLink = handleCreateShortLink(payload, currentUser.username);
          return jsonResponse({ ok: true, data: createdLink });
        }
        case 'changePassword': {
          const changed = handleChangePassword(payload, currentUser);
          return jsonResponse({ ok: true, data: changed });
        }
        case 'saveAccountRecovery': {
          const rec = handleSaveAccountRecovery(payload, currentUser);
          return jsonResponse({ ok: true, data: rec });
        }
        case 'savePaymentSettings': {
          const payRes = handleSavePaymentSettings(payload, currentUser);
          return jsonResponse({ ok: true, data: payRes });
        }
        case 'adminCreateUser': {
          if (currentUser.role !== 'admin') {
            return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以建立新帳號' });
          }
          const created = handleAdminCreateUser(payload, currentUser);
          return jsonResponse({ ok: true, data: created });
        }
        case 'adminUpdateUser': {
          if (currentUser.role !== 'admin') {
            return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以修改帳號' });
          }
          const updatedUser = handleAdminUpdateUser(payload, currentUser);
          return jsonResponse({ ok: true, data: updatedUser });
        }
        case 'adminSaveBackupSettings': {
          if (currentUser.role !== 'admin') {
            return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以修改自動備份設定' });
          }
          const saved = handleAdminSaveBackupSettings(payload, currentUser);
          return jsonResponse({ ok: true, data: saved });
        }
        case 'adminRunBackup': {
          if (currentUser.role !== 'admin') {
            return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以執行完整雲端備份' });
          }
          const backupRes = handleAdminRunBackup(payload, currentUser);
          return jsonResponse({ ok: true, data: backupRes });
        }
        case 'adminRestoreFromDrive': {
          if (currentUser.role !== 'admin') {
            return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以還原雲端備份' });
          }
          const restored = handleAdminRestoreFromDrive(payload, currentUser);
          return jsonResponse({ ok: true, data: restored });
        }
        case 'adminRestoreFromJson': {
          if (currentUser.role !== 'admin') {
            return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以上傳並還原完整備份' });
          }
          const restored = handleAdminRestoreFromJson(payload, currentUser);
          return jsonResponse({ ok: true, data: restored });
        }
        case 'adminSaveSharedAiConfig': {
          if (currentUser.role !== 'admin') {
            return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只有管理員可以修改團隊共用 AI Key 設定' });
          }
          const savedAi = handleAdminSaveSharedAiConfig(payload, currentUser);
          return jsonResponse({ ok: true, data: savedAi });
        }
        default:
          return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', message: '不支援的 action：' + action });
      }
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: 'SERVER_ERROR',
      message: err && err.message ? err.message : String(err)
    });
  }
}

// ==================== 初始化與自動升級工作表 ====================

/**
 * 首次手動執行測試用：喺 Apps Script 編輯器揀選 setupSheets 並按「執行」，
 * 可一次過授權 Drive + Sheets 並預先建立所有工作表（含 Users 及預設 admin 帳號）。
 */
function setupSheets() {
  ensureSheetsInitialized();
  getOrCreateReceiptFolder();
  Logger.log('工作表（含 Users 多帳號表）及 Receipt_Images 資料夾初始化完成！');
}

/**
 * 一鍵授權自動備份觸發器（ScriptApp）並立即同步已儲存嘅備份排程。
 */
function authorizeBackupTriggers() {
  const cfg = readBackupConfig();
  const res = syncScheduledBackupTrigger(cfg);
  Logger.log('自動備份觸發器授權及同步完成：' + JSON.stringify({ autoEnabled: cfg.autoEnabled, frequency: cfg.frequency, hour: cfg.hour, triggerActive: res.triggerActive }));
  return res;
}

/**
 * 一鍵授權忘記密碼寄信權限（MailApp / script.send_mail）。
 */
function authorizeEmailReset() {
  const remaining = MailApp.getRemainingDailyQuota();
  Logger.log('電郵驗證碼寄信授權完成！今日剩餘可寄信額度：' + remaining);
  return { remainingDailyQuota: remaining };
}

function getConfiguredPasscode() {
  const prop = PropertiesService.getScriptProperties().getProperty('PASSCODE');
  return prop ? prop : DEFAULT_PASSCODE;
}

function ensureSheetsInitialized() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  ensureSheetWithHeaders(ss, SHEET_USERS, [
    'username',
    'displayName',
    'role',
    'passwordHash',
    'active',
    'sessionToken',
    'sessionExpiresAt',
    'createdAt',
    'updatedAt',
    'email',
    'recoveryHash',
    'paymentConfigJson'
  ]);

  ensureSheetWithHeaders(ss, SHEET_BILLS, [
    'billId',
    'date',
    'restaurantName',
    'subtotal',
    'serviceChargeRate',
    'serviceChargeAmount',
    'discountType',
    'discountValue',
    'discountAmount',
    'totalAmount',
    'payerName',
    'receiptUrl',
    'receiptFileId',
    'notes',
    'createdAt',
    'updatedAt',
    'ownerId'
  ]);

  ensureSheetWithHeaders(ss, SHEET_ITEMS, [
    'itemId',
    'billId',
    'itemName',
    'qty',
    'unitPrice',
    'lineTotal',
    'dinersJson'
  ]);

  ensureSheetWithHeaders(ss, SHEET_SPLITS, [
    'splitId',
    'billId',
    'date',
    'restaurantName',
    'colleagueName',
    'isSelf',
    'foodSubtotal',
    'serviceChargeShare',
    'discountShare',
    'finalAmount',
    'paid',
    'paidAt',
    'itemsSummary'
  ]);

  ensureSheetWithHeaders(ss, SHEET_COLLEAGUES, [
    'name',
    'active',
    'createdAt',
    'ownerId'
  ]);

  ensureSheetWithHeaders(ss, SHEET_RATINGS, [
    'ratingId',
    'billId',
    'restaurantName',
    'colleagueName',
    'rating',
    'comment',
    'updatedAt'
  ]);

  ensureSheetWithHeaders(ss, SHEET_AUDIT_LOG, [
    'timestamp',
    'actor',
    'action',
    'status',
    'detail'
  ]);

  ensureSheetWithHeaders(ss, SHEET_SHORT_LINKS, [
    'code',
    'type',
    'payloadJson',
    'createdBy',
    'createdAt',
    'expiresAt'
  ]);

  ensureDefaultAdminUser(ss);
}

/**
 * 建立工作表表頭；若工作表已存在但缺少新版本欄位（例如 ownerId），自動於尾欄補上，唔影響原有資料。
 */
function ensureSheetWithHeaders(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }
  if (sheet.getLastRow() === 0) {
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setValues([headers]);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#0F766E');
    headerRange.setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
    return sheet;
  }

  // 自動補齊新增嘅尾欄表頭（向下相容升級）
  const lastCol = Math.max(1, sheet.getLastColumn());
  const existingHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });
  const missing = headers.filter(function (h) {
    return existingHeaders.indexOf(h) === -1;
  });
  if (missing.length > 0) {
    const startCol = lastCol + 1;
    const addRange = sheet.getRange(1, startCol, 1, missing.length);
    addRange.setValues([missing]);
    addRange.setFontWeight('bold');
    addRange.setBackground('#0F766E');
    addRange.setFontColor('#FFFFFF');
  }
  return sheet;
}

/**
 * 若 Users 工作表尚未有任何帳號，自動建立預設管理員帳號（admin），
 * 密碼直接沿用原有嘅 PASSCODE（並以 SHA-256 + 隨機鹽值加密儲存）。
 */
function ensureDefaultAdminUser(ss) {
  const usersSheet = ss.getSheetByName(SHEET_USERS);
  if (!usersSheet || usersSheet.getLastRow() >= 2) return;

  const initialPass = String(getConfiguredPasscode() || DEFAULT_PASSCODE).trim() || DEFAULT_PASSCODE;
  const nowIso = new Date().toISOString();
  usersSheet.appendRow([
    DEFAULT_ADMIN_USERNAME,
    '我',
    'admin',
    hashPassword(initialPass),
    true,
    '',
    '',
    nowIso,
    nowIso
  ]);
}

// ==================== 密碼加密與帳號驗證 ====================

function normalizeUsername(raw) {
  return String(raw || '').trim().toLowerCase();
}

function normalizeOwnerId(raw) {
  const s = normalizeUsername(raw);
  return s || DEFAULT_ADMIN_USERNAME;
}

function bytesToHex(bytes) {
  return bytes.map(function (b) {
    const v = b < 0 ? b + 256 : b;
    return (v < 16 ? '0' : '') + v.toString(16);
  }).join('');
}

function sha256Hex(str) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(str), Utilities.Charset.UTF_8);
  return bytesToHex(digest);
}

function hashPassword(plainPassword) {
  const salt = Utilities.getUuid().replace(/-/g, '').slice(0, 24);
  const hash = sha256Hex(salt + ':' + String(plainPassword));
  return 'sha256$' + salt + '$' + hash;
}

/**
 * 驗證密碼；同時支援管理員直接喺 Google Sheet 輸入明文密碼，首次登入時自動升級為雜湊。
 */
function verifyPasswordAgainstStored(plainPassword, storedValue) {
  const plain = String(plainPassword || '');
  const stored = String(storedValue || '').trim();
  if (!plain || !stored) {
    return { ok: false, needsUpgrade: false };
  }

  if (stored.indexOf('sha256$') === 0) {
    const parts = stored.split('$');
    if (parts.length !== 3) return { ok: false, needsUpgrade: false };
    const salt = parts[1];
    const expectedHash = parts[2];
    const actualHash = sha256Hex(salt + ':' + plain);
    return { ok: timingSafeEqual(actualHash, expectedHash), needsUpgrade: false };
  }

  // 向下相容：管理員直接於 Google Sheet 輸入明文密碼 -> 首次登入驗證成功後即自動加密覆寫
  return { ok: timingSafeEqual(plain, stored), needsUpgrade: true };
}

function generateSessionToken() {
  return sha256Hex(Utilities.getUuid() + ':' + Utilities.getUuid() + ':' + Date.now() + ':' + Math.random());
}

function timingSafeEqual(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const len = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function normalizeEmail(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) || s.length > 120) return '';
  return s;
}

function maskEmail(email) {
  const s = normalizeEmail(email);
  if (!s) return '';
  const parts = s.split('@');
  const local = parts[0];
  const domain = parts[1];
  const maskedLocal = local.length <= 2 ? local[0] + '*' : local.slice(0, 2) + '***' + local.slice(-1);
  return maskedLocal + '@' + domain;
}

function sanitizeUserPaymentConfig(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const rawPayme = String(obj.paymeLink || '').trim().slice(0, 240);
  const paymeLink = /^https?:\/\//i.test(rawPayme) ? rawPayme : '';
  const rawType = String(obj.fpsType || '').trim();
  const fpsType = (rawType === 'fps_id' || rawType === 'mobile' || rawType === 'email') ? rawType : '';
  const fpsValue = fpsType ? sanitizeCellText(obj.fpsValue || '', 120) : '';
  const fpsBankCode = (fpsType === 'mobile' || fpsType === 'email')
    ? String(obj.fpsBankCode || '').replace(/[^\d]/g, '').slice(0, 3)
    : '';
  const fpsPayeeName = sanitizeCellText(obj.fpsPayeeName || '', 40);
  const includePayLink = obj.includePayLink !== false;
  const paymentNote = String(obj.paymentNote || '').trim().slice(0, 240);

  return {
    paymeLink: paymeLink,
    fpsType: fpsType,
    fpsValue: fpsValue,
    fpsBankCode: fpsBankCode,
    fpsPayeeName: fpsPayeeName,
    includePayLink: includePayLink,
    paymentNote: paymentNote
  };
}

function parseUserPaymentConfig(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    return sanitizeUserPaymentConfig(JSON.parse(s));
  } catch (e) {
    return null;
  }
}

function sanitizeUser(user) {
  return {
    username: user.username,
    displayName: user.displayName || user.username,
    role: user.role === 'admin' ? 'admin' : 'user',
    email: user.email || '',
    hasRecoveryCode: Boolean(user.recoveryHash),
    paymentConfig: user.paymentConfig || null
  };
}

function getAllUserRecords() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_USERS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const data = sheet.getDataRange().getValues();
  const out = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const username = normalizeUsername(row[0]);
    if (!username) continue;
    out.push({
      rowIndex: i + 1,
      username: username,
      displayName: String(row[1] || username).trim(),
      role: String(row[2] || 'user').trim().toLowerCase() === 'admin' ? 'admin' : 'user',
      passwordHash: String(row[3] || ''),
      active: row[4] === '' ? true : toBoolean(row[4]),
      sessionToken: String(row[5] || '').trim(),
      sessionExpiresAt: String(row[6] || '').trim(),
      createdAt: String(row[7] || ''),
      updatedAt: String(row[8] || ''),
      email: normalizeEmail(row[9] || ''),
      recoveryHash: String(row[10] || '').trim(),
      paymentConfig: parseUserPaymentConfig(row[11] || '')
    });
  }
  return out;
}

function handleLogin(payload) {
  const username = normalizeUsername(payload.username);
  const password = String(payload.password || '');

  if (!username || !password) {
    return { ok: false, error: 'INVALID_INPUT', message: '請輸入帳號名稱同密碼。' };
  }

  // 每帳號獨立防暴力破解鎖定
  const cache = CacheService.getScriptCache();
  const lockKey = 'auth_lock_until_' + username;
  const failKey = 'auth_fail_count_' + username;
  const lockUntilStr = cache.get(lockKey);
  const nowMs = Date.now();

  if (lockUntilStr && nowMs < Number(lockUntilStr)) {
    const remainMins = Math.max(1, Math.ceil((Number(lockUntilStr) - nowMs) / 60000));
    appendAuditLog(username, 'login', 'LOCKED_OUT', '帳號鎖定中嘗試登入（剩餘約 ' + remainMins + ' 分鐘）');
    return {
      ok: false,
      error: 'LOCKED_OUT',
      message: '此帳號連續輸錯密碼次數過多，已暫時鎖定，請約 ' + remainMins + ' 分鐘後再試。'
    };
  }

  const users = getAllUserRecords();
  const user = users.find(function (u) { return u.username === username; });

  if (!user) {
    return recordLoginFailure(username, cache, failKey, lockKey, nowMs, '帳號不存在');
  }

  if (!user.active) {
    appendAuditLog(username, 'login', 'ACCOUNT_DISABLED', '已停用帳號嘗試登入');
    return {
      ok: false,
      error: 'ACCOUNT_DISABLED',
      message: '此帳號已被管理員停用，請聯絡管理員。'
    };
  }

  const passCheck = verifyPasswordAgainstStored(password, user.passwordHash);
  if (!passCheck.ok) {
    return recordLoginFailure(username, cache, failKey, lockKey, nowMs, '密碼錯誤');
  }

  // 登入成功：清除失敗計數、簽發新 Session Token
  cache.remove(failKey);
  cache.remove(lockKey);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const usersSheet = ss.getSheetByName(SHEET_USERS);
  const token = generateSessionToken();
  const expiresIso = new Date(nowMs + SESSION_TTL_MS).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  if (passCheck.needsUpgrade) {
    usersSheet.getRange(user.rowIndex, 4).setValue(hashPassword(password));
  }
  usersSheet.getRange(user.rowIndex, 6, 1, 2).setValues([[token, expiresIso]]);
  usersSheet.getRange(user.rowIndex, 9).setValue(nowIso);

  appendAuditLog(username, 'login', 'SUCCESS', passCheck.needsUpgrade ? '登入成功（已自動加密初始密碼）' : '登入成功');

  return {
    ok: true,
    data: {
      user: sanitizeUser(user),
      sessionToken: token,
      sessionExpiresAt: expiresIso,
      spreadsheetUrl: user.role === 'admin' ? ss.getUrl() : '',
      hasServerGeminiKey: Boolean(PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY'))
    }
  };
}

function recordLoginFailure(username, cache, failKey, lockKey, nowMs, reason) {
  const prevFails = Number(cache.get(failKey) || 0);
  const nextFails = prevFails + 1;

  if (nextFails >= MAX_FAILED_ATTEMPTS) {
    const unlockAt = nowMs + LOCKOUT_SECONDS * 1000;
    cache.put(lockKey, String(unlockAt), LOCKOUT_SECONDS);
    cache.remove(failKey);
    appendAuditLog(username, 'login', 'LOCKED_OUT', (reason || '驗證失敗') + '，達 ' + MAX_FAILED_ATTEMPTS + ' 次觸發鎖定');
    return {
      ok: false,
      error: 'LOCKED_OUT',
      message: '連續輸錯 ' + MAX_FAILED_ATTEMPTS + ' 次密碼，此帳號已自動鎖定 ' + Math.round(LOCKOUT_SECONDS / 60) + ' 分鐘。'
    };
  }

  cache.put(failKey, String(nextFails), LOCKOUT_SECONDS);
  const remain = MAX_FAILED_ATTEMPTS - nextFails;
  appendAuditLog(username, 'login', 'FAILED', (reason || '驗證失敗') + '（第 ' + nextFails + ' 次）');
  return {
    ok: false,
    error: 'UNAUTHORIZED',
    message: '帳號或密碼錯誤（剩餘 ' + remain + ' 次機會）。'
  };
}

function handleLogout(payload) {
  const token = String(payload.sessionToken || '').trim();
  if (!token) return;
  const users = getAllUserRecords();
  const matched = users.find(function (u) {
    return u.sessionToken && timingSafeEqual(u.sessionToken, token);
  });
  if (!matched) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_USERS);
  sheet.getRange(matched.rowIndex, 6, 1, 2).setValues([['', '']]);
  appendAuditLog(matched.username, 'logout', 'SUCCESS', '主動登出並撤銷 Session');
}

function authenticateSession(payload) {
  const token = String(payload.sessionToken || '').trim();
  if (!token) {
    if (payload.passcode) {
      return {
        ok: false,
        error: 'UNAUTHORIZED',
        message: '系統已升級為多帳號登入，請輸入帳號名稱（預設 admin）及密碼重新登入。'
      };
    }
    return {
      ok: false,
      error: 'UNAUTHORIZED',
      message: '請先登入帳號。'
    };
  }

  const users = getAllUserRecords();
  const matched = users.find(function (u) {
    return u.sessionToken && timingSafeEqual(u.sessionToken, token);
  });

  if (!matched) {
    return {
      ok: false,
      error: 'UNAUTHORIZED',
      message: '登入憑證無效或已於其他裝置登出，請重新登入。'
    };
  }

  if (!matched.active) {
    return {
      ok: false,
      error: 'ACCOUNT_DISABLED',
      message: '此帳號已被停用，請聯絡管理員。'
    };
  }

  const expMs = matched.sessionExpiresAt ? Date.parse(matched.sessionExpiresAt) : 0;
  if (!expMs || isNaN(expMs) || Date.now() > expMs) {
    return {
      ok: false,
      error: 'UNAUTHORIZED',
      message: '登入已過期，請重新輸入帳號及密碼登入。'
    };
  }

  return { ok: true, user: matched };
}

/**
 * 緊急解鎖用：若你不小心自己試錯 5 次被鎖定，可喺 Apps Script 編輯器揀選此函式按「執行」即時解鎖。
 */
function resetAuthLockout(username) {
  const cache = CacheService.getScriptCache();
  const target = normalizeUsername(username || DEFAULT_ADMIN_USERNAME);
  cache.remove('auth_fail_count');
  cache.remove('auth_lock_until');
  cache.remove('auth_fail_count_' + target);
  cache.remove('auth_lock_until_' + target);
  Logger.log('已解除帳號「' + target + '」嘅密碼錯誤鎖定狀態！');
}

// ==================== 個人密碼修改 & 管理員帳號管理 ====================

function handleChangePassword(payload, currentUser) {
  const currentPassword = String(payload.currentPassword || '');
  const newPassword = String(payload.newPassword || '');

  if (!currentPassword || !newPassword) {
    throw new Error('請輸入目前密碼同新密碼');
  }
  if (newPassword.length < 6) {
    throw new Error('新密碼至少需要 6 個字元');
  }

  const check = verifyPasswordAgainstStored(currentPassword, currentUser.passwordHash);
  if (!check.ok) {
    appendAuditLog(currentUser.username, 'changePassword', 'FAILED', '目前密碼驗證失敗');
    throw new Error('目前密碼不正確');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_USERS);
  const newToken = generateSessionToken();
  const nowMs = Date.now();
  const expiresIso = new Date(nowMs + SESSION_TTL_MS).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  sheet.getRange(currentUser.rowIndex, 4).setValue(hashPassword(newPassword));
  sheet.getRange(currentUser.rowIndex, 6, 1, 2).setValues([[newToken, expiresIso]]);
  sheet.getRange(currentUser.rowIndex, 9).setValue(nowIso);

  appendAuditLog(currentUser.username, 'changePassword', 'SUCCESS', '已更新個人密碼並重新簽發 Session');

  return {
    sessionToken: newToken,
    sessionExpiresAt: expiresIso,
    message: '密碼已更新！'
  };
}

// ==================== 忘記密碼：電郵 6 位數驗證碼 ＋ 個人復原碼雙保險 ====================

function normalizeRecoveryCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function generateFormattedRecoveryCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = function () {
    let s = '';
    for (let i = 0; i < 4; i++) {
      s += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return s;
  };
  return 'LS-' + seg() + '-' + seg() + '-' + seg();
}

function findActiveUserByIdentifier(identifier) {
  const raw = String(identifier || '').trim().toLowerCase();
  if (!raw) return null;
  const users = getAllUserRecords();
  for (let i = 0; i < users.length; i++) {
    const u = users[i];
    if (!u.active) continue;
    if (u.username === raw || (u.email && u.email === raw)) {
      return u;
    }
  }
  return null;
}

function handleSaveAccountRecovery(payload, currentUser) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_USERS);
  const nowIso = new Date().toISOString();
  const changes = [];
  let newRecoveryCode = '';

  if (payload.email !== undefined) {
    const rawEmail = String(payload.email || '').trim();
    if (rawEmail) {
      const cleanEmail = normalizeEmail(rawEmail);
      if (!cleanEmail) {
        throw new Error('電郵地址格式不正確');
      }
      const allUsers = getAllUserRecords();
      if (allUsers.some(function (u) { return u.username !== currentUser.username && u.email === cleanEmail; })) {
        throw new Error('此電郵已被其他帳號綁定，請改用另一個電郵');
      }
      sheet.getRange(currentUser.rowIndex, 10).setValue(cleanEmail);
      currentUser.email = cleanEmail;
      changes.push('email');
    } else {
      sheet.getRange(currentUser.rowIndex, 10).setValue('');
      currentUser.email = '';
      changes.push('clearEmail');
    }
  }

  if (payload.generateRecoveryCode) {
    newRecoveryCode = generateFormattedRecoveryCode();
    const norm = normalizeRecoveryCode(newRecoveryCode);
    const hashed = hashPassword(norm);
    sheet.getRange(currentUser.rowIndex, 11).setValue(hashed);
    currentUser.recoveryHash = hashed;
    changes.push('recoveryCode');
  }

  sheet.getRange(currentUser.rowIndex, 9).setValue(nowIso);
  appendAuditLog(currentUser.username, 'saveAccountRecovery', 'SUCCESS', changes.join(', ') || 'noop');

  return {
    user: sanitizeUser(currentUser),
    recoveryCode: newRecoveryCode
  };
}

function handleSavePaymentSettings(payload, currentUser) {
  const incoming = (payload && payload.paymentConfig && typeof payload.paymentConfig === 'object')
    ? payload.paymentConfig
    : payload;
  const cleanCfg = sanitizeUserPaymentConfig(incoming || {});

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_USERS);
  const nowIso = new Date().toISOString();

  sheet.getRange(currentUser.rowIndex, 12).setValue(JSON.stringify(cleanCfg));
  sheet.getRange(currentUser.rowIndex, 9).setValue(nowIso);
  currentUser.paymentConfig = cleanCfg;

  appendAuditLog(
    currentUser.username,
    'savePaymentSettings',
    'SUCCESS',
    'payme=' + (cleanCfg.paymeLink ? 'SET' : 'EMPTY') + ', fps=' + (cleanCfg.fpsType || 'NONE')
  );

  return {
    user: sanitizeUser(currentUser),
    paymentConfig: cleanCfg
  };
}

function handleRequestPasswordReset(payload) {
  const identifier = String((payload && payload.identifier) || '').trim().toLowerCase();
  if (!identifier) {
    throw new Error('請輸入你嘅帳號名稱或已綁定電郵');
  }

  const cache = CacheService.getScriptCache();
  const rateKey = 'pwd_reset_cd_' + sha256Hex(identifier).slice(0, 16);
  if (cache.get(rateKey)) {
    throw new Error('剛剛已寄出驗證碼，請稍等 60 秒後再試');
  }

  const hourKey = 'pwd_reset_hr_' + sha256Hex(identifier).slice(0, 16);
  const hourCount = Number(cache.get(hourKey) || '0') || 0;
  if (hourCount >= 5) {
    throw new Error('1 小時內請求次數過多，請稍後再試或改用「個人復原碼」重設');
  }

  const user = findActiveUserByIdentifier(identifier);
  if (!user || !user.email) {
    appendAuditLog(identifier.slice(0, 40), 'requestPasswordReset', 'FAILED', '找不到帳號或尚未綁定電郵');
    throw new Error('此帳號尚未綁定電郵（或找不到此帳號）。你可以改用「個人復原碼」重設，或聯絡管理員協助重設。');
  }

  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = Date.now() + 15 * 60 * 1000;
  const otpRecord = {
    hash: hashPassword(otp),
    expiresAt: expiresAt,
    attempts: 0
  };

  try {
    const subject = '【飯腳數簿】重設密碼驗證碼：' + otp;
    const body = [
      'Hi ' + (user.displayName || user.username) + '，',
      '',
      '我們收到你嘅「飯腳數簿」重設密碼請求。',
      '',
      '你嘅一次性 6 位數驗證碼為：' + otp,
      '（15 分鐘內有效，請勿轉發畀其他人）',
      '',
      '帳號名稱：' + user.username,
      '',
      '如果呢次請求唔係你本人操作，請直接忽略此電郵，你嘅現有密碼唔會受影響。'
    ].join('\n');
    MailApp.sendEmail(user.email, subject, body);
  } catch (mailErr) {
    const msg = mailErr && mailErr.message ? mailErr.message : String(mailErr);
    appendAuditLog(user.username, 'requestPasswordReset', 'ERROR', '寄信失敗：' + msg.slice(0, 160));
    if (msg.indexOf('script.send_mail') > -1 || msg.indexOf('MailApp') > -1) {
      throw new Error('後端尚未授權寄信權限：請管理員喺 Apps Script 編輯器執行一次 authorizeEmailReset 完成一次性授權（或先改用「個人復原碼」重設）。');
    }
    throw new Error('寄送驗證碼電郵失敗：' + msg);
  }

  cache.put('pwd_reset_otp_' + user.username, JSON.stringify(otpRecord), 900);
  cache.put(rateKey, '1', 60);
  cache.put(hourKey, String(hourCount + 1), 3600);
  appendAuditLog(user.username, 'requestPasswordReset', 'SUCCESS', '已寄出 6 位數驗證碼至 ' + maskEmail(user.email));

  return {
    sent: true,
    maskedEmail: maskEmail(user.email),
    expiresInMinutes: 15
  };
}

function handleCompletePasswordReset(payload) {
  const identifier = String((payload && payload.identifier) || '').trim().toLowerCase();
  const method = String((payload && payload.method) || 'otp').trim().toLowerCase() === 'recovery' ? 'recovery' : 'otp';
  const codeRaw = String((payload && payload.code) || '').trim();
  const newPassword = String((payload && payload.newPassword) || '');

  if (!identifier) {
    throw new Error('請輸入帳號名稱或已綁定電郵');
  }
  if (!codeRaw) {
    throw new Error(method === 'recovery' ? '請輸入個人復原碼' : '請輸入電郵 6 位數驗證碼');
  }
  if (newPassword.length < 6) {
    throw new Error('新密碼至少需要 6 個字元');
  }

  const user = findActiveUserByIdentifier(identifier);
  if (!user) {
    appendAuditLog(identifier.slice(0, 40), 'completePasswordReset', 'FAILED', '找不到啟用中嘅帳號');
    throw new Error('帳號名稱／電郵或驗證碼不正確');
  }

  const cache = CacheService.getScriptCache();
  const lockKey = 'pwd_reset_lock_' + user.username;
  const failKey = 'pwd_reset_fail_' + user.username;
  const lockUntil = Number(cache.get(lockKey) || '0') || 0;
  if (lockUntil && Date.now() < lockUntil) {
    const mins = Math.max(1, Math.ceil((lockUntil - Date.now()) / 60000));
    throw new Error('驗證失敗次數過多，請於 ' + mins + ' 分鐘後再試');
  }

  const recordFailure = function (reason) {
    const fails = (Number(cache.get(failKey) || '0') || 0) + 1;
    cache.put(failKey, String(fails), 900);
    if (fails >= 5) {
      cache.put(lockKey, String(Date.now() + 15 * 60 * 1000), 900);
      cache.remove('pwd_reset_otp_' + user.username);
    }
    appendAuditLog(user.username, 'completePasswordReset', 'FAILED', reason + ' (method=' + method + ', fail=' + fails + ')');
  };

  if (method === 'otp') {
    const otpKey = 'pwd_reset_otp_' + user.username;
    const rawOtp = cache.get(otpKey);
    if (!rawOtp) {
      recordFailure('驗證碼不存在或已過期');
      throw new Error('驗證碼已過期或無效，請重新按「寄送驗證碼」');
    }
    let otpObj = null;
    try {
      otpObj = JSON.parse(rawOtp);
    } catch (e) {
      cache.remove(otpKey);
      throw new Error('驗證碼狀態無效，請重新申請');
    }
    if (!otpObj || !otpObj.hash || Date.now() > Number(otpObj.expiresAt || 0)) {
      cache.remove(otpKey);
      throw new Error('驗證碼已過期，請重新按「寄送驗證碼」');
    }
    const check = verifyPasswordAgainstStored(codeRaw.replace(/\s+/g, ''), otpObj.hash);
    if (!check.ok) {
      otpObj.attempts = (Number(otpObj.attempts) || 0) + 1;
      if (otpObj.attempts >= 5) {
        cache.remove(otpKey);
      } else {
        cache.put(otpKey, JSON.stringify(otpObj), 900);
      }
      recordFailure('電郵驗證碼不正確');
      throw new Error('驗證碼不正確，請檢查最新電郵（錯滿 5 次將自動作廢）');
    }
    cache.remove(otpKey);
  } else {
    if (!user.recoveryHash) {
      recordFailure('帳號未設定個人復原碼');
      throw new Error('此帳號尚未產生個人復原碼，請改用「電郵驗證碼」或聯絡管理員重設');
    }
    const normCode = normalizeRecoveryCode(codeRaw);
    const check = verifyPasswordAgainstStored(normCode, user.recoveryHash);
    if (!check.ok) {
      recordFailure('個人復原碼不正確');
      throw new Error('個人復原碼不正確，請核對後再試');
    }
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_USERS);
  const nowIso = new Date().toISOString();

  // 更新密碼、吊銷舊 Session、更新時間；如使用一次性復原碼則同時作廢舊復原碼
  sheet.getRange(user.rowIndex, 4).setValue(hashPassword(newPassword));
  sheet.getRange(user.rowIndex, 6, 1, 2).setValues([['', '']]);
  sheet.getRange(user.rowIndex, 9).setValue(nowIso);
  if (method === 'recovery') {
    sheet.getRange(user.rowIndex, 11).setValue('');
  }

  // 清除登入與重設鎖定
  cache.remove(failKey);
  cache.remove(lockKey);
  cache.remove('auth_lock_until_' + user.username);
  cache.remove('auth_fail_count_' + user.username);

  appendAuditLog(
    user.username,
    'completePasswordReset',
    'SUCCESS',
    '透過 ' + (method === 'recovery' ? '個人復原碼' : '電郵驗證碼') + ' 自助重設密碼'
  );

  return {
    username: user.username,
    usedRecoveryCode: method === 'recovery',
    message: method === 'recovery'
      ? '密碼已重設成功！舊復原碼已自動作廢，登入後建議去「設定」重新產生一組新復原碼。'
      : '密碼已重設成功！依家可以用新密碼登入。'
  };
}

function handleAdminListUsers() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const billRows = sheetToObjects(ss.getSheetByName(SHEET_BILLS));
  const billCounts = {};
  billRows.forEach(function (row) {
    if (!row.billId) return;
    const owner = normalizeOwnerId(row.ownerId);
    billCounts[owner] = (billCounts[owner] || 0) + 1;
  });

  return getAllUserRecords().map(function (u) {
    return {
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      active: u.active,
      email: u.email || '',
      hasRecoveryCode: Boolean(u.recoveryHash),
      billCount: billCounts[u.username] || 0,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt
    };
  });
}

function handleAdminListAuditLogs(payload) {
  const limit = Math.min(200, Math.max(10, Math.round(toNumber(payload && payload.limit, 80))));
  const filterMode = String((payload && payload.filter) || 'all').trim().toLowerCase();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_AUDIT_LOG);
  if (!sheet || sheet.getLastRow() < 2) return [];

  const rows = sheetToObjects(sheet);
  const out = [];
  // 由最新到最舊讀取
  for (let i = rows.length - 1; i >= 0 && out.length < limit; i--) {
    const r = rows[i];
    const status = String(r.status || '').trim();
    if (filterMode === 'alerts' && status === 'SUCCESS') {
      continue;
    }
    const ts = r.timestamp instanceof Date ? r.timestamp.toISOString() : String(r.timestamp || '');
    out.push({
      timestamp: ts,
      actor: String(r.actor || ''),
      action: String(r.action || ''),
      status: status,
      detail: String(r.detail || '')
    });
  }
  return out;
}

function handleAdminCreateUser(payload, currentUser) {
  const username = normalizeUsername(payload.username);
  const displayName = sanitizeCellText(payload.displayName || username, 40) || username;
  const password = String(payload.password || '');
  const role = String(payload.role || 'user').trim().toLowerCase() === 'admin' ? 'admin' : 'user';
  const rawEmail = String(payload.email || '').trim();
  const email = rawEmail ? normalizeEmail(rawEmail) : '';

  if (!/^[a-z0-9_.-]{2,30}$/.test(username)) {
    throw new Error('帳號名稱須為 2–30 位小寫英文、數字或符號 (._-)');
  }
  if (password.length < 6) {
    throw new Error('初始密碼至少需要 6 個字元');
  }
  if (rawEmail && !email) {
    throw new Error('重設電郵格式不正確');
  }

  const existing = getAllUserRecords();
  if (existing.some(function (u) { return u.username === username; })) {
    throw new Error('帳號「' + username + '」已存在，請改用其他名稱');
  }
  if (email && existing.some(function (u) { return u.email === email; })) {
    throw new Error('此電郵已被其他帳號使用');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_USERS);
  const nowIso = new Date().toISOString();

  sheet.appendRow([
    username,
    displayName,
    role,
    hashPassword(password),
    true,
    '',
    '',
    nowIso,
    nowIso,
    email,
    '',
    ''
  ]);

  appendAuditLog(currentUser ? currentUser.username : 'admin', 'adminCreateUser', 'SUCCESS', '建立帳號 ' + username + ' (role=' + role + ')');

  return {
    username: username,
    displayName: displayName,
    role: role,
    active: true,
    email: email,
    createdAt: nowIso
  };
}

function handleAdminUpdateUser(payload, currentUser) {
  const username = normalizeUsername(payload.username);
  if (!username) {
    throw new Error('缺少帳號名稱');
  }

  const users = getAllUserRecords();
  const target = users.find(function (u) { return u.username === username; });
  if (!target) {
    throw new Error('找不到帳號：' + username);
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_USERS);
  const nowIso = new Date().toISOString();
  const changes = [];

  if (payload.displayName !== undefined) {
    const cleanName = sanitizeCellText(payload.displayName, 40);
    if (cleanName) {
      sheet.getRange(target.rowIndex, 2).setValue(cleanName);
      target.displayName = cleanName;
      changes.push('displayName');
    }
  }

  if (payload.email !== undefined) {
    const rawEmail = String(payload.email || '').trim();
    if (rawEmail) {
      const cleanEmail = normalizeEmail(rawEmail);
      if (!cleanEmail) throw new Error('電郵地址格式不正確');
      if (users.some(function (u) { return u.username !== target.username && u.email === cleanEmail; })) {
        throw new Error('此電郵已被其他帳號使用');
      }
      sheet.getRange(target.rowIndex, 10).setValue(cleanEmail);
      target.email = cleanEmail;
      changes.push('email');
    } else {
      sheet.getRange(target.rowIndex, 10).setValue('');
      target.email = '';
      changes.push('clearEmail');
    }
  }

  if (payload.role !== undefined) {
    const nextRole = String(payload.role).toLowerCase() === 'admin' ? 'admin' : 'user';
    if (target.username === currentUser.username && nextRole !== 'admin') {
      throw new Error('唔可以取消自己嘅管理員權限');
    }
    sheet.getRange(target.rowIndex, 3).setValue(nextRole);
    target.role = nextRole;
    changes.push('role=' + nextRole);
  }

  if (payload.active !== undefined) {
    const nextActive = Boolean(payload.active);
    if (target.username === currentUser.username && !nextActive) {
      throw new Error('唔可以停用目前登入中嘅管理員帳號');
    }
    sheet.getRange(target.rowIndex, 5).setValue(nextActive);
    target.active = nextActive;
    changes.push('active=' + nextActive);
    if (!nextActive) {
      sheet.getRange(target.rowIndex, 6, 1, 2).setValues([['', '']]);
    }
  }

  if (payload.newPassword !== undefined && String(payload.newPassword).length > 0) {
    const newPass = String(payload.newPassword);
    if (newPass.length < 6) {
      throw new Error('新密碼至少需要 6 個字元');
    }
    sheet.getRange(target.rowIndex, 4).setValue(hashPassword(newPass));
    sheet.getRange(target.rowIndex, 6, 1, 2).setValues([['', '']]);
    changes.push('resetPassword');
  }

  sheet.getRange(target.rowIndex, 9).setValue(nowIso);
  appendAuditLog(currentUser.username, 'adminUpdateUser', 'SUCCESS', '更新 ' + username + ' (' + (changes.join(', ') || 'no-op') + ')');

  return {
    username: target.username,
    displayName: target.displayName,
    role: target.role,
    active: target.active,
    updatedAt: nowIso
  };
}

// ==================== 讀取資料（按帳號獨立隔離 + 共用餐廳庫） ====================

function parseBillMetaForCatalog(notes) {
  const raw = String(notes || '');
  let district = '';
  let rating = 0;
  let epay = '';

  const distMatch = raw.match(/\[地區:([^\]\n]+)\]/);
  if (distMatch) district = distMatch[1].trim();

  const rateMatch = raw.match(/\[評分:([1-5])\]/);
  if (rateMatch) rating = Number(rateMatch[1]);

  const epayMatch = raw.match(/\[電子支付:(可|否)\]/);
  if (epayMatch) epay = epayMatch[1] === '可' ? 'yes' : 'no';

  return { district: district, rating: rating, epay: epay };
}

function buildSharedRestaurantsCatalog(billRows, ratingsByBill) {
  const map = {};

  billRows.forEach(function (row) {
    if (!row.billId) return;
    const billId = String(row.billId);
    const name = String(row.restaurantName || '').trim();
    if (!name || name === '未命名餐廳') return;

    const meta = parseBillMetaForCatalog(row.notes);
    const bDate = formatDateValue(row.date);
    const publicRatings = ratingsByBill[billId] || [];

    if (!map[name]) {
      map[name] = {
        restaurantName: name,
        district: meta.district || '',
        epay: meta.epay || '',
        ratingSum: 0,
        ratingCount: 0,
        avgRating: 0,
        visits: 0,
        lastDate: bDate
      };
    }

    const rec = map[name];
    rec.visits++;
    if (meta.district && (!rec.district || bDate >= rec.lastDate)) {
      rec.district = meta.district;
    }
    if (meta.epay && (!rec.epay || bDate >= rec.lastDate)) {
      rec.epay = meta.epay;
    }
    if (meta.rating >= 1 && meta.rating <= 5) {
      rec.ratingSum += meta.rating;
      rec.ratingCount += 1;
    }
    publicRatings.forEach(function (pr) {
      if (pr.rating >= 1 && pr.rating <= 5) {
        rec.ratingSum += pr.rating;
        rec.ratingCount += 1;
      }
    });
    if (rec.ratingCount > 0) {
      rec.avgRating = Math.round((rec.ratingSum / rec.ratingCount) * 10) / 10;
    }
    if (bDate > rec.lastDate) rec.lastDate = bDate;
  });

  return Object.keys(map)
    .map(function (k) {
      const r = map[k];
      return {
        restaurantName: r.restaurantName,
        district: r.district,
        epay: r.epay,
        avgRating: r.avgRating,
        ratingCount: r.ratingCount,
        visits: r.visits,
        lastDate: r.lastDate
      };
    })
    .sort(function (a, b) {
      return (b.avgRating - a.avgRating) || (b.visits - a.visits);
    });
}

function readAllData(ownerId) {
  const targetOwner = normalizeOwnerId(ownerId);
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const billRows = sheetToObjects(ss.getSheetByName(SHEET_BILLS));
  const itemRows = sheetToObjects(ss.getSheetByName(SHEET_ITEMS));
  const splitRows = sheetToObjects(ss.getSheetByName(SHEET_SPLITS));
  const colleagueRows = sheetToObjects(ss.getSheetByName(SHEET_COLLEAGUES));
  const ratingRows = sheetToObjects(ss.getSheetByName(SHEET_RATINGS));

  // 聚合所有 Ratings（供共用餐廳庫及本人賬單使用）
  const ratingsByBill = {};
  ratingRows.forEach(function (row) {
    const billId = String(row.billId || '');
    const score = Math.round(toNumber(row.rating, 0));
    if (!billId || score < 1 || score > 5) return;
    if (!ratingsByBill[billId]) ratingsByBill[billId] = [];
    ratingsByBill[billId].push({
      id: String(row.ratingId || ''),
      billId: billId,
      restaurantName: String(row.restaurantName || ''),
      colleagueName: String(row.colleagueName || ''),
      rating: score,
      comment: String(row.comment || ''),
      updatedAt: String(row.updatedAt || '')
    });
  });

  // 全體共用餐廳庫（僅包含去識別化餐廳名稱、地區、電子支付、綜合評分及光顧次數）
  const sharedRestaurants = buildSharedRestaurantsCatalog(billRows, ratingsByBill);

  // 只篩選屬於目前登入帳號嘅 Bills
  const myBillRows = billRows.filter(function (row) {
    return Boolean(row.billId) && normalizeOwnerId(row.ownerId) === targetOwner;
  });
  const myBillIdSet = {};
  myBillRows.forEach(function (row) {
    myBillIdSet[String(row.billId)] = true;
  });

  // 只聚合屬於本人賬單嘅 Items 及 Splits
  const itemsByBill = {};
  itemRows.forEach(function (row) {
    const billId = String(row.billId || '');
    if (!billId || !myBillIdSet[billId]) return;
    if (!itemsByBill[billId]) itemsByBill[billId] = [];
    let diners = [];
    try {
      diners = row.dinersJson ? JSON.parse(row.dinersJson) : [];
    } catch (e) {
      diners = [];
    }
    itemsByBill[billId].push({
      id: String(row.itemId || ''),
      name: String(row.itemName || ''),
      qty: toNumber(row.qty, 1),
      unitPrice: toNumber(row.unitPrice, 0),
      lineTotal: toNumber(row.lineTotal, 0),
      diners: Array.isArray(diners) ? diners : []
    });
  });

  const splitsByBill = {};
  splitRows.forEach(function (row) {
    const billId = String(row.billId || '');
    if (!billId || !myBillIdSet[billId]) return;
    if (!splitsByBill[billId]) splitsByBill[billId] = [];
    splitsByBill[billId].push({
      id: String(row.splitId || ''),
      billId: billId,
      colleagueName: String(row.colleagueName || ''),
      isSelf: toBoolean(row.isSelf),
      foodSubtotal: toNumber(row.foodSubtotal, 0),
      serviceChargeShare: toNumber(row.serviceChargeShare, 0),
      discountShare: toNumber(row.discountShare, 0),
      finalAmount: toNumber(row.finalAmount, 0),
      paid: toBoolean(row.paid),
      paidAt: String(row.paidAt || ''),
      itemsSummary: String(row.itemsSummary || '')
    });
  });

  const bills = myBillRows
    .map(function (row) {
      const billId = String(row.billId);
      return {
        id: billId,
        date: formatDateValue(row.date),
        restaurantName: String(row.restaurantName || '未命名餐廳'),
        subtotal: toNumber(row.subtotal, 0),
        serviceChargeRate: toNumber(row.serviceChargeRate, 0),
        serviceChargeAmount: toNumber(row.serviceChargeAmount, 0),
        discountType: String(row.discountType || 'amount'),
        discountValue: toNumber(row.discountValue, 0),
        discountAmount: toNumber(row.discountAmount, 0),
        totalAmount: toNumber(row.totalAmount, 0),
        payerName: String(row.payerName || '我'),
        receiptUrl: String(row.receiptUrl || ''),
        receiptFileId: String(row.receiptFileId || ''),
        notes: String(row.notes || ''),
        createdAt: String(row.createdAt || ''),
        updatedAt: String(row.updatedAt || ''),
        ownerId: targetOwner,
        items: itemsByBill[billId] || [],
        splits: splitsByBill[billId] || [],
        ratings: ratingsByBill[billId] || []
      };
    })
    .sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (a.createdAt || '') < (b.createdAt || '') ? 1 : -1;
    });

  // 只篩選屬於目前帳號嘅 Colleagues
  const colleagues = colleagueRows
    .filter(function (row) {
      return Boolean(row.name) &&
        row.active !== false &&
        String(row.active).toUpperCase() !== 'FALSE' &&
        normalizeOwnerId(row.ownerId) === targetOwner;
    })
    .map(function (row) { return String(row.name).trim(); });

  return {
    bills: bills,
    colleagues: uniqueStrings(colleagues),
    sharedRestaurants: sharedRestaurants
  };
}

// ==================== 公開同事餐廳評分提交（免登入，限同枱同事 + 防洗版限流） ====================

function handleSubmitPublicRatings(payload) {
  const rawColleagueName = String(payload.colleagueName || '').trim().slice(0, 40);
  const inputRatings = Array.isArray(payload.ratings) ? payload.ratings : [];
  if (!rawColleagueName) {
    throw new Error('缺少同事名稱');
  }
  if (inputRatings.length === 0 || inputRatings.length > 25) {
    throw new Error('請至少為一間餐廳選擇 1 至 5 星評分');
  }

  // 1. 防洗版限流（全站 + 單一同事 5 分鐘滑動視窗）
  const cache = CacheService.getScriptCache();
  const globalKey = 'pub_rate_global_cnt';
  const personKey = 'pub_rate_col_' + sha256Hex(rawColleagueName.toLowerCase()).slice(0, 16);
  const globalCnt = Number(cache.get(globalKey) || 0);
  const personCnt = Number(cache.get(personKey) || 0);

  if (globalCnt >= PUBLIC_RATING_MAX_GLOBAL || personCnt >= PUBLIC_RATING_MAX_PER_COLLEAGUE) {
    appendAuditLog('public:' + rawColleagueName, 'submitPublicRatings', 'RATE_LIMITED', '超過公開評分頻率限制');
    throw new Error('提交評分次數過密，請約 5 分鐘後再試。');
  }
  cache.put(globalKey, String(globalCnt + 1), PUBLIC_RATING_WINDOW_SECONDS);
  cache.put(personKey, String(personCnt + 1), PUBLIC_RATING_WINDOW_SECONDS);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const billsSheet = ss.getSheetByName(SHEET_BILLS);
  const splitsSheet = ss.getSheetByName(SHEET_SPLITS);
  const ratingsSheet = ss.getSheetByName(SHEET_RATINGS);

  const validBills = {};
  sheetToObjects(billsSheet).forEach(function (b) {
    if (b.billId) {
      validBills[String(b.billId)] = String(b.restaurantName || '未命名餐廳');
    }
  });

  // 2. 核對同枱名單（只容許該張單 Splits 紀錄中真實有份食嘅同事評分）
  const validBillDiners = {};
  sheetToObjects(splitsSheet).forEach(function (sp) {
    const bId = String(sp.billId || '').trim();
    const cName = String(sp.colleagueName || '').trim();
    const isSelf = toBoolean(sp.isSelf);
    if (bId && cName && !isSelf) {
      validBillDiners[bId + '||' + cName] = true;
    }
  });

  const existingValues = ratingsSheet.getDataRange().getValues();
  const existingRowMap = {};
  for (let i = 1; i < existingValues.length; i++) {
    const key = String(existingValues[i][1]) + '||' + String(existingValues[i][3]);
    existingRowMap[key] = i + 1;
  }

  const safeColleagueName = sanitizeCellText(rawColleagueName, 40);
  const nowIso = new Date().toISOString();
  let savedCount = 0;

  inputRatings.forEach(function (item) {
    const billId = String(item.billId || '').trim();
    const score = Math.round(toNumber(item.rating, 0));
    const comment = sanitizeCellText(item.comment || '', 120);
    if (!billId || !validBills[billId] || score < 1 || score > 5) return;

    // 核對該同事確為該張單嘅同枱食客
    if (!validBillDiners[billId + '||' + rawColleagueName] && !validBillDiners[billId + '||' + safeColleagueName]) {
      return;
    }

    const restaurantName = sanitizeCellText(validBills[billId], 80);
    const key = billId + '||' + safeColleagueName;
    const rowIdx = existingRowMap[key];

    if (rowIdx) {
      ratingsSheet.getRange(rowIdx, 5, 1, 3).setValues([[score, comment, nowIso]]);
    } else {
      const ratingId = 'rate_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 10000);
      ratingsSheet.appendRow([ratingId, billId, restaurantName, safeColleagueName, score, comment, nowIso]);
      existingRowMap[key] = ratingsSheet.getLastRow();
    }
    savedCount++;
  });

  if (savedCount === 0) {
    appendAuditLog('public:' + rawColleagueName, 'submitPublicRatings', 'REJECTED', '未配對有效同枱賬單');
    throw new Error('未能配對有效嘅同枱餐廳賬單（請確認係用本人嘅追數評分連結，且賬單未被刪除）');
  }

  appendAuditLog('public:' + rawColleagueName, 'submitPublicRatings', 'SUCCESS', '已提交 ' + savedCount + ' 間餐廳評分');

  return {
    colleagueName: rawColleagueName,
    savedCount: savedCount,
    updatedAt: nowIso
  };
}

// ==================== 儲存單據 + 上傳相片到 Google Drive ====================

function getBillOwnerById(billsSheet, billId) {
  const rowIndex = findRowIndexByColumnValue(billsSheet, 1, billId);
  if (rowIndex <= 0) return { rowIndex: -1, ownerId: '' };
  const lastCol = Math.max(17, billsSheet.getLastColumn());
  const row = billsSheet.getRange(rowIndex, 1, 1, lastCol).getValues()[0];
  return {
    rowIndex: rowIndex,
    ownerId: normalizeOwnerId(row[16]),
    row: row
  };
}

function handleSaveBill(payload, ownerId) {
  const targetOwner = normalizeOwnerId(ownerId);
  const bill = payload.bill;
  if (!bill || !bill.id) {
    throw new Error('缺少有效的 bill 資料');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const billsSheet = ss.getSheetByName(SHEET_BILLS);
  const itemsSheet = ss.getSheetByName(SHEET_ITEMS);
  const splitsSheet = ss.getSheetByName(SHEET_SPLITS);

  // 若為編輯既有賬單，必須核對擁有者權限
  const existingInfo = getBillOwnerById(billsSheet, bill.id);
  const isUpdate = existingInfo.rowIndex > 0;
  if (isUpdate && existingInfo.ownerId !== targetOwner) {
    appendAuditLog(targetOwner, 'saveBill', 'FORBIDDEN', '嘗試修改其他帳號賬單 ' + bill.id);
    throw new Error('無權修改其他帳號的賬單');
  }

  const nowIso = new Date().toISOString();
  let receiptUrl = bill.receiptUrl || '';
  let receiptFileId = bill.receiptFileId || '';

  if (payload.receiptImage && payload.receiptImage.base64) {
    const uploaded = saveReceiptImageToDrive(
      payload.receiptImage.base64,
      payload.receiptImage.mimeType || 'image/jpeg',
      bill.date || nowIso.slice(0, 10),
      bill.restaurantName || 'receipt',
      bill.id
    );
    receiptUrl = uploaded.url;
    receiptFileId = uploaded.fileId;
  }

  let createdAt = bill.createdAt || nowIso;
  if (isUpdate) {
    const existingRow = existingInfo.row;
    if (!receiptUrl && existingRow[11]) receiptUrl = String(existingRow[11]);
    if (!receiptFileId && existingRow[12]) receiptFileId = String(existingRow[12]);
    if (existingRow[14]) createdAt = String(existingRow[14]);
    billsSheet.deleteRow(existingInfo.rowIndex);
    deleteRowsByColumnValue(itemsSheet, 2, bill.id);
    deleteRowsByColumnValue(splitsSheet, 2, bill.id);
  }

  const safeRestaurant = sanitizeCellText(bill.restaurantName || '未命名餐廳', 80) || '未命名餐廳';
  const safePayer = sanitizeCellText(bill.payerName || '我', 40) || '我';
  const safeNotes = sanitizeCellText(bill.notes || '', 500);

  // 寫入 Bills（含第 17 欄 ownerId）
  billsSheet.appendRow([
    bill.id,
    bill.date || nowIso.slice(0, 10),
    safeRestaurant,
    toNumber(bill.subtotal, 0),
    toNumber(bill.serviceChargeRate, 0),
    toNumber(bill.serviceChargeAmount, 0),
    bill.discountType || 'amount',
    toNumber(bill.discountValue, 0),
    toNumber(bill.discountAmount, 0),
    toNumber(bill.totalAmount, 0),
    safePayer,
    receiptUrl,
    receiptFileId,
    safeNotes,
    createdAt,
    nowIso,
    targetOwner
  ]);

  // 寫入 Items
  const items = Array.isArray(bill.items) ? bill.items : [];
  if (items.length > 0) {
    const itemRows = items.map(function (item, idx) {
      const qty = toNumber(item.qty, 1);
      const unitPrice = toNumber(item.unitPrice, 0);
      const lineTotal = round2(qty * unitPrice);
      return [
        item.id || (bill.id + '_item_' + (idx + 1)),
        bill.id,
        sanitizeCellText(item.name || '未命名項目', 100) || '未命名項目',
        qty,
        unitPrice,
        lineTotal,
        JSON.stringify(Array.isArray(item.diners) ? item.diners : [])
      ];
    });
    itemsSheet.getRange(itemsSheet.getLastRow() + 1, 1, itemRows.length, 7).setValues(itemRows);
  }

  // 寫入 Splits
  const splits = Array.isArray(bill.splits) ? bill.splits : [];
  if (splits.length > 0) {
    const splitRows = splits.map(function (sp, idx) {
      return [
        sp.id || (bill.id + '_split_' + (idx + 1)),
        bill.id,
        bill.date || nowIso.slice(0, 10),
        safeRestaurant,
        sanitizeCellText(sp.colleagueName || '', 40),
        Boolean(sp.isSelf),
        toNumber(sp.foodSubtotal, 0),
        toNumber(sp.serviceChargeShare, 0),
        toNumber(sp.discountShare, 0),
        toNumber(sp.finalAmount, 0),
        Boolean(sp.paid),
        sp.paidAt || (sp.paid ? nowIso : ''),
        sanitizeCellText(sp.itemsSummary || '', 300)
      ];
    });
    splitsSheet.getRange(splitsSheet.getLastRow() + 1, 1, splitRows.length, 13).setValues(splitRows);
  }

  // 自動將新出現嘅同事加入目前帳號嘅 Colleagues 名單
  const newNames = splits
    .filter(function (sp) { return !sp.isSelf && sp.colleagueName; })
    .map(function (sp) { return sanitizeCellText(sp.colleagueName, 40); });
  if (newNames.length > 0) {
    mergeColleaguesToSheet(newNames, targetOwner);
  }

  appendAuditLog(targetOwner, 'saveBill', 'SUCCESS', (isUpdate ? '更新' : '新增') + '賬單 ' + bill.id + ' (' + safeRestaurant + ')');

  return {
    id: bill.id,
    receiptUrl: receiptUrl,
    receiptFileId: receiptFileId,
    updatedAt: nowIso
  };
}

function saveReceiptImageToDrive(base64Data, mimeType, dateStr, restaurantName, billId) {
  const cleanBase64 = base64Data.indexOf(',') > -1 ? base64Data.split(',')[1] : base64Data;
  const decoded = Utilities.base64Decode(cleanBase64);
  const safeName = String(restaurantName || 'receipt')
    .replace(/[\\/:*?"<>|]/g, '_')
    .slice(0, 30);
  const ext = mimeType.indexOf('png') > -1 ? 'png' : 'jpg';
  const fileName = dateStr + '_' + safeName + '_' + String(billId).slice(-6) + '.' + ext;

  const blob = Utilities.newBlob(decoded, mimeType, fileName);
  const folder = getOrCreateReceiptFolder();
  const file = folder.createFile(blob);

  if (RECEIPT_ANYONE_WITH_LINK) {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  }

  const fileId = file.getId();
  return {
    fileId: fileId,
    url: 'https://drive.google.com/file/d/' + fileId + '/view',
    fileName: fileName
  };
}

function getOrCreateReceiptFolder() {
  const customFolderId = PropertiesService.getScriptProperties().getProperty('RECEIPT_FOLDER_ID');
  if (customFolderId) {
    try {
      return DriveApp.getFolderById(customFolderId);
    } catch (e) {}
  }

  const folders = DriveApp.getFoldersByName(RECEIPT_FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(RECEIPT_FOLDER_NAME);
}

// ==================== 收款狀態更新 & 刪除（均受帳號隔離保護） ====================

function handleToggleSplitPaid(payload, ownerId) {
  const targetOwner = normalizeOwnerId(ownerId);
  const billId = String(payload.billId || '');
  const colleagueName = String(payload.colleagueName || '');
  const paid = Boolean(payload.paid);
  if (!billId || !colleagueName) {
    throw new Error('缺少 billId 或 colleagueName');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const billsSheet = ss.getSheetByName(SHEET_BILLS);
  const existingInfo = getBillOwnerById(billsSheet, billId);
  if (existingInfo.rowIndex <= 0 || existingInfo.ownerId !== targetOwner) {
    throw new Error('找不到賬單或無權限修改此賬單收款狀態');
  }

  const sheet = ss.getSheetByName(SHEET_SPLITS);
  const values = sheet.getDataRange().getValues();
  const nowIso = paid ? new Date().toISOString() : '';
  let updatedCount = 0;

  for (let i = 1; i < values.length; i++) {
    if (String(values[i][1]) === billId && String(values[i][4]) === colleagueName) {
      sheet.getRange(i + 1, 11).setValue(paid);
      sheet.getRange(i + 1, 12).setValue(nowIso);
      updatedCount++;
    }
  }

  return { billId: billId, colleagueName: colleagueName, paid: paid, paidAt: nowIso, updatedCount: updatedCount };
}

function handleMarkColleagueAllPaid(payload, ownerId) {
  const targetOwner = normalizeOwnerId(ownerId);
  const colleagueName = String(payload.colleagueName || '');
  const paid = Boolean(payload.paid);
  if (!colleagueName) {
    throw new Error('缺少 colleagueName');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const billsSheet = ss.getSheetByName(SHEET_BILLS);
  const myBillIds = {};
  sheetToObjects(billsSheet).forEach(function (row) {
    if (row.billId && normalizeOwnerId(row.ownerId) === targetOwner) {
      myBillIds[String(row.billId)] = true;
    }
  });

  const sheet = ss.getSheetByName(SHEET_SPLITS);
  const values = sheet.getDataRange().getValues();
  const nowIso = paid ? new Date().toISOString() : '';
  let updatedCount = 0;

  for (let i = 1; i < values.length; i++) {
    const billId = String(values[i][1]);
    const isSelf = toBoolean(values[i][5]);
    if (myBillIds[billId] && !isSelf && String(values[i][4]) === colleagueName) {
      sheet.getRange(i + 1, 11).setValue(paid);
      sheet.getRange(i + 1, 12).setValue(nowIso);
      updatedCount++;
    }
  }

  return { colleagueName: colleagueName, paid: paid, paidAt: nowIso, updatedCount: updatedCount };
}

function handleDeleteBill(payload, ownerId) {
  const targetOwner = normalizeOwnerId(ownerId);
  const billId = String(payload.billId || '');
  if (!billId) {
    throw new Error('缺少 billId');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const billsSheet = ss.getSheetByName(SHEET_BILLS);
  const itemsSheet = ss.getSheetByName(SHEET_ITEMS);
  const splitsSheet = ss.getSheetByName(SHEET_SPLITS);
  const ratingsSheet = ss.getSheetByName(SHEET_RATINGS);

  const existingInfo = getBillOwnerById(billsSheet, billId);
  if (existingInfo.rowIndex <= 0) {
    return { billId: billId, deleted: true };
  }
  if (existingInfo.ownerId !== targetOwner) {
    appendAuditLog(targetOwner, 'deleteBill', 'FORBIDDEN', '嘗試刪除其他帳號賬單 ' + billId);
    throw new Error('無權刪除其他帳號的賬單');
  }

  const deletedRestaurant = String(existingInfo.row[2] || '');
  const fileId = String(existingInfo.row[12] || '');
  if (fileId) {
    try {
      DriveApp.getFileById(fileId).setTrashed(true);
    } catch (e) {}
  }
  billsSheet.deleteRow(existingInfo.rowIndex);

  deleteRowsByColumnValue(itemsSheet, 2, billId);
  deleteRowsByColumnValue(splitsSheet, 2, billId);
  if (ratingsSheet) deleteRowsByColumnValue(ratingsSheet, 2, billId);

  appendAuditLog(targetOwner, 'deleteBill', 'SUCCESS', '刪除賬單 ' + billId + (deletedRestaurant ? ' (' + deletedRestaurant + ')' : ''));

  return { billId: billId, deleted: true };
}

// ==================== 常用同事名單管理（按帳號獨立） ====================

function handleSaveColleagues(payload, ownerId) {
  const targetOwner = normalizeOwnerId(ownerId);
  const rawList = Array.isArray(payload.colleagues) ? uniqueStrings(payload.colleagues) : [];
  const list = uniqueStrings(rawList.map(function (n) { return sanitizeCellText(n, 40); }));
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_COLLEAGUES);

  // 保留其他帳號嘅同事名單，只替換目前帳號嘅紀錄
  const allRows = sheetToObjects(sheet);
  const keptRows = [];
  allRows.forEach(function (r) {
    if (!r.name) return;
    const rowOwner = normalizeOwnerId(r.ownerId);
    if (rowOwner !== targetOwner) {
      keptRows.push([sanitizeCellText(r.name, 40), r.active === '' ? true : toBoolean(r.active), String(r.createdAt || ''), rowOwner]);
    }
  });

  const nowIso = new Date().toISOString();
  list.forEach(function (name) {
    keptRows.push([name, true, nowIso, targetOwner]);
  });

  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(4, sheet.getLastColumn())).clearContent();
  }
  if (keptRows.length > 0) {
    sheet.getRange(2, 1, keptRows.length, 4).setValues(keptRows);
  }

  return list;
}

function mergeColleaguesToSheet(newNames, ownerId) {
  const targetOwner = normalizeOwnerId(ownerId);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_COLLEAGUES);
  const existing = sheetToObjects(sheet)
    .filter(function (r) { return normalizeOwnerId(r.ownerId) === targetOwner; })
    .map(function (r) { return String(r.name || '').trim(); });
  const existingSet = {};
  existing.forEach(function (n) { if (n) existingSet[n] = true; });

  const toAdd = uniqueStrings(newNames.map(function (n) { return sanitizeCellText(n, 40); }))
    .filter(function (n) { return n && !existingSet[n]; });
  if (toAdd.length === 0) return;

  const nowIso = new Date().toISOString();
  const rows = toAdd.map(function (name) { return [name, true, nowIso, targetOwner]; });
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, 4).setValues(rows);
}

// ==================== 後端代呼叫視覺 OCR（Gemini / 自訂 OpenAI 相容端點，免瀏覽器 CORS 限制） ====================

function extractJsonObjectServer(rawText) {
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

function handleServerSideOpenAiOcr(payload) {
  const endpoint = String(payload.endpoint || '').trim();
  const apiKey = String(payload.apiKey || '').trim();
  const model = String(payload.model || '').trim();
  const base64 = payload.imageBase64;
  const mimeType = payload.mimeType || 'image/jpeg';

  if (!endpoint || endpoint.indexOf('https://') !== 0) {
    throw new Error('自訂 API Endpoint URL 必須以 https:// 開頭');
  }
  if (!apiKey) {
    throw new Error('缺少自訂 AI 供應商嘅 API Key');
  }
  if (!model) {
    throw new Error('缺少模型 ID');
  }
  if (!base64) {
    throw new Error('缺少單據圖片資料');
  }

  const cleanBase64 = base64.indexOf(',') > -1 ? base64.split(',')[1] : base64;
  const promptText = String(payload.promptText || '').trim() || [
    '你係一位專精香港及亞洲餐廳收據嘅 OCR 記賬助手。請仔細分析呢張收據相片，並嚴格只輸出 JSON（不要加 markdown 代碼塊）。',
    'JSON 結構必須如下：',
    '{',
    '  "restaurantName": "餐廳名稱（若睇唔清請留空字串）",',
    '  "district": "餐廳所在香港地區（睇唔出留空字串）",',
    '  "epay": "若收據印有電子支付填 yes，只收現金填 no，睇唔出留空字串",',
    '  "date": "YYYY-MM-DD（若無日期請留空字串）",',
    '  "items": [{ "name": "食物或飲品名稱", "qty": 1, "unitPrice": 58 }],',
    '  "serviceChargeRate": 10,',
    '  "serviceChargeAmount": 0,',
    '  "discountAmount": 0,',
    '  "totalAmount": 0',
    '}'
  ].join('\n');

  const requestBody = {
    model: model,
    temperature: 0.1,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: promptText },
          {
            type: 'image_url',
            image_url: {
              url: 'data:' + mimeType + ';base64,' + cleanBase64
            }
          }
        ]
      }
    ]
  };

  const response = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + apiKey
    },
    payload: JSON.stringify(requestBody),
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  const bodyText = response.getContentText();
  if (code < 200 || code >= 300) {
    if (code === 401) throw new Error('API Key 無效或與 Endpoint 地區不符 (401)');
    if (code === 429) throw new Error('模型暫時繁忙或超過限流 (429)，請稍候再試');
    throw new Error('AI API 錯誤 (' + code + ')：' + bodyText.slice(0, 220));
  }

  const parsedResp = JSON.parse(bodyText);
  const msgObj = (parsedResp && parsedResp.choices && parsedResp.choices[0] && parsedResp.choices[0].message) || {};
  const content = msgObj.content;
  const rawText = Array.isArray(content)
    ? content.map(function (p) { return typeof p === 'string' ? p : (p && p.text) || ''; }).join('\n')
    : (content || msgObj.reasoning || msgObj.reasoning_content || '');

  if (!rawText) {
    throw new Error('AI 沒有回傳任何識別文字');
  }
  return extractJsonObjectServer(rawText);
}

function maskSecretPreview(secret) {
  const s = String(secret || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return s.slice(0, 6) + '••••' + s.slice(-4);
}

function readSharedAiConfig() {
  const props = PropertiesService.getScriptProperties();
  const sharedKey = String(props.getProperty('SHARED_AI_API_KEY') || '').trim();
  const legacyGeminiKey = String(props.getProperty('GEMINI_API_KEY') || '').trim();
  const apiKey = sharedKey || legacyGeminiKey;
  let provider = String(props.getProperty('SHARED_AI_PROVIDER') || '').trim().toLowerCase();
  if (!provider) {
    provider = sharedKey ? 'openrouter' : (legacyGeminiKey ? 'gemini' : 'openrouter');
  }
  if (provider !== 'openrouter' && provider !== 'gemini' && provider !== 'custom') {
    provider = 'openrouter';
  }
  const defaultModel = provider === 'gemini'
    ? 'gemini-2.5-flash'
    : (provider === 'custom' ? 'glm-4.6v-flash' : 'openrouter/free');
  const model = String(props.getProperty('SHARED_AI_MODEL') || '').trim() || defaultModel;
  const endpoint = String(props.getProperty('SHARED_AI_ENDPOINT') || '').trim();
  const limitRaw = props.getProperty('SHARED_AI_DAILY_LIMIT');
  const limitNum = limitRaw !== null && limitRaw !== '' ? Number(limitRaw) : 30;
  const dailyLimit = Number.isFinite(limitNum) && limitNum >= 0 ? Math.min(500, Math.floor(limitNum)) : 30;

  return {
    configured: Boolean(apiKey),
    apiKey: apiKey,
    provider: provider,
    endpoint: endpoint,
    model: model,
    dailyLimit: dailyLimit
  };
}

function handleAdminGetSharedAiStatus() {
  const cfg = readSharedAiConfig();
  return {
    configured: cfg.configured,
    provider: cfg.provider,
    endpoint: cfg.endpoint,
    model: cfg.model,
    dailyLimit: cfg.dailyLimit,
    keyPreview: maskSecretPreview(cfg.apiKey)
  };
}

function handleAdminSaveSharedAiConfig(payload, currentUser) {
  const props = PropertiesService.getScriptProperties();
  const providerRaw = String(payload.provider || 'openrouter').trim().toLowerCase();
  const provider = (providerRaw === 'gemini' || providerRaw === 'custom') ? providerRaw : 'openrouter';
  const endpoint = String(payload.endpoint || '').trim();
  const model = String(payload.model || '').trim();
  const limitNum = Number(payload.dailyLimit);
  const dailyLimit = Number.isFinite(limitNum) && limitNum >= 0 ? Math.min(500, Math.floor(limitNum)) : 30;
  const clearKey = Boolean(payload.clearKey);
  const incomingKey = String(payload.apiKey || '').trim();

  if (provider === 'custom' && !clearKey && endpoint && endpoint.indexOf('https://') !== 0) {
    throw new Error('自訂 API Endpoint 必須以 https:// 開頭');
  }

  if (clearKey) {
    props.deleteProperty('SHARED_AI_API_KEY');
    props.deleteProperty('GEMINI_API_KEY');
    appendAuditLog(currentUser.username, 'adminSaveSharedAiConfig', 'SUCCESS', '已移除後端團隊共用 AI Key');
    return handleAdminGetSharedAiStatus();
  }

  const updates = {
    SHARED_AI_PROVIDER: provider,
    SHARED_AI_ENDPOINT: endpoint,
    SHARED_AI_MODEL: model,
    SHARED_AI_DAILY_LIMIT: String(dailyLimit)
  };
  if (incomingKey) {
    updates.SHARED_AI_API_KEY = incomingKey;
  }
  props.setProperties(updates);

  const status = handleAdminGetSharedAiStatus();
  appendAuditLog(
    currentUser.username,
    'adminSaveSharedAiConfig',
    'SUCCESS',
    'provider=' + status.provider + ', model=' + status.model + ', limit=' + status.dailyLimit + ', key=' + (status.configured ? 'SET' : 'EMPTY')
  );
  return status;
}

function checkAndIncrementSharedAiQuota(username, dailyLimit) {
  if (!dailyLimit || dailyLimit <= 0) return;
  const tz = Session.getScriptTimeZone() || 'Asia/Hong_Kong';
  const dayKey = Utilities.formatDate(new Date(), tz, 'yyyyMMdd');
  const cacheKey = 'shared_ocr_' + dayKey + '_' + normalizeUsername(username || 'user');
  const cache = CacheService.getScriptCache();
  const current = Number(cache.get(cacheKey) || '0') || 0;
  if (current >= dailyLimit) {
    throw new Error('今日團隊共用 AI 識別次數已達上限（每日 ' + dailyLimit + ' 次），請明日再試或於「設定」填寫個人 API Key。');
  }
  cache.put(cacheKey, String(current + 1), 21600);
}

function handleServerSideOcr(payload, currentUser) {
  // 1. 若前端帶入用戶自己嘅 apiKey（例如 Z.ai CORS 代理轉發），直接轉發唔扣共用額度
  if (payload && payload.apiKey && (payload.provider === 'custom' || payload.endpoint)) {
    return handleServerSideOpenAiOcr(payload);
  }

  // 2. 否則使用後端隱藏嘅「團隊共用 AI Key」（ScriptProperties，完全唔會出現喺前端程式碼）
  const cfg = readSharedAiConfig();
  if (!cfg.apiKey) {
    throw new Error('後端尚未設定「團隊共用 AI Key」。請聯絡管理員於「設定」啟用團隊共用 AI，或自行填寫個人 API Key。');
  }

  const base64 = payload && payload.imageBase64;
  const mimeType = (payload && payload.mimeType) || 'image/jpeg';
  if (!base64) {
    throw new Error('缺少單據圖片資料');
  }

  checkAndIncrementSharedAiQuota(currentUser ? currentUser.username : 'user', cfg.dailyLimit);

  const customPrompt = String((payload && payload.promptText) || '').trim();

  if (cfg.provider === 'openrouter') {
    const endpoint = 'https://openrouter.ai/api/v1/chat/completions';
    const candidates = [cfg.model];
    if (cfg.model !== 'openrouter/free' && cfg.model.indexOf(':free') > -1) {
      candidates.push('openrouter/free');
    }
    let lastErr = null;
    for (let i = 0; i < candidates.length; i++) {
      try {
        const res = handleServerSideOpenAiOcr({
          endpoint: endpoint,
          apiKey: cfg.apiKey,
          model: candidates[i],
          imageBase64: base64,
          mimeType: mimeType,
          promptText: customPrompt
        });
        res._usedModel = candidates[i];
        res._sharedAi = true;
        return res;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('團隊共用 OpenRouter AI 暫時繁忙，請稍後再試');
  }

  if (cfg.provider === 'custom') {
    if (!cfg.endpoint) {
      throw new Error('管理員選擇了自訂端點但未填寫 Endpoint URL');
    }
    const res = handleServerSideOpenAiOcr({
      endpoint: cfg.endpoint,
      apiKey: cfg.apiKey,
      model: cfg.model,
      imageBase64: base64,
      mimeType: mimeType,
      promptText: customPrompt
    });
    res._usedModel = cfg.model;
    res._sharedAi = true;
    return res;
  }

  // Gemini provider
  const model = cfg.model || 'gemini-2.5-flash';
  const cleanBase64 = base64.indexOf(',') > -1 ? base64.split(',')[1] : base64;
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(cfg.apiKey);

  const promptText = customPrompt || [
    '你係一位專精香港及亞洲餐廳收據嘅 OCR 記賬助手。請仔細分析呢張收據相片，並嚴格只輸出 JSON（不要加 markdown 代碼塊）。',
    'JSON 結構必須如下：',
    '{',
    '  "restaurantName": "餐廳名稱（若睇唔清請留空字串）",',
    '  "district": "餐廳所在香港地區（睇唔出留空字串）",',
    '  "epay": "若收據印有電子支付填 yes，只收現金填 no，睇唔出留空字串",',
    '  "date": "YYYY-MM-DD（若無日期請留空字串）",',
    '  "items": [{ "name": "食物或飲品名稱", "qty": 1, "unitPrice": 58 }],',
    '  "serviceChargeRate": 10,',
    '  "serviceChargeAmount": 0,',
    '  "discountAmount": 0,',
    '  "totalAmount": 0',
    '}'
  ].join('\n');

  const requestBody = {
    contents: [
      {
        parts: [
          { text: promptText },
          {
            inline_data: {
              mime_type: mimeType,
              data: cleanBase64
            }
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json'
    }
  };

  const response = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(requestBody),
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  const bodyText = response.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Gemini API 錯誤 (' + code + ')：' + bodyText.slice(0, 300));
  }

  const parsedResp = JSON.parse(bodyText);
  const candidateText = parsedResp &&
    parsedResp.candidates &&
    parsedResp.candidates[0] &&
    parsedResp.candidates[0].content &&
    parsedResp.candidates[0].content.parts &&
    parsedResp.candidates[0].content.parts[0] &&
    parsedResp.candidates[0].content.parts[0].text;

  if (!candidateText) {
    throw new Error('Gemini API 未返回識別結果');
  }

  const parsed = extractJsonObjectServer(candidateText);
  parsed._usedModel = model;
  parsed._sharedAi = true;
  return parsed;
}

// ==================== 工具函式 ====================

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function sheetToObjects(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const result = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const obj = {};
    let hasValue = false;
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = row[j];
      if (row[j] !== '' && row[j] !== null && row[j] !== undefined) {
        hasValue = true;
      }
    }
    if (hasValue) result.push(obj);
  }
  return result;
}

function findRowIndexByColumnValue(sheet, colIndex1Based, targetVal) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  const colValues = sheet.getRange(2, colIndex1Based, lastRow - 1, 1).getValues();
  for (let i = 0; i < colValues.length; i++) {
    if (String(colValues[i][0]) === String(targetVal)) {
      return i + 2;
    }
  }
  return -1;
}

function deleteRowsByColumnValue(sheet, colIndex1Based, targetVal) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const colValues = sheet.getRange(2, colIndex1Based, lastRow - 1, 1).getValues();
  for (let i = colValues.length - 1; i >= 0; i--) {
    if (String(colValues[i][0]) === String(targetVal)) {
      sheet.deleteRow(i + 2);
    }
  }
}

function formatDateValue(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone() || 'Asia/Hong_Kong', 'yyyy-MM-dd');
  }
  return String(val).slice(0, 10);
}

function toNumber(val, fallback) {
  const num = Number(val);
  return isNaN(num) ? fallback : num;
}

function toBoolean(val) {
  if (typeof val === 'boolean') return val;
  return String(val).toUpperCase() === 'TRUE';
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function uniqueStrings(arr) {
  const seen = {};
  const out = [];
  arr.forEach(function (item) {
    const s = String(item || '').trim();
    if (s && !seen[s]) {
      seen[s] = true;
      out.push(s);
    }
  });
  return out;
}

/**
 * 防 Google Sheets 公式注入（Formula Injection）：
 * 若輸入文字以 =, +, -, @, Tab, CR 開頭，自動加上單引號前綴，強制試算表以純文字處理。
 */
function sanitizeCellText(val, maxLen) {
  let s = String(val === null || val === undefined ? '' : val).trim();
  if (maxLen && maxLen > 0 && s.length > maxLen) {
    s = s.slice(0, maxLen);
  }
  if (s && /^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  return s;
}

/**
 * 寫入稽核日誌到 AuditLog 工作表（容錯設計：寫入失敗絕不影響主業務流程）
 */
function appendAuditLog(actor, action, status, detail) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEET_AUDIT_LOG);
    if (!sheet) return;
    const nowIso = new Date().toISOString();
    sheet.appendRow([
      nowIso,
      sanitizeCellText(actor || 'anonymous', 60),
      sanitizeCellText(action || '', 40),
      sanitizeCellText(status || '', 30),
      sanitizeCellText(detail || '', 200)
    ]);
    // 超過上限時自動修剪最舊 200 筆，保持試算表流暢
    const lastRow = sheet.getLastRow();
    if (lastRow > AUDIT_LOG_MAX_ROWS + 200) {
      sheet.deleteRows(2, 200);
    }
  } catch (e) {
    // 忽略日誌寫入錯誤，避免阻斷正常記賬操作
  }
}

// ==================== 完整備份（Google Drive / 本機）與一鍵還原 ====================

/**
 * 支援貼入完整 Google Drive 資料夾網址或純 Folder ID，自動抽取純 ID
 */
function extractDriveFolderId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (m && m[1]) return m[1];
  const m2 = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m2 && m2[1]) return m2[1];
  return s.replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * 讀取已儲存嘅自動備份設定（ScriptProperties）
 */
function readBackupConfig() {
  const props = PropertiesService.getScriptProperties();
  const folderId = String(props.getProperty('BACKUP_FOLDER_ID') || '').trim();
  const autoEnabled = props.getProperty('BACKUP_AUTO_ENABLED') === 'true';
  const frequency = props.getProperty('BACKUP_FREQUENCY') === 'weekly' ? 'weekly' : 'daily';
  const hourRaw = Number(props.getProperty('BACKUP_HOUR'));
  const hour = Number.isFinite(hourRaw) && hourRaw >= 0 && hourRaw <= 23 ? Math.floor(hourRaw) : 3;
  const weekdayRaw = String(props.getProperty('BACKUP_WEEKDAY') || 'SUNDAY').toUpperCase();
  const validDays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
  const weekday = validDays.indexOf(weekdayRaw) !== -1 ? weekdayRaw : 'SUNDAY';
  const retentionRaw = Number(props.getProperty('BACKUP_RETENTION'));
  const retention = Number.isFinite(retentionRaw) && retentionRaw >= 0 ? Math.min(200, Math.floor(retentionRaw)) : 14;
  const includeSheetCopy = props.getProperty('BACKUP_INCLUDE_SHEET_COPY') !== 'false';

  return {
    folderId: folderId,
    autoEnabled: autoEnabled,
    frequency: frequency,
    hour: hour,
    weekday: weekday,
    retention: retention,
    includeSheetCopy: includeSheetCopy,
    lastAt: props.getProperty('BACKUP_LAST_AT') || '',
    lastStatus: props.getProperty('BACKUP_LAST_STATUS') || '',
    lastFileUrl: props.getProperty('BACKUP_LAST_FILE_URL') || '',
    lastSummary: props.getProperty('BACKUP_LAST_SUMMARY') || ''
  };
}

/**
 * 取得或建立備份目標資料夾（優先使用管理員指定 Folder ID）
 */
function getOrCreateBackupFolder(folderIdOverride, strictValidate) {
  const cfg = readBackupConfig();
  const targetId = extractDriveFolderId(folderIdOverride !== undefined ? folderIdOverride : cfg.folderId);
  if (targetId) {
    try {
      return DriveApp.getFolderById(targetId);
    } catch (err) {
      if (strictValidate) {
        throw new Error('無法存取指定嘅 Google Drive 資料夾（ID: ' + targetId + '），請確認 ID 正確且你嘅 Google 帳號有編輯權限。');
      }
    }
  }
  const folders = DriveApp.getFoldersByName(DEFAULT_BACKUP_FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(DEFAULT_BACKUP_FOLDER_NAME);
}

/**
 * 檢查目前是否已啟用 GAS 定時自動備份觸發器
 */
function hasScheduledBackupTrigger() {
  try {
    const triggers = ScriptApp.getProjectTriggers();
    for (let i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === BACKUP_TRIGGER_HANDLER) {
        return true;
      }
    }
    return false;
  } catch (e) {
    return false;
  }
}

/**
 * 同步 GAS Time-driven Trigger（建立／更新／移除定時自動備份）
 */
function syncScheduledBackupTrigger(cfg) {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === BACKUP_TRIGGER_HANDLER) {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  if (!cfg.autoEnabled) {
    return { triggerActive: false };
  }

  const builder = ScriptApp.newTrigger(BACKUP_TRIGGER_HANDLER).timeBased().atHour(cfg.hour);
  if (cfg.frequency === 'weekly') {
    const dayMap = {
      MONDAY: ScriptApp.WeekDay.MONDAY,
      TUESDAY: ScriptApp.WeekDay.TUESDAY,
      WEDNESDAY: ScriptApp.WeekDay.WEDNESDAY,
      THURSDAY: ScriptApp.WeekDay.THURSDAY,
      FRIDAY: ScriptApp.WeekDay.FRIDAY,
      SATURDAY: ScriptApp.WeekDay.SATURDAY,
      SUNDAY: ScriptApp.WeekDay.SUNDAY
    };
    builder.onWeekDay(dayMap[cfg.weekday] || ScriptApp.WeekDay.SUNDAY).everyWeeks(1).create();
  } else {
    builder.everyDays(1).create();
  }
  return { triggerActive: true };
}

/**
 * 將工作表內所有儲存格轉成可安全序列化嘅 JSON 值
 */
function serializeBackupCell(val, sheetName, headerName) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    if ((sheetName === SHEET_BILLS || sheetName === SHEET_SPLITS) && headerName === 'date') {
      return formatDateValue(val);
    }
    return val.toISOString();
  }
  return val;
}

/**
 * 打包整個試算表 7 個工作表成為標準化 Full Backup JSON 物件
 */
function buildFullBackupPayload(actor) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetsData = {};
  const counts = {};

  ALL_BACKUP_SHEETS.forEach(function (sheetName) {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() === 0 || sheet.getLastColumn() === 0) {
      sheetsData[sheetName] = { headers: [], rows: [] };
      counts[sheetName] = 0;
      return;
    }
    const rawValues = sheet.getDataRange().getValues();
    const headers = rawValues[0].map(function (h) {
      return String(h || '').trim();
    });
    const rows = [];
    for (let r = 1; r < rawValues.length; r++) {
      const row = rawValues[r];
      let hasAnyValue = false;
      const serialized = [];
      for (let c = 0; c < headers.length; c++) {
        const cell = serializeBackupCell(row[c], sheetName, headers[c]);
        if (cell !== '' && cell !== null && cell !== undefined) {
          hasAnyValue = true;
        }
        serialized.push(cell);
      }
      if (hasAnyValue) {
        rows.push(serialized);
      }
    }
    sheetsData[sheetName] = { headers: headers, rows: rows };
    counts[sheetName] = rows.length;
  });

  return {
    format: 'LunchSplitFullBackup',
    version: '1.0',
    exportedAt: new Date().toISOString(),
    exportedBy: actor || 'admin',
    spreadsheetName: ss.getName(),
    counts: counts,
    sheets: sheetsData
  };
}

/**
 * 清理超過保留份數上限嘅舊備份（移至 Google Drive 垃圾桶，唔會誤刪 PreRestore 或其他檔案）
 */
function cleanupOldBackupsInFolder(folder, retention) {
  if (!retention || retention <= 0) return 0;
  let trashedCount = 0;

  function pruneByPrefix(prefix) {
    const matched = [];
    const it = folder.getFiles();
    while (it.hasNext()) {
      const f = it.next();
      if (f.isTrashed()) continue;
      if (String(f.getName() || '').indexOf(prefix) === 0) {
        matched.push({
          file: f,
          ts: f.getLastUpdated() ? f.getLastUpdated().getTime() : 0
        });
      }
    }
    matched.sort(function (a, b) {
      return b.ts - a.ts;
    });
    for (let i = retention; i < matched.length; i++) {
      try {
        matched[i].file.setTrashed(true);
        trashedCount++;
      } catch (e) {}
    }
  }

  pruneByPrefix(BACKUP_FILE_PREFIX);
  pruneByPrefix(BACKUP_SHEET_PREFIX);
  return trashedCount;
}

/**
 * 執行完整 Google Drive 備份（JSON 快照 + 可選 Google Sheet 原生副本）
 */
function executeDriveFullBackup(actor, opts) {
  const options = opts || {};
  const cfg = readBackupConfig();
  const folder = getOrCreateBackupFolder(options.folderIdOverride, Boolean(options.strictValidate));
  const backupObj = buildFullBackupPayload(actor);

  const tz = Session.getScriptTimeZone() || 'Asia/Hong_Kong';
  const ts = Utilities.formatDate(new Date(), tz, 'yyyyMMdd_HHmmss');
  const prefix = options.prefix || BACKUP_FILE_PREFIX;
  const jsonFileName = prefix + ts + '.json';
  const jsonText = JSON.stringify(backupObj, null, 2);

  const jsonFile = folder.createFile(jsonFileName, jsonText, 'application/json');
  const jsonFileUrl = 'https://drive.google.com/file/d/' + jsonFile.getId() + '/view';

  let sheetCopyId = '';
  let sheetCopyUrl = '';
  const shouldCopySheet = options.includeSheetCopy !== undefined ? Boolean(options.includeSheetCopy) : cfg.includeSheetCopy;
  if (shouldCopySheet) {
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const copyFile = DriveApp.getFileById(ss.getId()).makeCopy(BACKUP_SHEET_PREFIX + ts, folder);
      sheetCopyId = copyFile.getId();
      sheetCopyUrl = copyFile.getUrl();
    } catch (copyErr) {
      // 即使試算表副本複製失敗，JSON 完整備份仍已成功
    }
  }

  let pruned = 0;
  if (!options.skipRetention && cfg.retention > 0) {
    pruned = cleanupOldBackupsInFolder(folder, cfg.retention);
  }

  const summaryText =
    '賬單 ' + (backupObj.counts.Bills || 0) +
    ' 筆 · 明細 ' + (backupObj.counts.Items || 0) +
    ' · 分賬 ' + (backupObj.counts.Splits || 0) +
    ' · 同事 ' + (backupObj.counts.Colleagues || 0) +
    ' · 帳號 ' + (backupObj.counts.Users || 0);

  if (options.triggerSource !== 'pre_restore') {
    const props = PropertiesService.getScriptProperties();
    props.setProperties({
      BACKUP_LAST_AT: backupObj.exportedAt,
      BACKUP_LAST_STATUS: 'OK',
      BACKUP_LAST_FILE_URL: jsonFileUrl,
      BACKUP_LAST_SUMMARY: summaryText
    });
  }

  appendAuditLog(
    actor || 'admin',
    options.triggerSource === 'auto' ? 'autoBackup' : (options.triggerSource === 'pre_restore' ? 'preRestoreBackup' : 'adminRunBackup'),
    'SUCCESS',
    jsonFileName + ' (' + summaryText + ')'
  );

  return {
    fileId: jsonFile.getId(),
    fileName: jsonFileName,
    fileUrl: jsonFileUrl,
    sizeBytes: jsonFile.getSize(),
    sheetCopyId: sheetCopyId,
    sheetCopyUrl: sheetCopyUrl,
    exportedAt: backupObj.exportedAt,
    counts: backupObj.counts,
    summary: summaryText,
    prunedCount: pruned,
    folderId: folder.getId(),
    folderName: folder.getName(),
    folderUrl: folder.getUrl()
  };
}

/**
 * 供 Google Apps Script 定時觸發器（Time-driven Trigger）自動呼叫嘅入口函數
 */
function runScheduledFullBackup() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) {
    return;
  }
  try {
    ensureSheetsInitialized();
    executeDriveFullBackup('system:auto', { triggerSource: 'auto' });
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    PropertiesService.getScriptProperties().setProperties({
      BACKUP_LAST_AT: new Date().toISOString(),
      BACKUP_LAST_STATUS: 'ERR: ' + msg
    });
    appendAuditLog('system:auto', 'autoBackup', 'ERROR', msg);
  } finally {
    lock.releaseLock();
  }
}

/**
 * 管理員讀取備份設定、排程狀態及 Google Drive 最近備份清單
 */
function handleAdminGetBackupStatus() {
  const cfg = readBackupConfig();
  let folder = null;
  let folderError = '';
  try {
    folder = getOrCreateBackupFolder(cfg.folderId, Boolean(cfg.folderId));
  } catch (err) {
    folderError = err && err.message ? err.message : String(err);
  }

  const backups = [];
  if (folder) {
    const it = folder.getFiles();
    while (it.hasNext()) {
      const f = it.next();
      if (f.isTrashed()) continue;
      const name = String(f.getName() || '');
      const isJsonBackup =
        (name.indexOf(BACKUP_FILE_PREFIX) === 0 || name.indexOf(BACKUP_PRERESTORE_PREFIX) === 0) &&
        name.slice(-5).toLowerCase() === '.json';
      if (!isJsonBackup) continue;
      backups.push({
        fileId: f.getId(),
        name: name,
        sizeBytes: f.getSize(),
        updatedAt: f.getLastUpdated() ? f.getLastUpdated().toISOString() : '',
        url: 'https://drive.google.com/file/d/' + f.getId() + '/view',
        isPreRestore: name.indexOf(BACKUP_PRERESTORE_PREFIX) === 0
      });
    }
    backups.sort(function (a, b) {
      return String(b.updatedAt).localeCompare(String(a.updatedAt));
    });
  }

  return {
    config: cfg,
    triggerActive: hasScheduledBackupTrigger(),
    folder: folder
      ? {
          id: folder.getId(),
          name: folder.getName(),
          url: folder.getUrl()
        }
      : null,
    folderError: folderError,
    backups: backups.slice(0, 20)
  };
}

/**
 * 管理員匯出完整系統備份 JSON（供電腦／手機本機下載）
 */
function handleAdminExportBackupJson(currentUser) {
  const backupObj = buildFullBackupPayload(currentUser.username);
  const tz = Session.getScriptTimeZone() || 'Asia/Hong_Kong';
  const ts = Utilities.formatDate(new Date(), tz, 'yyyyMMdd_HHmmss');
  const fileName = BACKUP_FILE_PREFIX + ts + '.json';

  appendAuditLog(
    currentUser.username,
    'adminExportBackup',
    'SUCCESS',
    '下載完整備份：' + fileName + '（賬單 ' + (backupObj.counts.Bills || 0) + ' 筆）'
  );

  return {
    fileName: fileName,
    backup: backupObj
  };
}

/**
 * 管理員儲存備份目標資料夾與自動排程設定
 */
function handleAdminSaveBackupSettings(payload, currentUser) {
  const folderId = extractDriveFolderId(payload.folderId || '');
  const autoEnabled = Boolean(payload.autoEnabled);
  const frequency = payload.frequency === 'weekly' ? 'weekly' : 'daily';
  const hourNum = Number(payload.hour);
  const hour = Number.isFinite(hourNum) && hourNum >= 0 && hourNum <= 23 ? Math.floor(hourNum) : 3;
  const weekdayRaw = String(payload.weekday || 'SUNDAY').toUpperCase();
  const validDays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
  const weekday = validDays.indexOf(weekdayRaw) !== -1 ? weekdayRaw : 'SUNDAY';
  const retentionNum = Number(payload.retention);
  const retention = Number.isFinite(retentionNum) && retentionNum >= 0 ? Math.min(200, Math.floor(retentionNum)) : 14;
  const includeSheetCopy = payload.includeSheetCopy !== false;

  // 若指定了 Folder ID，先驗證存取權限
  const folder = getOrCreateBackupFolder(folderId, Boolean(folderId));

  const props = PropertiesService.getScriptProperties();
  props.setProperties({
    BACKUP_FOLDER_ID: folderId,
    BACKUP_AUTO_ENABLED: autoEnabled ? 'true' : 'false',
    BACKUP_FREQUENCY: frequency,
    BACKUP_HOUR: String(hour),
    BACKUP_WEEKDAY: weekday,
    BACKUP_RETENTION: String(retention),
    BACKUP_INCLUDE_SHEET_COPY: includeSheetCopy ? 'true' : 'false'
  });

  let triggerActive = false;
  let triggerWarning = '';
  try {
    const trigRes = syncScheduledBackupTrigger({
      autoEnabled: autoEnabled,
      frequency: frequency,
      hour: hour,
      weekday: weekday
    });
    triggerActive = trigRes.triggerActive;
  } catch (err) {
    triggerWarning = '設定已儲存，但自動排程觸發器權限尚未授權：請喺 Apps Script 編輯器揀選 authorizeBackupTriggers 並按「執行」完成一次性授權。（' + (err && err.message ? err.message : String(err)) + '）';
  }

  appendAuditLog(
    currentUser.username,
    'adminSaveBackupSettings',
    'SUCCESS',
    'folder=' + (folderId || 'default') + ', auto=' + autoEnabled + ', freq=' + frequency + ', hour=' + hour
  );

  return {
    config: readBackupConfig(),
    triggerActive: triggerActive,
    triggerWarning: triggerWarning,
    folder: {
      id: folder.getId(),
      name: folder.getName(),
      url: folder.getUrl()
    }
  };
}

/**
 * 管理員手動觸發立即備份至 Google Drive
 */
function handleAdminRunBackup(payload, currentUser) {
  const folderIdOverride = payload && payload.folderId !== undefined ? payload.folderId : undefined;
  return executeDriveFullBackup(currentUser.username, {
    folderIdOverride: folderIdOverride,
    strictValidate: Boolean(folderIdOverride),
    triggerSource: 'manual'
  });
}

/**
 * 執行實際還原邏輯：先自動做 Pre-Restore 安全快照，再覆寫所有工作表，並保留目前管理員登入狀態
 */
function restoreFromBackupObject(backupObj, currentUser, sourceLabel) {
  if (!backupObj || typeof backupObj !== 'object') {
    throw new Error('備份檔案內容無效（非 JSON 物件）');
  }
  if (backupObj.format !== 'LunchSplitFullBackup' || !backupObj.sheets || typeof backupObj.sheets !== 'object') {
    throw new Error('備份檔案格式不符（必須為 LunchSplitFullBackup 完整備份檔）');
  }
  if (!backupObj.sheets[SHEET_BILLS] || !Array.isArray(backupObj.sheets[SHEET_BILLS].headers)) {
    throw new Error('備份檔缺少 Bills 工作表結構，已取消還原以保護資料');
  }
  if (!backupObj.sheets[SHEET_USERS] || !Array.isArray(backupObj.sheets[SHEET_USERS].headers)) {
    throw new Error('備份檔缺少 Users 工作表結構，已取消還原以保護資料');
  }

  // 1. 還原前先自動喺 Google Drive 做一份安全快照，確保任何誤操作都可回復
  let preRestore = null;
  try {
    preRestore = executeDriveFullBackup(currentUser.username, {
      prefix: BACKUP_PRERESTORE_PREFIX,
      includeSheetCopy: false,
      skipRetention: true,
      triggerSource: 'pre_restore'
    });
  } catch (e) {
    // 即使安全快照失敗亦記錄於回傳值中，避免完全無法救機
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const restoredCounts = {};

  // 2. 逐個工作表覆寫還原
  ALL_BACKUP_SHEETS.forEach(function (sheetName) {
    const entry = backupObj.sheets[sheetName];
    if (!entry || !Array.isArray(entry.headers) || entry.headers.length === 0) {
      return;
    }
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }
    sheet.clearContents();

    const headers = entry.headers.map(function (h) {
      return String(h || '').trim();
    });
    const colCount = headers.length;
    const rawRows = Array.isArray(entry.rows) ? entry.rows : [];

    const normalizedRows = rawRows.map(function (row) {
      const arr = Array.isArray(row) ? row : [];
      const out = [];
      for (let c = 0; c < colCount; c++) {
        const v = arr[c];
        out.push(v === null || v === undefined ? '' : v);
      }
      return out;
    });

    const allRows = [headers].concat(normalizedRows);
    sheet.getRange(1, 1, allRows.length, colCount).setValues(allRows);
    const headerRange = sheet.getRange(1, 1, 1, colCount);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#0F766E');
    headerRange.setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);

    restoredCounts[sheetName] = normalizedRows.length;
  });

  // 3. 確保任何新版欄位都補齊
  ensureSheetsInitialized();

  // 4. 保留目前操作中嘅管理員 Session Token，避免還原舊 Users 表後自己即時被踢登出
  try {
    const usersSheet = ss.getSheetByName(SHEET_USERS);
    const records = getAllUserRecords();
    const myUname = normalizeUsername(currentUser.username);
    const found = records.find(function (u) {
      return u.username === myUname;
    });
    const nowIso = new Date().toISOString();
    const expiresAt = currentUser.sessionExpiresAt || new Date(Date.now() + SESSION_TTL_MS).toISOString();
    if (found) {
      usersSheet.getRange(found.rowIndex, 3).setValue('admin');
      usersSheet.getRange(found.rowIndex, 5).setValue(true);
      usersSheet.getRange(found.rowIndex, 6).setValue(currentUser.sessionToken || '');
      usersSheet.getRange(found.rowIndex, 7).setValue(expiresAt);
      usersSheet.getRange(found.rowIndex, 9).setValue(nowIso);
    } else {
      usersSheet.appendRow([
        myUname,
        currentUser.displayName || myUname,
        'admin',
        currentUser.passwordHash || hashPassword(getConfiguredPasscode()),
        true,
        currentUser.sessionToken || '',
        expiresAt,
        nowIso,
        nowIso
      ]);
    }
  } catch (keepErr) {}

  const summary =
    '來源：' + (sourceLabel || 'JSON') +
    ' · 賬單 ' + (restoredCounts.Bills || 0) +
    ' 筆 · 明細 ' + (restoredCounts.Items || 0) +
    ' · 分賬 ' + (restoredCounts.Splits || 0) +
    ' · 同事 ' + (restoredCounts.Colleagues || 0);

  appendAuditLog(currentUser.username, 'adminRestoreBackup', 'SUCCESS', summary);

  return {
    restoredAt: new Date().toISOString(),
    counts: restoredCounts,
    summary: summary,
    preRestoreFileName: preRestore ? preRestore.fileName : '',
    preRestoreFileUrl: preRestore ? preRestore.fileUrl : ''
  };
}

/**
 * 管理員從 Google Drive 指定備份檔一鍵還原
 */
function handleAdminRestoreFromDrive(payload, currentUser) {
  const fileId = String(payload.fileId || '').trim();
  if (!fileId) {
    throw new Error('缺少 Google Drive 備份檔案 ID');
  }
  let file;
  try {
    file = DriveApp.getFileById(fileId);
  } catch (err) {
    throw new Error('找不到指定嘅 Google Drive 備份檔案或無權限讀取');
  }
  const text = file.getBlob().getDataAsString('UTF-8');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error('無法解析雲端備份檔 JSON：' + e.message);
  }
  return restoreFromBackupObject(parsed, currentUser, 'Google Drive (' + file.getName() + ')');
}

/**
 * 管理員從電腦／手機上傳 JSON 備份檔一鍵還原
 */
function handleAdminRestoreFromJson(payload, currentUser) {
  const backupObj = payload.backup;
  const fileName = sanitizeCellText(payload.fileName || '本機檔案', 80);
  return restoreFromBackupObject(backupObj, currentUser, '本機檔案 (' + fileName + ')');
}

// ==================== 三合一短網址（付款・睇單・評分） ====================

function generateShortLinkCode(existingSet) {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    if (!existingSet[code]) return code;
  }
  return 's' + String(Date.now()).slice(-7);
}

function handleCreateShortLink(payload, actor) {
  const type = String(payload.type || 'pay_hub').trim().slice(0, 30);
  const dataObj = payload.payload;
  if (!dataObj || typeof dataObj !== 'object') {
    throw new Error('缺少短連結內容資料');
  }
  const jsonStr = JSON.stringify(dataObj);
  if (jsonStr.length > 20000) {
    throw new Error('短連結內容過大');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_SHORT_LINKS);
  const existingSet = {};
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const codes = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < codes.length; i++) {
      const c = String(codes[i][0] || '').trim();
      if (c) existingSet[c] = true;
    }
  }

  const code = generateShortLinkCode(existingSet);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAtIso = new Date(now.getTime() + SHORT_LINK_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();

  sheet.appendRow([
    code,
    type,
    jsonStr,
    sanitizeCellText(actor || 'user', 60),
    nowIso,
    expiresAtIso
  ]);

  // 超過上限時自動清理最舊 50 筆
  if (sheet.getLastRow() > SHORT_LINKS_MAX_ROWS + 50) {
    sheet.deleteRows(2, 50);
  }

  return {
    code: code,
    type: type,
    createdAt: nowIso,
    expiresAt: expiresAtIso
  };
}

function handleGetShortLink(payload) {
  const code = String(payload.code || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!code || code.length < 4 || code.length > 16) {
    return null;
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_SHORT_LINKS);
  if (!sheet || sheet.getLastRow() < 2) {
    return null;
  }

  const rows = sheetToObjects(sheet);
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (String(r.code || '').trim().toLowerCase() !== code) continue;
    const exp = String(r.expiresAt || '').trim();
    if (exp) {
      const expMs = new Date(exp).getTime();
      if (!isNaN(expMs) && expMs < Date.now()) {
        return null;
      }
    }
    let parsedPayload = null;
    try {
      parsedPayload = JSON.parse(String(r.payloadJson || '{}'));
    } catch (e) {
      return null;
    }
    return {
      code: code,
      type: String(r.type || 'pay_hub'),
      payload: parsedPayload,
      createdAt: String(r.createdAt || '')
    };
  }
  return null;
}



