const {
  withAndroidManifest,
  withDangerousMod,
} = require("@expo/config-plugins");
const fs = require("fs");
const path = require("path");

const ICON_ALIASES = [
  { id: "quantum", className: ".LauncherQuantum", enabled: true },
  { id: "faceted", className: ".LauncherFaceted", enabled: false },
  { id: "refracted", className: ".LauncherRefracted", enabled: false },
  { id: "core", className: ".LauncherCore", enabled: false },
];

module.exports = (config) => {
  config = withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application[0];
    const activity = app.activity.find(
      (a) => a.$["android:name"] === ".MainActivity",
    );
    activity["intent-filter"] = (activity["intent-filter"] || []).filter(
      (f) => {
        const actions = (f.action || []).map((a) => a.$["android:name"]);
        const categories = (f.category || []).map((cat) => cat.$["android:name"]);
        if (
          actions.includes("android.intent.action.SEND") ||
          actions.includes("android.intent.action.SEND_MULTIPLE")
        ) {
          return false;
        }
        // Move MAIN/LAUNCHER onto switchable activity-aliases so the user can change app icons!
        if (
          actions.includes("android.intent.action.MAIN") &&
          categories.includes("android.intent.category.LAUNCHER")
        ) {
          return false;
        }
        return true;
      },
    );
    activity["meta-data"] = (activity["meta-data"] || []).filter(
      (m) => m.$["android:name"] !== "android.app.shortcuts",
    );
    activity["meta-data"].push({
      $: {
        "android:name": "android.app.shortcuts",
        "android:resource": "@xml/tunnel_share_targets",
      },
    });

    const aliasNames = new Set(ICON_ALIASES.map((a) => a.className));
    app["activity-alias"] = (app["activity-alias"] || []).filter(
      (a) => !aliasNames.has(a.$["android:name"]),
    );
    for (const alias of ICON_ALIASES) {
      app["activity-alias"].push({
        $: {
          "android:name": alias.className,
          "android:targetActivity": ".MainActivity",
          "android:enabled": alias.enabled ? "true" : "false",
          "android:exported": "true",
          "android:icon": `@mipmap/ic_launcher_${alias.id}`,
          "android:roundIcon": `@mipmap/ic_launcher_${alias.id}`,
          "android:label": "@string/app_name",
        },
        "intent-filter": [
          {
            action: [{ $: { "android:name": "android.intent.action.MAIN" } }],
            category: [
              { $: { "android:name": "android.intent.category.LAUNCHER" } },
            ],
          },
        ],
      });
    }
    return c;
  });

  return withDangerousMod(config, [
    "android",
    (c) => {
      const resRoot = path.join(c.modRequest.platformProjectRoot, "app/src/main/res");
      const xmlDir = path.join(resRoot, "xml");
      fs.mkdirSync(xmlDir, { recursive: true });
      const name = "app.tunnel.link.ShareActivity";
      fs.writeFileSync(
        path.join(xmlDir, "tunnel_share_targets.xml"),
        `<shortcuts xmlns:android="http://schemas.android.com/apk/res/android"><share-target android:targetClass="${name}"><data android:mimeType="*/*"/><category android:name="app.tunnel.TEXT_SHARE"/></share-target></shortcuts>`,
      );

      // Copy all 4 selectable icon variants into mipmap-xxxhdpi for activity-alias switching
      const mipmapDir = path.join(resRoot, "mipmap-xxxhdpi");
      fs.mkdirSync(mipmapDir, { recursive: true });
      const iconsSrcDir = path.join(c.modRequest.projectRoot, "assets/icons");
      for (const alias of ICON_ALIASES) {
        const src = path.join(iconsSrcDir, `${alias.id}.png`);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(mipmapDir, `ic_launcher_${alias.id}.png`));
        }
      }
      return c;
    },
  ]);
};
