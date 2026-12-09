import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "../../../apps/web/node_modules/@playwright/test";
import { loginForFeature } from "../../helpers/feature-login";

type Branding = {
  id: number;
  school_name: string;
  logo_preview_url: string | null;
  is_default: boolean;
};

type BrandingList = {
  items: Branding[];
  resolved_default: Branding | null;
};

const fixturePath = resolve(import.meta.dir, "../../fixtures/uploads/school-logo-transparent.synthetic.png");

async function saveBrowserEvidence(name: string, bytes: Buffer): Promise<{ file: string; bytes: number; sha256: string } | null> {
  const directory = process.env.OPERATOROS_LABEL_EVIDENCE_DIR;
  if (!directory) return null;
  await mkdir(resolve(directory), { recursive: true, mode: 0o700 });
  await writeFile(resolve(directory, name), bytes, { mode: 0o600 });
  return { file: name, bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
}

test("@inventory-logo-transparency @release uploads and displays a transparent synthetic PNG through authenticated Settings", async ({ page, browserName }) => {
  await loginForFeature(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Institution logo" })).toBeVisible();

  let brandingResponse = await page.request.get("/api/report-builder/branding");
  expect(brandingResponse.status()).toBe(200);
  let brandingList = await brandingResponse.json() as BrandingList;

  if (brandingList.items.length === 0) {
    await page.getByLabel("Institution name").fill("Synthetic Loop 09 Logo");
    await page.getByRole("button", { name: "Create institution branding" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Institution branding is ready" })).toBeVisible();
    brandingResponse = await page.request.get("/api/report-builder/branding");
    expect(brandingResponse.status()).toBe(200);
    brandingList = await brandingResponse.json() as BrandingList;
  }

  const branding = brandingList.resolved_default ?? brandingList.items[0];
  expect(branding).toBeDefined();
  const uploadBranding = branding!;
  const fixtureBytes = await readFile(fixturePath);
  const fixtureSha256 = createHash("sha256").update(fixtureBytes).digest("hex");
  const logoUrl = new URL("/api/report-builder/branding/" + uploadBranding.id + "/logo", process.env.OPERATOROS_E2E_FRONTEND_URL!).toString();

  await page.getByLabel("PNG or JPEG logo").setInputFiles(fixturePath);
  const uploadResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "POST" &&
    response.url().includes("/api/report-builder/branding/" + uploadBranding.id + "/logo"),
  );
  const authenticatedRetrievalPromise = page.waitForResponse((response) =>
    response.request().method() === "GET" && response.url().startsWith(logoUrl),
  );
  await page.getByRole("button", { name: "Upload or replace" }).click();

  const uploadResponse = await uploadResponsePromise;
  expect(uploadResponse.status()).toBe(200);
  const upload = await uploadResponse.json() as {
    branding_id: number;
    mime_type: string;
    size_bytes: number;
    sha256: string;
    logo_preview_url: string;
  };
  expect(upload).toMatchObject({
    branding_id: uploadBranding.id,
    mime_type: "image/png",
    size_bytes: fixtureBytes.byteLength,
    sha256: fixtureSha256,
  });

  const authenticatedRetrieval = await authenticatedRetrievalPromise;
  expect(authenticatedRetrieval.status()).toBe(200);
  expect(authenticatedRetrieval.headers()["content-type"]).toContain("image/png");
  const retrievedBytes = await authenticatedRetrieval.body();
  expect(retrievedBytes).toEqual(fixtureBytes);
  expect(createHash("sha256").update(retrievedBytes).digest("hex")).toBe(fixtureSha256);
  await expect(page.getByRole("status").filter({ hasText: "School logo saved, retrieved, and previewed." })).toBeVisible();

  brandingResponse = await page.request.get("/api/report-builder/branding");
  expect(brandingResponse.status()).toBe(200);
  brandingList = await brandingResponse.json() as BrandingList;
  expect(brandingList.resolved_default).toMatchObject({
    id: uploadBranding.id,
    school_name: uploadBranding.school_name,
    logo_preview_url: upload.logo_preview_url,
  });
  expect(upload.logo_preview_url).toContain("v=" + fixtureSha256);

  const image = page.getByRole("img", { name: "Preview of " + uploadBranding.school_name + " logo" });
  await expect(image).toBeVisible();
  const imageState = await image.evaluate((element) => {
    const displayedImage = element as HTMLImageElement;
    const canvas = document.createElement("canvas");
    canvas.width = displayedImage.naturalWidth;
    canvas.height = displayedImage.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D context is unavailable.");
    context.drawImage(displayedImage, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const transparentPixel: [number, number] = [Math.floor(canvas.width / 2), Math.floor(canvas.height / 4)];
    const transparentPixelAlpha = pixels[(transparentPixel[1] * canvas.width + transparentPixel[0]) * 4 + 3]!;
    let opaquePixels = 0;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const alpha = pixels[(y * canvas.width + x) * 4 + 3]!;
        if (alpha === 255) opaquePixels++;
      }
    }
    const parent = displayedImage.parentElement;
    if (!parent) throw new Error("Logo preview surface is unavailable.");
    return {
      naturalWidth: displayedImage.naturalWidth,
      naturalHeight: displayedImage.naturalHeight,
      displayedWidth: displayedImage.getBoundingClientRect().width,
      displayedHeight: displayedImage.getBoundingClientRect().height,
      transparentPixel,
      transparentPixelAlpha,
      opaquePixels,
      surfaceBackground: getComputedStyle(parent).backgroundColor,
    };
  });
  expect(imageState.naturalWidth).toBe(96);
  expect(imageState.naturalHeight).toBe(32);
  expect(imageState.transparentPixelAlpha).toBe(0);
  expect(imageState.opaquePixels).toBeGreaterThan(0);
  expect(imageState.displayedWidth / imageState.displayedHeight).toBeCloseTo(3, 2);
  expect(imageState.surfaceBackground).toBe("rgb(255, 255, 255)");

  await image.scrollIntoViewIfNeeded();
  const previewSurface = image.locator("xpath=..");
  const surfaceBounds = await previewSurface.boundingBox();
  const imageBounds = await image.boundingBox();
  expect(surfaceBounds).not.toBeNull();
  expect(imageBounds).not.toBeNull();
  const screenshot = await previewSurface.screenshot({ animations: "disabled" });
  const screenshotEvidence = await saveBrowserEvidence("settings-transparent-logo-preview.png", screenshot);
  const transparentSample = imageState.transparentPixel!;
  const screenshotPixel = await page.evaluate(async ({ screenshotDataUrl, naturalWidth, naturalHeight, imageRect, surfaceRect, transparentCoordinates }) => {
    const screenshotImage = new Image();
    screenshotImage.src = screenshotDataUrl;
    await screenshotImage.decode();
    const canvas = document.createElement("canvas");
    canvas.width = screenshotImage.naturalWidth;
    canvas.height = screenshotImage.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Screenshot pixel inspection context is unavailable.");
    context.drawImage(screenshotImage, 0, 0);
    const xCss = imageRect.x - surfaceRect.x + ((transparentCoordinates[0] + 0.5) / naturalWidth) * imageRect.width;
    const yCss = imageRect.y - surfaceRect.y + ((transparentCoordinates[1] + 0.5) / naturalHeight) * imageRect.height;
    const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(xCss * canvas.width / surfaceRect.width)));
    const y = Math.min(canvas.height - 1, Math.max(0, Math.floor(yCss * canvas.height / surfaceRect.height)));
    return {
      rgba: Array.from(context.getImageData(x, y, 1, 1).data),
      pixel: [x, y],
      screenshot: [canvas.width, canvas.height],
      surface: [surfaceRect.width, surfaceRect.height],
      image: [imageRect.x - surfaceRect.x, imageRect.y - surfaceRect.y, imageRect.width, imageRect.height],
      transparentSourcePixel: transparentCoordinates,
    };
  }, {
    screenshotDataUrl: "data:image/png;base64," + screenshot.toString("base64"),
    naturalWidth: imageState.naturalWidth,
    naturalHeight: imageState.naturalHeight,
    imageRect: imageBounds!,
    surfaceRect: surfaceBounds!,
    transparentCoordinates: transparentSample,
  });
  expect(screenshotPixel.rgba).toEqual([255, 255, 255, 255]);

  const reloadRetrievalPromise = page.waitForResponse((response) =>
    response.request().method() === "GET" && response.url().startsWith(logoUrl),
  );
  await page.reload();
  await expect(page.getByRole("heading", { name: "Institution logo" })).toBeVisible();
  const reloadedImage = page.getByRole("img", { name: "Preview of " + uploadBranding.school_name + " logo" });
  await expect(reloadedImage).toBeVisible();
  const reloadedRetrieval = await reloadRetrievalPromise;
  expect(reloadedRetrieval.status()).toBe(200);
  expect(reloadedRetrieval.headers()["content-type"]).toContain("image/png");
  const reloadedBytes = await reloadedRetrieval.body();
  expect(createHash("sha256").update(reloadedBytes).digest("hex")).toBe(fixtureSha256);
  await expect(page.getByRole("status").filter({ hasText: "School logo saved, retrieved, and previewed." })).toHaveCount(0);

  if (process.env.OPERATOROS_LABEL_EVIDENCE_DIR) {
    await writeFile(
      resolve(process.env.OPERATOROS_LABEL_EVIDENCE_DIR, "settings-transparent-logo-evidence.json"),
      JSON.stringify({
        evidence_kind: "synthetic_authenticated_settings_browser",
        tested_tree: process.env.OPERATOROS_LABEL_TESTED_TREE ?? "not-recorded",
        browser_name: browserName,
        fixture: {
          file: "e2e/fixtures/uploads/school-logo-transparent.synthetic.png",
          width: imageState.naturalWidth,
          height: imageState.naturalHeight,
          sha256: fixtureSha256,
          transparent_pixels_present: true,
        },
        upload: {
          status: uploadResponse.status(),
          branding_id: upload.branding_id,
          mime_type: upload.mime_type,
          size_bytes: upload.size_bytes,
          sha256: upload.sha256,
        },
        persisted_resolution: {
          branding_id: brandingList.resolved_default?.id,
          school_name: brandingList.resolved_default?.school_name,
          preview_url: brandingList.resolved_default?.logo_preview_url,
        },
        authenticated_retrieval: {
          initial_status: authenticatedRetrieval.status(),
          initial_mime_type: authenticatedRetrieval.headers()["content-type"],
          initial_sha256: createHash("sha256").update(retrievedBytes).digest("hex"),
          reload_status: reloadedRetrieval.status(),
          reload_mime_type: reloadedRetrieval.headers()["content-type"],
          reload_sha256: createHash("sha256").update(reloadedBytes).digest("hex"),
        },
        display: {
          aspect_ratio_preserved: true,
          surface_background: imageState.surfaceBackground,
          transparent_pixel_source_xy: imageState.transparentPixel,
          transparent_pixel_composite_rgba: screenshotPixel.rgba,
          screenshot_sample_pixel_xy: screenshotPixel.pixel,
          screenshot: screenshotEvidence,
        },
        physical_verification: "NOT_PERFORMED",
      }, null, 2) + "\n",
      { mode: 0o600 },
    );
  }
});
