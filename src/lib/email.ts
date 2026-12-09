import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Resend } from "resend";
import type { Booking } from "@/lib/bookings";
import { restaurant } from "@/lib/restaurant";

type EmailEnv = {
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  STAFF_NOTIFICATION_EMAIL?: string;
  EMAIL_WORKER_URL?: string;
  COMCOM_EMAIL?: { fetch: (request: Request) => Promise<Response> };
};

const DEFAULT_STAFF = restaurant.location.email;
const DEFAULT_SENDER = "Com Com Bookings <bookings@nguyensosteopathy.com>";
const DEFAULT_EMAIL_WORKER = "https://comcom-email.duydichdanh.workers.dev/";

async function getEmailEnv(): Promise<EmailEnv> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return env as EmailEnv;
  } catch {
    return {
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      EMAIL_FROM: process.env.EMAIL_FROM,
      STAFF_NOTIFICATION_EMAIL: process.env.STAFF_NOTIFICATION_EMAIL,
      EMAIL_WORKER_URL: process.env.EMAIL_WORKER_URL,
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
  const source = (raw && raw.trim()) || DEFAULT_STAFF;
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
  channel?: string;
  errors: string[];
};

async function sendViaResend(
  env: EmailEnv,
  booking: Booking,
  to: string | string[],
  subject: string,
  html: string,
  replyTo?: string
): Promise<string | null> {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return "RESEND_API_KEY is not configured";

  const from = env.EMAIL_FROM?.trim() || DEFAULT_SENDER;
  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to,
    replyTo,
    subject,
    html,
  });
  return error ? error.message : null;
}

async function sendViaEmailWorker(
  env: EmailEnv,
  booking: Booking
): Promise<{ error: string | null; staffTo?: string }> {
  const payload = {
    reference: booking.reference,
    venue: booking.venue,
    name: booking.name,
    email: booking.email,
    phone: booking.phone,
    date: booking.date,
    time: booking.time,
    guests: booking.guests,
    seating: booking.seating,
    notes: booking.notes || "",
  };

  try {
    let res: Response;
    if (env.COMCOM_EMAIL) {
      res = await env.COMCOM_EMAIL.fetch(
        new Request("https://comcom-email.internal/", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
      );
    } else {
      const url = env.EMAIL_WORKER_URL?.trim() || DEFAULT_EMAIL_WORKER;
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }

    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; error?: string; staffTo?: string }
      | null;
    if (!res.ok || !data?.ok) {
      return {
        error: data?.error || `Email worker HTTP ${res.status}`,
        staffTo: data?.staffTo,
      };
    }
    return { error: null, staffTo: data.staffTo };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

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
  if (staffTo.length === 0) {
    result.errors.push("No staff notification recipients configured");
    return result;
  }

  const staffSubject = `New booking ${booking.reference} — ${booking.name} · ${booking.date} ${booking.time}`;
  const staffHtml = emailShell(
    "New reservation",
    "A guest booked a table online. Reply to this email to contact them directly.",
    booking,
    `Notify inbox: ${staffTo.join(", ")}`
  );

  // 1) Resend when configured
  const resendError = await sendViaResend(
    env,
    booking,
    staffTo,
    staffSubject,
    staffHtml,
    booking.email
  );
  if (!resendError) {
    result.staffSent = true;
    result.channel = "resend";
  } else {
    result.errors.push(`Resend: ${resendError}`);

    // 2) Dedicated Cloudflare email worker (requires verified destination)
    const worker = await sendViaEmailWorker(env, booking);
    if (worker.staffTo) {
      result.staffTo = worker.staffTo.split(",").map((s) => s.trim()).filter(Boolean);
    }
    if (!worker.error) {
      result.staffSent = true;
      result.channel = "cloudflare-email";
      // Keep Resend warning if present, but clear hard CF failures once delivered
      result.errors = result.errors.filter((e) => !e.startsWith("Cloudflare Email:"));
    } else {
      result.errors.push(`Cloudflare Email: ${worker.error}`);
    }
  }

  // Guest confirmation via Resend only
  if (booking.email && env.RESEND_API_KEY?.trim()) {
    const guestSubject = `Reservation confirmed — ${booking.reference} · Com Com`;
    const guestHtml = emailShell(
      "Thanks for your reservation",
      `Your table at Com Com Battersea is booked. If you need to change anything, call ${restaurant.location.phone}.`,
      booking,
      "We look forward to welcoming you."
    );
    const guestError = await sendViaResend(
      env,
      booking,
      booking.email,
      guestSubject,
      guestHtml,
      DEFAULT_STAFF
    );
    if (!guestError) result.guestSent = true;
    else result.errors.push(`Guest email: ${guestError}`);
  }

  return result;
}
