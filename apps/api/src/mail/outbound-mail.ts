import { Inject, Injectable } from "@nestjs/common";
import nodemailer from "nodemailer";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";

export type OutboundAttachment = {
  filename: string;
  path: string;
  cid: string;
};

export type OutboundMessage = {
  from: string;
  to: string;
  replyTo: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: OutboundAttachment[];
};

export type MailSender = {
  send(message: OutboundMessage): Promise<void>;
};

@Injectable()
export class OutboundMail implements MailSender {
  constructor(@Inject(ENV) private readonly env: AppEnv) {}

  async send(message: OutboundMessage): Promise<void> {
    const transport = nodemailer.createTransport({
      host: this.env.SMTP_HOST,
      port: this.env.SMTP_PORT,
      secure: this.env.SMTP_PORT === 465,
      auth: this.env.SMTP_USER ? { user: this.env.SMTP_USER, pass: this.env.SMTP_PASS } : undefined,
    });
    await transport.sendMail({
      from: message.from,
      to: message.to,
      replyTo: message.replyTo,
      subject: message.subject,
      text: message.text,
      html: message.html,
      attachments: message.attachments,
    });
  }
}
