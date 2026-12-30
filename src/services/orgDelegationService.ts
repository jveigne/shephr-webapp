import { apiFetch } from "./api";

// Lot « Organisation Yaoundé » (JP 29/12, contrat 02_Contrat_Organisation_Yaounde §6.3) — délégations :
// administrateur de VILLE ou d'ÉQUIPE. Ce n'est ni un rôle ni un titre : un simple membre peut être nommé,
// son compte ne change pas. La personne travaille ensuite dans l'espace ministère Shephr, jamais ici.

/** Mirrors com.excellence.back.org.delegation.DelegationKind */
export type DelegationKind = "CITY" | "TEAM";

/** Mirrors com.excellence.back.org.city.CityDtos.Ref */
export interface NamedRef {
  id: string;
  /** `null` si la ville ou l'équipe n'existe plus. */
  name: string | null;
}

/** Mirrors com.excellence.back.org.city.DelegationDtos.Delegation */
export interface OrgDelegation {
  id: string;
  kind: DelegationKind;
  city: NamedRef;
  /** `null` pour un administrateur de ville. */
  team: NamedRef | null;
  /** Noms `null` si le compte a été supprimé depuis. */
  user: { id: string; fullName: string | null; username: string | null };
  active: boolean;
  appointedByName: string | null;
  /** Instants ISO. */
  appointedAt: string;
  revokedAt: string | null;
}

/** Mirrors com.excellence.back.org.city.DelegationDtos.DelegationRequest — `teamId` exigé pour TEAM, interdit pour CITY. */
export interface OrgDelegationRequest {
  kind: DelegationKind;
  cityId: string;
  teamId?: string;
  userId: string;
}

/** Extrait de com.excellence.back.org.city.CityDtos.Team : ce dont le choix d'une équipe a besoin. */
export interface CityTeamRow {
  id: string;
  cityId: string;
  name: string;
  archived: boolean;
}

/** Délégations en cours, toutes villes confondues, la plus récente d'abord (SUPER_ADMIN). */
export function listOrgDelegations(): Promise<OrgDelegation[]> {
  return apiFetch<OrgDelegation[]>("/admin/org-delegations?active=true");
}

/**
 * Nomme une personne (201 ; 200 si elle l'était déjà : idempotent).
 *
 * <p>Erreurs : 400 `DELEGATION_INVALID`, 422 `DELEGATION_USER_NOT_ELIGIBLE` (compte inactif ou d'un autre
 * ministère), 422 `TEAM_ARCHIVED`, 404 `RESOURCE_NOT_FOUND` (ville inconnue).
 */
export function grantOrgDelegation(req: OrgDelegationRequest): Promise<OrgDelegation> {
  return apiFetch<OrgDelegation>("/admin/org-delegations", { method: "POST", body: JSON.stringify(req) });
}

/** Retire une délégation (204, idempotent) — effet immédiat, sans reconnexion ; le compte n'est pas touché. */
export function revokeOrgDelegation(id: string): Promise<void> {
  return apiFetch<void>(`/admin/org-delegations/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Équipes non archivées d'une ville ; liste vide pour une ville sans équipe. */
export function listCityTeams(cityId: string): Promise<CityTeamRow[]> {
  return apiFetch<CityTeamRow[]>(`/api/church/org/cities/${encodeURIComponent(cityId)}/teams`);
}
