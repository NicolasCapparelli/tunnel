// Local release launch contract. Build steps remain in this project's native tools.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync, readdirSync, readlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', windowsHide: true, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} failed (${result.status ?? result.signal}).`);
  return result.stdout?.trim();
}
export function pickIOS(devices, requested) {
  const phones = devices.filter(d => !d.simulator && d.available && d.platform === 'com.apple.platform.iphoneos' && d.interface === 'usb');
  const matches = requested ? phones.filter(d => d.identifier === requested) : phones;
  if (matches.length !== 1) throw new Error('Connect and trust one iPhone over USB, or set IOS_DEVICE_ID to a connected iPhone UDID.');
  return matches[0].identifier;
}
export function ps(value) { return `'${value.replaceAll("'", "''")}'`; }
export function sh(value) { return `'${value.replaceAll("'", "'\\''")}'`; }
export function xml(value) { return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'); }

export async function main(configFile, action) {
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  const root = path.resolve(path.dirname(configFile), config.root ?? '..');
  const cfg = config[action];
  if (!cfg) throw new Error(`${action} is not supported by this project.`);
  if (process.argv.slice(3).length) throw new Error(`npm run ${action} takes no flags. Use the build-only or development commands for other workflows.`);
  const platform = process.platform;
  if (cfg.hosts && !cfg.hosts.includes(platform)) throw new Error(`${action} supports these build hosts: ${cfg.hosts.join(', ')}.`);
  const env = { ...process.env, NODE_ENV: 'production' };
  const pathKeys = Object.keys(env).filter(k => k.toUpperCase() === 'PATH');
  const inherited = pathKeys.map(k => env[k]).find(Boolean) ?? '';
  for (const key of pathKeys) delete env[key];
  env.PATH = [path.join(homedir(), '.cargo/bin'), inherited].join(path.delimiter);
  const resolve = value => value.replaceAll('{root}', root).replaceAll('{node}', process.execPath).replaceAll('{tsx}', pathToFileURL(path.join(root, 'app/node_modules/tsx/dist/loader.mjs')).href);
  for (const [key, value] of Object.entries(cfg.env ?? {})) env[key] = resolve(value);
  const options = { cwd: root, env };
  function step(spec) {
    if (spec.ifMissing && existsSync(path.resolve(root, spec.ifMissing))) return;
    const [kind, ...args] = spec.command;
    const command = kind === 'node' ? process.execPath : kind;
    run(command, args.map(resolve), { ...options, cwd: path.resolve(root, spec.cwd ?? '.') });
  }
  if (action === 'ios') {
    if (platform !== 'darwin') throw new Error('iOS requires macOS, Xcode and an Apple signing team.');
    const output = run('xcrun', ['xcdevice', 'list', '--timeout', '10'], { ...options, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    const device = pickIOS(JSON.parse(output), env.IOS_DEVICE_ID);
    const app = path.resolve(root, cfg.app ?? '.');
    const require = createRequire(path.join(app, 'package.json'));
    run(process.execPath, [require.resolve('expo/bin/cli'), 'prebuild', '--platform', 'ios', '--no-install'], { ...options, cwd: app });
    run(process.execPath, [require.resolve('expo/bin/cli'), 'run:ios', '--configuration', 'Release', '--no-bundler', '--device', device], { ...options, cwd: app });
    return;
  }
  if (action === 'android') {
    const properties = path.resolve(root, cfg.app ?? '.', 'android/local.properties');
    const configuredSDK = existsSync(properties) ? readFileSync(properties, 'utf8').match(/^sdk\.dir\s*=\s*(.+)$/m)?.[1]?.trim().replaceAll('\\:', ':').replaceAll('\\\\', '\\') : undefined;
    const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || configuredSDK || (platform === 'win32'
      ? path.join(env.LOCALAPPDATA || path.join(homedir(), 'AppData/Local'), 'Android/Sdk')
      : path.join(homedir(), platform === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk'));
    const adb = path.join(sdk, 'platform-tools', platform === 'win32' ? 'adb.exe' : 'adb');
    if (!existsSync(adb)) throw new Error('Android platform tools not found. Set ANDROID_HOME.');
    env.ANDROID_HOME = sdk;
    env.ANDROID_SDK_ROOT = sdk;
    if (!env.JAVA_HOME && platform === 'win32' && env.ProgramFiles) {
      const studioJava = path.join(env.ProgramFiles, 'Android/Android Studio/jbr');
      if (existsSync(studioJava)) env.JAVA_HOME = studioJava;
    } else if (!env.JAVA_HOME && platform === 'darwin') {
      const macStudioJava = '/Applications/Android Studio.app/Contents/jbr/Contents/Home';
      if (existsSync(macStudioJava)) env.JAVA_HOME = macStudioJava;
    }
    // -d explicitly excludes emulators and network-only transports. It fails if USB selection is ambiguous.
    const serial = run(adb, ['-d', 'get-serialno'], { ...options, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    if (!serial || serial === 'unknown') throw new Error('Connect one USB-authorized Android device.');
    env.ANDROID_SERIAL = serial;
    if (cfg.expo) {
      const app = path.resolve(root, cfg.app ?? '.');
      const require = createRequire(path.join(app, 'package.json'));
      // Refresh config plugins without deleting the existing native project or its build cache.
      run(process.execPath, [require.resolve('expo/bin/cli'), 'prebuild', '--platform', 'android', '--no-install'], { ...options, cwd: app });
      run(process.execPath, [require.resolve('expo/bin/cli'), 'run:android', '--variant', 'release', '--no-bundler', '--device', serial], { ...options, cwd: app });
    } else {
      for (const spec of cfg.build) step(spec);
      const apk = path.resolve(root, cfg.apk);
      if (!existsSync(apk)) throw new Error(`Build succeeded but APK is missing: ${apk}`);
      run(adb, ['-s', serial, 'install', '-r', apk], options);
      // Resolve the real launcher component. A failed launch must fail this command.
      const component = run(adb, ['-s', serial, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', cfg.id], { ...options, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).split(/\r?\n/).find(l => l.includes('/'));
      if (!component) throw new Error(`No launcher activity found for ${cfg.id}.`);
      const launch = run(adb, ['-s', serial, 'shell', 'am', 'start', '-W', '-n', component], { ...options, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
      if (/Error:|Exception|Status:\s*(?!ok\b)\S+/i.test(launch)) throw new Error(launch);
      console.log(launch);
    }
    console.log('Latest standalone app installed and opened. No development server is running.');
    return;
  }
  if (!['desktop', 'windows', 'mac'].includes(action)) throw new Error('Use android, ios, windows, mac or desktop.');
  const target = path.resolve(root, cfg.target);
  env.CARGO_TARGET_DIR = target;
  const exe = path.join(target, 'release', cfg.binary + (platform === 'win32' ? '.exe' : ''));
  const installDir = path.join(homedir(), platform === 'win32' ? 'AppData/Local' : '.local/share', 'ProjectApps', config.name.replace(/[^a-z0-9-]/gi, '-'));
  mkdirSync(installDir, { recursive: true });
  // Windows locks running executables. Stop only this checkout's binary, never another checkout by process name.
  if (platform === 'win32') {
    const owned = [exe, ...(cfg.previousExecutables ?? []).map(p => path.resolve(root, p))];
    const stop = `$ErrorActionPreference='Stop'; $p=@(${owned.map(ps).join(',')}); Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $p -contains $_.ExecutablePath } | ForEach-Object { & taskkill.exe /PID $_.ProcessId /T /F | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'Could not stop the previous app instance.' } }`;
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', stop], options);
  } else {
    let pids;
    if (platform === 'linux') {
      pids = readdirSync('/proc').filter(p => /^\d+$/.test(p)).filter(pid => {
        try { return readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, '') === exe; }
        catch (error) { if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) return false; throw error; }
      }).map(Number);
    } else {
      const output = run('ps', ['-axo', 'pid=,comm='], { ...options, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
      pids = output.split(/\r?\n/).map(l => /^\s*(\d+)\s+(.+)$/.exec(l)).filter(m => m && m[2] === exe).map(m => Number(m[1]));
    }
    for (const pid of pids) process.kill(pid, 'SIGTERM');
    const deadline = Date.now() + 10000;
    for (const pid of pids) {
      for (;;) {
        try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') break; throw error; }
        if (Date.now() > deadline) throw new Error('Previous app did not exit. Close it and retry.');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
  }
  for (const spec of cfg.build) step(spec);
  if (!existsSync(exe)) throw new Error(`Expected executable not found: ${exe}`);
  const launchEnv = Object.fromEntries(Object.entries(cfg.env ?? {}).map(([k, v]) => [k, resolve(v)]));
  if (platform === 'win32') {
    // WScript carries per-app runtime environment into search launches without leaving a console open.
    const vbs = value => `"${value.replaceAll('"', '""')}"`;
    const launcher = path.join(installDir, 'open.vbs');
    const lines = ['Set s = CreateObject("WScript.Shell")', `s.CurrentDirectory = ${vbs(root)}`];
    for (const [key, value] of Object.entries(launchEnv)) lines.push(`s.Environment("PROCESS")(${vbs(key)}) = ${vbs(value)}`);
    lines.push(`s.Run ${vbs('"' + exe + '"')}, 1, False`);
    writeFileSync(launcher, lines.join('\r\n') + '\r\n');
    const script = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) ${ps(config.name + '.lnk')})); $s.TargetPath=Join-Path $env:WINDIR 'System32\\wscript.exe'; $s.Arguments=${ps('"' + launcher + '"')}; $s.WorkingDirectory=${ps(root)}; $s.IconLocation=${ps(exe + ',0')}; $s.Description=${ps(config.name)}; $s.Save()`;
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], options);
  } else if (platform === 'darwin') {
    const bundle = path.join(homedir(), 'Applications', config.name + '.app', 'Contents');
    mkdirSync(path.join(bundle, 'MacOS'), { recursive: true });
    writeFileSync(path.join(bundle, 'Info.plist'), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleName</key><string>${xml(config.name)}</string><key>CFBundleIdentifier</key><string>${xml(cfg.id)}</string><key>CFBundleExecutable</key><string>launch</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
    const launcher = path.join(bundle, 'MacOS/launch');
    writeFileSync(launcher, `#!/bin/sh\ncd ${sh(root)} || exit 1\n${Object.entries(launchEnv).map(([k,v]) => `export ${k}=${sh(v)}\n`).join('')}exec ${sh(exe)}\n`);
    chmodSync(launcher, 0o755);
    run('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', path.dirname(bundle)], options);
  } else if (platform === 'linux') {
    const launcher = path.join(installDir, 'open');
    writeFileSync(launcher, `#!/bin/sh\ncd ${sh(root)} || exit 1\n${Object.entries(launchEnv).map(([k,v]) => `export ${k}=${sh(v)}\n`).join('')}exec ${sh(exe)}\n`);
    chmodSync(launcher, 0o755);
    const applications = path.join(env.XDG_DATA_HOME || path.join(homedir(), '.local/share'), 'applications');
    mkdirSync(applications, { recursive: true });
    writeFileSync(path.join(applications, cfg.id + '.desktop'), `[Desktop Entry]\nType=Application\nName=${config.name}\nExec="${launcher.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('`', '\\`').replaceAll('$', '\\$')}"\nTerminal=false\nCategories=Utility;\n`);
  } else throw new Error(`Unsupported desktop OS: ${platform}`);
  await new Promise((resolveSpawn, reject) => {
    const child = spawn(exe, [], { ...options, env: { ...env, ...launchEnv }, detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolveSpawn(); });
  });
  console.log(`${config.name} rebuilt, registered in the application menu, and launched.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(fileURLToPath(new URL('./platform-commands.json', import.meta.url)), process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
