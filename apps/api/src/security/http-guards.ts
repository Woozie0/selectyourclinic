import type { FastifyRequest, preHandlerHookHandler } from "fastify";
import { and, eq } from "drizzle-orm";
import type { UserRole } from "@syc/shared-types";
import type { AppEnv } from "../config/env.js";
import { withDbContext } from "../db/client.js";
import { clinicMembers } from "../db/schema.js";
import { getValkey } from "../infra/valkey.js";
import type { EdDsaJwtService } from "./auth/jwt.js";
import { ForbiddenError, UnauthorizedError } from "./errors.js";

export interface AuthenticatedActor {
  userId: string;
  role: UserRole;
  clinicId: string | null;
  mfa: boolean;
  sessionId: string;
  impersonatedByAdminId?: string | null;
}

declare module "fastify" {
  interface FastifyRequest {
    actor?: AuthenticatedActor;
  }
}

const PRIVILEGED_ROLES: ReadonlySet<UserRole> = new Set([
  "CLINIC_ADMIN",
  "CLINIC_STAFF",
  "PATIENT_GUIDE",
  "PLATFORM_ADMIN",
  "SUPER_ADMIN",
]);

export function createAuthGuards(jwtService: EdDsaJwtService, env: AppEnv) {
  const requireAuth: preHandlerHookHandler = async (request) => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedError("Missing Bearer authorization token");
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      throw new UnauthorizedError("Empty Bearer token");
    }

    let claims;
    try {
      claims = await jwtService.verifyAccessToken(token);
    } catch {
      throw new UnauthorizedError("Invalid or expired access token");
    }

    // Check immediate session revocation cache in Valkey (logout, token theft, forget-me)
    const valkey = getValkey();
    const isRevoked = await valkey.get(`session:revoked:${claims.sid}`);
    if (isRevoked !== null) {
      throw new UnauthorizedError("Session has been revoked", "SESSION_REVOKED");
    }

    let verifiedClinicId = claims.cid;

    // Zero-Trust: re-verify clinic membership in DB for clinic roles
    if (claims.role === "CLINIC_ADMIN" || claims.role === "CLINIC_STAFF") {
      if (!verifiedClinicId) {
        throw new ForbiddenError("Clinic membership required");
      }
      const member = await withDbContext(
        {
          userId: claims.sub,
          role: claims.role,
          clinicId: verifiedClinicId,
        },
        async (tx) => {
          const rows = await tx
            .select({
              clinicId: clinicMembers.clinicId,
              memberRole: clinicMembers.memberRole,
            })
            .from(clinicMembers)
            .where(
              and(
                eq(clinicMembers.userId, claims.sub),
                eq(clinicMembers.clinicId, verifiedClinicId!),
              ),
            )
            .limit(1);
          return rows[0] ?? null;
        },
      );

      if (!member || member.memberRole !== claims.role) {
        throw new ForbiddenError(
          "Clinic membership is no longer valid",
          "CLINIC_MEMBERSHIP_REVOKED",
        );
      }
      verifiedClinicId = member.clinicId;
    }

    request.actor = {
      userId: claims.sub,
      role: claims.role,
      clinicId: verifiedClinicId,
      mfa: claims.mfa,
      sessionId: claims.sid,
      impersonatedByAdminId: claims.imp ?? null,
    };
  };

  const requireMfaForPrivilegedRoles: preHandlerHookHandler = async (
    request,
  ) => {
    const actor = request.actor;
    if (!actor) {
      throw new UnauthorizedError();
    }
    if (PRIVILEGED_ROLES.has(actor.role) && !actor.mfa) {
      throw new ForbiddenError(
        "Two-factor authentication (TOTP) is required for this role",
        "MFA_REQUIRED",
      );
    }
  };

  const requireRoles = (
    allowedRoles: readonly UserRole[],
  ): preHandlerHookHandler => {
    const allowed = new Set<UserRole>(allowedRoles);
    return async (request) => {
      const actor = request.actor;
      if (!actor) {
        throw new UnauthorizedError();
      }
      if (!allowed.has(actor.role)) {
        throw new ForbiddenError(
          "Insufficient role permissions",
          "INSUFFICIENT_ROLE",
        );
      }
    };
  };

  /**
   * Double-check CSRF protection for cookie-bearing auth endpoints (/refresh, /logout):
   * 1. Requires custom header `X-SYC-CSRF: 1` (cannot be sent by plain HTML forms/cross-site simple requests).
   * 2. If `Origin` or `Referer` is present, its origin must match `CORS_ALLOWED_ORIGINS`.
   */
  const requireCsrfProtection: preHandlerHookHandler = async (
    request: FastifyRequest,
  ) => {
    const csrfHeader = request.headers["x-syc-csrf"];
    if (csrfHeader !== "1") {
      throw new ForbiddenError(
        "Missing or invalid X-SYC-CSRF header",
        "CSRF_CHECK_FAILED",
      );
    }

    const originHeader = request.headers.origin;
    if (originHeader && !env.CORS_ALLOWED_ORIGINS.includes(originHeader)) {
      throw new ForbiddenError("Origin not allowed", "CSRF_ORIGIN_DENIED");
    }

    const refererHeader = request.headers.referer;
    if (!originHeader && refererHeader) {
      try {
        const refOrigin = new URL(refererHeader).origin;
        if (!env.CORS_ALLOWED_ORIGINS.includes(refOrigin)) {
          throw new ForbiddenError(
            "Referer origin not allowed",
            "CSRF_ORIGIN_DENIED",
          );
        }
      } catch (err) {
        if (err instanceof ForbiddenError) throw err;
        throw new ForbiddenError("Malformed Referer header", "CSRF_ORIGIN_DENIED");
      }
    }
  };

  return {
    requireAuth,
    requireMfaForPrivilegedRoles,
    requireRoles,
    requireCsrfProtection,
  };
}
