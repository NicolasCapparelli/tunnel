const {
  withAndroidManifest,
  withDangerousMod,
} = require("@expo/config-plugins");
const fs = require("fs");
const path = require("path");

const WIDGET_PROVIDER_CLASS = "app.tunnel.link.QuantaQuickCaptureWidget";

const WIDGET_INFO_XML = `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:initialLayout="@layout/quanta_widget"
    android:minWidth="250dp"
    android:minHeight="56dp"
    android:minResizeWidth="180dp"
    android:minResizeHeight="48dp"
    android:targetCellWidth="4"
    android:targetCellHeight="1"
    android:resizeMode="horizontal|vertical"
    android:updatePeriodMillis="0"
    android:widgetCategory="home_screen" />
`;

const WIDGET_BG_XML = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="rectangle">
    <solid android:color="#18232e" />
    <stroke
        android:width="1dp"
        android:color="#2d3f50" />
    <corners android:radius="20dp" />
</shape>
`;

const WIDGET_PILL_BG_XML = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="rectangle">
    <solid android:color="#223140" />
    <stroke
        android:width="1dp"
        android:color="#354b60" />
    <corners android:radius="14dp" />
</shape>
`;

const WIDGET_LAYOUT_XML = `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="@drawable/quanta_widget_bg"
    android:gravity="center_vertical"
    android:orientation="horizontal"
    android:paddingLeft="10dp"
    android:paddingTop="8dp"
    android:paddingRight="10dp"
    android:paddingBottom="8dp">

    <LinearLayout
        android:id="@+id/widget_capture_bar"
        android:layout_width="0dp"
        android:layout_height="40dp"
        android:layout_weight="1"
        android:background="@drawable/quanta_widget_pill_bg"
        android:clickable="true"
        android:contentDescription="Capture to Prism"
        android:focusable="true"
        android:gravity="center_vertical"
        android:orientation="horizontal"
        android:paddingLeft="12dp"
        android:paddingRight="10dp">

        <TextView
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:layout_marginEnd="6dp"
            android:text="✦"
            android:textColor="#6fe0c2"
            android:textSize="14sp"
            android:textStyle="bold" />

        <TextView
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:ellipsize="end"
            android:maxLines="1"
            android:text="Capture to Prism…"
            android:textColor="#e6eff7"
            android:textSize="13sp" />
    </LinearLayout>

    <TextView
        android:id="@+id/widget_btn_camera"
        android:layout_width="36dp"
        android:layout_height="36dp"
        android:layout_marginStart="6dp"
        android:background="@drawable/quanta_widget_pill_bg"
        android:clickable="true"
        android:contentDescription="Camera capture"
        android:focusable="true"
        android:gravity="center"
        android:text="Cam"
        android:textColor="#6fe0c2"
        android:textSize="10.5sp"
        android:textStyle="bold" />

    <TextView
        android:id="@+id/widget_btn_ocr"
        android:layout_width="36dp"
        android:layout_height="36dp"
        android:layout_marginStart="5dp"
        android:background="@drawable/quanta_widget_pill_bg"
        android:clickable="true"
        android:contentDescription="OCR scan"
        android:focusable="true"
        android:gravity="center"
        android:text="OCR"
        android:textColor="#6fe0c2"
        android:textSize="10.5sp"
        android:textStyle="bold" />

    <TextView
        android:id="@+id/widget_btn_singularity"
        android:layout_width="36dp"
        android:layout_height="36dp"
        android:layout_marginStart="5dp"
        android:background="@drawable/quanta_widget_pill_bg"
        android:clickable="true"
        android:contentDescription="Open Singularity"
        android:focusable="true"
        android:gravity="center"
        android:text="◎"
        android:textColor="#6fe0c2"
        android:textSize="15sp"
        android:textStyle="bold" />

    <TextView
        android:id="@+id/widget_btn_search"
        android:layout_width="36dp"
        android:layout_height="36dp"
        android:layout_marginStart="5dp"
        android:background="@drawable/quanta_widget_pill_bg"
        android:clickable="true"
        android:contentDescription="Search Quanta"
        android:focusable="true"
        android:gravity="center"
        android:text="⌕"
        android:textColor="#6fe0c2"
        android:textSize="16sp"
        android:textStyle="bold" />
</LinearLayout>
`;

function hasQuantaSchemeFilter(activity) {
  const filters = activity["intent-filter"] || [];
  return filters.some((f) => {
    const actions = (f.action || []).map((a) => a.$["android:name"]);
    if (!actions.includes("android.intent.action.VIEW")) return false;
    const dataItems = f.data || [];
    return dataItems.some((d) => d.$ && d.$["android:scheme"] === "quanta");
  });
}

module.exports = (config) => {
  config = withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application[0];

    // 1. Ensure MainActivity accepts quanta://quick-capture deep links
    const mainActivity = (app.activity || []).find(
      (a) => a.$ && a.$["android:name"] === ".MainActivity",
    );
    if (mainActivity && !hasQuantaSchemeFilter(mainActivity)) {
      mainActivity["intent-filter"] = mainActivity["intent-filter"] || [];
      mainActivity["intent-filter"].push({
        action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
        category: [
          { $: { "android:name": "android.intent.category.DEFAULT" } },
          { $: { "android:name": "android.intent.category.BROWSABLE" } },
        ],
        data: [
          {
            $: {
              "android:scheme": "quanta",
              "android:host": "quick-capture",
            },
          },
        ],
      });
    }

    // 2. Register QuantaQuickCaptureWidget AppWidgetProvider receiver (idempotently)
    app.receiver = (app.receiver || []).filter(
      (r) => !(r.$ && r.$["android:name"] === WIDGET_PROVIDER_CLASS),
    );
    app.receiver.push({
      $: {
        "android:name": WIDGET_PROVIDER_CLASS,
        "android:exported": "true",
        "android:label": "Quanta Quick Capture",
      },
      "intent-filter": [
        {
          action: [
            {
              $: {
                "android:name": "android.appwidget.action.APPWIDGET_UPDATE",
              },
            },
          ],
        },
      ],
      "meta-data": [
        {
          $: {
            "android:name": "android.appwidget.provider",
            "android:resource": "@xml/quanta_widget_info",
          },
        },
      ],
    });

    return c;
  });

  return withDangerousMod(config, [
    "android",
    (c) => {
      const resRoot = path.join(
        c.modRequest.platformProjectRoot,
        "app/src/main/res",
      );
      const xmlDir = path.join(resRoot, "xml");
      const layoutDir = path.join(resRoot, "layout");
      const drawableDir = path.join(resRoot, "drawable");

      fs.mkdirSync(xmlDir, { recursive: true });
      fs.mkdirSync(layoutDir, { recursive: true });
      fs.mkdirSync(drawableDir, { recursive: true });

      fs.writeFileSync(path.join(xmlDir, "quanta_widget_info.xml"), WIDGET_INFO_XML);
      fs.writeFileSync(path.join(layoutDir, "quanta_widget.xml"), WIDGET_LAYOUT_XML);
      fs.writeFileSync(path.join(drawableDir, "quanta_widget_bg.xml"), WIDGET_BG_XML);
      fs.writeFileSync(
        path.join(drawableDir, "quanta_widget_pill_bg.xml"),
        WIDGET_PILL_BG_XML,
      );

      return c;
    },
  ]);
};
