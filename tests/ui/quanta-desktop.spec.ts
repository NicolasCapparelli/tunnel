import { test, expect, type Locator, type Page } from "@playwright/test";

async function pointerDrag(
  page: Page,
  from: Locator,
  to: Locator,
  targetYFraction = 0.5,
) {
  const fromBox = await from.boundingBox();
  const toBox = await to.boundingBox();
  if (!fromBox || !toBox) {
    throw new Error("Could not resolve bounding boxes for pointer drag.");
  }
  const startX = fromBox.x + fromBox.width * 0.45;
  const startY = fromBox.y + fromBox.height * 0.5;
  const endX = toBox.x + toBox.width * 0.45;
  const endY = toBox.y + toBox.height * targetYFraction;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  // Move in steps so threshold (>5px) + pointermove hit-testing fires naturally
  await page.mouse.move(startX, startY + 8, { steps: 3 });
  await page.mouse.move(endX, endY, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);
}

test.describe("Quanta Desktop End-to-End Verification", () => {
  test("verifies fixed topbar, no Tunnel dot, left-aligned no-count sidebar, real pointer drag-and-drop, chat feed order, 3D Prism, and drill-down Settings", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto("/");

    // Wait for local SQLite runtime & Prism stage to hydrate
    await expect(page.locator(".prism-3d-wrap svg polygon").first()).toBeVisible({
      timeout: 15_000,
    });

    // 1. Top tab bar NEVER shifts across Prism -> Tunnel -> Settings -> Prism
    const nav = page.locator(".topbar-nav");
    const xPrism = (await nav.boundingBox())!.x;
    await page.getByRole("button", { name: "Tunnel", exact: true }).click();
    const xTunnel = (await nav.boundingBox())!.x;
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const xSettings = (await nav.boundingBox())!.x;
    await page.getByRole("button", { name: "Prism", exact: true }).click();
    const xBack = (await nav.boundingBox())!.x;
    expect(Math.abs(xPrism - xTunnel)).toBeLessThan(0.5);
    expect(Math.abs(xPrism - xSettings)).toBeLessThan(0.5);
    expect(Math.abs(xPrism - xBack)).toBeLessThan(0.5);

    // 2. No stuck notification dot on Tunnel tab
    await expect(page.locator(".topbar-nav .nav-dot")).toHaveCount(0);

    // 3. No sidebar counts, left-aligned Singularity, and smooth drawer toggle
    await expect(page.locator(".project-drawer .tree-count")).toHaveCount(0);
    const singAlign = await page
      .locator(".drawer-singularity-btn")
      .evaluate((el) => getComputedStyle(el).textAlign);
    expect(singAlign).toBe("left");

    const drawerToggle = page.getByTitle("Toggle projects drawer");
    await drawerToggle.click();
    await expect(page.locator(".project-drawer")).toHaveClass(/collapsed/);
    await page.waitForTimeout(280);
    expect((await page.locator(".project-drawer").boundingBox())!.width).toBeLessThan(1);
    await drawerToggle.click();
    await expect(page.locator(".project-drawer")).toHaveClass(/open/);
    await page.waitForTimeout(280);
    expect((await page.locator(".project-drawer").boundingBox())!.width).toBeGreaterThan(250);

    // 4. Create 2 projects (Alpha, Beta) and 2 new empty sidebar sections (Information, Work)
    const createProject = async (name: string) => {
      await page.getByRole("button", { name: "New project", exact: true }).click();
      await page.locator(".quanta-modal input.quanta-input").fill(name);
      await page.locator(".quanta-modal button[type='submit']").click();
      await expect(
        page.locator(".tree-row .tree-name", { hasText: name }),
      ).toBeVisible();
    };

    const createSidebarSection = async (name: string) => {
      await page
        .getByRole("button", { name: "New sidebar section", exact: true })
        .click();
      await page.locator(".quanta-modal input.quanta-input").fill(name);
      await page.locator(".quanta-modal button[type='submit']").click();
      await expect(
        page.locator(".sidebar-group-name", { hasText: name }),
      ).toBeVisible();
    };

    await createProject("Alpha");
    await createProject("Beta");
    await createSidebarSection("Information");
    await createSidebarSection("Work");

    // Still zero counts after creating projects
    await expect(page.locator(".project-drawer .tree-count")).toHaveCount(0);

    const alphaRow = page.locator(".tree-row", { hasText: "Alpha" }).first();
    const betaRow = page.locator(".tree-row", { hasText: "Beta" }).first();
    const infoBlock = page.locator(".sidebar-group-block", {
      has: page.locator(".sidebar-group-name", { hasText: "Information" }),
    });
    const infoEmptyBox = infoBlock.locator(".sidebar-group-empty");
    await expect(infoEmptyBox).toBeVisible();

    // 5a. REAL POINTER DRAG: drop Alpha onto the brand-new empty Information section!
    await pointerDrag(page, alphaRow, infoEmptyBox, 0.5);
    await expect(
      infoBlock.locator(".sidebar-group-list .tree-name", { hasText: "Alpha" }),
    ).toBeVisible();
    await expect(infoEmptyBox).toHaveCount(0);

    // 5b. REAL POINTER DRAG: drop Beta onto the MIDDLE of Alpha -> nests Beta inside Alpha!
    const alphaInInfo = infoBlock
      .locator(".tree-row", { hasText: "Alpha" })
      .first();
    await pointerDrag(page, betaRow, alphaInInfo, 0.5);
    await expect(
      infoBlock.locator(".tree-children .tree-name", { hasText: "Beta" }),
    ).toBeVisible();

    // Verify nested Beta is visually indented clearly further right than parent Alpha!
    const alphaNameBox = (await alphaInInfo.locator(".tree-name").boundingBox())!;
    const betaNameBox = (await infoBlock
      .locator(".tree-children .tree-name", { hasText: "Beta" })
      .boundingBox())!;
    expect(betaNameBox.x).toBeGreaterThan(alphaNameBox.x + 12);

    // 5c. REAL POINTER DRAG: drop Beta onto the TOP 15% of Alpha -> reorders Beta ABOVE Alpha inside Information!
    const betaNested = infoBlock
      .locator(".tree-children .tree-row", { hasText: "Beta" })
      .first();
    await pointerDrag(page, betaNested, alphaInInfo, 0.12);
    await expect(infoBlock.locator(".tree-children")).toHaveCount(0);
    const infoNames = await infoBlock
      .locator(".sidebar-group-list .tree-name")
      .allTextContents();
    expect(infoNames).toEqual(["Beta", "Alpha"]);

    // 5d. REAL POINTER DRAG: drop Beta onto PROJECTS ungrouped header -> pulls Beta OUT of Information!
    const betaInInfo = infoBlock
      .locator(".tree-row", { hasText: "Beta" })
      .first();
    const ungroupedHeader = page.locator(".drawer-projects-header");
    await pointerDrag(page, betaInInfo, ungroupedHeader, 0.5);
    await expect(
      infoBlock.locator(".sidebar-group-list .tree-name", { hasText: "Beta" }),
    ).toHaveCount(0);
    await expect(
      page.locator(".tree-row .tree-name", { hasText: "Beta" }),
    ).toBeVisible();

    // 5e. REAL POINTER DRAG: reorder Work section above Information section!
    const workHeader = page
      .locator(".sidebar-group-header", { hasText: "Work" })
      .first();
    const infoHeader = page
      .locator(".sidebar-group-header", { hasText: "Information" })
      .first();
    await pointerDrag(page, workHeader, infoHeader, 0.2);
    const sectionOrder = await page
      .locator(".sidebar-group-name")
      .allTextContents();
    expect(sectionOrder).toEqual(["Work", "Information"]);

    // 6. Chat-style Quanta feed + in-project composer (oldest top, latest right above input!)
    await infoBlock.locator(".tree-label-btn", { hasText: "Alpha" }).click();
    await expect(page.locator(".feed-title")).toContainText("Alpha");

    const editor = page.locator(".project-composer-dock .prism-editor");
    await editor.click();
    await page.keyboard.type("First chat message");
    await page.locator(".project-composer-dock .prism-submit-btn").click();
    await expect(page.locator(".quanta-chat-msg")).toHaveCount(1);

    await page.waitForTimeout(25);
    await editor.click();
    await page.keyboard.type("Second chat message");
    await page.locator(".project-composer-dock .prism-submit-btn").click();
    await expect(page.locator(".quanta-chat-msg")).toHaveCount(2);

    const msgs = await page.locator(".quanta-chat-msg .quanta-card-text").allTextContents();
    expect(msgs).toEqual(["First chat message", "Second chat message"]);

    const firstBox = (await page.locator(".quanta-chat-msg").nth(0).boundingBox())!;
    const secondBox = (await page.locator(".quanta-chat-msg").nth(1).boundingBox())!;
    const dockBox = (await page.locator(".project-composer-dock").boundingBox())!;
    expect(firstBox.y).toBeLessThan(secondBox.y);
    expect(secondBox.y + secondBox.height).toBeLessThanOrEqual(dockBox.y + 4);

    // 7. Interactive 3D Prism on Desktop (grab to spin + typing + backspace + send!)
    await page.getByRole("button", { name: "Prism", exact: true }).click();
    const prismWrap = page.locator(".prism-3d-wrap");
    await expect(prismWrap).toBeVisible();
    const beforePoints = await prismWrap.locator("polygon").first().getAttribute("points");
    const pBox = (await prismWrap.boundingBox())!;
    await page.mouse.move(pBox.x + pBox.width / 2, pBox.y + pBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(pBox.x + pBox.width / 2 + 80, pBox.y + pBox.height / 2 - 40, {
      steps: 6,
    });
    await page.mouse.up();
    const afterPoints = await prismWrap.locator("polygon").first().getAttribute("points");
    expect(afterPoints).not.toBe(beforePoints);

    // Typing @Alpha, picking pill closes autocomplete immediately, typing continues without extra space,
    // /Ideas section trigger works, and switching to Tunnel and back preserves pills + text!
    const mainEditor = page.locator(".prism-stage .prism-editor");
    await mainEditor.click();
    await page.keyboard.type("@Alp");
    await expect(page.locator(".prism-autocomplete")).toBeVisible();
    await page.locator(".prism-ac-item", { hasText: "Alpha" }).first().click();
    await expect(page.locator(".prism-autocomplete")).toHaveCount(0);
    await expect(mainEditor.locator(".prism-pill", { hasText: "@Alpha" })).toBeVisible();

    // Keep typing immediately without pressing Space — autocomplete must stay closed!
    await page.keyboard.type("draft persists");
    await expect(page.locator(".prism-autocomplete")).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await expect(mainEditor).toContainText("draft persist");

    // Switch to Tunnel (also verify large centered empty logo!) and back to Prism -> draft & pill survive!
    await page.getByRole("button", { name: "Tunnel", exact: true }).click();
    const emptyLogoBox = (await page.locator(".classic-empty-mark img").boundingBox())!;
    const surfaceBox = (await page.locator(".classic-composer-surface").boundingBox())!;
    expect(emptyLogoBox.width).toBeGreaterThanOrEqual(100);
    expect(
      Math.abs(
        emptyLogoBox.x + emptyLogoBox.width / 2 - (surfaceBox.x + surfaceBox.width / 2),
      ),
    ).toBeLessThan(6);

    await page.getByRole("button", { name: "Prism", exact: true }).click();
    await expect(
      page.locator(".prism-stage .prism-editor .prism-pill", { hasText: "@Alpha" }),
    ).toBeVisible();
    await expect(page.locator(".prism-stage .prism-editor")).toContainText("draft persist");

    // 8. Drill-down Settings landing -> Prism & Projects + Appearance 4-icon picker
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByText("Personal Server & Sync")).toBeVisible();
    await expect(page.getByText("Prism & Projects")).toBeVisible();
    await page.getByRole("button", { name: /Prism & Projects/ }).click();
    await expect(page.getByText("Project drawer side (this device)")).toBeVisible();
    await page.locator(".settings-sub-header button").click();
    await expect(page.getByText("Appearance")).toBeVisible();
    await page.getByRole("button", { name: /Appearance/ }).click();
    await expect(page.locator(".icon-picker-card")).toHaveCount(4);
    await page.getByRole("button", { name: "Faceted Prism" }).click();
    await expect(
      page.locator(".icon-picker-card.active", { hasText: "Faceted Prism" }),
    ).toBeVisible();
  });
});
