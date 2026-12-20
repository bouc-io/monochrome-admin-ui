import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import Organizations from "@/pages/Organizations";
import SSOConfig from "@/pages/SSOConfig";
import {
  net,
  on,
  body,
  last,
  installNet,
  uninstallNet,
  renderPage,
  ORG_ADMIN,
} from "./adminTestKit";

/**
 * Organizations (the staff directory and the org admin's own-org view) and
 * SSOConfig, driven through the real API clients over a fake transport.
 */

const ORG = (
  id: string,
  name: string,
  status: string,
  tier: string,
  members: number | undefined,
  spend: number,
) => ({
  id,
  name,
  slug: name.toLowerCase(),
  tier,
  status,
  max_seats: 10,
  monthly_spend: spend,
  sso_config: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
  ...(members === undefined ? {} : { _count: { members } }),
});
const ORGS = [
  ORG("o1", "Acme", "active", "enterprise", 3, 500),
  ORG("o2", "Beta", "suspended", "free", 1, 20),
  ORG("o3", "Cora", "trial", "company", undefined, 100),
];
const MEMBERS = [
  {
    id: "m1",
    org_id: "o1",
    user_id: "alice-user",
    role: "owner",
    joined_at: "2026-01-03T00:00:00Z",
  },
  {
    id: "m2",
    org_id: "o1",
    user_id: "bob",
    role: "member",
    joined_at: "2026-01-04T00:00:00Z",
  },
];
const DETAIL = { ...ORGS[0], members: MEMBERS };

const LIST = "/v1/admin/organizations";
const toast = (text: string | RegExp) => screen.findByText(text);
const openSelect = (trigger: HTMLElement, option: string) => {
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(screen.getByRole("option", { name: option }));
};
const names = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("cell")[0].textContent);

beforeEach(() => {
  installNet();
  localStorage.clear();
});
afterEach(() => {
  uninstallNet();
  vi.restoreAllMocks();
});

