import { expect, test, type Page } from "@playwright/test";

/**
 * 一键整理画布（F5）。
 *
 * 判定原则：点一下要真的动，而且要动得有道理——
 * 1) 至少有一个节点换了坐标（不是「点了没反应」）；
 * 2) 同一列的节点在纵向上不重叠；
 * 3) 连点两次结果一致（纯函数 + 稳定排序，不能每次点都乱跳）。
 */

test.use({ viewport: { width: 1600, height: 1100 } });

async function openDemoCanvas(page: Page) {
    await page.addInitScript(() => {
        localStorage.setItem("canvasagents:onboarding_dismissed", "1");
        localStorage.setItem("canvas-panel-open:journal", "0");
        localStorage.setItem("canvas-panel-open:timeline", "0");
    });
    await page.goto("/canvas?mode=new&demo=1");
    await page.waitForURL(/\/canvas\//, { timeout: 30_000 });
    await expect(page.locator("main > section")).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => page.locator("[data-node-id]").count(), { timeout: 30_000 }).toBeGreaterThan(2);
    await page.waitForTimeout(500);
}

/** 读取节点在画布坐标系里的位置（节点用 transform 定位，直接解析 style 比量屏幕坐标稳）。 */
async function nodePositions(page: Page): Promise<{ id: string; x: number; y: number; w: number; h: number }[]> {
    return await page.locator("[data-node-id]").evaluateAll((els) =>
        els.map((el) => {
            const node = el as HTMLElement;
            const match = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(node.style.transform || "");
            return {
                id: node.getAttribute("data-node-id") || "",
                x: match ? Number(match[1]) : Number.NaN,
                y: match ? Number(match[2]) : Number.NaN,
                w: node.offsetWidth,
                h: node.offsetHeight,
            };
        }),
    );
}

test("整理画布：按连线排成列、同列不重叠、重复点结果一致", async ({ page }) => {
    test.setTimeout(120_000);
    await openDemoCanvas(page);

    const before = await nodePositions(page);
    expect(before.length).toBeGreaterThan(2);

    await page.getByRole("button", { name: "整理画布", exact: true }).click();
    await expect(page.getByText("已按连线整理画布，可用撤销回退")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(600);

    const after = await nodePositions(page);
    const moved = after.filter((node) => {
        const prev = before.find((item) => item.id === node.id);
        return !prev || prev.x !== node.x || prev.y !== node.y;
    });
    expect(moved.length).toBeGreaterThan(0);

    // 同列（x 相同）的节点纵向不能压在一起。
    const columns = new Map<number, { y: number; h: number }[]>();
    for (const node of after) {
        const list = columns.get(node.x) ?? [];
        list.push({ y: node.y, h: node.h });
        columns.set(node.x, list);
    }
    for (const list of columns.values()) {
        const sorted = [...list].sort((a, b) => a.y - b.y);
        for (let i = 1; i < sorted.length; i += 1) {
            expect(sorted[i].y).toBeGreaterThanOrEqual(sorted[i - 1].y + sorted[i - 1].h);
        }
    }

    // 再点一次：结果必须一样，否则就是「每次都乱跳」。
    await page.getByRole("button", { name: "整理画布", exact: true }).click();
    await page.waitForTimeout(600);
    const again = await nodePositions(page);
    for (const node of again) {
        const prev = after.find((item) => item.id === node.id);
        expect(prev?.x).toBe(node.x);
        expect(prev?.y).toBe(node.y);
    }
});

test("⌘K →「整理画布」与工具栏按钮走同一条逻辑", async ({ page }) => {
    test.setTimeout(120_000);
    await openDemoCanvas(page);

    const before = await nodePositions(page);
    await page.keyboard.press("Meta+k");
    const item = page.getByText("整理画布", { exact: true }).first();
    await expect(item).toBeVisible({ timeout: 10_000 });
    await item.click();

    await expect(page.getByText("已按连线整理画布，可用撤销回退")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(600);

    const after = await nodePositions(page);
    const moved = after.filter((node) => {
        const prev = before.find((item2) => item2.id === node.id);
        return !prev || prev.x !== node.x || prev.y !== node.y;
    });
    expect(moved.length).toBeGreaterThan(0);
});
