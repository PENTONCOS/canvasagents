import { expect, test, type Page } from "@playwright/test";

/**
 * 跨画布复制粘贴。
 *
 * 判定原则：复制必须「换个画布还能粘」——
 * 内存里的剪贴板刷新就没了，所以这里刻意走 page.goto 重新加载到另一张画布，
 * 只有真的写入持久化剪贴板才可能通过。
 */

test.use({ viewport: { width: 1600, height: 1100 } });

async function openNewCanvas(page: Page) {
    await page.addInitScript(() => {
        localStorage.setItem("canvasagents:onboarding_dismissed", "1");
        localStorage.setItem("canvas-panel-open:journal", "0");
        localStorage.setItem("canvas-panel-open:timeline", "0");
    });
    await page.goto("/canvas?mode=new");
    await page.waitForURL(/\/canvas\//, { timeout: 30_000 });
    await expect(page.locator("main > section")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(600);
}

/** 双击画布空白处 → 创建菜单里点节点名（和 a4 / full-chain 同一套做法）。 */
async function createFromMenu(page: Page, title: string) {
    const section = page.locator("main > section");
    const point = await page.evaluate(() => {
        const node = document.querySelector("main > section");
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        for (let y = rect.y + 140; y < rect.y + rect.height - 80; y += 60) {
            for (let x = rect.x + 60; x < rect.x + rect.width - 80; x += 60) {
                const hit = document.elementFromPoint(x, y);
                if (!hit?.closest("[data-node-id],[data-connection-id],[data-canvas-no-zoom]")) return { x, y };
            }
        }
        return null;
    });
    if (!point) throw new Error("画布上找不到空白点");
    const box = await section.boundingBox();
    if (!box) throw new Error("画布区域没有尺寸");
    await section.dblclick({ position: { x: point.x - box.x, y: point.y - box.y } });
    await expect(page.getByText("选择节点")).toBeVisible({ timeout: 10_000 });
    const menu = page.locator("[data-canvas-no-zoom]").filter({ hasText: "选择节点" }).last();
    await menu.getByText(title, { exact: true }).first().click();
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
}

test("复制两个节点 → 换一张画布 → 粘贴出来（靠持久化剪贴板）", async ({ page }) => {
    test.setTimeout(150_000);
    await openNewCanvas(page);

    await createFromMenu(page, "文本");
    await createFromMenu(page, "文本");
    await expect(page.locator("[data-node-id]")).toHaveCount(2, { timeout: 15_000 });

    await page.keyboard.press("Meta+a");
    await page.keyboard.press("Meta+c");

    const stored = await page.evaluate(() => localStorage.getItem("canvasagents:node-clipboard"));
    expect(stored).toBeTruthy();
    expect(JSON.parse(stored as string).nodes).toHaveLength(2);

    // 换一张画布（重新加载，内存里的 ref 必然清空）。
    await openNewCanvas(page);
    await expect(page.locator("[data-node-id]")).toHaveCount(0, { timeout: 15_000 });

    await page.keyboard.press("Meta+v");
    await expect(page.locator("[data-node-id]")).toHaveCount(2, { timeout: 15_000 });

    // 粘出来的标题带 Copy，说明是副本而不是把 id 拽了过来。
    const titles = await page.locator("[data-node-id]").evaluateAll((els) => els.map((el) => el.textContent || ""));
    expect(titles.every((text) => text.includes("Copy"))).toBe(true);
});
