'use strict';
// Testa src/portal.js contra o portal falso (test/fake-portal.py) num barramento D-Bus de sessão.
// Roda só no Linux, dentro de `dbus-run-session`: veja test/run-portal-test.sh.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { requestAutostart, requestPath, readResult } = require('../src/portal');

test('requestPath segue o formato do xdg-desktop-portal', () => {
  assert.strictEqual(
    requestPath(':1.42', 'zapwinabc'),
    '/org/freedesktop/portal/desktop/request/1_42/zapwinabc',
  );
});

test('readResult lê variantes do a{sv}', () => {
  const results = [['background', [[{ type: 'b' }], [true]]], ['autostart', [[{ type: 'b' }], [false]]]];
  assert.strictEqual(readResult(results, 'background'), true);
  assert.strictEqual(readResult(results, 'autostart'), false);
  assert.strictEqual(readResult(results, 'outro'), undefined);
});

const canRun = process.platform === 'linux' && !!process.env.DBUS_SESSION_BUS_ADDRESS;

async function withPortal(env, fn) {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'portal-')), 'log.json');
  const proc = spawn('python3', [path.join(__dirname, 'fake-portal.py')], {
    env: { ...process.env, FAKE_PORTAL_LOG: log, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => { if (String(d).includes('pronto')) resolve(); });
    proc.on('exit', (code) => reject(new Error(`portal falso saiu com código ${code}`)));
  });
  try {
    return await fn(() => JSON.parse(fs.readFileSync(log, 'utf8')));
  } finally {
    proc.kill();
  }
}

test('liga o início com a sessão pelo portal', { skip: !canRun }, async () => {
  await withPortal({}, async (readLog) => {
    const ok = await requestAutostart({ enable: true, commandline: ['zapwin', '--hidden'], reason: 'teste' });
    assert.strictEqual(ok, true);
    assert.deepStrictEqual(readLog(), {
      parent_window: '', reason: 'teste', autostart: true, commandline: ['zapwin', '--hidden'],
    });
  });
});

test('desliga o início com a sessão pelo portal', { skip: !canRun }, async () => {
  await withPortal({}, async (readLog) => {
    const ok = await requestAutostart({ enable: false, commandline: ['zapwin', '--hidden'], reason: 'teste' });
    assert.strictEqual(ok, false);
    assert.strictEqual(readLog().autostart, false);
  });
});

test('rejeita quando o usuário nega', { skip: !canRun }, async () => {
  await withPortal({ FAKE_PORTAL_DENY: '1' }, async () => {
    await assert.rejects(
      requestAutostart({ enable: true, commandline: ['zapwin', '--hidden'], reason: 'teste' }),
      /negada/,
    );
  });
});

test('rejeita quando não há portal', { skip: !canRun }, async () => {
  await assert.rejects(
    requestAutostart({ enable: true, commandline: ['zapwin', '--hidden'], reason: 'teste' }),
    /indisponível/,
  );
});
