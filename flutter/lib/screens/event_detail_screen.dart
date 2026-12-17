import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../models.dart';
import '../theme.dart';
import 'common.dart';
import 'seat_map_screen.dart';

/// Event detail + slot (performance time) picker.
/// `GET /api/events/:id` → `{event, slots}`; pick a performance, then
/// the sticky CTA opens the live seat map for that slot.
class EventDetailScreen extends StatefulWidget {
  const EventDetailScreen({super.key, required this.api, required this.event});

  final ApiClient api;
  final EventItem event;

  @override
  State<EventDetailScreen> createState() => _EventDetailScreenState();
}

class _EventDetailScreenState extends State<EventDetailScreen> {
  late Future<(EventItem, List<Slot>)> _detail;
  String? _selectedSlotId;

  @override
  void initState() {
    super.initState();
    _detail = widget.api.eventDetail(widget.event.id);
  }

  void _reload() {
    setState(() => _detail = widget.api.eventDetail(widget.event.id));
  }

  Future<void> _openSeatMap(EventItem event, Slot slot) async {
    HapticFeedback.selectionClick();
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) =>
            SeatMapScreen(api: widget.api, event: event, slot: slot),
      ),
    );
    // Availability counts may have changed while booking.
    if (mounted) _reload();
  }

  Slot? _selectedSlot(List<Slot> slots) {
    for (final slot in slots) {
      if (slot.id == _selectedSlotId) return slot;
    }
    for (final slot in slots) {
      if (slot.availableCount > 0) return slot;
    }
    return slots.isEmpty ? null : slots.first;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Choose a time'),
        actions: [AccountActions(api: widget.api)],
      ),
      body: VeloraBackground(
        child: FutureBuilder<(EventItem, List<Slot>)>(
          future: _detail,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) {
              return const _DetailSkeleton();
            }
            if (snap.hasError) {
              return ErrorRetry(
                message: errorMessage(snap.error!),
                onRetry: _reload,
              );
            }
            final (freshEvent, slots) = snap.data!;
            final selected = _selectedSlot(slots);
            return Column(
              children: [
                Expanded(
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
                        FadeSlideIn(
                          index: 0,
                          child: Stack(
                            children: [
                              Hero(
                                tag: 'event-art-${freshEvent.id}',
                                child: EventArtwork(
                                  event: freshEvent,
                                  height: 232,
                                ),
                              ),
                              Positioned(
                                left: VeloraSpace.md,
                                top: VeloraSpace.md,
                                child: DateBadge(date: freshEvent.startsAt),
                              ),
                              Positioned(
                                right: VeloraSpace.md,
                                top: VeloraSpace.md,
                                child: PricePill(
                                  event: freshEvent,
                                  onArtwork: true,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: VeloraSpace.lg),
                        const Text(
                          'CHOOSE YOUR SEATS',
                          style: VeloraType.eyebrow,
                        ),
                        const SizedBox(height: VeloraSpace.sm),
                        Text(
                          freshEvent.title,
                          style: VeloraType.display(32),
                        ),
                        const SizedBox(height: VeloraSpace.md),
                        Wrap(
                          spacing: VeloraSpace.lg,
                          runSpacing: VeloraSpace.sm,
                          children: [
                            _metaChip(
                              Icons.place_outlined,
                              freshEvent.venue,
                            ),
                            _metaChip(
                              Icons.schedule_outlined,
                              formatDateTime(freshEvent.startsAt),
                            ),
                            _metaChip(
                              Icons.confirmation_number_outlined,
                              freshEvent.isFree
                                  ? 'Free entry — confirms immediately'
                                  : '${freshEvent.priceLabel} per seat',
                            ),
                          ],
                        ),
                        if (freshEvent.description.isNotEmpty) ...[
                          const SizedBox(height: VeloraSpace.lg),
                          Text(
                            freshEvent.description,
                            style: VeloraType.body.copyWith(fontSize: 15.5),
                          ),
                        ],
                        const SizedBox(height: VeloraSpace.xl),
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                'Performance times',
                                style: VeloraType.display(23),
                              ),
                            ),
                            const LiveBadge(
                              live: true,
                              label: 'Live availability',
                            ),
                          ],
                        ),
                        const SizedBox(height: VeloraSpace.md),
                        if (slots.isEmpty)
                          const EmptyState(
                            icon: Icons.event_busy_outlined,
                            title: 'No performances yet',
                            message: 'Times for this event have not been '
                                'announced. Check back soon.',
                          )
                        else
                          for (var i = 0; i < slots.length; i++)
                            Padding(
                              padding: const EdgeInsets.only(
                                bottom: VeloraSpace.sm + 4,
                              ),
                              child: FadeSlideIn(
                                index: i + 1,
                                child: _SlotCard(
                                  slot: slots[i],
                                  selected: slots[i].id == selected?.id,
                                  onTap: () {
                                    HapticFeedback.selectionClick();
                                    setState(
                                      () => _selectedSlotId = slots[i].id,
                                    );
                                  },
                                ),
                              ),
                            ),
                      ],
                    ),
                  ),
                ),
                if (selected != null)
                  _DetailCta(
                    event: freshEvent,
                    slot: selected,
                    onPressed: selected.availableCount > 0
                        ? () => _openSeatMap(freshEvent, selected)
                        : null,
                  ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _metaChip(IconData icon, String text) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 17, color: VeloraColors.accent),
        const SizedBox(width: 7),
        ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 300),
          child: Text(
            text,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: VeloraColors.text2,
              fontSize: 13.5,
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
      ],
    );
  }
}

