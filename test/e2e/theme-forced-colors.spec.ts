import { expect, test } from "./fixtures.js";

// Forced colors, as in Windows High Contrast, paint backgrounds like the page.
// The themes in the accessibility menu's pill told the chosen one apart only
// by its fill, and their radios hide their own mark, so the chosen theme takes
// the system's highlight and every theme keeps a border.

test("forced colors keep the chosen theme apart", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.goto("/");
  // The system colors as the browser computes them, so they compare as text
  const system = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("span"));
    const resolve = (color: string) => {
      probe.style.color = color;
      return getComputedStyle(probe).color;
    };
    const colors = {
      highlight: resolve("Highlight"),
      highlightText: resolve("HighlightText"),
    };
    probe.remove();
    return colors;
  });

  await page.getByRole("button", { name: "Accessibility" }).click();
  const matchSystem = page.getByRole("radio", { name: "Match system" });
  const light = page.getByRole("radio", { name: "Light" });
  const dark = page.getByRole("radio", { name: "Dark" });
  await expect(matchSystem).toBeChecked();

  const expectChosen = async (
    chosen: typeof matchSystem,
    others: (typeof matchSystem)[]
  ) => {
    await expect(chosen).toHaveCSS("background-color", system.highlight);
    await expect(chosen).toHaveCSS("color", system.highlightText);
    for (const other of others) {
      await expect(other).not.toHaveCSS("background-color", system.highlight);
      await expect(other).toHaveCSS("border-top-style", "solid");
    }
  };
  await expectChosen(matchSystem, [light, dark]);

  // Chosen with the arrow keys, and still marked once the focus leaves it
  await matchSystem.focus();
  await page.keyboard.press("ArrowRight");
  await expect(light).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(light).not.toBeFocused();
  await expectChosen(light, [matchSystem, dark]);
  await page.screenshot({
    path: testInfo.outputPath("forced-colors-theme.png"),
  });
});
