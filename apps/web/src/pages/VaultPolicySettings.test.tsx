import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { vi, it, expect, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TestProviders } from "../test/TestProviders";
import { VaultPolicySettings } from "./VaultPolicySettings";
import { vaultAccessApi } from "../features/vault/access-api";
let role = "OWNER";
vi.mock("../auth/AuthContext", async original => ({ ...await original<object>(), useAuth: () => ({ user: { id: "owner-1", role } }) }));
beforeEach(() => { vi.restoreAllMocks(); localStorage.clear(); role = "OWNER"; });
it("saves the owner's switch using the policy revision", async () => {
  vi.spyOn(vaultAccessApi, "policy").mockResolvedValue({ enabled: false, configured: true, revision: 2 });
  const save = vi.spyOn(vaultAccessApi, "savePolicy").mockResolvedValue({ enabled: true, configured: true, revision: 3 });
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><VaultPolicySettings /></QueryClientProvider>); const toggle = await screen.findByRole("switch", { name: "启用加密书库" });
  const header = screen.getByTestId("vault-policy-header");
  expect(getComputedStyle(header).flexDirection).toBe("row");
  expect(header.closest(".bk-settings-card")).not.toBeNull();
  fireEvent.click(toggle);
  await waitFor(() => expect(save).toHaveBeenCalledWith(true, 2)); await waitFor(() => expect(toggle).toBeChecked());
  expect(await screen.findByText("已自动保存")).toBeInTheDocument();
  expect(client.getQueryData(["vault-navigation-status", "owner-1"])).toBe(true);
});
it("disables enabling when the server encryption key is not configured", async () => {
  vi.spyOn(vaultAccessApi, "policy").mockResolvedValue({ enabled: false, configured: false, revision: 0 }); render(<TestProviders><VaultPolicySettings /></TestProviders>);
  expect(await screen.findByRole("switch", { name: "启用加密书库" })).toBeDisabled();
});
it("keeps administrators read-only", async () => {
  role = "ADMIN"; vi.spyOn(vaultAccessApi, "policy").mockResolvedValue({ enabled: true, configured: true, revision: 1 }); render(<TestProviders><VaultPolicySettings /></TestProviders>);
  expect(await screen.findByRole("switch", { name: "启用加密书库" })).toBeDisabled();
});

it("localizes VaultPolicySettings and unconfigured warning with env var verbatim in English", async () => {
  vi.spyOn(vaultAccessApi, "policy").mockResolvedValue({ enabled: false, configured: false, revision: 0 });
  render(<TestProviders locale="en"><VaultPolicySettings /></TestProviders>);
  expect(await screen.findByRole("heading", { name: "Vault" })).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "Enable Vault" })).toBeDisabled();
  expect(screen.getByText(/Set HUMITE_TWO_FACTOR_ENCRYPTION_KEY on the server and restart before enabling the vault\./)).toBeInTheDocument();
});
