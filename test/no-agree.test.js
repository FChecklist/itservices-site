// Owner rule: no agree tick boxes or Accept buttons anywhere, only a Terms link. Checks the built /paytest/ page and runs its script on a stand-in page. Run: bun test test/no-agree.test.js
import { expect, test, setDefaultTimeout } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

setDefaultTimeout(120000);
const root = join(import.meta.dir, "..");
const built = spawnSync(process.platform === "win32" ? "python" : "python3", ["build.py"], { cwd: root });
const read = (f) => readFileSync(join(root, f), "utf8");

test("the payment test page has no tick box, a ready Pay button and the Terms link", () => {
  expect(built.status).toBe(0);
  const html = read("dist/paytest/index.html");
  expect(html).not.toMatch(/type="checkbox"|pt-consent|I agree|Accept</i);
  expect(html.match(/<button id="pt-go"[^>]*>/)[0]).not.toContain("disabled");
  expect(html).toContain('Read the <a href="/terms/">Terms and Conditions</a>');
  expect(html).toContain('src="/paytest.js?v=');
});

test("pressing Pay sends the order with consent: true, and the button is never held back", () => {
  const els = {}, sent = [];
  const el = (id) => (els[id] ??= { id, value: "", on: {}, addEventListener(k, f) { this.on[k] = f; }, setAttribute() {}, focus() {} });
  el("pt-name").value = "Asha Rao"; el("pt-email").value = "asha@example.com";
  const page = { getElementById: (id) => (id === "pt-consent" ? null : el(id)) };
  new Function("document", "location", "window", "fetch", read("static/paytest.js"))(page, { search: "" }, {}, (url, o) => { sent.push([url, JSON.parse(o.body)]); return new Promise(() => {}); });
  expect(els["pt-go"].disabled).toBe(false);
  els["pt-form"].on.submit({ preventDefault() {} });
  expect(sent).toEqual([["/api/pay/paytest", { name: "Asha Rao", email: "asha@example.com", consent: true, from: "ITS" }]]);
});
