"use client";

import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Bell,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Download,
  Eye,
  FileText,
  Filter,
  Landmark,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserRound,
  Users,
  WalletCards,
  X,
} from "lucide-react";
import { FormEvent, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import screenshotTransfers from "../backend/app/screenshot_transfers.json";

type Page = "dashboard" | "payments" | "accounts";
type PaymentType = "EXTERNAL" | "INTERNAL";
type PaymentStatus =
  | "WAITING_TRANSFER"
  | "WAITING_AUTHORIZATION"
  | "WAITING_PDF"
  | "COMPLETED";
type DrawerMode = "detail" | "new-payment" | "edit-payment" | "new-account" | "edit-account";
type ActionType = "transfer" | "authorize" | "upload" | "return" | "uncomplete" | null;

type Account = {
  id: number;
  name: string;
  bank: string;
  accountNo: string;
  transferKeeper: string;
  authKeeper: string;
  note: string;
  active: boolean;
};

type Receipt = {
  id: number;
  filename: string;
  uploadedAt: string;
  uploadedBy: string;
  size: string;
  url?: string;
};

type OperationLog = {
  action: string;
  operator: string;
  at: string;
  note?: string;
};

type Payment = {
  id: number;
  businessNo: string;
  type: PaymentType;
  paymentDate: string;
  accountId: number;
  amount: number;
  purpose: string;
  note: string;
  createdBy: string;
  payeeName?: string;
  payeeBank?: string;
  payeeAccount?: string;
  transferInAccountId?: number;
  status: PaymentStatus;
  currentHandler: string;
  createdAt: string;
  updatedAt: string;
  actualTransferDate?: string;
  transferrer?: string;
  authorizationTime?: string;
  authorizer?: string;
  completedAt?: string;
  receipts: Receipt[];
  logs: OperationLog[];
};

const users = ["FEIZHANG", "大博", "朱姐"];

const canonicalAccountName = (name: string) => name.startsWith("中安佳驿")
  ? name.replace("中安佳驿", "佳驿")
  : name;

const importedAccountNames = Array.from(new Set([
  ...screenshotTransfers.map((item) => canonicalAccountName(item.source)),
  ...screenshotTransfers.filter((item) => item.internal).map((item) => canonicalAccountName(item.target)),
]));

const initialAccounts: Account[] = importedAccountNames.map((name, index) => ({
  id: index + 1,
  name,
  bank: "历史导入 · 待补充银行信息",
  accountNo: `IMPORTED-${String(index + 1).padStart(4, "0")}`,
  transferKeeper: "FEIZHANG",
  authKeeper: "FEIZHANG",
  note: "根据 2026-08-01 截图导入，待补充真实银行信息",
  active: true,
}));

const importedAccountId = new Map(initialAccounts.map((account) => [account.name, account.id]));

const initialPayments: Payment[] = screenshotTransfers.map((item, index) => {
  const completed = item.date < "2026-08-01";
  return {
    id: index + 1,
    businessNo: `PAY-${item.date.replaceAll("-", "")}-${String(index + 1).padStart(4, "0")}`,
    type: item.internal ? "INTERNAL" : "EXTERNAL",
    paymentDate: item.date,
    accountId: importedAccountId.get(canonicalAccountName(item.source))!,
    transferInAccountId: item.internal ? importedAccountId.get(canonicalAccountName(item.target)) : undefined,
    amount: item.amount,
    purpose: item.purpose,
    note: "来源：2026-08-01 用户截图导入",
    createdBy: "FEIZHANG",
    payeeName: item.internal ? undefined : item.target,
    payeeBank: item.internal ? undefined : "待补充",
    payeeAccount: item.internal ? undefined : "待补充",
    status: completed ? "COMPLETED" : "WAITING_AUTHORIZATION",
    currentHandler: completed ? "—" : "FEIZHANG",
    createdAt: "2026-08-01 15:31",
    updatedAt: "2026-08-01 15:31",
    actualTransferDate: item.date,
    transferrer: "FEIZHANG",
    authorizationTime: completed ? `${item.date} 18:00` : undefined,
    authorizer: completed ? "FEIZHANG" : undefined,
    completedAt: completed ? `${item.date} 18:00` : undefined,
    receipts: [],
    logs: [
      { action: "导入历史转账", operator: "FEIZHANG", at: "2026-08-01 15:31", note: `${canonicalAccountName(item.source)} → ${canonicalAccountName(item.target)}` },
      ...(completed ? [{ action: "历史记录设置为完成", operator: "FEIZHANG", at: "2026-08-01 15:31", note: "2026-08-01 以前记录批量完成" }] : []),
    ],
  } satisfies Payment;
}).sort((left, right) => right.paymentDate.localeCompare(left.paymentDate) || right.id - left.id);

const statusMeta: Record<PaymentStatus, { label: string; short: string; description: string }> = {
  WAITING_TRANSFER: { label: "等待转账", short: "待转账", description: "等待转账人员处理" },
  WAITING_AUTHORIZATION: { label: "等待授权", short: "待授权", description: "等待授权人员确认" },
  WAITING_PDF: { label: "等待上传 PDF", short: "待回单", description: "等待上传银行回单" },
  COMPLETED: { label: "已完成", short: "已完成", description: "付款流程已完成" },
};

const statusOrder: PaymentStatus[] = ["WAITING_TRANSFER", "WAITING_AUTHORIZATION", "WAITING_PDF", "COMPLETED"];

const money = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", minimumFractionDigits: 2 });
const compactMoney = (value: number) => value >= 10000 ? `¥${(value / 10000).toLocaleString("zh-CN", { maximumFractionDigits: 1 })}万` : money.format(value);
const nowText = () => new Date().toLocaleString("zh-CN", { hour12: false }).replaceAll("/", "-");

function maskAccount(no: string) {
  const clean = no.replaceAll(" ", "");
  return `•••• ${clean.slice(-4)}`;
}

function initials(name: string) {
  return name.slice(-2);
}

export default function Home() {
  const [page, setPage] = useState<Page>("dashboard");
  const [payments, setPayments] = useState<Payment[]>(initialPayments);
  const [accounts, setAccounts] = useState<Account[]>(initialAccounts);
  const [currentUser, setCurrentUser] = useState(users[0]);
  const [activeStatus, setActiveStatus] = useState<PaymentStatus | "ALL">("ALL");
  const [typeFilter, setTypeFilter] = useState<PaymentType | "ALL">("ALL");
  const [accountFilter, setAccountFilter] = useState<number | "ALL">("ALL");
  const [search, setSearch] = useState("");
  const [payeeFilter, setPayeeFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedId, setSelectedId] = useState<number>(initialPayments[0].id);
  const [drawerMode, setDrawerMode] = useState<DrawerMode>("detail");
  const [action, setAction] = useState<ActionType>(null);
  const [toast, setToast] = useState("");
  const [mobileNav, setMobileNav] = useState(false);
  const [accountEditingId, setAccountEditingId] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const selected = payments.find((item) => item.id === selectedId) ?? payments[0];
  const accountMap = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);

  const counts = useMemo(() => Object.fromEntries(statusOrder.map((status) => [status, payments.filter((item) => item.status === status).length])) as Record<PaymentStatus, number>, [payments]);
  const totals = useMemo(() => Object.fromEntries(statusOrder.map((status) => [status, payments.filter((item) => item.status === status).reduce((sum, item) => sum + item.amount, 0)])) as Record<PaymentStatus, number>, [payments]);

  const filteredPayments = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const payee = payeeFilter.trim().toLowerCase();
    return payments.filter((item) => {
      const recipient = item.type === "EXTERNAL" ? item.payeeName ?? "" : accountMap.get(item.transferInAccountId ?? 0)?.name ?? "";
      const text = `${item.businessNo} ${item.purpose} ${recipient} ${accountMap.get(item.accountId)?.name ?? ""}`.toLowerCase();
      return (activeStatus === "ALL" || item.status === activeStatus)
        && (typeFilter === "ALL" || item.type === typeFilter)
        && (accountFilter === "ALL" || item.accountId === accountFilter)
        && (!keyword || text.includes(keyword))
        && (!payee || recipient.toLowerCase().includes(payee))
        && (!dateFrom || item.paymentDate >= dateFrom)
        && (!dateTo || item.paymentDate <= dateTo);
    });
  }, [payments, activeStatus, typeFilter, accountFilter, search, payeeFilter, dateFrom, dateTo, accountMap]);

  function notify(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }

  function navigate(next: Page, status: PaymentStatus | "ALL" = "ALL") {
    setPage(next);
    setActiveStatus(status);
    setDrawerMode("detail");
    setMobileNav(false);
  }

  function updatePayment(id: number, updater: (payment: Payment) => Payment) {
    setPayments((items) => items.map((item) => item.id === id ? updater(item) : item));
  }

  function handleActionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !action) return;
    const form = new FormData(event.currentTarget);
    const operator = String(form.get("operator") || currentUser);
    const date = String(form.get("date") || new Date().toISOString().slice(0, 10));
    const note = String(form.get("note") || "").trim();
    const timestamp = nowText();

    if ((action === "return" || action === "uncomplete") && !note) {
      notify("请填写原因后再提交");
      return;
    }

    if (action === "upload") {
      const file = fileRef.current?.files?.[0];
      if (!file || file.type !== "application/pdf") {
        notify("请选择一个 PDF 文件");
        return;
      }
      const receipt: Receipt = { id: Date.now(), filename: file.name, uploadedAt: timestamp, uploadedBy: operator, size: `${Math.max(1, Math.round(file.size / 1024))} KB`, url: URL.createObjectURL(file) };
      updatePayment(selected.id, (item) => ({ ...item, status: "COMPLETED", currentHandler: "—", completedAt: timestamp, updatedAt: timestamp, receipts: [...item.receipts, receipt], logs: [...item.logs, { action: "上传 PDF 并完成", operator, at: timestamp, note: note || "凭证完整" }] }));
      notify("PDF 回单已上传，付款已完成");
    } else if (action === "transfer") {
      updatePayment(selected.id, (item) => ({ ...item, status: "WAITING_AUTHORIZATION", currentHandler: accountMap.get(item.accountId)?.authKeeper ?? "待分配", actualTransferDate: date, transferrer: operator, updatedAt: timestamp, logs: [...item.logs, { action: "确认转账", operator, at: timestamp, note }] }));
      notify("已确认转账，进入等待授权");
    } else if (action === "authorize") {
      updatePayment(selected.id, (item) => item.type === "INTERNAL"
        ? { ...item, status: "COMPLETED", currentHandler: "—", authorizationTime: `${date} ${new Date().toTimeString().slice(0, 5)}`, authorizer: operator, completedAt: timestamp, updatedAt: timestamp, logs: [...item.logs, { action: "确认授权并完成内部转账", operator, at: timestamp, note }] }
        : { ...item, status: "WAITING_PDF", currentHandler: item.createdBy, authorizationTime: `${date} ${new Date().toTimeString().slice(0, 5)}`, authorizer: operator, updatedAt: timestamp, logs: [...item.logs, { action: "确认授权", operator, at: timestamp, note }] });
      notify(selected.type === "INTERNAL" ? "授权已确认，内部转账已完成" : "授权已确认，等待上传回单");
    } else if (action === "return") {
      const previous: Record<PaymentStatus, PaymentStatus> = { WAITING_TRANSFER: "WAITING_TRANSFER", WAITING_AUTHORIZATION: "WAITING_TRANSFER", WAITING_PDF: "WAITING_AUTHORIZATION", COMPLETED: selected.type === "INTERNAL" ? "WAITING_AUTHORIZATION" : "WAITING_PDF" };
      const next = previous[selected.status];
      updatePayment(selected.id, (item) => ({ ...item, status: next, currentHandler: next === "WAITING_TRANSFER" ? accountMap.get(item.accountId)?.transferKeeper ?? "待分配" : accountMap.get(item.accountId)?.authKeeper ?? "待分配", updatedAt: timestamp, logs: [...item.logs, { action: "退回上一阶段", operator, at: timestamp, note }] }));
      notify("记录已退回上一阶段");
    } else if (action === "uncomplete") {
      updatePayment(selected.id, (item) => ({ ...item, status: item.type === "INTERNAL" ? "WAITING_AUTHORIZATION" : "WAITING_PDF", currentHandler: item.type === "INTERNAL" ? accountMap.get(item.accountId)?.authKeeper ?? "待分配" : item.createdBy, completedAt: undefined, updatedAt: timestamp, logs: [...item.logs, { action: "取消完成状态", operator, at: timestamp, note }] }));
      notify("已取消完成，可继续更正资料");
    }
    setAction(null);
  }

  function handlePaymentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const type = String(form.get("type")) as PaymentType;
    const accountId = Number(form.get("accountId"));
    const transferInAccountId = Number(form.get("transferInAccountId")) || undefined;
    const amount = Number(form.get("amount"));
    if (!(amount > 0)) return notify("付款金额必须大于零");
    if (type === "INTERNAL" && accountId === transferInAccountId) return notify("转出账户和转入账户不能相同");
    const timestamp = nowText();
    const data = {
      type,
      paymentDate: String(form.get("paymentDate")),
      accountId,
      transferInAccountId: type === "INTERNAL" ? transferInAccountId : undefined,
      amount,
      purpose: String(form.get("purpose")),
      note: String(form.get("note") || ""),
      payeeName: type === "EXTERNAL" ? String(form.get("payeeName")) : undefined,
      payeeBank: type === "EXTERNAL" ? String(form.get("payeeBank")) : undefined,
      payeeAccount: type === "EXTERNAL" ? String(form.get("payeeAccount")) : undefined,
    };

    if (drawerMode === "edit-payment" && selected) {
      updatePayment(selected.id, (item) => ({ ...item, ...data, updatedAt: timestamp, logs: [...item.logs, { action: "修改付款信息", operator: currentUser, at: timestamp, note: "更新核心付款资料" }] }));
      notify("付款信息已保存");
    } else {
      const id = Math.max(...payments.map((item) => item.id), 0) + 1;
      const dateCode = String(form.get("paymentDate")).replaceAll("-", "");
      const newPayment: Payment = {
        id, businessNo: `PAY-${dateCode}-${String(id).padStart(4, "0")}`, ...data,
        createdBy: currentUser, status: "WAITING_TRANSFER", currentHandler: accountMap.get(accountId)?.transferKeeper ?? "待分配", createdAt: timestamp, updatedAt: timestamp, receipts: [],
        logs: [{ action: "创建并提交付款", operator: currentUser, at: timestamp, note: "手动录入" }],
      };
      setPayments((items) => [newPayment, ...items]);
      setSelectedId(id);
      notify("付款已创建，进入等待转账");
    }
    setDrawerMode("detail");
  }

  function handleAccountSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = {
      name: String(form.get("name")), bank: String(form.get("bank")), accountNo: String(form.get("accountNo")),
      transferKeeper: String(form.get("transferKeeper")), authKeeper: String(form.get("authKeeper")), note: String(form.get("note") || ""), active: true,
    };
    if (drawerMode === "edit-account" && accountEditingId) {
      setAccounts((items) => items.map((item) => item.id === accountEditingId ? { ...item, ...data, active: form.get("active") === "on" } : item));
      notify("账户信息已更新");
    } else {
      const id = Math.max(...accounts.map((item) => item.id), 0) + 1;
      setAccounts((items) => [...items, { id, ...data }]);
      notify("银行账户已新增");
    }
    setDrawerMode("detail");
    setAccountEditingId(null);
  }

  function deleteReceipt(receiptId: number) {
    if (!selected) return;
    if (selected.status === "COMPLETED" && selected.receipts.length <= 1) return notify("已完成记录必须保留至少一份回单");
    const receipt = selected.receipts.find((item) => item.id === receiptId);
    updatePayment(selected.id, (item) => ({ ...item, receipts: item.receipts.filter((file) => file.id !== receiptId), logs: [...item.logs, { action: "删除 PDF", operator: currentUser, at: nowText(), note: receipt?.filename }] }));
    notify("PDF 已删除，删除记录已保留");
  }

  function exportExcel() {
    const rows = filteredPayments.map((item) => ({
      "业务编号": item.businessNo,
      "付款类型": item.type === "EXTERNAL" ? "对外付款" : "内部转账",
      "付款日期": new Date(`${item.paymentDate}T00:00:00`),
      "付款账户": accountMap.get(item.accountId)?.name ?? "",
      "收款方或转入账户": item.type === "EXTERNAL" ? item.payeeName : accountMap.get(item.transferInAccountId ?? 0)?.name,
      "金额": item.amount,
      "付款用途": item.purpose,
      "当前状态": statusMeta[item.status].label,
      "录入人": item.createdBy,
      "转账人": item.transferrer ?? "",
      "授权人": item.authorizer ?? "",
      "创建时间": item.createdAt,
      "完成时间": item.completedAt ?? "",
      "PDF 文件名": item.receipts.map((file) => file.filename).join("；"),
    }));
    const sheet = XLSX.utils.json_to_sheet(rows, { cellDates: true });
    sheet["!cols"] = [20, 12, 12, 18, 26, 14, 28, 16, 10, 10, 10, 20, 20, 36].map((wch) => ({ wch }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "付款记录");
    XLSX.writeFile(workbook, `付款记录_${new Date().toISOString().slice(0, 10)}.xlsx`);
    notify(`已导出 ${rows.length} 条付款记录`);
  }

  const navItems = [
    { id: "dashboard" as Page, label: "首页工作台", icon: LayoutDashboard },
    { id: "payments" as Page, label: "付款管理", icon: CreditCard },
    { id: "accounts" as Page, label: "银行账户设置", icon: Landmark },
  ];

  return (
    <main className="app-shell">
      <aside className={`side-nav ${mobileNav ? "mobile-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><WalletCards size={21} /></div>
          <div><strong>款序</strong><span>共享付款台</span></div>
        </div>
        <nav>
          <span className="nav-caption">工作区</span>
          {navItems.map((item) => {
            const Icon = item.icon;
            return <button key={item.id} className={page === item.id ? "active" : ""} onClick={() => navigate(item.id)}><Icon size={19} /><span>{item.label}</span>{item.id === "payments" && <em>{counts.WAITING_TRANSFER + counts.WAITING_AUTHORIZATION + counts.WAITING_PDF}</em>}</button>;
          })}
        </nav>
        <div className="side-summary">
          <div className="side-summary-icon"><ShieldCheck size={18} /></div>
          <div><b>资料安全提示</b><span>请勿录入网银密码、U 盾密码或验证码</span></div>
        </div>
        <div className="side-user">
          <div className="avatar">{initials(currentUser)}</div>
          <div><b>{currentUser}</b><span>当前操作人</span></div>
          <ChevronDown size={16} />
        </div>
      </aside>

      {mobileNav && <button aria-label="关闭导航" className="nav-scrim" onClick={() => setMobileNav(false)} />}

      <section className="content-shell">
        <header className="top-bar">
          <button className="mobile-menu" aria-label="打开导航" onClick={() => setMobileNav(true)}><Menu size={22} /></button>
          <div className="breadcrumbs"><span>款序</span><ChevronRight size={14} /><b>{page === "dashboard" ? "首页工作台" : page === "payments" ? "付款管理" : "银行账户设置"}</b></div>
          <div className="top-actions">
            <button className="icon-button" aria-label="通知"><Bell size={19} /><i /></button>
            <label className="user-switch"><div className="avatar small">{initials(currentUser)}</div><select value={currentUser} onChange={(event) => setCurrentUser(event.target.value)}>{users.map((user) => <option key={user}>{user}</option>)}</select><ChevronDown size={14} /></label>
          </div>
        </header>

        {page === "dashboard" && (
          <Dashboard currentUser={currentUser} payments={payments} accounts={accounts} counts={counts} totals={totals} onNavigate={navigate} onSelect={(id) => { setSelectedId(id); navigate("payments"); }} onCreate={() => { setDrawerMode("new-payment"); setPage("payments"); }} />
        )}

        {page === "payments" && (
          <section className="page payments-page">
            <div className="page-heading">
              <div><span className="eyebrow">PAYMENT CENTER</span><h1>付款管理</h1><p>集中处理付款、授权与银行回单，确保每笔资金流转清晰可追溯。</p></div>
              <div className="heading-actions"><button className="button secondary" onClick={exportExcel}><Download size={17} />导出 Excel</button><button className="button primary" onClick={() => setDrawerMode("new-payment")}><Plus size={18} />新增付款</button></div>
            </div>

            <div className="status-tabs" role="tablist">
              <button className={activeStatus === "ALL" ? "active" : ""} onClick={() => setActiveStatus("ALL")}><span>全部</span><em>{payments.length}</em></button>
              {statusOrder.map((status) => <button key={status} className={`${activeStatus === status ? "active" : ""} ${status.toLowerCase()}`} onClick={() => setActiveStatus(status)}><span>{statusMeta[status].label}</span><em>{counts[status]}</em></button>)}
            </div>

            <div className="filter-bar">
              <div className="search-field"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索业务编号、用途或账户" /></div>
              <label className="select-field"><Filter size={16} /><select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as PaymentType | "ALL")}><option value="ALL">全部类型</option><option value="EXTERNAL">对外付款</option><option value="INTERNAL">内部转账</option></select><ChevronDown size={14} /></label>
              <label className="select-field"><Landmark size={16} /><select value={accountFilter} onChange={(event) => setAccountFilter(event.target.value === "ALL" ? "ALL" : Number(event.target.value))}><option value="ALL">全部账户</option>{accounts.filter((account) => account.active).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select><ChevronDown size={14} /></label>
              <div className="filter-field"><UserRound size={16} /><input value={payeeFilter} onChange={(event) => setPayeeFilter(event.target.value)} placeholder="收款方" /></div>
              <div className="date-range"><CalendarDays size={16} /><input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} aria-label="开始日期" /><span>—</span><input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} aria-label="结束日期" /></div>
              {(search || payeeFilter || dateFrom || dateTo || typeFilter !== "ALL" || accountFilter !== "ALL") && <button className="clear-filter" onClick={() => { setSearch(""); setPayeeFilter(""); setDateFrom(""); setDateTo(""); setTypeFilter("ALL"); setAccountFilter("ALL"); }}>清除</button>}
            </div>

            <div className={`payment-workspace ${drawerMode !== "detail" ? "form-open" : ""}`}>
              <div className="records-card">
                <div className="table-meta"><span>共 <b>{filteredPayments.length}</b> 笔记录</span><span>筛选金额 <b>{money.format(filteredPayments.reduce((sum, item) => sum + item.amount, 0))}</b></span></div>
                <div className="table-scroll">
                  <table>
                    <thead><tr><th>业务编号</th><th>付款信息</th><th>付款账户</th><th>收款方 / 转入账户</th><th className="amount-cell">金额</th><th>当前状态</th><th>处理人</th><th aria-label="更多" /></tr></thead>
                    <tbody>
                      {filteredPayments.map((item) => {
                        const recipient = item.type === "EXTERNAL" ? item.payeeName : accountMap.get(item.transferInAccountId ?? 0)?.name;
                        return <tr key={item.id} className={selectedId === item.id && drawerMode === "detail" ? "selected" : ""} onClick={() => { setSelectedId(item.id); setDrawerMode("detail"); }}>
                          <td><b className="business-no">{item.businessNo}</b><span className="subtext">创建于 {item.createdAt.slice(5)}</span></td>
                          <td><span className={`type-badge ${item.type.toLowerCase()}`}>{item.type === "EXTERNAL" ? "对外" : "内部"}</span><span className="date-text">{item.paymentDate}</span></td>
                          <td><b>{accountMap.get(item.accountId)?.name}</b><span className="subtext">{accountMap.get(item.accountId)?.bank.split(" · ")[0]}</span></td>
                          <td><b>{recipient}</b><span className="subtext truncate">{item.purpose}</span></td>
                          <td className="amount-cell"><b>{money.format(item.amount)}</b></td>
                          <td><span className={`status-pill ${item.status.toLowerCase()}`}><i />{statusMeta[item.status].short}</span></td>
                          <td><span className="handler"><span className="avatar tiny">{item.currentHandler === "—" ? <Check size={12} /> : initials(item.currentHandler)}</span>{item.currentHandler}</span></td>
                          <td><button className="row-menu" aria-label="更多操作"><MoreHorizontal size={18} /></button></td>
                        </tr>;
                      })}
                    </tbody>
                  </table>
                  {filteredPayments.length === 0 && <div className="empty-state"><Search size={28} /><b>没有找到匹配记录</b><span>试试调整筛选条件或关键词</span></div>}
                </div>
              </div>

              <aside className="detail-panel">
                {drawerMode === "detail" && selected && <PaymentDetail payment={selected} accounts={accounts} onClose={() => setSelectedId(0)} onEdit={() => setDrawerMode("edit-payment")} onAction={setAction} onDeleteReceipt={deleteReceipt} />}
                {(drawerMode === "new-payment" || drawerMode === "edit-payment") && <PaymentForm mode={drawerMode} payment={drawerMode === "edit-payment" ? selected : undefined} accounts={accounts} onSubmit={handlePaymentSubmit} onClose={() => setDrawerMode("detail")} />}
              </aside>
            </div>
          </section>
        )}

        {page === "accounts" && (
          <AccountsPage accounts={accounts} payments={payments} onCreate={() => { setAccountEditingId(null); setDrawerMode("new-account"); }} onEdit={(id) => { setAccountEditingId(id); setDrawerMode("edit-account"); }} onToggle={(id) => { setAccounts((items) => items.map((item) => item.id === id ? { ...item, active: !item.active } : item)); notify("账户状态已更新"); }} drawerMode={drawerMode} editingId={accountEditingId} onSubmit={handleAccountSubmit} onClose={() => setDrawerMode("detail")} />
        )}
      </section>

      {action && selected && <ActionDialog action={action} payment={selected} currentUser={currentUser} onClose={() => setAction(null)} onSubmit={handleActionSubmit} fileRef={fileRef} />}
      {toast && <div className="toast"><CheckCircle2 size={18} />{toast}</div>}
    </main>
  );
}

function Dashboard({ currentUser, payments, accounts, counts, totals, onNavigate, onSelect, onCreate }: { currentUser: string; payments: Payment[]; accounts: Account[]; counts: Record<PaymentStatus, number>; totals: Record<PaymentStatus, number>; onNavigate: (page: Page, status?: PaymentStatus | "ALL") => void; onSelect: (id: number) => void; onCreate: () => void }) {
  const accountMap = new Map(accounts.map((account) => [account.id, account]));
  const openCount = counts.WAITING_TRANSFER + counts.WAITING_AUTHORIZATION + counts.WAITING_PDF;
  const openAmount = totals.WAITING_TRANSFER + totals.WAITING_AUTHORIZATION + totals.WAITING_PDF;
  const attentionItems = payments.filter((item) => item.status !== "COMPLETED").slice(0, 8);
  const activityItems = payments
    .flatMap((payment) => payment.logs.map((log) => ({ ...log, payment })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 10);
  const recentDates = Array.from(new Set(payments.map((payment) => payment.paymentDate))).sort().slice(-7);
  const trendItems = recentDates.map((paymentDate) => ({
    paymentDate,
    amount: payments.filter((payment) => payment.paymentDate === paymentDate).reduce((sum, payment) => sum + payment.amount, 0),
  }));
  const trendMax = Math.max(...trendItems.map((item) => item.amount), 1);
  const chartColors: Record<PaymentStatus, string> = {
    WAITING_TRANSFER: "#d79a24",
    WAITING_AUTHORIZATION: "#7656ad",
    WAITING_PDF: "#4b91b7",
    COMPLETED: "#3d9a75",
  };
  const statusGradient = statusOrder.reduce((accumulator, status) => {
    if (counts[status] <= 0) return accumulator;
    const nextCursor = accumulator.cursor + (counts[status] / Math.max(payments.length, 1)) * 100;
    return {
      cursor: nextCursor,
      parts: [...accumulator.parts, `${chartColors[status]} ${accumulator.cursor}% ${nextCursor}%`],
    };
  }, { cursor: 0, parts: [] as string[] }).parts.join(", ");
  return <section className="page dashboard-page">
    <div className="dashboard-hero">
      <div><span className="eyebrow">SATURDAY · 01 AUGUST</span><h1>你好，{currentUser}</h1><p>目前有 <b>{openCount} 笔</b>付款正在处理中，待处理金额共 <b>{money.format(openAmount)}</b>。</p></div>
      <button className="button primary" onClick={onCreate}><Plus size={18} />新增付款</button>
    </div>

    <div className="metric-grid">
      {statusOrder.map((status, index) => {
        const icons = [ArrowUpRight, ShieldCheck, FileText, BadgeCheck];
        const Icon = icons[index];
        return <button className={`metric-card metric-${index + 1}`} key={status} onClick={() => onNavigate("payments", status)}>
          <div className="metric-top"><span className="metric-icon"><Icon size={20} /></span><span className="metric-link">查看记录<ChevronRight size={15} /></span></div>
          <span className="metric-label">{statusMeta[status].label}</span>
          <strong>{counts[status]}</strong><em>笔</em>
          {status === "COMPLETED"
            ? <div className="metric-amount completed-summary"><span>流程已归档</span><BadgeCheck size={17} /></div>
            : <div className="metric-amount"><span>金额</span><b>{compactMoney(totals[status])}</b></div>}
        </button>;
      })}
    </div>

    <div className="dashboard-insights">
      <div className="chart-card trend-card">
        <div className="chart-heading"><div><span className="chart-kicker">PAYMENT TREND</span><h2>近期付款金额</h2><p>按最近 7 个付款日汇总</p></div><b>{compactMoney(trendItems.reduce((sum, item) => sum + item.amount, 0))}</b></div>
        <div className="bar-chart" role="img" aria-label="最近七个付款日金额柱状图">
          {trendItems.map((item) => <div className="bar-column" key={item.paymentDate}>
            <span className="bar-value">{compactMoney(item.amount)}</span>
            <span className="bar-track"><i style={{ height: `${Math.max(8, (item.amount / trendMax) * 100)}%` }} /></span>
            <time>{item.paymentDate.slice(5).replace("-", "/")}</time>
          </div>)}
        </div>
      </div>
      <div className="chart-card status-chart-card">
        <div className="chart-heading"><div><span className="chart-kicker">STATUS MIX</span><h2>付款状态分布</h2><p>共 {payments.length} 笔记录</p></div></div>
        <div className="status-chart-body">
          <div className="donut-chart" style={{ background: statusGradient ? `conic-gradient(${statusGradient})` : "#ece8ef" }}><span><b>{openCount}</b><em>处理中</em></span></div>
          <div className="chart-legend">
            {statusOrder.map((status) => <button key={status} onClick={() => onNavigate("payments", status)}><i style={{ background: chartColors[status] }} /><span>{statusMeta[status].label}</span><b>{counts[status]}</b></button>)}
          </div>
        </div>
      </div>
    </div>

    <div className="dashboard-columns">
      <div className="dashboard-card attention-card">
        <div className="card-header"><div><h2>需要你的关注</h2><p>按最接近付款日期排序</p></div><button onClick={() => onNavigate("payments")}>查看全部<ArrowRight size={15} /></button></div>
        <div className="attention-list">
          {attentionItems.map((item) => {
            const recipient = item.type === "EXTERNAL" ? item.payeeName : accountMap.get(item.transferInAccountId ?? 0)?.name;
            return <button key={item.id} onClick={() => onSelect(item.id)}>
              <span className={`attention-status ${item.status.toLowerCase()}`}>{item.status === "WAITING_TRANSFER" ? <ArrowUpRight size={17} /> : item.status === "WAITING_AUTHORIZATION" ? <ShieldCheck size={17} /> : <FileText size={17} />}</span>
              <span className="attention-main"><b>{recipient}</b><em>{item.businessNo} · {item.purpose}</em></span>
              <span className="attention-date"><b>{item.paymentDate.slice(5).replace("-", "月")}日</b><em>付款日期</em></span>
              <strong>{money.format(item.amount)}</strong><ChevronRight size={17} />
            </button>;
          })}
          {attentionItems.length < 8 && <div className="attention-clear"><span><CheckCircle2 size={22} /></span><div><b>其余记录均已完成</b><em>当前只有 {attentionItems.length} 笔付款需要继续处理</em></div></div>}
        </div>
      </div>

      <div className="dashboard-card activity-card">
        <div className="card-header"><div><h2>最近动态</h2><p>团队最新操作记录</p></div><span className="live-dot"><i />实时</span></div>
        <div className="activity-list">
          {activityItems.map((item, index) => <button key={`${item.payment.id}-${index}`} onClick={() => onSelect(item.payment.id)}>
            <span className="avatar activity-avatar">{initials(item.operator)}</span>
            <span><b>{item.operator}</b> {item.action}<em>{item.payment.businessNo}</em></span>
            <time>{item.at.slice(5)}</time>
          </button>)}
        </div>
      </div>
    </div>

    <div className="quick-strip">
      <div><span className="quick-icon"><Building2 size={19} /></span><span><b>{accounts.filter((account) => account.active).length} 个账户正常启用</b><em>最近检查：今天 09:00</em></span></div>
      <div><span className="quick-icon violet"><Users size={19} /></span><span><b>3 位协作成员</b><em>所有操作均已记录</em></span></div>
      <button onClick={() => onNavigate("accounts")}>管理银行账户<ChevronRight size={16} /></button>
    </div>
  </section>;
}

function PaymentDetail({ payment, accounts, onClose, onEdit, onAction, onDeleteReceipt }: { payment: Payment; accounts: Account[]; onClose: () => void; onEdit: () => void; onAction: (action: ActionType) => void; onDeleteReceipt: (id: number) => void }) {
  const accountMap = new Map(accounts.map((account) => [account.id, account]));
  const progressStatuses: PaymentStatus[] = payment.type === "INTERNAL" ? ["WAITING_TRANSFER", "WAITING_AUTHORIZATION", "COMPLETED"] : statusOrder;
  const stepIndex = Math.max(0, progressStatuses.indexOf(payment.status));
  const recipient = payment.type === "EXTERNAL" ? payment.payeeName : accountMap.get(payment.transferInAccountId ?? 0)?.name;
  return <>
    <div className="panel-header">
      <div><span className={`status-pill ${payment.status.toLowerCase()}`}><i />{statusMeta[payment.status].label}</span><h2>{payment.businessNo}</h2><p>创建于 {payment.createdAt}</p></div>
      <button className="icon-button panel-close" aria-label="关闭预览" onClick={onClose}><X size={19} /></button>
    </div>
    <div className="panel-scroll">
      <section className="progress-section">
        <div className="section-label"><span>处理进度</span><em>{stepIndex + 1} / {progressStatuses.length}</em></div>
        <div className="stepper">
          {progressStatuses.map((status, index) => <div key={status} className={`${index < stepIndex || payment.status === "COMPLETED" ? "done" : ""} ${index === stepIndex && payment.status !== "COMPLETED" ? "current" : ""}`}><span>{index < stepIndex || payment.status === "COMPLETED" ? <Check size={13} /> : index + 1}</span><em>{statusMeta[status].short}</em></div>)}
        </div>
        {payment.status !== "COMPLETED" && <div className="current-task"><Clock3 size={17} /><span><b>{statusMeta[payment.status].description}</b><em>当前处理人：{payment.currentHandler}</em></span></div>}
      </section>

      <section className="detail-section">
        <div className="section-title"><h3>付款信息</h3>{payment.status !== "COMPLETED" && <button onClick={onEdit}><Pencil size={15} />编辑</button>}</div>
        <div className="amount-hero"><span>付款金额</span><strong>{money.format(payment.amount)}</strong><em>{payment.type === "EXTERNAL" ? "对外付款" : "账户间内部转账"}</em></div>
        <dl className="detail-grid">
          <div><dt>付款日期</dt><dd>{payment.paymentDate}</dd></div><div><dt>录入人</dt><dd>{payment.createdBy}</dd></div>
          <div className="full"><dt>付款账户</dt><dd>{accountMap.get(payment.accountId)?.name}<small>{accountMap.get(payment.accountId)?.bank} · {maskAccount(accountMap.get(payment.accountId)?.accountNo ?? "")}</small></dd></div>
          <div className="full"><dt>{payment.type === "EXTERNAL" ? "收款方" : "转入账户"}</dt><dd>{recipient}<small>{payment.type === "EXTERNAL" ? `${payment.payeeBank} · ${maskAccount(payment.payeeAccount ?? "")}` : `${accountMap.get(payment.transferInAccountId ?? 0)?.bank} · ${maskAccount(accountMap.get(payment.transferInAccountId ?? 0)?.accountNo ?? "")}`}</small></dd></div>
          <div className="full"><dt>付款用途</dt><dd>{payment.purpose}</dd></div>
          {payment.note && <div className="full"><dt>备注</dt><dd>{payment.note}</dd></div>}
        </dl>
      </section>

      {payment.type === "INTERNAL" ? <section className="detail-section">
        <div className="section-title"><h3>银行回单</h3><span className="file-count">无需上传</span></div>
        <div className="empty-file"><ShieldCheck size={21} /><span><b>内部转账无需 PDF 回单</b><em>授权确认后系统将直接完成本笔转账</em></span></div>
      </section> : <section className="detail-section">
        <div className="section-title"><h3>银行回单</h3><span className="file-count">{payment.receipts.length} 个文件</span></div>
        {payment.receipts.length > 0 ? <div className="file-list">{payment.receipts.map((file) => <div key={file.id} className="file-item"><span className="pdf-icon">PDF</span><span><b>{file.filename}</b><em>{file.size} · {file.uploadedBy} 上传于 {file.uploadedAt}</em></span>{file.url && <a href={file.url} target="_blank" rel="noreferrer" aria-label="预览"><Eye size={16} /></a>}<button aria-label="下载"><Download size={16} /></button><button aria-label="删除" onClick={() => onDeleteReceipt(file.id)}><Trash2 size={16} /></button></div>)}</div> : <div className="empty-file"><Paperclip size={21} /><span><b>{payment.status === "COMPLETED" ? "历史记录未附 PDF" : "尚未上传银行回单"}</b><em>{payment.status === "WAITING_PDF" ? "请上传 PDF 并确认凭证完整" : payment.status === "COMPLETED" ? "该记录已按批量规则设置为完成" : "进入回单阶段后可上传文件"}</em></span></div>}
      </section>}

      <section className="detail-section log-section">
        <div className="section-title"><h3>操作记录</h3><span className="file-count">{payment.logs.length} 条</span></div>
        <div className="timeline">{[...payment.logs].reverse().map((log, index) => <div key={`${log.at}-${index}`}><span className="timeline-dot"><Check size={11} /></span><span><b>{log.action}</b><em>{log.operator} · {log.at}</em>{log.note && <small>{log.note}</small>}</span></div>)}</div>
      </section>
    </div>
    <div className="panel-actions">
      {payment.status === "WAITING_TRANSFER" && <button className="button primary grow" onClick={() => onAction("transfer")}><ArrowUpRight size={18} />确认转账</button>}
      {payment.status === "WAITING_AUTHORIZATION" && <button className="button primary grow" onClick={() => onAction("authorize")}><ShieldCheck size={18} />{payment.type === "INTERNAL" ? "确认授权并完成" : "确认授权"}</button>}
      {payment.type === "EXTERNAL" && payment.status === "WAITING_PDF" && <button className="button primary grow" onClick={() => onAction("upload")}><Upload size={18} />上传 PDF 并完成</button>}
      {payment.status === "COMPLETED" ? <button className="button secondary grow" onClick={() => onAction("uncomplete")}><RotateCcw size={17} />取消完成</button> : payment.status !== "WAITING_TRANSFER" && <button className="button secondary" onClick={() => onAction("return")}><ArrowLeft size={17} />退回</button>}
    </div>
  </>;
}

function PaymentForm({ mode, payment, accounts, onSubmit, onClose }: { mode: DrawerMode; payment?: Payment; accounts: Account[]; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onClose: () => void }) {
  const [type, setType] = useState<PaymentType>(payment?.type ?? "EXTERNAL");
  const activeAccounts = accounts.filter((account) => account.active || account.id === payment?.accountId);
  return <form className="drawer-form" onSubmit={onSubmit}>
    <div className="panel-header form-header"><div><span className="eyebrow">{mode === "edit-payment" ? "EDIT PAYMENT" : "NEW PAYMENT"}</span><h2>{mode === "edit-payment" ? "编辑付款" : "新增付款"}</h2><p>{mode === "edit-payment" ? payment?.businessNo : "提交后将进入等待转账"}</p></div><button type="button" className="icon-button panel-close" onClick={onClose}><X size={19} /></button></div>
    <div className="panel-scroll form-scroll">
      <div className="form-section"><h3>付款类型</h3><div className="segmented"><label className={type === "EXTERNAL" ? "active" : ""}><input type="radio" name="type" value="EXTERNAL" checked={type === "EXTERNAL"} onChange={() => setType("EXTERNAL")} /><Building2 size={18} /><span><b>对外付款</b><em>支付给外部收款方</em></span></label><label className={type === "INTERNAL" ? "active" : ""}><input type="radio" name="type" value="INTERNAL" checked={type === "INTERNAL"} onChange={() => setType("INTERNAL")} /><ArrowRight size={18} /><span><b>内部转账</b><em>账户之间资金划转</em></span></label></div></div>
      <div className="form-section"><h3>通用信息</h3><div className="form-grid">
        <label><span>付款日期 <i>*</i></span><div className="input-wrap"><CalendarDays size={17} /><input required name="paymentDate" type="date" defaultValue={payment?.paymentDate ?? "2026-08-01"} /></div></label>
        <label><span>付款金额 <i>*</i></span><div className="input-wrap"><CircleDollarSign size={17} /><input required name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" defaultValue={payment?.amount} /></div></label>
        <label className="full"><span>{type === "INTERNAL" ? "转出账户" : "付款账户"} <i>*</i></span><div className="input-wrap"><Landmark size={17} /><select required name="accountId" defaultValue={payment?.accountId ?? ""}><option value="" disabled>选择银行账户</option>{activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {maskAccount(account.accountNo)}</option>)}</select><ChevronDown size={15} /></div></label>
        <label className="full"><span>付款用途 <i>*</i></span><div className="input-wrap align-start"><FileText size={17} /><textarea required name="purpose" rows={2} placeholder="简要说明这笔付款的业务用途" defaultValue={payment?.purpose} /></div></label>
      </div></div>
      {type === "EXTERNAL" ? <div className="form-section"><h3>收款方信息</h3><div className="form-grid">
        <label className="full"><span>收款方名称 <i>*</i></span><div className="input-wrap"><Building2 size={17} /><input required name="payeeName" placeholder="请输入完整企业或个人名称" defaultValue={payment?.payeeName} /></div></label>
        <label className="full"><span>收款银行 <i>*</i></span><div className="input-wrap"><Landmark size={17} /><input required name="payeeBank" placeholder="银行及开户支行" defaultValue={payment?.payeeBank} /></div></label>
        <label className="full"><span>收款账号 <i>*</i></span><div className="input-wrap"><CreditCard size={17} /><input required name="payeeAccount" placeholder="请输入银行账号" defaultValue={payment?.payeeAccount} /></div></label>
      </div></div> : <div className="form-section"><h3>转入账户</h3><label><span>转入账户 <i>*</i></span><div className="input-wrap"><Landmark size={17} /><select required name="transferInAccountId" defaultValue={payment?.transferInAccountId ?? ""}><option value="" disabled>选择转入账户</option>{activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {maskAccount(account.accountNo)}</option>)}</select><ChevronDown size={15} /></div></label></div>}
      <div className="form-section"><label><span>备注</span><div className="input-wrap align-start"><Pencil size={17} /><textarea name="note" rows={3} placeholder="选填，可补充付款要求或注意事项" defaultValue={payment?.note} /></div></label></div>
      <div className="security-note"><ShieldCheck size={18} /><span><b>信息安全</b><em>请勿填写网银密码、U 盾密码或短信验证码。</em></span></div>
    </div>
    <div className="panel-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className="button primary grow"><CheckCircle2 size={18} />{mode === "edit-payment" ? "保存修改" : "提交付款"}</button></div>
  </form>;
}

function AccountsPage({ accounts, payments, onCreate, onEdit, onToggle, drawerMode, editingId, onSubmit, onClose }: { accounts: Account[]; payments: Payment[]; onCreate: () => void; onEdit: (id: number) => void; onToggle: (id: number) => void; drawerMode: DrawerMode; editingId: number | null; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onClose: () => void }) {
  const editing = accounts.find((account) => account.id === editingId);
  return <section className="page accounts-page">
    <div className="page-heading"><div><span className="eyebrow">BANK ACCOUNTS</span><h1>银行账户设置</h1><p>维护付款账户及 U 盾保管信息，平台不会保存任何密码或验证码。</p></div><button className="button primary" onClick={onCreate}><Plus size={18} />新增账户</button></div>
    <div className="account-summary">
      <div><span className="summary-icon green"><BadgeCheck size={20} /></span><span><b>{accounts.filter((account) => account.active).length}</b><em>正常启用</em></span></div>
      <div><span className="summary-icon violet"><Landmark size={20} /></span><span><b>{new Set(accounts.map((account) => account.bank.split(" · ")[0])).size}</b><em>合作银行</em></span></div>
      <div><span className="summary-icon amber"><ShieldCheck size={20} /></span><span><b>{new Set(accounts.flatMap((account) => [account.transferKeeper, account.authKeeper])).size}</b><em>U 盾保管人</em></span></div>
    </div>
    <div className={`accounts-workspace ${drawerMode === "new-account" || drawerMode === "edit-account" ? "form-open" : ""}`}>
      <div className="account-card-list">
        <div className="account-table-head"><span>账户信息</span><span>转账盾保管人</span><span>授权盾保管人</span><span>使用记录</span><span>状态</span><span /></div>
        {accounts.map((account) => <div className={`account-row ${!account.active ? "inactive" : ""}`} key={account.id}>
          <div className="account-identity"><span className="bank-logo">{account.bank.slice(0, 1)}</span><span><b>{account.name}</b><em>{account.bank}</em><small>{maskAccount(account.accountNo)}</small></span></div>
          <span className="person-chip"><span className="avatar tiny">{initials(account.transferKeeper)}</span>{account.transferKeeper}</span>
          <span className="person-chip"><span className="avatar tiny violet-avatar">{initials(account.authKeeper)}</span>{account.authKeeper}</span>
          <span><b>{payments.filter((payment) => payment.accountId === account.id || payment.transferInAccountId === account.id).length} 笔</b><em className="cell-note">历史付款</em></span>
          <span className={`account-state ${account.active ? "on" : "off"}`}><i />{account.active ? "已启用" : "已停用"}</span>
          <div className="account-actions"><button onClick={() => onEdit(account.id)}><Pencil size={16} />编辑</button><button onClick={() => onToggle(account.id)}>{account.active ? "停用" : "启用"}</button></div>
        </div>)}
        <div className="account-footnote"><ShieldCheck size={17} /><span>账户被付款记录使用后不能删除，可通过“停用”保留历史关联。</span></div>
      </div>
      {(drawerMode === "new-account" || drawerMode === "edit-account") && <aside className="detail-panel account-drawer"><AccountForm account={editing} mode={drawerMode} onSubmit={onSubmit} onClose={onClose} /></aside>}
    </div>
  </section>;
}

function AccountForm({ account, mode, onSubmit, onClose }: { account?: Account; mode: DrawerMode; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onClose: () => void }) {
  return <form className="drawer-form" onSubmit={onSubmit}>
    <div className="panel-header form-header"><div><span className="eyebrow">ACCOUNT PROFILE</span><h2>{mode === "edit-account" ? "编辑银行账户" : "新增银行账户"}</h2><p>仅保存账户识别与保管人信息</p></div><button type="button" className="icon-button panel-close" onClick={onClose}><X size={19} /></button></div>
    <div className="panel-scroll form-scroll">
      <div className="form-section"><h3>基本信息</h3><div className="form-grid">
        <label className="full"><span>账户名称 <i>*</i></span><div className="input-wrap"><WalletCards size={17} /><input required name="name" defaultValue={account?.name} placeholder="例如：运营主账户" /></div></label>
        <label className="full"><span>银行名称 <i>*</i></span><div className="input-wrap"><Landmark size={17} /><input required name="bank" defaultValue={account?.bank} placeholder="银行名称及开户支行" /></div></label>
        <label className="full"><span>银行账号 <i>*</i></span><div className="input-wrap"><CreditCard size={17} /><input required name="accountNo" defaultValue={account?.accountNo} placeholder="请输入银行账号" /></div></label>
      </div></div>
      <div className="form-section"><h3>U 盾保管</h3><div className="form-grid">
        <label><span>转账盾保管人 <i>*</i></span><div className="input-wrap"><UserRound size={17} /><select required name="transferKeeper" defaultValue={account?.transferKeeper ?? ""}><option value="" disabled>选择成员</option>{users.map((user) => <option key={user}>{user}</option>)}</select><ChevronDown size={15} /></div></label>
        <label><span>授权盾保管人 <i>*</i></span><div className="input-wrap"><ShieldCheck size={17} /><select required name="authKeeper" defaultValue={account?.authKeeper ?? ""}><option value="" disabled>选择成员</option>{users.map((user) => <option key={user}>{user}</option>)}</select><ChevronDown size={15} /></div></label>
      </div></div>
      <div className="form-section"><label><span>备注</span><div className="input-wrap align-start"><Pencil size={17} /><textarea name="note" rows={3} defaultValue={account?.note} placeholder="账户用途或其他说明" /></div></label></div>
      {mode === "edit-account" && <label className="switch-row"><span><b>启用账户</b><em>停用后不可用于新付款，历史记录不受影响</em></span><input type="checkbox" name="active" defaultChecked={account?.active} /></label>}
      <div className="security-note"><ShieldCheck size={18} /><span><b>切勿录入敏感凭证</b><em>系统不需要网银密码、U 盾密码或验证码。</em></span></div>
    </div>
    <div className="panel-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className="button primary grow"><CheckCircle2 size={18} />保存账户</button></div>
  </form>;
}

function ActionDialog({ action, payment, currentUser, onClose, onSubmit, fileRef }: { action: Exclude<ActionType, null>; payment: Payment; currentUser: string; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; fileRef: React.RefObject<HTMLInputElement | null> }) {
  const config = {
    transfer: { icon: ArrowUpRight, title: "确认已完成转账", description: "记录实际转账信息后，付款将进入等待授权。", submit: "确认转账", danger: false },
    authorize: { icon: ShieldCheck, title: "确认银行授权", description: payment.type === "INTERNAL" ? "内部转账确认授权后将直接完成，无需上传 PDF 回单。" : "确认授权完成后，付款将进入等待上传 PDF。", submit: payment.type === "INTERNAL" ? "确认授权并完成" : "确认授权", danger: false },
    upload: { icon: Upload, title: "上传银行 PDF 回单", description: "至少上传一份 PDF，确认凭证完整后完成付款。", submit: "上传并完成", danger: false },
    return: { icon: ArrowLeft, title: "退回上一处理阶段", description: "请说明退回原因，操作会被记录在付款日志中。", submit: "确认退回", danger: true },
    uncomplete: { icon: RotateCcw, title: "取消完成状态", description: payment.type === "INTERNAL" ? "内部转账将回到等待授权，可继续更正相关资料。" : "记录将回到等待上传 PDF，可继续更正相关资料。", submit: "取消完成", danger: true },
  }[action];
  const Icon = config.icon;
  return <div className="dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="action-dialog" onSubmit={onSubmit}>
      <button type="button" className="icon-button dialog-close" onClick={onClose}><X size={19} /></button>
      <span className={`dialog-icon ${config.danger ? "danger" : ""}`}><Icon size={23} /></span>
      <h2>{config.title}</h2><p>{config.description}</p>
      <div className="dialog-payment"><span>{payment.businessNo}</span><b>{money.format(payment.amount)}</b></div>
      {action === "upload" ? <label className="upload-box"><input ref={fileRef} type="file" accept="application/pdf,.pdf" required /><Upload size={24} /><span><b>选择 PDF 文件</b><em>仅支持 PDF 格式，可上传多份回单</em></span></label> : <div className="dialog-fields">
        <label><span>{action === "authorize" ? "授权人" : action === "transfer" ? "实际操作人" : "操作人"}</span><select name="operator" defaultValue={currentUser}>{users.map((user) => <option key={user}>{user}</option>)}</select></label>
        {(action === "transfer" || action === "authorize") && <label><span>{action === "transfer" ? "实际转账日期" : "授权日期"}</span><input name="date" type="date" required defaultValue="2026-08-01" /></label>}
      </div>}
      {action === "upload" && <input type="hidden" name="operator" value={currentUser} />}
      <label className="dialog-note"><span>{action === "return" || action === "uncomplete" ? "原因（必填）" : "处理备注（选填）"}</span><textarea name="note" required={action === "return" || action === "uncomplete"} rows={3} placeholder={action === "return" || action === "uncomplete" ? "请填写具体原因" : "补充本次处理说明"} /></label>
      <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className={`button ${config.danger ? "danger-button" : "primary"}`}>{config.submit}</button></div>
    </form>
  </div>;
}
