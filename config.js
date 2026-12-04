/**
 * ============================================================================
 * 預設設定檔 (config.js)
 * ============================================================================
 * 提示：
 * 1. 你可以在這裡留空，然後直接喺網頁內「設定」分頁輸入（會安全儲存喺瀏覽器 localStorage）。
 * 2. 若部署到公開嘅 GitHub Pages，建議將 GEMINI_API_KEY 及 PASSCODE 留空，
 *    避免將私密金鑰直接提交到公開 Repository！
 * 3. 若你部署在私密環境，亦可在這裡填寫預設值，打開網頁即自動套用。
 * ============================================================================
 */
window.APP_CONFIG = {
  // Google Apps Script 部署後嘅 Web App URL（以 /exec 結尾）
  GAS_WEBAPP_URL: '',

  // 你喺 Apps Script 設定嘅自訂通行碼（Passcode）
  PASSCODE: '',

  // Gemini Vision API Key（留空即可；可喺網頁「設定」輸入，或放喺 Apps Script 指令碼屬性中）
  GEMINI_API_KEY: '',

  // Gemini 模型名稱（建議用 gemini-2.5-flash，速度快且支援多模態中文單據識別）
  GEMINI_MODEL: 'gemini-2.5-flash',

  // 預設顯示你自己的稱呼（用於標記「自己食」唔使追數）
  MY_NAME: '我',

  // 預設 PayMe / FPS 追數結尾訊息
  PAYMENT_NOTE: '方便嘅話可以 PayMe / FPS 過數畀我，唔該晒！🙏',

  // 首次開啟（尚未連線雲端前）嘅常用同事建議名單
  DEFAULT_COLLEAGUES: ['陳大文', '李小美', '張志明', '林嘉欣']
};
