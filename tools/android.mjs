import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mobileDir = path.join(root, "apps", "mobile");
const androidDir = path.join(mobileDir, "android");
const platform = process.platform;

const env = { ...process.env, NODE_ENV: "production" };

const properties = path.join(androidDir, "local.properties");
const configuredSdk = existsSync(properties)
  ? readFileSync(properties, "utf8")
      .match(/^sdk\.dir\s*=\s*(.+)$/m)?.[1]
      ?.trim()
      .replaceAll("\\:", ":")
      .replaceAll("\\\\", "\\")
  : undefined;

const sdk =
  env.ANDROID_HOME ||
  env.ANDROID_SDK_ROOT ||
  configuredSdk ||
  (platform === "win32"
    ? path.join(
        env.LOCALAPPDATA || path.join(homedir(), "AppData/Local"),
        "Android/Sdk",
      )
    : path.join(
        homedir(),
        platform === "darwin" ? "Library/Android/sdk" : "Android/Sdk",
      ));

env.ANDROID_HOME = sdk;
env.ANDROID_SDK_ROOT = sdk;

if (!env.JAVA_HOME) {
  if (platform === "win32" && env.ProgramFiles) {
    const jbr = path.join(env.ProgramFiles, "Android/Android Studio/jbr");
    if (existsSync(jbr)) env.JAVA_HOME = jbr;
  } else if (platform === "darwin") {
    const jbr = "/Applications/Android Studio.app/Contents/jbr/Contents/Home";
    if (existsSync(jbr)) env.JAVA_HOME = jbr;
  }
}

function runStep(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const require = createRequire(path.join(mobileDir, "package.json"));
const expoCli = require.resolve("expo/bin/cli");
runStep(
  process.execPath,
  [expoCli, "prebuild", "--platform", "android", "--no-install"],
  mobileDir,
);

const gradlew = path.join(
  androidDir,
  platform === "win32" ? "gradlew.bat" : "gradlew",
);
if (!existsSync(gradlew)) {
  console.error(`Gradle wrapper missing at ${gradlew}`);
  process.exit(1);
}

runStep(
  gradlew,
  ["assembleRelease", "-PreactNativeArchitectures=arm64-v8a"],
  androidDir,
);
