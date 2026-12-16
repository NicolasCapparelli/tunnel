import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pickIOS, ps, sh, run } from './platform-command.mjs';

test('iOS selects an available USB iPhone and rejects simulators, Wi-Fi, unavailable or ambiguous devices', () => {
  const iphone = { identifier: 'phone', simulator: false, available: true, platform: 'com.apple.platform.iphoneos', interface: 'usb' };
  assert.equal(pickIOS([iphone, { ...iphone, identifier: 'sim', simulator: true }]), 'phone');
  for (const patch of [{ interface: 'network' }, { available: false }, { simulator: true }]) assert.throws(() => pickIOS([{ ...iphone, ...patch }]));
  assert.throws(() => pickIOS([iphone, { ...iphone, identifier: 'second' }]));
  assert.equal(pickIOS([iphone, { ...iphone, identifier: 'second' }], 'second'), 'second');
});
test('shell literals preserve apostrophes without command interpolation', () => {
  assert.equal(ps("C:\\O'Brien\\$foo"), "'C:\\O''Brien\\$foo'");
  assert.equal(sh("O'Brien $(bad)"), "'O'\\''Brien $(bad)'");
});
test('a failed or missing subprocess fails the caller', () => {
  assert.throws(() => run(process.execPath, ['-e', 'process.exit(7)'], { stdio: 'ignore' }), /failed \(7\)/);
  assert.throws(() => run('nonexistent-project-command-92381', [], { stdio: 'ignore' }));
});

async function fixture(t, config, action, { failBuild = false, platform = 'win32', launchOutput = 'Status: ok' } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'platform-command-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sdk = path.join(dir, 'sdk');
  mkdirSync(path.join(sdk, 'platform-tools'), { recursive: true });
  writeFileSync(path.join(sdk, 'platform-tools', platform === 'win32' ? 'adb.exe' : 'adb'), '');
  const configFile = path.join(dir, 'platform-commands.json');
  writeFileSync(configFile, JSON.stringify({ name: 'Test App', root: '.', ...config }));
  const calls = [];
  const spawnSync = (command, args, options) => {
    calls.push({ command, args, options });
    if (args.includes('fake-build')) {
      if (failBuild) return { status: 9 };
      if (action === 'android') writeFileSync(path.join(dir, 'fresh.apk'), 'fresh binary');
      else {
        mkdirSync(path.join(dir, 'target/release'), { recursive: true });
        writeFileSync(path.join(dir, 'target/release', 'test' + (platform === 'win32' ? '.exe' : '')), 'fresh binary');
      }
    }
    let stdout = '';
    if (args.includes('get-serialno')) stdout = 'USB123';
    if (args.includes('resolve-activity')) stdout = 'app.test/.MainActivity';
    if (args.includes('start') && args.includes('-W')) stdout = launchOutput;
    if (command === 'ps') stdout = '';
    return { status: 0, stdout };
  };
  const spawn = (command, args, options) => {
    calls.push({ command, args, options, detached: true });
    const child = new EventEmitter();
    child.unref = () => calls.push({ unref: true });
    queueMicrotask(() => child.emit('spawn'));
    return child;
  };
  const context = vm.createContext({ process: { argv: [process.execPath, 'fixture', action], platform, execPath: process.execPath, env: { ANDROID_HOME: sdk, WINDIR: 'C:\\Windows' } }, console: { log() {} }, setTimeout });
  const moduleURL = import.meta.url;
  const mod = new vm.SourceTextModule(readFileSync(new URL('./platform-command.mjs', import.meta.url), 'utf8'), { context, initializeImportMeta(meta) { meta.url = moduleURL; } });
  await mod.link(async specifier => {
    const original = await import(specifier);
    const exports = { ...original };
    if (specifier === 'node:child_process') Object.assign(exports, { spawn, spawnSync });
    if (specifier === 'node:os') exports.homedir = () => dir;
    if (specifier === 'node:fs') exports.readdirSync = (...args) => args[0] === '/proc' ? [] : original.readdirSync(...args);
    const synthetic = new vm.SyntheticModule(Object.keys(exports), function() { for (const [key, value] of Object.entries(exports)) this.setExport(key, value); }, { context });
    return synthetic;
  });
  await mod.evaluate();
  return { execute: () => mod.namespace.main(configFile, action), calls, dir };
}
const android = { android: { build: [{ command: ['node', 'fake-build'] }], apk: 'fresh.apk', id: 'app.test' } };
const desktop = { desktop: { build: [{ command: ['node', 'fake-build'] }], target: 'target', binary: 'test', id: 'app.test', env: { SERVICE: '{root}/service.ts' } } };

