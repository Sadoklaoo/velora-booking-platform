import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../api.dart';
import '../models.dart';
import '../theme.dart';
import 'login_screen.dart';
import 'my_bookings_screen.dart';

void showSnack(BuildContext context, String message) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message)));
}

/// Page backdrop: near-black base with the same warm ambient glow the
/// web app paints at the top of the page (styles.css `body::before`),
/// plus a faint vignette so cards lift off the background.
class VeloraBackground extends StatelessWidget {
  const VeloraBackground({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0xFF0D0C12), VeloraColors.bg, Color(0xFF070709)],
          stops: [0, 0.45, 1],
        ),
      ),
      child: Stack(
        children: [
          const Positioned.fill(child: CustomPaint(painter: _GlowPainter())),
          child,
        ],
      ),
    );
  }
}

class _GlowPainter extends CustomPainter {
  const _GlowPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final glow = Paint()
      ..shader = RadialGradient(
        colors: [
          VeloraColors.accent.withValues(alpha: 0.14),
          VeloraColors.accent.withValues(alpha: 0),
        ],
      ).createShader(
        Rect.fromCircle(
          center: Offset(size.width / 2, -size.height * 0.08),
          radius: size.width * 0.85,
        ),
      );
    canvas.drawRect(Offset.zero & size, glow);
  }

  @override
  bool shouldRepaint(_GlowPainter oldDelegate) => false;
}

/// Constrains content on wide (Chrome/desktop) windows so the mobile
/// layout stays composed instead of stretching edge to edge.
class ContentWidth extends StatelessWidget {
  const ContentWidth({super.key, required this.child, this.maxWidth = 760});

  final Widget child;
  final double maxWidth;

  @override
  Widget build(BuildContext context) {
    // Align + heightFactor (not Center): Center would expand to the
    // full available height, which breaks bottom bars that only get
    // loose height constraints from the Scaffold.
    return Align(
      alignment: Alignment.topCenter,
      heightFactor: 1,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: maxWidth),
        child: child,
      ),
    );
  }
}

/// The Velora mark: gold ring + serif "V", wordmark and tagline —
/// same lockup as the web header.
class VeloraLogo extends StatelessWidget {
  const VeloraLogo({super.key, this.size = 38, this.showTagline = true});

  final double size;
  final bool showTagline;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: size,
          height: size,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: VeloraColors.accentSoft,
            border: Border.all(
              color: VeloraColors.accent.withValues(alpha: 0.55),
            ),
            boxShadow: [
              BoxShadow(
                color: VeloraColors.accent.withValues(alpha: 0.22),
                blurRadius: 18,
                spreadRadius: -4,
              ),
            ],
          ),
          alignment: Alignment.center,
          child: Text(
            'V',
            style: VeloraType.display(
              size * 0.52,
              color: VeloraColors.accentBright,
            ),
          ),
        ),
        const SizedBox(width: 11),
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              'VELORA',
              style: TextStyle(
                fontFamily: VeloraType.displayFamily,
                fontFamilyFallback: VeloraType.displayFallback,
                fontSize: size * 0.46,
                fontWeight: FontWeight.w600,
                letterSpacing: 3.4,
                height: 1,
                color: VeloraColors.text,
              ),
            ),
            if (showTagline) ...[
              const SizedBox(height: 3),
              const Text(
                'LIVE SEAT BOOKING',
                style: TextStyle(
                  fontSize: 8.5,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 3,
                  color: VeloraColors.muted,
                ),
              ),
            ],
          ],
        ),
      ],
    );
  }
}

/// Deterministic generated artwork for an event — deep jewel-tone
/// gradient, light beams, orbit rings and a serif monogram, seeded by
/// the event id/title so every event keeps its own identity without
/// any network images.
class EventArtwork extends StatelessWidget {
  const EventArtwork({
    super.key,
    required this.event,
    this.height = 150,
    this.borderRadius = VeloraRadius.lg,
  });

  final EventItem event;
  final double height;
  final double borderRadius;

