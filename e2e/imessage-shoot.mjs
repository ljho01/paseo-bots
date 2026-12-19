// Screenshots of a bot chat as a messenger, before/after comparison material.
// A scripted bot answers with thinking, tool calls and progress text, then a final
// reply with a screenshot and a visualize directive. Desktop light/dark and phone.
// Usage: node imessage-shoot.mjs <label> [--keep]   → out-imessage/<label>-*.png
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startScriptedEnv } from "paseo-scripted-provider-testkit";

const here = path.dirname(fileURLToPath(import.meta.url));
const plugin = path.resolve(here, "..");
const label = process.argv[2] ?? "after";
const keep = process.argv.includes("--keep");
const out = path.join(here, "out-imessage");
fs.mkdirSync(out, { recursive: true });

const bin = path.join(here, "node_modules", ".bin");
const env = await startScriptedEnv({
  pluginSource: path.join(here, "node_modules", "paseo-scripted-provider"),
  extraPlugins: [{ source: plugin, id: "paseo-bots" }],
  script: { onExhausted: "repeat", scenarios: { default: [{ text: "안녕하세요! 무엇을 도와드릴까요?" }] } },
  keep,
  extraEnv: { PATH: `${bin}${path.delimiter}${process.env.PATH}`, PASEO_WEB_UI_ENABLED: "true", ...(process.env.PASEO_HOSTNAMES ? { PASEO_HOSTNAMES: process.env.PASEO_HOSTNAMES } : {}) },
});
const host = env.daemon.host;
const paseo = (...args) => execFileSync(path.join(bin, "paseo"), ["--host", host, ...args], { encoding: "utf8" });
function reply(steps) {
  const script = JSON.parse(fs.readFileSync(env.ws.scriptFile, "utf8"));
  script.scenarios.default = steps;
  fs.writeFileSync(env.ws.scriptFile, JSON.stringify(script, null, 2));
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const visible = (locator) => locator.filter({ visible: true }).first();
const text = (value, exact = true) => visible(page.getByText(value, { exact }));
async function press(locator, wait = 800) {
  await locator.waitFor({ state: "visible", timeout: 60_000 });
  const box = await locator.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(wait);
}
async function send(message) {
  const box = visible(page.locator('textarea[aria-label^="Message "]'));
  await box.click({ force: true });
  await box.fill(message);
  await page.keyboard.press("Enter");
}
const shot = (name) => page.screenshot({ path: path.join(out, `${label}-${name}.png`) });

try {
  await page.goto(`http://${host}/`);
  await press(text("Skip setup"), 2000);
  for (let i = 0; i < 3 && (await page.getByRole("button", { name: "Allow", exact: true }).count()); i++) await press(visible(page.getByRole("button", { name: "Allow", exact: true })), 1500);
  await press(text("Bots"), 2500);
  await press(text("New bot"), 1200);
  await press(text("General assistant"), 2500);

  await send("안녕! 오늘 할 일 정리 좀 도와줘");
  await page.waitForTimeout(4000);

  // The chat's agent id names its visualization folder.
  const agents = JSON.parse(paseo("ls", "--json", "-a"));
  const list = Array.isArray(agents) ? agents : agents.agents ?? [];
  const agent = list.find((entry) => (entry.provider ?? "") === "scripted") ?? list[0];
  const agentId = agent.id ?? agent.agentId;
  const folder = path.join(os.homedir(), ".paseo", "visualizations", agentId);
  fs.mkdirSync(folder, { recursive: true });
  const chart = path.join(folder, "weekly.html");
  fs.writeFileSync(chart, `<div style="font-weight:600;margin-bottom:8px">주간 완료 작업</div>
<svg viewBox="0 0 320 150" width="100%"><g fill="var(--viz-series-1)">${[40, 72, 58, 96, 120, 84, 132].map((h, i) => `<rect x="${12 + i * 44}" y="${140 - h}" width="28" height="${h}" rx="6"/>`).join("")}</g>
<g fill="var(--muted-foreground)" font-size="11">${["월", "화", "수", "목", "금", "토", "일"].map((d, i) => `<text x="${26 + i * 44}" y="150" text-anchor="middle">${d}</text>`).join("")}</g></svg>
<div style="color:var(--muted-foreground);font-size:13px">금요일과 일요일에 가장 많이 끝냈어요.</div>`);
  // A "screenshot" the bot took: a capture of the bots page itself.
  const image = path.join(os.tmpdir(), `bots-screenshot-${Date.now()}.png`);
  await page.screenshot({ path: image, clip: { x: 0, y: 0, width: 900, height: 600 } });

  reply([{
    steps: [
      { kind: "reasoning", text: "사용자의 일정과 최근 작업을 확인해야 한다.", delayMs: 300 },
      { kind: "message", text: "잠깐만요, 확인해 볼게요.", delayMs: 300 },
      { kind: "tool", delayMs: 300, tool: { name: "Bash", detail: { type: "shell", command: "gh pr list --author @me", exitCode: 0, output: "3 open" } } },
      { kind: "tool", delayMs: 300, tool: { name: "Read", detail: { type: "read", filePath: "/Users/me/notes/today.md" } } },
      { kind: "message", delayMs: 300, text: `오늘 할 일 정리했어요.\n\n1. **PR 3건 리뷰** — 두 건은 오전 중에\n2. 배포 기록 확인\n3. 주간 보고 초안\n\n![대시보드 스크린샷](${image})\n\n\uE200visualize\uE202{"path":"${chart}","title":"주간 완료 작업","mode":"wide"}\uE201\n\n금요일 배포 전까지 1번부터 끝내는 걸 추천해요.` },
    ],
  }]);
  await send("이번 주 진행 상황도 보여줘");
  await page.waitForTimeout(90);
  await shot("desktop-sending");
  await page.waitForTimeout(610);
  await shot("desktop-working");
  await page.waitForTimeout(6000);
  await shot("desktop-light");

  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(1500);
  await shot("desktop-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // Tap the screenshot: it opens full screen.
  const bubble = visible(page.getByTestId("image-bubble"));
  if (await bubble.count()) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await visible(page.getByTestId("image-bubble")).click({ timeout: 5000 }); break; } catch { await page.waitForTimeout(800); }
    }
    await page.waitForTimeout(1200);
    console.log("viewer after click:", await page.getByTestId("media-viewer").count());
    await shot("desktop-image-open");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(600);
    if (await page.getByTestId("media-viewer").count()) await press(visible(page.getByRole("button", { name: "Close", exact: true })), 600);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(2500);
  await shot("phone-light");
  await page.mouse.move(195, 400);
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(800);
  await shot("phone-light-top");
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(800);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(1500);
  await shot("phone-dark");
  await page.emulateMedia({ colorScheme: "light" });
  const open = page.getByTestId("visual-open").filter({ visible: true });
  if (await open.count()) {
    await page.waitForTimeout(1000);
    await open.first().click({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    await shot("phone-visual-open");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(800);
  }
  const body = await page.locator("body").innerText();
  console.log("directive text visible:", body.includes("visualize"), "| path visible:", body.includes(chart) || body.includes(image));
  // Paseo's dictation from the messenger's microphone (its sheet is Paseo's own chat, outside this check): a sheet with Paseo's composer.
  const viewer = page.getByRole("button", { name: "Close", exact: true }).filter({ visible: true });
  if (await viewer.count()) { await viewer.first().click(); await page.waitForTimeout(600); }
  const mic = page.getByTestId("messages-mic").filter({ visible: true });
  console.log("mic visible:", await mic.count());
  if (await mic.count()) {
    await mic.first().click();
    await page.waitForTimeout(2500);
    await shot("phone-dictation");
  }
  if (keep) console.log(`kept: http://${host}/ (agent ${agentId})`);
} catch (error) {
  await shot("failure");
  console.error(error);
  process.exitCode = 1;
} finally {
  if (!keep) {
    await browser.close();
    await env.stop().catch(() => {});
  }
}
