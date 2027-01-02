"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  apiRequest,
  type AuthResponse,
  type AuthUserSummary,
  getInMemoryAccessToken,
  refreshSessionSingleFlight,
  setInMemoryAccessToken,
} from "./api-client";

export interface RegisterPatientInput {
  firstName: string;
  lastName: string;
  phone: string;
  password: string;
  email?: string | null;
  preferredLocale?: "en" | "fr" | "de" | "tr";
  countryCode?: string;
  ageConfirmed18Plus?: boolean;
  privacyConsentAccepted?: boolean;
  marketingOptIn?: boolean;
}

interface AuthContextValue {
  user: AuthUserSummary | null;
  isHydrating: boolean;
  isAuthenticated: boolean;
  login: (identifier: string, password: string) => Promise<AuthUserSummary>;
  registerPatient: (input: RegisterPatientInput) => Promise<AuthUserSummary>;
  applyMfaElevation: (accessToken: string) => Promise<AuthUserSummary>;
  applySession: (accessToken: string, nextUser: AuthUserSummary) => void;
  updateUserSummary: (patch: Partial<AuthUserSummary>) => void;
  refreshUser: () => Promise<AuthUserSummary | null>;
  logout: () => Promise<void>;
  clearLocalSession: () => void;
  getAccessToken: () => string | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function hasSessionHintCookie(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie
    .split(";")
    .some((c) => c.trim().startsWith("syc_has_session=1"));
}

function setSessionHintCookie(present: boolean): void {
  if (typeof document === "undefined") return;
  const secureFlag =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "; Secure"
      : "";
  if (present) {
    document.cookie = `syc_has_session=1; Path=/; SameSite=Lax${secureFlag}`;
  } else {
    document.cookie = `syc_has_session=; Path=/; Max-Age=0; SameSite=Lax${secureFlag}`;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUserSummary | null>(null);
  const [isHydrating, setIsHydrating] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!hasSessionHintCookie()) {
        if (active) {
          setUser(null);
          setIsHydrating(false);
        }
        return;
      }
      const refreshed = await refreshSessionSingleFlight();
      if (!refreshed) {
        setSessionHintCookie(false);
      }
      if (active) {
        setUser(refreshed?.user ?? null);
        setIsHydrating(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (identifier: string, password: string) => {
    const res = await apiRequest<AuthResponse>("/api/v1/auth/login", {
      method: "POST",
      auth: false,
      retryOnUnauthorized: false,
      body: { identifier: identifier.trim(), password },
    });
    setInMemoryAccessToken(res.accessToken);
    setSessionHintCookie(true);
    setUser(res.user);
    return res.user;
  }, []);

  const registerPatient = useCallback(async (input: RegisterPatientInput) => {
    const payload: Record<string, unknown> = {
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      phone: input.phone.trim(),
      password: input.password,
      preferredLocale: input.preferredLocale ?? "en",
      countryCode: input.countryCode ?? "GB",
      ageConfirmed18Plus: input.ageConfirmed18Plus ?? true,
      privacyConsentAccepted: input.privacyConsentAccepted ?? true,
      marketingOptIn: input.marketingOptIn ?? false,
    };
    if (input.email && input.email.trim()) {
      payload.email = input.email.trim();
    }
    const res = await apiRequest<AuthResponse>(
      "/api/v1/auth/register-patient",
      {
        method: "POST",
        auth: false,
        retryOnUnauthorized: false,
        body: payload,
      },
    );
    setInMemoryAccessToken(res.accessToken);
    setSessionHintCookie(true);
    setUser(res.user);
    return res.user;
  }, []);

  const updateUserSummary = useCallback((patch: Partial<AuthUserSummary>) => {
    setUser((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const updatedUser = await apiRequest<AuthUserSummary>("/api/v1/auth/me");
      setUser(updatedUser);
      return updatedUser;
    } catch {
      return null;
    }
  }, []);

  const applyMfaElevation = useCallback(async (accessToken: string) => {
    setInMemoryAccessToken(accessToken);
    setSessionHintCookie(true);
    const updatedUser = await apiRequest<AuthUserSummary>("/api/v1/auth/me", {
      retryOnUnauthorized: false,
    });
    setUser(updatedUser);
    return updatedUser;
  }, []);

  const applySession = useCallback(
    (accessToken: string, nextUser: AuthUserSummary) => {
      setInMemoryAccessToken(accessToken);
      setSessionHintCookie(true);
      setUser(nextUser);
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest<void>("/api/v1/auth/logout", {
        method: "POST",
        headers: { "X-SYC-CSRF": "1" },
        retryOnUnauthorized: false,
      });
    } finally {
      setInMemoryAccessToken(null);
      setSessionHintCookie(false);
      setUser(null);
    }
  }, []);

  const clearLocalSession = useCallback(() => {
    setInMemoryAccessToken(null);
    setSessionHintCookie(false);
    setUser(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isHydrating,
      isAuthenticated: Boolean(user),
      login,
      registerPatient,
      applyMfaElevation,
      applySession,
      updateUserSummary,
      refreshUser,
      logout,
      clearLocalSession,
      getAccessToken: getInMemoryAccessToken,
    }),
    [
      user,
      isHydrating,
      login,
      registerPatient,
      applyMfaElevation,
      applySession,
      updateUserSummary,
      refreshUser,
      logout,
      clearLocalSession,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return ctx;
}
