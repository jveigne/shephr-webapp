import { apiFetch } from "./api";

// Lot T2 (JP 14/09) — trésoriers du module Dons. « Trésorier » est une FONCTION, pas un rang : une
// personne du ministère (membre, dirigeant…) est nommée sur UN nœud de l'arbre (nation › région /
// état › ville › assemblée de maison) et lit alors les dons de toutes les assemblées sous ce nœud.
// Une personne peut porter plusieurs nominations. Routes `/api/church/admin/treasurers` (garde
// service : SUPER_ADMIN ou SECRETARIAT du ministère — `AdminTreasurerServiceImpl.requireSuperAdminOrSecretariat`),
// SANS `@RequiresModule("DONATIONS")` : on peut nommer avant l'activation des Dons.

/** Mirrors com.excellence.back.org.node.OrgNodeType — c'est le type du nœud qui donne l'étendue. */
export type TreasurerNodeType = "NATION" | "REGION" | "CITY" | "ASSEMBLY";

/** Mirrors com.excellence.back.donation.treasury.dto.TreasurerAssignmentResponse */
export interface TreasurerAssignmentResponse {
  id: string;
  userId: string;
  /** Noms résolus par le serveur ; `null` si le compte a été supprimé depuis. */
  userFullName: string | null;
  /** Identifiant de connexion — distingue deux homonymes. */
  userUsername: string | null;
  nodeId: string;
  nodeName: string;
  nodeType: TreasurerNodeType;
  ministryId: string;
  active: boolean;
  /** Instant ISO. */
  createdAt: string;
  createdById: string | null;
  createdByName: string | null;
}

/** Mirrors com.excellence.back.donation.treasury.dto.TreasurerAssignmentRequest — une personne, un nœud. */
export interface TreasurerAssignmentRequest {
  userId: string;
  /** Id du nœud `org_node` — le même que celui du pays / de la région / de la ville / de l'assemblée (reprise d'ids B1). */
  nodeId: string;
}

export interface TreasurerQuery {
  nodeId?: string;
  userId?: string;
  includeInactive?: boolean;
}

/**
 * Nominations de trésorier.
 *
 * <p>⚠ Le serveur n'a PAS de filtre `ministryId` : sans `nodeId` ni `userId`, un SUPER_ADMIN reçoit
 * les nominations de TOUS les ministères (filtre de tenancy null) ; c'est à l'écran de ne garder que
 * celles du ministère choisi (champ `ministryId` de chaque ligne). Tri serveur : personne puis nœud.
 */
export function listTreasurers(q: TreasurerQuery = {}): Promise<TreasurerAssignmentResponse[]> {
  const p = new URLSearchParams();
  if (q.nodeId) p.set("nodeId", q.nodeId);
  if (q.userId) p.set("userId", q.userId);
  if (q.includeInactive) p.set("includeInactive", "true");
  const s = p.toString();
  return apiFetch<TreasurerAssignmentResponse[]>(`/api/church/admin/treasurers${s ? `?${s}` : ""}`);
}

/**
 * Nomme une personne trésorière d'un nœud (201). Idempotent : re-nommer la même personne sur le
 * même nœud RÉACTIVE la nomination retirée au lieu d'en créer une seconde.
 *
 * <p>Erreurs : 422 `TREASURER_MINISTRY_MISMATCH` (personne d'un autre ministère), 404
 * `RESOURCE_NOT_FOUND` (nœud absent de l'arbre `org_node`, ou compte inconnu), 403 `UNAUTHORIZED_ACCESS`.
 */
export function assignTreasurer(req: TreasurerAssignmentRequest): Promise<TreasurerAssignmentResponse> {
  return apiFetch<TreasurerAssignmentResponse>("/api/church/admin/treasurers", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

/** Retire une nomination (204) — désactivation, jamais suppression ; effet immédiat, sans nouveau login. */
export function revokeTreasurer(id: string): Promise<void> {
  return apiFetch<void>(`/api/church/admin/treasurers/${encodeURIComponent(id)}`, { method: "DELETE" });
}
