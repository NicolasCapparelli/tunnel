import { describe, expect, it } from "vitest";
import {
  countMarkdownCheckboxes,
  parseInlineMarkdown,
  parseMarkdown,
  sanitizeMarkdownUrl,
  toggleMarkdownCheckbox,
} from "../packages/shared/src/markdown";
import {
  handleListEnter,
  handleListIndent,
  handleMobileListAutoContinue,
} from "../packages/shared/src/list-editing";
import {
  parseSearchQuery,
  runUniversalSearch,
  type SearchCommandDefinition,
} from "../packages/shared/src/search";
import type {
  ProjectRecord,
  QuantaRecord,
  QuantaRouteRecord,
  SectionRecord,
} from "../packages/shared/src/quanta";

describe("Markdown AST parser & checkbox toggle", () => {
  it("parses headings H1-H6, paragraphs, hr, and blockquotes", () => {
    const md = [
      "# Title One",
      "### Subheading Three",
      "###### Level Six",
      "",
      "Regular paragraph line.",
      "",
      "---",
      "",
      "> Quoted line",
      "> - [ ] Task in quote",
    ].join("\n");

    const blocks = parseMarkdown(md);
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "heading",
      "heading",
      "paragraph",
      "hr",
      "blockquote",
    ]);

    expect(blocks[0]).toMatchObject({ type: "heading", level: 1 });
    expect(blocks[1]).toMatchObject({ type: "heading", level: 3 });
    expect(blocks[2]).toMatchObject({ type: "heading", level: 6 });

    const quote = blocks[5];
    expect(quote.type).toBe("blockquote");
    if (quote.type === "blockquote") {
      expect(quote.blocks).toHaveLength(2);
      expect(quote.blocks[0].type).toBe("paragraph");
      expect(quote.blocks[1].type).toBe("list");
      if (quote.blocks[1].type === "list") {
        expect(quote.blocks[1].items[0].checked).toBe(false);
        expect(quote.blocks[1].items[0].checkboxIndex).toBe(0);
      }
    }
  });

  it("parses inline bold, italic, boldItalic, strike, inline code, and preserves snake_case", () => {
    const tokens = parseInlineMarkdown(
      "**bold** *italic* ***both*** ~~strike~~ `const x = 1` snake_case_var",
    );
    expect(tokens.some((t) => t.type === "bold")).toBe(true);
    expect(tokens.some((t) => t.type === "italic")).toBe(true);
    expect(tokens.some((t) => t.type === "boldItalic")).toBe(true);
    expect(tokens.some((t) => t.type === "strike")).toBe(true);
    expect(tokens.some((t) => t.type === "code" && t.code === "const x = 1")).toBe(true);
    // Ensure snake_case_var was NOT turned into italic
    const italicCount = tokens.filter((t) => t.type === "italic").length;
    expect(italicCount).toBe(1);
    const fullText = tokens
      .filter((t) => t.type === "text")
      .map((t) => (t.type === "text" ? t.text : ""))
      .join("");
    expect(fullText).toContain("snake_case_var");
  });

  it("parses fenced code blocks with language and ignores markdown syntax inside", () => {
    const md = [
      "```ts",
      "const msg = '**not bold**';",
      "- [ ] not a checkbox",
      "```",
    ].join("\n");

    const blocks = parseMarkdown(md);
    expect(blocks).toEqual([
      {
        type: "code",
        language: "ts",
        code: "const msg = '**not bold**';\n- [ ] not a checkbox",
      },
    ]);
    expect(countMarkdownCheckboxes(md)).toEqual({ total: 0, checked: 0 });
  });

  it("parses nested lists with arbitrary indentation levels and task checkboxes", () => {
    const md = [
      "- [ ] Parent task",
      "  - [x] Nested subtask",
      "    - Deep bullet",
      "  1. Ordered child one",
      "  2. Ordered child two",
      "- Root bullet",
    ].join("\n");

    const blocks = parseMarkdown(md);
    expect(blocks).toHaveLength(1);
    const rootList = blocks[0];
    expect(rootList.type).toBe("list");
    if (rootList.type === "list") {
      expect(rootList.ordered).toBe(false);
      expect(rootList.items).toHaveLength(2);
      expect(rootList.items[0].checked).toBe(false);
      expect(rootList.items[0].checkboxIndex).toBe(0);
      expect(rootList.items[0].children).toHaveLength(2);

      const nestedUnordered = rootList.items[0].children[0];
      expect(nestedUnordered.type).toBe("list");
      if (nestedUnordered.type === "list") {
        expect(nestedUnordered.items[0].checked).toBe(true);
        expect(nestedUnordered.items[0].checkboxIndex).toBe(1);
        expect(nestedUnordered.items[0].children).toHaveLength(1);
      }

      const nestedOrdered = rootList.items[0].children[1];
      expect(nestedOrdered.type).toBe("list");
      if (nestedOrdered.type === "list") {
        expect(nestedOrdered.ordered).toBe(true);
        expect(nestedOrdered.items).toHaveLength(2);
      }

      expect(rootList.items[1].checked).toBeNull();
    }
  });

  it("parses GFM pipe tables with headers, alignments, and rows", () => {
    const md = [
      "| Feature | Status | Score |",
      "| :--- | :---: | ---: |",
      "| **Markdown** | Done | 100 |",
      "| Search | `Beta` | 95 |",
    ].join("\n");

    const blocks = parseMarkdown(md);
    expect(blocks).toHaveLength(1);
    const table = blocks[0];
    expect(table.type).toBe("table");
    if (table.type === "table") {
      expect(table.headers).toHaveLength(3);
      expect(table.alignments).toEqual(["left", "center", "right"]);
      expect(table.rows).toHaveLength(2);
      expect(table.rows[0][0]).toEqual([
        { type: "bold", children: [{ type: "text", text: "Markdown" }] },
      ]);
      expect(table.rows[1][1]).toEqual([{ type: "code", code: "Beta" }]);
    }
  });

  it("sanitizes unsafe link schemes and auto-links bare http(s) URLs", () => {
    expect(sanitizeMarkdownUrl("https://quanta.app/docs")).toBe("https://quanta.app/docs");
    expect(sanitizeMarkdownUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeMarkdownUrl("JaVaScRiPt:alert(1)")).toBeNull();
    expect(sanitizeMarkdownUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeMarkdownUrl("vbscript:msgbox(1)")).toBeNull();

    const unsafeTokens = parseInlineMarkdown(
      "Click [here](javascript:alert(1)) or [safe](https://example.com/a)",
    );
    const links = unsafeTokens.filter((t) => t.type === "link");
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      type: "link",
      label: "safe",
      url: "https://example.com/a",
    });

    const autoTokens = parseInlineMarkdown(
      "Check https://example.com/path_(1). And http://localhost:3000/test!",
    );
    const autoLinks = autoTokens.filter((t) => t.type === "link");
    expect(autoLinks.map((l) => (l.type === "link" ? l.url : ""))).toEqual([
      "https://example.com/path_(1)",
      "http://localhost:3000/test",
    ]);
  });

  it("toggles the exact Nth checkbox without mangling other lines or fenced code", () => {
    const src = [
      "```md",
      "- [ ] Ignored inside fence",
      "```",
      "- [ ] First task",
      "  * [x] Second nested task",
      "+ [ ] Third plus task",
      "1. [ ] Fourth numbered task",
    ].join("\r\n");

    const toggle1 = toggleMarkdownCheckbox(src, 1);
    expect(toggle1).toContain("  * [ ] Second nested task");
    expect(toggle1).toContain("- [ ] Ignored inside fence");
    expect(toggle1).toContain("- [ ] First task");
    expect(toggle1).toContain("1. [ ] Fourth numbered task");
    // Exact CRLF line endings preserved
    expect(toggle1.includes("\r\n")).toBe(true);

    const toggle3 = toggleMarkdownCheckbox(toggle1, 3);
    expect(toggle3).toContain("1. [x] Fourth numbered task");

    // Out-of-range index leaves source untouched
    expect(toggleMarkdownCheckbox(src, 99)).toBe(src);
    expect(toggleMarkdownCheckbox(src, -1)).toBe(src);
  });
});

