import { type Page } from "@playwright/test";
import {
  flowScreenshot,
  MOCK_DELAY_SCALE,
  setMockDelayScale,
  skipWifiStep,
  test,
  expect,
} from "./fixtures.js";

// The browser mock serves the device catalog, the drives and a simulated
// write, so a device can go all the way to its next steps.

const next = (page: Page) =>
  page.locator("wizard-shell .footer-right wa-button");
// The reinstall dialog has a header with a close button of its own
const back = (page: Page) =>
  page.locator("wizard-shell .header:has(step-indicator) > wa-button");
const cancel = (page: Page) =>
  page.locator("wizard-shell .footer-left wa-button");

const reinstallDialog = (page: Page) =>
  page.locator("ha-hardware-device-selection-view info-dialog");

/**
 * Picks `device`, going on past the reinstall dialog it opens. The Yellow's
 * offers Install for a new compute module next to Reinstall.
 */
async function pickDevice(
  page: Page,
  device: string,
  action = device === "ha-yellow" ? "Install" : "Reinstall"
) {
  await page.locator(`device-card[value="${device}"]`).click();
  await reinstallDialog(page)
    .getByRole("button", { name: action, exact: true })
    .click();
}

/** Picks the Yellow's compute module on its own step, which goes on. */
async function pickModule(page: Page, module: string) {
  await page
    .locator(`ha-hardware-module-selection-view option-card[value="${module}"]`)
    .click();
}

/** Adds the drive rpiboot's mass storage gadget shows on Linux. */
async function addRpibootEmmc(page: Page) {
  await page.evaluate(async () => {
    const path = "/src/api/mock-data.ts";
    const { MOCK_BLOCK_DEVICES } = (await import(
      path
    )) as typeof import("../../src/api/mock-data.js");
    MOCK_BLOCK_DEVICES.push({
      ...MOCK_BLOCK_DEVICES[0],
      id: "/dev/sdx",
      name: "mmcblk0",
      vendor: "mmcblk0",
      model: null,
      serial: null,
      volumes: [],
    });
  });
}

/**
 * From the drive step, picks the first drive and installs through to the
 * done step, screenshotting each step on the way.
 */
async function installToDone(
  page: Page,
  shot: (step: string) => Promise<void>
) {
  const drive = page.locator("drive-selection-view");
  await drive.locator("drive-card").first().click();
  await shot("drive");
  await next(page).click();
  await expect(
    page.locator("wifi-view, confirmation-view").first()
  ).toBeVisible();
  if ((await page.locator("wifi-view").count()) > 0) await shot("wifi");
  await skipWifiStep(page);
  await shot("confirm");

  await next(page).click();
  await expect(page.locator("confirm-dialog")).toHaveAttribute("open");
  await shot("erase-dialog");
  await setMockDelayScale(page, 1);
  await page.locator('confirm-dialog wa-button[variant="danger"]').click();
  await expect(page.locator("progress-view")).toBeVisible();
  await shot("progress");
  await setMockDelayScale(page, MOCK_DELAY_SCALE);

  await expect(page.locator("ha-hardware-success-view")).toBeVisible({
    timeout: 45000,
  });
  await shot("success");
  // Then the device starts, which can be skipped, and the flow is done
  await next(page).click();
  await expect(page.locator("device-setup-view")).toBeVisible();
  await shot("setup");
  await next(page).click();
  await expect(page.locator("device-done-view")).toBeVisible();
  await shot("done");
}

async function openHaHardware(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Let's go" }).click();
  await page.locator('option-card[heading="Home Assistant hardware"]').click();
  await expect(
    page.locator("ha-hardware-device-selection-view device-card").first()
  ).toBeVisible();
}

