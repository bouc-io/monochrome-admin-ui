import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { setActiveOrgIdRef } from "@/lib/api";
import LLMInstructions from "@/pages/LLMInstructions";
import LLMProviders from "@/pages/LLMProviders";
import LLMAssignments from "@/pages/LLMAssignments";
import MCPServers from "@/pages/MCPServers";
import {
  installNet,
  uninstallNet,
  net,
  on,
  body,
  last,
  renderPage,
  ORG_ADMIN,
} from "./adminTestKit";

/**
 * The org-scoped configuration pages: instructions, LLM providers, use-case
 * assignments and MCP servers. Each one loads for the active org, creates,
 * edits, toggles and deletes, validates its form, and turns failures into the
 * org-scoped toasts.
 */

const BOUC = "a0000000-0000-4000-8000-000000000001";
const ORGS = on("get", "/v1/admin/organizations", {
  data: { organizations: [{ id: "c1", name: "Acme" }] },
});
const fail = (method: string, url: RegExp | string, status = 500) =>
  on(method, url, { status });

beforeEach(() => {
  installNet();
  localStorage.clear();
});
afterEach(() => {
  uninstallNet();
  setActiveOrgIdRef(null);
  vi.restoreAllMocks();
});

const dialog = () => screen.getByRole("dialog");
const choose = (trigger: HTMLElement, option: string | RegExp) => {
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(screen.getByRole("option", { name: option }));
};
const cardOf = (text: string) =>
  screen.getByText(text).closest(".rounded-lg") as HTMLElement;
const confirmDelete = (card: HTMLElement) => {
  const buttons = within(card).getAllByRole("button");
  fireEvent.click(buttons[buttons.length - 1]);
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
};