  static const _palettes = <(Color, Color, Color)>[
    (Color(0xFF1B1030), Color(0xFF3A1E5C), Color(0xFFC9A45C)), // plum/gold
    (Color(0xFF06222B), Color(0xFF0E4250), Color(0xFFE2C07F)), // teal/gold
    (Color(0xFF2B0E16), Color(0xFF571E30), Color(0xFFD9A05B)), // burgundy
    (Color(0xFF0A1430), Color(0xFF1D3268), Color(0xFFC9A45C)), // navy
    (Color(0xFF0C2118), Color(0xFF1E4A34), Color(0xFFE2C07F)), // forest
    (Color(0xFF241206), Color(0xFF57300F), Color(0xFFF0C987)), // ember
  ];

  (Color, Color, Color) get _palette {
    var hash = 0;
    for (final unit in '${event.id}${event.title}'.codeUnits) {
      hash = (hash * 31 + unit) & 0x7fffffff;
    }
    return _palettes[hash % _palettes.length];
  }

  String get _monogram {
    final words = event.title
        .trim()
        .split(RegExp(r'\s+'))
        .where((w) => w.isNotEmpty)
        .toList();
    if (words.isEmpty) return 'V';
    if (words.length == 1) return words.first[0].toUpperCase();
    return '${words[0][0]}${words[1][0]}'.toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final (deep, mid, glow) = _palette;
    return ClipRRect(
      borderRadius: BorderRadius.circular(borderRadius),
      child: SizedBox(
        height: height,
        width: double.infinity,
        child: Stack(
          fit: StackFit.expand,
          children: [
            CustomPaint(
              painter: _ArtworkPainter(deep: deep, mid: mid, glow: glow),
            ),
            Positioned(
              right: 14,
              bottom: -height * 0.16,
              child: Text(
                _monogram,
                style: TextStyle(
                  fontFamily: VeloraType.displayFamily,
                  fontFamilyFallback: VeloraType.displayFallback,
                  fontSize: height * 0.92,
                  fontStyle: FontStyle.italic,
                  fontWeight: FontWeight.w600,
                  height: 1,
                  color: Colors.white.withValues(alpha: 0.13),
                ),
              ),
            ),
            const DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [Colors.transparent, Color(0x66000000)],
                  stops: [0.55, 1],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ArtworkPainter extends CustomPainter {
  const _ArtworkPainter({
    required this.deep,
    required this.mid,
    required this.glow,
  });

  final Color deep;
  final Color mid;
  final Color glow;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    canvas.drawRect(
      rect,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [mid, deep],
        ).createShader(rect),
    );

    // Warm radial glow, upper right — like house lights.
    canvas.drawRect(
      rect,
      Paint()
        ..shader = RadialGradient(
          colors: [glow.withValues(alpha: 0.34), glow.withValues(alpha: 0)],
        ).createShader(
          Rect.fromCircle(
            center: Offset(size.width * 0.82, size.height * 0.08),
            radius: size.width * 0.62,
          ),
        ),
    );

    // Orbit rings.
    final ringPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.1
      ..color = Colors.white.withValues(alpha: 0.14);
    final centre = Offset(size.width * 0.8, size.height * 0.2);
    for (final r in [0.16, 0.3, 0.46]) {
      canvas.drawCircle(centre, size.width * r, ringPaint);
    }

    // Light beams from the top.
    final beam = Paint()..color = Colors.white.withValues(alpha: 0.05);
    for (var i = 0; i < 3; i++) {
      final x = size.width * (0.18 + i * 0.24);
      final path = Path()
        ..moveTo(x, 0)
        ..lineTo(x + size.width * 0.05, 0)
        ..lineTo(x + size.width * 0.22, size.height)
        ..lineTo(x - size.width * 0.1, size.height)
        ..close();
      canvas.drawPath(path, beam);
    }

    // Fine gold horizon line.
    canvas.drawLine(
      Offset(0, size.height * 0.78),
      Offset(size.width, size.height * 0.78),
      Paint()
        ..strokeWidth = 1
        ..color = glow.withValues(alpha: 0.35),
    );
  }

  @override
  bool shouldRepaint(_ArtworkPainter oldDelegate) =>
      oldDelegate.deep != deep ||
      oldDelegate.mid != mid ||
      oldDelegate.glow != glow;
}

/// Frosted date badge ("SAT / 20 / DEC") overlaid on artwork.
class DateBadge extends StatelessWidget {
  const DateBadge({super.key, required this.date});

  final DateTime? date;

  @override
  Widget build(BuildContext context) {
    final dt = date;
    if (dt == null) return const SizedBox.shrink();
    const days = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
    const months = [
      'JAN',
      'FEB',
      'MAR',
      'APR',
      'MAY',
      'JUN',
      'JUL',
      'AUG',
      'SEP',
      'OCT',
      'NOV',
      'DEC',
    ];
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.42),
        borderRadius: BorderRadius.circular(VeloraRadius.md),
        border: Border.all(color: Colors.white.withValues(alpha: 0.16)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            days[dt.weekday - 1],
            style: const TextStyle(
              fontSize: 9,
              fontWeight: FontWeight.w700,
              letterSpacing: 1.6,
              color: VeloraColors.accentBright,
            ),
          ),
          Text(
            '${dt.day}',
            style: VeloraType.display(20, color: Colors.white),
          ),
          Text(
            months[dt.month - 1],
            style: const TextStyle(
              fontSize: 9,
              fontWeight: FontWeight.w700,
              letterSpacing: 1.6,
              color: Colors.white70,
            ),
          ),
        ],
      ),
    );
  }
}

