import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:socket_io_client/socket_io_client.dart' as IO;
import 'package:url_launcher/url_launcher.dart';

import '../api.dart';
import '../models.dart';
import '../theme.dart';
import 'common.dart';
import 'login_screen.dart';

/// Live seat map for one slot.
///
/// Live updates (backend/src/app.ts): connect Socket.IO to [apiBase],
/// emit `join-slot` with the slot id (server joins us to room
/// `slot:<id>`), then listen for `seat:updated` events whose payload is
/// the seat row `{id, slot_id, label, status}`. On reconnect we re-join
/// the room and refetch seats to catch anything missed while offline.
class SeatMapScreen extends StatefulWidget {
  const SeatMapScreen({
    super.key,
    required this.api,
    required this.event,
    required this.slot,
  });

  final ApiClient api;
  final EventItem event;
  final Slot slot;

  @override
  State<SeatMapScreen> createState() => _SeatMapScreenState();
}

class _SeatMapScreenState extends State<SeatMapScreen> {
  List<Seat> _seats = const [];
  bool _loading = true;
  String? _error;
  String? _selectedId;
  bool _booking = false;
  bool _live = false;
  bool _everConnected = false;

  /// Seat we are booking/holding ourselves: its `seat:updated` echo must
  /// not be treated as "taken by someone else".
  String? _ownSeatId;

  /// Seats that just changed via the socket — flashed briefly so the
  /// live update is visible, not just correct.
  final Set<String> _flashIds = {};
  Timer? _flashTimer;

  IO.Socket? _socket;

  Seat? get _selected {
    for (final s in _seats) {
      if (s.id == _selectedId) return s;
    }
    return null;
  }

  int get _availableCount => _seats.where((s) => s.isAvailable).length;

  @override
  void initState() {
    super.initState();
    _loadSeats();
    _connectSocket();
  }

  @override
  void dispose() {
    _flashTimer?.cancel();
    final socket = _socket;
    if (socket != null) {
      socket.emit('leave-slot', widget.slot.id);
      socket.dispose(); // disconnects and clears all listeners
    }
    super.dispose();
  }

  // ---- data ---------------------------------------------------------------

  Future<void> _loadSeats({bool silent = false}) async {
    if (!silent && mounted) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final seats = await widget.api.seats(widget.slot.id);
      if (!mounted) return;
      setState(() {
        _seats = seats;
        _loading = false;
        _error = null;
        // Drop a selection that is no longer available (e.g. after a
        // refresh following a 409); the live handler messages the user
        // when this happens in real time.
        final sel = _selected;
        if (sel != null && !sel.isAvailable && sel.id != _ownSeatId) {
          _selectedId = null;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        if (!silent) _error = errorMessage(e);
      });
    }
  }

  // ---- live updates ---------------------------------------------------------

  void _connectSocket() {
    final socket = IO.io(
      apiBase,
      IO.OptionBuilder()
          .setTransports(['websocket'])
          .enableForceNew()
          .enableReconnection()
          .setReconnectionDelay(1000)
          .setReconnectionDelayMax(5000)
          .build(),
    );
    _socket = socket;

    socket.onConnect((_) {
      // Fires on first connect AND on every reconnect: (re)join the room.
      socket.emit('join-slot', widget.slot.id);
      if (!mounted) return;
      final reconnected = _everConnected;
      _everConnected = true;
      setState(() => _live = true);
      if (reconnected) _loadSeats(silent: true); // catch up on missed events
    });
    socket.onDisconnect((_) {
      if (mounted) setState(() => _live = false);
    });
    socket.onConnectError((_) {
      if (mounted) setState(() => _live = false);
    });
    socket.on('seat:updated', _onSeatUpdated);
  }

