/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { adminApiClient, setActiveOrgIdRef } from "@/lib/api";
import { useOrganizationsApi } from "@/lib/organizationsApi";

const SWITCHER_ORG = "a0000000-0000-4000-8000-000000000001";
const ROW_ORG = "c0000000-0000-4000-8000-0000000000aa";

const ORG = {
  id: ROW_ORG,
  name: "Acme",
  slug: "acme",
  tier: "company",
  status: "active",
  _count: { members: 2 },
};

let sent: InternalAxiosRequestConfig[];
const originalAdapter = adminApiClient.defaults.adapter;

// Records every request and answers with whatever shape the hook expects.
const recordingAdapter: AxiosAdapter = async (config) => {
  sent.push(config);
  const url = config.url ?? "";
  let data: unknown = {};
  if (url === "/v1/admin/organizations") data = { organizations: [ORG] };
  else if (url.endsWith("/members")) data = { members: [] };
  else if (url.includes("/members/")) data = { id: "m1", org_id: ROW_ORG };
  else data = { ...ORG, members: [] };
  return { data, status: 200, statusText: "OK", headers: {}, config };
};

const headerOf = (config: InternalAxiosRequestConfig) =>
  config.headers.get("X-Active-Org");

const lastTo = (method: string, url: string) =>
  [...sent].reverse().find((c) => c.method === method && c.url === url)!;

beforeEach(() => {
  sent = [];
  adminApiClient.defaults.adapter = recordingAdapter;
  // The switcher has an org selected on some other page.
  setActiveOrgIdRef(SWITCHER_ORG);
});

afterEach(() => {
  adminApiClient.defaults.adapter = originalAdapter;
  setActiveOrgIdRef(null);
});

const renderOrgs = async () => {
  const hook = renderHook(() => useOrganizationsApi());
  await waitFor(() =>
    expect(hook.result.current.organizations).toHaveLength(1),
  );
  return hook.result;
};

describe("Organizations directory requests", () => {
  it("asks for the full directory instead of the switcher's org", async () => {
    await renderOrgs();
    const list = lastTo("get", "/v1/admin/organizations");
    expect(list.params).toEqual({ scope: "all" });
  });

  it("targets the row's org, not the switcher's, for every per-org call", async () => {
    const api = await renderOrgs();
    const base = `/v1/admin/organizations/${ROW_ORG}`;

    await act(async () => {
      await api.current.fetchOrganization(ROW_ORG);
      await api.current.updateOrganization(ROW_ORG, { name: "Acme 2" });
      await api.current.fetchMembers(ROW_ORG);
      await api.current.addMember(ROW_ORG, { email: "a@example.test" });
      await api.current.updateMemberRole(ROW_ORG, "m1", "admin");
      await api.current.removeMember(ROW_ORG, "m1");
      await api.current.deleteOrganization(ROW_ORG);
    });

    const calls = [
      lastTo("get", base),
      lastTo("put", base),
      lastTo("get", `${base}/members`),
      lastTo("post", `${base}/members`),
      lastTo("put", `${base}/members/m1`),
      lastTo("delete", `${base}/members/m1`),
      lastTo("delete", base),
    ];
    for (const call of calls) expect(headerOf(call)).toBe(ROW_ORG);
  });
});

describe("X-Active-Org interceptor", () => {
  it("still sends the switcher's org on requests that name none", async () => {
    await adminApiClient.get("/v1/admin/llm-providers");
    expect(headerOf(sent[0])).toBe(SWITCHER_ORG);
  });

  it("sends nothing when no org is selected", async () => {
    setActiveOrgIdRef(null);
    await adminApiClient.get("/v1/admin/llm-providers");
    expect(headerOf(sent[0])).toBeUndefined();
  });
});
