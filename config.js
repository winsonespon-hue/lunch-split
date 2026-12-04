/**
 * ============================================================================
 * 預設設定檔 (config.js)
 * ============================================================================
 * 提示：
 * 1. 你可以在這裡留空，然後直接喺網頁內「設定與同步」分頁輸入（安全儲存於瀏覽器 localStorage）。
 * 2. 若部署到公開嘅 GitHub Pages，請保持 API Key 及 PASSCODE 留空，
 *    避免將私密金鑰提交到公開 Repository！
 * ============================================================================
 */
window.APP_CONFIG = {
  // Google Apps Script 部署後嘅 Web App URL（以 /exec 結尾）
  GAS_WEBAPP_URL: '',

  // 你喺 Apps Script 設定嘅自訂通行碼（Passcode）
  PASSCODE: '',

  // AI 單據識別供應商：'openrouter'（香港免 VPN 推薦）| 'gemini' | 'custom'
  AI_PROVIDER: 'openrouter',

  // AI API Key（留空即可；請喺網頁「設定與同步」輸入，OpenRouter 以 sk-or-v1-... 開頭）
  AI_API_KEY: '',

  // 預設視覺識別模型（OpenRouter 免費視覺模型，實測 3 秒精準讀單）
  AI_MODEL: 'nvidia/nemotron-3.5-super-vl:free',

  // 自訂 OpenAI 相容端點（僅於 AI_PROVIDER === 'custom' 時使用）
  AI_CUSTOM_ENDPOINT: '',

  // 預設顯示你自己的稱呼（用於標記「自己食」唔使追數）
  MY_NAME: '我',

  // 預設 PayMe / FPS 追數結尾訊息
  PAYMENT_NOTE: '方便嘅話可以 PayMe / FPS 過數畀我，唔該晒！🙏',

  // 首次開啟（尚未連線雲端前）嘅常用同事建議名單
  DEFAULT_COLLEAGUES: ['陳大文', '李小美', '張志明', '林嘉欣']
};
