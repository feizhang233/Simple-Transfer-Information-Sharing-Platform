"use client";

import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Bell,
  Building2,
  CalendarDays,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  CopyPlus,
  CreditCard,
  Download,
  Eye,
  FileText,
  Filter,
  History,
  Landmark,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserRound,
  Users,
  WalletCards,
  X,
} from "lucide-react";
import { FormEvent, ReactNode, RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Page = "dashboard" | "payments" | "archives" | "balances" | "accounts";
type ArchivePeriodType = "MONTH" | "QUARTER" | "YEAR" | "CUSTOM";
type ArchiveSource = "AUTO" | "MANUAL";
type PaymentType = "EXTERNAL" | "INTERNAL";
type PaymentStatus =
  | "DRAFT"
  | "WAITING_TRANSFER"
  | "WAITING_AUTHORIZATION"
  | "WAITING_PDF"
  | "COMPLETED";
type StatusFilter = PaymentStatus | "PENDING" | "ALL";
type DrawerMode = "detail" | "new-payment" | "edit-payment" | "new-account" | "edit-account";
type SourceAccountSelection = number | "PENDING" | "";
type ActionType = "submit" | "transfer" | "authorize" | "upload" | "complete" | "return" | "uncomplete" | null;
type UserRole = "DRAFTER" | "ORDER_CREATOR" | "REVIEWER" | "ADMIN";
type PendingNav =
  | { type: "select"; id: number }
  | { type: "close" }
  | { type: "new-payment" }
  | { type: "edit-payment" }
  | { type: "repeat-payment"; id: number };
type NotificationItem = {
  id: string;
  paymentId: number;
  status: PaymentStatus;
  title: string;
  description: string;
  meta: string;
  isMine: boolean;
  unread: boolean;
};
type PendingReceiptDelete = { paymentId: number; receiptId: number; filename: string };

type AppUser = {
  id: number;
  username: string;
  name: string;
  role: UserRole;
  active: boolean;
  must_change_password: boolean;
};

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

type AccountBalanceSnapshot = {
  id: number;
  accountId: number;
  snapshotDate: string;
  balance: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
};

type AccountBalanceDateSummary = {
  snapshotDate: string;
  recordedCount: number;
  totalBalance: number;
  updatedAt: string;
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

type ArchivePayerRow = {
  payer: string;
  count: number;
  amount: number;
  external_count: number;
  external_amount: number;
  internal_count: number;
  internal_amount: number;
};

type ArchiveTypeRow = {
  payment_type: PaymentType;
  label: string;
  count: number;
  amount: number;
  payer_count: number;
};

type PaymentArchive = {
  id: number;
  period_type: ArchivePeriodType;
  period_key: string;
  period_label: string;
  date_from: string;
  date_to: string;
  source: ArchiveSource;
  created_by: string;
  payment_count: number;
  total_amount: number;
  record_filename: string;
  record_size_bytes: number;
  report_filename: string;
  report_size_bytes: number;
  payer_summary: ArchivePayerRow[];
  type_summary: ArchiveTypeRow[];
  created_at: string;
  updated_at: string;
};

type Payment = {
  id: number;
  businessNo: string;
  type: PaymentType;
  paymentDate: string;
  accountId?: number;
  sourceAccountName: string;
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

const statusMeta: Record<PaymentStatus, { label: string; short: string; description: string }> = {
  DRAFT: { label: "草稿", short: "草稿", description: "等待订单创建人处理" },
  WAITING_TRANSFER: { label: "等待转账", short: "待转账", description: "等待转账人员处理" },
  WAITING_AUTHORIZATION: { label: "等待授权", short: "待授权", description: "等待授权人员确认" },
  WAITING_PDF: { label: "回单处理", short: "待回单", description: "可上传或跳过银行回单" },
  COMPLETED: { label: "已完成", short: "已完成", description: "付款流程已完成" },
};

const statusOrder: PaymentStatus[] = ["DRAFT", "WAITING_TRANSFER", "WAITING_AUTHORIZATION", "WAITING_PDF", "COMPLETED"];
const openStatusOrder: PaymentStatus[] = statusOrder.filter((status) => status !== "COMPLETED");
const roleMeta: Record<UserRole, string> = { DRAFTER: "草稿负责人", ORDER_CREATOR: "订单创建人", REVIEWER: "审核人", ADMIN: "管理员" };
const apiBase = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8001/api").replace(/\/$/, "");

/** 管理员拥有全部角色权限。 */
function hasRole(role: UserRole, ...roles: UserRole[]) {
  return role === "ADMIN" || roles.includes(role);
}

/** 已登录且完成初始密码修改的用户具备付款编辑权限（与后端 ReadyUser 一致）。 */
function canEditPayments(user: AppUser | null) {
  return Boolean(user && !user.must_change_password);
}

/** FEIZHANG 账号：用户名 feizhang 或显示名 FEIZHANG。 */
function isFeizhangUser(user: AppUser | null) {
  if (!user) return false;
  return user.username.trim().toLowerCase() === "feizhang" || user.name.trim().toUpperCase() === "FEIZHANG";
}

/** 未完成：所有就绪用户可编辑；已完成：仅 FEIZHANG 可编辑。 */
function canEditPaymentRecord(user: AppUser | null, payment: Payment | undefined | null) {
  if (!canEditPayments(user) || !payment) return false;
  if (payment.status !== "COMPLETED") return true;
  return isFeizhangUser(user);
}

/** 确认转账：管理员、订单创建人角色（大博），或该付款账户的转账盾保管人。 */
function canConfirmTransfer(user: AppUser | null, payment: Payment | undefined | null, accounts: Account[]) {
  if (!canEditPayments(user) || !payment) return false;
  if (user!.role === "ADMIN" || user!.role === "ORDER_CREATOR") return true;
  const source = accounts.find((account) => account.id === payment.accountId);
  return Boolean(source && source.transferKeeper === user!.name);
}

/** 多关键词模糊匹配：空串视为不过滤；空格分隔的每个词都需命中。 */
function fuzzyMatch(haystack: string, query: string) {
  const normalized = haystack.toLowerCase();
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  return tokens.every((token) => normalized.includes(token));
}

/** 本地时区的当天日期 YYYY-MM-DD（新建付款默认付款日）。 */
function todayISODate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const money = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", minimumFractionDigits: 2 });
const compactMoney = (value: number) => value >= 10000 ? `¥${(value / 10000).toLocaleString("zh-CN", { maximumFractionDigits: 1 })}万` : money.format(value);
function apiAccount(item: Record<string, unknown>): Account {
  return {
    id: Number(item.id), name: String(item.name), bank: displayBankName(String(item.bank_name)), accountNo: String(item.account_no),
    transferKeeper: String(item.transfer_keeper), authKeeper: String(item.authorization_keeper), note: String(item.note ?? ""), active: Boolean(item.active),
  };
}

function apiAccountBalance(item: Record<string, unknown>): AccountBalanceSnapshot {
  return {
    id: Number(item.id),
    accountId: Number(item.account_id),
    snapshotDate: String(item.snapshot_date),
    balance: String(item.balance),
    createdBy: String(item.created_by),
    updatedBy: String(item.updated_by),
    createdAt: String(item.created_at),
    updatedAt: String(item.updated_at),
  };
}

function apiAccountBalanceDate(item: Record<string, unknown>): AccountBalanceDateSummary {
  return {
    snapshotDate: String(item.snapshot_date),
    recordedCount: Number(item.recorded_count),
    totalBalance: Number(item.total_balance),
    updatedAt: String(item.updated_at),
  };
}

function isPdfFile(file: File) {
  const type = (file.type || "").toLowerCase();
  return type === "application/pdf" || type === "application/x-pdf" || file.name.toLowerCase().endsWith(".pdf");
}

function apiPayment(item: Record<string, unknown>): Payment {
  const rawReceipts = Array.isArray(item.receipts) ? item.receipts as Record<string, unknown>[] : [];
  // 软删除的回单不展示，避免“删除后仍在列表、无法再操作”的假死状态。
  const receipts = rawReceipts
    .filter((receipt) => !receipt.deleted)
    .map((receipt) => ({
      id: Number(receipt.id),
      filename: String(receipt.original_filename),
      uploadedAt: String(receipt.uploaded_at).replace("T", " "),
      uploadedBy: String(receipt.uploaded_by),
      size: `${Math.max(1, Math.round(Number(receipt.size_bytes) / 1024))} KB`,
    }));
  return {
    id: Number(item.id), businessNo: String(item.business_no), type: item.payment_type as PaymentType, paymentDate: String(item.payment_date),
    accountId: item.account_id ? Number(item.account_id) : undefined, transferInAccountId: item.transfer_in_account_id ? Number(item.transfer_in_account_id) : undefined,
    sourceAccountName: String(item.source_account_name ?? ""),
    amount: Number(item.amount), purpose: String(item.purpose), note: String(item.note ?? ""), createdBy: String(item.created_by),
    payeeName: item.payee_name ? String(item.payee_name) : undefined, payeeBank: item.payee_bank ? String(item.payee_bank) : undefined, payeeAccount: item.payee_account ? String(item.payee_account) : undefined,
    status: item.status as PaymentStatus, currentHandler: String(item.current_handler), createdAt: String(item.created_at).replace("T", " "), updatedAt: String(item.updated_at).replace("T", " "),
    actualTransferDate: item.actual_transfer_date ? String(item.actual_transfer_date) : undefined, transferrer: item.transferrer ? String(item.transferrer) : undefined,
    authorizationTime: item.authorization_time ? String(item.authorization_time).replace("T", " ") : undefined, authorizer: item.authorizer ? String(item.authorizer) : undefined,
    completedAt: item.completed_at ? String(item.completed_at).replace("T", " ") : undefined,
    receipts,
    logs: Array.isArray(item.logs) ? item.logs.map((log) => ({ action: String(log.content), operator: String(log.operator), at: String(log.created_at).replace("T", " "), note: log.note ? String(log.note) : undefined })) : [],
  };
}

function apiArchive(item: Record<string, unknown>): PaymentArchive {
  const payers = Array.isArray(item.payer_summary) ? item.payer_summary as Record<string, unknown>[] : [];
  const types = Array.isArray(item.type_summary) ? item.type_summary as Record<string, unknown>[] : [];
  return {
    id: Number(item.id),
    period_type: item.period_type as ArchivePeriodType,
    period_key: String(item.period_key),
    period_label: String(item.period_label),
    date_from: String(item.date_from),
    date_to: String(item.date_to),
    source: item.source as ArchiveSource,
    created_by: String(item.created_by),
    payment_count: Number(item.payment_count),
    total_amount: Number(item.total_amount),
    record_filename: String(item.record_filename),
    record_size_bytes: Number(item.record_size_bytes),
    report_filename: String(item.report_filename),
    report_size_bytes: Number(item.report_size_bytes),
    payer_summary: payers.map((row) => ({
      payer: String(row.payer),
      count: Number(row.count),
      amount: Number(row.amount),
      external_count: Number(row.external_count),
      external_amount: Number(row.external_amount),
      internal_count: Number(row.internal_count),
      internal_amount: Number(row.internal_amount),
    })),
    type_summary: types.map((row) => ({
      payment_type: row.payment_type as PaymentType,
      label: String(row.label),
      count: Number(row.count),
      amount: Number(row.amount),
      payer_count: Number(row.payer_count),
    })),
    created_at: String(item.created_at).replace("T", " "),
    updated_at: String(item.updated_at).replace("T", " "),
  };
}

async function apiRequest<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${apiBase}${path}`, { ...init, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(String(body.detail ?? "请求失败"));
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

function maskAccount(no: string) {
  const clean = no.replaceAll(" ", "");
  return `•••• ${clean.slice(-4)}`;
}

function fullAccount(no?: string) {
  const value = no?.trim();
  return value || "账号未填写";
}

function initials(name: string) {
  return name.slice(-2);
}

function displayBankName(bankName: string) {
  const cleaned = bankName.replace(/^历史导入\s*·?\s*/, "").trim();
  return cleaned || "待补充银行信息";
}

export default function Home() {
  const [page, setPage] = useState<Page>("dashboard");
  const [payments, setPayments] = useState<Payment[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [teamUsers, setTeamUsers] = useState<AppUser[]>([]);
  const [authToken, setAuthToken] = useState("");
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  // 默认先展示登录页：无 token 的设备不会卡在“正在连接”；有 token 时再短暂进入校验态。
  const [authLoading, setAuthLoading] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const [balanceDirty, setBalanceDirty] = useState(false);
  const [pendingBalancePage, setPendingBalancePage] = useState<Page | null>(null);
  const [importConfirmOpen, setImportConfirmOpen] = useState(false);
  const [importingDatabase, setImportingDatabase] = useState(false);
  const [activeStatus, setActiveStatus] = useState<StatusFilter>("PENDING");
  const [typeFilter, setTypeFilter] = useState<PaymentType | "ALL">("ALL");
  const [accountFilter, setAccountFilter] = useState<number | "ALL">("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [payeeInput, setPayeeInput] = useState("");
  const [companyInput, setCompanyInput] = useState("");
  const [search, setSearch] = useState("");
  const [payeeFilter, setPayeeFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedId, setSelectedId] = useState<number>(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<DrawerMode>("detail");
  const [formDirty, setFormDirty] = useState(false);
  const [pendingNav, setPendingNav] = useState<PendingNav | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [pendingReceiptDelete, setPendingReceiptDelete] = useState<PendingReceiptDelete | null>(null);
  const [deletingReceipt, setDeletingReceipt] = useState(false);
  const [action, setAction] = useState<ActionType>(null);
  const [toast, setToast] = useState("");
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [readNotificationIds, setReadNotificationIds] = useState<Set<string>>(() => new Set());
  const [mobileNav, setMobileNav] = useState(false);
  const [accountEditingId, setAccountEditingId] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const databaseFileRef = useRef<HTMLInputElement>(null);
  const paymentFormRef = useRef<HTMLFormElement>(null);
  const pendingAfterSaveRef = useRef<PendingNav | null>(null);
  const [repeatSourceId, setRepeatSourceId] = useState<number | null>(null);

  const selected = payments.find((item) => item.id === selectedId);
  const repeatSource = repeatSourceId ? payments.find((item) => item.id === repeatSourceId) : undefined;
  const accountMap = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);
  const canEdit = canEditPayments(currentUser);
  const currentUserName = currentUser?.name ?? "";

  const counts = useMemo(() => Object.fromEntries(statusOrder.map((status) => [status, payments.filter((item) => item.status === status).length])) as Record<PaymentStatus, number>, [payments]);
  const totals = useMemo(() => Object.fromEntries(statusOrder.map((status) => [status, payments.filter((item) => item.status === status).reduce((sum, item) => sum + item.amount, 0)])) as Record<PaymentStatus, number>, [payments]);
  const openCount = useMemo(() => openStatusOrder.reduce((sum, status) => sum + counts[status], 0), [counts]);
  const notificationStorageKey = currentUser ? `payment_platform_notifications_read_${currentUser.username}` : "";
  const notificationItems = useMemo<NotificationItem[]>(() => {
    if (!currentUserName) return [];
    return payments
      .filter((item) => item.status !== "COMPLETED")
      .filter((item) => item.currentHandler === currentUserName || item.createdBy === currentUserName)
      .map((item) => {
        const counterparty = item.type === "EXTERNAL"
          ? item.payeeName
          : accountMap.get(item.transferInAccountId ?? 0)?.name;
        const assignedToMe = item.currentHandler === currentUserName;
        // 已读键只绑定付款 id 与状态，避免 updatedAt 变化冲掉已读。
        const id = `payment-${item.id}-${item.status}`;
        return {
          id,
          paymentId: item.id,
          status: item.status,
          title: `${assignedToMe ? "待你处理" : "我创建的"} · ${statusMeta[item.status].short}`,
          description: `${counterparty || item.businessNo} · ${item.purpose}`,
          meta: `${item.businessNo} · ${item.paymentDate} · ${money.format(item.amount)}`,
          isMine: assignedToMe,
          unread: !readNotificationIds.has(id),
        };
      })
      .sort((a, b) => {
        if (Number(b.isMine) !== Number(a.isMine)) return Number(b.isMine) - Number(a.isMine);
        if (Number(b.unread) !== Number(a.unread)) return Number(b.unread) - Number(a.unread);
        return b.paymentId - a.paymentId;
      })
      .slice(0, 20);
  }, [payments, accountMap, currentUserName, readNotificationIds]);
  const unreadNotificationCount = notificationItems.filter((item) => item.unread && item.isMine).length;

  // 文本筛选防抖：输入为空时立即恢复完整列表，有内容时延迟匹配，避免频繁重算。
  useEffect(() => {
    const keyword = searchInput.trim();
    const timer = window.setTimeout(() => setSearch(keyword ? searchInput : ""), keyword ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const value = payeeInput.trim();
    const timer = window.setTimeout(() => setPayeeFilter(value ? payeeInput : ""), value ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [payeeInput]);

  useEffect(() => {
    const value = companyInput.trim();
    const timer = window.setTimeout(() => setCompanyFilter(value ? companyInput : ""), value ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [companyInput]);

  const filteredPayments = useMemo(() => {
    return payments.filter((item) => {
      const recipient = item.type === "EXTERNAL" ? item.payeeName ?? "" : accountMap.get(item.transferInAccountId ?? 0)?.name ?? "";
      const sourceAccount = item.sourceAccountName || accountMap.get(item.accountId ?? 0)?.name || "";
      const text = [
        item.businessNo,
        item.purpose,
        item.note,
        recipient,
        sourceAccount,
        item.payeeName,
        item.payeeBank,
        item.payeeAccount,
        item.createdBy,
        item.transferrer,
        item.authorizer,
        item.currentHandler,
      ].filter(Boolean).join(" ");
      const payeeText = [item.payeeName, item.payeeBank, item.payeeAccount, recipient].filter(Boolean).join(" ");
      const companyText = [recipient, sourceAccount, item.payeeName].filter(Boolean).join(" ");
      const statusMatches = activeStatus === "ALL"
        || (activeStatus === "PENDING" ? item.status !== "COMPLETED" : item.status === activeStatus);
      return statusMatches
        && (typeFilter === "ALL" || item.type === typeFilter)
        && (accountFilter === "ALL" || item.accountId === accountFilter)
        && fuzzyMatch(text, search)
        && fuzzyMatch(payeeText, payeeFilter)
        && fuzzyMatch(companyText, companyFilter)
        && (!dateFrom || item.paymentDate >= dateFrom)
        && (!dateTo || item.paymentDate <= dateTo);
    });
  }, [payments, activeStatus, typeFilter, accountFilter, search, payeeFilter, companyFilter, dateFrom, dateTo, accountMap]);

  async function loadWorkspace(token: string, signal?: AbortSignal) {
    const [user, userList, accountList, paymentList] = await Promise.all([
      apiRequest<AppUser>("/auth/me", token, { signal }),
      apiRequest<AppUser[]>("/users", token, { signal }),
      apiRequest<Record<string, unknown>[]>("/accounts?include_inactive=true", token, { signal }),
      apiRequest<Record<string, unknown>[]>("/payments", token, { signal }),
    ]);
    if (signal?.aborted) return;
    setCurrentUser(user);
    setTeamUsers(userList);
    setAccounts(accountList.map(apiAccount));
    const nextPayments = paymentList.map(apiPayment);
    setPayments(nextPayments);
    setSelectedId((current) => (current && nextPayments.some((item) => item.id === current) ? current : 0));
  }

  const formDirtyRef = useRef(formDirty);
  const actionRef = useRef(action);
  const drawerModeRef = useRef(drawerMode);
  const authTokenRef = useRef(authToken);

  useEffect(() => {
    formDirtyRef.current = formDirty;
    actionRef.current = action;
    drawerModeRef.current = drawerMode;
    authTokenRef.current = authToken;
  }, [formDirty, action, drawerMode, authToken]);

  function notifyWorkspaceChanged() {
    try {
      const channel = new BroadcastChannel("kuanxu_workspace_sync");
      channel.postMessage({ type: "refresh" });
      channel.close();
    } catch {
      // BroadcastChannel 不可用时忽略，轮询仍会兜底。
    }
  }

  async function silentRefreshWorkspace() {
    const token = authTokenRef.current;
    if (!token) return;
    // 编辑表单或流程弹窗打开时跳过，避免覆盖未保存输入。
    if (formDirtyRef.current || actionRef.current) return;
    if (drawerModeRef.current === "new-payment" || drawerModeRef.current === "edit-payment") return;
    try {
      await loadWorkspace(token);
    } catch {
      // 网络抖动时静默失败，下一轮轮询会重试。
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!notificationStorageKey) {
        setReadNotificationIds(new Set());
        return;
      }
      const raw = window.localStorage.getItem(notificationStorageKey);
      try {
        setReadNotificationIds(new Set(raw ? JSON.parse(raw) as string[] : []));
      } catch {
        setReadNotificationIds(new Set());
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [notificationStorageKey]);

  useEffect(() => {
    if (!notificationOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setNotificationOpen(false);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [notificationOpen]);

  const currentUserId = currentUser?.id;

  // 跨标签 / 多用户实时性：轮询 + 页面可见时刷新 + 同浏览器 BroadcastChannel。
  useEffect(() => {
    if (!authToken || !currentUserId) return;
    async function refreshWorkspaceForSync() {
      const token = authTokenRef.current;
      if (!token || formDirtyRef.current || actionRef.current) return;
      if (drawerModeRef.current === "new-payment" || drawerModeRef.current === "edit-payment") return;
      try {
        await loadWorkspace(token);
      } catch {
        // 网络抖动时静默失败，下一轮轮询会重试。
      }
    }
    const pollMs = 10_000;
    const timer = window.setInterval(() => {
      void refreshWorkspaceForSync();
    }, pollMs);

    function onVisible() {
      if (document.visibilityState === "visible") void refreshWorkspaceForSync();
    }
    function onFocus() {
      void refreshWorkspaceForSync();
    }

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel("kuanxu_workspace_sync");
      channel.onmessage = (event) => {
        if (event.data?.type === "refresh") void refreshWorkspaceForSync();
      };
    } catch {
      channel = null;
    }

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      channel?.close();
    };
  }, [authToken, currentUserId]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12_000);

    async function bootstrapSession() {
      let saved = "";
      try {
        saved = window.localStorage.getItem("payment_platform_token") || "";
      } catch {
        return;
      }
      if (!saved) return;

      setAuthLoading(true);
      try {
        await loadWorkspace(saved, controller.signal);
        if (!cancelled) setAuthToken(saved);
      } catch {
        try {
          window.localStorage.removeItem("payment_platform_token");
        } catch {
          // ignore storage failures
        }
        if (!cancelled) {
          setAuthToken("");
          setCurrentUser(null);
        }
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    }

    void bootstrapSession();
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, []);

  function notify(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }

  function saveReadNotifications(next: Set<string>) {
    setReadNotificationIds(next);
    if (notificationStorageKey) window.localStorage.setItem(notificationStorageKey, JSON.stringify([...next]));
  }

  function markNotificationRead(id: string) {
    if (readNotificationIds.has(id)) return;
    saveReadNotifications(new Set([...readNotificationIds, id]));
  }

  function markAllNotificationsRead() {
    saveReadNotifications(new Set([...readNotificationIds, ...notificationItems.map((item) => item.id)]));
  }

  function openNotificationPayment(item: NotificationItem) {
    markNotificationRead(item.id);
    setNotificationOpen(false);
    setPage("payments");
    setActiveStatus(item.status === "COMPLETED" ? "ALL" : "PENDING");
    setSelectedId(item.paymentId);
    setDrawerMode("detail");
    setDrawerOpen(true);
    setFormDirty(false);
    setDeleteConfirmOpen(false);
    setMobileNav(false);
  }

  function navigate(next: Page, status: StatusFilter = "PENDING") {
    if (page === "balances" && next !== "balances" && balanceDirty) {
      setPendingBalancePage(next);
      return;
    }
    setPage(next);
    setActiveStatus(status);
    setDrawerMode("detail");
    setDrawerOpen(false);
    setFormDirty(false);
    setRepeatSourceId(null);
    setPendingNav(null);
    setDeleteConfirmOpen(false);
    setNotificationOpen(false);
    setMobileNav(false);
  }

  function replacePayment(item: Record<string, unknown>) {
    const next = apiPayment(item);
    setPayments((items) => items.map((payment) => payment.id === next.id ? next : payment));
    setSelectedId(next.id);
  }

  function isPaymentFormOpen() {
    return drawerOpen && (drawerMode === "new-payment" || drawerMode === "edit-payment");
  }

  function applyPendingNav(nav: PendingNav) {
    setFormDirty(false);
    if (nav.type === "close") {
      setDrawerOpen(false);
      setSelectedId(0);
      setDrawerMode("detail");
      setRepeatSourceId(null);
      setDeleteConfirmOpen(false);
      return;
    }
    if (nav.type === "select") {
      setSelectedId(nav.id);
      setDrawerMode("detail");
      setDrawerOpen(true);
      setRepeatSourceId(null);
      setDeleteConfirmOpen(false);
      return;
    }
    if (nav.type === "new-payment") {
      setRepeatSourceId(null);
      setDrawerMode("new-payment");
      setDrawerOpen(true);
      setDeleteConfirmOpen(false);
      return;
    }
    if (nav.type === "repeat-payment") {
      setRepeatSourceId(nav.id);
      setDrawerMode("new-payment");
      setDrawerOpen(true);
      setDeleteConfirmOpen(false);
      return;
    }
    setRepeatSourceId(null);
    setDrawerMode("edit-payment");
    setDrawerOpen(true);
    setDeleteConfirmOpen(false);
  }

  function requestCloseDrawer() {
    if (isPaymentFormOpen() && formDirty) {
      setPendingNav({ type: "close" });
      return;
    }
    // 编辑/新建表单无脏数据时：若有已选订单则回到详情，否则关闭抽屉。
    if (isPaymentFormOpen() && selectedId && payments.some((item) => item.id === selectedId)) {
      setDrawerMode("detail");
      setFormDirty(false);
      setRepeatSourceId(null);
      return;
    }
    setDrawerOpen(false);
    setSelectedId(0);
    setDrawerMode("detail");
    setFormDirty(false);
    setRepeatSourceId(null);
    setDeleteConfirmOpen(false);
  }

  function openPaymentDetail(id: number) {
    if (drawerOpen && selectedId === id && drawerMode === "detail") return;
    if (isPaymentFormOpen() && formDirty) {
      setPendingNav({ type: "select", id });
      return;
    }
    setSelectedId(id);
    setDrawerMode("detail");
    setDrawerOpen(true);
    setFormDirty(false);
    setDeleteConfirmOpen(false);
  }

  function openNewPayment() {
    if (isPaymentFormOpen() && formDirty) {
      setPendingNav({ type: "new-payment" });
      return;
    }
    setRepeatSourceId(null);
    setDrawerMode("new-payment");
    setDrawerOpen(true);
    setFormDirty(false);
    setDeleteConfirmOpen(false);
  }

  function openRepeatPayment(sourceId: number) {
    if (!canEdit) {
      notify("没有编辑权限，无法重复订单");
      return;
    }
    if (isPaymentFormOpen() && formDirty) {
      setPendingNav({ type: "repeat-payment", id: sourceId });
      return;
    }
    setRepeatSourceId(sourceId);
    setDrawerMode("new-payment");
    setDrawerOpen(true);
    setFormDirty(false);
    setDeleteConfirmOpen(false);
  }

  function openEditPayment() {
    if (!selected) return;
    if (!canEditPaymentRecord(currentUser, selected)) {
      notify(selected.status === "COMPLETED" ? "已完成的付款仅 FEIZHANG 可以编辑" : "没有编辑权限");
      return;
    }
    setDrawerMode("edit-payment");
    setDrawerOpen(true);
    setFormDirty(false);
  }

  function handleUnsavedCancel() {
    setPendingNav(null);
  }

  function handleUnsavedDiscard() {
    if (!pendingNav) return;
    const nav = pendingNav;
    setPendingNav(null);
    applyPendingNav(nav);
  }

  function handleUnsavedSaveAndContinue() {
    if (!pendingNav) return;
    const form = paymentFormRef.current;
    if (!form) return;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    pendingAfterSaveRef.current = pendingNav;
    setPendingNav(null);
    form.requestSubmit();
  }

  async function handleActionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !action || !authToken) return;
    if (action === "uncomplete" && !canEditPaymentRecord(currentUser, selected)) {
      notify("已完成的付款仅 FEIZHANG 可以编辑");
      return;
    }
    const form = new FormData(event.currentTarget);
    const date = String(form.get("date") || new Date().toISOString().slice(0, 10));
    const note = String(form.get("note") || "").trim();

    if ((action === "return" || action === "uncomplete") && !note) {
      notify("请填写原因后再提交");
      return;
    }
    try {
      let response: Record<string, unknown>;
      if (action === "upload") {
        const files = Array.from(fileRef.current?.files ?? []);
        if (!files.length) {
          notify("请选择至少一个 PDF 文件");
          return;
        }
        if (files.some((file) => !isPdfFile(file))) {
          notify("仅支持 PDF 格式文件");
          return;
        }
        let latest: Record<string, unknown> | null = null;
        for (const file of files) {
          const body = new FormData();
          body.append("file", file);
          latest = await apiRequest<Record<string, unknown>>(`/payments/${selected.id}/receipts`, authToken, { method: "POST", body });
        }
        if (!latest) {
          notify("上传失败");
          return;
        }
        response = latest;
        if (fileRef.current) fileRef.current.value = "";
      } else {
        const path = {
          submit: "submit-order",
          transfer: "confirm-transfer",
          authorize: "confirm-authorization",
          complete: "complete",
          return: "return",
          uncomplete: "cancel-completion",
        }[action];
        const body = action === "return" || action === "uncomplete"
          ? { reason: note }
          : { occurred_on: action === "transfer" || action === "authorize" ? date : undefined, note, skip_receipt: action === "complete" && selected.receipts.length === 0 };
        response = await apiRequest(`/payments/${selected.id}/${path}`, authToken, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      }
      replacePayment(response);
      notifyWorkspaceChanged();
      notify(action === "upload" ? "PDF 回单已上传" : "付款流程已更新");
      setAction(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : "操作失败");
    }
  }

  async function handlePaymentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!authToken) return;
    if (drawerMode === "edit-payment" && selected && !canEditPaymentRecord(currentUser, selected)) {
      pendingAfterSaveRef.current = null;
      notify(selected.status === "COMPLETED" ? "已完成的付款仅 FEIZHANG 可以编辑" : "没有编辑权限");
      return;
    }
    const form = new FormData(event.currentTarget);
    const type = String(form.get("type")) as PaymentType;
    const sourceSelection = String(form.get("accountId") || "");
    const sourceIsPending = type === "EXTERNAL" && sourceSelection === "PENDING";
    const accountId = sourceIsPending ? undefined : Number(sourceSelection) || undefined;
    const transferInAccountId = Number(form.get("transferInAccountId")) || undefined;
    const amount = Number(form.get("amount"));
    if (!accountId && !sourceIsPending) {
      pendingAfterSaveRef.current = null;
      return notify("请选择转出账户");
    }
    if (!(amount > 0)) {
      pendingAfterSaveRef.current = null;
      return notify("付款金额必须大于零");
    }
    if (type === "INTERNAL" && accountId === transferInAccountId) {
      pendingAfterSaveRef.current = null;
      return notify("转出账户和转入账户不能相同");
    }
    const selectedSourceAccount = accountId ? accountMap.get(accountId) : undefined;
    if (type === "INTERNAL" && !transferInAccountId) {
      pendingAfterSaveRef.current = null;
      return notify("请选择转入账户");
    }
    const data = {
      payment_type: type,
      payment_date: String(form.get("paymentDate")),
      // 待定账户必须显式传 null：JSON.stringify 会丢掉 undefined，编辑时可能残留原账户。
      account_id: sourceIsPending ? null : accountId ?? null,
      transfer_in_account_id: type === "INTERNAL" ? transferInAccountId : null,
      // 始终写入转出账户名称，重开详情时即使账户列表变化也能显示；待定账户不关联平台账户。
      source_account_name: sourceIsPending ? "待定" : selectedSourceAccount?.name ?? null,
      amount,
      purpose: String(form.get("purpose")),
      note: String(form.get("note") || ""),
      payee_name: type === "EXTERNAL" ? String(form.get("payeeName")) : null,
      payee_bank: type === "EXTERNAL" ? String(form.get("payeeBank")) : null,
      payee_account: type === "EXTERNAL" ? String(form.get("payeeAccount")) : null,
      status: drawerMode === "edit-payment" ? String(form.get("status")) : undefined,
      repeated_from_id: drawerMode === "new-payment" && repeatSourceId ? repeatSourceId : undefined,
    };
    try {
      const response = drawerMode === "edit-payment" && selected
        ? await apiRequest<Record<string, unknown>>(`/payments/${selected.id}`, authToken, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, change_note: "更新付款资料" }) })
        : await apiRequest<Record<string, unknown>>("/payments", authToken, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const next = apiPayment(response);
      const createdFromHistory = drawerMode === "new-payment" && Boolean(repeatSourceId);
      setPayments((items) => drawerMode === "edit-payment" ? items.map((item) => item.id === next.id ? next : item) : [next, ...items]);
      setSelectedId(next.id);
      if (createdFromHistory) setActiveStatus("PENDING");
      notifyWorkspaceChanged();
      notify(drawerMode === "edit-payment" ? "付款记录已更新" : createdFromHistory ? "已按历史订单创建未开始的草稿" : "付款草稿已创建");
      setFormDirty(false);
      setRepeatSourceId(null);
      const afterSave = pendingAfterSaveRef.current;
      pendingAfterSaveRef.current = null;
      if (afterSave) {
        applyPendingNav(afterSave);
      } else {
        setDrawerMode("detail");
        setDrawerOpen(true);
      }
    } catch (error) {
      pendingAfterSaveRef.current = null;
      notify(error instanceof Error ? error.message : "保存失败");
    }
  }

  async function deleteDraftPayment() {
    if (!selected || !authToken) return;
    if (!canEdit) {
      notify("没有编辑权限，无法删除草稿");
      return;
    }
    if (selected.status !== "DRAFT") {
      notify("仅草稿状态的付款记录可以删除");
      return;
    }
    try {
      await apiRequest<void>(`/payments/${selected.id}`, authToken, { method: "DELETE" });
      const deletedId = selected.id;
      setPayments((items) => items.filter((item) => item.id !== deletedId));
      setDeleteConfirmOpen(false);
      setDrawerOpen(false);
      setSelectedId(0);
      setDrawerMode("detail");
      setFormDirty(false);
      notifyWorkspaceChanged();
      notify("草稿已删除");
    } catch (error) {
      notify(error instanceof Error ? error.message : "删除草稿失败");
    }
  }

  async function handleAccountSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!authToken) return;
    const form = new FormData(event.currentTarget);
    const data = {
      name: String(form.get("name")), bank_name: String(form.get("bank")), account_no: String(form.get("accountNo")),
      transfer_keeper: String(form.get("transferKeeper")), authorization_keeper: String(form.get("authKeeper")), note: String(form.get("note") || ""), active: drawerMode === "edit-account" ? form.get("active") === "on" : true,
    };
    try {
      const response = drawerMode === "edit-account" && accountEditingId
        ? await apiRequest<Record<string, unknown>>(`/accounts/${accountEditingId}`, authToken, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
        : await apiRequest<Record<string, unknown>>("/accounts", authToken, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const next = apiAccount(response);
      setAccounts((items) => drawerMode === "edit-account" ? items.map((item) => item.id === next.id ? next : item) : [...items, next]);
      notifyWorkspaceChanged();
      notify(drawerMode === "edit-account" ? "账户信息已更新" : "银行账户已新增");
      setDrawerMode("detail");
      setAccountEditingId(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : "保存账户失败");
    }
  }

  async function toggleAccount(id: number) {
    const account = accounts.find((item) => item.id === id);
    if (!account || !authToken) return;
    try {
      const response = await apiRequest<Record<string, unknown>>(`/accounts/${id}`, authToken, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          name: account.name, bank_name: account.bank, account_no: account.accountNo, transfer_keeper: account.transferKeeper, authorization_keeper: account.authKeeper, note: account.note, active: !account.active,
        }),
      });
      const next = apiAccount(response);
      setAccounts((items) => items.map((item) => item.id === id ? next : item));
      notifyWorkspaceChanged();
      notify(next.active ? "账户已启用" : "账户已停用");
    } catch (error) {
      notify(error instanceof Error ? error.message : "更新账户失败");
    }
  }

  function requestDeleteReceipt(receiptId: number) {
    if (!selected || !authToken) return;
    if (!canEditPaymentRecord(currentUser, selected)) {
      notify(selected.status === "COMPLETED" ? "已完成的付款仅 FEIZHANG 可以删除附件" : "没有删除附件权限");
      return;
    }
    const target = selected.receipts.find((item) => item.id === receiptId);
    if (!target) {
      notify("附件不存在或已删除，正在刷新…");
      void silentRefreshWorkspace();
      return;
    }
    setPendingReceiptDelete({ paymentId: selected.id, receiptId, filename: target.filename });
  }

  async function deleteReceipt() {
    if (!pendingReceiptDelete || deletingReceipt) return;
    setDeletingReceipt(true);
    try {
      const response = await apiRequest<Record<string, unknown>>(`/payments/${pendingReceiptDelete.paymentId}/receipts/${pendingReceiptDelete.receiptId}`, authToken, { method: "DELETE" });
      replacePayment(response);
      notifyWorkspaceChanged();
      notify("PDF 已删除，删除记录已保留");
      setPendingReceiptDelete(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : "删除 PDF 失败");
      void silentRefreshWorkspace();
    } finally {
      setDeletingReceipt(false);
    }
  }

  async function downloadFile(path: string, filename: string) {
    try {
      const response = await fetch(`${apiBase}${path}`, { headers: { Authorization: `Bearer ${authToken}` } });
      if (!response.ok) throw new Error("下载失败");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url; link.download = filename; link.click(); URL.revokeObjectURL(url);
    } catch (error) {
      notify(error instanceof Error ? error.message : "下载失败");
    }
  }

  async function previewFile(path: string) {
    const previewWindow = window.open("", "_blank");
    if (previewWindow) previewWindow.opener = null;
    try {
      const response = await fetch(`${apiBase}${path}`, { headers: { Authorization: `Bearer ${authToken}` } });
      if (!response.ok) throw new Error("预览失败");
      const url = URL.createObjectURL(await response.blob());
      if (previewWindow) previewWindow.location.href = url;
      else window.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      previewWindow?.close();
      notify(error instanceof Error ? error.message : "预览失败");
    }
  }

  async function exportExcel() {
    if (!authToken) return;
    const params = new URLSearchParams();
    if (activeStatus !== "ALL") params.set("status", activeStatus);
    if (typeFilter !== "ALL") params.set("payment_type", typeFilter);
    if (accountFilter !== "ALL") params.set("account_id", String(accountFilter));
    if (payeeFilter) params.set("payee", payeeFilter);
    if (companyFilter) params.set("company", companyFilter);
    if (dateFrom) params.set("date_from", dateFrom);
    if (dateTo) params.set("date_to", dateTo);
    if (search) params.set("keyword", search);
    await downloadFile(`/payments/export.xlsx?${params.toString()}`, `付款记录_${new Date().toISOString().slice(0, 10)}.xlsx`);
    notify(`已导出 ${filteredPayments.length} 条付款记录`);
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setLoginError("");
    try {
      const result = await apiRequest<{ access_token: string; user: AppUser }>("/auth/login", "", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
      });
      window.localStorage.setItem("payment_platform_token", result.access_token);
      setAuthToken(result.access_token);
      setCurrentUser(result.user);
      if (result.user.must_change_password) {
        setProfileOpen(true);
      } else {
        await loadWorkspace(result.access_token);
      }
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "登录失败");
    }
  }

  async function handleProfileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!currentUser) return;
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("newPassword") || "");
    const confirmPassword = String(form.get("confirmPassword") || "");
    if (newPassword && newPassword !== confirmPassword) return notify("两次输入的新密码不一致");
    if (currentUser.must_change_password && !newPassword) return notify("首次登录必须设置新密码");
    try {
      const result = await apiRequest<{ user: AppUser; access_token?: string }>("/auth/me", authToken, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          current_password: form.get("currentPassword"), username: form.get("username"), name: form.get("name"), new_password: newPassword || undefined,
        }),
      });
      const nextToken = result.access_token || authToken;
      if (result.access_token) {
        window.localStorage.setItem("payment_platform_token", result.access_token);
        setAuthToken(result.access_token);
      }
      setCurrentUser(result.user);
      setProfileOpen(false);
      await loadWorkspace(nextToken);
      notify("个人资料已更新");
    } catch (error) {
      notify(error instanceof Error ? error.message : "个人资料更新失败");
    }
  }

  async function handleLogout() {
    if (authToken) await apiRequest("/auth/logout", authToken, { method: "POST" }).catch(() => undefined);
    window.localStorage.removeItem("payment_platform_token");
    setAuthToken(""); setCurrentUser(null); setPayments([]); setAccounts([]); setTeamUsers([]);
  }

  async function exportDatabase() {
    await downloadFile("/database/export.json", `payment_platform_${new Date().toISOString().slice(0, 10)}.json`);
    notify("数据库数据已导出（不含密码和 PDF 文件）");
  }

  function requestImportDatabase() {
    const file = databaseFileRef.current?.files?.[0];
    if (!file) return notify("请选择平台导出的 JSON 文件");
    setImportConfirmOpen(true);
  }

  async function importDatabase() {
    const file = databaseFileRef.current?.files?.[0];
    if (!file || importingDatabase) return;
    setImportingDatabase(true);
    try {
      const body = new FormData();
      body.append("file", file); body.append("confirm_replace", "true");
      const result = await apiRequest<{ accounts: number; account_balances: number; payments: number }>("/database/import", authToken, { method: "POST", body });
      await loadWorkspace(authToken);
      notify(`数据库已导入：${result.accounts} 个账户、${result.account_balances} 条余额快照、${result.payments} 笔付款`);
      setImportConfirmOpen(false);
    } catch (error) {
      notify(error instanceof Error ? error.message : "数据库导入失败");
    } finally {
      setImportingDatabase(false);
      if (databaseFileRef.current) databaseFileRef.current.value = "";
    }
  }

  const pageTitle = page === "dashboard"
    ? "首页工作台"
    : page === "payments"
      ? "付款记录"
      : page === "archives"
        ? "月度归档"
        : page === "balances"
          ? "账户余额快照"
          : "银行账户设置";

  useEffect(() => {
    document.title = `${pageTitle} · 款序`;
  }, [pageTitle]);

  if (authLoading) {
    return <main className="login-shell"><div className="login-card loading-card"><span className="brand-mark"><WalletCards size={21} /></span><h1>正在连接付款平台</h1><p>正在验证登录状态并加载工作区…</p></div></main>;
  }

  if (!currentUser) {
    return <LoginScreen error={loginError} onSubmit={handleLogin} />;
  }

  const canReview = hasRole(currentUser.role, "REVIEWER");

  return (
    <main className="app-shell">
      <aside className={`side-nav ${mobileNav ? "mobile-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><WalletCards size={21} /></div>
          <div><strong>款序</strong><span>共享付款台</span></div>
        </div>
        <nav>
          <span className="nav-caption">工作区</span>
          <button className={page === "dashboard" ? "active" : ""} onClick={() => navigate("dashboard")}><LayoutDashboard size={19} /><span>首页工作台</span></button>
          <div className="nav-group">
            <span className="nav-group-label">付款管理</span>
            <button className={page === "payments" ? "active" : ""} onClick={() => navigate("payments")}><CreditCard size={19} /><span>付款记录</span><em>{counts.DRAFT + counts.WAITING_TRANSFER + counts.WAITING_AUTHORIZATION + counts.WAITING_PDF}</em></button>
            <button className={page === "archives" ? "active" : ""} onClick={() => navigate("archives")}><CalendarRange size={19} /><span>月度归档</span></button>
          </div>
          <div className="nav-group">
            <span className="nav-group-label">资金管理</span>
            <button className={page === "balances" ? "active" : ""} onClick={() => navigate("balances")}><CircleDollarSign size={19} /><span>账户余额快照</span></button>
            <button className={page === "accounts" ? "active" : ""} onClick={() => navigate("accounts")}><Landmark size={19} /><span>银行账户设置</span></button>
          </div>
        </nav>
        <div className="side-summary">
          <div className="side-summary-icon"><ShieldCheck size={18} /></div>
          <div><b>资料安全提示</b><span>请勿录入网银密码、U 盾密码或验证码</span></div>
        </div>
        <div className="side-user">
          <div className="avatar">{initials(currentUserName)}</div>
          <div><b>{currentUserName}</b><span>{roleMeta[currentUser.role]}</span></div>
          <ChevronDown size={16} />
        </div>
      </aside>

      {mobileNav && <button aria-label="关闭导航" className="nav-scrim" onClick={() => setMobileNav(false)} />}

      <section className="content-shell">
        <header className="top-bar">
          <button className="mobile-menu" aria-label="打开导航" onClick={() => setMobileNav(true)}><Menu size={22} /></button>
          <div className="breadcrumbs">
            <span>款序</span><ChevronRight size={14} />
            {(page === "payments" || page === "archives") && <><span>付款管理</span><ChevronRight size={14} /></>}
            {(page === "balances" || page === "accounts") && <><span>资金管理</span><ChevronRight size={14} /></>}
            <b>{pageTitle}</b>
          </div>
          <div className="top-actions">
            <div className="notification-wrap">
              <button
                type="button"
                className={`icon-button notification-button ${notificationOpen ? "active" : ""}`}
                aria-label={unreadNotificationCount > 0 ? `通知，${unreadNotificationCount} 条待你处理` : "通知"}
                aria-expanded={notificationOpen}
                aria-haspopup="dialog"
                onClick={() => setNotificationOpen((open) => !open)}
              >
                <Bell size={19} />
                {unreadNotificationCount > 0 && <i aria-hidden="true">{unreadNotificationCount > 9 ? "9+" : unreadNotificationCount}</i>}
              </button>
              {notificationOpen && (
                <>
                  <button type="button" className="notification-layer" aria-label="关闭通知" onClick={() => setNotificationOpen(false)} />
                  <div className="notification-panel" role="dialog" aria-label="通知中心">
                    <div className="notification-head">
                      <div>
                        <b>通知</b>
                        <span>
                          {unreadNotificationCount > 0
                            ? `${unreadNotificationCount} 条待你处理 · 共 ${openCount} 笔进行中`
                            : `${openCount} 笔付款正在处理中`}
                        </span>
                      </div>
                      {notificationItems.some((item) => item.unread) && (
                        <button type="button" onClick={markAllNotificationsRead}>全部已读</button>
                      )}
                    </div>
                    <div className="notification-list">
                      {notificationItems.length > 0 ? notificationItems.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={item.unread ? "unread" : ""}
                          onClick={() => openNotificationPayment(item)}
                        >
                          <span className={`notification-status ${item.status.toLowerCase()}`}><i /></span>
                          <span>
                            <b>{item.title}</b>
                            <em>{item.description}</em>
                            <small>{item.meta}</small>
                          </span>
                          {item.unread && <strong>新</strong>}
                        </button>
                      )) : (
                        <div className="notification-empty">
                          <CheckCircle2 size={22} />
                          <b>暂无待处理通知</b>
                          <span>创建或推进付款后，相关事项会出现在这里</span>
                        </div>
                      )}
                    </div>
                    <button type="button" className="notification-footer" onClick={() => { setNotificationOpen(false); navigate("payments", "PENDING"); }}>
                      查看全部待处理<ArrowRight size={15} />
                    </button>
                  </div>
                </>
              )}
            </div>
            <button className="user-switch" onClick={() => setProfileOpen(true)} aria-label="修改个人资料"><div className="avatar small">{initials(currentUserName)}</div><span>{currentUserName}</span><ChevronDown size={14} /></button>
          </div>
        </header>

        {page === "dashboard" && (
          <Dashboard currentUser={currentUserName} payments={payments} accounts={accounts} counts={counts} totals={totals} canCreate onNavigate={navigate} onSelect={(id) => { setPage("payments"); openPaymentDetail(id); }} onCreate={() => { setPage("payments"); openNewPayment(); }} />
        )}

        {page === "payments" && (
          <section className="page payments-page">
            <div className="page-heading">
              <div><span className="eyebrow">PAYMENT CENTER</span><h1>付款管理</h1><p>集中处理付款、授权与银行回单，确保每笔资金流转清晰可追溯。</p></div>
              <div className="heading-actions"><button className="button secondary" onClick={exportExcel}><Download size={17} />导出 Excel</button><button className="button primary" onClick={openNewPayment}><Plus size={18} />新增付款</button></div>
            </div>

            <div className="status-tabs" role="tablist">
              <button className={activeStatus === "PENDING" ? "active" : ""} onClick={() => setActiveStatus("PENDING")}><span>待处理事项</span><em>{openCount}</em></button>
              {statusOrder.map((status) => <button key={status} className={`${activeStatus === status ? "active" : ""} ${status.toLowerCase()}`} onClick={() => setActiveStatus(status)}><span>{statusMeta[status].label}</span><em>{counts[status]}</em></button>)}
              <button className={activeStatus === "ALL" ? "active" : ""} onClick={() => setActiveStatus("ALL")}><span>全部</span><em>{payments.length}</em></button>
            </div>

            <div className="filter-bar">
              <div className="search-field"><Search size={18} /><input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="模糊搜索编号、客户、公司、备注…" /></div>
              <ChoiceSelect size="filter" icon={<Filter size={16} />} value={typeFilter} options={[{ value: "ALL", label: "全部类型" }, { value: "EXTERNAL", label: "对外付款" }, { value: "INTERNAL", label: "内部转账" }]} onChange={(value) => setTypeFilter(value as PaymentType | "ALL")} />
              <ChoiceSelect size="filter" icon={<Landmark size={16} />} value={accountFilter === "ALL" ? "ALL" : String(accountFilter)} options={[{ value: "ALL", label: "全部账户" }, ...accounts.filter((account) => account.active).map((account) => ({ value: String(account.id), label: account.name }))]} onChange={(value) => setAccountFilter(value === "ALL" ? "ALL" : Number(value))} />
              <div className="filter-field"><UserRound size={16} /><input value={payeeInput} onChange={(event) => setPayeeInput(event.target.value)} placeholder="收款方" /></div>
              <div className="filter-field company-filter"><Building2 size={16} /><input value={companyInput} onChange={(event) => setCompanyInput(event.target.value)} placeholder="公司名称" /></div>
              <div className="date-range"><CalendarDays size={16} /><input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} aria-label="开始日期" /><span>—</span><input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} aria-label="结束日期" /></div>
              {(searchInput || payeeInput || companyInput || dateFrom || dateTo || typeFilter !== "ALL" || accountFilter !== "ALL" || activeStatus !== "PENDING") && <button className="clear-filter" onClick={() => { setSearchInput(""); setPayeeInput(""); setCompanyInput(""); setSearch(""); setPayeeFilter(""); setCompanyFilter(""); setDateFrom(""); setDateTo(""); setTypeFilter("ALL"); setAccountFilter("ALL"); setActiveStatus("PENDING"); }}>清除</button>}
            </div>

            <div className="payment-workspace">
              <div className="records-card">
                <div className="table-meta"><span>共 <b>{filteredPayments.length}</b> 笔记录</span><span>筛选金额 <b>{money.format(filteredPayments.reduce((sum, item) => sum + item.amount, 0))}</b></span></div>
                <div className="table-scroll">
                  <table>
                    <thead><tr><th>业务编号</th><th>付款信息</th><th>付款账户</th><th>收款方 / 转入账户</th><th className="amount-cell">金额</th><th>当前状态</th><th>处理人</th><th aria-label="更多" /></tr></thead>
                    <tbody>
                      {filteredPayments.map((item) => {
                        const sourceLinked = accountMap.get(item.accountId ?? 0);
                        const targetLinked = accountMap.get(item.transferInAccountId ?? 0);
                        const sourceAccount = item.sourceAccountName || sourceLinked?.name || "—";
                        const sourceMeta = sourceLinked
                          ? `${sourceLinked.bank} · ${maskAccount(sourceLinked.accountNo)}`
                          : item.sourceAccountName === "待定" ? "待定" : "平台账户";
                        const recipient = item.type === "EXTERNAL" ? item.payeeName : targetLinked?.name;
                        const recipientMeta = item.type === "EXTERNAL"
                          ? [item.payeeBank, item.payeeAccount ? maskAccount(item.payeeAccount) : ""].filter(Boolean).join(" · ")
                          : targetLinked
                            ? `${targetLinked.bank} · ${maskAccount(targetLinked.accountNo)}`
                            : "";
                        return <tr key={item.id} className={selectedId === item.id && drawerOpen ? "selected" : ""} onClick={() => openPaymentDetail(item.id)}>
                          <td><b className="business-no">{item.businessNo}</b><span className="subtext">创建于 {item.createdAt.slice(5)}</span></td>
                          <td><span className={`type-badge ${item.type.toLowerCase()}`}>{item.type === "EXTERNAL" ? "对外" : "内部"}</span><span className="date-text">{item.paymentDate}</span></td>
                          <td><b>{sourceAccount}</b><span className="subtext">{sourceMeta}</span></td>
                          <td><b>{recipient || "—"}</b><span className="subtext truncate">{recipientMeta || item.purpose}</span></td>
                          <td className="amount-cell"><b>{money.format(item.amount)}</b></td>
                          <td><span className={`status-pill ${item.status.toLowerCase()}`}><i />{statusMeta[item.status].short}</span></td>
                          <td><span className="handler"><span className="avatar tiny">{item.currentHandler === "—" ? <Check size={12} /> : initials(item.currentHandler)}</span>{item.currentHandler}</span></td>
                          <td><button className="row-menu" aria-label="更多操作" onClick={(event) => { event.stopPropagation(); openPaymentDetail(item.id); }}><MoreHorizontal size={18} /></button></td>
                        </tr>;
                      })}
                    </tbody>
                  </table>
                  {filteredPayments.length === 0 && <div className="empty-state"><Search size={28} /><b>没有找到匹配记录</b><span>试试调整筛选条件或关键词</span></div>}
                </div>
              </div>
            </div>

            {drawerOpen && (
              <>
                <button type="button" className="drawer-scrim" aria-label="关闭详情" onClick={requestCloseDrawer} />
                <aside className={`detail-panel payment-side-drawer ${drawerMode === "new-payment" || drawerMode === "edit-payment" ? "payment-form-drawer" : ""}`} role="dialog" aria-modal="true">
                  {drawerMode === "detail" && selected && (
                    <PaymentDetail
                      payment={selected}
                      accounts={accounts}
                      canEdit={canEditPaymentRecord(currentUser, selected)}
                      canConfirmTransfer={canConfirmTransfer(currentUser, selected, accounts)}
                      canRepeat={canEdit}
                      canDeleteDraft={canEdit && selected.status === "DRAFT"}
                      onClose={requestCloseDrawer}
                      onEdit={openEditPayment}
                      onRepeat={() => openRepeatPayment(selected.id)}
                      onDeleteDraft={() => setDeleteConfirmOpen(true)}
                      onAction={setAction}
                      onDeleteReceipt={requestDeleteReceipt}
                      onPreview={(receipt) => previewFile(`/payments/${selected.id}/receipts/${receipt.id}/preview`)}
                      onDownload={(receipt) => downloadFile(`/payments/${selected.id}/receipts/${receipt.id}/download`, receipt.filename)}
                    />
                  )}
                  {drawerMode === "new-payment" && (
                    <PaymentForm
                      key={repeatSourceId ? `new-from-${repeatSourceId}` : "new-payment"}
                      formRef={paymentFormRef}
                      mode={drawerMode}
                      payment={repeatSource}
                      historyPayments={payments}
                      repeatSourceId={repeatSourceId}
                      accounts={accounts}
                      onSelectHistory={openRepeatPayment}
                      onDirtyChange={setFormDirty}
                      onSubmit={handlePaymentSubmit}
                      onClose={requestCloseDrawer}
                    />
                  )}
                  {drawerMode === "edit-payment" && selected && canEditPaymentRecord(currentUser, selected) && (
                    <PaymentForm
                      key={`edit-${selected.id}`}
                      formRef={paymentFormRef}
                      mode={drawerMode}
                      payment={selected}
                      accounts={accounts}
                      onDirtyChange={setFormDirty}
                      onSubmit={handlePaymentSubmit}
                      onClose={requestCloseDrawer}
                    />
                  )}
                </aside>
              </>
            )}
          </section>
        )}

        {page === "archives" && (
          <ArchivesPage token={authToken} onNotify={notify} onDownload={downloadFile} />
        )}

        {page === "balances" && (
          <BalanceSnapshotsPage
            token={authToken}
            accounts={accounts}
            canManage={canEdit}
            onNotify={notify}
            onDirtyChange={setBalanceDirty}
            onWorkspaceChanged={notifyWorkspaceChanged}
          />
        )}

        {page === "accounts" && (
          <AccountsPage accounts={accounts} payments={payments} users={teamUsers.map((user) => user.name)} canManage={canReview} onCreate={() => { setAccountEditingId(null); setDrawerMode("new-account"); }} onEdit={(id) => { setAccountEditingId(id); setDrawerMode("edit-account"); }} onToggle={toggleAccount} onExportDatabase={exportDatabase} onImportDatabase={requestImportDatabase} databaseFileRef={databaseFileRef} drawerMode={drawerMode} editingId={accountEditingId} onSubmit={handleAccountSubmit} onClose={() => setDrawerMode("detail")} />
        )}
      </section>

      {action && selected && <ActionDialog action={action} payment={selected} onClose={() => setAction(null)} onSubmit={handleActionSubmit} fileRef={fileRef} />}
      {pendingNav && (
        <UnsavedChangesDialog
          onSave={handleUnsavedSaveAndContinue}
          onDiscard={handleUnsavedDiscard}
          onCancel={handleUnsavedCancel}
        />
      )}
      {deleteConfirmOpen && selected && (
        <ConfirmDialog
          title="删除付款草稿"
          description={`确定删除 ${selected.businessNo} 吗？此操作不可恢复。`}
          confirmLabel="确认删除"
          danger
          onCancel={() => setDeleteConfirmOpen(false)}
          onConfirm={deleteDraftPayment}
        />
      )}
      {pendingReceiptDelete && (
        <ConfirmDialog
          title="删除 PDF 回单"
          description={`确定删除附件“${pendingReceiptDelete.filename}”吗？文件将不再显示，但删除人、时间和文件名会保留在操作记录中。`}
          confirmLabel={deletingReceipt ? "正在删除…" : "删除 PDF"}
          danger
          busy={deletingReceipt}
          onCancel={() => setPendingReceiptDelete(null)}
          onConfirm={() => void deleteReceipt()}
        />
      )}
      {pendingBalancePage && (
        <BalanceUnsavedDialog
          onKeepEditing={() => setPendingBalancePage(null)}
          onDiscard={() => {
            const next = pendingBalancePage;
            setPendingBalancePage(null);
            setBalanceDirty(false);
            setPage(next);
          }}
        />
      )}
      {importConfirmOpen && (
        <ConfirmDialog
          title="覆盖导入数据库"
          description="导入会替换现有账户、余额快照、付款和操作记录；用户密码、登录会话与 PDF 文件不会被导入。请先确认已在仓库外完成备份。"
          confirmLabel={importingDatabase ? "正在导入…" : "确认覆盖导入"}
          icon={<Upload size={23} />}
          busy={importingDatabase}
          onCancel={() => {
            if (importingDatabase) return;
            setImportConfirmOpen(false);
            if (databaseFileRef.current) databaseFileRef.current.value = "";
          }}
          onConfirm={() => void importDatabase()}
        />
      )}
      {profileOpen && <ProfileDialog user={currentUser} onClose={() => currentUser.must_change_password ? undefined : setProfileOpen(false)} onSubmit={handleProfileSubmit} onLogout={handleLogout} />}
      {toast && <div className="toast"><CheckCircle2 size={18} />{toast}</div>}
    </main>
  );
}

