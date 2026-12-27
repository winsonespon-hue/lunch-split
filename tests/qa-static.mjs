#!/usr/bin/env node
/**
 * LunchSplit Static & Security QA Gate
 * Runs syntax validation, DOM integrity checks, and secret-leak checks.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function assert(cond, msg) {
  if (!cond) {
    console.error(`❌ [FAIL] ${msg}`);
    process.exitCode = 1;
  } else {
    console.log(`✅ [PASS] ${msg}`);
  }
}

// 1. JS & Apps Script syntax checks
for (const file of ['app.js', 'config.js']) {
  const full = path.join(ROOT, file);
  try {
    execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
    assert(true, `JavaScript syntax valid: ${file}`);
  } catch (err) {
    assert(false, `JavaScript syntax error in ${file}: ${err.stderr?.toString() || err.message}`);
  }
}

const gasFile = path.join(ROOT, 'gas', 'Code.gs');
if (fs.existsSync(gasFile)) {
  try {
    execFileSync(process.execPath, ['--check'], { input: fs.readFileSync(gasFile, 'utf8'), stdio: ['pipe', 'pipe', 'pipe'] });
    assert(true, 'Google Apps Script syntax valid: gas/Code.gs');
  } catch (err) {
    assert(false, `Syntax error in gas/Code.gs: ${err.stderr?.toString() || err.message}`);
  }
}

// 2. HTML required DOM IDs check
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const requiredIds = [
  'auth-lock-screen',
  'shared-wheel-screen',
  'shared-wheel-canvas',
  'btn-shared-wheel-spin',
  'btn-shared-wheel-spin-main',
  'shared-wheel-winner',
  'public-pay-screen',
  'public-pay-loading',
  'public-pay-error',
  'public-pay-content',
  'public-pay-payme-box',
  'public-pay-fps-box',
  'public-pay-qr-canvas',
  'public-pay-meals-box',
  'public-pay-meals-list',
  'public-pay-rate-box',
  'public-pay-rate-list',
  'btn-public-pay-submit-ratings',
  'public-pay-rate-done',
  'public-rate-screen',
  'wa-modal',
  'wa-opt-hub-link',
  'wa-opt-inline-receipt',
  'wa-message-preview',
  'shared-ai-badge',
  'admin-shared-ai-card',
  'admin-shared-ai-key',
  'btn-save-admin-shared-ai',
  'btn-open-forgot-password',
  'auth-forgot-panel',
  'btn-forgot-tab-otp',
  'btn-forgot-tab-recovery',
  'btn-send-reset-otp',
  'btn-submit-forgot-reset',
  'account-recovery-card',
  'setting-account-email',
  'btn-save-account-email',
  'btn-generate-recovery-code'
];

for (const id of requiredIds) {
  const present = html.includes(`id="${id}"`);
  assert(present, `index.html contains required element #${id}`);
}

// 3. Secret leak check in public files (config.js + gas/Code.gs)
const secretScanFiles = ['config.js', path.join('gas', 'Code.gs')];
const secretPatterns = [
  { name: 'OpenRouter API Key', re: /sk-or-v1-[A-Za-z0-9]{20,}/ },
  { name: 'Google AI API Key', re: /AIzaSy[A-Za-z0-9_-]{20,}/ },
  { name: 'OpenAI API Key', re: /sk-[A-Za-z0-9]{32,}/ },
  { name: 'Google OAuth Refresh Token', re: /1\/\/0[A-Za-z0-9_-]{20,}/ }
];
for (const rel of secretScanFiles) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const content = fs.readFileSync(full, 'utf8');
  for (const { name, re } of secretPatterns) {
    assert(!re.test(content), `No ${name} leaked in ${rel}`);
  }
}

// 4. Deploy workflow security checks
const deployYmlPath = path.join(ROOT, '.github', 'workflows', 'deploy-gas.yml');
if (fs.existsSync(deployYmlPath)) {
  const deployYml = fs.readFileSync(deployYmlPath, 'utf8');
  assert(deployYml.includes('permissions:'), 'deploy-gas.yml declares explicit least-privilege permissions');
  assert(!/^\s*pull_request\s*:/m.test(deployYml), 'deploy-gas.yml does NOT trigger on pull_request (protects secrets)');
  assert(!/^\s*if:.*\bsecrets\./m.test(deployYml), 'deploy-gas.yml does NOT use secrets.* directly in step if: expressions');
}

if (process.exitCode && process.exitCode !== 0) {
  console.error('\n💥 Static QA Gate FAILED.');
  process.exit(1);
}
console.log('\n🎉 All Static QA Gate checks PASSED!');
