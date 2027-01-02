import nodemailer, { type Transporter } from "nodemailer";
import { getEnv, type AppEnv } from "../config/env.js";

export interface MailerService {
  sendWelcomeEmail(params: {
    to: string;
    firstName: string;
    locale: string;
  }): Promise<void>;
  sendOfferReceivedEmail(params: {
    to: string;
    clinicName: string;
    matchId: string;
  }): Promise<void>;
  sendNewMessageEmail(params: {
    to: string;
    senderLabel: string;
    matchId: string;
  }): Promise<void>;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapEditorialEmailHtml(opts: {
  eyebrow: string;
  heading: string;
  bodyParagraphs: string[];
  ctaLabel: string;
  ctaUrl: string;
}): string {
  const paragraphs = opts.bodyParagraphs
    .map(
      (p) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#3F594E;">${escapeHtml(p)}</p>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#F3ECE1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1D3B2F;">
    <div style="max-width:560px;margin:0 auto;background-color:#FFFDF8;border:1px solid rgba(29,59,47,0.14);border-radius:24px;overflow:hidden;">
      <div style="background-color:#1D3B2F;padding:24px 28px;color:#F3ECE1;">
        <div style="font-size:19px;font-weight:700;letter-spacing:-0.02em;">
          select <span style="color:#E89A73;font-style:italic;">your</span> clinic
        </div>
        <div style="margin-top:6px;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#E89A73;">
          ${escapeHtml(opts.eyebrow)}
        </div>
      </div>
      <div style="padding:28px;">
        <h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;color:#1D3B2F;">
          ${escapeHtml(opts.heading)}
        </h1>
        ${paragraphs}
        <div style="margin-top:22px;">
          <a href="${escapeHtml(opts.ctaUrl)}" style="display:inline-block;background-color:#1D3B2F;color:#F3ECE1;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:999px;">
            ${escapeHtml(opts.ctaLabel)}
          </a>
        </div>
      </div>
      <div style="padding:18px 28px;border-top:1px solid rgba(29,59,47,0.1);font-size:12px;color:#3F594E;">
        Choice, made clear. · SelectYourClinic never includes private medical records in emails.
      </div>
    </div>
  </body>
</html>`;
}

export class SmtpMailerService implements MailerService {
  private readonly transporter: Transporter | null;
  private readonly from: string;
  private readonly hostConfigured: boolean;
  private readonly appOrigin: string;

  constructor(envOverride?: AppEnv) {
    const env = envOverride ?? getEnv();
    this.from = env.SMTP_FROM;
    this.appOrigin =
      env.CORS_ALLOWED_ORIGINS.find((o) =>
        o.includes("selectyourclinic.com"),
      ) ??
      env.CORS_ALLOWED_ORIGINS[0] ??
      "https://selectyourclinic.com";
    const host = env.SMTP_HOST.trim();
    this.hostConfigured = host.length > 0;

    if (!this.hostConfigured) {
      this.transporter = null;
      return;
    }

    this.transporter = nodemailer.createTransport({
      host,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 8000,
      ...(env.SMTP_USER && env.SMTP_PASS
        ? {
            auth: {
              user: env.SMTP_USER,
              pass: env.SMTP_PASS,
            },
          }
        : {}),
    });
  }

  private async safeSend(
    template: string,
    payload: { to: string; subject: string; text: string; html: string },
  ): Promise<void> {
    if (payload.to.toLowerCase().endsWith("@test.selectyourclinic.local")) {
      console.info(
        JSON.stringify({
          level: "info",
          component: "mailer",
          event: "email_simulated_test_account",
          template,
        }),
      );
      return;
    }
    if (!this.transporter) {
      console.warn(
        JSON.stringify({
          level: "warn",
          component: "mailer",
          event: "SMTP_NOT_CONFIGURED_SKIPPED",
          template,
        }),
      );
      return;
    }

    try {
      await this.transporter.sendMail({
        from: this.from,
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
      });
    } catch (err) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code)
          : "SMTP_SEND_ERROR";
      console.warn(
        JSON.stringify({
          level: "warn",
          component: "mailer",
          event: "SMTP_DELIVERY_DEFERRED",
          template,
          errorCode: code,
        }),
      );
    }
  }

  async sendWelcomeEmail(params: {
    to: string;
    firstName: string;
    locale: string;
  }): Promise<void> {
    const ctaUrl = `${this.appOrigin}/discover`;
    await this.safeSend("welcome", {
      to: params.to,
      subject: "Welcome to SelectYourClinic — Your secure space is ready",
      text: `Hello ${params.firstName},\n\nYour SelectYourClinic patient account is ready with end-to-end encrypted health storage. Your medical files are never shared without your explicit per-clinic consent.\n\nOpen your space: ${ctaUrl}\n\nSelectYourClinic — Choice, made clear.`,
      html: wrapEditorialEmailHtml({
        eyebrow: "Welcome",
        heading: `Welcome to SelectYourClinic, ${params.firstName}.`,
        bodyParagraphs: [
          "Your private patient space is ready. Compare audited dental clinics by stay length, visits, languages, and remote aftercare — 100% free for patients.",
          "Your dental photos and medical records stay encrypted under your personal key and are never shared without your explicit consent.",
        ],
        ctaLabel: "Open your clinic space",
        ctaUrl,
      }),
    });
  }

  async sendOfferReceivedEmail(params: {
    to: string;
    clinicName: string;
    matchId: string;
  }): Promise<void> {
    const ctaUrl = `${this.appOrigin}/matches/${params.matchId}`;
    await this.safeSend("offer_received", {
      to: params.to,
      subject: `${params.clinicName} shared your personalized dental plan`,
      text: `${params.clinicName} has completed your consultation review and shared your personalized treatment plan and confirmed pricing.\n\nSign in to view your plan securely: ${ctaUrl}\n\nSelectYourClinic — Choice, made clear.`,
      html: wrapEditorialEmailHtml({
        eyebrow: "Personalized Plan Ready",
        heading: `${params.clinicName} shared your personalized plan.`,
        bodyParagraphs: [
          "Following your consultation, the clinic has prepared your personalized dental treatment plan, visual overview, and confirmed pricing.",
          "For your privacy, clinical details are never included in emails — sign in to view your plan inside your encrypted space.",
        ],
        ctaLabel: "View your plan & pricing",
        ctaUrl,
      }),
    });
  }

  async sendNewMessageEmail(params: {
    to: string;
    senderLabel: string;
    matchId: string;
  }): Promise<void> {
    const ctaUrl = `${this.appOrigin}/matches/${params.matchId}`;
    await this.safeSend("new_message", {
      to: params.to,
      subject: `New encrypted message from ${params.senderLabel}`,
      text: `You received a new encrypted message from ${params.senderLabel} on SelectYourClinic.\n\nReply securely: ${ctaUrl}\n\nSelectYourClinic — Choice, made clear.`,
      html: wrapEditorialEmailHtml({
        eyebrow: "Encrypted Message",
        heading: `New message from ${params.senderLabel}.`,
        bodyParagraphs: [
          "You have an unread reply waiting in your encrypted SelectYourClinic conversation.",
          "Message contents are end-to-end encrypted and can only be read once you sign in.",
        ],
        ctaLabel: "Open encrypted chat",
        ctaUrl,
      }),
    });
  }
}