describe("List auto-editing & indentation engine", () => {
  it("continues unordered, ordered, and task lists on Enter", () => {
    const bullet = handleListEnter("- First item", 12, 12);
    expect(bullet).toEqual({ text: "- First item\n- ", cursor: 15 });

    const star = handleListEnter("  * Star item", 13, 13);
    expect(star).toEqual({ text: "  * Star item\n  * ", cursor: 18 });

    const ordered = handleListEnter("1. Step one", 11, 11);
    expect(ordered).toEqual({ text: "1. Step one\n2. ", cursor: 15 });

    const taskUnchecked = handleListEnter("- [ ] Buy coffee", 16, 16);
    expect(taskUnchecked).toEqual({
      text: "- [ ] Buy coffee\n- [ ] ",
      cursor: 23,
    });

    const taskChecked = handleListEnter("- [x] Finished", 14, 14);
    expect(taskChecked).toEqual({
      text: "- [x] Finished\n- [ ] ",
      cursor: 21,
    });
  });

  it("outdents empty nested bullets and exits list cleanly at root", () => {
    const nested = handleListEnter("- Parent\n  - ", 13, 13);
    expect(nested).toEqual({ text: "- Parent\n- ", cursor: 11 });

    const deep = handleListEnter("- Parent\n    - [ ] ", 19, 19);
    expect(deep).toEqual({ text: "- Parent\n  - [ ] ", cursor: 17 });

    const rootExit = handleListEnter("- Parent\n- ", 11, 11);
    expect(rootExit).toEqual({ text: "- Parent\n", cursor: 9 });

    const rootTaskExit = handleListEnter("- [ ] ", 6, 6);
    expect(rootTaskExit).toEqual({ text: "", cursor: 0 });

    const nonList = handleListEnter("Plain text", 10, 10);
    expect(nonList).toBeNull();
  });

  it("indents and outdents single and multi-line selections with accurate cursor positions", () => {
    const singleIndent = handleListIndent("- Item", 6, 6, "indent");
    expect(singleIndent).toEqual({
      text: "  - Item",
      cursorStart: 8,
      cursorEnd: 8,
    });

    const singleOutdent = handleListIndent("  - Item", 8, 8, "outdent");
    expect(singleOutdent).toEqual({
      text: "- Item",
      cursorStart: 6,
      cursorEnd: 6,
    });

    // Outdent at root returns null
    expect(handleListIndent("- Item", 6, 6, "outdent")).toBeNull();
    // Non-list line returns null
    expect(handleListIndent("Regular text", 4, 4, "indent")).toBeNull();

    // Multi-line selection
    const multi = "- One\n- Two\n- Three";
    const multiIndent = handleListIndent(multi, 2, 10, "indent");
    expect(multiIndent).toEqual({
      text: "  - One\n  - Two\n- Three",
      cursorStart: 4,
      cursorEnd: 14,
    });

    const multiOutdent = handleListIndent(
      "  - One\n  - Two\n- Three",
      4,
      14,
      "outdent",
    );
    expect(multiOutdent).toEqual({
      text: "- One\n- Two\n- Three",
      cursorStart: 2,
      cursorEnd: 10,
    });
  });

  it("handles mobile IME auto-continue when a single newline is typed", () => {
    const cont = handleMobileListAutoContinue("- Buy milk", "- Buy milk\n", 10);
    expect(cont).toEqual({ text: "- Buy milk\n- ", cursor: 13 });

    const ordered = handleMobileListAutoContinue("2. Next", "2. Next\n");
    expect(ordered).toEqual({ text: "2. Next\n3. ", cursor: 11 });

    const outdent = handleMobileListAutoContinue(
      "- Parent\n  - ",
      "- Parent\n  - \n",
    );
    expect(outdent).toEqual({ text: "- Parent\n- ", cursor: 11 });

    const exit = handleMobileListAutoContinue("- Parent\n- ", "- Parent\n- \n");
    expect(exit).toEqual({ text: "- Parent\n", cursor: 9 });

    // Regular typing does not trigger
    expect(handleMobileListAutoContinue("- Hi", "- Hia")).toBeNull();
    // Multi-line paste does not trigger
    expect(handleMobileListAutoContinue("- Hi", "- Hi\nLine 2\nLine 3")).toBeNull();
  });
});

