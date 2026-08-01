import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders a safe application loading state", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>款序 · 共享付款台<\/title>/);
  assert.match(html, /正在连接付款平台/);
  assert.match(html, /正在验证登录状态并加载工作区/);
  assert.doesNotMatch(html, /ChangeMe123!/);
  assert.doesNotMatch(html, /真实姓名|真实账号|真实金额/);
});

test("keeps login, IAM and database actions wired to the API", async () => {
  const [page, layout] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(page, /NEXT_PUBLIC_API_URL/);
  assert.match(page, /\/auth\/login/);
  assert.match(page, /首次登录必须设置新密码/);
  assert.match(page, /DRAFTER|ORDER_CREATOR|REVIEWER/);
  assert.match(page, /\/database\/export\.json/);
  assert.match(page, /\/database\/import/);
  assert.match(page, /公司名称/);
  assert.match(page, /submit-order/);
  assert.match(page, /外部收款账户/);
  assert.match(page, /常用银行账户/);
  assert.match(page, /payment-form-drawer/);
  assert.match(page, /displayBankName/);
  assert.match(page, /name="sourceAccountName"/);
  assert.match(page, /无需预先维护账户，也不使用下拉框/);
  assert.match(page, /name="status"/);
  assert.match(page, /skip_receipt/);
  assert.match(page, /跳过 PDF 并完成/);
  assert.match(page, /account\?\.transferKeeper \?\? ""/);
  assert.match(page, /account\?\.authKeeper \?\? ""/);
  assert.match(layout, /款序 · 共享付款台/);
});
