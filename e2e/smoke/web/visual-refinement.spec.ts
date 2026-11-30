import { expect, test, type Page } from "../../../apps/web/node_modules/@playwright/test";
import { loginForFeature } from "../../helpers/feature-login";

const widths = [1440, 1280, 768, 390];
const examples = ["/", "/academic-management", "/inventory", "/settings"];
const routeGroups = {
  attendance: ["/attendance-corrections", "/attendance-review", "/attendance/calendar", "/attendance/class-departures", "/attendance/class-entry", "/attendance/daily", "/attendance/departure-policies", "/attendance/followups", "/attendance/machine-import", "/attendance/monthly-recap", "/attendance/override-review", "/attendance/reconciliation", "/attendance/students/1"],
  students: ["/students", "/students/00000000-0000-4000-8000-000000000001", "/students/operations", "/classes/1", "/mapping", "/enrollment", "/upload", "/upload-center", "/upload-history"],
  academics: ["/academic-management", "/grades", "/grades/operations", "/teacher-class-assignments", "/config/absence-reasons", "/config/heb", "/config/jenjang"],
  staff: ["/staff", "/staff/analytics", "/staff/import", "/staff/monthly-activities", "/staff/new"],
  reports: ["/reports", "/reports/annual", "/reports/attendance", "/reports/monthly", "/reports/rekap-absensi", "/reports/tardiness", "/reports/upp", "/reports/management/monthly"],
  insights: ["/analytics", "/analytics/academic", "/analytics/attendance", "/analytics/data-quality", "/analytics/indicators", "/analytics/recapitulation", "/analytics/student-insights", "/analytics/trends", "/analytics/management-review/student-profile"],
  operations: ["/", "/operator/work-queue", "/inventory", "/settings", "/settings/backups", "/data-portability", "/setup", "/operatoros-visual-not-found"],
};

async function checkViewport(page: Page, path: string, width: number) {
  await page.setViewportSize({ width, height: width < 800 ? 850 : 900 });
  await page.goto(path);
  const main = page.getByRole("main").first();
  await expect(main).toBeVisible();
  await expect(main.locator("h1, h2, [role=alert]").first(), path).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect.soft(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(1);
}

for (const width of widths) {
  test(`@visual-refinement renders sign-in and representative pages at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    await checkViewport(page, "/login", width);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    const capture = async (name: string) => {
      if (process.env.OPERATOROS_VISUAL_CAPTURE === "1") {
        await page.screenshot({ path: testInfo.outputPath(`${name}-${width}.png`), animations: "disabled" });
      }
    };
    await capture("login");
    await loginForFeature(page);
    for (const path of examples) {
      await checkViewport(page, path, width);
      await capture(path.slice(1) || "home");
    }
  });
}

for (const [group, paths] of Object.entries(routeGroups)) {
  test(`@visual-route-sweep keeps ${group} in the mobile viewport`, async ({ page }) => {
    test.setTimeout(90_000);
    await loginForFeature(page);
    for (const path of paths) {
      await checkViewport(page, path, 390);
    }
  });
}

test("@visual-refinement fits inventory dialogs and keeps keyboard focus at 390px", async ({ page }) => {
  await loginForFeature(page);
  await checkViewport(page, "/inventory", 390);
  const opener = page.getByRole("button", { name: "Tambah Aset", exact: true });
  await opener.focus();
  await expect(opener).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Tambah Aset Baru" });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 390) + (box?.width ?? 390)).toBeLessThanOrEqual(390);
  await expect(dialog.getByRole("button", { name: /^(Simpan|Daftarkan) Aset$/ })).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("@visual-refinement keeps Academics panels and selection visible on mobile", async ({ page }) => {
  await loginForFeature(page);
  await checkViewport(page, "/academic-management", 390);
  const heading = page.getByRole("heading", { name: "Academic & Student Management" });
  await expect(heading).toHaveCSS("font-size", "24px");
  await expect(heading).toHaveCSS("font-weight", "600");
  for (const name of ["Calendar & Subjects", "Foundation Masters", "Class Allocation", "Progression", "KKM & Term Settings", "Report Builder"]) {
    const trigger = page.getByRole("button", { name, exact: true });
    await trigger.focus();
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(trigger).toHaveAttribute("aria-pressed", "true");
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(1);
  }
});
