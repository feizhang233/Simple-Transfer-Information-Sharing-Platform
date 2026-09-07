export type AppUser = {
  id: number; username: string; name: string;
  role: "DRAFTER" | "ORDER_CREATOR" | "REVIEWER" | "ADMIN";
  active: boolean; must_change_password: boolean;
};

export const apiBase = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8001/api").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function apiRequest<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000);
  const response = await fetch(`${apiBase}${path}`, { ...init, headers, signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const detail = body.detail;
    const message = Array.isArray(detail)
      ? detail.map((item: { msg?: string }) => item.msg || "字段格式不正确").join("；")
      : typeof detail === "string" ? detail : "请求失败，请重试";
    throw new ApiError(message, response.status);
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

export const tokenStorage = {
  read() { try { return localStorage.getItem("payment_platform_token") || ""; } catch { return ""; } },
  write(value: string) {
    try {
      if (value) localStorage.setItem("payment_platform_token", value);
      else localStorage.removeItem("payment_platform_token");
    } catch { /* The in-memory session works even when browser storage is unavailable. */ }
  },
};
