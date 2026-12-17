import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../models.dart';
import '../theme.dart';
import 'common.dart';
import 'login_screen.dart';

/// `GET /api/reservations/me` — ticket-style list with status,
/// cancel/release active bookings (`DELETE /api/reservations/:id`),
/// confirm a still-valid simulated hold
/// (`POST /api/reservations/:id/confirm`).
class MyBookingsScreen extends StatefulWidget {
  const MyBookingsScreen({super.key, required this.api});

  final ApiClient api;

  @override
  State<MyBookingsScreen> createState() => _MyBookingsScreenState();
}

class _MyBookingsScreenState extends State<MyBookingsScreen> {
  late Future<List<Reservation>> _bookings;
  String? _busyId;

  @override
  void initState() {
    super.initState();
    _bookings = widget.api.myBookings();
  }

  void _reload() {
    setState(() => _bookings = widget.api.myBookings());
  }

  Future<void> _cancel(Reservation r) async {
    if (_busyId != null) return;
    setState(() => _busyId = r.id);
    try {
      await widget.api.cancelReservation(r.id);
      if (!mounted) return;
      showSnack(
        context,
        r.isPending
            ? 'Hold on seat ${r.seatLabel} released.'
            : 'Booking for seat ${r.seatLabel} cancelled — the seat is '
                'back on sale.',
      );
      _reload();
    } catch (e) {
      if (mounted) showSnack(context, errorMessage(e));
    } finally {
      if (mounted) setState(() => _busyId = null);
    }
  }

