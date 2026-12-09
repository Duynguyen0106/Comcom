import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Resend } from "resend";
import type { Booking } from "@/lib/bookings";
import { restaurant } from "@/lib/restaurant";

type EmailEnv = {
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  STAFF_NOTIFICATION_EMAIL?: string;
};

async function getEmailEnv(): Promise<EmailEnv> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return env as EmailEnv;
  } catch {
    return {
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      EMAIL_FROM: process.env.EMAIL_FROM,
      STAFF_NOTIFICATION_EMAIL: process.env.STAFF_NOTIFICATION_EMAIL,
    };
  }
}

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function staffRecipients(raw: string | undefined): string[] {
  const fallback = restaurant.location.email;
  const source = (raw && raw.trim()) || fallback;
  return source
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function bookingRows(booking: Booking): string {
  const rows: [string, string][] = [
    ["Reference", booking.reference],
    ["Venue", booking.venue],
    ["Guest", booking.name],
    ["Email", booking.email],
    ["Phone", booking.phone],
    ["Date", booking.date],
    ["Time", booking.time],
    ["Guests", String(booking.guests)],
    ["Seating", booking.seating],
  ];
  if (booking.notes) rows.push(["Notes", booking.notes]);

  return rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:8px 12px;color:#8a8074;font-size:13px;text-transform:uppercase;letter-spacing:0.08em;">${esc(label)}</td><td style="padding:8px 12px;color:#1a1612;font-size:15px;">${esc(value)}</td></tr>`
    )
    .join("");
}

function emailShell(title: string, intro: string, booking: Booking, footer: string) {
  return `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#f4f1ea;font-family:Georgia,serif;">
  <div style="max-width:560px;margin:32px auto;background:#fff;border:1px solid #e6dfd3;">
    <div style="padding:28px 28px 12px;background:#100e0c;color:#c9a962;">
      <div style="font-size:28px;">Com Com</div>
      <div style="font-size:12px;letter-spacing:0.16em;color:#f7f2ea;margin-top:6px;">VIETNAMESE STREET FOOD</div>
    </div>
    <div style="padding:28px;">
      <h1 style="margin:0 0 12px;font-size:26px;color:#1a1612;">${esc(title)}</h1>
      <p style="margin:0 0 20px;color:#5c534a;font-size:15px;line-height:1.5;">${esc(intro)}</p>
      <table style="width:100%;border-collapse:collapse;border-top:1px solid #ece5da;">${bookingRows(booking)}</table>
      <p style="margin:24px 0 0;color:#8a8074;font-size:13px;">${esc(footer)}</p>
    </div>
  </div>
</body></html>`;
}

export type EmailSendResult = {
  staffSent: boolean;
  guestSent: boolean;
  staffTo: string[];
  errors: string[];
};

export async function sendBookingEmails(booking: Booking): Promise<EmailSendResult> {
  const env = await getEmailEnv();
  const result: EmailSendResult = {
    staffSent: false,
    guestSent: false,
    staffTo: [],
    errors: [],
  };

  const staffTo = staffRecipients(env.STAFF_NOTIFICATION_EMAIL);
  result.staffTo = staffTo;

  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    result.errors.push("RESEND_API_KEY is not configured");
    return result;
  }

  const from =
    env.EMAIL_FROM?.trim() ||
    "Com Com Reservations <onboarding@resend.dev>";
  const resend = new Resend(apiKey);

  if (staffTo.length === 0) {
    result.errors.push("No staff notification recipients configured");
  } else {
    const { error } = await resend.emails.send({
      from,
      to: staffTo,
      replyTo: booking.email,
      subject: `New booking ${booking.reference} — ${booking.name} · ${booking.date} ${booking.time}`,
      html: emailShell(
        "New reservation",
        "A guest booked a table online. Reply to this email to contact them directly.",
        booking,
        `Notify inbox: ${staffTo.join(", ")}`
      ),
    });
    if (error) {
      result.errors.push(`Staff email failed: ${error.message}`);
    } else {
      result.staffSent = true;
    }
  }

  if (booking.email) {
    const { error } = await resend.emails.send({
      from,
      to: booking.email,
      replyTo: restaurant.location.email,
      subject: `Reservation confirmed — ${booking.reference} · Com Com`,
      html: emailShell(
        "Thanks for your reservation",
        `Your table at Com Com Battersea is booked. If you need to change anything, call ${restaurant.location.phone}.`,
        booking,
        "We look forward to welcoming you."
      ),
    });
    if (error) {
      result.errors.push(`Guest email failed: ${error.message}`);
    } else {
      result.guestSent = true;
    }
  }

  return result;
}
