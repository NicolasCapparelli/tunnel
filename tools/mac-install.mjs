// Packages the latest macOS release binary into a proper Quanta.app bundle
// (with app icon, LaunchServices registration, Dock persistence, and a `quanta` CLI on PATH).
//
// Usage:
//   node tools/mac-install.mjs [--build] [--no-dock] [--no-cli] [--launch]
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

if (process.platform !== "darwin") {
  console.error("mac-install.mjs only runs on macOS.");
  process.exit(1);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tauriConfPath = path.join(root, "apps/desktop/src-tauri/tauri.conf.json");
const tauriConf = JSON.parse(readFileSync(tauriConfPath, "utf8"));
const appName = tauriConf.productName || "Quanta";
const bundleId = tauriConf.identifier || "app.tunnel.desktop";
const version = tauriConf.version || "0.2.0";
const schemes = tauriConf.plugins?.["deep-link"]?.desktop?.schemes ?? [
  "quanta",
  "tunnel",
];

const binarySource = path.join(root, "target/release/tunnel-desktop");
const iconSource = path.join(root, "apps/desktop/src-tauri/icons/icon.icns");

const { values } = parseArgs({
  options: {
    build: { type: "boolean", default: false },
    "no-dock": { type: "boolean", default: false },
    "no-cli": { type: "boolean", default: false },
    launch: { type: "boolean", default: false },
  },
});

function run(command, args, opts = {}) {
  const res = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    stdio: opts.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    ...opts,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed (${res.status ?? res.signal})${res.stderr ? `: ${res.stderr.trim()}` : ""}`,
    );
  }
  return res.stdout?.trim() ?? "";
}

function canWrite(dir) {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function sha256(file) {
  if (!existsSync(file)) return null;
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function xmlEscape(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

if (values.build) {
  console.log("Building macOS desktop release...");
  run(process.execPath, [path.join(root, "tools/desktop.mjs"), "build"]);
}

if (!existsSync(binarySource)) {
  console.error(
    `Release binary missing at ${binarySource}. Run \`npm run build:desktop\` first (or pass --build).`,
  );
  process.exit(1);
}
if (!existsSync(iconSource)) {
  console.error(`App icon missing at ${iconSource}.`);
  process.exit(1);
}

const appsDir = canWrite("/Applications")
  ? "/Applications"
  : path.join(homedir(), "Applications");
mkdirSync(appsDir, { recursive: true });

const appPath = path.join(appsDir, `${appName}.app`);
const stagingPath = path.join(appsDir, `.${appName}.app.staging`);
const existingIconHash = sha256(
  path.join(appPath, "Contents/Resources/icon.icns"),
);
const newIconHash = sha256(iconSource);
const iconChanged = existingIconHash !== newIconHash;

rmSync(stagingPath, { recursive: true, force: true });
mkdirSync(path.join(stagingPath, "Contents/MacOS"), { recursive: true });
mkdirSync(path.join(stagingPath, "Contents/Resources"), { recursive: true });

const bundleBin = path.join(stagingPath, "Contents/MacOS", appName);
copyFileSync(binarySource, bundleBin);
chmodSync(bundleBin, 0o755);

copyFileSync(iconSource, path.join(stagingPath, "Contents/Resources/icon.icns"));

const urlSchemesXml = schemes
  .map((s) => `          <string>${xmlEscape(s)}</string>`)
  .join("\n");

const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>${xmlEscape(appName)}</string>
  <key>CFBundleDisplayName</key>
  <string>${xmlEscape(appName)}</string>
  <key>CFBundleIdentifier</key>
  <string>${xmlEscape(bundleId)}</string>
  <key>CFBundleExecutable</key>
  <string>${xmlEscape(appName)}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleIconFile</key>
  <string>icon.icns</string>
  <key>CFBundleShortVersionString</key>
  <string>${xmlEscape(version)}</string>
  <key>CFBundleVersion</key>
  <string>${xmlEscape(version)}</string>
  <key>LSMinimumSystemVersion</key>
  <string>10.15</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSLocalNetworkUsageDescription</key>
  <string>Quanta Tunnel sends text and files directly to linked devices on your local network.</string>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>${xmlEscape(bundleId)}</string>
      <key>CFBundleURLSchemes</key>
      <array>
${urlSchemesXml}
      </array>
    </dict>
  </array>