/// Price pill — gold for paid, green for free.
class PricePill extends StatelessWidget {
  const PricePill({super.key, required this.event, this.onArtwork = false});

  final EventItem event;
  final bool onArtwork;

  @override
  Widget build(BuildContext context) {
    final color =
        event.isFree ? VeloraColors.success : VeloraColors.accentBright;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
      decoration: BoxDecoration(
        color: onArtwork
            ? Colors.black.withValues(alpha: 0.42)
            : color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(VeloraRadius.pill),
        border: Border.all(color: color.withValues(alpha: 0.55)),
      ),
      child: Text(
        event.isFree ? 'Free entry' : event.priceLabel,
        style: TextStyle(
          color: color,
          fontSize: 12.5,
          fontWeight: FontWeight.w700,
          letterSpacing: 0.2,
        ),
      ),
    );
  }
}

/// Icon + text meta row used across cards and detail headers.
class MetaRow extends StatelessWidget {
  const MetaRow({
    super.key,
    required this.icon,
    required this.text,
    this.color = VeloraColors.text2,
  });

  final IconData icon;
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 2),
          child: Icon(icon, size: 16, color: VeloraColors.accent),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            text,
            style: TextStyle(color: color, fontSize: 13.5, height: 1.4),
          ),
        ),
      ],
    );
  }
}

/// Small status badge (confirmed / held / cancelled / payment state).
class StatusBadge extends StatelessWidget {
  const StatusBadge({super.key, required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(VeloraRadius.pill),
        border: Border.all(color: color.withValues(alpha: 0.5)),
        color: color.withValues(alpha: 0.1),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: color,
          fontSize: 11.5,
          fontWeight: FontWeight.w700,
          letterSpacing: 0.3,
        ),
      ),
    );
  }
}

/// Pulsing "live" indicator for socket-connected surfaces.
class LiveBadge extends StatefulWidget {
  const LiveBadge({super.key, required this.live, required this.label});

  final bool live;
  final String label;

  @override
  State<LiveBadge> createState() => _LiveBadgeState();
}

class _LiveBadgeState extends State<LiveBadge>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1400),
  )..repeat(reverse: true);

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final color = widget.live ? VeloraColors.success : VeloraColors.accent;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(VeloraRadius.pill),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          AnimatedBuilder(
            animation: _pulse,
            builder: (context, _) {
              final t = widget.live ? _pulse.value : 0.4;
              return Container(
                width: 8,
                height: 8,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: color.withValues(alpha: 0.55 + 0.45 * t),
                  boxShadow: [
                    BoxShadow(
                      color: color.withValues(alpha: 0.35 * t),
                      blurRadius: 8,
                      spreadRadius: 2,
                    ),
                  ],
                ),
              );
            },
          ),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              widget.label,
              style: TextStyle(
                color: color,
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Staggered fade + rise entrance for list items.
class FadeSlideIn extends StatefulWidget {
  const FadeSlideIn({super.key, required this.index, required this.child});

  final int index;
  final Widget child;

  @override
  State<FadeSlideIn> createState() => _FadeSlideInState();
}

class _FadeSlideInState extends State<FadeSlideIn>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 520),
  );
  late final Animation<double> _fade = CurvedAnimation(
    parent: _controller,
    curve: Curves.easeOut,
  );
  late final Animation<Offset> _slide = Tween<Offset>(
    begin: const Offset(0, 0.045),
    end: Offset.zero,
  ).animate(CurvedAnimation(parent: _controller, curve: Curves.easeOutCubic));

  @override
  void initState() {
    super.initState();
    final delay = Duration(milliseconds: math.min(widget.index, 8) * 55);
    Future<void>.delayed(delay, () {
      if (mounted) _controller.forward();
    });
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.disableAnimationsOf(context)) return widget.child;
    return FadeTransition(
      opacity: _fade,
      child: SlideTransition(position: _slide, child: widget.child),
    );
  }
}

