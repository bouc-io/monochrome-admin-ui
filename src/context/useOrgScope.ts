import { createContext, useContext } from "react";

export interface OrgScopeOption {
  id: string;
  name: string;
  group: "internal" | "customers";
  synthetic?: boolean;
}

export interface OrgScopeContextValue {
  activeOrgId: string | null;
  activeOrg: OrgScopeOption | null;
  availableOrgs: OrgScopeOption[];
  setActiveOrgId: (id: string) => void;
  isPinned: boolean;
  isLoading: boolean;
  canSwitch: boolean;
}

export const OrgScopeContext = createContext<OrgScopeContextValue | undefined>(
  undefined,
);

export function useOrgScope() {
  const ctx = useContext(OrgScopeContext);
  if (!ctx) throw new Error("useOrgScope must be used within OrgScopeProvider");
  return ctx;
}
