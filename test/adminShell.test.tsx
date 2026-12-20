import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  renderHook,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { adminApiClient, getActiveOrgIdRef, setActiveOrgIdRef } from "@/lib/api";
import { AuthContext } from "@/auth/useAuth";
import { OrgScopeProvider } from "@/context/OrgScopeContext";
import { useOrgScope } from "@/context/useOrgScope";
import { OrgSwitcher } from "@/components/OrgSwitcher";
import { RoleProtectedRoute } from "@/components/auth/RoleProtectedRoute";
import { useOrgScopedToast } from "@/lib/orgScopedToast";
import { useToast } from "@/hooks/use-toast";
import { ROLES } from "@/auth/roles";
import App from "@/App";
import Dashboard from "@/pages/Dashboard";
import SystemStatus from "@/pages/SystemStatus";
import SettingsPage from "@/pages/SettingsPage";
import Unauthorized from "@/pages/Unauthorized";
import {
  installNet,
  uninstallNet,
  net,
  on,
  last,
  renderPage,
  STAFF,
  ORG_ADMIN,
} from "./adminTestKit";

/**
 * The admin shell: routing behind the stub sign-in, the sidebar, the dashboard
 * counters, system status, settings, the role guard, the org scope (staff pick
 * an org, org admins are pinned to theirs), the X-Active-Org header and the
 * classification of org-scope errors into toasts.
 */

const BOUC = "a0000000-0000-4000-8000-000000000001";
const PUBLIC = "a0000000-0000-4000-8000-000000000002";
const HEALTH = {
  overall: "healthy",
  services: [
    { name: "agent", status: "healthy", latency_ms: 12, lastChecked: "2026-01-01T10:00:00Z", url: "u" },
    { name: "memory", status: "degraded", latency_ms: null },
    { name: "distiller", status: "down" },
    { name: "ollama", status: "unconfigured" },
  ],
};

beforeEach(() => {
  installNet();
  localStorage.clear();
  net.routes = [
    on("get", "/v1/admin/organizations", {
      data: {
        organizations: [
          { id: BOUC, name: "Bouc.io", status: "active" },
          { id: "c1", name: "Acme", status: "trial" },
          { id: "c2", name: "Globex", status: "active" },
        ],
      },
    }),
    on("get", /\/v1\/admin\/organizations\/org-acme$/, {
      data: { name: "Acme Corp" },
    }),
    on("get", "/v1/admin/system/health", { data: HEALTH }),
    on("get", "/v1/admin/instructions", {
      data: { instructions: [{ is_active: true }, { is_active: false }] },
    }),
    on("get", "/v1/admin/llm-providers", {
      data: { providers: [{ is_active: true }] },
    }),
    on("get", "/v1/admin/llm-assignments", {
      data: {
        assignments: [
          { use_case: "chatbot", provider_id: "p" },
          { use_case: "agent_plan", provider_id: "p" },
          { use_case: "agent_execution", provider_id: "p" },
          { use_case: "memory_distiller", provider_id: "p" },
        ],
      },
    }),
    on("get", "/v1/admin/mcp-servers", {
      data: { servers: [{ enabled: true }, { enabled: false }] },
    }),
  ];
});
afterEach(() => {
  uninstallNet();
  setActiveOrgIdRef(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("App", () => {
  it("routes the stub user through every admin page", async () => {
    vi.stubEnv("VITE_IDENTITY_PROVIDER", "stub");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    window.history.pushState({}, "", "/");
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: "Dashboard" }),
    ).toBeInTheDocument();

    for (const [link, heading] of [
      [/System Status/, /System Status/],
      [/Settings/, /Settings/],
    ] as const) {
      fireEvent.click(screen.getAllByRole("link", { name: link })[0]);
      expect(
        await screen.findByRole("heading", { name: heading }),
      ).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: /Logout/ }));
  });
});