  void _onSeatUpdated(dynamic data) {
    if (!mounted || data is! Map) return;
    final updated = Seat.fromJson(data.cast<String, dynamic>());
    if (updated.slotId.isNotEmpty && updated.slotId != widget.slot.id) return;
    final wasSelected = _selectedId == updated.id;
    setState(() {
      _seats = [for (final s in _seats) s.id == updated.id ? updated : s];
      _flashIds.add(updated.id);
      if (wasSelected && !updated.isAvailable && updated.id != _ownSeatId) {
        _selectedId = null;
      }
    });
    _flashTimer?.cancel();
    _flashTimer = Timer(const Duration(milliseconds: 1100), () {
      if (mounted) setState(_flashIds.clear);
    });
    if (wasSelected && !updated.isAvailable && updated.id != _ownSeatId) {
      HapticFeedback.mediumImpact();
      showSnack(
        context,
        'Seat ${updated.label} was just taken by someone else.',
      );
    }
  }

  // ---- booking --------------------------------------------------------------

  Future<void> _promptLogin() async {
    await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => LoginScreen(api: widget.api)),
    );
    if (mounted) setState(() {});
  }

  Future<void> _book() async {
    final seat = _selected;
    if (seat == null || _booking) return;
    if (!widget.api.isLoggedIn) {
      await _promptLogin();
      return;
    }
    setState(() {
      _booking = true;
      _ownSeatId = seat.id;
    });
    try {
      final result = await widget.api.book(seat.id);
      if (!mounted) return;

      if (result.hasCheckoutUrl) {
        // Stripe: seat is held pending payment — hand off to Checkout.
        setState(() => _selectedId = null);
        await _openCheckout(result.payment!.checkoutUrl!, seat);
      } else if (result.isHold) {
        // Simulated hold: countdown + Confirm / Release.
        final outcome = await showModalBottomSheet<String>(
          context: context,
          isDismissible: false,
          enableDrag: false,
          isScrollControlled: true,
          builder: (_) => _HoldSheet(
            api: widget.api,
            result: result,
            seatLabel: seat.label,
            eventTitle: widget.event.title,
          ),
        );
        if (!mounted) return;
        setState(() => _selectedId = null);
        switch (outcome) {
          case 'confirmed':
            HapticFeedback.lightImpact();
            showSnack(
              context,
              'Booked seat ${seat.label} — see My bookings. 🎟️',
            );
          case 'released':
            showSnack(
              context,
              'Hold released — seat ${seat.label} is '
              'back on sale.',
            );
          case 'expired':
            showSnack(
              context,
              'Your hold on seat ${seat.label} expired — the seat was '
              'released.',
            );
          default:
            break;
        }
      } else {
        // Confirmed immediately (free event, or instant simulated payment).
        setState(() => _selectedId = null);
        HapticFeedback.lightImpact();
        showSnack(context, 'Booked seat ${seat.label} — see My bookings. 🎟️');
      }
      await _loadSeats(silent: true);
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.isSeatTaken) {
        setState(() => _selectedId = null);
        showSnack(
          context,
          'Seat ${seat.label} was just taken by someone else.',
        );
        await _loadSeats(silent: true);
      } else if (e.statusCode == 401) {
        showSnack(context, 'Session expired — please log in again.');
        await _promptLogin();
      } else {
        showSnack(context, e.message);
      }
    } catch (e) {
      if (mounted) showSnack(context, errorMessage(e));
    } finally {
      if (mounted) {
        setState(() {
          _booking = false;
          _ownSeatId = null;
        });
      }
    }
  }

  Future<void> _openCheckout(String url, Seat seat) async {
    final uri = Uri.tryParse(url);
    var launched = false;
    if (uri != null) {
      try {
        launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
      } catch (_) {
        launched = false;
      }
    }
    if (!mounted) return;
    if (launched) {
      showSnack(
        context,
        'Seat ${seat.label} held — complete payment in your browser, '
        'then check My bookings.',
      );
    } else {
      // Never lose the checkout link: show it copyable.
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('Seat ${seat.label} held'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Complete payment at this checkout link before the hold '
                'expires:',
                style: TextStyle(color: VeloraColors.text2),
              ),
              const SizedBox(height: VeloraSpace.md),
              Container(
                padding: const EdgeInsets.all(VeloraSpace.md),
                decoration: BoxDecoration(
                  color: VeloraColors.surface2,
                  borderRadius: BorderRadius.circular(VeloraRadius.md),
                  border: Border.all(color: VeloraColors.border),
                ),
                child: SelectableText(
                  url,
                  style: const TextStyle(
                    color: VeloraColors.accentBright,
                    fontSize: 13,
                  ),
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Close'),
            ),
          ],
        ),
      );
    }
  }

  // ---- UI -------------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    final event = widget.event;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Seat map'),
        actions: [
          IconButton(
            tooltip: 'Refresh seats',
            icon: const Icon(Icons.refresh),
            onPressed: () => _loadSeats(),
          ),
          AccountActions(api: widget.api),
        ],
      ),
      body: VeloraBackground(
        child: _loading
            ? const _SeatMapSkeleton()
            : _error != null
                ? ErrorRetry(message: _error!, onRetry: _loadSeats)
                : ContentWidth(
                    maxWidth: 860,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Padding(
                          padding: const EdgeInsets.fromLTRB(
                            VeloraSpace.gutter,
                            VeloraSpace.sm,
                            VeloraSpace.gutter,
                            0,
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                event.title,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: VeloraType.display(27),
                              ),
                              const SizedBox(height: VeloraSpace.sm),
                              MetaRow(
                                icon: Icons.place_outlined,
                                text: '${event.venue} · '
                                    '${formatDateTime(widget.slot.startsAt)}',
                              ),
                              const SizedBox(height: VeloraSpace.md),
                              LiveBadge(
                                live: _live,
                                label: _live
                                    ? 'Live — $_availableCount seats remaining'
                                    : 'Reconnecting… seats may be out of date',
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: VeloraSpace.lg),
                        const Padding(
                          padding: EdgeInsets.symmetric(
                            horizontal: VeloraSpace.gutter,
                          ),
                          child: _Stage(),
                        ),
                        Expanded(
                          child: _seats.isEmpty
                              ? const EmptyState(
                                  icon: Icons.event_seat_outlined,
                                  title: 'No seats yet',
                                  message: 'No seats for this performance yet.',
                                )
                              : _SeatGrid(
                                  seats: _seats,
                                  selectedId: _selectedId,
                                  flashIds: _flashIds,
                                  enabled: !_booking,
                                  onTap: (seat) {
                                    HapticFeedback.selectionClick();
                                    setState(() {
                                      _selectedId = _selectedId == seat.id
                                          ? null
                                          : seat.id;
                                    });
                                  },
                                ),
                        ),
                        const Padding(
                          padding: EdgeInsets.fromLTRB(
                            VeloraSpace.gutter,
                            VeloraSpace.sm,
                            VeloraSpace.gutter,
                            VeloraSpace.md,
                          ),
                          child: _Legend(),
                        ),
                      ],
                    ),
                  ),
      ),
      bottomNavigationBar: _loading || _error != null
          ? null
          : _BookingBar(
              api: widget.api,
              event: event,
              selected: _selected,
              booking: _booking,
              onBook: _book,
              onLogin: _promptLogin,
            ),
    );
  }
}

