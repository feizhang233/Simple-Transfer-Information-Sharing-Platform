import { useEffect, useState } from "react";
import { apiRequest } from "./api";

export type PaymentPageResult = { items: Record<string, unknown>[]; total: number; total_amount: string; page: number; page_size: number };
const empty: PaymentPageResult = { items: [], total: 0, total_amount: "0", page: 1, page_size: 25 };

export function usePaymentPage(token: string, query: string, active: boolean, revision: number) {
  const [pagination, setPagination] = useState({ query, page: 1 });
  const page = pagination.query === query ? pagination.page : 1;
  const [state, setState] = useState<{ identity: string; key: string; data: PaymentPageResult; error: string }>({ identity: "", key: "", data: empty, error: "" });
  const [retry, setRetry] = useState(0);
  const identity = `${token}|${query}|${page}`;
  const key = `${identity}|${revision}|${retry}`;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void apiRequest<PaymentPageResult>(`/payments/page?${query}&page=${page}&page_size=25`, token, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setState({ identity, key, data, error: "" }); })
      .catch((error) => { if (!controller.signal.aborted) setState((previous) => ({ identity, key, data: previous.identity === identity ? previous.data : empty, error: error instanceof Error ? error.message : "加载订单失败" })); });
    return () => controller.abort();
  }, [token, query, page, key, identity, active]);
  return {
    data: state.identity === identity ? state.data : empty,
    loading: active && (state.identity !== identity || Boolean(state.error && state.key !== key)),
    refreshing: active && state.identity === identity && state.key !== key,
    error: state.identity === identity ? state.error : "",
    setPage: (next: number) => setPagination({ query, page: next }),
    updateItem: (item: Record<string, unknown>) => setState((previous) => ({ ...previous, data: { ...previous.data, items: previous.data.items.map((row) => row.id === item.id ? { ...row, ...item } : row) } })),
    reload: () => setRetry((value) => value + 1),
  };
}
