"use client";

import React, { useState } from "react";
import { AlertCircle, Eye, EyeOff, Lock } from "lucide-react";
import { Button } from "@/design-system";
import { ApiError, type AuthUserSummary } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { PhoneCountryInput, isValidE164 } from "./PhoneCountryInput";

export interface PatientAuthFormProps {
  initialMode?: "register" | "login";
  allowModeSwitch?: boolean;
  submitRegisterLabel?: string;
  submitLoginLabel?: string;
  onSuccess: (user: AuthUserSummary, mode: "register" | "login") => Promise<void> | void;
}

export function PatientAuthForm({
  initialMode = "register",
  allowModeSwitch = true,
  submitRegisterLabel = "Create my free access",
  submitLoginLabel = "Sign in",
  onSuccess,
}: PatientAuthFormProps) {
  const { registerPatient, login } = useAuth();
  const [mode, setMode] = useState<"register" | "login">(initialMode);

  // Register fields (phone-first, no email required)
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [countryCode, setCountryCode] = useState("GB");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // Login field (unified phone or email)
  const [identifier, setIdentifier] = useState("");

  // Custom inline validation errors (zero native HTML5 tooltips)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function clearFieldError(name: string) {
    setFieldErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }

  function validateRegister(): boolean {
    const errors: Record<string, string> = {};
    if (firstName.trim().length < 2) {
      errors.firstName = "Enter your first name (at least 2 characters).";
    }
    if (lastName.trim().length < 2) {
      errors.lastName = "Enter your last name (at least 2 characters).";
    }
    if (!phone || !isValidE164(phone)) {
      errors.phone =
        "Enter a valid phone number with country code (e.g. +44 7700 900123).";
    }
    if (password.length < 6) {
      errors.password = "Choose a password of at least 6 characters.";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  function validateLogin(): boolean {
    const errors: Record<string, string> = {};
    if (identifier.trim().length < 3) {
      errors.identifier = "Enter your phone number or email address.";
    }
    if (!password) {
      errors.password = "Enter your password.";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (mode === "register") {
      if (!validateRegister()) return;
      setSubmitting(true);
      try {
        const user = await registerPatient({
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          phone,
          password,
          preferredLocale: "en",
          countryCode,
        });
        await onSuccess(user, "register");
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.code === "PHONE_ALREADY_REGISTERED") {
            setFieldErrors({
              phone:
                "This phone number is already registered. Try signing in instead.",
            });
          } else {
            setFormError(err.detail);
          }
        } else {
          setFormError(
            "Unable to create your account right now. Please try again.",
          );
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!validateLogin()) return;
    setSubmitting(true);
    try {
      const user = await login(identifier.trim(), password);
      await onSuccess(user, "login");
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.detail);
      } else {
        setFormError("Unable to sign in right now. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {formError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-[#8C2D19]/40 bg-[#8C2D19]/8 p-3.5 text-[14px] text-[#8C2D19]"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      {mode === "register" ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1">
              <label
                htmlFor="syc-reg-first"
                className="block text-[14px] font-semibold text-[#1D3B2F]"
              >
                First name
              </label>
              <input
                id="syc-reg-first"
                type="text"
                autoComplete="given-name"
                value={firstName}
                onChange={(e) => {
                  setFirstName(e.target.value);
                  clearFieldError("firstName");
                }}
                placeholder="Alex"
                aria-invalid={Boolean(fieldErrors.firstName)}
                className={[
                  "w-full min-h-[48px] rounded-xl border bg-[#FFFDF8] px-3.5 text-[16px] text-[#1D3B2F] placeholder:text-[#3F594E]/55 focus:outline-none focus:border-[#1D3B2F]",
                  fieldErrors.firstName
                    ? "border-[#8C2D19]"
                    : "border-[#1D3B2F]/25",
                ].join(" ")}
              />
              {fieldErrors.firstName && (
                <p className="text-[13px] text-[#8C2D19]">
                  {fieldErrors.firstName}
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="syc-reg-last"
                className="block text-[14px] font-semibold text-[#1D3B2F]"
              >
                Last name
              </label>
              <input
                id="syc-reg-last"
                type="text"
                autoComplete="family-name"
                value={lastName}
                onChange={(e) => {
                  setLastName(e.target.value);
                  clearFieldError("lastName");
                }}
                placeholder="Morgan"
                aria-invalid={Boolean(fieldErrors.lastName)}
                className={[
                  "w-full min-h-[48px] rounded-xl border bg-[#FFFDF8] px-3.5 text-[16px] text-[#1D3B2F] placeholder:text-[#3F594E]/55 focus:outline-none focus:border-[#1D3B2F]",
                  fieldErrors.lastName
                    ? "border-[#8C2D19]"
                    : "border-[#1D3B2F]/25",
                ].join(" ")}
              />
              {fieldErrors.lastName && (
                <p className="text-[13px] text-[#8C2D19]">
                  {fieldErrors.lastName}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="syc-reg-phone"
              className="block text-[14px] font-semibold text-[#1D3B2F]"
            >
              Phone number
            </label>
            <PhoneCountryInput
              id="syc-reg-phone"
              value={phone}
              onChange={(val) => {
                setPhone(val);
                clearFieldError("phone");
              }}
              onCountryChange={setCountryCode}
              defaultCountryCode="GB"
              error={fieldErrors.phone}
            />
            {fieldErrors.phone && (
              <p className="text-[13px] text-[#8C2D19]">{fieldErrors.phone}</p>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-1">
          <label
            htmlFor="syc-login-identifier"
            className="block text-[14px] font-semibold text-[#1D3B2F]"
          >
            Phone number or email
          </label>
          <input
            id="syc-login-identifier"
            type="text"
            autoComplete="username"
            value={identifier}
            onChange={(e) => {
              setIdentifier(e.target.value);
              clearFieldError("identifier");
            }}
            placeholder="+44 7700 900123 or you@example.com"
            aria-invalid={Boolean(fieldErrors.identifier)}
            className={[
              "w-full min-h-[48px] rounded-xl border bg-[#FFFDF8] px-3.5 text-[16px] text-[#1D3B2F] placeholder:text-[#3F594E]/55 focus:outline-none focus:border-[#1D3B2F]",
              fieldErrors.identifier
                ? "border-[#8C2D19]"
                : "border-[#1D3B2F]/25",
            ].join(" ")}
          />
          {fieldErrors.identifier && (
            <p className="text-[13px] text-[#8C2D19]">
              {fieldErrors.identifier}
            </p>
          )}
        </div>
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="syc-auth-password"
            className="block text-[14px] font-semibold text-[#1D3B2F]"
          >
            Password
          </label>
          {mode === "register" && (
            <span
              className={[
                "text-[12px] font-medium transition-colors",
                password.length >= 6 ? "text-[#1D3B2F]" : "text-[#3F594E]",
              ].join(" ")}
            >
              6 characters minimum
            </span>
          )}
        </div>
        <div className="relative">
          <input
            id="syc-auth-password"
            type={showPassword ? "text" : "password"}
            autoComplete={
              mode === "register" ? "new-password" : "current-password"
            }
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              clearFieldError("password");
            }}
            placeholder={
              mode === "register" ? "6 characters minimum" : "Your password"
            }
            aria-invalid={Boolean(fieldErrors.password)}
            className={[
              "w-full min-h-[48px] rounded-xl border bg-[#FFFDF8] pl-3.5 pr-12 text-[16px] text-[#1D3B2F] placeholder:text-[#3F594E]/55 focus:outline-none focus:border-[#1D3B2F]",
              fieldErrors.password
                ? "border-[#8C2D19]"
                : "border-[#1D3B2F]/25",
            ].join(" ")}
          />
          <button
            type="button"
            onClick={() => setShowPassword((s) => !s)}
            aria-label={
              showPassword
                ? "Hide password"
                : "Show password"
            }
            className="absolute right-2 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-[#3F594E] hover:bg-[#1D3B2F]/8 hover:text-[#1D3B2F] cursor-pointer"
          >
            {showPassword ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
        {fieldErrors.password && (
          <p className="text-[13px] text-[#8C2D19]">{fieldErrors.password}</p>
        )}
      </div>

      <Button type="submit" fullWidth size="lg" loading={submitting}>
        {mode === "register" ? submitRegisterLabel : submitLoginLabel}
      </Button>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-[13px] text-[#3F594E]">
        <span className="inline-flex items-center gap-1.5">
          <Lock className="h-3.5 w-3.5 text-[#1D3B2F] shrink-0" aria-hidden="true" />
          <span>100% free · Encrypted data</span>
        </span>
        {allowModeSwitch && (
          <button
            type="button"
            onClick={() => {
              setMode((m) => (m === "register" ? "login" : "register"));
              setFieldErrors({});
              setFormError(null);
            }}
            className="font-semibold text-[#A4522C] underline underline-offset-4 text-left sm:text-right cursor-pointer"
          >
            {mode === "register"
              ? "Already have an account? Sign in"
              : "New here? Create an account"}
          </button>
        )}
      </div>
    </form>
  );
}
