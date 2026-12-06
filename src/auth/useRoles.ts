import { useMemo } from "react";
import { useAuth } from "./authcontext";
import { ROLES, type Role } from "./roles";

/**
 * Roles and org of the signed-in user, from the identity the adapter built
 * (Phase 13): roles are oauth2-proxy's userinfo `groups` (the realm roles, listed
 * without prefix), the org comes from GET /v1/admin/me. Nothing here decodes a
 * token. What it decides is cosmetic: every API checks roles and org again from
 * the verified token.
 */
export function useRoles() {
  const { user } = useAuth();

  const { roles, orgId } = useMemo<{
    roles: string[];
    orgId: string | null;
  }>(
    () => ({
      roles: user?.roles ?? [],
      orgId: user?.org_id ?? null,
    }),
    [user],
  );

  const hasRole = (role: Role): boolean => roles.includes(role);

  const hasAnyRole = (...allowedRoles: Role[]): boolean =>
    allowedRoles.some((r) => roles.includes(r));

  return { roles, orgId, hasRole, hasAnyRole };
}

export { ROLES };
