import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("keeps pending source account, custom bank picker and full-height drawer wired", async () => {
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.payment-side-drawer \{[^}]*top: 0/);
  assert.match(css, /\.payment-side-drawer \{[^}]*height: 100dvh/);
  assert.match(css, /\.choice-select-menu \{[^}]*overscroll-behavior: contain/);
  assert.match(css, /\.choice-select-trigger/);
});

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
  // 未登录设备的 SSR 首屏应直接是登录表单，避免卡在“正在连接”而无法交互。
  assert.match(html, /登录工作区/);
  assert.match(html, /使用你的账号登录/);
  assert.doesNotMatch(html, /正在连接付款平台/);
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
  assert.match(page, /重复订单/);
  assert.match(page, /从历史订单带入/);
  assert.match(page, /保存为新草稿/);
  assert.match(page, /repeated_from_id/);
  assert.match(page, /openRepeatPayment/);
  assert.match(page, /historyPaymentOptions/);
  assert.match(page, /外部收款账户/);
  assert.match(page, /常用银行账户/);
  assert.match(page, /payment-form-drawer/);
  assert.match(page, /displayBankName/);
  assert.match(page, /name="accountId"/);
  assert.match(page, /待处理事项/);
  assert.match(page, /notification-panel/);
  assert.match(page, /payment_platform_notifications_read_/);
  assert.match(page, /openNotificationPayment/);
  assert.match(page, /待你处理/);
  assert.match(page, /canConfirmTransfer/);
  assert.match(page, /ORDER_CREATOR/);
  assert.match(page, /isPdfFile|application\/x-pdf/);
  assert.match(page, /!receipt\.deleted|filter\(\(receipt\) => !receipt\.deleted\)/);
  assert.match(page, /kuanxu_workspace_sync/);
  assert.match(page, /silentRefreshWorkspace/);
  assert.match(page, /payment-\$/);
  assert.match(page, /transferInAccountId/);
  assert.match(page, /对方账户始终可见/);
  assert.match(page, /function fullAccount/);
  assert.match(page, /详情里展示完整账号/);
  assert.match(page, /route-card-payee/);
  assert.match(page, /className="account-no"/);
  assert.doesNotMatch(page.slice(page.indexOf("function PaymentDetail"), page.indexOf("function lastMonthParts")), /maskAccount/);
  assert.match(page, /对外付款可选择平台账户，也可以先标记为待定/);
  assert.match(page, /value: "PENDING"/);
  assert.match(page, /label: "待定"/);
  assert.match(page, /function ChoiceSelect/);
  assert.match(page, /window\.addEventListener\("scroll", onScroll, true\)/);
  assert.match(page, /menuRef\.current\?\.contains\(target\)\) return/);
  assert.match(page, /function initialSourceSelection/);
  assert.match(page, /sourceIsPending \? null/);
  assert.match(page, /sourceAccountName === "待定"/);
  assert.match(page, /name="status"/);
  assert.match(page, /skip_receipt/);
  assert.match(page, /跳过 PDF 并完成/);
  assert.match(page, /account\?\.transferKeeper \?\? ""/);
  assert.match(page, /account\?\.authKeeper \?\? ""/);
  assert.match(page, /月度归档/);
  assert.match(page, /\/archives/);
  assert.match(page, /按付款方/);
  assert.match(page, /按付款类型/);
  assert.match(page, /每月 10 日/);
  assert.match(page, /page === "archives"/);
  assert.match(page, /账户余额快照/);
  assert.match(page, /\/account-balances/);
  assert.match(page, /保存本日余额/);
  assert.match(page, /canManage=\{canEdit\}/);
  assert.doesNotMatch(page, /余额快照由审核人或管理员录入与修订/);
  assert.match(page, /expected_updated_at/);
  assert.match(page, /BalanceUnsavedDialog/);
  assert.match(page, /资金管理/);
  assert.match(page, /noValidate/);
  assert.doesNotMatch(page, /window\.(?:alert|confirm|prompt)\(/);
  assert.match(layout, /款序 · 共享付款台/);
});
