import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { paymentTemplate, validPaymentAmount } from "../app/lib/payment-form";
import { PaymentForm } from "../app/workspace";
import { ApiError, apiRequest } from "../app/lib/api";
import LoginScreen from "../app/components/login-screen";

const source = {
  type: "EXTERNAL" as const, category: "CONTRACT" as const, accountId: 1, sourceAccountName: "旧账户",
  payeeName: "示例承包商", payeeBank: "测试银行", payeeAccount: "00001111", purpose: "承包费", note: "核对项目",
  id: 99, amount: 99999, businessNo: "PAY-OLD", paymentDate: "2020-01-01", status: "COMPLETED", receipts: [{ id: 1 }], logs: [{ id: 1 }], authorizer: "旧审核人",
};
const accounts = [{ id: 1, name: "现有账户", active: true, bank: "测试银行", accountNo: "00002222", transferKeeper: "执行", authKeeper: "审核", note: "" }];

test("decimal validation accepts cents without floating-point step errors", () => {
  for (const amount of ["0.01", "250.50", "9999999999999999.99"]) assert.equal(validPaymentAmount(amount), true);
  for (const amount of ["0.00", "1.001", "1e3", "-1", "Infinity", "10000000000000000"]) assert.equal(validPaymentAmount(amount), false);
});

test("reuse copies only business fields and resets date, amount, identity and history", () => {
  const template = paymentTemplate(source, accounts, "2026-09-07");
  assert.equal(template.payeeName, "示例承包商");
  assert.equal(template.paymentDate, "2026-09-07");
  assert.equal(template.sourceAccountName, "现有账户");
  for (const field of ["id", "amount", "businessNo", "status", "receipts", "logs", "authorizer"]) assert.ok(!(field in template), field);
  assert.equal(source.paymentDate, "2020-01-01");
});

test("reuse clears inactive internal accounts and resets external sources to pending", () => {
  const inactive = accounts.map((account) => ({ ...account, active: false }));
  assert.equal(paymentTemplate(source, inactive, "2026-09-07").sourceAccountName, "待定");
  const internal = paymentTemplate({ ...source, type: "INTERNAL", transferInAccountId: 2 }, inactive, "2026-09-07");
  assert.equal(internal.accountId, undefined);
  assert.equal(internal.transferInAccountId, undefined);
  assert.equal(internal.payeeName, undefined);
});

test("reused form displays source, renders no old amount or status input, and exposes four categories", () => {
  const html = renderToStaticMarkup(<PaymentForm formRef={{ current: null }} mode="new-payment" payment={paymentTemplate(source, accounts, "2026-09-07")} reusedFrom="PAY-OLD" accounts={accounts} busy={false} error="" onDirtyChange={() => {}} onSubmit={() => {}} onClose={() => {}} />);
  assert.match(html, /再次使用 PAY-OLD/);
  assert.doesNotMatch(html, /value="99999"|name="status"/);
  assert.match(html, /name="amount"/);
  assert.match(html, /2026-09-07/);
  for (const category of ["承包费", "工资", "一般开支", "对内转账"]) assert.ok(html.includes(category));
});

test("busy form protects fields and submit; failure is persistent and labeled", () => {
  const html = renderToStaticMarkup(<PaymentForm formRef={{ current: null }} mode="new-payment" accounts={accounts} busy error="保存失败，请重试" onDirtyChange={() => {}} onSubmit={() => {}} onClose={() => {}} />);
  assert.match(html, /inert=""/);
  assert.match(html, /id="payment-form-error"[^>]*role="alert"/);
  assert.match(html, /type="submit" disabled=""/);
});

test("login restores a session in-place and blocks duplicate submits without hiding the form", () => {
  const html = renderToStaticMarkup(<LoginScreen busy={false} restoring error="" onSubmit={() => {}} onCancelRestore={() => {}} />);
  assert.match(html, /登录工作区/);
  assert.match(html, /正在恢复登录/);
  assert.match(html, /type="submit" disabled=""/);
  assert.match(html, /autoComplete="current-password"/i);
  assert.match(html, /显示密码/);
});

test("API validation arrays are readable and transport preserves request cancellation", async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let signal: AbortSignal | undefined;
  globalThis.fetch = async (_input, init) => {
    signal = init?.signal as AbortSignal;
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-only");
    return new Response(JSON.stringify({ detail: [{ msg: "金额格式不正确" }] }), { status: 422 });
  };
  try {
    await assert.rejects(apiRequest("/payments", "test-only", { signal: controller.signal }), (error: unknown) => error instanceof ApiError && error.status === 422 && error.message === "金额格式不正确");
    controller.abort();
    assert.equal(signal?.aborted, true);
  } finally { globalThis.fetch = originalFetch; }
});