class _SlotCard extends StatelessWidget {
  const _SlotCard({
    required this.slot,
    required this.selected,
    required this.onTap,
  });

  final Slot slot;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final soldOut = slot.availableCount <= 0;
    final fraction = slot.seatCount <= 0
        ? 0.0
        : (slot.availableCount / slot.seatCount).clamp(0.0, 1.0);
    final sellingFast = !soldOut && fraction <= 0.2;
    final availabilityColor = soldOut
        ? VeloraColors.danger
        : sellingFast
            ? VeloraColors.accentBright
            : VeloraColors.success;
    final dt = slot.startsAt;
    return AnimatedContainer(
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
      decoration: BoxDecoration(
        color: selected
            ? VeloraColors.accent.withValues(alpha: 0.09)
            : VeloraColors.surface,
        borderRadius: BorderRadius.circular(VeloraRadius.lg),
        border: Border.all(
          color: selected
              ? VeloraColors.accent.withValues(alpha: 0.75)
              : VeloraColors.border,
          width: selected ? 1.4 : 1,
        ),
        boxShadow: selected
            ? [
                BoxShadow(
                  color: VeloraColors.accent.withValues(alpha: 0.16),
                  blurRadius: 24,
                  offset: const Offset(0, 10),
                  spreadRadius: -8,
                ),
              ]
            : null,
      ),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(VeloraRadius.lg),
          child: Padding(
            padding: const EdgeInsets.all(VeloraSpace.lg - 2),
            child: Row(
              children: [
                DateBadge(date: dt),
                const SizedBox(width: VeloraSpace.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        formatDateTime(dt),
                        style: const TextStyle(
                          color: VeloraColors.text,
                          fontSize: 15.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: VeloraSpace.sm),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(
                          VeloraRadius.pill,
                        ),
                        child: LinearProgressIndicator(
                          value: fraction,
                          minHeight: 5,
                          color: availabilityColor,
                          backgroundColor: VeloraColors.surface3,
                        ),
                      ),
                      const SizedBox(height: VeloraSpace.sm),
                      Text(
                        soldOut
                            ? 'Sold out'
                            : sellingFast
                                ? 'Selling fast — ${slot.availableCount} of '
                                    '${slot.seatCount} seats left'
                                : '${slot.availableCount} of ${slot.seatCount} '
                                    'seats available',
                        style: TextStyle(
                          color: availabilityColor,
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: VeloraSpace.md),
                AnimatedContainer(
                  duration: const Duration(milliseconds: 220),
                  width: 26,
                  height: 26,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: selected ? VeloraColors.goldGradient : null,
                    color: selected ? null : Colors.transparent,
                    border: Border.all(
                      color: selected
                          ? VeloraColors.accent
                          : VeloraColors.borderStrong,
                    ),
                  ),
                  child: selected
                      ? const Icon(
                          Icons.check,
                          size: 16,
                          color: VeloraColors.accentInk,
                        )
                      : null,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Sticky bottom CTA for the selected performance.
class _DetailCta extends StatelessWidget {
  const _DetailCta({
    required this.event,
    required this.slot,
    required this.onPressed,
  });

  final EventItem event;
  final Slot slot;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: VeloraColors.surface.withValues(alpha: 0.94),
        border: Border(top: BorderSide(color: VeloraColors.border)),
      ),
      child: SafeArea(
        child: ContentWidth(
          maxWidth: 820,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(
              VeloraSpace.gutter,
              VeloraSpace.md,
              VeloraSpace.gutter,
              VeloraSpace.md,
            ),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        event.isFree ? 'Free entry' : event.priceLabel,
                        style: VeloraType.display(21),
                      ),
                      Text(
                        formatDateTime(slot.startsAt),
                        style: VeloraType.caption,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: VeloraSpace.md),
                GoldButton(
                  label: onPressed == null ? 'Sold out' : 'Choose seats',
                  icon: Icons.event_seat_outlined,
                  onPressed: onPressed,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _DetailSkeleton extends StatelessWidget {
  const _DetailSkeleton();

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
        children: const [
          ShimmerBox(height: 232, radius: VeloraRadius.lg),
          SizedBox(height: VeloraSpace.lg),
          ShimmerBox(height: 34, width: 280),
          SizedBox(height: VeloraSpace.md),
          ShimmerBox(height: 16, width: 200),
          SizedBox(height: VeloraSpace.xl),
          ShimmerBox(height: 92, radius: VeloraRadius.lg),
          SizedBox(height: VeloraSpace.md),
          ShimmerBox(height: 92, radius: VeloraRadius.lg),
        ],
      ),
    );
  }
}
