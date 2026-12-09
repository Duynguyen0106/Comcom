import { EmailMessage } from "cloudflare:email";

export interface Env {
  SEND_EMAIL: { send: (message: EmailMessage) => Promise<void> };
  STAFF_NOTIFICATION_EMAIL: string;
  EMAIL_SENDER: string;
}

type BookingPayload = {
  reference: string;
  venue?: string;
  name: string;
  email: string;
  phone: string;
  date: string;
  time: string;
  guests: number;
  seating: string;
  notes?: string;
};

function buildRawMime(opts: {
  from: string;
  to: string;
  subject: string;
  replyTo?: string;
  text: string;
}): string {
  const boundary = "comcom_boundary_7a3f";
  const headers = [
    `From: ${opts.from}`,
    `To: ${opts.to}`,
    `Subject: ${opts.subject}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  if (opts.replyTo) headers.push(`Reply-To: ${opts.replyTo}`);
  return (
    headers.join("\r\n") +
    "\r\n\r\n" +
    `--${boundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\n\r\n${opts.text}\r\n` +
    `--${boundary}--`
  );
}

function recipients(raw: string | undefined): string[] {
  return (raw || "comcomrestaurant@gmail.com")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }
      const booking = (await request.json()) as BookingPayload;
      const staffTo = recipients(env.STAFF_NOTIFICATION_EMAIL);
      const sender = env.EMAIL_SENDER || "Com Com Bookings <bookings@nguyensosteopathy.com>";
      const fromEmail = sender.includes("<")
        ? sender.slice(sender.indexOf("<") + 1, sender.indexOf(">"))
        : sender;
      const subject = `New booking ${booking.reference} — ${booking.name} · ${booking.date} ${booking.time}`;
      const text = [
        `Reference: ${booking.reference}`,
        `Guest: ${booking.name}`,
        `Email: ${booking.email}`,
        `Phone: ${booking.phone}`,
        `Date: ${booking.date}`,
        `Time: ${booking.time}`,
        `Guests: ${booking.guests}`,
        `Seating: ${booking.seating}`,
        booking.notes ? `Notes: ${booking.notes}` : "",
        "",
        "Staff notify list: " + staffTo.join(", "),
      ]
        .filter((line) => line !== undefined)
        .join("\n");

      const delivered: string[] = [];
      const failures: string[] = [];

      for (const to of staffTo) {
        try {
          const raw = buildRawMime({
            from: sender,
            to,
            subject,
            replyTo: booking.email,
            text,
          });
          await env.SEND_EMAIL.send(new EmailMessage(fromEmail, to, raw));
          delivered.push(to);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          failures.push(`${to}: ${message}`);
        }
      }

      if (delivered.length === 0) {
        return Response.json(
          {
            ok: false,
            error: failures.join(" | ") || "No staff recipients delivered",
            staffTo: staffTo[0],
            failures,
          },
          { status: 502 }
        );
      }

      return Response.json({
        ok: true,
        staffTo: delivered.join(","),
        delivered,
        failures,
        channel: "cloudflare-email",
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return Response.json({ ok: false, error: message }, { status: 502 });
    }
  },
};