/// Shimmering placeholder block for skeleton loading states.
class ShimmerBox extends StatefulWidget {
  const ShimmerBox({
    super.key,
    required this.height,
    this.width,
    this.radius = VeloraRadius.md,
  });

  final double height;
  final double? width;
  final double radius;

  @override
  State<ShimmerBox> createState() => _ShimmerBoxState();
}

class _ShimmerBoxState extends State<ShimmerBox>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1300),
  )..repeat();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        final t = _controller.value;
        return Container(
          height: widget.height,
          width: widget.width,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(widget.radius),
            gradient: LinearGradient(
              begin: Alignment(-1 + 2 * t, 0),
              end: Alignment(1 + 2 * t, 0),
              colors: const [
                VeloraColors.surface2,
                VeloraColors.surface3,
                VeloraColors.surface2,
              ],
              stops: const [0.35, 0.5, 0.65],
            ),
          ),
        );
      },
    );
  }
}

/// Primary call-to-action: gold gradient, soft shadow, loading state.
class GoldButton extends StatelessWidget {
  const GoldButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.busy = false,
    this.expand = false,
  });

  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool busy;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null && !busy;
    final button = DecoratedBox(
      decoration: BoxDecoration(
        gradient: enabled ? VeloraColors.goldGradient : null,
        color: enabled ? null : VeloraColors.surface3,
        borderRadius: BorderRadius.circular(VeloraRadius.pill),
        boxShadow: enabled
            ? [
                BoxShadow(
                  color: VeloraColors.accent.withValues(alpha: 0.32),
                  blurRadius: 22,
                  offset: const Offset(0, 8),
                  spreadRadius: -6,
                ),
              ]
            : null,
      ),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: enabled ? onPressed : null,
          borderRadius: BorderRadius.circular(VeloraRadius.pill),
          child: Container(
            constraints: const BoxConstraints(minHeight: 52),
            padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
            // Align with size factors, NOT Container.alignment: an
            // aligned Container expands to the max bounded height,
            // which made the button fill the whole screen inside
            // bottom bars (loose height from the Scaffold).
            child: Align(
              heightFactor: 1,
              widthFactor: expand ? null : 1,
              child: busy
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(
                        strokeWidth: 2.2,
                        color: VeloraColors.accentInk,
                      ),
                    )
                  : Row(
                      mainAxisSize:
                          expand ? MainAxisSize.max : MainAxisSize.min,
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        if (icon != null) ...[
                          Icon(
                            icon,
                            size: 18,
                            color: enabled
                                ? VeloraColors.accentInk
                                : VeloraColors.muted,
                          ),
                          const SizedBox(width: 8),
                        ],
                        Flexible(
                          child: Text(
                            label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: enabled
                                  ? VeloraColors.accentInk
                                  : VeloraColors.muted,
                              fontSize: 15,
                              fontWeight: FontWeight.w700,
                              letterSpacing: 0.2,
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
    return Semantics(
      button: true,
      enabled: enabled,
      label: label,
      child: expand ? SizedBox(width: double.infinity, child: button) : button,
    );
  }
}

/// Beautiful empty state with optional action.
class EmptyState extends StatelessWidget {
  const EmptyState({
    super.key,
    required this.icon,
    required this.title,
    required this.message,
    this.actionLabel,
    this.onAction,
  });

  final IconData icon;
  final String title;
  final String message;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(VeloraSpace.lg),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 76,
              height: 76,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: VeloraColors.accentSoft,
                border: Border.all(
                  color: VeloraColors.accent.withValues(alpha: 0.3),
                ),
              ),
              child: Icon(icon, size: 32, color: VeloraColors.accentBright),
            ),
            const SizedBox(height: VeloraSpace.md),
            Text(
              title,
              textAlign: TextAlign.center,
              style: VeloraType.display(22),
            ),
            const SizedBox(height: VeloraSpace.sm),
            Text(
              message,
              textAlign: TextAlign.center,
              style: VeloraType.body,
            ),
            if (actionLabel != null && onAction != null) ...[
              const SizedBox(height: VeloraSpace.lg),
              OutlinedButton(onPressed: onAction, child: Text(actionLabel!)),
            ],
          ],
        ),
      ),
    );
  }
}

