import nodemailer, { type Transporter } from "nodemailer";
import { getEnv, type AppEnv } from "../config/env.js";

export interface MailerService {
  sendWelcomeEmail(params: {
    to: string;
    firstName: string;
    locale: string;
  }): Promise<void>;
}

export class SmtpMailerService implements MailerService {
  private readonly transporter: Transporter | null;
  private readonly from: string;
  private readonly hostConfigured: boolean;

  constructor(envOverride?: AppEnv) {
    const env = envOverride ?? getEnv();
    this.from = env.SMTP_FROM;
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

  async sendWelcomeEmail(params: {
    to: string;
    firstName: string;
    locale: string;
  }): Promise<void> {
    if (!this.transporter) {
      console.warn(
        JSON.stringify({
          level: "warn",
          component: "mailer",
          event: "SMTP_NOT_CONFIGURED_SKIPPED",
          template: "welcome",
          locale: params.locale,
        }),
      );
      return;
    }

    const subject =
      params.locale === "fr"
        ? "Bienvenue sur SelectYourClinic — Votre espace sécurisé est prêt"
        : "Welcome to SelectYourClinic — Your secure space is ready";

    try {
      await this.transporter.sendMail({
        from: this.from,
        to: params.to,
        subject,
        text: `Hello ${params.firstName},\n\nYour SelectYourClinic patient account has been created with end-to-end encrypted health storage. Your medical files are never shared without your explicit per-clinic consent.\n\nSelectYourClinic — Choice, made clear.`,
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
          template: "welcome",
          errorCode: code,
        }),
      );
    }
  }
}
