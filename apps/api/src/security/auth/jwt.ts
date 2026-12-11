import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  type KeyObject,
} from "node:crypto";
import { jwtVerify, SignJWT, type JWSHeaderParameters } from "jose";
import type { UserRole } from "@syc/shared-types";
import type { AppEnv } from "../../config/env.js";

export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
  cid: string | null;
  mfa: boolean;
  sid: string;
  jti: string;
}

export class EdDsaJwtService {
  private readonly privateKey: KeyObject;
  private readonly publicKeysByKid = new Map<string, KeyObject>();
  private readonly defaultPublicKey: KeyObject;
  private readonly kid: string;

  constructor(env: AppEnv) {
    this.kid = env.JWT_KID;

    if (env.JWT_ED25519_PRIVATE_KEY_B64 && env.JWT_ED25519_PUBLIC_KEY_B64) {
      const privPem = Buffer.from(
        env.JWT_ED25519_PRIVATE_KEY_B64,
        "base64",
      ).toString("utf8");
      const pubPem = Buffer.from(
        env.JWT_ED25519_PUBLIC_KEY_B64,
        "base64",
      ).toString("utf8");
      this.privateKey = createPrivateKey(privPem);
      this.defaultPublicKey = createPublicKey(pubPem);
    } else {
      if (env.NODE_ENV === "production") {
        throw new Error(
          "JWT_ED25519_PRIVATE_KEY_B64 and JWT_ED25519_PUBLIC_KEY_B64 are required in production",
        );
      }
      const pair = generateKeyPairSync("ed25519");
      this.privateKey = pair.privateKey;
      this.defaultPublicKey = pair.publicKey;
    }

    this.publicKeysByKid.set(this.kid, this.defaultPublicKey);

    if (env.JWT_ED25519_PREVIOUS_PUBLIC_KEY_B64) {
      const prevPem = Buffer.from(
        env.JWT_ED25519_PREVIOUS_PUBLIC_KEY_B64,
        "base64",
      ).toString("utf8");
      const prevKey = createPublicKey(prevPem);
      const prevKid = env.JWT_PREVIOUS_KID || "previous";
      this.publicKeysByKid.set(prevKid, prevKey);
    }
  }

  async signAccessToken(
    claims: Omit<AccessTokenClaims, "jti">,
  ): Promise<string> {
    const jti = randomUUID();
    return new SignJWT({
      role: claims.role,
      cid: claims.cid,
      mfa: claims.mfa,
      sid: claims.sid,
    })
      .setProtectedHeader({ alg: "EdDSA", kid: this.kid, typ: "JWT" })
      .setIssuer("selectyourclinic-api")
      .setAudience("selectyourclinic-clients")
      .setSubject(claims.sub)
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(this.privateKey);
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    const getKey = (header: JWSHeaderParameters): KeyObject => {
      if (header.kid && this.publicKeysByKid.has(header.kid)) {
        return this.publicKeysByKid.get(header.kid)!;
      }
      return this.defaultPublicKey;
    };

    const { payload } = await jwtVerify(token, getKey, {
      algorithms: ["EdDSA"],
      issuer: "selectyourclinic-api",
      audience: "selectyourclinic-clients",
    });

    if (
      typeof payload.sub !== "string" ||
      typeof payload.role !== "string" ||
      typeof payload.mfa !== "boolean" ||
      typeof payload.sid !== "string" ||
      typeof payload.jti !== "string"
    ) {
      throw new Error("Invalid JWT claims structure");
    }

    return {
      sub: payload.sub,
      role: payload.role as UserRole,
      cid: typeof payload.cid === "string" ? payload.cid : null,
      mfa: payload.mfa,
      sid: payload.sid,
      jti: payload.jti,
    };
  }
}
