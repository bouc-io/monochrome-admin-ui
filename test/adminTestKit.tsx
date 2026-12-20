import { vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { adminApiClient } from "@/lib/api";
import { AuthContext } from "@/auth/useAuth";
import { ThemeProvider } from "@/context/ThemeContext";
import { LanguageProvider } from "@/context/LanguageContext";
import { OrgScopeProvider } from "@/context/OrgScopeContext";
import { Toaster } from "@/components/ui/toaster";
import { ROLES } from "@/auth/roles";

/**
 * Shared by the admin page tests: a fake transport for adminApiClient that
 * records every request and answers from a route table, and a render helper
 * that puts a page inside the providers the app gives it.
 */

export type Reply = { status?: number; data?: unknown };
export type Route = (c: InternalAxiosRequestConfig) => Reply | undefined;

export const net = {
  sent: [] as InternalAxiosRequestConfig[],
  routes: [] as Route[],
};

const original = adminApiClient.defaults.adapter;
const adapter: AxiosAdapter = async (config) => {
  net.sent.push(config);
  let reply: Reply | undefined;
  for (const route of net.routes) if ((reply = route(config))) break;
  const { status = 200, data = {} } = reply ?? {};
  const response = { data, status, statusText: "", headers: {}, config };
  if (status >= 400) {
    throw Object.assign(new Error(`HTTP ${status}`), {
      isAxiosError: true,
      response,
      config,
    });
  }
  return response;
};

/** Answers `method url` (url exact, or a RegExp) with `reply`. */
export const on =
  (
    method: string,
    url: string | RegExp,
    reply: Reply | ((c: InternalAxiosRequestConfig) => Reply),
  ): Route =>
  (c) => {
    const hit =
      c.method === method &&
      (typeof url === "string" ? c.url === url : url.test(c.url ?? ""));
    if (!hit) return undefined;
    return typeof reply === "function" ? reply(c) : reply;
  };

export const body = (c: InternalAxiosRequestConfig) =>
  c.data ? JSON.parse(c.data as string) : undefined;
export const last = (method: string, url: string | RegExp) =>
  [...net.sent]
    .reverse()
    .find(
      (c) =>
        c.method === method &&
        (typeof url === "string" ? c.url === url : url.test(c.url ?? "")),
    );

export function installNet() {
  net.sent = [];
  net.routes = [];
  adminApiClient.defaults.adapter = adapter;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  vi.spyOn(console, "error").mockImplementation(() => {});
}
export function uninstallNet() {
  adminApiClient.defaults.adapter = original;
}

export const STAFF = {
  sub: "staff",
  email: "staff@bouc.test",
  name: "Staff",
  roles: [ROLES.BOUC_ADMIN],
  org_id: null,
};
export const ORG_ADMIN = {
  sub: "oa",
  email: "oa@acme.test",
  roles: [ROLES.ORG_ADMIN_ENTERPRISE],
  org_id: "org-acme",
};

export function renderPage(
  ui: React.ReactNode,
  { user = STAFF as object, path = "/" } = {},
) {
  return render(
    <AuthContext.Provider value={{ user, logoutUser: vi.fn() } as never}>
      <ThemeProvider>
        <LanguageProvider>
          <MemoryRouter initialEntries={[path]}>
            <OrgScopeProvider>
              {ui}
              <Toaster />
            </OrgScopeProvider>
          </MemoryRouter>
        </LanguageProvider>
      </ThemeProvider>
    </AuthContext.Provider>,
  );
}