</dict>
</plist>
`;

writeFileSync(path.join(stagingPath, "Contents/Info.plist"), infoPlist, "utf8");

// Ad-hoc sign the bundle so macOS accepts the identity, caches the icon, and binds Dock/Touch ID cleanly.
run("codesign", ["--force", "--deep", "--sign", "-", stagingPath], {
  capture: true,
});

// Swap into place.
rmSync(appPath, { recursive: true, force: true });
renameSync(stagingPath, appPath);

// Remove stale iconless shell-wrapper stub in ~/Applications if we installed to /Applications.
if (appsDir === "/Applications") {
  const userStub = path.join(homedir(), "Applications", `${appName}.app`);
  const stubLauncher = path.join(userStub, "Contents/MacOS/launch");
  if (
    existsSync(stubLauncher) &&
    readFileSync(stubLauncher, "utf8").startsWith("#!/bin/sh")
  ) {
    rmSync(userStub, { recursive: true, force: true });
    console.log(`Removed legacy wrapper stub: ${userStub}`);
  }
}

// Refresh LaunchServices & Finder icon timestamp.
run("touch", [appPath], { capture: true });
const lsregister =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
if (existsSync(lsregister)) {
  run(lsregister, ["-f", appPath], { capture: true });
}

console.log(`Installed ${appName} ${version} bundle: ${appPath}`);

// Install CLI launcher on PATH so `quanta` works from any terminal.
let cliPath = null;
if (!values["no-cli"]) {
  const candidates = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(homedir(), ".local/bin"),
    path.join(homedir(), ".cargo/bin"),
  ];
  const binDir = candidates.find((dir) => existsSync(dir) && canWrite(dir));
  if (!binDir) {
    const fallback = path.join(homedir(), ".local/bin");
    mkdirSync(fallback, { recursive: true });
    cliPath = path.join(fallback, "quanta");
  } else {
    cliPath = path.join(binDir, "quanta");
  }

  const cliScript = `#!/bin/sh
APP="${appPath}"
BIN="$APP/Contents/MacOS/${appName}"
if [ ! -x "$BIN" ]; then
  echo "${appName}.app is not installed at $APP. Run: npm run mac:install" >&2
  exit 1
fi
case "\${1:-}" in
  -h|--help)
    cat <<'EOF'
Usage: quanta [options]
  quanta           Open or focus ${appName}.app (stays in the Dock with the app logo)
  quanta --fg      Run ${appName} directly in this terminal with stdout/stderr attached
  quanta --tray    Open ${appName} hidden in the menu bar tray
  quanta --path    Print the installed ${appName}.app path
EOF
    exit 0
    ;;
  --path)
    printf '%s\\n' "$APP"
    exit 0
    ;;
  --fg|--foreground|--exec)
    shift
    exec "$BIN" "$@"
    ;;
  *)
    if [ "$#" -gt 0 ]; then
      exec /usr/bin/open -a "$APP" --args "$@"
    else
      exec /usr/bin/open -a "$APP"
    fi
    ;;
esac
`;
  writeFileSync(cliPath, cliScript, "utf8");
  chmodSync(cliPath, 0o755);
  console.log(`Installed terminal executable: ${cliPath}`);
}

// Pin Quanta.app in the macOS Dock if not already pinned.
let dockUpdated = false;
if (!values["no-dock"]) {
  const checkPy = `
import plistlib, subprocess, sys
from urllib.parse import unquote
raw = subprocess.check_output(["defaults", "export", "com.apple.dock", "-"])
dock = plistlib.loads(raw)
def norm(u):
    u = unquote(u or "")
    if u.startswith("file://"):
        u = u[len("file://"):]
    return u.rstrip("/")
target = norm(sys.argv[1])
for item in dock.get("persistent-apps", []):
    url = item.get("tile-data", {}).get("file-data", {}).get("_CFURLString", "")
    if norm(url) == target:
        print("PRESENT")
        sys.exit(0)
print("MISSING")
`;
  const status = run("python3", ["-c", checkPy, appPath], { capture: true });
  if (status === "MISSING") {
    const targetUrl = `file://${encodeURI(appPath)}/`;
    const entry = `<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>${xmlEscape(targetUrl)}</string><key>_CFURLStringType</key><integer>15</integer></dict></dict></dict>`;
    run("defaults", ["write", "com.apple.dock", "persistent-apps", "-array-add", entry], {
      capture: true,
    });
    dockUpdated = true;
    console.log(`Pinned ${appName}.app in the macOS Dock.`);
  } else {
    console.log(`${appName}.app is already pinned in the macOS Dock.`);
  }

  if (dockUpdated || iconChanged) {
    run("killall", ["Dock"], { capture: true });
    console.log("Refreshed macOS Dock to display the latest app icon.");
  }
}

if (values.launch) {
  await new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/open", ["-a", appPath], {
      detached: true,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
  console.log(`Opened ${appPath}.`);
}