/// Curved, glowing stage — a theatre arc painted with a soft gold wash.
class _Stage extends StatelessWidget {
  const _Stage();

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        SizedBox(
          height: 52,
          width: double.infinity,
          child: CustomPaint(painter: _StagePainter()),
        ),
        const SizedBox(height: VeloraSpace.xs),
        const Text(
          'S T A G E',
          style: TextStyle(
            color: VeloraColors.accent,
            fontSize: 11,
            fontWeight: FontWeight.w700,
            letterSpacing: 5,
          ),
        ),
      ],
    );
  }
}

class _StagePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final arc = Path()
      ..moveTo(size.width * 0.06, size.height)
      ..quadraticBezierTo(
        size.width / 2,
        -size.height * 0.55,
        size.width * 0.94,
        size.height,
      );

    // Glow wash under the arc.
    final wash = Path.from(arc)
      ..lineTo(size.width * 0.94, size.height)
      ..lineTo(size.width * 0.06, size.height)
      ..close();
    canvas.drawPath(
      wash,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            VeloraColors.accent.withValues(alpha: 0.2),
            VeloraColors.accent.withValues(alpha: 0),
          ],
        ).createShader(Offset.zero & size),
    );

    // Soft outer glow, then the crisp gold edge.
    canvas.drawPath(
      arc,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 7
        ..strokeCap = StrokeCap.round
        ..color = VeloraColors.accent.withValues(alpha: 0.16)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 7),
    );
    canvas.drawPath(
      arc,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.8
        ..strokeCap = StrokeCap.round
        ..shader = VeloraColors.goldGradient.createShader(
          Offset.zero & size,
        ),
    );
  }

  @override
  bool shouldRepaint(_StagePainter oldDelegate) => false;
}

