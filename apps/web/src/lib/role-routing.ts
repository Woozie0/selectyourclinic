import type { AuthUserSummary } from "./api-client";

export function getDefaultHomeForUser(
  user: AuthUserSummary,
  explicitNext?: string | null,
): string {
  if (user.mfaRequired && !user.mfaVerified) {
    return user.mfaEnrolled ? "/mfa/challenge" : "/mfa/setup";
  }

  switch (user.role) {
    case "CLINIC_ADMIN":
    case "CLINIC_STAFF":
      if (explicitNext && explicitNext.startsWith("/clinic-portal")) {
        return explicitNext;
      }
      return "/clinic-portal";
    case "PATIENT_GUIDE":
      if (explicitNext && explicitNext.startsWith("/guide-portal")) {
        return explicitNext;
      }
      return "/guide-portal";
    case "PLATFORM_ADMIN":
    case "SUPER_ADMIN":
      if (explicitNext && explicitNext.startsWith("/admin")) {
        return explicitNext;
      }
      return "/admin";
    case "PATIENT":
    default:
      if (
        explicitNext &&
        !explicitNext.startsWith("/clinic-portal") &&
        !explicitNext.startsWith("/guide-portal") &&
        !explicitNext.startsWith("/admin") &&
        !explicitNext.startsWith("/mfa")
      ) {
        return explicitNext;
      }
      return "/discover";
  }
}
