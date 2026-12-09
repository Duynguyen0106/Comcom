import { NextResponse } from "next/server";
import { createBooking } from "@/lib/bookings";
import { sendBookingEmails } from "@/lib/email";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const required = ["date", "guests", "time", "seating", "name", "email", "phone"];
    for (const key of required) {
      if (body[key] === undefined || body[key] === null || body[key] === "") {
        return NextResponse.json(
          { error: `Missing field: ${key}` },
          { status: 400 }
        );
      }
    }

    const guests = Number(body.guests);
    if (!Number.isFinite(guests) || guests < 1 || guests > 12) {
      return NextResponse.json(
        { error: "Guests must be between 1 and 12" },
        { status: 400 }
      );
    }

    const email = String(body.email).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Invalid email address" }, { status: 400 });
    }

    const booking = await createBooking({
      date: String(body.date),
      guests,
      time: String(body.time),
      seating: String(body.seating),
      name: String(body.name).trim(),
      email,
      phone: String(body.phone).trim(),
      notes: body.notes ? String(body.notes).trim() : "",
    });

    const emailResult = await sendBookingEmails(booking);
    if (emailResult.errors.length) {
      console.error("Booking email issues:", emailResult.errors);
    }

    return NextResponse.json({
      reference: booking.reference,
      booking,
      email: {
        staffSent: emailResult.staffSent,
        guestSent: emailResult.guestSent,
        staffTo: emailResult.staffTo,
        // Surface soft failures so ops can see email config issues without failing the booking.
        warnings: emailResult.errors,
      },
    });
  } catch (err) {
    console.error("Booking create failed:", err);
    return NextResponse.json(
      { error: "Unable to create booking" },
      { status: 500 }
    );
  }
}