test.describe("Home Assistant hardware flow", () => {
  test("lists each device, with one Yellow", async ({ page }) => {
    await openHaHardware(page);

    const cards = page.locator("ha-hardware-device-selection-view device-card");
    await expect(cards).toHaveCount(3);
    for (const name of [
      "Home Assistant Green",
      "Home Assistant Yellow",
      "Home Assistant Blue",
    ]) {
      await expect(
        page.getByRole("button", { name, exact: true })
      ).toBeVisible();
    }
    // Picking a device goes on, so there is no Next
    await expect(next(page)).toHaveCount(0);
    // Back leads out of the flow, to the path selection
    await back(page).click();
    await expect(page.locator("path-selection-view")).toBeVisible();
  });

  test("picking asks before reinstalling, and Go back stays on the device step", async ({
    page,
  }) => {
    await openHaHardware(page);
    await page.locator('device-card[value="ha-green"]').click();

    const dialog = reinstallDialog(page);
    await expect(dialog).toBeVisible();
    const goBack = dialog.locator("wa-button", { hasText: "Go back" });
    // The product page sits at the start of the footer, before the buttons
    const productLink = dialog.getByRole("link", {
      name: /Learn more about Green/,
    });
    await expect(productLink).toBeVisible();
    const linkBox = (await productLink.boundingBox())!;
    const buttonBox = (await goBack.boundingBox())!;
    expect(linkBox.x + linkBox.width).toBeLessThan(buttonBox.x);

    await goBack.click();
    await expect(dialog).not.toBeVisible();
    await expect(page.locator("drive-selection-view")).toHaveCount(0);
    await expect(page.locator('device-card[value="ha-green"]')).toBeFocused();
  });

  test("the Green installs through to the success screen, and Start over returns to the start", async ({
    page,
  }) => {
    test.setTimeout(60000);
    const shot = (step: string) => flowScreenshot(page, "ha-green", step);
    await openHaHardware(page);
    await shot("device");

    await page.locator('device-card[value="ha-green"]').click();
    await expect(reinstallDialog(page)).toBeVisible();
    await shot("reinstall-dialog");
    await reinstallDialog(page)
      .getByRole("button", { name: /^(Reinstall|Install)$/ })
      .click();

    await installToDone(page, shot);
    await expect(next(page)).toHaveText("Close");
    await cancel(page).click();
    await expect(page.locator("welcome-view")).toBeVisible();
  });

  test("the Yellow asks for its compute module after the dialog", async ({
    page,
  }) => {
    await openHaHardware(page);
    await page.locator('device-card[value="ha-yellow"]').click();
    await expect(page.locator("step-indicator")).toContainText("Select module");
    await reinstallDialog(page)
      .getByRole("button", { name: "Install", exact: true })
      .click();

    const modules = page.locator("ha-hardware-module-selection-view");
    await expect(modules).toContainText("Select your compute module");
    await expect(modules.locator("option-card")).toHaveCount(2);
    await expect(next(page)).toHaveCount(0);
    await pickModule(page, "yellow-cm4");
    await expect(page.locator("drive-selection-view")).toBeVisible();
  });

  test("a Yellow with a CM4 that was used before is connected over USB-C", async ({
    page,
  }) => {
    await openHaHardware(page);
    await page.locator('device-card[value="ha-yellow"]').click();
    // Two ways to go on, so the close button is the way back
    await expect(
      reinstallDialog(page).getByRole("button", {
        name: "Install",
        exact: true,
      })
    ).toBeVisible();
    await expect(
      reinstallDialog(page).getByRole("button", { name: "Go back" })
    ).toHaveCount(0);
    await reinstallDialog(page)
      .getByRole("button", { name: "Reinstall", exact: true })
      .click();

    const modules = page.locator("ha-hardware-module-selection-view");
    await expect(modules.locator("option-card")).toHaveCount(2);
    await expect(
      modules.locator('option-card[value="yellow-cm4-rpiboot"]')
    ).toContainText("over USB-C");
    await pickModule(page, "yellow-cm4-rpiboot");
    await expect(
      page.locator("ha-hardware-connect-instructions")
    ).toContainText("Set jumper JP1 to USB");

    // A new module starts the installer from a USB flash drive instead
    await back(page).click();
    await back(page).click();
    await pickDevice(page, "ha-yellow", "Install");
    await expect(
      modules.locator('option-card[value="yellow-cm4"]')
    ).toContainText("USB flash drive");
    await expect(
      modules.locator('option-card[value="yellow-cm4-rpiboot"]')
    ).toHaveCount(0);
  });

  test("the Yellow with a CM5 lists the module's eMMC first, without picking it", async ({
    page,
  }) => {
    await openHaHardware(page);
    await addRpibootEmmc(page);
    await pickDevice(page, "ha-yellow");
    await pickModule(page, "yellow-cm5");
    await expect(page.locator("ha-hardware-connect-view")).toBeVisible();
    await next(page).click();

    const drives = page.locator("drive-selection-view").getByRole("radio");
    await expect(drives.first()).toContainText("Compute Module eMMC");
    await expect(drives.first()).toContainText("/dev/sdx");
    await expect(drives.first()).not.toBeChecked();
  });

  // Each device and Yellow module all the way to done, for the flow
  // screenshots on the release. The Green has its own test above.
  for (const { flow, device, action, module } of [
    { flow: "ha-blue", device: "ha-blue", action: "Reinstall" },
    {
      flow: "ha-yellow-cm4",
      device: "ha-yellow",
      action: "Install",
      module: "yellow-cm4",
    },
    {
      flow: "ha-yellow-cm4-reinstall",
      device: "ha-yellow",
      action: "Reinstall",
      module: "yellow-cm4-rpiboot",
    },
    {
      flow: "ha-yellow-cm5",
      device: "ha-yellow",
      action: "Install",
      module: "yellow-cm5",
    },
  ]) {
    test(`${flow} installs through to the done step`, async ({ page }) => {
      test.setTimeout(60000);
      const shot = (step: string) => flowScreenshot(page, flow, step);
      await openHaHardware(page);
      if (module && module !== "yellow-cm4") await addRpibootEmmc(page);
      await shot("device");

      await page.locator(`device-card[value="${device}"]`).click();
      await expect(reinstallDialog(page)).toBeVisible();
      await shot("dialog");
      await reinstallDialog(page)
        .getByRole("button", { name: action, exact: true })
        .click();

      if (module) {
        await expect(
          page.locator("ha-hardware-module-selection-view option-card").first()
        ).toBeVisible();
        await shot("module");
        await pickModule(page, module);
      }
      // Some boards need setting up before this computer sees their storage
      await expect(
        page.locator("ha-hardware-connect-view, drive-selection-view").first()
      ).toBeVisible();
      if ((await page.locator("ha-hardware-connect-view").count()) > 0) {
        await shot("connect");
        await next(page).click();
      }
      await expect(page.locator("drive-selection-view")).toBeVisible();

      await installToDone(page, shot);
    });
  }

  test("Back keeps the device and Cancel leaves the flow", async ({ page }) => {
    await openHaHardware(page);
    await pickDevice(page, "ha-yellow");
    await pickModule(page, "yellow-cm5");
    await expect(
      page.locator("ha-hardware-connect-instructions")
    ).toContainText("Set jumper JP1 to USB");

    await back(page).click();
    await expect(
      page.locator("ha-hardware-module-selection-view")
    ).toBeVisible();

    // Another module is prepared differently, so its instructions follow.
    await pickModule(page, "yellow-cm4");
    await expect(
      page.locator("ha-hardware-connect-instructions")
    ).toContainText("USB flash drive");

    await back(page).click();
    await back(page).click();
    await expect(
      page.locator("ha-hardware-device-selection-view")
    ).toBeVisible();
    // Still the Yellow, whose compute module has a step of its own
    await expect(page.locator("step-indicator")).toContainText("Select module");

    await cancel(page).click();
    await expect(page.locator("path-selection-view")).toBeVisible();
  });
});
