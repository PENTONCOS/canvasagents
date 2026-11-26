// 截当前线上画布（带示例内容），用于和参考产品对照找下一处差异。
import { chromium } from "playwright";

const LIVE = "https://canvasagents.surge.sh";
const out = "/Users/cospeyton/sisyphus-output/evidence/ours-20261127.png";

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errs = [];
page.on("pageerror", (e) => errs.push(e.message));

await page.addInitScript(() => {
    localStorage.setItem("canvasagents:onboarding_dismissed", "1");
});
await page.goto(`${LIVE}/canvas?mode=new&demo=1`, { waitUntil: "domcontentloaded" });
await page.waitForURL(/\/canvas\//, { timeout: 60000 });
await page.locator("main > section").waitFor({ state: "visible", timeout: 60000 });
await page.waitForTimeout(3500);
await page.screenshot({ path: out, fullPage: false });
console.log(JSON.stringify({ out, errs, nodes: await page.locator("[data-node-id]").count() }));
await browser.close();