/// Pinch-zoomable, pannable seat grid grouped by row with a centre aisle.
class _SeatGrid extends StatelessWidget {
  const _SeatGrid({
    required this.seats,
    required this.selectedId,
    required this.flashIds,
    required this.enabled,
    required this.onTap,
  });

  final List<Seat> seats;
  final String? selectedId;
  final Set<String> flashIds;
  final bool enabled;
  final ValueChanged<Seat> onTap;

  @override
  Widget build(BuildContext context) {
    // Group by row letter, rows A→Z, seats in numeric order.
    final byRow = <String, List<Seat>>{};
    for (final seat in seats) {
      byRow.putIfAbsent(seat.row, () => []).add(seat);
    }
    final rows = byRow.keys.toList()..sort();
    for (final row in rows) {
      byRow[row]!.sort(
        (a, b) => (int.tryParse(a.number) ?? 0).compareTo(
          int.tryParse(b.number) ?? 0,
        ),
      );
    }
    final widest = rows.fold<int>(
      0,
      (m, r) => byRow[r]!.length > m ? byRow[r]!.length : m,
    );

    return LayoutBuilder(
      builder: (context, constraints) {
        // Compact metrics for wide rows so the whole row fits a phone
        // screen without scrolling (pinch-zoom is still available).
        final compact = widest > 8;
        final gap = compact ? 5.0 : 7.0;
        final labelWidth = compact ? 20.0 : 24.0;
        final aisle = compact ? 12.0 : 16.0;
        final sidePadding = compact ? 12.0 : VeloraSpace.gutter;
        final budget = constraints.maxWidth -
            sidePadding * 2 -
            labelWidth * 2 -
            gap * (widest - 1) -
            (widest > 6 ? aisle : 0);
        final size =
            widest == 0 ? 42.0 : (budget / widest).clamp(22.0, 48.0).toDouble();
        final grid = Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final row in rows)
              Padding(
                padding: EdgeInsets.only(bottom: gap),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    _rowLabel(row, labelWidth),
                    for (var i = 0; i < byRow[row]!.length; i++) ...[
                      if (i > 0) SizedBox(width: gap),
                      if (i == 5 && byRow[row]!.length > 6)
                        SizedBox(width: aisle), // centre aisle
                      _SeatButton(
                        seat: byRow[row]![i],
                        size: size,
                        selected: byRow[row]![i].id == selectedId,
                        flash: flashIds.contains(byRow[row]![i].id),
                        onTap: enabled && byRow[row]![i].isAvailable
                            ? () => onTap(byRow[row]![i])
                            : null,
                      ),
                    ],
                    _rowLabel(row, labelWidth),
                  ],
                ),
              ),
          ],
        );
        return InteractiveViewer(
          minScale: 1,
          maxScale: 2.6,
          boundaryMargin: const EdgeInsets.all(90),
          child: SizedBox(
            width: constraints.maxWidth,
            height: constraints.maxHeight,
            child: Center(
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Padding(
                  padding: EdgeInsets.symmetric(
                    horizontal: sidePadding,
                    vertical: VeloraSpace.sm,
                  ),
                  child: grid,
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _rowLabel(String row, double width) => SizedBox(
        width: width,
        child: Text(
          row,
          textAlign: TextAlign.center,
          style: const TextStyle(
            color: VeloraColors.muted,
            fontSize: 12,
            fontWeight: FontWeight.w700,
            letterSpacing: 0.5,
          ),
        ),
      );
}

/// A seat that looks like a seat: rounded backrest over a cushion,
/// gold when selected, flashing when it changes live via the socket.
class _SeatButton extends StatelessWidget {
  const _SeatButton({
    required this.seat,
    required this.size,
    required this.selected,
    required this.flash,
    required this.onTap,
  });

  final Seat seat;
  final double size;
  final bool selected;
  final bool flash;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final Color bg;
    final Color border;
    final Color fg;
    if (selected) {
      bg = VeloraColors.accent;
      border = VeloraColors.accentBright;
      fg = VeloraColors.accentInk;
    } else if (seat.isAvailable) {
      bg = VeloraColors.accent.withValues(alpha: 0.08);
      border = VeloraColors.accent.withValues(alpha: 0.55);
      fg = VeloraColors.text2;
    } else if (seat.isHeld) {
      bg = VeloraColors.held.withValues(alpha: 0.38);
      border = VeloraColors.held;
      fg = VeloraColors.accentBright;
    } else {
      bg = VeloraColors.surface3.withValues(alpha: 0.65);
      border = Colors.transparent;
      fg = VeloraColors.bookedText;
    }
    final state = selected
        ? 'selected'
        : seat.isAvailable
            ? 'available'
            : seat.isHeld
                ? 'held'
                : 'booked';
    final radius = BorderRadius.vertical(
      top: Radius.circular(size * 0.34),
      bottom: Radius.circular(size * 0.14),
    );
    return Semantics(
      button: seat.isAvailable,
      selected: selected,
      label: 'Seat ${seat.label}, $state',
      child: AnimatedScale(
        scale: selected ? 1.1 : 1,
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOutBack,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 320),
          curve: Curves.easeOut,
          width: size,
          height: size * 1.04,
          decoration: BoxDecoration(
            color:
                flash ? VeloraColors.accentBright.withValues(alpha: 0.75) : bg,
            gradient: selected && !flash ? VeloraColors.goldGradient : null,
            border: Border.all(
              color: flash ? VeloraColors.accentBright : border,
              width: selected || flash ? 1.6 : 1.1,
            ),
            borderRadius: radius,
            boxShadow: selected
                ? [
                    BoxShadow(
                      color: VeloraColors.accent.withValues(alpha: 0.45),
                      blurRadius: 16,
                      offset: const Offset(0, 5),
                      spreadRadius: -3,
                    ),
                  ]
                : flash
                    ? [
                        BoxShadow(
                          color:
                              VeloraColors.accentBright.withValues(alpha: 0.5),
                          blurRadius: 16,
                          spreadRadius: -2,
                        ),
                      ]
                    : null,
          ),
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: onTap,
              borderRadius: radius,
              child: Column(
                children: [
                  // Backrest hint.
                  Container(
                    margin: EdgeInsets.fromLTRB(
                      size * 0.14,
                      size * 0.1,
                      size * 0.14,
                      0,
                    ),
                    height: size * 0.2,
                    decoration: BoxDecoration(
                      color: (selected
                              ? VeloraColors.accentInk
                              : VeloraColors.accent)
                          .withValues(alpha: selected ? 0.16 : 0.22),
                      borderRadius: BorderRadius.vertical(
                        top: Radius.circular(size * 0.24),
                        bottom: Radius.circular(size * 0.06),
                      ),
                    ),
                  ),
                  Expanded(
                    child: Center(
                      child: Text(
                        seat.number,
                        style: TextStyle(
                          color: fg,
                          fontSize: size < 34 ? 11 : 13,
                          fontWeight:
                              selected ? FontWeight.w800 : FontWeight.w600,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Legend extends StatelessWidget {
  const _Legend();

  @override
  Widget build(BuildContext context) {
    Widget item(Color bg, Color border, String label) => Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 17,
              height: 16,
              decoration: BoxDecoration(
                color: bg,
                border: Border.all(color: border),
                borderRadius: const BorderRadius.vertical(
                  top: Radius.circular(6),
                  bottom: Radius.circular(3),
                ),
              ),
            ),
            const SizedBox(width: 6),
            Text(
              label,
              style: const TextStyle(
                color: VeloraColors.text2,
                fontSize: 12,
                fontWeight: FontWeight.w500,
              ),
            ),
          ],
        );
    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: VeloraSpace.md,
        vertical: VeloraSpace.sm + 2,
      ),
      decoration: BoxDecoration(
        color: VeloraColors.surface.withValues(alpha: 0.85),
        borderRadius: BorderRadius.circular(VeloraRadius.pill),
        border: Border.all(color: VeloraColors.border),
      ),
      child: Wrap(
        alignment: WrapAlignment.center,
        spacing: VeloraSpace.md,
        runSpacing: VeloraSpace.sm,
        children: [
          item(
            VeloraColors.accent.withValues(alpha: 0.08),
            VeloraColors.accent.withValues(alpha: 0.55),
            'Available',
          ),
          item(VeloraColors.accent, VeloraColors.accentBright, 'Selected'),
          item(
            VeloraColors.held.withValues(alpha: 0.38),
            VeloraColors.held,
            'Held',
          ),
          item(
            VeloraColors.surface3.withValues(alpha: 0.65),
            Colors.transparent,
            'Booked',
          ),
        ],
      ),
    );
  }
}

class _BookingBar extends StatelessWidget {
  const _BookingBar({
    required this.api,
    required this.event,
    required this.selected,
    required this.booking,
    required this.onBook,
    required this.onLogin,
  });

  final ApiClient api;
  final EventItem event;
  final Seat? selected;
  final bool booking;
  final VoidCallback onBook;
  final VoidCallback onLogin;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: VeloraColors.surface.withValues(alpha: 0.96),
        border: Border(top: BorderSide(color: VeloraColors.border)),
        boxShadow: const [
          BoxShadow(
            color: Color(0x66000000),
            blurRadius: 28,
            offset: Offset(0, -8),
          ),
        ],
      ),
      child: SafeArea(
        child: ContentWidth(
          maxWidth: 860,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(
              VeloraSpace.gutter,
              VeloraSpace.md,
              VeloraSpace.gutter,
              VeloraSpace.md,
            ),
            child: ValueListenableBuilder<User?>(
              valueListenable: api.user,
              builder: (context, user, _) {
                final seat = selected;
                final String label;
                final VoidCallback? action;
                if (booking) {
                  label = 'Booking…';
                  action = null;
                } else if (seat == null) {
                  label = 'Select a seat';
                  action = null;
                } else if (user == null) {
                  label = 'Log in to book';
                  action = onLogin;
                } else {
                  label = event.isFree
                      ? 'Book · Free'
                      : 'Book · ${event.priceLabel}';
                  action = onBook;
                }
                return Row(
                  children: [
                    Expanded(
                      child: AnimatedSwitcher(
                        duration: const Duration(milliseconds: 240),
                        switchInCurve: Curves.easeOutCubic,
                        transitionBuilder: (child, animation) => FadeTransition(
                          opacity: animation,
                          child: SlideTransition(
                            position: Tween<Offset>(
                              begin: const Offset(0, 0.18),
                              end: Offset.zero,
                            ).animate(animation),
                            child: child,
                          ),
                        ),
                        child: Column(
                          key: ValueKey(seat?.id ?? 'none'),
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              seat == null
                                  ? 'No seat selected'
                                  : 'Seat ${seat.label}',
                              style: seat == null
                                  ? const TextStyle(
                                      color: VeloraColors.text,
                                      fontWeight: FontWeight.w700,
                                      fontSize: 16,
                                    )
                                  : VeloraType.display(21),
                            ),
                            Text(
                              seat == null
                                  ? 'Tap an available seat · pinch to zoom'
                                  : event.isFree
                                      ? 'Free — confirms immediately'
                                      : 'Total ${event.priceLabel} · held for '
                                          'you at checkout',
                              style: VeloraType.caption,
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(width: VeloraSpace.md),
                    GoldButton(
                      label: label,
                      icon: Icons.event_seat_outlined,
                      busy: booking,
                      onPressed: action,
                    ),
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}

/// Simulated-hold sheet: countdown ring to `expires_at`, with Confirm
/// (`POST /api/reservations/:id/confirm`) and Release
/// (`DELETE /api/reservations/:id`). Pops with 'confirmed' | 'released'
/// | 'expired'. Not dismissible — the hold must be resolved explicitly
/// or by letting it expire.
class _HoldSheet extends StatefulWidget {
  const _HoldSheet({
    required this.api,
    required this.result,
    required this.seatLabel,
    required this.eventTitle,
  });

  final ApiClient api;
  final BookingResult result;
  final String seatLabel;
  final String eventTitle;

  @override
  State<_HoldSheet> createState() => _HoldSheetState();
}

class _HoldSheetState extends State<_HoldSheet> {
  late final DateTime _deadline;
  late final Duration _total;
  Timer? _timer;
  bool _busy = false;
  String? _error;

  Duration get _remaining => _deadline.difference(DateTime.now());

  @override
  void initState() {
    super.initState();
    // Fallback only if the backend sent neither expires_at nor a TTL.
    _deadline = widget.result.holdExpiresAt ??
        DateTime.now().add(const Duration(minutes: 5));
    final ttl = widget.result.holdTtlSeconds;
    _total = ttl != null && ttl > 0
        ? Duration(seconds: ttl)
        : _remaining.isNegative
            ? const Duration(minutes: 5)
            : _remaining;
    _timer = Timer.periodic(const Duration(milliseconds: 250), (_) {
      if (!mounted) return;
      if (_remaining <= Duration.zero && !_busy) {
        _timer?.cancel();
        Navigator.of(context).pop('expired');
      } else {
        setState(() {});
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _confirm() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final result = await widget.api.confirmReservation(
        widget.result.reservation.id,
      );
      if (!mounted) return;
      if (result.reservation.isConfirmed) {
        Navigator.of(context).pop('confirmed');
      } else {
        setState(() {
          _busy = false;
          _error = 'Still ${result.reservation.statusLabel.toLowerCase()} — '
              'try confirming again.';
        });
      }
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.isHoldGone) {
        Navigator.of(context).pop('expired');
      } else {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = errorMessage(e);
      });
    }
  }

  Future<void> _release() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.cancelReservation(widget.result.reservation.id);
      if (mounted) Navigator.of(context).pop('released');
    } on ApiException catch (e) {
      if (!mounted) return;
      // Already gone (expired/cancelled server-side) — same end state.
      if (e.statusCode == 404 || e.isHoldGone) {
        Navigator.of(context).pop('expired');
      } else {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = errorMessage(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final remaining = _remaining;
    final urgent = remaining < const Duration(seconds: 60);
    final amount = widget.result.reservation.amountLabel;
    final fraction = _total.inMilliseconds <= 0
        ? 0.0
        : (remaining.inMilliseconds / _total.inMilliseconds).clamp(0.0, 1.0);
    return PopScope(
      canPop: false,
      child: SafeArea(
        child: Padding(
          padding: EdgeInsets.fromLTRB(
            VeloraSpace.lg,
            VeloraSpace.sm,
            VeloraSpace.lg,
            VeloraSpace.lg + MediaQuery.viewInsetsOf(context).bottom,
          ),
          child: ContentWidth(
            maxWidth: 520,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text('SEAT HELD FOR YOU', style: VeloraType.eyebrow),
                const SizedBox(height: VeloraSpace.sm),
                Text(
                  'Seat ${widget.seatLabel}',
                  style: VeloraType.display(30),
                ),
                const SizedBox(height: VeloraSpace.xs),
                Text(
                  widget.eventTitle,
                  textAlign: TextAlign.center,
                  style: VeloraType.body,
                ),
                const SizedBox(height: VeloraSpace.lg),
                SizedBox(
                  width: 148,
                  height: 148,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      CustomPaint(
                        painter: _CountdownRingPainter(
                          fraction: fraction,
                          urgent: urgent,
                        ),
                      ),
                      Center(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              formatCountdown(remaining),
                              style: TextStyle(
                                fontSize: 36,
                                fontWeight: FontWeight.w800,
                                color: urgent
                                    ? VeloraColors.danger
                                    : VeloraColors.accentBright,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                            const Text(
                              'to confirm',
                              style: VeloraType.caption,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: VeloraSpace.lg),
                Text(
                  'Confirm within the countdown to keep this seat'
                  '${amount == 'Free' ? '' : ' · $amount'}. '
                  'If the timer runs out, the hold expires and the seat '
                  'goes back on sale.',
                  textAlign: TextAlign.center,
                  style: VeloraType.body,
                ),
                if (_error != null) ...[
                  const SizedBox(height: VeloraSpace.md),
                  Text(
                    _error!,
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: VeloraColors.danger),
                  ),
                ],
                const SizedBox(height: VeloraSpace.xl),
                GoldButton(
                  label: 'Confirm booking',
                  icon: Icons.check,
                  busy: _busy,
                  expand: true,
                  onPressed: _confirm,
                ),
                const SizedBox(height: VeloraSpace.sm),
                OutlinedButton(
                  onPressed: _busy ? null : _release,
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(52),
                  ),
                  child: const Text('Release seat'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _CountdownRingPainter extends CustomPainter {
  const _CountdownRingPainter({required this.fraction, required this.urgent});

  final double fraction;
  final bool urgent;

  @override
  void paint(Canvas canvas, Size size) {
    final centre = Offset(size.width / 2, size.height / 2);
    final radius = math.min(size.width, size.height) / 2 - 7;
    canvas.drawCircle(
      centre,
      radius,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 7
        ..color = VeloraColors.surface3,
    );
    final sweep = math.pi * 2 * fraction;
    if (sweep <= 0) return;
    final rect = Rect.fromCircle(center: centre, radius: radius);
    canvas.drawArc(
      rect,
      -math.pi / 2,
      sweep,
      false,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 7
        ..strokeCap = StrokeCap.round
        ..shader = (urgent
                ? const LinearGradient(
                    colors: [VeloraColors.danger, Color(0xFFB84A3C)],
                  )
                : VeloraColors.goldGradient)
            .createShader(rect),
    );
  }

  @override
  bool shouldRepaint(_CountdownRingPainter oldDelegate) =>
      oldDelegate.fraction != fraction || oldDelegate.urgent != urgent;
}

class _SeatMapSkeleton extends StatelessWidget {
  const _SeatMapSkeleton();

  @override
  Widget build(BuildContext context) {
    return ContentWidth(
      maxWidth: 860,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(
          VeloraSpace.gutter,
          VeloraSpace.sm,
          VeloraSpace.gutter,
          VeloraSpace.xl,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const ShimmerBox(height: 32, width: 260),
            const SizedBox(height: VeloraSpace.md),
            const ShimmerBox(height: 16, width: 200),
            const SizedBox(height: VeloraSpace.xl),
            const ShimmerBox(height: 52, radius: VeloraRadius.lg),
            const SizedBox(height: VeloraSpace.xl),
            for (var i = 0; i < 6; i++) ...[
              const ShimmerBox(height: 42, radius: VeloraRadius.md),
              const SizedBox(height: VeloraSpace.sm),
            ],
          ],
        ),
      ),
    );
  }
}
