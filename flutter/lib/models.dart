/// Data models mirroring the Velora backend JSON shapes.
///
/// Backend field names are snake_case for DB rows (events, slots, seats,
/// reservations) and camelCase for auth/payment payloads. Parsing is
/// defensive (missing/odd fields fall back instead of crashing the UI)
/// because the API is evolving (holds, Stripe) alongside this client.

String _str(dynamic v) => v == null ? '' : v.toString();
int _int(dynamic v) => v is num ? v.toInt() : int.tryParse(_str(v)) ?? 0;
DateTime? _date(dynamic v) =>
    v == null ? null : DateTime.tryParse(v.toString())?.toLocal();

class User {
  const User({
    required this.id,
    required this.email,
    required this.name,
    required this.role,
  });

  final String id;
  final String email;
  final String name;
  final String role;

  factory User.fromJson(Map<String, dynamic> j) => User(
        id: _str(j['id']),
        email: _str(j['email']),
        name: _str(j['name']),
        role: _str(j['role']).isEmpty ? 'user' : _str(j['role']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'email': email,
        'name': name,
        'role': role,
      };
}

class EventItem {
  const EventItem({
    required this.id,
    required this.title,
    required this.description,
    required this.startsAt,
    required this.priceCents,
    required this.venueName,
    required this.venueCity,
  });

  final String id;
  final String title;
  final String description;
  final DateTime? startsAt;
  final int priceCents;
  final String venueName;
  final String venueCity;

  bool get isFree => priceCents <= 0;
  String get venue => venueCity.isEmpty ? venueName : '$venueName, $venueCity';
  String get priceLabel =>
      isFree ? 'Free' : '€${(priceCents / 100).toStringAsFixed(2)}';

  factory EventItem.fromJson(Map<String, dynamic> j) => EventItem(
        id: _str(j['id']),
        title: _str(j['title']),
        description: _str(j['description']),
        startsAt: _date(j['starts_at']),
        priceCents: _int(j['price_cents']),
        venueName: _str(j['venue_name']),
        venueCity: _str(j['venue_city']),
      );
}

/// One performance/time slot of an event (`GET /api/events/:id` → slots[]).
class Slot {
  const Slot({
    required this.id,
    required this.startsAt,
    required this.seatCount,
    required this.availableCount,
  });

  final String id;
  final DateTime? startsAt;
  final int seatCount;
  final int availableCount;

  factory Slot.fromJson(Map<String, dynamic> j) => Slot(
        id: _str(j['id']),
        startsAt: _date(j['starts_at']),
        seatCount: _int(j['seat_count']),
        availableCount: _int(j['available_count']),
      );
}

/// A seat (`GET /api/slots/:id/seats`, and the `seat:updated` socket
/// payload — same shape: `{id, slot_id, label, status}`).
///
/// `status` is `available` or `booked` today; a seat under a
/// pending-payment hold is also flipped to `booked` server-side. The
/// `held`/`pending_payment` spellings are recognised too so the map
/// colours a hold distinctly if the backend ever surfaces it as such.
class Seat {
  const Seat({
    required this.id,
    required this.slotId,
    required this.label,
    required this.status,
  });

  final String id;
  final String slotId;
  final String label; // e.g. "A1", "B12"
  final String status;

  bool get isAvailable => status == 'available';
  bool get isHeld => status == 'held' || status == 'pending_payment';
  bool get isBooked => !isAvailable && !isHeld;

  /// Row letters of the label ("B12" → "B"), used to group the map.
  String get row => label.replaceAll(RegExp(r'\d+$'), '');

  /// Seat number part of the label ("B12" → "12"), shown on the seat.
  String get number {
    final m = RegExp(r'\d+$').firstMatch(label);
    return m == null ? label : m.group(0)!;
  }

  Seat copyWith({String? status}) =>
      Seat(id: id, slotId: slotId, label: label, status: status ?? this.status);

  factory Seat.fromJson(Map<String, dynamic> j) => Seat(
        id: _str(j['id']),
        slotId: _str(j['slot_id']),
        label: _str(j['label']),
        status: _str(j['status']).isEmpty ? 'available' : _str(j['status']),
      );
}

class Reservation {
  const Reservation({
    required this.id,
    required this.status,
    required this.paymentStatus,
    required this.amountCents,
    required this.currency,
    this.seatLabel = '',
    this.eventTitle = '',
    this.venueName = '',
    this.startsAt,
    this.expiresAt,
  });

  final String id;

  /// `confirmed` | `pending_payment` (a hold) | `cancelled`.
  final String status;
  final String paymentStatus;
  final int amountCents;
  final String currency;

  /// Joined fields present on `GET /api/reservations/me` only.
  final String seatLabel;
  final String eventTitle;
  final String venueName;
  final DateTime? startsAt;

