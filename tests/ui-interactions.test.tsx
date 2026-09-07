import assert from "node:assert/strict";
import test, { after } from "node:test";
import { Window } from "happy-dom";
import React, { act } from "react";

const dom = new Window({ url: "http://localhost:3000" });
for (const key of ["window", "document", "HTMLElement", "HTMLInputElement", "Element", "Node", "MutationObserver", "Event", "MouseEvent", "KeyboardEvent", "FormData", "localStorage"] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom : dom[key as keyof Window] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const { default: Workspace } = await import("../app/workspace");
const { default: Home } = await import("../app/page");
const { ChoiceSelect } = await import("../app/components/choice-select");

const user = { id: 1, username: "feizhang", name: "测试成员", role: "ADMIN" as const, active: true, must_change_password: false };
const payment = {
  id: 1, business_no: "PAY-20200101-0001", category: "CONTRACT", payment_type: "EXTERNAL", payment_date: "2020-01-01",
  account_id: null, transfer_in_account_id: null, source_account_name: "待定", amount: "100.25", purpose: "项目承包费", note: "核对项目",
  payee_name: "示例承包商", payee_bank: "测试银行", payee_account: "00001111", status: "COMPLETED", current_handler: "—", created_by: "旧录入人",
  created_at: "2020-01-01T10:00:00", updated_at: "2020-01-01T10:00:00", receipts: [], logs: [],
};
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const requests: { url: string; init?: RequestInit }[] = [];
const originalFetch = globalThis.fetch;
let customFetch: ((url: string, init?: RequestInit) => Promise<Response> | undefined) | undefined;
globalThis.fetch = async (input, init) => {
  const url = String(input); requests.push({ url, init });
  const custom = customFetch?.(url, init); if (custom) return custom;
  if (url.endsWith("/auth/me")) return response(user);
  if (url.endsWith("/users")) return response([user]);
  if (url.includes("/accounts?")) return response([]);
  if (url.endsWith("/payments/summary")) return response([payment]);
  if (url.includes("/payments/page?")) return response({ items: [payment], total: 1, total_amount: "100.25", page: 1, page_size: 25 });
  if (url.endsWith("/payments/1")) return response(payment);
  throw new Error(`Unexpected test request: ${url}`);
};

after(() => { globalThis.fetch = originalFetch; dom.happyDOM.abort(); });

async function tick(ms = 20) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function mount(element: React.ReactNode, beforeRender?: () => void) {
  requests.length = 0; customFetch = undefined; localStorage.clear();
  const container = document.createElement("div"); document.body.appendChild(container);
  const root = createRoot(container);
  beforeRender?.();
  await act(async () => root.render(element)); await tick();
  return async () => { await act(async () => root.unmount()); container.remove(); await tick(); };
}
function button(label: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.textContent?.trim() === label || element.getAttribute("aria-label") === label);
  assert.ok(found, `Missing button: ${label}`); return found;
}
async function click(label: string) { await act(async () => button(label).click()); await tick(); }
async function input(name: string, value: string) {
  const field = document.querySelector<HTMLInputElement>(`[name="${name}"]`); assert.ok(field, name);
  await act(async () => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new Event("change", { bubbles: true })); });
}