describe("Dashboard", () => {
  it("summarizes every area", async () => {
    renderPage(<Dashboard />);
    expect(await screen.findAllByText("1 Active")).toHaveLength(2);
    expect(screen.getByText("2 Total")).toBeInTheDocument();
    expect(screen.getByText("4/4 Assigned")).toBeInTheDocument();
    expect(screen.getByText("3 Subscribed")).toBeInTheDocument();
    expect(screen.getByText("1 Trial")).toBeInTheDocument();
    expect(screen.getByText("1 Enabled")).toBeInTheDocument();
    expect(screen.getAllByText("Healthy").length).toBeGreaterThan(0);
  });

  it.each([
    ["degraded", "Degraded"],
    ["down", "Down"],
  ])("shows a %s system", async (overall, label) => {
    net.routes.unshift(
      on("get", "/v1/admin/system/health", { data: { overall } }),
    );
    renderPage(<Dashboard />);
    expect((await screen.findAllByText(label)).length).toBeGreaterThan(0);
  });

  it("counts nothing for the calls that fail", async () => {
    net.routes = [(c) => (c.method === "get" ? { status: 500 } : undefined)];
    renderPage(<Dashboard />);
    expect(await screen.findByText("0/4 Assigned")).toBeInTheDocument();
    expect(screen.getAllByText("Unknown").length).toBeGreaterThan(0);
  });
});

describe("SystemStatus", () => {
  it("lists services and re-checks one or all", async () => {
    renderPage(<SystemStatus />);
    expect(await screen.findByText("agent")).toBeInTheDocument();
    expect(screen.getByText("12ms")).toBeInTheDocument();
    for (const l of ["Healthy", "Degraded", "Down", "Unknown"])
      expect(screen.getByText(l)).toBeInTheDocument();
    expect(screen.getAllByText("Never").length).toBe(3);

    const before = net.sent.length;
    fireEvent.click(screen.getAllByRole("button", { name: /Check Now/ })[1]);
    fireEvent.click(screen.getByRole("button", { name: /Refresh All/ }));
    await waitFor(() => expect(net.sent.length).toBe(before + 2));
  });

  it("logs a failed load", async () => {
    net.routes = [() => ({ status: 503 })];
    renderPage(<SystemStatus />);
    await waitFor(() => expect(console.error).toHaveBeenCalled());
  });
});

describe("SettingsPage", () => {
  it("saves the chosen theme", () => {
    renderPage(<SettingsPage />);
    expect(screen.getByText(STAFF.email)).toBeInTheDocument();
    fireEvent.keyDown(screen.getAllByRole("combobox")[0], { key: "Enter" });
    fireEvent.click(screen.getByRole("option", { name: "Dark" }));
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(localStorage.getItem("theme")).toBe("dark");
  });
});