  /// Hold deadline for a `pending_payment` reservation, when provided.
  final DateTime? expiresAt;

  bool get isPending => status == 'pending_payment';
  bool get isConfirmed => status == 'confirmed';
  bool get isCancelled => status == 'cancelled';
  bool get isActive => isPending || isConfirmed;

  String get statusLabel => switch (status) {
        'pending_payment' => 'Held — pending payment',
        'confirmed' => 'Confirmed',
        'cancelled' => 'Cancelled',
        _ => status,
      };

  String get amountLabel {
    if (amountCents <= 0) return 'Free';
    final cur = currency.isEmpty ? 'EUR' : currency.toUpperCase();
    return '$cur ${(amountCents / 100).toStringAsFixed(2)}';
  }

  factory Reservation.fromJson(Map<String, dynamic> j) => Reservation(
        id: _str(j['id']),
        status: _str(j['status']),
        paymentStatus: _str(j['payment_status']),
        amountCents: _int(j['amount_cents']),
        currency: _str(j['currency']),
        seatLabel: _str(j['seat_label']),
        eventTitle: _str(j['event_title']),
        venueName: _str(j['venue_name']),
        startsAt: _date(j['starts_at']),
        expiresAt: _date(j['expires_at'] ?? j['expiresAt']),
      );
}

class Payment {
  const Payment({
    required this.provider,
    required this.status,
    required this.amountCents,
    this.currency = '',
    this.checkoutUrl,
  });

  final String provider; // `simulated` | `stripe`
  final String status;
  final int amountCents;
  final String currency;

  /// Stripe only: open this URL to pay; the webhook confirms the hold.
  final String? checkoutUrl;

  factory Payment.fromJson(Map<String, dynamic> j) => Payment(
        provider: _str(j['provider']),
        status: _str(j['status']),
        amountCents: _int(j['amountCents'] ?? j['amount_cents']),
        currency: _str(j['currency']),
        checkoutUrl: (j['checkoutUrl'] ?? j['checkout_url'])?.toString(),
      );
}

/// Result of `POST /api/reservations` (and of the confirm call, which
/// returns the same envelope). Exactly one of these applies:
///
/// * [Payment.checkoutUrl] present → Stripe hold, send user to checkout.
/// * reservation `pending_payment` without a checkout URL → simulated
///   hold: show the countdown ([holdExpiresAt]) and Confirm/Release.
/// * reservation `confirmed` → done (free event, or simulated instant pay).
class BookingResult {
  const BookingResult({
    required this.reservation,
    this.seat,
    this.payment,
    this.holdExpiresAt,
    this.holdTtlSeconds,
  });

  final Reservation reservation;
  final Seat? seat;
  final Payment? payment;
  final DateTime? holdExpiresAt;
  final int? holdTtlSeconds;

  bool get hasCheckoutUrl =>
      payment?.checkoutUrl != null && payment!.checkoutUrl!.isNotEmpty;
  bool get isHold => reservation.isPending && !hasCheckoutUrl;

  factory BookingResult.fromJson(Map<String, dynamic> j) {
    final reservation = Reservation.fromJson(
      (j['reservation'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
    final ttlRaw = j['holdTtlSeconds'] ?? j['hold_ttl_seconds'];
    final ttl = ttlRaw is num ? ttlRaw.toInt() : int.tryParse(_str(ttlRaw));
    // Deadline may arrive as reservation.expires_at, a top-level
    // expires_at/expiresAt, or only as a TTL — handle all three.
    var expiresAt =
        reservation.expiresAt ?? _date(j['expires_at'] ?? j['expiresAt']);
    expiresAt ??=
        ttl == null ? null : DateTime.now().add(Duration(seconds: ttl));
    return BookingResult(
      reservation: reservation,
      seat: j['seat'] is Map
          ? Seat.fromJson((j['seat'] as Map).cast<String, dynamic>())
          : null,
      payment: j['payment'] is Map
          ? Payment.fromJson((j['payment'] as Map).cast<String, dynamic>())
          : null,
      holdExpiresAt: expiresAt,
      holdTtlSeconds: ttl,
    );
  }
}

/// "Sat 20 Dec 2026 · 19:30" without pulling in package:intl.
String formatDateTime(DateTime? dt) {
  if (dt == null) return '';
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  final hh = dt.hour.toString().padLeft(2, '0');
  final mm = dt.minute.toString().padLeft(2, '0');
  return '${days[dt.weekday - 1]} ${dt.day} ${months[dt.month - 1]} '
      '${dt.year} · $hh:$mm';
}

/// "mm:ss" countdown label (clamped at 00:00).
String formatCountdown(Duration d) {
  final total = d.isNegative ? 0 : d.inSeconds;
  final m = (total ~/ 60).toString().padLeft(2, '0');
  final s = (total % 60).toString().padLeft(2, '0');
  return '$m:$s';
}
