#!/usr/bin/env node
/**
 * LunchSplit End-to-End Browser QA Suite (Playwright Chromium)
 * Tests core public flows in a real browser with zero console/page errors:
 *   1. Lock Screen (/)
 *   2. Shared Roulette Wheel (?wheel=...) — canvas pixels + spin + winner
 *   3. All-in-One Payment + Receipts + Embedded Rating (?pay=...) — PayMe, FPS QR, receipts, stars
 *   4. Short Link Hub (?s=...&g=...) — both pay_hub (with rating submit) and wheel
 *   5. Standalone Rating Page (?rate=...) — star selection + submit
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const filePath = path.join(ROOT, relPath);
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function encodeBase64Url(obj) {
  const bytes = Buffer.from(JSON.stringify(obj), 'utf8');
  return bytes.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let failures = 0;
function assert(cond, msg) {
  if (!cond) {
    console.error(`❌ [FAIL] ${msg}`);
    console.log(`::error::[E2E FAIL] ${msg}`);
    failures++;
  } else {
    console.log(`✅ [PASS] ${msg}`);
  }
}

async function runTests() {
  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });

  try {
    // Helper to create a fresh page with error tracking
    async function newTrackedPage() {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text();
          if (!text.includes('favicon.ico') && !text.includes('fonts.googleapis.com')) {
            errors.push(`console.error: ${text}`);
          }
        }
      });
      return { context, page, errors };
    }

    // ==================== TEST 1: Lock Screen ====================
    {
      const { context, page, errors } = await newTrackedPage();
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(300);
      assert(await page.locator('#auth-lock-screen').isVisible(), 'Test 1: Lock screen is visible on /');
      assert(errors.length === 0, `Test 1: Zero JS errors on / (${errors.join('; ')})`);
      await context.close();
    }

    // ==================== TEST 2: Shared Wheel (?wheel=...) ====================
    {
      const { context, page, errors } = await newTrackedPage();
      const wheelToken = encodeBase64Url({
        t: '旺角飯堂輪盤',
        r: [
          ['大快活', '旺角', 4.2, 55, 'y'],
          ['大家樂', '旺角', 4.0, 52, 'y'],
          ['譚仔三哥', '太子', 4.5, 62, 'y'],
          ['敏華冰廳', '旺角', 4.3, 68, 'y']
        ]
      });
      await page.goto(`${baseUrl}/?wheel=${wheelToken}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(400);

      const bodyClass = await page.evaluate(() => document.body.className);
      assert(bodyClass.includes('is-shared-wheel'), `Test 2: body has is-shared-wheel (${bodyClass})`);
      assert(await page.locator('#shared-wheel-screen').isVisible(), 'Test 2: #shared-wheel-screen is visible');
      assert((await page.locator('#shared-wheel-title').textContent()) === '旺角飯堂輪盤', 'Test 2: wheel title matches');

      const canvasCheck = await page.evaluate(() => {
        const c = document.getElementById('shared-wheel-canvas');
        if (!c) return { ok: false, reason: 'missing' };
        const rect = c.getBoundingClientRect();
        const ctx = c.getContext('2d');
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        let nonZeroAlpha = 0;
        for (let i = 3; i < data.length; i += 40) {
          if (data[i] > 0) nonZeroAlpha++;
        }
        return { ok: rect.width >= 240 && nonZeroAlpha > 50, width: rect.width, height: rect.height, nonZeroAlpha };
      });
      assert(canvasCheck.ok, `Test 2: wheel canvas rendered visibly (${JSON.stringify(canvasCheck)})`);

      await page.click('#btn-shared-wheel-spin-main');
      await page.waitForSelector('#shared-wheel-winner.visible', { timeout: 10000 });
      const winnerText = await page.locator('#shared-wheel-winner').textContent();
      assert(
        ['大快活', '大家樂', '譚仔三哥', '敏華冰廳'].some((name) => winnerText.includes(name)),
        `Test 2: wheel spun and selected a valid winner`
      );
      assert(errors.length === 0, `Test 2: Zero JS errors on ?wheel= (${errors.join('; ')})`);
      await context.close();
    }

    // ==================== TEST 3: Payment + Receipt + Embedded Rating (?pay=...) ====================
    {
      const { context, page, errors } = await newTrackedPage();
      const payToken = encodeBase64Url({
        n: 'Winson',
        c: '陳大文',
        a: 123.5,
        p: 'https://payme.hsbc/testcode123',
        ft: 'mobile',
        fv: '91234567',
        fb: '004',
        g: 'MOCK_SCRIPT_ID_12345',
        m: [
          ['2026-12-25', '敏華冰廳', 68.5, 'https://drive.google.com/file/d/abc123/view', 'bill_001'],
          ['2026-12-26', '譚仔三哥', 55.0, 'https://drive.google.com/file/d/def456/view', 'bill_002']
        ],
        nt: '唔該晒！'
      });

      await page.goto(`${baseUrl}/?pay=${payToken}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(400);

      assert(await page.locator('#public-pay-screen').isVisible(), 'Test 3: #public-pay-screen visible on ?pay=');
      assert((await page.locator('#public-pay-amount').textContent()) === 'HK$123.50', 'Test 3: exact amount HK$123.50 shown');
      assert(await page.locator('#public-pay-payme-box').isVisible(), 'Test 3: PayMe box visible');
      assert(await page.locator('#public-pay-fps-box').isVisible(), 'Test 3: FPS QR box visible');

      const qrCheck = await page.evaluate(() => {
        const c = document.getElementById('public-pay-qr-canvas');
        if (!c) return { ok: false };
        const ctx = c.getContext('2d');
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        let dark = 0;
        let light = 0;
        for (let i = 0; i < data.length; i += 16) {
          if (data[i + 3] > 0) {
            if (data[i] < 50) dark++;
            else if (data[i] > 200) light++;
          }
        }
        return { ok: dark > 100 && light > 100, dark, light };
      });
      assert(qrCheck.ok, `Test 3: FPS QR canvas has dark+light modules (${JSON.stringify(qrCheck)})`);

      const receiptCount = await page.locator('.pay-meal-receipt-btn').count();
      assert(receiptCount === 2, `Test 3: 2 receipt icon buttons rendered (got ${receiptCount})`);
      assert(await page.locator('#public-pay-rate-box').isVisible(), 'Test 3: Embedded rating box is visible on ?pay=');
      assert(errors.length === 0, `Test 3: Zero JS errors on ?pay= (${errors.join('; ')})`);
      await context.close();
    }

    // ==================== TEST 4: Short Link (?s=...&g=...) for pay_hub AND wheel ====================
    {
      const { context, page, errors } = await newTrackedPage();
      let submittedRatingPayload = null;

      await page.route('https://script.google.com/macros/s/MOCK_SCRIPT/exec', async (route) => {
        const body = JSON.parse(route.request().postData() || '{}');
        if (body.action === 'getShortLink' && body.code === 'hub123') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                code: 'hub123',
                type: 'pay_hub',
                payload: {
                  payeeName: 'Winson',
                  colleagueName: '李小美',
                  amount: 88,
                  paymeLink: 'https://payme.hsbc/testcode123',
                  fpsType: 'fps_id',
                  fpsValue: '100200300',
                  fpsBankCode: '',
                  meals: [
                    { billId: 'bill_999', date: '2026-12-25', restaurantName: '壽司郎', amount: 88, receiptUrl: 'https://drive.google.com/file/d/xyz/view' }
                  ],
                  note: '多謝！'
                }
              }
            })
          });
        } else if (body.action === 'getShortLink' && body.code === 'whl123') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                code: 'whl123',
                type: 'wheel',
                payload: {
                  title: '短連結幸運輪盤',
                  restaurants: [
                    { restaurantName: '壽司郎', district: '旺角', avgRating: 4.8, avgMySpend: 120, epay: 'yes' },
                    { restaurantName: '薩莉亞', district: '旺角', avgRating: 4.1, avgMySpend: 55, epay: 'yes' }
                  ]
                }
              }
            })
          });
        } else if (body.action === 'submitPublicRatings') {
          submittedRatingPayload = body;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, data: { savedCount: body.ratings?.length || 1 } })
          });
        } else {
          await route.fulfill({ status: 400, body: JSON.stringify({ ok: false, message: 'Unexpected action' }) });
        }
      });

      // 4A: pay_hub short link
      await page.goto(`${baseUrl}/?s=hub123&g=MOCK_SCRIPT`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#public-pay-rate-box', { state: 'visible', timeout: 5000 });
      assert((await page.locator('#public-pay-amount').textContent()) === 'HK$88.00', 'Test 4A: Short link pay_hub rendered HK$88.00');
      assert((await page.locator('.pay-meal-receipt-btn').count()) === 1, 'Test 4A: Short link receipt button rendered');
      // Click 5th star and submit rating
      await page.click('.star-btn[data-hub-rate-idx="0"][data-star="5"]');
      await page.click('#btn-public-pay-submit-ratings');
      await page.waitForSelector('#public-pay-rate-done', { state: 'visible', timeout: 5000 });
      assert(submittedRatingPayload?.ratings?.[0]?.rating === 5, 'Test 4A: Embedded rating submitted 5 stars to GAS');

      // 4B: wheel short link
      await page.goto(`${baseUrl}/?s=whl123&g=MOCK_SCRIPT`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#shared-wheel-screen', { state: 'visible', timeout: 5000 });
      await page.waitForTimeout(300);
      assert((await page.locator('#shared-wheel-title').textContent()) === '短連結幸運輪盤', 'Test 4B: Short link wheel title rendered');
      const wheelPixels = await page.evaluate(() => {
        const c = document.getElementById('shared-wheel-canvas');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 40) if (d[i] > 0) n++;
        return n;
      });
      assert(wheelPixels > 50, `Test 4B: Short link wheel canvas drawn (${wheelPixels} sampled pixels)`);
      assert(errors.length === 0, `Test 4: Zero JS errors on ?s= (${errors.join('; ')})`);
      await context.close();
    }

    // ==================== TEST 5: Full Share-Wheel Button Flow -> Generated Short Link -> Spin ====================
    {
      const { context, page, errors } = await newTrackedPage();
      let savedWheelPayload = null;

      await page.route('https://script.google.com/macros/s/MOCK_SCRIPT/exec', async (route) => {
        const body = JSON.parse(route.request().postData() || '{}');
        if (body.action === 'getAllData') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                user: { username: 'admin', displayName: 'Winson', role: 'admin' },
                bills: [],
                colleagues: ['陳大文'],
                sharedRestaurants: [
                  { restaurantName: '壽司郎', district: '旺角', avgRating: 4.8, avgMySpend: 120, epay: 'yes', visits: 3 },
                  { restaurantName: '敏華冰廳', district: '旺角', avgRating: 4.2, avgMySpend: 65, epay: 'yes', visits: 2 },
                  { restaurantName: '譚仔三哥', district: '太子', avgRating: 4.5, avgMySpend: 58, epay: 'yes', visits: 4 }
                ],
                sharedAiEnabled: true
              }
            })
          });
        } else if (body.action === 'createShortLink') {
          savedWheelPayload = body.payload;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, data: { code: 'whl777', type: body.type || 'wheel' } })
          });
        } else if (body.action === 'getShortLink' && body.code === 'whl777') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, data: { code: 'whl777', type: 'wheel', payload: savedWheelPayload } })
          });
        } else {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: {} }) });
        }
      });

      await page.addInitScript(() => {
        localStorage.setItem('lunchsplit_settings_v1', JSON.stringify({
          gasUrl: 'https://script.google.com/macros/s/MOCK_SCRIPT/exec',
          rememberDevice: true,
          sessionToken: 'mock_token_123',
          currentUser: { username: 'admin', displayName: 'Winson', role: 'admin' }
        }));
      });

      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#mob-nav-report', { state: 'visible', timeout: 5000 });
      await page.click('#mob-nav-report');
      await page.waitForSelector('#btn-share-wheel-link', { state: 'visible', timeout: 5000 });
      await page.waitForTimeout(300);
      await page.click('#btn-share-wheel-link');

      await page.waitForSelector('#wa-modal.open', { state: 'visible', timeout: 5000 });
      await page.waitForFunction(
        () => (document.getElementById('wa-message-preview')?.textContent || '').includes('?s=whl777&g=MOCK_SCRIPT'),
        { timeout: 5000 }
      );
      const waHref = await page.locator('#btn-wa-open').getAttribute('href');
      const previewHref = await page.locator('#btn-wa-open-pay-page').getAttribute('href');
      assert(waHref.startsWith('https://api.whatsapp.com/send?text='), 'Test 5: Direct WhatsApp share link generated');
      assert(previewHref.includes('?s=whl777&g=MOCK_SCRIPT'), `Test 5: Wheel preview link uses short link (${previewHref})`);

      // Open the generated colleague link and spin!
      await page.goto(previewHref, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#shared-wheel-screen', { state: 'visible', timeout: 5000 });
      await page.click('#btn-shared-wheel-spin-main');
      await page.waitForSelector('#shared-wheel-winner.visible', { timeout: 10000 });
      assert(errors.length === 0, `Test 5: Zero JS errors in full share-wheel flow (${errors.join('; ')})`);
      await context.close();
    }

    // ==================== TEST 6: Self-Service Forgot Password (Email OTP + Recovery Code) ====================
    {
      const { context, page, errors } = await newTrackedPage();
      const captured = [];

      await page.route('https://script.google.com/macros/s/MOCK_SCRIPT/exec', async (route) => {
        const body = JSON.parse(route.request().postData() || '{}');
        captured.push(body);
        if (body.action === 'requestPasswordReset') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, data: { sent: true, maskedEmail: 'al***e@gmail.com', expiresInMinutes: 15 } })
          });
        } else if (body.action === 'completePasswordReset') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, data: { username: 'alice', usedRecoveryCode: body.method === 'recovery', message: '密碼已重設成功！' } })
          });
        } else {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: {} }) });
        }
      });

      await page.addInitScript(() => {
        localStorage.setItem('lunchsplit_settings_v1', JSON.stringify({
          gasUrl: 'https://script.google.com/macros/s/MOCK_SCRIPT/exec',
          rememberDevice: false
        }));
      });

      // 6A: Email 6-digit OTP reset flow
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#btn-open-forgot-password', { state: 'visible', timeout: 5000 });
      await page.click('#btn-open-forgot-password');
      await page.waitForSelector('#auth-forgot-panel', { state: 'visible', timeout: 5000 });
      await page.fill('#forgot-identifier', 'alice');
      await page.click('#btn-send-reset-otp');
      await page.waitForSelector('#forgot-status-box', { state: 'visible', timeout: 5000 });
      assert(
        (await page.locator('#forgot-status-box').textContent()).includes('al***e@gmail.com'),
        'Test 6A: Email OTP request shows masked email status'
      );
      await page.fill('#forgot-code', '123456');
      await page.fill('#forgot-new-pass', 'newpass123');
      await page.fill('#forgot-confirm-pass', 'newpass123');
      await page.click('#btn-submit-forgot-reset');
      await page.waitForSelector('#auth-lock-form', { state: 'visible', timeout: 5000 });
      assert((await page.locator('#lock-username').inputValue()) === 'alice', 'Test 6A: Returns to login form with username prefilled');

      // 6B: Personal Recovery Code reset flow
      await page.click('#btn-open-forgot-password');
      await page.click('#btn-forgot-tab-recovery');
      assert(!(await page.locator('#forgot-otp-send-row').isVisible()), 'Test 6B: Recovery tab hides OTP send button');
      await page.fill('#forgot-identifier', 'alice');
      await page.fill('#forgot-code', 'LS-ABCD-EFGH-JKLM');
      await page.fill('#forgot-new-pass', 'newpass456');
      await page.fill('#forgot-confirm-pass', 'newpass456');
      await page.click('#btn-submit-forgot-reset');
      await page.waitForSelector('#auth-lock-form', { state: 'visible', timeout: 5000 });

      const recReq = captured.find((c) => c.action === 'completePasswordReset' && c.method === 'recovery');
      assert(recReq && recReq.code === 'LS-ABCD-EFGH-JKLM', 'Test 6B: Recovery Code reset payload sent cleanly');
      assert(errors.length === 0, `Test 6: Zero JS errors in Forgot Password flows (${errors.join('; ')})`);
      await context.close();
    }

    // ==================== TEST 7: Per-Account PayMe & FPS Cloud Sync + Multi-User Isolation ====================
    {
      const { context, page, errors } = await newTrackedPage();
      const userPayStore = {
        alice: {
          paymeLink: 'https://payme.hsbc/alicepay',
          fpsType: 'mobile',
          fpsValue: '91111111',
          fpsBankCode: '004',
          fpsPayeeName: 'Alice',
          includePayLink: true,
          paymentNote: 'Alice 備註'
        },
        bob: {
          paymeLink: 'https://payme.hsbc/bobpay',
          fpsType: 'fps_id',
          fpsValue: '100222333',
          fpsBankCode: '',
          fpsPayeeName: 'Bob',
          includePayLink: true,
          paymentNote: 'Bob 備註'
        }
      };
      let activeMockUser = 'alice';
      let savedCloudPayload = null;

      await page.route('https://script.google.com/macros/s/MOCK_SCRIPT/exec', async (route) => {
        const body = JSON.parse(route.request().postData() || '{}');
        if (body.action === 'login') {
          activeMockUser = body.username;
          const u = {
            username: activeMockUser,
            displayName: activeMockUser === 'alice' ? 'Alice' : 'Bob',
            role: 'user',
            email: `${activeMockUser}@example.com`,
            hasRecoveryCode: false,
            paymentConfig: userPayStore[activeMockUser]
          };
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, data: { sessionToken: `tok_${activeMockUser}`, user: u } })
          });
        } else if (body.action === 'getAllData') {
          const u = {
            username: activeMockUser,
            displayName: activeMockUser === 'alice' ? 'Alice' : 'Bob',
            role: 'user',
            email: `${activeMockUser}@example.com`,
            hasRecoveryCode: false,
            paymentConfig: userPayStore[activeMockUser]
          };
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, data: { user: u, bills: [], colleagues: [], sharedRestaurants: [], sharedAiEnabled: true } })
          });
        } else if (body.action === 'savePaymentSettings') {
          savedCloudPayload = body.paymentConfig;
          userPayStore[activeMockUser] = body.paymentConfig;
          const u = {
            username: activeMockUser,
            displayName: activeMockUser === 'alice' ? 'Alice' : 'Bob',
            role: 'user',
            email: `${activeMockUser}@example.com`,
            hasRecoveryCode: false,
            paymentConfig: body.paymentConfig
          };
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, data: { user: u, paymentConfig: body.paymentConfig } })
          });
        } else {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: {} }) });
        }
      });

      await page.addInitScript(() => {
        localStorage.setItem('lunchsplit_settings_v1', JSON.stringify({
          gasUrl: 'https://script.google.com/macros/s/MOCK_SCRIPT/exec',
          rememberDevice: false
        }));
      });

      // 1. Login as Alice -> verify Alice's PayMe & FPS loaded automatically from cloud
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.fill('#lock-username', 'alice');
      await page.fill('#lock-passcode', 'alicepass');
      await page.click('#btn-unlock-app');
      await page.waitForSelector('#mob-nav-settings', { state: 'visible', timeout: 5000 });
      await page.click('#mob-nav-settings');
      await page.waitForTimeout(250);
      assert((await page.locator('#setting-payme-link').inputValue()) === 'https://payme.hsbc/alicepay', 'Test 7: Alice PayMe loaded from cloud');
      assert((await page.locator('#setting-fps-value').inputValue()) === '91111111', 'Test 7: Alice FPS loaded from cloud');

      // 2. Alice updates her PayMe link -> verify synced to cloud
      await page.fill('#setting-payme-link', 'https://payme.hsbc/alice_v2');
      await page.click('#btn-save-payment-settings');
      await page.waitForTimeout(300);
      assert(savedCloudPayload && savedCloudPayload.paymeLink === 'https://payme.hsbc/alice_v2', 'Test 7: Alice PayMe update synced via savePaymentSettings');

      // 3. Logout Alice & Login Bob on SAME device -> verify Bob gets ONLY Bob's PayMe & FPS (zero leakage!)
      await page.click('#mobile-lock-btn');
      await page.waitForSelector('#auth-lock-form', { state: 'visible', timeout: 5000 });
      await page.fill('#lock-username', 'bob');
      await page.fill('#lock-passcode', 'bobpass');
      await page.click('#btn-unlock-app');
      await page.waitForSelector('#mob-nav-settings', { state: 'visible', timeout: 5000 });
      await page.click('#mob-nav-settings');
      await page.waitForTimeout(250);
      assert((await page.locator('#setting-payme-link').inputValue()) === 'https://payme.hsbc/bobpay', 'Test 7: Bob sees ONLY Bob PayMe (no Alice leakage)');
      assert((await page.locator('#setting-fps-value').inputValue()) === '100222333', 'Test 7: Bob sees ONLY Bob FPS ID');
      assert(errors.length === 0, `Test 7: Zero JS errors in multi-account payment sync (${errors.join('; ')})`);
      await context.close();
    }

    // ==================== TEST 8: OCR Math Guard (Reject Octopus Balance $88.2 False Discount + Drop $0 Modifiers) ====================
    {
      const { context, page, errors } = await newTrackedPage();

      await page.route('https://script.google.com/macros/s/MOCK_SCRIPT/exec', async (route) => {
        const body = JSON.parse(route.request().postData() || '{}');
        if (body.action === 'getAllData') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                user: { username: 'admin', displayName: 'Winson', role: 'admin' },
                bills: [],
                colleagues: ['Ken', 'Oscar'],
                sharedRestaurants: [],
                sharedAiEnabled: true
              }
            })
          });
        } else if (body.action === 'ocrReceipt') {
          // Simulate exact real-world Octopus receipt where AI wrongly put Octopus balance $88.2 as discountAmount + $0 modifiers
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                restaurantName: '玖隆豬扒米線',
                district: '觀塘',
                epay: 'yes',
                date: '2026-12-28',
                items: [
                  { name: '番茄薯仔魚片魚腐湯米線', qty: 1, unitPrice: 63 },
                  { name: 'LT', qty: 1, unitPrice: 0 },
                  { name: '召鹽骨飯', qty: 1, unitPrice: 62 },
                  { name: 'LCOT', qty: 1, unitPrice: 3 },
                  { name: '豬骨湯', qty: 1, unitPrice: 49 },
                  { name: 'LCOT', qty: 1, unitPrice: 3 },
                  { name: '番茄薯仔魚片魚腐湯米線', qty: 1, unitPrice: 63 },
                  { name: '火辣辣咖哩豬扒湯拉麵', qty: 1, unitPrice: 58 },
                  { name: '凍菜蜜', qty: 1, unitPrice: 3 },
                  { name: 'L小甜小冰', qty: 1, unitPrice: 0 }
                ],
                serviceChargeRate: 0,
                discountAmount: 88.2,
                totalAmount: 304.0,
                _usedModel: 'mock-vision',
                _sharedAi: true
              }
            })
          });
        } else {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: {} }) });
        }
      });

      await page.addInitScript(() => {
        localStorage.setItem('lunchsplit_settings_v1', JSON.stringify({
          gasUrl: 'https://script.google.com/macros/s/MOCK_SCRIPT/exec',
          rememberDevice: true,
          sessionToken: 'mock_token_123',
          currentUser: { username: 'admin', displayName: 'Winson', role: 'admin' }
        }));
      });

      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#mob-nav-new-bill', { state: 'visible', timeout: 5000 });
      await page.click('#mob-nav-new-bill');
      await page.waitForSelector('#input-gallery', { state: 'attached', timeout: 5000 });

      // Upload tiny valid 1x1 PNG to trigger OCR pipeline
      const tinyPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      );
      await page.setInputFiles('#input-gallery', {
        name: 'receipt.png',
        mimeType: 'image/png',
        buffer: tinyPng
      });

      await page.waitForFunction(
        () => (document.getElementById('bill-restaurant')?.value || '') === '玖隆豬扒米線',
        { timeout: 6000 }
      );
      const discVal = await page.locator('#input-discount-val').inputValue();
      const totalText = await page.locator('#calc-bill-total').textContent();
      const itemCount = await page.locator('#items-editor-list .item-card').count();
      const bannerText = await page.locator('#ocr-status-text').textContent();

      assert(Number(discVal) === 0, `Test 8: False Octopus balance discount $88.2 auto-cleared to 0 (got ${discVal})`);
      assert(totalText.includes('304.0'), `Test 8: Exact bill total $304.0 computed (got ${totalText})`);
      assert(itemCount === 8, `Test 8: 2 zero-dollar modifiers dropped cleanly, leaving 8 charged items (got ${itemCount})`);
      assert(bannerText.includes('88.2') && bannerText.includes('2 項 $0'), `Test 8: OCR banner reports auto-correction clearly (got ${bannerText})`);
      assert(errors.length === 0, `Test 8: Zero JS errors in OCR math guard (${errors.join('; ')})`);
      await context.close();
    }
  } finally {
    await browser.close();
    server.close();
  }

  if (failures > 0) {
    console.error(`\n💥 E2E Browser QA FAILED (${failures} failure(s)).`);
    process.exit(1);
  }
  console.log('\n🎉 All E2E Browser QA tests PASSED!');
}

runTests().catch((err) => {
  console.error('💥 Unhandled E2E test error:', err);
  console.log(`::error::[E2E EXCEPTION] ${err && err.message ? err.message : String(err)}`);
  process.exit(1);
});