describe("Organizations (staff directory)", () => {
  beforeEach(() => {
    net.routes.push(
      on("get", LIST, { data: { organizations: ORGS } }),
      on("get", `${LIST}/o1`, { data: DETAIL }),
    );
  });

  it("lists organizations with totals, scoped to all orgs", async () => {
    renderPage(<Organizations />);
    expect(await screen.findByText("Acme")).toBeInTheDocument();
    expect(names()).toEqual(["Acmeacme", "Betabeta", "Coracora"]);
    expect(screen.getByText("$620")).toBeInTheDocument();
    expect(last("get", LIST)?.params).toEqual({ scope: "all" });
  });

  it("sorts by name, members and monthly spend", async () => {
    renderPage(<Organizations />);
    await screen.findByText("Acme");
    fireEvent.click(screen.getByText("Organization"));
    expect(names()).toEqual(["Coracora", "Betabeta", "Acmeacme"]);
    fireEvent.click(screen.getByText("Members"));
    expect(names()).toEqual(["Coracora", "Betabeta", "Acmeacme"]);
    fireEvent.click(screen.getByText("Members"));
    expect(names()).toEqual(["Acmeacme", "Betabeta", "Coracora"]);
    fireEvent.click(screen.getByText("Monthly"));
    expect(names()).toEqual(["Betabeta", "Coracora", "Acmeacme"]);
  });

  it("filters by search, status and tier", async () => {
    renderPage(<Organizations />);
    await screen.findByText("Acme");
    const search = screen.getByPlaceholderText("Search by name or slug…");
    fireEvent.change(search, { target: { value: "be" } });
    expect(names()).toEqual(["Betabeta"]);
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(
      screen.getByText("No organizations match your filters."),
    ).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });

    const [status, tier] = screen.getAllByRole("combobox");
    openSelect(status, "Trial");
    expect(names()).toEqual(["Coracora"]);
    openSelect(status, "All Statuses");
    openSelect(tier, "Free");
    expect(names()).toEqual(["Betabeta"]);
  });

  it("shows the empty state", async () => {
    net.routes.unshift(on("get", LIST, { data: { organizations: [] } }));
    renderPage(<Organizations />);
    expect(
      await screen.findByText(
        "No organizations yet. Create one to get started.",
      ),
    ).toBeInTheDocument();
  });

  it("opens the detail dialog, targeting the org, then suspends and reactivates it", async () => {
    net.routes.push(
      on("put", `${LIST}/o1`, (c) => ({
        data: { ...ORGS[0], status: body(c).status },
      })),
    );
    renderPage(<Organizations />);
    fireEvent.click(await screen.findByText("Acme"));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Members (2)");
    expect(last("get", `${LIST}/o1`)?.headers["X-Active-Org"]).toBe("o1");

    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend" }));
    expect(await toast("Organization suspended")).toBeInTheDocument();
    expect(body(last("put", `${LIST}/o1`)!)).toEqual({ status: "suspended" });

    fireEvent.click(
      await within(dialog).findByRole("button", { name: "Reactivate" }),
    );
    expect(await toast("Organization reactivated")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("reports a detail load failure", async () => {
    net.routes.unshift(on("get", `${LIST}/o2`, { status: 500 }));
    renderPage(<Organizations />);
    fireEvent.click(await screen.findByText("Beta"));
    expect(await toast("Failed to load details")).toBeInTheDocument();
  });

  it("acts from the row menu, and reports failures", async () => {
    net.routes.push(on("put", /\/o[12]$/, { status: 500 }));
    renderPage(<Organizations />);
    await screen.findByText("Acme");
    const menuOf = (name: string) =>
      within(screen.getByText(name).closest("tr")!).getByRole("button");

    fireEvent.keyDown(menuOf("Acme"), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Suspend" }));
    expect(await toast("Failed to suspend")).toBeInTheDocument();

    fireEvent.keyDown(menuOf("Beta"), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Reactivate" }));
    expect(await toast("Failed to reactivate")).toBeInTheDocument();

    fireEvent.keyDown(menuOf("Acme"), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "View Details" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("adds a member by email and reloads the detail", async () => {
    net.routes.push(
      on("post", `${LIST}/o1/members`, (c) => ({
        data: { id: "m3", org_id: "o1", user_id: body(c).email, role: "admin" },
      })),
    );
    renderPage(<Organizations />);
    fireEvent.click(await screen.findByText("Acme"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.mouseDown(await within(dialog).findByText("Members (2)"));

    fireEvent.click(within(dialog).getByRole("button", { name: "Add Member" }));
    fireEvent.change(
      within(dialog).getByPlaceholderText("colleague@company.com"),
      { target: { value: " new@acme.test " } },
    );
    openSelect(within(dialog).getByRole("combobox"), "Admin");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add Member" }));

    expect(await toast("Member added")).toBeInTheDocument();
    expect(body(last("post", `${LIST}/o1/members`)!)).toEqual({
      email: "new@acme.test",
      role: "admin",
    });
    expect(last("post", `${LIST}/o1/members`)?.headers["X-Active-Org"]).toBe(
      "o1",
    );
  });

  it.each([
    [{ error: { message: "Already a member" } }, "Already a member"],
    [{}, "Failed to add member"],
  ])("reports a failed add (%o)", async (data, message) => {
    net.routes.push(on("post", `${LIST}/o1/members`, { status: 409, data }));
    renderPage(<Organizations />);
    fireEvent.click(await screen.findByText("Acme"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.mouseDown(await within(dialog).findByText("Members (2)"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add Member" }));
    fireEvent.change(
      within(dialog).getByPlaceholderText("colleague@company.com"),
      { target: { value: "x@y.z" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Add Member" }));
    expect(await toast(message)).toBeInTheDocument();
  });

  it("removes a member, and reports a failed removal", async () => {
    let fail = false;
    net.routes.push(
      on("delete", `${LIST}/o1/members/m2`, () =>
        fail ? { status: 500 } : { status: 204 },
      ),
    );
    renderPage(<Organizations />);
    fireEvent.click(await screen.findByText("Acme"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.mouseDown(await within(dialog).findByText("Members (2)"));
    const row = () => within(dialog).getByText("bob").closest(".group")!;
    expect(
      within(
        within(dialog).getByText("alice-user").closest(".group") as HTMLElement,
      ).queryByRole("button"),
    ).toBeNull();

    fail = true;
    fireEvent.click(within(row() as HTMLElement).getByRole("button"));
    expect(await toast("Failed to remove member")).toBeInTheDocument();

    fail = false;
    fireEvent.click(within(row() as HTMLElement).getByRole("button"));
    expect(await toast("Member removed")).toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).queryByText("bob")).not.toBeInTheDocument(),
    );
  });

  it("creates an organization", async () => {
    net.routes.push(
      on("post", LIST, (c) => ({
        status: 201,
        data: ORG("o4", body(c).name, "active", body(c).tier, 0, 0),
      })),
    );
    renderPage(<Organizations />);
    await screen.findByText("Acme");
    fireEvent.click(screen.getByRole("button", { name: "New Organization" }));
    const dialog = await screen.findByRole("dialog");
    const create = within(dialog).getByRole("button", {
      name: "Create Organization",
    });
    expect(create).toBeDisabled();
    fireEvent.change(within(dialog).getByPlaceholderText("Acme Corporation"), {
      target: { value: "Delta" },
    });
    fireEvent.change(within(dialog).getByPlaceholderText("acme-corp"), {
      target: { value: "delta" },
    });
    openSelect(within(dialog).getByRole("combobox"), "Company");
    fireEvent.click(create);

    expect(await toast("Organization created")).toBeInTheDocument();
    expect(body(last("post", LIST)!)).toEqual({
      name: "Delta",
      slug: "delta",
      tier: "company",
    });
    expect(await screen.findByText("Delta")).toBeInTheDocument();
  });

  it.each([
    [{ error: { message: "Slug taken" } }, "Slug taken"],
    [{}, "Failed to create organization"],
  ])("reports a failed create (%o)", async (data, message) => {
    net.routes.push(on("post", LIST, { status: 409, data }));
    renderPage(<Organizations />);
    await screen.findByText("Acme");
    fireEvent.click(screen.getByRole("button", { name: "New Organization" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("Acme Corporation"), {
      target: { value: "X" },
    });
    fireEvent.change(within(dialog).getByPlaceholderText("acme-corp"), {
      target: { value: "x" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create Organization" }),
    );
    expect(await toast(message)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });
});

describe("Organizations (org admin)", () => {
  const OWN = `${LIST}/org-acme`;
  const OWN_DETAIL = { ...DETAIL, id: "org-acme" };

  it("shows only the caller's own org, with its members", async () => {
    net.routes.push(
      on("get", OWN, { data: OWN_DETAIL }),
      on("get", LIST, { data: { organizations: [] } }),
      on("post", `${OWN}/members`, {
        data: { id: "m3", org_id: "org-acme", user_id: "c", role: "member" },
      }),
      on("delete", `${OWN}/members/m2`, { status: 204 }),
    );
    renderPage(<Organizations />, { user: ORG_ADMIN });
    expect(await screen.findByText("acme")).toBeInTheDocument();
    expect(screen.queryByText("New Organization")).toBeNull();
    expect(last("get", OWN)?.headers["X-Active-Org"]).toBe("org-acme");

    fireEvent.mouseDown(screen.getByText(/Members \(2\)/));
    fireEvent.click(screen.getByRole("button", { name: "Add Member" }));
    fireEvent.change(screen.getByPlaceholderText("colleague@company.com"), {
      target: { value: "c@acme.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add Member" }));
    expect(await toast("Member added")).toBeInTheDocument();

    const bob = screen.getByText("bob").closest(".group") as HTMLElement;
    fireEvent.click(within(bob).getByRole("button"));
    expect(await toast("Member removed")).toBeInTheDocument();
  });

  it("reports a failure to load the own org", async () => {
    net.routes.push(on("get", OWN, { status: 500 }));
    renderPage(<Organizations />, { user: ORG_ADMIN });
    expect(await toast("Failed to load your organization")).toBeInTheDocument();
  });
});

describe("SSOConfig", () => {
  const SSO = `${LIST}/org-acme/sso`;
  const OIDC = {
    protocol: "oidc",
    status: "active",
    idp_alias: "org-acme",
    discovery_url: "https://idp/.well-known/openid-configuration",
    client_id: "cid",
    client_secret_set: true,
    extra_scopes: "groups",
    email_domain: "acme.test",
    role_mappings: [
      { claim: "groups", claim_value: "admins", keycloak_role: "org_admin" },
    ],
  };
  const SAML = {
    protocol: "saml",
    status: "disabled",
    entity_id: "urn:idp",
    sso_url: "https://idp/sso",
    certificate: "CERT",
    metadata_url: "",
    name_id_format: "email",
    email_domain: "",
  };
  const env = window as unknown as { ENV?: Record<string, string> };
  const render = () => renderPage(<SSOConfig />, { user: ORG_ADMIN });

  afterEach(() => {
    delete env.ENV;
  });

  it("asks for an org when none is active", () => {
    renderPage(<SSOConfig />, { user: { sub: "u", roles: [], org_id: null } });
    expect(
      screen.getByText("Select an organization to configure SSO."),
    ).toBeInTheDocument();
  });

  it("starts unconfigured: no toggle, no test, save enables", async () => {
    net.routes.push(on("get", SSO, { data: {} }));
    render();
    expect(await screen.findByText("Not Configured")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Test Connection" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Save & Enable" }),
    ).toBeInTheDocument();
  });

  it("loads an OIDC config, shows the login URL, and copies it", async () => {
    env.ENV = { VITE_SSO_SERVER_URL: "https://sso.test" };
    const writeText = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    net.routes.push(on("get", SSO, { data: OIDC }));
    render();
    expect(await screen.findByText("Active")).toBeInTheDocument();
    expect(screen.getByDisplayValue("cid")).toBeInTheDocument();
    expect(screen.getByDisplayValue("admins")).toBeInTheDocument();
    const url = screen.getByDisplayValue(/kc_idp_hint=org-acme/);
    expect((url as HTMLInputElement).value).toMatch(
      /^https:\/\/sso\.test\/realms\/users\/protocol\/openid-connect\/auth/,
    );
    fireEvent.click(
      within(url.parentElement as HTMLElement).getByRole("button"),
    );
    expect(writeText).toHaveBeenCalledWith((url as HTMLInputElement).value);
    expect(await toast("Copied")).toBeInTheDocument();
  });

  it("saves OIDC edits, keeping the stored secret unless it is changed", async () => {
    net.routes.push(
      on("get", SSO, { data: OIDC }),
      on("put", SSO, { data: OIDC }),
    );
    render();
    await screen.findByDisplayValue("cid");
    fireEvent.change(screen.getByPlaceholderText("your-client-id"), {
      target: { value: "cid2" },
    });
    fireEvent.change(
      screen.getByPlaceholderText(
        "https://your-idp.com/.well-known/openid-configuration",
      ),
      { target: { value: "https://idp2" } },
    );
    fireEvent.change(screen.getByPlaceholderText("groups roles"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getAllByPlaceholderText("acme.com")[0], {
      target: { value: "" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save & Re-provision" }),
    );
    expect(await toast("SSO Configuration Saved")).toBeInTheDocument();
    expect(body(last("put", SSO)!)).toEqual({
      protocol: "oidc",
      discovery_url: "https://idp2",
      client_id: "cid2",
      role_mappings: [
        { claim: "groups", claim_value: "admins", keycloak_role: "org_admin" },
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.change(screen.getByPlaceholderText("Enter new client secret"), {
      target: { value: "s3cret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save & Re-provision" }),
    );
    await waitFor(() =>
      expect(body(last("put", SSO)!).client_secret).toBe("s3cret"),
    );
  });

  it("edits role mappings", async () => {
    net.routes.push(
      on("get", SSO, { data: OIDC }),
      on("put", SSO, { data: OIDC }),
    );
    render();
    await screen.findByDisplayValue("admins");
    fireEvent.click(screen.getByRole("button", { name: "Add Mapping" }));
    const claims = screen.getAllByPlaceholderText("Claim name (e.g. groups)");
    fireEvent.change(claims[1], { target: { value: "dept" } });
    fireEvent.change(
      screen.getAllByPlaceholderText("Claim value (e.g. admins)")[1],
      { target: { value: "eng" } },
    );
    const roleSelects = screen
      .getAllByRole("combobox")
      .filter((s) => (s as HTMLSelectElement).value.startsWith("org_"));
    fireEvent.change(roleSelects[1], {
      target: { value: "org_admin_enterprise" },
    });
    // Remove the first mapping (its row's only button).
    fireEvent.click(
      within(claims[0].parentElement as HTMLElement).getByRole("button"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save & Re-provision" }),
    );
    await toast("SSO Configuration Saved");
    expect(body(last("put", SSO)!).role_mappings).toEqual([
      {
        claim: "dept",
        claim_value: "eng",
        keycloak_role: "org_admin_enterprise",
      },
    ]);
  });

  it("loads and saves a SAML config", async () => {
    net.routes.push(
      on("get", SSO, { data: SAML }),
      on("put", SSO, { data: SAML }),
    );
    render();
    expect(await screen.findByDisplayValue("urn:idp")).toBeInTheDocument();
    expect(screen.getByText("Disabled")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("https://your-idp.com/sso"), {
      target: { value: "https://idp/sso2" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("https://your-idp.com/metadata"),
      { target: { value: "https://idp/md" } },
    );
    fireEvent.change(screen.getByDisplayValue("Email"), {
      target: { value: "persistent" },
    });
    fireEvent.change(screen.getByDisplayValue("CERT"), {
      target: { value: "CERT2" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("https://your-idp.com/entity-id"),
      { target: { value: "urn:idp2" } },
    );
    fireEvent.change(screen.getAllByPlaceholderText("acme.com")[0], {
      target: { value: "acme.test" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save & Re-provision" }),
    );
    await toast("SSO Configuration Saved");
    expect(body(last("put", SSO)!)).toEqual({
      protocol: "saml",
      entity_id: "urn:idp2",
      sso_url: "https://idp/sso2",
      certificate: "CERT2",
      metadata_url: "https://idp/md",
      name_id_format: "persistent",
      email_domain: "acme.test",
      role_mappings: [],
    });
  });

  it("switches protocol tabs", async () => {
    net.routes.push(on("get", SSO, { data: {} }));
    render();
    await screen.findByText("Not Configured");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "SAML" }));
    expect(await screen.findByText("SAML Settings")).toBeInTheDocument();
  });

  it.each([
    [{ success: true, message: "ok" }, "Connection Successful"],
    [{ success: false, message: "bad cert" }, "Connection Failed"],
  ])("tests the connection (%o)", async (data, title) => {
    net.routes.push(
      on("get", SSO, { data: OIDC }),
      on("post", `${SSO}/test`, { data }),
    );
    render();
    await screen.findByDisplayValue("cid");
    fireEvent.click(screen.getByRole("button", { name: "Test Connection" }));
    expect(await toast(title)).toBeInTheDocument();
    expect(screen.getByText(data.message)).toBeInTheDocument();
  });

  it("disables after confirmation, and enables again", async () => {
    net.routes.push(
      on("get", SSO, { data: OIDC }),
      on("post", `${SSO}/disable`, {
        data: { status: "disabled", disabled_at: "2026-12-07" },
      }),
      on("post", `${SSO}/enable`, {
        data: { status: "active", enabled_at: "2026-12-07" },
      }),
    );
    render();
    await screen.findByText("Active");
    fireEvent.click(screen.getByRole("switch", { name: "Toggle SSO" }));
    const confirm = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Disable SSO" }),
    );
    expect(await toast("SSO Disabled")).toBeInTheDocument();
    expect(await screen.findByText("Disabled")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Toggle SSO" }));
    expect(await toast("SSO Enabled")).toBeInTheDocument();
  });

  it("reports a load failure", async () => {
    net.routes.push(on("get", SSO, { status: 500 }));
    render();
    expect(await toast("Failed to load SSO configuration")).toBeInTheDocument();
  });

  it("reports action failures", async () => {
    net.routes.push(
      on("get", SSO, { data: { ...OIDC, status: "error" } }),
      on("put", SSO, { status: 500 }),
      on("post", /\/sso\/(test|enable)$/, { status: 500 }),
    );
    render();
    expect(await screen.findByText("Error")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Save & Re-provision" }),
    );
    expect(await toast("Failed to save SSO configuration")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Test Connection" }));
    expect(
      await toast("Failed to test the SSO connection"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Toggle SSO" }));
    expect(await toast("Failed to enable SSO")).toBeInTheDocument();
  });

  it("reports a failed disable, and a cancelled one does nothing", async () => {
    net.routes.push(
      on("get", SSO, { data: OIDC }),
      on("post", `${SSO}/disable`, { status: 500 }),
    );
    render();
    await screen.findByText("Active");
    fireEvent.click(screen.getByRole("switch", { name: "Toggle SSO" }));
    let confirm = await screen.findByRole("alertdialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(last("post", `${SSO}/disable`)).toBeUndefined();

    fireEvent.click(screen.getByRole("switch", { name: "Toggle SSO" }));
    confirm = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Disable SSO" }),
    );
    expect(await toast("Failed to disable SSO")).toBeInTheDocument();
  });
});