test("login does not request workspace data before authentication and prevents double submit", async () => {
  const cleanup = await mount(<Home />);
  try {
    assert.equal(requests.length, 0);
    await input("username", "member"); await input("password", "test-password-only");
    let release!: (response: Response) => void;
    customFetch = (url) => url.endsWith("/auth/login") ? new Promise((resolve) => { release = resolve; }) : undefined;
    await act(async () => { const form = document.querySelector("form")!; form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    assert.equal(requests.filter((request) => request.url.endsWith("/auth/login")).length, 1);
    assert.equal(button("正在登录…").disabled, true);
    await act(async () => release(response({ detail: "用户名或密码错误" }, 401))); await tick();
    assert.match(document.body.textContent ?? "", /用户名或密码错误/);
    assert.equal((document.querySelector('[name="username"]') as HTMLInputElement).value, "member");
  } finally { await cleanup(); }
});

test("temporary restore failure keeps the saved session and never loads the order index", async () => {
  const cleanup = await mount(<Home />, () => {
    localStorage.setItem("payment_platform_token", "valid-but-offline");
    customFetch = (url) => url.endsWith("/auth/me") ? Promise.reject(new Error("offline")) : undefined;
  });
  try {
    assert.equal(localStorage.getItem("payment_platform_token"), "valid-but-offline");
    assert.ok(requests.every((request) => request.url.endsWith("/auth/me")));
    assert.match(document.body.textContent ?? "", /恢复登录暂时失败/);
    assert.equal(button("登录").disabled, false);
  } finally { await cleanup(); }
});

test("order reuse opens a fresh draft and protects it on close; save-and-continue creates once", async () => {
  const cleanup = await mount(<Workspace initialToken="test-only" initialUser={user} onLogout={() => {}} />);
  try {
    await click("付款记录0");
    await click("再次使用");
    assert.equal((document.querySelector('[name="amount"]') as HTMLInputElement).value, "");
    assert.equal((document.querySelector('[name="payeeName"]') as HTMLInputElement).value, "示例承包商");
    assert.equal(document.querySelector('[name="status"]'), null);
    await input("amount", "250.50");
    await click("关闭表单");
    assert.match(document.body.textContent ?? "", /有未保存的修改/);
    let writes = 0;
    customFetch = (url, init) => {
      if (url.endsWith("/payments") && init?.method === "POST") {
        writes++; const payload = JSON.parse(init.body as string);
        assert.equal(payload.repeated_from_id, payment.id);
        assert.equal(payload.amount, "250.50"); assert.equal(payload.category, "CONTRACT");
        assert.equal(payload.status, undefined); assert.notEqual(payload.payment_date, "2020-01-01");
        return Promise.resolve(response({ ...payment, ...payload, id: 2, business_no: "P000002", status: "DRAFT" }, 201));
      }
    };
    await click("保存并继续");
    assert.equal(writes, 1, [...document.querySelectorAll<HTMLInputElement>("[aria-invalid]")].map((input) => `${input.name}: ${input.value} ${input.validationMessage}`).join("; "));
    assert.equal(document.querySelector(".payment-side-drawer"), null);
    assert.equal(document.body.style.overflow, "");
  } finally { await cleanup(); }
});

test("clicking the left drawer scrim closes order details", async () => {
  const cleanup = await mount(<Workspace initialToken="test-only" initialUser={user} onLogout={() => {}} />);
  try {
    await click("付款记录0");
    await click("PAY-20200101-0001");
    assert.ok(document.querySelector(".payment-side-drawer"));
    const scrim = document.querySelector(".drawer-scrim");
    assert.ok(scrim);
    await act(async () => scrim.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    await tick();
    assert.equal(document.querySelector(".payment-side-drawer"), null);
    assert.equal(document.body.style.overflow, "");
  } finally { await cleanup(); }
});

test("choice popup stays open on internal scroll and supports arrows, selection and focus return", async () => {
  let value = "1";
  const cleanup = await mount(<ChoiceSelect value={value} options={Array.from({ length: 40 }, (_, index) => ({ value: String(index + 1), label: `账户 ${index + 1}` }))} onChange={(next) => { value = next; }} />);
  try {
    await click("账户 1");
    const list = document.querySelector('[role="listbox"]')!;
    await act(async () => list.dispatchEvent(new Event("scroll", { bubbles: false })));
    assert.ok(document.querySelector('[role="listbox"]'));
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    assert.equal(document.activeElement?.textContent, "账户 2");
    await act(async () => (document.activeElement as HTMLButtonElement).click());
    assert.equal(value, "2");
    assert.equal(document.querySelector('[role="listbox"]'), null);
    assert.equal(document.activeElement?.className, "choice-select-trigger");
  } finally { await cleanup(); }
});

test("changing category cancels stale list responses and resets pagination", async () => {
  const cleanup = await mount(<Workspace initialToken="test-only" initialUser={user} onLogout={() => {}} />);
  try {
    await click("付款记录0");
    let releaseOld!: (response: Response) => void;
    let oldSignal: AbortSignal | undefined;
    customFetch = (url, init) => {
      if (url.includes("category=CONTRACT")) { oldSignal = init?.signal as AbortSignal; return new Promise((resolve) => { releaseOld = resolve; }); }
      if (url.includes("category=WAGES")) return Promise.resolve(response({ items: [{ ...payment, business_no: "P000099", category: "WAGES" }], total: 1, total_amount: "100.25", page: 1, page_size: 25 }));
    };
    await click("承包费"); await click("工资");
    assert.equal(oldSignal?.aborted, true);
    await act(async () => releaseOld(response({ items: [payment], total: 100, total_amount: "10025.00", page: 4, page_size: 25 })));
    await tick();
    assert.match(document.body.textContent ?? "", /P000099/);
    assert.doesNotMatch(document.body.textContent ?? "", /PAY-20200101-0001/);
    assert.match(document.querySelector(".pagination")?.textContent ?? "", /第 1 \/ 1 页/);
  } finally { await cleanup(); }
});

test("a failed draft save preserves entered values and remains editable", async () => {
  const cleanup = await mount(<Workspace initialToken="test-only" initialUser={user} onLogout={() => {}} />);
  try {
    await click("付款记录0"); await click("再次使用"); await input("amount", "400.01");
    customFetch = (url, init) => url.endsWith("/payments") && init?.method === "POST" ? Promise.resolve(response({ detail: "账户已停用，请重新选择" }, 409)) : undefined;
    await click("保存记录");
    assert.equal((document.querySelector('[name="amount"]') as HTMLInputElement).value, "400.01");
    assert.match(document.querySelector("#payment-form-error")?.textContent ?? "", /账户已停用/);
    assert.equal(button("保存记录").disabled, false);
    assert.equal(document.querySelector(".form-scroll")?.hasAttribute("inert"), false);
    await click("关闭表单"); await click("放弃修改");
    assert.equal(document.querySelector(".payment-side-drawer"), null);
  } finally { await cleanup(); }
});

test("classification updates immediately after acknowledgment without blanking a background refresh", async () => {
  const cleanup = await mount(<Workspace initialToken="test-only" initialUser={user} onLogout={() => {}} />);
  try {
    await click("付款记录0");
    let release!: (response: Response) => void;
    customFetch = (url, init) => {
      if (url.endsWith("/category")) {
        assert.equal(init?.method, "PATCH");
        assert.equal(JSON.parse(init.body as string).category, "GENERAL");
        return Promise.resolve(response({ ...payment, category: "GENERAL", updated_at: "2026-09-07T12:00:00" }));
      }
      if (url.includes("/payments/page?")) return new Promise((resolve) => { release = resolve; });
    };
    await act(async () => { const select = document.querySelector<HTMLSelectElement>(".row-category")!; select.value = "GENERAL"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await tick();
    assert.equal(document.querySelector(".table-feedback"), null);
    assert.equal(document.querySelector<HTMLSelectElement>(".row-category")?.value, "GENERAL");
    await act(async () => release(response({ items: [{ ...payment, category: "GENERAL" }], total: 1, total_amount: "100.25", page: 1, page_size: 25 })));
  } finally { await cleanup(); }
});

test("a ready drafter can edit balances and notification navigation protects unsaved input", async () => {
  const cleanup = await mount(<Workspace initialToken="test-only" initialUser={{ ...user, role: "DRAFTER" }} onLogout={() => {}} />, () => {
    customFetch = (url) => {
      if (url.includes("/accounts?")) return Promise.resolve(response([{ id: 1, name: "运营账户", bank_name: "测试银行", account_no: "0001", active: true, transfer_keeper: user.name, authorization_keeper: user.name }]));
      if (url.includes("/account-balances")) return Promise.resolve(response([]));
      if (url.endsWith("/payments/summary")) return Promise.resolve(response([{ ...payment, status: "DRAFT", current_handler: user.name }]));
    };
  });
  try {
    await click("账户余额快照");
    const field = document.querySelector<HTMLInputElement>("#balance-1")!;
    assert.ok(field); assert.equal(field.readOnly, false);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "123.45");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const openNotice = async () => {
      await click("通知，1 条待你处理");
      await act(async () => document.querySelector<HTMLButtonElement>(".notification-list button")!.click()); await tick();
    };
    await openNotice();
    assert.match(document.body.textContent ?? "", /本日余额尚未保存/);
    await click("继续编辑");
    assert.equal(field.value, "123.45");
    await openNotice(); await click("放弃修改");
    assert.equal(document.querySelector("#balance-1"), null);
    assert.ok(document.querySelector(".payment-side-drawer"));
  } finally { await cleanup(); }
});