  Future<void> _confirm(Reservation r) async {
    if (_busyId != null) return;
    setState(() => _busyId = r.id);
    try {
      final result = await widget.api.confirmReservation(r.id);
      if (!mounted) return;
      HapticFeedback.lightImpact();
      showSnack(
        context,
        result.reservation.isConfirmed
            ? 'Seat ${r.seatLabel} confirmed. 🎟️'
            : 'Still ${result.reservation.statusLabel.toLowerCase()}.',
      );
      _reload();
    } on ApiException catch (e) {
      if (!mounted) return;
      showSnack(
        context,
        e.isHoldGone
            ? 'That hold has expired — the seat was released.'
            : e.message,
      );
      _reload();
    } catch (e) {
      if (mounted) showSnack(context, errorMessage(e));
    } finally {
      if (mounted) setState(() => _busyId = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('My bookings'),
        actions: [
          IconButton(
            tooltip: 'Refresh',
            icon: const Icon(Icons.refresh),
            onPressed: _reload,
          ),
        ],
      ),
      body: VeloraBackground(
        child: ValueListenableBuilder<User?>(
          valueListenable: widget.api.user,
          builder: (context, user, _) {
            if (user == null) {
              return EmptyState(
                icon: Icons.confirmation_number_outlined,
                title: 'Your tickets live here',
                message: 'Log in to see your holds and confirmed seats.',
                actionLabel: 'Log in',
                onAction: () async {
                  await Navigator.of(context).push<bool>(
                    MaterialPageRoute(
                      builder: (_) => LoginScreen(api: widget.api),
                    ),
                  );
                  if (mounted) _reload();
                },
              );
            }
            return FutureBuilder<List<Reservation>>(
              future: _bookings,
              builder: (context, snap) {
                if (snap.connectionState != ConnectionState.done) {
                  return const _BookingsSkeleton();
                }
                if (snap.hasError) {
                  return ErrorRetry(
                    message: errorMessage(snap.error!),
                    onRetry: _reload,
                  );
                }
                final bookings = snap.data ?? const <Reservation>[];
                if (bookings.isEmpty) {
                  return EmptyState(
                    icon: Icons.event_seat_outlined,
                    title: 'No bookings yet',
                    message: 'Pick an event and grab a seat — your tickets '
                        'will appear here.',
                    actionLabel: 'Refresh',
                    onAction: _reload,
                  );
                }
                final confirmed = bookings.where((b) => b.isConfirmed).length;
                final held = bookings.where((b) => b.isPending).length;
                return RefreshIndicator(
                  color: VeloraColors.accent,
                  backgroundColor: VeloraColors.surface2,
                  onRefresh: () async {
                    _reload();
                    await _bookings;
                  },
                  child: ContentWidth(
                    maxWidth: 820,
                    child: ListView(
                      padding: const EdgeInsets.fromLTRB(
                        VeloraSpace.gutter,
                        VeloraSpace.sm,
                        VeloraSpace.gutter,
                        VeloraSpace.xl,
                      ),
                      children: [
                        const Text('YOUR TICKETS', style: VeloraType.eyebrow),
                        const SizedBox(height: VeloraSpace.sm),
                        Text(
                          held > 0
                              ? 'A seat is waiting\nfor you.'
                              : 'See you at\nthe show.',
                          style: VeloraType.display(31),
                        ),
                        const SizedBox(height: VeloraSpace.sm),
                        Text(
                          [
                            if (confirmed > 0)
                              '$confirmed confirmed '
                                  '${confirmed == 1 ? 'ticket' : 'tickets'}',
                            if (held > 0)
                              '$held ${held == 1 ? 'hold' : 'holds'} '
                                  'pending payment',
                            if (confirmed == 0 && held == 0)
                              'No active tickets',
                          ].join(' · '),
                          style: VeloraType.body,
                        ),
                        const SizedBox(height: VeloraSpace.lg),
                        for (var i = 0; i < bookings.length; i++)
                          Padding(
                            padding: const EdgeInsets.only(
                              bottom: VeloraSpace.md,
                            ),
                            child: FadeSlideIn(
                              index: i,
                              child: _TicketCard(
                                reservation: bookings[i],
                                busy: _busyId == bookings[i].id,
                                onCancel: () => _cancel(bookings[i]),
                                onConfirm: () => _confirm(bookings[i]),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                );
              },
            );
          },
        ),
      ),
    );
  }
}

/// Ticket-stub card: event details, perforated divider with notches,
/// big seat stub on the right, live countdown while a hold is pending.
class _TicketCard extends StatefulWidget {
  const _TicketCard({
    required this.reservation,
    required this.busy,
    required this.onCancel,
    required this.onConfirm,
  });

  final Reservation reservation;
  final bool busy;
  final VoidCallback onCancel;
  final VoidCallback onConfirm;

  @override
  State<_TicketCard> createState() => _TicketCardState();
}

class _TicketCardState extends State<_TicketCard> {
  Timer? _ticker;

  @override
  void initState() {
    super.initState();
    _syncTicker();
  }

  @override
  void didUpdateWidget(_TicketCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncTicker();
  }

  void _syncTicker() {
    final r = widget.reservation;
    final needsTick = r.isPending &&
        r.expiresAt != null &&
        r.expiresAt!.isAfter(DateTime.now());
    if (needsTick && _ticker == null) {
      _ticker = Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() {});
      });
    } else if (!needsTick) {
      _ticker?.cancel();
      _ticker = null;
    }
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final r = widget.reservation;
    final statusColor = r.isConfirmed
        ? VeloraColors.success
        : r.isPending
            ? VeloraColors.accentBright
            : VeloraColors.muted;
    final holdRemaining = r.expiresAt?.difference(DateTime.now());
    final holdLive =
        holdRemaining != null && !holdRemaining.isNegative && r.isPending;
    final urgent = holdLive && holdRemaining < const Duration(seconds: 60);

    return Opacity(
      opacity: r.isCancelled ? 0.62 : 1,
      child: Card(
        child: IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.all(VeloraSpace.lg),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        spacing: VeloraSpace.sm,
                        runSpacing: 6,
                        children: [
                          StatusBadge(
                            label: r.statusLabel,
                            color: statusColor,
                          ),
                          StatusBadge(
                            label: 'Payment · '
                                '${r.paymentStatus.replaceAll('_', ' ')}',
                            color: VeloraColors.text2,
                          ),
                        ],
                      ),
                      const SizedBox(height: VeloraSpace.md),
                      Text(
                        r.eventTitle.isEmpty ? 'Event' : r.eventTitle,
                        style: VeloraType.display(21),
                      ),
                      const SizedBox(height: VeloraSpace.sm),
                      if (r.venueName.isNotEmpty)
                        MetaRow(
                          icon: Icons.place_outlined,
                          text: r.venueName,
                        ),
                      if (r.startsAt != null) ...[
                        const SizedBox(height: VeloraSpace.xs),
                        MetaRow(
                          icon: Icons.schedule_outlined,
                          text: formatDateTime(r.startsAt),
                        ),
                      ],
                      const SizedBox(height: VeloraSpace.xs),
                      MetaRow(
                        icon: Icons.payments_outlined,
                        text: r.amountLabel,
                      ),
                      if (r.isPending) ...[
                        const SizedBox(height: VeloraSpace.md),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: VeloraSpace.md,
                            vertical: VeloraSpace.sm + 2,
                          ),
                          decoration: BoxDecoration(
                            color: (urgent
                                    ? VeloraColors.danger
                                    : VeloraColors.accent)
                                .withValues(alpha: 0.1),
                            borderRadius: BorderRadius.circular(
                              VeloraRadius.md,
                            ),
                            border: Border.all(
                              color: (urgent
                                      ? VeloraColors.danger
                                      : VeloraColors.accent)
                                  .withValues(alpha: 0.4),
                            ),
                          ),
                          child: Row(
                            children: [
                              Icon(
                                Icons.timer_outlined,
                                size: 18,
                                color: urgent
                                    ? VeloraColors.danger
                                    : VeloraColors.accentBright,
                              ),
                              const SizedBox(width: VeloraSpace.sm),
                              Expanded(
                                child: Text(
                                  holdLive
                                      ? 'Confirm within '
                                          '${formatCountdown(holdRemaining)} '
                                          'or the seat is released.'
                                      : 'Complete checkout to confirm — '
                                          'unpaid holds are released '
                                          'automatically.',
                                  style: TextStyle(
                                    color: urgent
                                        ? VeloraColors.danger
                                        : VeloraColors.accentBright,
                                    fontSize: 13,
                                    fontWeight: FontWeight.w600,
                                    height: 1.4,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                      if (r.isActive) ...[
                        const SizedBox(height: VeloraSpace.lg),
                        Wrap(
                          spacing: VeloraSpace.sm + 2,
                          runSpacing: VeloraSpace.sm,
                          children: [
                            // Confirm applies to simulated holds; a Stripe
                            // hold (payment_status requires_payment) is
                            // confirmed by the payment webhook instead.
                            if (r.isPending &&
                                r.paymentStatus != 'requires_payment')
                              GoldButton(
                                label: 'Confirm booking',
                                icon: Icons.check,
                                busy: widget.busy,
                                onPressed: widget.onConfirm,
                              ),
                            OutlinedButton(
                              onPressed: widget.busy ? null : widget.onCancel,
                              style: OutlinedButton.styleFrom(
                                foregroundColor: VeloraColors.danger,
                                minimumSize: const Size(0, 52),
                                side: BorderSide(
                                  color: VeloraColors.danger.withValues(
                                    alpha: 0.45,
                                  ),
                                ),
                              ),
                              child: widget.busy &&
                                      !(r.isPending &&
                                          r.paymentStatus != 'requires_payment')
                                  ? const SizedBox(
                                      width: 18,
                                      height: 18,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                      ),
                                    )
                                  : Text(
                                      r.isPending
                                          ? 'Release hold'
                                          : 'Cancel booking',
                                    ),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
              ),
              const _Perforation(),
              SizedBox(
                width: 92,
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: VeloraSpace.sm,
                    vertical: VeloraSpace.lg,
                  ),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      const Text(
                        'SEAT',
                        style: TextStyle(
                          color: VeloraColors.muted,
                          fontSize: 10,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 2.4,
                        ),
                      ),
                      const SizedBox(height: VeloraSpace.xs),
                      Text(
                        r.seatLabel.isEmpty ? '—' : r.seatLabel,
                        style: VeloraType.display(
                          34,
                          color: VeloraColors.accentBright,
                        ),
                      ),
                      const SizedBox(height: VeloraSpace.sm),
                      Container(
                        width: 26,
                        height: 1,
                        color: VeloraColors.accent.withValues(alpha: 0.5),
                      ),
                      const SizedBox(height: VeloraSpace.sm),
                      const Text(
                        'VELORA',
                        style: TextStyle(
                          color: VeloraColors.muted,
                          fontSize: 9,
                          fontWeight: FontWeight.w600,
                          letterSpacing: 2.4,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Dashed perforation with ticket notches top and bottom.
class _Perforation extends StatelessWidget {
  const _Perforation();

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 20,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned.fill(
            child: CustomPaint(painter: _DashedLinePainter()),
          ),
          Positioned(
            top: -11,
            left: 0,
            right: 0,
            child: Center(child: _notch()),
          ),
          Positioned(
            bottom: -11,
            left: 0,
            right: 0,
            child: Center(child: _notch()),
          ),
        ],
      ),
    );
  }

  Widget _notch() => Container(
        width: 22,
        height: 22,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: VeloraColors.bg,
          border: Border.all(color: VeloraColors.border),
        ),
      );
}

class _DashedLinePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = VeloraColors.borderStrong
      ..strokeWidth = 1.2;
    const dash = 5.0;
    const gap = 5.0;
    var y = 14.0;
    while (y < size.height - 14) {
      canvas.drawLine(
        Offset(size.width / 2, y),
        Offset(size.width / 2, y + dash),
        paint,
      );
      y += dash + gap;
    }
  }

  @override
  bool shouldRepaint(_DashedLinePainter oldDelegate) => false;
}

class _BookingsSkeleton extends StatelessWidget {
  const _BookingsSkeleton();

  @override
  Widget build(BuildContext context) {
    return ContentWidth(
      maxWidth: 820,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(
          VeloraSpace.gutter,
          VeloraSpace.sm,
          VeloraSpace.gutter,
          VeloraSpace.xl,
        ),
        children: [
          const ShimmerBox(height: 64, width: 260),
          const SizedBox(height: VeloraSpace.lg),
          for (var i = 0; i < 3; i++) ...[
            const ShimmerBox(height: 168, radius: VeloraRadius.lg),
            const SizedBox(height: VeloraSpace.md),
          ],
        ],
      ),
    );
  }
}