describe("Universal Search & locked project privacy", () => {
  const now = 1_700_000_000_000;

  const projects: ProjectRecord[] = [
    {
      id: "p-quanta",
      name: "Quanta",
      parentId: null,
      defaultSectionName: "Ideas",
      sortOrder: 0,
      createdAt: now - 10_000,
      updatedAt: now - 100,
    },
    {
      id: "p-auth",
      name: "Auth",
      parentId: "p-quanta",
      defaultSectionName: "Tasks",
      sortOrder: 1,
      createdAt: now - 9_000,
      updatedAt: now - 200,
    },
    {
      id: "p-vault",
      name: "Vault",
      parentId: null,
      defaultSectionName: "Secrets",
      sortOrder: 2,
      locked: true,
      createdAt: now - 8_000,
      updatedAt: now - 300,
    },
    {
      id: "p-vault-sub",
      name: "Finance",
      parentId: "p-vault",
      defaultSectionName: "Notes",
      sortOrder: 3,
      createdAt: now - 7_000,
      updatedAt: now - 400,
    },
  ];

  const sections: SectionRecord[] = [
    {
      id: "s-ideas",
      projectId: "p-quanta",
      name: "Ideas",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "s-tasks",
      projectId: "p-auth",
      name: "Tasks",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "s-secrets",
      projectId: "p-vault",
      name: "Secrets",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "s-finance",
      projectId: "p-vault-sub",
      name: "Notes",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const quanta: QuantaRecord[] = [
    {
      id: "q-1",
      text: "Ship markdown parser with table support",
      attachments: [
        {
          id: "a-1",
          blobId: "b-1",
          name: "mockup.png",
          mimeType: "image/png",
          size: 1024,
          sha256: "abc",
          kind: "image",
        },
      ],
      inSingularity: false,
      sourceDevice: "Pixel-9",
      kind: "decision",
      pinned: true,
      createdAt: now - 500,
      updatedAt: now - 500,
    },
    {
      id: "q-2",
      text: "- [ ] Wire command palette shortcut",
      attachments: [
        {
          id: "a-2",
          blobId: "b-2",
          name: "architecture.pdf",
          mimeType: "application/pdf",
          size: 4096,
          sha256: "def",
          kind: "file",
        },
      ],
      inSingularity: false,
      sourceDevice: "MacBook-Pro",
      kind: "note",
      pinned: false,
      createdAt: now - 400,
      updatedAt: now - 400,
    },
    {
      id: "q-3",
      text: "Review PKCE token refresh flow",
      attachments: [],
      inSingularity: false,
      sourceDevice: "MacBook-Pro",
      kind: "task",
      pinned: false,
      createdAt: now - 300,
      updatedAt: now - 300,
    },
    {
      id: "q-4",
      text: "Voice memo about sync latency",
      attachments: [
        {
          id: "a-3",
          blobId: "b-3",
          name: "memo.m4a",
          mimeType: "audio/mp4",
          size: 2048,
          sha256: "ghi",
          kind: "audio",
        },
      ],
      inSingularity: true,
      sourceDevice: "Pixel-9",
      kind: "idea",
      pinned: false,
      createdAt: now - 200,
      updatedAt: now - 200,
    },
    {
      id: "q-secret",
      text: "Top secret recovery phrase omega-9941",
      attachments: [],
      inSingularity: false,
      sourceDevice: "MacBook-Pro",
      kind: "note",
      pinned: true,
      createdAt: now - 100,
      updatedAt: now - 100,
    },
    {
      id: "q-secret-sub",
      text: "Tax filing number gamma-7722",
      attachments: [],
      inSingularity: false,
      sourceDevice: "MacBook-Pro",
      kind: "note",
      pinned: false,
      createdAt: now - 50,
      updatedAt: now - 50,
    },
  ];

  const routes: QuantaRouteRecord[] = [
    { id: "r-1", quantaId: "q-1", projectId: "p-quanta", sectionId: "s-ideas", createdAt: now },
    { id: "r-2", quantaId: "q-2", projectId: "p-quanta", sectionId: "s-ideas", createdAt: now },
    { id: "r-3", quantaId: "q-3", projectId: "p-auth", sectionId: "s-tasks", createdAt: now },
    { id: "r-4", quantaId: "q-secret", projectId: "p-vault", sectionId: "s-secrets", createdAt: now },
    { id: "r-5", quantaId: "q-secret-sub", projectId: "p-vault-sub", sectionId: "s-finance", createdAt: now },
  ];

  const commands: SearchCommandDefinition[] = [
    { id: "export-backup", label: "Export Backup", keywords: ["archive"] },
    { id: "open-settings", label: "Open Settings", keywords: ["theme"] },
  ];

  it("parses all search operators and free-text terms", () => {
    const parsed = parseSearchQuery(
      'has:image has:task is:pinned in:@Quanta from:Pixel-9 type:decision parser "table support"',
    );
    expect(parsed.has).toEqual(["image", "task"]);
    expect(parsed.isPinned).toBe(true);
    expect(parsed.inProject).toBe("Quanta");
    expect(parsed.fromDevice).toBe("Pixel-9");
    expect(parsed.types).toEqual(["decision"]);
    expect(parsed.terms).toEqual(["parser", "table support"]);
    expect(parsed.hasOperators).toBe(true);
  });

  it("supports free text across projects, sections, quanta, attachment names, and commands", () => {
    const res = runUniversalSearch({
      query: "architecture.pdf",
      projects,
      sections,
      quanta,
      routes,
      commands,
      now,
    });
    expect(res.quanta.map((r) => r.quanta.id)).toEqual(["q-2"]);
    expect(res.quanta[0].matchedAttachmentName).toBe("architecture.pdf");

    const cmdRes = runUniversalSearch({
      query: "backup",
      projects,
      sections,
      quanta,
      routes,
      commands,
      now,
    });
    expect(cmdRes.commands.map((c) => c.command.id)).toEqual(["export-backup"]);
  });

  it("filters accurately by has:image, has:file, has:audio, has:task, is:pinned, in:@Project, from:Device, type:decision", () => {
    const base = { projects, sections, quanta, routes, commands, now };

    expect(
      runUniversalSearch({ ...base, query: "has:image" }).quanta.map((r) => r.quanta.id),
    ).toEqual(["q-1"]);

    expect(
      runUniversalSearch({ ...base, query: "has:file" }).quanta.map((r) => r.quanta.id),
    ).toEqual(["q-2"]);

    expect(
      runUniversalSearch({ ...base, query: "has:audio" }).quanta.map((r) => r.quanta.id),
    ).toEqual(["q-4"]);

    // has:task matches both kind:"task" (q-3) and markdown checkboxes (q-2)
    expect(
      runUniversalSearch({ ...base, query: "has:task" }).quanta.map((r) => r.quanta.id).sort(),
    ).toEqual(["q-2", "q-3"]);

    // is:pinned excludes locked project's pinned q-secret!
    expect(
      runUniversalSearch({ ...base, query: "is:pinned" }).quanta.map((r) => r.quanta.id),
    ).toEqual(["q-1"]);

    expect(
      runUniversalSearch({ ...base, query: "in:@Auth" }).quanta.map((r) => r.quanta.id),
    ).toEqual(["q-3"]);

    expect(
      runUniversalSearch({ ...base, query: "in:@Singularity" }).quanta.map((r) => r.quanta.id),
    ).toEqual(["q-4"]);

    expect(
      runUniversalSearch({ ...base, query: "from:Pixel-9" }).quanta.map((r) => r.quanta.id).sort(),
    ).toEqual(["q-1", "q-4"]);

    expect(
      runUniversalSearch({ ...base, query: "type:decision" }).quanta.map((r) => r.quanta.id),
    ).toEqual(["q-1"]);
  });

  it("enforces locked-project privacy until unlocked in unlockedProjectIds", () => {
    const base = { projects, sections, quanta, routes, commands, now };

    // Searching directly for secret text in locked project & its subproject leaks NOTHING
    const lockedDirect = runUniversalSearch({ ...base, query: "omega-9941" });
    expect(lockedDirect.quanta).toEqual([]);

    const lockedSub = runUniversalSearch({ ...base, query: "gamma-7722" });
    expect(lockedSub.quanta).toEqual([]);

    // Project itself appears with locked: true so user can select & unlock it, while its sections stay hidden
    const vaultSearch = runUniversalSearch({ ...base, query: "Vault" });
    expect(vaultSearch.projects.find((p) => p.project.id === "p-vault")?.locked).toBe(true);
    expect(vaultSearch.sections.some((s) => s.project.id === "p-vault")).toBe(false);

    // Once unlocked, private quanta and subproject quanta become searchable
    const unlockedDirect = runUniversalSearch({
      ...base,
      query: "omega-9941",
      unlockedProjectIds: new Set(["p-vault"]),
    });
    expect(unlockedDirect.quanta.map((r) => r.quanta.id)).toEqual(["q-secret"]);

    const unlockedSub = runUniversalSearch({
      ...base,
      query: "gamma-7722",
      unlockedProjectIds: ["p-vault"],
    });
    expect(unlockedSub.quanta.map((r) => r.quanta.id)).toEqual(["q-secret-sub"]);
  });
});