function Dashboard({ currentUser, payments, accounts, counts, totals, canCreate, onNavigate, onSelect, onCreate }: { currentUser: string; payments: Payment[]; accounts: Account[]; counts: Record<PaymentStatus, number>; totals: Record<PaymentStatus, number>; canCreate: boolean; onNavigate: (page: Page, status?: StatusFilter) => void; onSelect: (id: number) => void; onCreate: () => void }) {
  const accountMap = new Map(accounts.map((account) => [account.id, account]));
  const todayLabel = new Intl.DateTimeFormat("en-US", { weekday: "long", day: "2-digit", month: "long" }).format(new Date()).toUpperCase();
  const openCount = openStatusOrder.reduce((sum, status) => sum + counts[status], 0);
  const openAmount = openStatusOrder.reduce((sum, status) => sum + totals[status], 0);
  const attentionItems = payments.filter((item) => item.status !== "COMPLETED").sort((a, b) => a.paymentDate.localeCompare(b.paymentDate)).slice(0, 16);
  const activityItems = payments
    .flatMap((payment) => payment.logs.map((log) => ({ ...log, payment })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 20);
  const recentDates = Array.from(new Set(payments.map((payment) => payment.paymentDate))).sort().slice(-7);
  const trendItems = recentDates.map((paymentDate) => ({
    paymentDate,
    amount: payments.filter((payment) => payment.paymentDate === paymentDate).reduce((sum, payment) => sum + payment.amount, 0),
  }));
  const trendMax = Math.max(...trendItems.map((item) => item.amount), 1);
  const chartColors: Record<PaymentStatus, string> = {
    DRAFT: "#7a6b85",
    WAITING_TRANSFER: "#d79a24",
    WAITING_AUTHORIZATION: "#7656ad",
    WAITING_PDF: "#4b91b7",
    COMPLETED: "#3d9a75",
  };
  const statusGradient = openStatusOrder.reduce((accumulator, status) => {
    if (counts[status] <= 0) return accumulator;
    const nextCursor = accumulator.cursor + (counts[status] / Math.max(openCount, 1)) * 100;
    return {
      cursor: nextCursor,
      parts: [...accumulator.parts, `${chartColors[status]} ${accumulator.cursor}% ${nextCursor}%`],
    };
  }, { cursor: 0, parts: [] as string[] }).parts.join(", ");
  return <section className="page dashboard-page">
    <div className="dashboard-hero">
      <div><span className="eyebrow">{todayLabel}</span><h1>你好，{currentUser}</h1><p>目前有 <b>{openCount} 笔</b>付款正在处理中，待处理金额共 <b>{money.format(openAmount)}</b>。</p></div>
      {canCreate && <button className="button primary" onClick={onCreate}><Plus size={18} />新增付款</button>}
    </div>

    <div className="metric-grid">
      {statusOrder.map((status, index) => {
        const icons = [Pencil, ArrowUpRight, ShieldCheck, FileText, BadgeCheck];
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
        <div className="chart-heading"><div><span className="chart-kicker">STATUS MIX</span><h2>付款状态分布</h2><p>{openCount} 笔处理中，不含已完成</p></div></div>
        <div className="status-chart-body">
          <div className="donut-chart" style={{ background: statusGradient ? `conic-gradient(${statusGradient})` : "#ece8ef" }}><span><b>{openCount}</b><em>处理中</em></span></div>
          <div className="chart-legend">
            {openStatusOrder.map((status) => <button key={status} onClick={() => onNavigate("payments", status)}><i style={{ background: chartColors[status] }} /><span>{statusMeta[status].label}</span><b>{counts[status]}</b></button>)}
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
              <span className={`attention-status ${item.status.toLowerCase()}`}>{item.status === "DRAFT" ? <Pencil size={17} /> : item.status === "WAITING_TRANSFER" ? <ArrowUpRight size={17} /> : item.status === "WAITING_AUTHORIZATION" ? <ShieldCheck size={17} /> : <FileText size={17} />}</span>
              <span className="attention-main"><b>{recipient}</b><em>{item.businessNo} · {item.purpose}</em></span>
              <span className="attention-date"><b>{item.paymentDate.slice(5).replace("-", "月")}日</b><em>付款日期</em></span>
              <strong>{money.format(item.amount)}</strong><ChevronRight size={17} />
            </button>;
          })}
          {attentionItems.length < 16 && <div className="attention-clear"><span><CheckCircle2 size={22} /></span><div><b>其余记录均已完成</b><em>当前只有 {attentionItems.length} 笔付款需要继续处理</em></div></div>}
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

function PaymentDetail({ payment, accounts, canEdit, canConfirmTransfer, canRepeat, canDeleteDraft, onClose, onEdit, onRepeat, onDeleteDraft, onAction, onDeleteReceipt, onPreview, onDownload }: { payment: Payment; accounts: Account[]; canEdit: boolean; canConfirmTransfer: boolean; canRepeat: boolean; canDeleteDraft: boolean; onClose: () => void; onEdit: () => void; onRepeat: () => void; onDeleteDraft: () => void; onAction: (action: ActionType) => void; onDeleteReceipt: (id: number) => void; onPreview: (receipt: Receipt) => void; onDownload: (receipt: Receipt) => void }) {
  const accountMap = new Map(accounts.map((account) => [account.id, account]));
  const linkedSourceAccount = accountMap.get(payment.accountId ?? 0);
  const recipientAccount = accountMap.get(payment.transferInAccountId ?? 0);
  const sourceAccount = payment.sourceAccountName || linkedSourceAccount?.name || "未填写";
  const sourceIsPending = !linkedSourceAccount && payment.sourceAccountName === "待定";
  // 详情里展示完整账号，后续执行付款的人需要对照转账。
  const sourceBank = linkedSourceAccount?.bank || (sourceIsPending ? "待定" : payment.sourceAccountName ? "平台账户" : "账户信息待补充");
  const sourceNo = linkedSourceAccount?.accountNo || (sourceIsPending ? "待定" : undefined);
  const progressStatuses: PaymentStatus[] = payment.type === "INTERNAL" ? ["DRAFT", "WAITING_TRANSFER", "WAITING_AUTHORIZATION", "COMPLETED"] : statusOrder;
  const stepIndex = Math.max(0, progressStatuses.indexOf(payment.status));
  const recipient = payment.type === "EXTERNAL" ? payment.payeeName : recipientAccount?.name;
  const recipientBank = payment.type === "EXTERNAL"
    ? (payment.payeeBank || "收款银行未填写")
    : recipientAccount?.bank || (payment.transferInAccountId ? `关联账户 #${payment.transferInAccountId}` : "账户信息待补充");
  const recipientNo = payment.type === "EXTERNAL" ? payment.payeeAccount : recipientAccount?.accountNo;
  const recipientInactive = payment.type === "INTERNAL" && Boolean(recipientAccount && !recipientAccount.active);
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

      <section className="detail-section payment-info-section">
        <div className="section-title"><h3>付款信息</h3>{canEdit && <button onClick={onEdit}><Pencil size={15} />编辑</button>}</div>
        <div className="detail-overview">
          <div className="amount-hero"><span>付款金额</span><strong>{money.format(payment.amount)}</strong><em>{payment.type === "EXTERNAL" ? "对外付款" : "账户间内部转账"}</em></div>
          <dl className="detail-grid key-facts">
            <div><dt>付款日期</dt><dd>{payment.paymentDate}</dd></div>
            <div><dt>录入人</dt><dd>{payment.createdBy}</dd></div>
            <div className="full"><dt>付款用途</dt><dd>{payment.purpose}</dd></div>
            {payment.note && <div className="full"><dt>备注</dt><dd>{payment.note}</dd></div>}
          </dl>
        </div>
        <div className="account-route">
          <article className="route-card">
            <span>转出账户</span>
            <b>{sourceAccount}</b>
            <dl className="route-fields">
              <div><dt>开户银行</dt><dd>{sourceBank}</dd></div>
              <div><dt>账号</dt><dd className="account-no">{fullAccount(sourceNo)}</dd></div>
            </dl>
          </article>
          <ArrowRight size={22} />
          <article className="route-card route-card-payee">
            <span>{payment.type === "EXTERNAL" ? "收款方" : "转入账户"}</span>
            <b>{recipient || "未填写"}</b>
            {recipientInactive && <small className="route-flag">已停用</small>}
            <dl className="route-fields">
              <div><dt>开户银行</dt><dd>{recipientBank}</dd></div>
              <div><dt>账号</dt><dd className="account-no">{fullAccount(recipientNo)}</dd></div>
            </dl>
          </article>
        </div>
      </section>

      {payment.type === "INTERNAL" ? <section className="detail-section">
        <div className="section-title"><h3>银行回单</h3><span className="file-count">无需上传</span></div>
        <div className="empty-file"><ShieldCheck size={21} /><span><b>内部转账无需 PDF 回单</b><em>授权确认后系统将直接完成本笔转账</em></span></div>
      </section> : <section className="detail-section">
        <div className="section-title">
          <h3>银行回单</h3>
          <div className="section-title-meta">
            <span className="file-count">{payment.receipts.length} 个文件</span>
            {canEdit && (payment.status === "WAITING_PDF" || payment.status === "COMPLETED") && (
              <button type="button" onClick={() => onAction("upload")}><Upload size={15} />上传</button>
            )}
          </div>
        </div>
        {payment.receipts.length > 0 ? (
          <div className="file-list">
            {payment.receipts.map((file) => (
              <div key={file.id} className="file-item">
                <span className="pdf-icon">PDF</span>
                <span><b>{file.filename}</b><em>{file.size} · {file.uploadedBy} 上传于 {file.uploadedAt}</em></span>
                <button type="button" aria-label="预览" onClick={() => onPreview(file)}><Eye size={16} /></button>
                <button type="button" aria-label="下载" onClick={() => onDownload(file)}><Download size={16} /></button>
                {canEdit && (payment.status === "WAITING_PDF" || payment.status === "COMPLETED") && (
                  <button type="button" aria-label="删除" onClick={() => onDeleteReceipt(file.id)}><Trash2 size={16} /></button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-file">
            <Paperclip size={21} />
            <span>
              <b>{payment.status === "COMPLETED" ? "本记录未附 PDF" : "尚未上传银行回单"}</b>
              <em>
                {payment.status === "WAITING_PDF"
                  ? "可以上传 PDF，也可以直接选择跳过并完成"
                  : payment.status === "COMPLETED"
                    ? "有编辑权限时可补充或删除 PDF 附件"
                    : "PDF 为可选附件，可在回单阶段上传或跳过"}
              </em>
            </span>
          </div>
        )}
      </section>}

      <section className="detail-section log-section">
        <div className="section-title"><h3>操作记录</h3><span className="file-count">{payment.logs.length} 条</span></div>
        <div className="timeline">{[...payment.logs].reverse().map((log, index) => <div key={`${log.at}-${index}`}><span className="timeline-dot"><Check size={11} /></span><span><b>{log.action}</b><em>{log.operator} · {log.at}</em>{log.note && <small>{log.note}</small>}</span></div>)}</div>
      </section>
    </div>
    <div className="panel-actions">
      {payment.status === "DRAFT" && <button className="button primary grow" onClick={() => onAction("submit")}><ArrowRight size={18} />创建订单</button>}
      {payment.status === "WAITING_TRANSFER" && canConfirmTransfer && <button className="button primary grow" onClick={() => onAction("transfer")}><ArrowUpRight size={18} />确认转账</button>}
      {payment.status === "WAITING_AUTHORIZATION" && <button className="button primary grow" onClick={() => onAction("authorize")}><ShieldCheck size={18} />{payment.type === "INTERNAL" ? "确认授权并完成" : "确认授权"}</button>}
      {payment.type === "EXTERNAL" && payment.status === "WAITING_PDF" && <button className="button secondary grow" onClick={() => onAction("upload")}><Upload size={18} />上传 PDF</button>}
      {payment.type === "EXTERNAL" && payment.status === "WAITING_PDF" && <button className="button primary grow" onClick={() => onAction("complete")}><CheckCircle2 size={18} />{payment.receipts.length ? "确认完成" : "跳过 PDF 并完成"}</button>}
      {payment.type === "EXTERNAL" && payment.status === "COMPLETED" && canEdit && <button className="button secondary grow" onClick={() => onAction("upload")}><Upload size={18} />补充 PDF</button>}
      {payment.status === "COMPLETED" && canEdit && <button className="button secondary grow" onClick={() => onAction("uncomplete")}><RotateCcw size={17} />取消完成</button>}
      {canRepeat && <button className={`button secondary ${payment.status === "COMPLETED" ? "grow" : ""}`} onClick={onRepeat}><CopyPlus size={17} />重复订单</button>}
      {payment.status !== "DRAFT" && payment.status !== "COMPLETED" && <button className="button secondary" onClick={() => onAction("return")}><ArrowLeft size={17} />退回</button>}
      {canDeleteDraft && <button className="button danger-outline" onClick={onDeleteDraft}><Trash2 size={17} />删除草稿</button>}
    </div>
  </>;
}

function lastMonthParts() {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return { year: last.getFullYear(), month: last.getMonth() + 1 };
}

function monthInputValue(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function ArchivesPage({ token, onNotify, onDownload }: { token: string; onNotify: (message: string) => void; onDownload: (path: string, filename: string) => Promise<void> }) {
  const initial = lastMonthParts();
  const [archives, setArchives] = useState<PaymentArchive[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [periodType, setPeriodType] = useState<ArchivePeriodType>("MONTH");
  const [year, setYear] = useState(initial.year);
  const [month, setMonth] = useState(initial.month);
  const [quarter, setQuarter] = useState(Math.ceil(initial.month / 3));
  const [dateFrom, setDateFrom] = useState(`${monthInputValue(initial.year, initial.month)}-01`);
  const [dateTo, setDateTo] = useState(() => {
    const end = new Date(initial.year, initial.month, 0);
    return `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, "0")}-${String(end.getDate()).padStart(2, "0")}`;
  });
  const years = useMemo(() => {
    const current = new Date().getFullYear();
    return Array.from({ length: current - 2019 }, (_, index) => current - index);
  }, []);
  const archiveNotifyRef = useRef(onNotify);

  useEffect(() => {
    archiveNotifyRef.current = onNotify;
  }, [onNotify]);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Record<string, unknown>[]>("/archives", token, { signal: controller.signal })
      .then((items) => {
        if (!controller.signal.aborted) setArchives(items.map(apiArchive));
      })
      .catch((error) => {
        if (!controller.signal.aborted) archiveNotifyRef.current(error instanceof Error ? error.message : "加载归档失败");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token]);

  async function handleGenerate() {
    setGenerating(true);
    try {
      const created = await apiRequest<Record<string, unknown>>("/archives", token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          period_type: periodType,
          year: periodType === "CUSTOM" ? undefined : year,
          month: periodType === "MONTH" ? month : undefined,
          quarter: periodType === "QUARTER" ? quarter : undefined,
          date_from: periodType === "CUSTOM" ? dateFrom : undefined,
          date_to: periodType === "CUSTOM" ? dateTo : undefined,
        }),
      });
      const archive = apiArchive(created);
      setArchives((items) => [archive, ...items.filter((item) => item.id !== archive.id)]);
      onNotify(`已生成 ${archive.period_label} 的付款记录和支付报告`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "生成归档失败");
    } finally {
      setGenerating(false);
    }
  }

  return <section className="page archives-page">
    <div className="page-heading">
      <div>
        <span className="eyebrow">MONTHLY ARCHIVE</span>
        <h1>月度归档</h1>
        <p>每月 10 日自动导出上一自然月的付款记录和支付报告；也可以按月份、季度、年度或自定义区间重新整理。</p>
      </div>
    </div>

    <div className="archive-generate-card">
      <div>
        <h2>选择时间维度</h2>
        <p>记录保留每笔付款的原始字段；报告分别按付款方和付款类型汇总金额与笔数。</p>
      </div>
      <div className="archive-dimension" role="tablist" aria-label="时间维度">
        {([
          ["MONTH", "按月"],
          ["QUARTER", "按季"],
          ["YEAR", "按年"],
          ["CUSTOM", "自定义"],
        ] as const).map(([value, label]) => (
          <button key={value} type="button" className={periodType === value ? "active" : ""} onClick={() => setPeriodType(value)}>{label}</button>
        ))}
      </div>
      <div className="archive-period-fields">
        {periodType !== "CUSTOM" && (
          <label className="select-field">
            <CalendarDays size={16} />
            <select value={year} onChange={(event) => setYear(Number(event.target.value))} aria-label="年份">
              {years.map((item) => <option key={item} value={item}>{item} 年</option>)}
            </select>
            <ChevronDown size={14} />
          </label>
        )}
        {periodType === "MONTH" && (
          <label className="select-field">
            <CalendarRange size={16} />
            <select value={month} onChange={(event) => setMonth(Number(event.target.value))} aria-label="月份">
              {Array.from({ length: 12 }, (_, index) => index + 1).map((item) => <option key={item} value={item}>{item} 月</option>)}
            </select>
            <ChevronDown size={14} />
          </label>
        )}
        {periodType === "QUARTER" && (
          <label className="select-field">
            <CalendarRange size={16} />
            <select value={quarter} onChange={(event) => setQuarter(Number(event.target.value))} aria-label="季度">
              <option value={1}>第一季度</option>
              <option value={2}>第二季度</option>
              <option value={3}>第三季度</option>
              <option value={4}>第四季度</option>
            </select>
            <ChevronDown size={14} />
          </label>
        )}
        {periodType === "CUSTOM" && (
          <div className="date-range archive-date-range">
            <CalendarDays size={16} />
            <input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} aria-label="开始日期" />
            <span>—</span>
            <input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} aria-label="结束日期" />
          </div>
        )}
        <button className="button primary" type="button" disabled={generating} onClick={() => void handleGenerate()}>
          <FileText size={17} />{generating ? "正在生成…" : "生成记录和报告"}
        </button>
      </div>
    </div>

    {loading ? (
      <div className="empty-state"><Clock3 size={28} /><b>正在整理归档</b><span>系统会同时检查是否已到每月 10 日的自动导出时间</span></div>
    ) : archives.length === 0 ? (
      <div className="empty-state"><CalendarRange size={28} /><b>还没有导出记录</b><span>到每月 10 日会自动生成上月归档，也可以先按上面的时间维度手动生成</span></div>
    ) : (
      <div className="archive-list">
        {archives.map((archive) => (
          <article key={archive.id} className="archive-card">
            <div className="archive-card-head">
              <div>
                <span className={`archive-source ${archive.source.toLowerCase()}`}>{archive.source === "AUTO" ? "自动导出" : "手动生成"}</span>
                <h3>{archive.period_label}</h3>
                <p>{archive.date_from} 至 {archive.date_to} · {archive.created_by} · {archive.created_at.slice(0, 16)}</p>
              </div>
              <div className="archive-card-stats">
                <span><b>{archive.payment_count}</b><em>笔记录</em></span>
                <span><b>{money.format(archive.total_amount)}</b><em>合计金额</em></span>
              </div>
            </div>
            <div className="archive-summary-grid">
              <div>
                <h4>按付款方</h4>
                {archive.payer_summary.length === 0 ? <p className="archive-empty-hint">该区间没有可汇总的付款方</p> : (
                  <table>
                    <thead><tr><th>付款方</th><th>笔数</th><th>金额</th></tr></thead>
                    <tbody>
                      {archive.payer_summary.map((row) => (
                        <tr key={row.payer}><td>{row.payer}</td><td>{row.count}</td><td>{money.format(row.amount)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div>
                <h4>按付款类型</h4>
                <table>
                  <thead><tr><th>类型</th><th>笔数</th><th>金额</th></tr></thead>
                  <tbody>
                    {archive.type_summary.map((row) => (
                      <tr key={row.payment_type}><td>{row.label}</td><td>{row.count}</td><td>{money.format(row.amount)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="archive-card-actions">
              <button type="button" className="button secondary" onClick={() => void onDownload(`/archives/${archive.id}/record.xlsx`, archive.record_filename)}>
                <Download size={16} />下载记录<span>{formatFileSize(archive.record_size_bytes)}</span>
              </button>
              <button type="button" className="button secondary" onClick={() => void onDownload(`/archives/${archive.id}/report.xlsx`, archive.report_filename)}>
                <Download size={16} />下载报告<span>{formatFileSize(archive.report_size_bytes)}</span>
              </button>
            </div>
          </article>
        ))}
      </div>
    )}
  </section>;
}

function accountOptionLabel(account: Account) {
  return `${account.name} · ${account.bank} · ${maskAccount(account.accountNo)}${account.active ? "" : " · 已停用"}`;
}

type ChoiceOption = { value: string; label: string; group?: string };

/** 自定义下拉：避免 Linux/Chromium 原生 select 第一次点击误选第一项，也避免 label 包裹 select 时点箭头会切到下一项。 */
function ChoiceSelect({ name, value, options, placeholder, icon, disabled, size = "field", onChange }: {
  name?: string;
  value: string;
  options: ChoiceOption[];
  placeholder?: string;
  icon?: ReactNode;
  disabled?: boolean;
  size?: "field" | "filter";
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuStyle, setMenuStyle] = useState<Record<string, number>>({});
  const selected = options.find((option) => option.value === value);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const maxHeight = Math.min(320, window.innerHeight - 24);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
    const width = Math.max(rect.width, size === "filter" ? 180 : 240);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setMenuStyle(openUp
      ? { left, width, bottom: window.innerHeight - rect.top + 4, maxHeight: Math.min(maxHeight, Math.max(0, spaceAbove)) }
      : { left, width, top: rect.bottom + 4, maxHeight: Math.min(maxHeight, Math.max(0, spaceBelow)) });
  }, [open, options, size, value]);

  useEffect(() => {
    if (!open) return;
    function close() { setOpen(false); }
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      close();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    function onScroll(event: Event) {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      close();
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  const menu = open && !disabled ? createPortal(
    <div ref={menuRef} className="choice-select-menu" role="listbox" style={{
      left: menuStyle.left, width: menuStyle.width, top: menuStyle.top, bottom: menuStyle.bottom, maxHeight: menuStyle.maxHeight,
    }}>
      {options.map((option, index) => {
        const showGroup = option.group && option.group !== options[index - 1]?.group;
        return (
          <div key={option.value}>
            {showGroup && <div className="choice-select-group">{option.group}</div>}
            <button
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={option.value === value ? "selected" : ""}
              onMouseDown={(event) => { event.preventDefault(); onChange(option.value); setOpen(false); }}
              onClick={(event) => { if (event.detail === 0) { onChange(option.value); setOpen(false); } }}
            >{option.label}</button>
          </div>
        );
      })}
      {options.length === 0 && <div className="choice-select-empty">暂无可选项</div>}
    </div>,
    document.body,
  ) : null;

  return (
    <div className={`choice-select ${size} ${open ? "open" : ""}`} ref={wrapRef}>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <button type="button" ref={triggerRef} className="choice-select-trigger" aria-haspopup="listbox" aria-expanded={open} disabled={disabled} onClick={() => { if (!disabled) setOpen((current) => !current); }}>
        {icon}
        <span className={selected ? "" : "placeholder"}>{selected?.label ?? placeholder ?? "请选择"}</span>
        <ChevronDown size={size === "filter" ? 14 : 15} />
      </button>
      {menu}
    </div>
  );
}

function initialSourceSelection(payment?: Payment): SourceAccountSelection {
  if (payment?.accountId) return payment.accountId;
  if (payment?.type === "EXTERNAL" && payment.sourceAccountName === "待定") return "PENDING";
  return "";
}

function historyPaymentLabel(item: Payment, accounts: Account[]) {
  const counterpart = item.type === "EXTERNAL"
    ? (item.payeeName || "未填收款方")
    : (accounts.find((account) => account.id === item.transferInAccountId)?.name || "内部转账");
  return `${item.paymentDate} · ${counterpart} · ${money.format(item.amount)} · ${item.businessNo}`;
}

function historyPaymentOptions(payments: Payment[], accounts: Account[]): ChoiceOption[] {
  const byDate = (left: Payment, right: Payment) => right.paymentDate.localeCompare(left.paymentDate) || right.id - left.id;
  const completed = payments.filter((item) => item.status === "COMPLETED").sort(byDate).slice(0, 40);
  const others = payments.filter((item) => item.status !== "COMPLETED").sort(byDate).slice(0, 12);
  return [
    ...completed.map((item) => ({ value: String(item.id), label: historyPaymentLabel(item, accounts), group: "已完成订单" })),
    ...others.map((item) => ({ value: String(item.id), label: historyPaymentLabel(item, accounts), group: "其他付款" })),
  ];
}

function PaymentForm({ formRef, mode, payment, historyPayments = [], repeatSourceId = null, accounts, onSelectHistory, onDirtyChange, onSubmit, onClose }: {
  formRef: RefObject<HTMLFormElement | null>;
  mode: DrawerMode;
  payment?: Payment;
  historyPayments?: Payment[];
  repeatSourceId?: number | null;
  accounts: Account[];
  onSelectHistory?: (id: number) => void;
  onDirtyChange: (dirty: boolean) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
}) {
  const [type, setType] = useState<PaymentType>(payment?.type ?? "EXTERNAL");
  const [sourceAccountId, setSourceAccountId] = useState<SourceAccountSelection>(initialSourceSelection(payment));
  const [transferTargetId, setTransferTargetId] = useState<number | "">(payment?.transferInAccountId ?? "");
  const selectedSourceAccountId = typeof sourceAccountId === "number" ? sourceAccountId : undefined;
  const isRepeat = mode === "new-payment" && Boolean(payment);
  // 重开编辑时保留本单已选转出/转入账户（含停用），避免对方账户从下拉中消失。
  const selectableAccounts = accounts.filter((account) => (
    account.active
    || account.id === payment?.accountId
    || account.id === payment?.transferInAccountId
  ));
  const internalTargetAccounts = selectableAccounts.filter((account) => account.id !== selectedSourceAccountId);
  const sourceMissing = selectedSourceAccountId !== undefined && !selectableAccounts.some((account) => account.id === selectedSourceAccountId);
  const targetMissing = Boolean(type === "INTERNAL" && transferTargetId && !internalTargetAccounts.some((account) => account.id === transferTargetId));
  const missingSource = sourceMissing && selectedSourceAccountId !== undefined ? accounts.find((account) => account.id === selectedSourceAccountId) : undefined;
  const missingTarget = targetMissing && transferTargetId !== "" ? accounts.find((account) => account.id === transferTargetId) : undefined;
  const sourceOptions: ChoiceOption[] = [
    ...(type === "EXTERNAL" ? [{ value: "PENDING", label: "待定" }] : []),
    ...(sourceMissing && selectedSourceAccountId !== undefined ? [{ value: String(selectedSourceAccountId), label: missingSource ? accountOptionLabel(missingSource) : `${payment?.sourceAccountName || `账户 #${selectedSourceAccountId}`} · 当前记录` }] : []),
    ...selectableAccounts.map((account) => ({ value: String(account.id), label: accountOptionLabel(account), group: "常用银行账户" })),
  ];
  const targetOptions: ChoiceOption[] = [
    ...(targetMissing && transferTargetId !== "" ? [{ value: String(transferTargetId), label: missingTarget ? accountOptionLabel(missingTarget) : `账户 #${transferTargetId} · 当前记录` }] : []),
    ...internalTargetAccounts.map((account) => ({ value: String(account.id), label: accountOptionLabel(account), group: "常用银行账户" })),
  ];
  const historyOptions = historyPaymentOptions(historyPayments, accounts);
  const templateAccount = selectedSourceAccountId ? accounts.find((account) => account.id === selectedSourceAccountId) : undefined;
  const templateAccountInactive = Boolean(isRepeat && templateAccount && !templateAccount.active);
  const unmappedSourceName = Boolean(
    isRepeat
    && payment
    && payment.type === "EXTERNAL"
    && !payment.accountId
    && payment.sourceAccountName
    && payment.sourceAccountName !== "待定"
    && sourceAccountId === "",
  );
  const sourceHelp = templateAccountInactive
    ? "原转出账户已停用，请改选可用账户后再保存。"
    : unmappedSourceName
      ? `原付款账户为「${payment?.sourceAccountName}」，请重新选择平台账户或标记为待定。`
      : type === "EXTERNAL"
        ? "对外付款可选择平台账户，也可以先标记为待定，后续补充。"
        : "内部转账需要关联平台维护的账户。";
  return <form ref={formRef} className="drawer-form" noValidate onSubmit={onSubmit} onInput={() => onDirtyChange(true)} onChange={() => onDirtyChange(true)}>
    <div className="panel-header form-header"><div><span className="eyebrow">{mode === "edit-payment" ? "EDIT PAYMENT" : isRepeat ? "REPEAT PAYMENT" : "NEW PAYMENT"}</span><h2>{mode === "edit-payment" ? "编辑付款记录" : isRepeat ? "重复历史订单" : "新增付款记录"}</h2><p>{mode === "edit-payment" ? `${payment?.businessNo} · 所有字段与流程状态均可修改` : isRepeat ? `已带入 ${payment?.businessNo} 的账户、金额、用途和收款信息。付款日期为今天，保存后生成未开始的草稿。` : "填写基础信息后保存，后续可随时继续修改"}</p></div><button type="button" className="icon-button panel-close" onClick={onClose}><X size={19} /></button></div>
    <div className="panel-scroll form-scroll">
      {mode === "new-payment" && historyOptions.length > 0 && onSelectHistory && (
        <div className="form-section">
          <div className="form-section-heading">
            <div><h3>从历史订单带入</h3><p>选择一笔已完成或其他历史付款，复制账户、金额、用途和收款信息。</p></div>
          </div>
          <div className="field">
            <span>历史订单</span>
            <ChoiceSelect
              icon={<History size={17} />}
              value={repeatSourceId ? String(repeatSourceId) : ""}
              placeholder="选择要重复的历史订单"
              options={historyOptions}
              onChange={(value) => {
                const id = Number(value);
                if (!id || id === repeatSourceId) return;
                onSelectHistory(id);
              }}
            />
            <small className="field-help">不会改动原订单；回单和流程进度不会带入。</small>
          </div>
        </div>
      )}
      <div className="form-section"><h3>付款类型</h3><div className="segmented"><label className={type === "EXTERNAL" ? "active" : ""}><input type="radio" name="type" value="EXTERNAL" checked={type === "EXTERNAL"} onChange={() => setType("EXTERNAL")} /><Building2 size={18} /><span><b>对外付款</b><em>转出账户可选常用银行或待定，收款方自由填写</em></span></label><label className={type === "INTERNAL" ? "active" : ""}><input type="radio" name="type" value="INTERNAL" checked={type === "INTERNAL"} onChange={() => { setType("INTERNAL"); if (sourceAccountId === "PENDING") setSourceAccountId(""); }} /><ArrowRight size={18} /><span><b>内部转账</b><em>从常用银行账户中选择</em></span></label></div></div>
      <div className="form-section"><h3>通用信息</h3><div className="form-grid">
        <label><span>付款日期 <i>*</i></span><div className="input-wrap"><CalendarDays size={17} /><input required name="paymentDate" type="date" defaultValue={mode === "edit-payment" ? (payment?.paymentDate ?? todayISODate()) : todayISODate()} /></div></label>
        <label><span>付款金额 <i>*</i></span><div className="input-wrap"><CircleDollarSign size={17} /><input required name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" defaultValue={payment?.amount} /></div></label>
        <div className="field full"><span>转出账户 <i>*</i></span><ChoiceSelect name="accountId" icon={<Landmark size={17} />} value={sourceAccountId === "" ? "" : String(sourceAccountId)} placeholder={type === "EXTERNAL" ? "选择具体账户或待定" : "选择平台银行账户"} options={sourceOptions} onChange={(value) => { const nextId: SourceAccountSelection = value === "PENDING" ? "PENDING" : value ? Number(value) : ""; setSourceAccountId(nextId); if (typeof nextId === "number" && transferTargetId === nextId) setTransferTargetId(""); onDirtyChange(true); }} /><small className={`field-help ${templateAccountInactive || unmappedSourceName ? "warning" : ""}`}>{sourceHelp}</small></div>
        <label className="full"><span>付款用途 <i>*</i></span><div className="input-wrap align-start"><FileText size={17} /><textarea className="resize-none" required name="purpose" rows={2} placeholder="简要说明这笔付款的业务用途" defaultValue={payment?.purpose} /></div></label>
        {mode === "edit-payment" && <label className="full"><span>流程状态 <i>*</i></span><div className="input-wrap"><RotateCcw size={17} /><select required name="status" defaultValue={payment?.status}>{statusOrder.map((status) => <option key={status} value={status}>{statusMeta[status].label}</option>)}</select><ChevronDown size={15} /></div><small className="field-help">可直接切换到任意状态，修改会写入操作记录。</small></label>}
      </div></div>
      {type === "EXTERNAL" ? <div className="form-section account-entry-section"><div className="form-section-heading"><div><h3>外部收款账户</h3><p>外部账户不受平台账户列表限制，可自由填写。</p></div><span className="entry-mode external">自由填写</span></div><div className="form-grid">
        <label className="full"><span>收款方名称 <i>*</i></span><div className="input-wrap"><Building2 size={17} /><input required name="payeeName" placeholder="请输入完整企业或个人名称" defaultValue={payment?.payeeName} /></div></label>
        <label><span>收款银行 <i>*</i></span><div className="input-wrap"><Landmark size={17} /><input required name="payeeBank" placeholder="银行及开户支行" defaultValue={payment?.payeeBank} /></div></label>
        <label><span>收款账号 <i>*</i></span><div className="input-wrap"><CreditCard size={17} /><input required name="payeeAccount" inputMode="numeric" placeholder="请输入银行账号" defaultValue={payment?.payeeAccount} /></div></label>
      </div></div> : <div className="form-section account-entry-section"><div className="form-section-heading"><div><h3>内部转入账户</h3><p>从平台维护的常用银行账户中选择；重开本单时会保留已选对方账户。</p></div><span className="entry-mode internal">下拉选择</span></div><div className="field"><span>转入账户 <i>*</i></span><ChoiceSelect name="transferInAccountId" icon={<Landmark size={17} />} value={transferTargetId === "" ? "" : String(transferTargetId)} placeholder={sourceAccountId ? "选择转入账户" : "请先选择转出账户"} options={targetOptions} onChange={(value) => { setTransferTargetId(value ? Number(value) : ""); onDirtyChange(true); }} /><small className="field-help">已自动排除当前转出账户；已保存的对方账户始终可见。</small></div></div>}
      <div className="form-section"><label><span>备注</span><div className="input-wrap align-start"><Pencil size={17} /><textarea className="resize-none" name="note" rows={3} placeholder="选填，可补充付款要求或注意事项" defaultValue={payment?.note} /></div></label></div>
      <div className="security-note"><ShieldCheck size={18} /><span><b>信息安全</b><em>请勿填写网银密码、U 盾密码或短信验证码。</em></span></div>
    </div>
    <div className="panel-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className="button primary grow"><CheckCircle2 size={18} />{mode === "edit-payment" ? "保存修改" : isRepeat ? "保存为新草稿" : "保存记录"}</button></div>
  </form>;
}

function normalizeBalanceInput(value: string) {
  return value.trim().replace(/[\s,，¥￥]/g, "").replaceAll("。", ".");
}

function validateBalanceInput(value: string) {
  const normalized = normalizeBalanceInput(value);
  if (!normalized) return "请输入该账户在统计日的余额";
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(normalized)) return "请输入数字，最多保留两位小数";
  const [integer] = normalized.replace("-", "").split(".");
  if (integer.length > 16) return "余额整数部分不能超过 16 位";
  return "";
}

function displaySnapshotDate(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "short" })
    .format(new Date(`${value}T00:00:00`));
}

function BalanceSnapshotsPage({ token, accounts, canManage, onNotify, onDirtyChange, onWorkspaceChanged }: {
  token: string;
  accounts: Account[];
  canManage: boolean;
  onNotify: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onWorkspaceChanged: () => void;
}) {
  const [selectedDate, setSelectedDate] = useState(todayISODate());
  const [snapshots, setSnapshots] = useState<AccountBalanceSnapshot[]>([]);
  const [summaries, setSummaries] = useState<AccountBalanceDateSummary[]>([]);
  const [values, setValues] = useState<Record<number, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<number, string>>({});
  const [pageError, setPageError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pendingDate, setPendingDate] = useState<string | null>(null);

  const snapshotMap = useMemo(() => new Map(snapshots.map((item) => [item.accountId, item])), [snapshots]);
  const visibleAccounts = useMemo(
    () => accounts.filter((account) => account.active || snapshotMap.has(account.id)),
    [accounts, snapshotMap],
  );
  const enteredCount = visibleAccounts.filter((account) => normalizeBalanceInput(values[account.id] ?? "") !== "").length;
  const liveTotal = visibleAccounts.reduce((sum, account) => {
    const normalized = normalizeBalanceInput(values[account.id] ?? "");
    return validateBalanceInput(normalized) ? sum : sum + Number(normalized);
  }, 0);

  function setDirtyState(next: boolean) {
    setDirty(next);
    onDirtyChange(next);
  }

  async function refreshSummaries(signal?: AbortSignal) {
    const items = await apiRequest<Record<string, unknown>[]>("/account-balances/dates?limit=12", token, { signal });
    if (!signal?.aborted) setSummaries(items.map(apiAccountBalanceDate));
  }

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Record<string, unknown>[]>("/account-balances/dates?limit=12", token, { signal: controller.signal })
      .then((items) => {
        if (!controller.signal.aborted) setSummaries(items.map(apiAccountBalanceDate));
      })
      .catch((error) => {
        if (!controller.signal.aborted) setPageError(error instanceof Error ? error.message : "加载历史统计日期失败");
      });
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Record<string, unknown>[]>(`/account-balances?snapshot_date=${selectedDate}`, token, { signal: controller.signal })
      .then((items) => {
        if (controller.signal.aborted) return;
        const next = items.map(apiAccountBalance);
        setSnapshots(next);
        setValues(Object.fromEntries(next.map((item) => [item.accountId, item.balance])));
        setDirty(false);
        onDirtyChange(false);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setPageError(error instanceof Error ? error.message : "加载账户余额失败");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [selectedDate, token, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    function guardUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", guardUnload);
    return () => window.removeEventListener("beforeunload", guardUnload);
  }, [dirty]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  function requestDateChange(next: string) {
    if (!next || next === selectedDate) return;
    if (dirty) {
      setPendingDate(next);
      return;
    }
    setLoading(true);
    setPageError("");
    setFieldErrors({});
    setSelectedDate(next);
  }

  function handleBalanceChange(accountId: number, value: string) {
    setValues((current) => ({ ...current, [accountId]: value }));
    setFieldErrors((current) => ({ ...current, [accountId]: "" }));
    setPageError("");
    setDirtyState(true);
  }

  async function reloadSelectedDate() {
    if (dirty) return;
    setLoading(true);
    setPageError("");
    try {
      const items = await apiRequest<Record<string, unknown>[]>(`/account-balances?snapshot_date=${selectedDate}`, token);
      const next = items.map(apiAccountBalance);
      setSnapshots(next);
      setValues(Object.fromEntries(next.map((item) => [item.accountId, item.balance])));
      await refreshSummaries();
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "刷新账户余额失败");
    } finally {
      setLoading(false);
    }
  }

  async function saveSnapshot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || saving) return;
    const nextErrors = Object.fromEntries(
      visibleAccounts
        .map((account) => [account.id, validateBalanceInput(values[account.id] ?? "")] as const)
        .filter(([, message]) => message),
    );
    setFieldErrors(nextErrors);
    const firstInvalidId = visibleAccounts.find((account) => nextErrors[account.id])?.id;
    if (firstInvalidId) {
      document.getElementById(`balance-${firstInvalidId}`)?.focus();
      return;
    }

    setSaving(true);
    setPageError("");
    try {
      const result = await apiRequest<Record<string, unknown>[]>(`/account-balances/${selectedDate}`, token, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          balances: visibleAccounts.map((account) => ({
            account_id: account.id,
            balance: normalizeBalanceInput(values[account.id] ?? ""),
            expected_updated_at: snapshotMap.get(account.id)?.updatedAt ?? null,
          })),
        }),
      });
      const next = result.map(apiAccountBalance);
      setSnapshots(next);
      setValues(Object.fromEntries(next.map((item) => [item.accountId, item.balance])));
      setDirtyState(false);
      setFieldErrors({});
      await refreshSummaries();
      onWorkspaceChanged();
      onNotify(`${displaySnapshotDate(selectedDate)}的账户余额已保存`);
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "保存账户余额失败");
    } finally {
      setSaving(false);
    }
  }

  return <section className="page balance-page">
    <div className="page-heading">
      <div><span className="eyebrow">BALANCE LEDGER</span><h1>账户余额快照</h1><p>按统计日期记录每个自有账户的期末余额，用于定期资金盘点与历史回看。</p></div>
      <div className="snapshot-date-control">
        <span><CalendarRange size={16} />统计日期</span>
        <input type="date" value={selectedDate} max={todayISODate()} aria-label="余额统计日期" onChange={(event) => requestDateChange(event.target.value)} />
      </div>
    </div>

    <div className="balance-overview" aria-live="polite">
      <div className="balance-date-seal"><CalendarDays size={21} /><span><em>当前账页</em><b>{displaySnapshotDate(selectedDate)}</b></span></div>
      <div><span>账户合计</span><strong>{money.format(liveTotal)}</strong><em>根据当前输入实时汇总</em></div>
      <div><span>录入进度</span><strong>{enteredCount}<small> / {visibleAccounts.length}</small></strong><em>{enteredCount === visibleAccounts.length && visibleAccounts.length > 0 ? "本日账户已全部填写" : "保存前需补齐全部账户"}</em></div>
      <div><span>记录状态</span><strong className={snapshots.length ? "saved" : "new"}>{snapshots.length ? "已记录" : "待创建"}</strong><em>{snapshots.length ? `最近由 ${snapshots[0]?.updatedBy} 更新` : "选择历史日期也可补录"}</em></div>
    </div>

    {pageError && <div className="balance-alert" role="alert"><ShieldCheck size={18} /><span><b>暂时无法完成操作</b><em>{pageError}</em></span><button type="button" disabled={dirty || loading} onClick={() => void reloadSelectedDate()}>重新加载</button></div>}
    {!canManage && <div className="balance-readonly-note"><ShieldCheck size={17} /><span>当前为只读视图。完成初始密码修改后即可录入与修订余额快照。</span></div>}

    <div className="balance-workspace">
      <form className="balance-ledger-card" noValidate aria-busy={loading || saving} onSubmit={saveSnapshot}>
        <div className="balance-ledger-head"><span>自有账户</span><span>当日余额（人民币）</span><span>记录信息</span></div>
        <div className="balance-ledger-body">
          {loading ? <div className="balance-loading"><Clock3 size={24} /><b>正在加载该日账页</b><span>余额记录加载完成前不会覆盖当前数据</span></div> : visibleAccounts.length === 0 ? (
            <div className="balance-loading"><Landmark size={24} /><b>还没有可统计的自有账户</b><span>请先在“银行账户设置”中新增并启用账户</span></div>
          ) : visibleAccounts.map((account) => {
            const record = snapshotMap.get(account.id);
            const error = fieldErrors[account.id];
            return <div className={`balance-account-row ${!account.active ? "inactive" : ""}`} key={account.id}>
              <div className="balance-account-identity">
                <span className="bank-logo">{account.bank.slice(0, 1)}</span>
                <span><b>{account.name}</b><em>{account.bank} · {maskAccount(account.accountNo)}</em>{!account.active && <small>已停用 · 仅保留历史快照</small>}</span>
              </div>
              <label className={`balance-input-wrap ${error ? "invalid" : ""}`} htmlFor={`balance-${account.id}`}>
                <span aria-hidden="true">¥</span>
                <input
                  id={`balance-${account.id}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={values[account.id] ?? ""}
                  placeholder="0.00"
                  readOnly={!canManage || saving}
                  disabled={loading}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? `balance-error-${account.id}` : undefined}
                  onChange={(event) => handleBalanceChange(account.id, event.target.value)}
                />
                {error && <small id={`balance-error-${account.id}`}>{error}</small>}
              </label>
              <div className="balance-record-meta">
                {record ? <><b>{record.updatedBy}</b><time dateTime={record.updatedAt}>{record.updatedAt.replace("T", " ").slice(0, 16)}</time></> : <><b>尚未记录</b><span>保存后形成日期快照</span></>}
              </div>
            </div>;
          })}
        </div>
        {canManage && <div className="balance-actions">
          <span><ShieldCheck size={16} />同一账户同一天只保留一条记录；再次保存会修订原快照。</span>
          <button type="submit" className="button primary balance-save" disabled={loading || saving || visibleAccounts.length === 0}><Save size={17} />{saving ? "正在保存…" : "保存本日余额"}</button>
        </div>}
      </form>

      <aside className="balance-history" aria-label="最近统计日期">
        <div className="balance-history-head"><History size={18} /><span><b>最近统计</b><em>最多显示 12 个日期</em></span></div>
        <div className="balance-history-list">
          {summaries.length === 0 ? <div className="balance-history-empty"><CalendarRange size={21} /><span>保存第一份余额后，日期会出现在这里</span></div> : summaries.map((summary) => (
            <button type="button" key={summary.snapshotDate} className={summary.snapshotDate === selectedDate ? "active" : ""} aria-current={summary.snapshotDate === selectedDate ? "date" : undefined} onClick={() => requestDateChange(summary.snapshotDate)}>
              <span><b>{summary.snapshotDate}</b><em>{summary.recordedCount} 个账户</em></span>
              <strong>{money.format(summary.totalBalance)}</strong>
            </button>
          ))}
        </div>
      </aside>
    </div>

    {pendingDate && <BalanceUnsavedDialog
      onKeepEditing={() => setPendingDate(null)}
      onDiscard={() => {
        const next = pendingDate;
        setPendingDate(null);
        setDirtyState(false);
        if (next) {
          setLoading(true);
          setPageError("");
          setFieldErrors({});
          setSelectedDate(next);
        }
      }}
    />}
  </section>;
}

function AccountsPage({ accounts, payments, users, canManage, onCreate, onEdit, onToggle, onExportDatabase, onImportDatabase, databaseFileRef, drawerMode, editingId, onSubmit, onClose }: { accounts: Account[]; payments: Payment[]; users: string[]; canManage: boolean; onCreate: () => void; onEdit: (id: number) => void; onToggle: (id: number) => void; onExportDatabase: () => void; onImportDatabase: () => void; databaseFileRef: React.RefObject<HTMLInputElement | null>; drawerMode: DrawerMode; editingId: number | null; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onClose: () => void }) {
  const editing = accounts.find((account) => account.id === editingId);
  return <section className="page accounts-page">
    <div className="page-heading"><div><span className="eyebrow">BANK ACCOUNTS</span><h1>银行账户设置</h1><p>维护付款账户及 U 盾保管信息，平台不会保存任何密码或验证码。</p></div>{canManage && <div className="heading-actions"><input ref={databaseFileRef} type="file" accept="application/json,.json" hidden onChange={onImportDatabase} /><button className="button secondary" onClick={onExportDatabase}><Download size={17} />导出数据库</button><button className="button secondary" onClick={() => databaseFileRef.current?.click()}><Upload size={17} />导入数据库</button><button className="button primary" onClick={onCreate}><Plus size={18} />新增账户</button></div>}</div>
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
          <div className="account-actions">{canManage && <><button onClick={() => onEdit(account.id)}><Pencil size={16} />编辑</button><button onClick={() => onToggle(account.id)}>{account.active ? "停用" : "启用"}</button></>}</div>
        </div>)}
        <div className="account-footnote"><ShieldCheck size={17} /><span>账户被付款记录或余额快照使用后不能删除，可通过“停用”保留历史关联。</span></div>
      </div>
      {(drawerMode === "new-account" || drawerMode === "edit-account") && <aside className="detail-panel account-drawer"><AccountForm account={editing} mode={drawerMode} users={users} onSubmit={onSubmit} onClose={onClose} /></aside>}
    </div>
  </section>;
}

function AccountForm({ account, mode, users, onSubmit, onClose }: { account?: Account; mode: DrawerMode; users: string[]; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onClose: () => void }) {
  return <form className="drawer-form" noValidate onSubmit={onSubmit}>
    <div className="panel-header form-header"><div><span className="eyebrow">ACCOUNT PROFILE</span><h2>{mode === "edit-account" ? "编辑银行账户" : "新增银行账户"}</h2><p>仅保存账户识别与保管人信息</p></div><button type="button" className="icon-button panel-close" onClick={onClose}><X size={19} /></button></div>
    <div className="panel-scroll form-scroll">
      <div className="form-section"><h3>基本信息</h3><div className="form-grid">
        <label className="full"><span>账户名称 <i>*</i></span><div className="input-wrap"><WalletCards size={17} /><input required name="name" defaultValue={account?.name} placeholder="例如：运营主账户" /></div></label>
        <label className="full"><span>银行名称 <i>*</i></span><div className="input-wrap"><Landmark size={17} /><input required name="bank" defaultValue={account?.bank} placeholder="银行名称及开户支行" /></div></label>
        <label className="full"><span>银行账号 <i>*</i></span><div className="input-wrap"><CreditCard size={17} /><input required name="accountNo" defaultValue={account?.accountNo} placeholder="请输入银行账号" /></div></label>
      </div></div>
      <div className="form-section"><h3>U 盾保管</h3><div className="form-grid">
        <label><span>转账盾保管人 <i>*</i></span><div className="input-wrap"><UserRound size={17} /><select required name="transferKeeper" defaultValue={account?.transferKeeper ?? ""}><option value="" hidden>选择成员</option>{users.map((user) => <option key={user}>{user}</option>)}</select><ChevronDown size={15} /></div></label>
        <label><span>授权盾保管人 <i>*</i></span><div className="input-wrap"><ShieldCheck size={17} /><select required name="authKeeper" defaultValue={account?.authKeeper ?? ""}><option value="" hidden>选择成员</option>{users.map((user) => <option key={user}>{user}</option>)}</select><ChevronDown size={15} /></div></label>
      </div></div>
      <div className="form-section"><label><span>备注</span><div className="input-wrap align-start"><Pencil size={17} /><textarea className="resize-none" name="note" rows={3} defaultValue={account?.note} placeholder="账户用途或其他说明" /></div></label></div>
      {mode === "edit-account" && <label className="switch-row"><span><b>启用账户</b><em>停用后不可用于新付款，历史记录不受影响</em></span><input type="checkbox" name="active" defaultChecked={account?.active} /></label>}
      <div className="security-note"><ShieldCheck size={18} /><span><b>切勿录入敏感凭证</b><em>系统不需要网银密码、U 盾密码或验证码。</em></span></div>
    </div>
    <div className="panel-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className="button primary grow"><CheckCircle2 size={18} />保存账户</button></div>
  </form>;
}

function LoginScreen({ error, onSubmit }: { error: string; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <main className="login-shell">
    <form className="login-card" noValidate onSubmit={onSubmit}>
      <div className="login-brand"><span className="brand-mark"><WalletCards size={22} /></span><span><b>款序</b><em>共享付款台</em></span></div>
      <span className="eyebrow">SECURE SIGN IN</span>
      <h1>登录工作区</h1>
      <p>使用你的账号登录。首次登录后需要立即更新密码。</p>
      <label><span>用户名</span><div className="input-wrap"><UserRound size={17} /><input required name="username" autoComplete="username" placeholder="例如：user1" /></div></label>
      <label><span>密码</span><div className="input-wrap"><ShieldCheck size={17} /><input required name="password" type="password" autoComplete="current-password" placeholder="请输入密码" /></div></label>
      {error && <div className="login-error">{error}</div>}
      <button className="button primary login-submit" type="submit">登录</button>
      <div className="login-note"><ShieldCheck size={16} /><span>初始账号为 user1、user2、user3。请向管理员获取初始密码。</span></div>
    </form>
  </main>;
}

function ProfileDialog({ user, onClose, onSubmit, onLogout }: { user: AppUser; onClose: () => void | undefined; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onLogout: () => void }) {
  const [newPassword, setNewPassword] = useState("");
  const mustChange = user.must_change_password;
  return <div className="dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !mustChange) onClose(); }}>
    <form className="action-dialog profile-dialog" noValidate onSubmit={onSubmit}>
      {!mustChange && <button type="button" className="icon-button dialog-close" onClick={onClose}><X size={19} /></button>}
      <span className="dialog-icon"><UserRound size={23} /></span>
      <h2>{mustChange ? "首次登录，请设置新密码" : "个人资料"}</h2>
      <p>{mustChange ? "为了保护账户安全，请先修改初始密码。" : `当前角色：${roleMeta[user.role]}。角色用于提示默认分工，付款流程可由团队成员协作编辑。`}</p>
      <div className="dialog-fields profile-fields">
        <label><span>当前密码</span><input name="currentPassword" type="password" required autoComplete="current-password" /></label>
        <label><span>用户名</span><input name="username" required pattern="[A-Za-z0-9_.-]+" defaultValue={user.username} /></label>
        <label><span>显示名称</span><input name="name" required defaultValue={user.name} /></label>
        <label><span>{mustChange ? "新密码（必填）" : "新密码（不修改请留空）"}</span><input name="newPassword" type="password" minLength={8} required={mustChange} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
        <label><span>确认新密码</span><input name="confirmPassword" type="password" minLength={8} required={mustChange || Boolean(newPassword)} autoComplete="new-password" /></label>
      </div>
      <div className="dialog-actions"><button type="button" className="button secondary" onClick={onLogout}>退出登录</button><button type="submit" className="button primary">保存资料</button></div>
    </form>
  </div>;
}

function UnsavedChangesDialog({ onSave, onDiscard, onCancel }: { onSave: () => void; onDiscard: () => void; onCancel: () => void }) {
  return <div className="dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <div className="action-dialog unsaved-dialog" role="dialog" aria-modal="true" aria-labelledby="unsaved-title">
      <button type="button" className="icon-button dialog-close" onClick={onCancel}><X size={19} /></button>
      <span className="dialog-icon"><Pencil size={23} /></span>
      <h2 id="unsaved-title">有未保存的修改</h2>
      <p>当前付款详情已修改但尚未保存。请选择如何继续，避免丢失数据。</p>
      <div className="dialog-actions">
        <button type="button" className="button secondary" onClick={onCancel}>取消</button>
        <button type="button" className="button secondary" onClick={onDiscard}>放弃修改</button>
        <button type="button" className="button primary" onClick={onSave}>保存并继续</button>
      </div>
    </div>
  </div>;
}

function BalanceUnsavedDialog({ onKeepEditing, onDiscard }: { onKeepEditing: () => void; onDiscard: () => void }) {
  return <div className="dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onKeepEditing(); }}>
    <div className="action-dialog" role="dialog" aria-modal="true" aria-labelledby="balance-unsaved-title">
      <button type="button" className="icon-button dialog-close" aria-label="继续编辑" onClick={onKeepEditing}><X size={19} /></button>
      <span className="dialog-icon"><Pencil size={23} /></span>
      <h2 id="balance-unsaved-title">本日余额尚未保存</h2>
      <p>切换日期或离开页面会丢失当前输入。你可以继续编辑，或放弃本次修改。</p>
      <div className="dialog-actions">
        <button type="button" className="button secondary" onClick={onDiscard}>放弃修改</button>
        <button type="button" className="button primary" autoFocus onClick={onKeepEditing}>继续编辑</button>
      </div>
    </div>
  </div>;
}

function ConfirmDialog({ title, description, confirmLabel, danger, icon, busy, onCancel, onConfirm }: { title: string; description: string; confirmLabel: string; danger?: boolean; icon?: ReactNode; busy?: boolean; onCancel: () => void; onConfirm: () => void }) {
  return <div className="dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <div className="action-dialog" role="dialog" aria-modal="true" aria-busy={busy}>
      <button type="button" className="icon-button dialog-close" disabled={busy} onClick={onCancel}><X size={19} /></button>
      <span className={`dialog-icon ${danger ? "danger" : ""}`}>{icon ?? <Trash2 size={23} />}</span>
      <h2>{title}</h2>
      <p>{description}</p>
      <div className="dialog-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={onCancel}>取消</button>
        <button type="button" className={`button ${danger ? "danger-button" : "primary"}`} disabled={busy} onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </div>
  </div>;
}

function ActionDialog({ action, payment, onClose, onSubmit, fileRef }: { action: Exclude<ActionType, null>; payment: Payment; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; fileRef: React.RefObject<HTMLInputElement | null> }) {
  const config = {
    submit: { icon: ArrowRight, title: "创建付款订单", description: "订单创建后，付款将进入等待转账。", submit: "创建订单", danger: false },
    transfer: { icon: ArrowUpRight, title: "确认已完成转账", description: "记录实际转账信息后，付款将进入等待授权。", submit: "确认转账", danger: false },
    authorize: { icon: ShieldCheck, title: "确认银行授权", description: payment.type === "INTERNAL" ? "内部转账确认授权后将直接完成，无需上传 PDF 回单。" : "确认授权后进入回单处理，可上传 PDF，也可选择跳过。", submit: payment.type === "INTERNAL" ? "确认授权并完成" : "确认授权", danger: false },
    upload: { icon: Upload, title: "上传银行 PDF 回单", description: "PDF 是可选附件，可上传多份，也可以不上传并跳过。", submit: "上传 PDF", danger: false },
    complete: payment.receipts.length
      ? { icon: CheckCircle2, title: "确认凭证完整并完成", description: "已检测到 PDF 回单，确认后将归档本笔付款。", submit: "确认完成", danger: false }
      : { icon: CheckCircle2, title: "跳过 PDF 并完成", description: "当前未上传 PDF。继续后会记录本次跳过操作，并直接完成付款。", submit: "确认跳过并完成", danger: false },
    return: { icon: ArrowLeft, title: "退回上一处理阶段", description: "请说明退回原因，操作会被记录在付款日志中。", submit: "确认退回", danger: true },
    uncomplete: { icon: RotateCcw, title: "取消完成状态", description: payment.type === "INTERNAL" ? "内部转账将回到等待授权，可继续更正相关资料。" : "记录将回到回单处理，可继续补充或修改资料。", submit: "取消完成", danger: true },
  }[action];
  const Icon = config.icon;
  return <div className="dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="action-dialog" noValidate onSubmit={onSubmit}>
      <button type="button" className="icon-button dialog-close" onClick={onClose}><X size={19} /></button>
      <span className={`dialog-icon ${config.danger ? "danger" : ""}`}><Icon size={23} /></span>
      <h2>{config.title}</h2><p>{config.description}</p>
      <div className="dialog-payment"><span>{payment.businessNo}</span><b>{money.format(payment.amount)}</b></div>
      {action === "upload" ? <label className="upload-box"><input ref={fileRef} type="file" accept="application/pdf,.pdf,application/x-pdf" multiple required /><Upload size={24} /><span><b>选择 PDF 文件</b><em>仅支持 PDF；可一次多选，上传后可在详情中删除或继续补充</em></span></label> : (action === "transfer" || action === "authorize") && <div className="dialog-fields"><label><span>{action === "transfer" ? "实际转账日期" : "授权日期"}</span><input name="date" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} /></label></div>}
      <label className="dialog-note"><span>{action === "return" || action === "uncomplete" ? "原因（必填）" : "处理备注（选填）"}</span><textarea className="resize-none" name="note" required={action === "return" || action === "uncomplete"} rows={3} placeholder={action === "return" || action === "uncomplete" ? "请填写具体原因" : "补充本次处理说明"} /></label>
      <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className={`button ${config.danger ? "danger-button" : "primary"}`}>{config.submit}</button></div>
    </form>
  </div>;
}