/// App-bar actions reflecting login state: "Log in" when logged out,
/// otherwise the user's avatar/name with My bookings / Log out.
class AccountActions extends StatelessWidget {
  const AccountActions({super.key, required this.api});

  final ApiClient api;

  Future<void> _openLogin(BuildContext context) async {
    await Navigator.of(
      context,
    ).push<bool>(MaterialPageRoute(builder: (_) => LoginScreen(api: api)));
  }

  String _initials(User user) {
    final source =
        user.name.trim().isNotEmpty ? user.name.trim() : user.email.trim();
    if (source.isEmpty) return 'V';
    final parts = source.split(RegExp(r'[\s@._-]+'));
    final letters = parts
        .where((p) => p.isNotEmpty)
        .take(2)
        .map((p) => p[0].toUpperCase())
        .join();
    return letters.isEmpty ? 'V' : letters;
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<User?>(
      valueListenable: api.user,
      builder: (context, user, _) {
        if (user == null) {
          return Padding(
            padding: const EdgeInsets.only(right: 8),
            child: OutlinedButton.icon(
              onPressed: () => _openLogin(context),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 40),
                padding: const EdgeInsets.symmetric(horizontal: 16),
                side: BorderSide(
                  color: VeloraColors.accent.withValues(alpha: 0.45),
                ),
              ),
              icon: const Icon(
                Icons.login,
                size: 17,
                color: VeloraColors.accentBright,
              ),
              label: const Text(
                'Log in',
                style: TextStyle(color: VeloraColors.accentBright),
              ),
            ),
          );
        }
        return PopupMenuButton<String>(
          tooltip: user.email,
          offset: const Offset(0, 48),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 34,
                  height: 34,
                  decoration: const BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: VeloraColors.goldGradient,
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    _initials(user),
                    style: const TextStyle(
                      color: VeloraColors.accentInk,
                      fontSize: 13,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                // Name only when there's room — on phones the logo +
                // avatar + name overflow the app bar.
                if (MediaQuery.sizeOf(context).width >= 460) ...[
                  const SizedBox(width: 9),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 110),
                    child: Text(
                      user.name.isEmpty ? user.email : user.name,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: VeloraColors.text,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
                const Icon(
                  Icons.keyboard_arrow_down,
                  color: VeloraColors.muted,
                  size: 20,
                ),
              ],
            ),
          ),
          onSelected: (value) async {
            if (value == 'bookings') {
              await Navigator.of(context).push(
                MaterialPageRoute(builder: (_) => MyBookingsScreen(api: api)),
              );
            } else if (value == 'logout') {
              await api.logout();
              if (context.mounted) showSnack(context, 'Logged out.');
            }
          },
          itemBuilder: (_) => const [
            PopupMenuItem(
              value: 'bookings',
              child: Row(
                children: [
                  Icon(Icons.confirmation_number_outlined, size: 19),
                  SizedBox(width: 10),
                  Text('My bookings'),
                ],
              ),
            ),
            PopupMenuItem(
              value: 'logout',
              child: Row(
                children: [
                  Icon(Icons.logout, size: 19),
                  SizedBox(width: 10),
                  Text('Log out'),
                ],
              ),
            ),
          ],
        );
      },
    );
  }
}

/// Full-screen error state shared by list screens.
class ErrorRetry extends StatelessWidget {
  const ErrorRetry({super.key, required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return EmptyState(
      icon: Icons.cloud_off_outlined,
      title: 'Something went quiet',
      message: message,
      actionLabel: 'Try again',
      onAction: onRetry,
    );
  }
}
