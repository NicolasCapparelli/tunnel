// Builds (unless --skip-build) the Android APK and publishes it to the user's phone via Dispatch.
//
// Usage:
//   npm run dispatch -- --notes "Short summary\n- Change 1\n- Change 2" [--skip-build] [--agent antigravity] [--builder Name]
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apk = path.join(
  root,
  "apps/mobile/android/app/build/outputs/apk/release/app-release.apk",
);
const icon = path.join(root, "apps/desktop/src-tauri/icons/icon.png");
const defaultLog = path.join(root, ".tools/android-build.log");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function findCli() {
  if (process.env.DISPATCH_BIN && existsSync(process.env.DISPATCH_BIN)) {
    return process.env.DISPATCH_BIN;
  }
  const name = process.platform === "win32" ? "dispatch.exe" : "dispatch";
  const candidates = [
    path.join(homedir(), ".local/bin", name),
    path.join(homedir(), ".cargo/bin", name),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  const probe = spawnSync(name, ["--version"], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (!probe.error && probe.status === 0) return name;
  fail(
    "Dispatch CLI not found on PATH or in ~/.local/bin or ~/.cargo/bin. Set DISPATCH_BIN or install dispatch.",
  );
}

function dispatchJson(cli, args) {
  const result = spawnSync(cli, [...args, "--json"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.error) fail(result.error.message);
  if (result.status !== 0) {
    fail(result.stderr?.trim() || result.stdout?.trim() || "Dispatch failed.");
  }
  return JSON.parse(result.stdout);
}

const { values } = parseArgs({
  options: {
    notes: { type: "string" },
    agent: { type: "string", default: "antigravity" },
    builder: { type: "string" },
    channel: { type: "string", default: "dev" },
    project: { type: "string", default: "Quanta" },
    "log-file": { type: "string" },
    "skip-build": { type: "boolean", default: false },
  },
});

if (!values.notes?.trim()) {
  fail(
    'Add --notes "Short summary\\n- First change\\n- Second change" describing this build.',
  );
}

const cli = findCli();
const status = dispatchJson(cli, ["status"]);
if (!status.daemon_online) {
  fail(
    "The Dispatch daemon is not running, so the phone could not download this. Start Dispatch (`dispatch start`), then retry.",
  );
}

const logFile = values["log-file"]
  ? path.resolve(root, values["log-file"])
  : defaultLog;

if (!values["skip-build"]) {
  console.log(`Building Android APK (log: ${path.relative(root, logFile)})...`);
  mkdirSync(path.dirname(logFile), { recursive: true });
  const output = openSync(logFile, "w");
  const build = spawnSync(
    process.execPath,
    [path.join(root, "tools/android.mjs")],
    {
      cwd: root,
      stdio: ["ignore", output, output],
      windowsHide: true,
    },
  );
  closeSync(output);
  if (build.status !== 0) {
    fail(`Android build failed. See ${path.relative(root, logFile)}.`);
  }
}

if (!existsSync(apk)) fail(`APK is missing: ${apk}`);

const sent = dispatchJson(cli, [
  "publish",
  apk,
  "--project",
  values.project,
  "--channel",
  values.channel,
  "--agent",
  values.agent,
  ...(existsSync(icon) ? ["--icon", icon] : []),
  "--notes",
  values.notes.replaceAll("\\n", "\n"),
  ...(existsSync(logFile) ? ["--log-file", logFile] : []),
  ...(values.builder ? ["--builder", values.builder] : []),
]);

console.log(
  `Dispatched ${sent.build.project_name} ${sent.build.version_display} (${sent.build.id})`,
);
console.log(`SHA-256: ${sent.build.sha256}`);
if (sent.deep_link) console.log(`Open on the phone: ${sent.deep_link}`);
console.log(
  sent.notification?.delivered
    ? "Phone notified."
    : `No phone notification: ${sent.notification?.message ?? "unknown reason"}`,
);
if (sent.daemon_online === false) {
  fail(
    "Saved locally, but the Dispatch daemon did not accept it, so the phone cannot download it yet.",
  );
}
