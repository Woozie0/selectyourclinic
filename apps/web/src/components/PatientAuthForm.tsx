"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, Eye, EyeOff, Lock } from "lucide-react";
import { Button, Modal } from "@/design-system";
import { ApiError, type AuthUserSummary } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { PhoneCountryInput, isValidE164 } from "./PhoneCountryInput";

export interface PatientAuthFormProps {
  initialMode?: "register" | "login";
  allowModeSwitch?: boolean;
  submitRegisterLabel?: string;
  submitLoginLabel?: string;
  googleNextPath?: string;
  onSuccess: (user: AuthUserSummary, mode: "register" | "login") => Promise<void> | void;
}

export function PatientAuthForm({
  initialMode = "register",
  allowModeSwitch = true,
  submitRegisterLabel = "Create my free access",
  submitLoginLabel = "Sign in",
  googleNextPath = "/discover",
  onSuccess,
}: PatientAuthFormProps) {
  const { registerPatient, login } = useAuth();
  const [mode, setMode] = useState<"register" | "login">(initialMode);
  const [googleEnabled, setGoogleEnabled] = useState<boolean | null>(null);
  const [googleRedirecting, setGoogleRedirecting] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/auth/google/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { enabled: false }))
      .then((data: { enabled?: boolean }) => {
        if (active) setGoogleEnabled(Boolean(data.enabled));
      })
      .catch(() => {
        if (active) setGoogleEnabled(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function handleGoogleContinue() {
    setFormError(null);
    if (googleEnabled === false) {
      setFormError(
        "Google sign-in is being activated right now — please use the quick 15-second form below.",
      );
      return;
    }
    setGoogleRedirecting(true);
    const nextParam = encodeURIComponent(googleNextPath || "/discover");
    window.location.href = `/api/v1/auth/google/start?next=${nextParam}`;
  }

  // Register fields (both email and phone are mandatory)
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [countryCode, setCountryCode] = useState("GB");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // Legal & GDPR Art. 9 registration consents
  const [is18OrOver, setIs18OrOver] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [updatesOptIn, setUpdatesOptIn] = useState(false);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);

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
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = "Enter a valid email address.";
    }
    if (!phone || !isValidE164(phone)) {
      errors.phone =
        "Enter a valid phone number with country code (e.g. +44 7700 900123).";
    }
    if (password.length < 6) {
      errors.password = "Choose a password of at least 6 characters.";
    }
    if (!is18OrOver) {
      errors.is18OrOver = "You must confirm that you are 18 or over.";
    }
    if (!privacyAccepted) {
      errors.privacyAccepted =
        "Please agree to the privacy policy so we can match you with clinics.";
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
          email: email.trim().toLowerCase(),
          phone,
          password,
          preferredLocale: "en",
          countryCode,
          ageConfirmed18Plus: is18OrOver,
          privacyConsentAccepted: privacyAccepted,
          marketingOptIn: updatesOptIn,
        });
        await onSuccess(user, "register");
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.code === "PHONE_ALREADY_REGISTERED") {
            setFieldErrors({
              phone:
                "This phone number is already registered. Try signing in instead.",
            });
          } else if (err.code === "EMAIL_ALREADY_REGISTERED") {
            setFieldErrors({
              email:
                "This email address is already registered. Try signing in instead.",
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
    <>
    <form onSubmit={handleSubmit} noValidate className="space-y-2.5 sm:space-y-3">
      <button
        type="button"
        onClick={handleGoogleContinue}
        disabled={googleRedirecting}
        className="w-full min-h-[48px] inline-flex items-center justify-center gap-3 rounded-full border border-[#1D3B2F]/22 bg-[#FFFDF8] px-5 py-2.5 text-[15px] font-semibold text-[#1D3B2F] hover:bg-[#F3ECE1]/70 hover:border-[#1D3B2F]/45 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
          />
          <path
            fill="#FBBC05"
            d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
          />
        </svg>
        <span>
          {googleRedirecting ? "Connecting to Google…" : "Continue with Google"}
        </span>
      </button>

      <div className="relative flex items-center py-0.5">
        <div className="flex-grow border-t border-[#1D3B2F]/14" />
        <span className="mx-3 shrink-0 text-[12px] font-medium uppercase tracking-wider text-[#3F594E]">
          {mode === "register" ? "or with email & phone" : "or"}
        </span>
        <div className="flex-grow border-t border-[#1D3B2F]/14" />
      </div>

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
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5">
            <div className="space-y-1">
              <label
                htmlFor="syc-reg-first"
                className="block text-[14px] font-semibold text-[#1D3B2F]"
              >
                First name
              </label>
              <input
                id="syc-reg-first"
                name="firstName"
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
                name="lastName"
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
              htmlFor="syc-reg-email"
              className="block text-[14px] font-semibold text-[#1D3B2F]"
            >
              Email address
            </label>
            <input
              id="syc-reg-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearFieldError("email");
              }}
              placeholder="alex.morgan@example.com"
              aria-invalid={Boolean(fieldErrors.email)}
              className={[
                "w-full min-h-[46px] rounded-xl border bg-[#FFFDF8] px-3.5 text-[16px] text-[#1D3B2F] placeholder:text-[#3F594E]/55 focus:outline-none focus:border-[#1D3B2F]",
                fieldErrors.email ? "border-[#8C2D19]" : "border-[#1D3B2F]/25",
              ].join(" ")}
            />
            {fieldErrors.email && (
              <p className="text-[13px] text-[#8C2D19]">{fieldErrors.email}</p>
            )}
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
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            value={identifier}
            onChange={(e) => {
              setIdentifier(e.target.value);
              clearFieldError("identifier");
            }}
            placeholder="Email or phone number"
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
          {mode === "register" ? (
            <span
              className={[
                "text-[12px] font-medium transition-colors",
                password.length >= 6 ? "text-[#1D3B2F]" : "text-[#3F594E]",
              ].join(" ")}
            >
              6+ characters
            </span>
          ) : (
            <a
              href="mailto:info@selectyourclinic.com?subject=Sign-in%20help%20%E2%80%94%20SelectYourClinic"
              className="text-[12px] font-medium text-[#3F594E] hover:text-[#1D3B2F] underline underline-offset-4"
            >
              Need help signing in?
            </a>
          )}
        </div>
        <div className="relative">
          <input
            id="syc-auth-password"
            name="password"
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
              mode === "register" ? "Choose a password" : "Your password"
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

      {mode === "register" && (
        <div className="space-y-2.5 pt-0.5">
          <div className="space-y-1">
            <label className="flex items-start gap-2.5 cursor-pointer text-[13.5px] leading-snug text-[#1D3B2F]">
              <input
                type="checkbox"
                checked={is18OrOver}
                onChange={(e) => {
                  setIs18OrOver(e.target.checked);
                  clearFieldError("is18OrOver");
                }}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border border-[#1D3B2F]/40 accent-[#1D3B2F] cursor-pointer"
              />
              <span>I&apos;m 18 or over.</span>
            </label>
            {fieldErrors.is18OrOver && (
              <p className="pl-6 text-[12px] text-[#8C2D19]">
                {fieldErrors.is18OrOver}
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label className="flex items-start gap-2.5 cursor-pointer text-[13.5px] leading-snug text-[#1D3B2F]">
              <input
                type="checkbox"
                checked={privacyAccepted}
                onChange={(e) => {
                  setPrivacyAccepted(e.target.checked);
                  clearFieldError("privacyAccepted");
                }}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border border-[#1D3B2F]/40 accent-[#1D3B2F] cursor-pointer"
              />
              <span>
                I agree that Select Your Clinic can use my answers, and any
                photos, X-rays, scans or scan links I share, to find a clinic
                for me, and can share my photos, X-rays, scans and medical
                details (never my contact details) with the clinics it suggests,
                as set out in the{" "}
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setPrivacyModalOpen(true);
                  }}
                  className="inline underline underline-offset-4 text-[#1D3B2F] font-medium hover:text-[#A4522C] transition-colors cursor-pointer"
                >
                  privacy policy
                </button>
                .
              </span>
            </label>
            {fieldErrors.privacyAccepted && (
              <p className="pl-6 text-[12px] text-[#8C2D19]">
                {fieldErrors.privacyAccepted}
              </p>
            )}
          </div>

          <label className="flex items-start gap-2.5 cursor-pointer text-[13.5px] leading-snug text-[#3F594E]">
            <input
              type="checkbox"
              checked={updatesOptIn}
              onChange={(e) => setUpdatesOptIn(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border border-[#1D3B2F]/40 accent-[#1D3B2F] cursor-pointer"
            />
            <span>
              Optional: send me occasional updates from Select Your Clinic.
            </span>
          </label>
        </div>
      )}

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

    <Modal
      open={privacyModalOpen}
      onClose={() => setPrivacyModalOpen(false)}
      title="Privacy Policy"
    >
      <div className="space-y-4">
        <div className="max-h-[60dvh] overflow-y-auto pr-1 space-y-4 text-[14px] leading-relaxed text-[#3F594E]">
          <p className="text-[12px] font-semibold uppercase tracking-wider text-[#A4522C]">
            Policy Version 2026-01 · GDPR Art. 9 &amp; KVKK
          </p>

          <section className="space-y-1">
            <h3 className="text-[15px] font-semibold text-[#1D3B2F]">
              1. Who we are &amp; what this policy covers
            </h3>
            <p>
              SelectYourClinic operates a patient-first dental clinic matching
              platform at <strong>selectyourclinic.com</strong>. We process
              health-related information strictly under{" "}
              <strong>GDPR Article 9 (explicit consent)</strong> and applicable
              cross-border medical data transfer safeguards (including{" "}
              <strong>KVKK</strong> for audited partner clinics in Turkey).
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="text-[15px] font-semibold text-[#1D3B2F]">
              2. Information you choose to share
            </h3>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                <strong>Account details:</strong> First name, last name, phone
                number (or verified Google email), and optional email address.
                You must be <strong>18 or over</strong> to create an account.
              </li>
              <li>
                <strong>Clinical preferences &amp; answers:</strong> Treatment
                goals, preferred languages, stay length, and aftercare needs.
              </li>
              <li>
                <strong>Optional medical files:</strong> Dental photos,
                panoramic X-rays, scans, or scan links you voluntarily upload.
                Every uploaded image is automatically re-encoded on our server
                to strip <strong>100% of EXIF/GPS metadata</strong> before
                storage.
              </li>
            </ul>
          </section>

          <section className="space-y-1">
            <h3 className="text-[15px] font-semibold text-[#1D3B2F]">
              3. How clinics receive your information
            </h3>
            <p>
              We do not share your name, email, or personal details with any
              clinic until you approve the match and choose that clinic. Until
              then, clinics only see your anonymous case number and the clinical
              details you choose to share.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="text-[15px] font-semibold text-[#1D3B2F]">
              4. Encryption, isolation &amp; retention
            </h3>
            <p>
              Your identity fields, medical notes, and messages are encrypted
              using <strong>AES-256-GCM envelope encryption</strong> with a
              unique Data Encryption Key (DEK) per patient. Medical files are
              stored in a private, isolated object vault accessible only via
              60-second signed links. Clinics are strictly isolated by database
              Row-Level Security (RLS).
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="text-[15px] font-semibold text-[#1D3B2F]">
              5. Your rights (Access, Revocation &amp; Instant Erasure)
            </h3>
            <p>
              Inside <strong>Privacy &amp; Profile</strong>, you can revoke any
              clinic&apos;s access to your medical files in one click, change
              your update preferences, or permanently erase your account via
              cryptographic erasure (crypto-shredding). Contact{" "}
              <a
                href="mailto:info@selectyourclinic.com"
                className="font-semibold text-[#A4522C] underline underline-offset-4"
              >
                info@selectyourclinic.com
              </a>{" "}
              for any privacy inquiry.
            </p>
          </section>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-[#1D3B2F]/12">
          <Button
            type="button"
            fullWidth
            size="md"
            onClick={() => {
              setPrivacyAccepted(true);
              clearFieldError("privacyAccepted");
              setPrivacyModalOpen(false);
            }}
          >
            Accept &amp; continue
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => setPrivacyModalOpen(false)}
          >
            Close
          </Button>
        </div>
      </div>
    </Modal>
    </>
  );
}