test('Android builds before install, preserves app data, targets USB and confirms the launcher starts', async t => {
  const f = await fixture(t, android, 'android');
  await f.execute();
  assert.deepEqual(f.calls.map(c => c.args[0]), ['-d', 'fake-build', '-s', '-s', '-s']);
  assert.ok(f.calls[2].args.includes('-r'));
  assert.equal(f.calls[2].args[1], 'USB123');
  assert.ok(f.calls[4].args.includes('-W'));
  assert.equal(f.calls[1].options.env.ANDROID_SERIAL, 'USB123');
});
test('Android never installs a stale APK after a build failure', async t => {
  const f = await fixture(t, android, 'android', { failBuild: true });
  await assert.rejects(f.execute, /failed/);
  assert.equal(f.calls.length, 2);
});
test('native generation runs automatically for a new checkout and is reused when present', async t => {
  const config = { android: { ...android.android, build: [{ command: ['node', 'fake-init'], ifMissing: 'generated/manifest.xml' }, ...android.android.build] } };
  const f = await fixture(t, config, 'android');
  await f.execute();
  assert.ok(f.calls.some(c => c.args.includes('fake-init')));
  mkdirSync(path.join(f.dir, 'generated'));
  writeFileSync(path.join(f.dir, 'generated/manifest.xml'), '<manifest/>');
  f.calls.length = 0;
  await f.execute();
  assert.ok(!f.calls.some(c => c.args.includes('fake-init')));
  assert.ok(f.calls.some(c => c.args.includes('fake-build')));
});
test('Android reports a launcher error even when adb itself exits successfully', async t => {
  const f = await fixture(t, android, 'android', { launchOutput: 'Error: Activity not started' });
  await assert.rejects(f.execute, /Activity not started/);
});
for (const platform of ['win32', 'darwin', 'linux']) {
  test(`desktop on ${platform} rebuilds, registers an application and detaches before returning`, async t => {
    const f = await fixture(t, desktop, 'desktop', { platform });
    await f.execute();
    const launched = f.calls.find(c => c.detached);
    assert.ok(launched.command.endsWith('test' + (platform === 'win32' ? '.exe' : '')));
    assert.equal(launched.options.stdio, 'ignore');
    assert.equal(launched.options.env.SERVICE, f.dir + '/service.ts');
    assert.ok(f.calls.at(-1).unref);
    assert.ok(f.calls.find(c => c.args?.includes('fake-build')));
    if (platform === 'win32') {
      assert.ok(f.calls.find(c => c.args?.some(a => a.includes('CreateShortcut'))));
      const vbs = readFileSync(path.join(f.dir, 'AppData/Local/ProjectApps/Test-App/open.vbs'), 'utf8');
      assert.ok(vbs.includes('Environment("PROCESS")("SERVICE")'));
      assert.ok(vbs.includes(', 1, False'));
    } else if (platform === 'darwin') assert.ok(readFileSync(path.join(f.dir, 'Applications/Test App.app/Contents/Info.plist'), 'utf8').includes('CFBundleExecutable'));
    else assert.ok(readFileSync(path.join(f.dir, '.local/share/applications/app.test.desktop'), 'utf8').includes('Terminal=false'));
  });
}
test('desktop build failure cannot register or launch an old executable', async t => {
  const f = await fixture(t, desktop, 'desktop', { failBuild: true });
  await assert.rejects(f.execute, /failed/);
  assert.ok(!f.calls.some(c => c.detached || c.args?.some(a => a.includes('CreateShortcut'))));
});
