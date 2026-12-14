import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import * as fs from "fs";
import * as path from "path";

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvLocal();

const SCREENSHOT_DIR = process.env.PLAYWRIGHT_SCREENSHOT_DIR ?? "";

test("digital buyer downloads side-by-side eBook PDF and sees hardcover order page", async ({
  page,
}) => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local",
    );
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  let createdProjectId: string | null = null;
  let createdUserId: string | null = null;
  const uploadedStorybookPaths: string[] = [];
  const uploadedPhotoPaths: string[] = [];

  try {
    // 1. Start a genuine anonymous user session via /create photo upload
    await page.goto("/create");
    const uploadResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/upload") &&
        res.request().method() === "POST",
    );

    const sampleImgPath = path.join(
      process.cwd(),
      "public/styles/watercolor-gouache.jpg",
    );
    await page.locator('input[type="file"]').setInputFiles(sampleImgPath);

    const uploadRes = await uploadResponsePromise;
    expect(uploadRes.status()).toBe(200);
    const uploadJson = (await uploadRes.json()) as {
      uploaded: { id: string; public_url: string }[];
    };
    const photoId = uploadJson.uploaded[0]?.id;
    expect(photoId).toBeTruthy();

    // Look up the newly created project & anonymous user
    const { data: photoRow } = await admin
      .from("photos")
      .select("project_id, storage_path")
      .eq("id", photoId)
      .single();
    expect(photoRow?.project_id).toBeTruthy();
    createdProjectId = photoRow!.project_id;
    if (photoRow?.storage_path) uploadedPhotoPaths.push(photoRow.storage_path);

    const { data: projectRow } = await admin
      .from("projects")
      .select("user_id")
      .eq("id", createdProjectId)
      .single();
    createdUserId = projectRow?.user_id ?? null;

    // 2. Seed this isolated test project as a ready, $7.99-unlocked storybook
    const sampleBuf = fs.readFileSync(sampleImgPath);
    const coverPath = `${createdProjectId}/cover-front.jpg`;
    const backCoverPath = `${createdProjectId}/cover-back.jpg`;
    const beatPaths = [
      `${createdProjectId}/beat-0.jpg`,
      `${createdProjectId}/beat-1.jpg`,
      `${createdProjectId}/beat-2.jpg`,
    ];

    for (const p of [coverPath, backCoverPath, ...beatPaths]) {
      const { error } = await admin.storage
        .from("storybooks")
        .upload(p, sampleBuf, { contentType: "image/jpeg", upsert: true });
      if (error) throw new Error(`Failed uploading ${p}: ${error.message}`);
      uploadedStorybookPaths.push(p);
    }

    const testTitle = "Autumn Along the Coast";
    await admin
      .from("projects")
      .update({
        title: testTitle,
        status: "ready",
        ebook_unlocked: true,
        ebook_paid_cents: 799,
        contact_email: "playwright-test@example.com",
      })
      .eq("id", createdProjectId);

    const { error: sbErr } = await admin.from("storybooks").upsert(
      {
        project_id: createdProjectId,
        status: "ready",
        cover_image_path: coverPath,
        back_cover_image_path: backCoverPath,
        back_blurb:
          "Three winding autumn days along the rocky coast, warm bowls of soup, and quiet laughter carried home.",
        spine_color: "#23382e",
        beats: [
          {
            text: "The morning sun spilled across the cobblestones as everyone gathered by the gate.",
            image_path: beatPaths[0],
          },
          {
            text: "Around the corner the whole valley opened up in soft layers of green and gold.",
            image_path: beatPaths[1],
          },
          {
            text: "By late afternoon the lantern lights flickered on one by one along the narrow lane.",
            image_path: beatPaths[2],
          },
        ],
      },
      { onConflict: "project_id" },
    );
    if (sbErr) throw new Error(`Failed seeding storybook: ${sbErr.message}`);

    // 3. Visit /projects/[id] and verify header + bottom finish card
    await page.goto(`/projects/${createdProjectId}`);
    await expect(
      page.getByRole("heading", { name: testTitle, level: 1 }),
    ).toBeVisible();
    await expect(page.getByText("3 spreads")).toBeVisible();

    const downloadLinks = page.getByRole("link", {
      name: /Download eBook PDF/i,
    });
    await expect(downloadLinks).toHaveCount(2);
    await expect(
      page.getByRole("link", { name: /Order hardcover — \$60\.99/i }),
    ).toHaveCount(2);
    await expect(
      page.getByRole("heading", { name: "Happy with your storybook?" }),
    ).toBeVisible();

    if (SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "01-project-page.png"),
        fullPage: true,
      });
    }

    // 4. Click "Download eBook PDF" and verify auto-download + PDF binary
    const pdfResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/projects/${createdProjectId}/ebook-pdf`) &&
        res.request().method() === "GET",
    );
    const downloadPromise = page.waitForEvent("download");

    await downloadLinks.first().click();

    await expect(page).toHaveURL(
      new RegExp(`/projects/${createdProjectId}/order\\?download=1$`),
    );

    const [pdfRes, download] = await Promise.all([
      pdfResponsePromise,
      downloadPromise,
    ]);

    expect(pdfRes.status()).toBe(200);
    expect(pdfRes.headers()["content-type"]).toContain("application/pdf");
    expect(download.suggestedFilename()).toBe("autumn-along-the-coast.pdf");

    // Verify downloaded PDF structure (front cover + 3 side-by-side spreads + back cover)
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const pdfBytes = fs.readFileSync(downloadPath!);
    const pdfDoc = await PDFDocument.load(pdfBytes);
    const pages = pdfDoc.getPages();
    expect(pages.length).toBe(5);
    expect(pages[0].getSize()).toEqual({ width: 612, height: 612 });
    expect(pages[1].getSize()).toEqual({ width: 1224, height: 612 });
    expect(pages[2].getSize()).toEqual({ width: 1224, height: 612 });
    expect(pages[3].getSize()).toEqual({ width: 1224, height: 612 });
    expect(pages[4].getSize()).toEqual({ width: 612, height: 612 });

    // 5. Verify post-download banner & hardcover keepsake order page
    await expect(
      page.getByText("Your eBook PDF is downloading!"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Download again/i }),
    ).toBeVisible();

    await expect(
      page.getByRole("heading", { name: /Turn Autumn Along the Coast/i }),
    ).toBeVisible();
    await expect(page.getByText("$59.99").first()).toBeVisible();
    await expect(page.getByText("$8.99").first()).toBeVisible();
    await expect(page.getByText("-$7.99")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Continue to payment — \$60\.99/i }),
    ).toBeVisible();

    // Select 2-copy and 3-copy gift bundles and verify free shipping + live total
    await page.getByRole("radio", { name: /2 Hardcovers/i }).click();
    await expect(page.getByText("FREE", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Continue to payment — \$91\.01/i }),
    ).toBeVisible();

    await page.getByRole("radio", { name: /3 Hardcovers/i }).click();
    await expect(
      page.getByRole("button", { name: /Continue to payment — \$127\.01/i }),
    ).toBeVisible();

    // Switch back to 1 copy before screenshot
    await page.getByRole("radio", { name: /1 Hardcover/i }).click();
    await expect(
      page.getByRole("button", { name: /Continue to payment — \$60\.99/i }),
    ).toBeVisible();

    // Ensure real cover & spread images loaded (naturalWidth > 0)
    await expect(
      page.getByAltText(`Front cover of ${testTitle}`),
    ).toBeVisible();
    const brokenImages = await page.evaluate(() =>
      Array.from(document.querySelectorAll("img"))
        .filter((img) => !img.complete || img.naturalWidth === 0)
        .map((img) => img.alt || img.src),
    );
    expect(brokenImages).toEqual([]);

    if (SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "02-order-page-after-download.png"),
        fullPage: true,
      });
    }

    // 6. Click "Back to edit storybook" and confirm return
    await page.getByRole("link", { name: /Back to edit storybook/i }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${createdProjectId}$`));

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  } finally {
    // Clean up all ephemeral test data
    if (uploadedStorybookPaths.length) {
      await admin.storage
        .from("storybooks")
        .remove(uploadedStorybookPaths)
        .catch(() => {});
    }
    if (uploadedPhotoPaths.length) {
      await admin.storage
        .from("photos")
        .remove(uploadedPhotoPaths)
        .catch(() => {});
    }
    if (createdProjectId) {
      await admin.from("storybooks").delete().eq("project_id", createdProjectId);
      await admin.from("photos").delete().eq("project_id", createdProjectId);
      await admin.from("projects").delete().eq("id", createdProjectId);
    }
    if (createdUserId) {
      await admin.auth.admin.deleteUser(createdUserId).catch(() => {});
    }
  }
});