describe("RoleProtectedRoute", () => {
  const guarded = (roles: string[]) =>
    render(
      <AuthContext.Provider value={{ user: { roles } } as never}>
        <MemoryRouter initialEntries={["/x"]}>
          <Routes>
            <Route
              path="/x"
              element={
                <RoleProtectedRoute allowedRoles={[ROLES.BOUC_SRE]}>
                  <p>secret</p>
                </RoleProtectedRoute>
              }
            />
            <Route path="/unauthorized" element={<Unauthorized />} />
            <Route path="/" element={<p>home</p>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>,
    );

  it("lets an allowed role through", () => {
    vi.stubEnv("VITE_IDENTITY_PROVIDER", "oauth2-proxy");
    guarded([ROLES.BOUC_SRE]);
    expect(screen.getByText("secret")).toBeInTheDocument();
  });

  it("bypasses the check for the stub provider", () => {
    vi.stubEnv("VITE_IDENTITY_PROVIDER", "stub");
    guarded([]);
    expect(screen.getByText("secret")).toBeInTheDocument();
  });

  it("sends anyone else to 403, which links home", () => {
    vi.stubEnv("VITE_IDENTITY_PROVIDER", "oauth2-proxy");
    guarded([]);
    fireEvent.click(screen.getByRole("button", { name: /Return/ }));
    expect(screen.getByText("home")).toBeInTheDocument();
  });
});

describe("OrgScopeProvider", () => {
  const scope = (user: object) =>
    renderHook(() => useOrgScope(), {
      wrapper: ({ children }) => (
        <AuthContext.Provider value={{ user } as never}>
          <OrgScopeProvider>{children}</OrgScopeProvider>
        </AuthContext.Provider>
      ),
    }).result;

  it("lets staff pick among internal and customer orgs, and remembers it", async () => {
    const r = scope(STAFF);
    await waitFor(() => expect(r.current.availableOrgs).toHaveLength(4));
    expect(r.current.availableOrgs.map((o) => o.name)).toEqual([
      "Bouc.io",
      "Public (free users)",
      "Acme",
      "Globex",
    ]);
    expect(r.current.activeOrgId).toBe(BOUC);
    expect(r.current.canSwitch).toBe(true);
    expect(last("get", "/v1/admin/organizations")?.params).toEqual({
      scope: "all",
    });

    act(() => r.current.setActiveOrgId("c2"));
    expect(r.current.activeOrg?.name).toBe("Globex");
    expect(localStorage.getItem("bouc.activeOrgId")).toBe("c2");
    expect(getActiveOrgIdRef()).toBe("c2");
  });

  it("restores the stored org for staff", async () => {
    localStorage.setItem("bouc.activeOrgId", PUBLIC);
    const r = scope(STAFF);
    await waitFor(() => expect(r.current.activeOrgId).toBe(PUBLIC));
  });

  it("keeps only the internal orgs when the directory fails", async () => {
    net.routes = [() => ({ status: 500 })];
    const r = scope(STAFF);
    await waitFor(() => expect(r.current.isLoading).toBe(false));
    expect(r.current.availableOrgs).toHaveLength(2);
  });

  it("pins an org admin to their own org, named from the API", async () => {
    const r = scope(ORG_ADMIN);
    await waitFor(() => expect(r.current.activeOrg?.name).toBe("Acme Corp"));
    expect(r.current.isPinned).toBe(true);
    expect(r.current.canSwitch).toBe(false);
  });

  it.each([
    ["an unnamed org", { data: {} }],
    ["a failed lookup", { status: 404 }],
  ])("names an org admin's org generically on %s", async (_c, reply) => {
    net.routes = [on("get", /organizations\/org-acme$/, reply)];
    const r = scope(ORG_ADMIN);
    await waitFor(() =>
      expect(r.current.activeOrg?.name).toBe("Your Organization"),
    );
  });

  it("offers nothing to a user with no admin role", () => {
    const r = scope({ roles: [] });
    expect(r.current.availableOrgs).toEqual([]);
    expect(r.current.activeOrgId).toBeNull();
  });

  it("refuses to run outside its provider", () => {
    const quiet = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener("error", quiet);
    expect(() => renderHook(() => useOrgScope())).toThrow(/OrgScopeProvider/);
    window.removeEventListener("error", quiet);
  });
});

describe("OrgSwitcher", () => {
  it("shows nothing off the org-scoped routes", async () => {
    const { container } = renderPage(<OrgSwitcher />, { path: "/system" });
    await waitFor(() => expect(net.sent.length).toBeGreaterThan(0));
    expect(container.querySelector("[role='combobox']")).toBeNull();
  });

  it("lets staff switch orgs from a searchable list", async () => {
    renderPage(<OrgSwitcher />, { path: "/sso" });
    const trigger = await screen.findByRole("combobox");
    await waitFor(() => expect(net.sent.length).toBeGreaterThan(0));
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByText("Globex"));
    await waitFor(() =>
      expect(screen.getByRole("combobox")).toHaveTextContent("Globex"),
    );
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(await screen.findByText("Public (free users)"));
    await waitFor(() =>
      expect(screen.getByRole("combobox")).toHaveTextContent("Public"),
    );
  });

  it("shows a badge for a pinned org admin", async () => {
    renderPage(<OrgSwitcher />, { path: "/instructions", user: ORG_ADMIN });
    expect(await screen.findByText("Acme Corp")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("org-scope error classification", () => {
  const fail = async (url: string, status: number | null, org: string | null, data?: unknown) => {
    setActiveOrgIdRef(org);
    net.routes = [() => (status ? { status, data } : undefined)];
    if (status === null) {
      net.routes = [];
      adminApiClient.defaults.adapter = async (config) => {
        throw Object.assign(new Error("Network Error"), { config, isAxiosError: true });
      };
    }
    try {
      await adminApiClient.get(url);
    } catch (e) {
      return (e as { __orgScopeIssue?: { kind: string; serverMessage?: string } })
        .__orgScopeIssue;
    }
  };

  it.each([
    ["/v1/admin/instructions", 400, null, "missing-org"],
    ["/v1/admin/instructions", 403, "o", "forbidden"],
    ["/v1/admin/instructions", 404, "o", "not-found"],
    ["/v1/admin/organizations", 502, "o", "server"],
    ["/v1/admin/instructions", 409, "o", "unknown"],
  ])("%s answering %s with org %s is %s", async (url, status, org, kind) => {
    expect((await fail(url, status, org))?.kind).toBe(kind);
  });

  it("leaves unscoped client errors alone, and reads the server message", async () => {
    expect(await fail("/v1/admin/organizations", 400, "o")).toBeUndefined();
    expect(await fail("/v1/other", 400, null)).toBeUndefined();
    expect(
      (await fail("/v1/admin/x", 500, "o", { error: "boom" }))?.serverMessage,
    ).toBe("boom");
    expect(
      (await fail("/v1/admin/x", 500, "o", "plain text"))?.serverMessage,
    ).toBe("plain text");
  });

  it("marks a request that got no response as a network issue", async () => {
    expect((await fail("/v1/admin/organizations", null, "o"))?.kind).toBe(
      "network",
    );
  });
});

describe("useOrgScopedToast", () => {
  const hooks = () =>
    renderHook(() => ({ scoped: useOrgScopedToast(), shown: useToast() }), {
      wrapper: ({ children }) => (
        <AuthContext.Provider value={{ user: ORG_ADMIN } as never}>
          <OrgScopeProvider>{children}</OrgScopeProvider>
        </AuthContext.Provider>
      ),
    }).result;
  const issue = (kind: string, serverMessage?: string) =>
    Object.assign(new Error("x"), {
      isAxiosError: true,
      __orgScopeIssue: { kind, serverMessage },
    });

  it.each([
    [issue("missing-org"), "No organization selected", /before you save it/],
    [issue("forbidden"), 'Not allowed for "Acme Corp"', /permission/],
    [issue("not-found"), 'Not found in "Acme Corp"', /^Save it could not/],
    [issue("server", "db down"), "Failed to save it", /Acme Corp · db down/],
    [issue("server"), "Failed to save it", /Server error/],
    [issue("network"), "Failed to save it", /Network error/],
    [issue("unknown", "odd"), "Failed to save it", /· odd$/],
    [
      Object.assign(new Error("x"), {
        isAxiosError: true,
        response: { data: { message: "from server" } },
      }),
      "Failed to save it",
      /from server/,
    ],
    [new Error("plain"), "Failed to save it", /plain/],
    ["a string", "Failed to save it", /Unexpected error/],
  ])("explains %o", async (error, title, description) => {
    const r = hooks();
    await waitFor(() => expect(r.current.scoped.orgLabel).toBe("Acme Corp"));
    act(() => r.current.scoped.toastError("save it", error));
    expect(r.current.shown.toasts[0]).toMatchObject({ title });
    expect(String(r.current.shown.toasts[0].description)).toMatch(description);
  });

  it("names the org on success unless told otherwise", async () => {
    const r = hooks();
    await waitFor(() => expect(r.current.scoped.orgLabel).toBe("Acme Corp"));
    act(() => r.current.scoped.toastSuccess("Saved"));
    expect(r.current.shown.toasts[0].description).toBe("Acme Corp");
    act(() => r.current.scoped.toastSuccess("Saved", "custom"));
    expect(r.current.shown.toasts[0].description).toBe("custom");
  });
});
