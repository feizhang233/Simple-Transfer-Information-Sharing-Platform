export const categoryLabels = {
  UNCATEGORIZED: "未分类", CONTRACT: "承包费", WAGES: "工资", GENERAL: "一般开支", INTERNAL: "对内转账",
} as const;
export type PaymentCategory = keyof typeof categoryLabels;

export function validPaymentAmount(value: string): boolean {
  // Validate decimal text, not binary floating-point step arithmetic.
  return /^\d{1,16}(?:\.\d{1,2})?$/.test(value.trim()) && /[1-9]/.test(value);
}

type ReusablePayment = {
  type: "EXTERNAL" | "INTERNAL"; category: PaymentCategory; accountId?: number;
  transferInAccountId?: number; sourceAccountName: string;
  payeeName?: string; payeeBank?: string; payeeAccount?: string; purpose: string; note: string;
};

export function paymentTemplate(payment: ReusablePayment, accounts: { id: number; name: string; active: boolean }[], today: string) {
  const source = accounts.find((account) => account.id === payment.accountId && account.active);
  const target = accounts.find((account) => account.id === payment.transferInAccountId && account.active && account.id !== source?.id);
  return {
    type: payment.type, category: payment.category, paymentDate: today,
    accountId: source?.id, sourceAccountName: source?.name ?? (payment.type === "EXTERNAL" ? "待定" : ""),
    transferInAccountId: payment.type === "INTERNAL" ? target?.id : undefined,
    payeeName: payment.type === "EXTERNAL" ? payment.payeeName : undefined,
    payeeBank: payment.type === "EXTERNAL" ? payment.payeeBank : undefined,
    payeeAccount: payment.type === "EXTERNAL" ? payment.payeeAccount : undefined,
    purpose: payment.purpose, note: payment.note,
    // Amount, identity, lifecycle, actors, receipts and logs are deliberately absent.
  };
}