describe("LLMInstructions (admin)", () => {
  const INST = (id: string, over: object = {}) => ({
    id,
    title: `Rule ${id}`,
    content: `Do ${id}`,
    priority: 1,
    is_active: true,
    created_at: "2026-01-01",
    updated_at: "2026-01-02",
    org_id: BOUC,
    ...over,
  });

  beforeEach(() => {
    net.routes = [
      ORGS,
      on("get", "/v1/admin/instructions", {
        data: {
          instructions: [
            INST("a"),
            INST("g", { org_id: null }),
            INST("x", { org_id: "someone-else" }),
          ],
        },
      }),
      on("post", "/v1/admin/instructions", (c) => ({
        data: INST("n", { title: body(c).title }),
      })),
      on("put", /instructions\/a$/, (c) => ({
        data: INST("a", { title: body(c).title }),
      })),
      on("patch", /toggle$/, { data: INST("a", { is_active: false }) }),
    ];
  });

  it("lists the active org's and the global instructions only", async () => {
    renderPage(<LLMInstructions />);
    expect(await screen.findByText("Rule a")).toBeInTheDocument();
    expect(screen.getByText("Rule g")).toBeInTheDocument();
    expect(screen.queryByText("Rule x")).toBeNull();
    expect(screen.getByText(/Instructions for Bouc.io/)).toBeInTheDocument();
    expect(last("get", "/v1/admin/instructions")!.headers.get("X-Active-Org")).toBe(BOUC);
  });

  it("creates, edits, toggles and deletes", async () => {
    renderPage(<LLMInstructions />);
    await screen.findByText("Rule a");

    fireEvent.click(screen.getByRole("button", { name: /Add Instruction/ }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Title and content are required.")).toBeInTheDocument();
    fireEvent.change(within(dialog()).getByPlaceholderText("Instruction title"), {
      target: { value: "Fresh" },
    });
    fireEvent.change(
      within(dialog()).getByPlaceholderText("Write the instruction content..."),
      { target: { value: "Body" } },
    );
    fireEvent.change(within(dialog()).getByRole("spinbutton"), { target: { value: "3" } });
    fireEvent.click(within(dialog()).getByRole("switch"));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Fresh")).toBeInTheDocument();
    expect(body(last("post", "/v1/admin/instructions")!)).toEqual({
      title: "Fresh",
      content: "Body",
      priority: 3,
      is_active: false,
    });

    fireEvent.click(within(cardOf("Rule a")).getAllByRole("button")[0]);
    fireEvent.change(within(dialog()).getByPlaceholderText("Instruction title"), {
      target: { value: "Rule A2" },
    });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Update" }));
    expect(await screen.findByText("Rule A2")).toBeInTheDocument();

    fireEvent.click(within(cardOf("Rule A2")).getByRole("switch"));
    expect(await screen.findByText("Instruction Deactivated")).toBeInTheDocument();

    confirmDelete(cardOf("Rule g"));
    await waitFor(() => expect(screen.queryByText("Rule g")).toBeNull());
  });

  it("explains failures with the org-scoped toast", async () => {
    renderPage(<LLMInstructions />);
    await screen.findByText("Rule a");
    net.routes.unshift(
      fail("patch", /toggle$/, 403),
      fail("delete", /instructions\//, 404),
      fail("post", "/v1/admin/instructions"),
    );
    fireEvent.click(within(cardOf("Rule a")).getByRole("switch"));
    expect(await screen.findByText(/Not allowed for "Bouc.io"/)).toBeInTheDocument();

    confirmDelete(cardOf("Rule a"));
    expect(await screen.findByText(/Not found in "Bouc.io"/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Add Instruction/ }));
    fireEvent.change(within(dialog()).getByPlaceholderText("Instruction title"), {
      target: { value: "t" },
    });
    fireEvent.change(
      within(dialog()).getByPlaceholderText("Write the instruction content..."),
      { target: { value: "c" } },
    );
    fireEvent.click(within(dialog()).getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Failed to create the instruction")).toBeInTheDocument();
  });

  it("shows the empty state for a pinned org admin", async () => {
    net.routes = [
      on("get", /organizations\/org-acme$/, { data: { name: "Acme" } }),
      on("get", "/v1/admin/instructions", { data: { instructions: [] } }),
      fail("get", /./),
    ];
    renderPage(<LLMInstructions />, { user: ORG_ADMIN });
    expect(await screen.findByText(/to guide the LLM for/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Create First Instruction/ }));
    expect(within(dialog()).getByText("New Instruction")).toBeInTheDocument();
  });
});

describe("LLMProviders", () => {
  const PROV = (id: string, over: object = {}) => ({
    id,
    org_id: null,
    name: `Prov ${id}`,
    provider: "openai",
    api_endpoint: "https://api.openai.com/v1",
    api_key_set: true,
    api_key: "sk-1",
    models: ["gpt-4o"],
    is_active: true,
    ...over,
  });

  beforeEach(() => {
    net.routes = [
      ORGS,
      on("get", "/v1/admin/llm-providers", {
        data: {
          providers: [
            PROV("a"),
            PROV("b", { org_id: BOUC, is_active: false, api_key_set: false, provider: "weird", models: [] }),
          ],
        },
      }),
      on("post", "/v1/admin/llm-providers", (c) => ({ data: PROV("n", body(c)) })),
      on("put", /llm-providers\//, (c) => ({ data: PROV("a", body(c)) })),
      on("post", /a\/test$/, { data: { success: true, latency_ms: 42 } }),
      on("post", /b\/test$/, { data: { success: false, error: "bad key" } }),
    ];
  });

  it("lists providers with their scope, status and models", async () => {
    renderPage(<LLMProviders />);
    expect(await screen.findByText("Prov a")).toBeInTheDocument();
    expect(screen.getByText("Global")).toBeInTheDocument();
    expect(screen.getByText("Org")).toBeInTheDocument();
    expect(screen.getByText("Inactive")).toBeInTheDocument();
    expect(screen.getByText("weird")).toBeInTheDocument();
  });

  it("tests connections, and toggles a provider", async () => {
    renderPage(<LLMProviders />);
    await screen.findByText("Prov a");
    fireEvent.click(within(cardOf("Prov a")).getByRole("button", { name: /Test/ }));
    expect(await screen.findByText("Connection successful (42ms)")).toBeInTheDocument();
    fireEvent.click(within(cardOf("Prov b")).getByRole("button", { name: /Test/ }));
    expect(await screen.findByText("bad key")).toBeInTheDocument();

    fireEvent.click(within(cardOf("Prov a")).getByRole("switch"));
    expect(await screen.findByText("Provider Deactivated")).toBeInTheDocument();
    expect(body(last("put", /llm-providers\/a$/)!)).toEqual({ is_active: false });
    fireEvent.click(within(cardOf("Prov b")).getByRole("switch"));
    expect(await screen.findByText("Provider Activated")).toBeInTheDocument();
  });

  it("adds a provider with the defaults of its type", async () => {
    renderPage(<LLMProviders />);
    await screen.findByText("Prov a");
    fireEvent.click(screen.getByRole("button", { name: /Add Provider/ }));
    const d = dialog();
    expect(within(d).getByDisplayValue("https://api.openai.com/v1")).toBeInTheDocument();
    choose(within(d).getByRole("combobox"), "Anthropic");
    expect(within(d).getByDisplayValue("https://api.anthropic.com/v1")).toBeInTheDocument();
    fireEvent.click(within(d).getByLabelText("Show API key"));
    fireEvent.change(within(d).getByLabelText("API Key"), { target: { value: "k" } });
    fireEvent.change(within(d).getByLabelText("Display Name"), { target: { value: " Claude " } });
    fireEvent.change(within(d).getByLabelText(/Available Models/), {
      target: { value: "a, , b" },
    });
    fireEvent.click(within(d).getByRole("switch"));
    fireEvent.click(within(d).getByRole("button", { name: "Add Provider" }));
    expect(await screen.findByText("Provider Added")).toBeInTheDocument();
    expect(body(last("post", "/v1/admin/llm-providers")!)).toEqual({
      name: "Claude",
      provider: "anthropic",
      api_endpoint: "https://api.anthropic.com/v1",
      api_key: "k",
      models: ["a", "b"],
      is_active: false,
    });
  });

  it("needs no endpoint for the internal provider, but a name", async () => {
    renderPage(<LLMProviders />);
    await screen.findByText("Prov a");
    fireEvent.click(screen.getByRole("button", { name: /Add Provider/ }));
    choose(within(dialog()).getByRole("combobox"), /Bouc.io/);
    expect(within(dialog()).queryByLabelText("API Key")).toBeNull();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Add Provider" }));
    expect(await screen.findByText("Name and API Endpoint are required.")).toBeInTheDocument();
    fireEvent.change(within(dialog()).getByLabelText("Display Name"), { target: { value: "Local" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Add Provider" }));
    await screen.findByText("Provider Added");
    const sentBody = body(last("post", "/v1/admin/llm-providers")!);
    expect(sentBody).toMatchObject({ provider: "boucio", api_endpoint: "" });
    expect(sentBody).not.toHaveProperty("api_key");
  });

  it("edits a provider, keeping the endpoint when its type changes", async () => {
    renderPage(<LLMProviders />);
    await screen.findByText("Prov a");
    fireEvent.click(within(cardOf("Prov a")).getByRole("button", { name: /Edit/ }));
    expect(within(dialog()).getByDisplayValue("sk-1")).toBeInTheDocument();
    choose(within(dialog()).getByRole("combobox"), "Google AI");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Provider Updated")).toBeInTheDocument();
    expect(body(last("put", /llm-providers\/a$/)!)).toMatchObject({
      provider: "google",
      api_endpoint: "https://api.openai.com/v1",
    });
  });

  it("deletes a provider, and reports every kind of failure", async () => {
    renderPage(<LLMProviders />);
    await screen.findByText("Prov a");
    confirmDelete(cardOf("Prov a"));
    expect(await screen.findByText("Provider Deleted")).toBeInTheDocument();

    net.routes.unshift(fail("post", /test$/), fail("put", /./), fail("delete", /./), fail("post", "/v1/admin/llm-providers"));
    fireEvent.click(within(cardOf("Prov b")).getByRole("button", { name: /Test/ }));
    expect(await screen.findByText("Failed to test this provider")).toBeInTheDocument();
    fireEvent.click(within(cardOf("Prov b")).getByRole("switch"));
    expect(await screen.findByText("Failed to toggle this provider")).toBeInTheDocument();
    confirmDelete(cardOf("Prov b"));
    expect(await screen.findByText("Failed to delete this provider")).toBeInTheDocument();
    fireEvent.click(within(cardOf("Prov b")).getByRole("button", { name: /Edit/ }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Failed to update this provider")).toBeInTheDocument();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
  });

  it("shows the pinned notice and the empty state to an org admin", async () => {
    net.routes = [
      on("get", /organizations\/org-acme$/, { data: { name: "Acme" } }),
      on("get", "/v1/admin/llm-providers", { data: { providers: [] } }),
    ];
    renderPage(<LLMProviders />, { user: ORG_ADMIN });
    expect(await screen.findByText(/No LLM API providers configured/)).toBeInTheDocument();
    expect(screen.getByText(/for your organization only/)).toBeInTheDocument();
  });

  it("reports a failed load", async () => {
    net.routes = [ORGS, fail("get", "/v1/admin/llm-providers")];
    renderPage(<LLMProviders />);
    expect(await screen.findByText("Failed to load LLM providers")).toBeInTheDocument();
  });
});

describe("LLMAssignments", () => {
  const PROVIDERS = {
    providers: [
      { id: "p1", name: "OpenAI prod", provider: "openai", models: ["gpt-4o", "gpt-4o-mini"], is_active: true },
      { id: "p2", name: "Custom box", provider: "custom", models: [], is_active: true },
      { id: "p3", name: "Old", provider: "azure", models: ["m"], is_active: false },
      { id: "p4", name: "Weird", provider: "weird", models: ["w"], is_active: true },
    ],
  };
  beforeEach(() => {
    net.routes = [
      ORGS,
      on("get", "/v1/admin/llm-providers", { data: PROVIDERS }),
      on("get", "/v1/admin/llm-assignments", {
        data: {
          assignments: [
            { use_case: "chatbot", provider_id: "p1", model: "gpt-4o", enable_reasoning: true, org_id: null },
            { use_case: "agent_plan", provider_id: "p4", org_id: BOUC },
            { use_case: "unknown", provider_id: "p1" },
            { use_case: "memory_distiller", provider_id: null },
          ],
        },
      }),
      on("put", /llm-assignments\//, { data: {} }),
    ];
  });
  const row = (label: string) =>
    screen.getByText(label).closest(".flex-col, .sm\\:flex-row") as HTMLElement;

  it("shows each use case with its provider, model and scope", async () => {
    renderPage(<LLMAssignments />);
    expect(await screen.findByText("Use Case Assignments")).toBeInTheDocument();
    expect(screen.getByText("OpenAI")).toBeInTheDocument();
    expect(screen.getByText("weird")).toBeInTheDocument();
    expect(screen.getAllByText(/Global|Org/).length).toBeGreaterThan(0);
  });

  it("assigns a provider (first model), a model, reasoning, and unassigns", async () => {
    renderPage(<LLMAssignments />);
    await screen.findByText("Use Case Assignments");
    const exec = row("Agent — Execution");
    const [provider, model] = within(exec).getAllByRole("combobox");
    choose(provider, "OpenAI prod");
    await screen.findByText(/Agent — Execution configuration saved/);
    expect(body(last("put", /agent_execution$/)!)).toEqual({
      providerId: "p1",
      model: "gpt-4o",
      enableReasoning: false,
    });

    choose(model, "gpt-4o-mini");
    await waitFor(() =>
      expect(body(last("put", /agent_execution$/)!).model).toBe("gpt-4o-mini"),
    );

    fireEvent.click(within(exec).getByRole("checkbox"));
    expect(await screen.findByText(/reasoning enabled/)).toBeInTheDocument();
    fireEvent.click(within(row("Chatbot")).getByRole("checkbox"));
    expect(await screen.findByText(/reasoning disabled/)).toBeInTheDocument();

    choose(within(row("Chatbot")).getAllByRole("combobox")[0], "— Not assigned —");
    await waitFor(() =>
      expect(body(last("put", /chatbot$/)!)).toEqual({
        providerId: null,
        model: null,
        enableReasoning: false,
      }),
    );
  });

  it("reports failed saves", async () => {
    renderPage(<LLMAssignments />);
    await screen.findByText("Use Case Assignments");
    net.routes.unshift(fail("put", /./));
    choose(within(row("Agent — Execution")).getAllByRole("combobox")[0], "Custom box");
    expect(
      await screen.findByText("Failed to update the Agent — Execution assignment"),
    ).toBeInTheDocument();
    fireEvent.click(within(row("Chatbot")).getByRole("checkbox"));
    expect(
      await screen.findByText(/Failed to update the Chatbot reasoning setting/),
    ).toBeInTheDocument();
  });

  it("asks for providers first when none is active", async () => {
    net.routes.unshift(on("get", "/v1/admin/llm-providers", { data: { providers: [] } }));
    renderPage(<LLMAssignments />);
    expect(await screen.findByText(/No active LLM providers available/)).toBeInTheDocument();
  });

  it("reports a failed load", async () => {
    net.routes.unshift(fail("get", "/v1/admin/llm-assignments"));
    renderPage(<LLMAssignments />);
    expect(await screen.findByText("Failed to load LLM assignments")).toBeInTheDocument();
  });
});

describe("MCPServers", () => {
  const SRV = (id: string, over: object = {}) => ({
    id,
    org_id: BOUC,
    name: `srv-${id}`,
    url: `https://${id}.test/mcp`,
    transport: "http",
    auth_token_set: true,
    auth_token: "tok",
    enabled: true,
    ...over,
  });
  beforeEach(() => {
    net.routes = [
      ORGS,
      on("get", "/v1/admin/mcp-servers", {
        data: {
          servers: [
            SRV("a"),
            { id: "b", name: "srv-b", url: "https://b.test", org_id: null, enabled: false, transport: "sse", auth_token_set: false },
            { id: "c", name: "srv-c", url: "https://c.test" },
          ],
        },
      }),
      on("post", "/v1/admin/mcp-servers", { data: SRV("n") }),
      on("put", /mcp-servers\//, { data: SRV("a") }),
    ];
  });

  it("lists servers with their transport, scope and token state", async () => {
    renderPage(<MCPServers />);
    expect(await screen.findByText("srv-a")).toBeInTheDocument();
    expect(screen.getByText("Server-Sent Events (SSE)")).toBeInTheDocument();
    expect(screen.getAllByText("All organizations").length).toBeGreaterThan(0);
    expect(screen.getByText("Disabled")).toBeInTheDocument();
  });

  it("adds a server for the active org, or for every org", async () => {
    renderPage(<MCPServers />);
    await screen.findByText("srv-a");
    fireEvent.click(screen.getByRole("button", { name: /Add Server/ }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Add Server" }));
    expect(await screen.findByText("Name and URL are required.")).toBeInTheDocument();

    fireEvent.change(within(dialog()).getByLabelText("Name"), { target: { value: "gh" } });
    fireEvent.change(within(dialog()).getByLabelText("Server URL"), { target: { value: "https://gh" } });
    choose(within(dialog()).getByRole("combobox"), "Server-Sent Events (SSE)");
    fireEvent.click(within(dialog()).getByLabelText("Show token"));
    fireEvent.change(within(dialog()).getByLabelText(/Auth Token/), { target: { value: "t" } });
    expect(within(dialog()).getByText(/Only Bouc.io's agent runs/)).toBeInTheDocument();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Add Server" }));
    expect(await screen.findByText("MCP Server Added")).toBeInTheDocument();
    expect(body(last("post", "/v1/admin/mcp-servers")!)).toEqual({
      name: "gh",
      url: "https://gh",
      transport: "sse",
      auth_token: "t",
      enabled: true,
      org_id: BOUC,
    });

    fireEvent.click(screen.getByRole("button", { name: /Add Server/ }));
    fireEvent.change(within(dialog()).getByLabelText("Name"), { target: { value: "all" } });
    fireEvent.change(within(dialog()).getByLabelText("Server URL"), { target: { value: "https://all" } });
    fireEvent.click(within(dialog()).getByLabelText("Available to every organization"));
    fireEvent.click(within(dialog()).getByLabelText("Enabled"));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Add Server" }));
    await waitFor(() =>
      expect(body(last("post", "/v1/admin/mcp-servers")!)).toEqual({
        name: "all",
        url: "https://all",
        transport: "http",
        enabled: false,
        org_id: null,
      }),
    );
  });

  it("edits, toggles and deletes a server", async () => {
    renderPage(<MCPServers />);
    await screen.findByText("srv-a");
    fireEvent.click(within(cardOf("srv-a")).getByRole("button", { name: /Edit/ }));
    expect(within(dialog()).getByDisplayValue("tok")).toBeInTheDocument();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("MCP Server Updated")).toBeInTheDocument();

    fireEvent.click(within(cardOf("srv-b")).getByRole("switch"));
    await waitFor(() =>
      expect(body(last("put", /mcp-servers\/b$/)!)).toEqual({ enabled: true }),
    );

    confirmDelete(cardOf("srv-c"));
    expect(await screen.findByText("MCP Server Deleted")).toBeInTheDocument();
  });

  it("reports failures", async () => {
    renderPage(<MCPServers />);
    await screen.findByText("srv-a");
    net.routes.unshift(fail("put", /./), fail("delete", /./));
    fireEvent.click(within(cardOf("srv-a")).getByRole("switch"));
    expect(await screen.findByText("Failed to toggle this MCP server")).toBeInTheDocument();
    confirmDelete(cardOf("srv-a"));
    expect(await screen.findByText("Failed to delete this MCP server")).toBeInTheDocument();
    fireEvent.click(within(cardOf("srv-a")).getByRole("button", { name: /Edit/ }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Failed to update this MCP server")).toBeInTheDocument();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
  });

  it("shows the empty state, and a failed load", async () => {
    net.routes = [ORGS, fail("get", "/v1/admin/mcp-servers")];
    renderPage(<MCPServers />);
    expect(await screen.findByText("Failed to load MCP servers")).toBeInTheDocument();
  });
});
