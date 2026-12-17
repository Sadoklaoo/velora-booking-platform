import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../models.dart';
import '../theme.dart';
import 'common.dart';
import 'event_detail_screen.dart';

/// Event catalogue with search (`GET /api/events?q=...`).
/// Tap an event → detail + slot picker → live seat map.
class EventsScreen extends StatefulWidget {
  const EventsScreen({super.key, required this.api});

  final ApiClient api;

  @override
  State<EventsScreen> createState() => _EventsScreenState();
}

class _EventsScreenState extends State<EventsScreen> {
  final _search = TextEditingController();
  Timer? _debounce;
  late Future<List<EventItem>> _events;

  /// Client-side city filter over the loaded catalogue.
  String? _city;

  @override
  void initState() {
    super.initState();
    _events = widget.api.events();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _reload() {
    setState(() => _events = widget.api.events(query: _search.text));
  }

  void _onSearchChanged(String _) {
    setState(() {}); // refresh the clear-button visibility
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () {
      if (mounted) _reload();
    });
  }

  void _openEvent(EventItem event) {
    HapticFeedback.selectionClick();
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => EventDetailScreen(api: widget.api, event: event),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        titleSpacing: VeloraSpace.gutter,
        title: const VeloraLogo(size: 36),
        actions: [AccountActions(api: widget.api)],
      ),
      body: VeloraBackground(
        child: ContentWidth(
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
                    const Text('TONIGHT & BEYOND', style: VeloraType.eyebrow),
                    const SizedBox(height: VeloraSpace.sm),
                    Text(
                      'Find your seat\nunder the lights.',
                      style: VeloraType.display(34),
                    ),
                    const SizedBox(height: VeloraSpace.sm),
                    const Text(
                      'Pick an event, choose your seat — the map updates '
                      'live as others book.',
                      style: VeloraType.body,
                    ),
                    const SizedBox(height: VeloraSpace.lg),
                    TextField(
                      controller: _search,
                      onChanged: _onSearchChanged,
                      textInputAction: TextInputAction.search,
                      style: const TextStyle(color: VeloraColors.text),
                      decoration: InputDecoration(
                        hintText: 'Search events, venues, cities…',
                        prefixIcon: const Icon(Icons.search),
                        suffixIcon: _search.text.isEmpty
                            ? null
                            : IconButton(
                                icon: const Icon(Icons.clear),
                                tooltip: 'Clear search',
                                onPressed: () {
                                  _search.clear();
                                  _reload();
                                },
                              ),
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: FutureBuilder<List<EventItem>>(
                  future: _events,
                  builder: (context, snap) {
                    if (snap.connectionState != ConnectionState.done) {
                      return const _EventsSkeleton();
                    }
                    if (snap.hasError) {
                      return ErrorRetry(
                        message: errorMessage(snap.error!),
                        onRetry: _reload,
                      );
                    }
                    final all = snap.data ?? const <EventItem>[];
                    if (all.isEmpty) {
                      return EmptyState(
                        icon: Icons.event_busy_outlined,
                        title: 'Nothing on the bill',
                        message: 'No events match your search. Try a different '
                            'name, venue or city.',
                        actionLabel:
                            _search.text.isEmpty ? 'Refresh' : 'Clear search',
                        onAction: () {
                          _search.clear();
                          _reload();
                        },
                      );
                    }
                    final cities = all
                        .map((e) => e.venueCity)
                        .where((c) => c.isNotEmpty)
                        .toSet()
                        .toList()
                      ..sort();
                    final city = cities.contains(_city) ? _city : null;
                    final events = city == null
                        ? all
                        : all.where((e) => e.venueCity == city).toList();
                    final browsing = _search.text.isEmpty && city == null;
                    final featured =
                        browsing && events.length > 1 ? events.first : null;
                    final listed =
                        featured == null ? events : events.skip(1).toList();

                    return RefreshIndicator(
                      color: VeloraColors.accent,
                      backgroundColor: VeloraColors.surface2,
                      onRefresh: () async {
                        _reload();
                        await _events;
                      },
                      child: ListView(
                        padding: const EdgeInsets.fromLTRB(
                          VeloraSpace.gutter,
                          VeloraSpace.md,
                          VeloraSpace.gutter,
                          VeloraSpace.xl,
                        ),
                        children: [
                          if (cities.length > 1) ...[
                            SingleChildScrollView(
                              scrollDirection: Axis.horizontal,
                              child: Row(
                                children: [
                                  ChoiceChip(
                                    label: const Text('All cities'),
                                    selected: city == null,
                                    showCheckmark: false,
                                    onSelected: (_) =>
                                        setState(() => _city = null),
                                  ),
                                  for (final c in cities) ...[
                                    const SizedBox(width: VeloraSpace.sm),
                                    ChoiceChip(
                                      label: Text(c),
                                      selected: city == c,
                                      showCheckmark: false,
                                      onSelected: (_) =>
                                          setState(() => _city = c),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                            const SizedBox(height: VeloraSpace.lg),
                          ],
                          if (featured != null) ...[
                            const Text('FEATURED', style: VeloraType.eyebrow),
                            const SizedBox(height: VeloraSpace.sm + 2),
                            FadeSlideIn(
                              index: 0,
                              child: _FeaturedCard(
                                event: featured,
                                onTap: () => _openEvent(featured),
                              ),
                            ),
                            const SizedBox(height: VeloraSpace.xl),
                            Text(
                              'All events',
                              style: VeloraType.display(24),
                            ),
                            const SizedBox(height: VeloraSpace.md),
                          ],
                          for (var i = 0; i < listed.length; i++)
                            Padding(
                              padding: const EdgeInsets.only(
                                bottom: VeloraSpace.md,
                              ),
                              child: FadeSlideIn(
                                index: i + 1,
                                child: _EventCard(
                                  event: listed[i],
                                  onTap: () => _openEvent(listed[i]),
                                ),
                              ),
                            ),
                        ],
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Large hero treatment for the first event while browsing.
class _FeaturedCard extends StatelessWidget {
  const _FeaturedCard({required this.event, required this.onTap});

  final EventItem event;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        onTap: onTap,
        child: Stack(
          children: [
            Hero(
              tag: 'event-art-${event.id}',
              child: EventArtwork(event: event, height: 248),
            ),
            Positioned(
              left: VeloraSpace.md,
              top: VeloraSpace.md,
              child: DateBadge(date: event.startsAt),
            ),
            Positioned(
              right: VeloraSpace.md,
              top: VeloraSpace.md,
              child: PricePill(event: event, onArtwork: true),
            ),
            Positioned(
              left: VeloraSpace.lg,
              right: VeloraSpace.lg,
              bottom: VeloraSpace.lg,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    event.title,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: VeloraType.display(29),
                  ),
                  const SizedBox(height: VeloraSpace.sm),
                  MetaRow(
                    icon: Icons.place_outlined,
                    text: '${event.venue} · ${formatDateTime(event.startsAt)}',
                    color: VeloraColors.text,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _EventCard extends StatelessWidget {
  const _EventCard({required this.event, required this.onTap});

  final EventItem event;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        onTap: onTap,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Stack(
              children: [
                Hero(
                  tag: 'event-art-${event.id}',
                  child: EventArtwork(
                    event: event,
                    height: 138,
                    borderRadius: 0,
                  ),
                ),
                Positioned(
                  left: VeloraSpace.md,
                  top: VeloraSpace.md,
                  child: DateBadge(date: event.startsAt),
                ),
                Positioned(
                  right: VeloraSpace.md,
                  top: VeloraSpace.md,
                  child: PricePill(event: event, onArtwork: true),
                ),
              ],
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(
                VeloraSpace.lg,
                VeloraSpace.md,
                VeloraSpace.lg,
                VeloraSpace.lg,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Text(
                          event.title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: VeloraType.display(21),
                        ),
                      ),
                      const SizedBox(width: VeloraSpace.sm),
                      const Padding(
                        padding: EdgeInsets.only(top: 4),
                        child: Icon(
                          Icons.arrow_outward,
                          size: 19,
                          color: VeloraColors.accent,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: VeloraSpace.sm),
                  MetaRow(icon: Icons.place_outlined, text: event.venue),
                  const SizedBox(height: VeloraSpace.xs),
                  MetaRow(
                    icon: Icons.schedule_outlined,
                    text: formatDateTime(event.startsAt),
                  ),
                  if (event.description.isNotEmpty) ...[
                    const SizedBox(height: VeloraSpace.sm + 2),
                    Text(
                      event.description,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: VeloraType.body.copyWith(
                        color: VeloraColors.muted,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Skeleton catalogue shown while events load.
class _EventsSkeleton extends StatelessWidget {
  const _EventsSkeleton();

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.fromLTRB(
        VeloraSpace.gutter,
        VeloraSpace.md,
        VeloraSpace.gutter,
        VeloraSpace.xl,
      ),
      children: [
        const ShimmerBox(height: 248, radius: VeloraRadius.lg),
        const SizedBox(height: VeloraSpace.xl),
        for (var i = 0; i < 3; i++) ...[
          const ShimmerBox(height: 138, radius: VeloraRadius.lg),
          const SizedBox(height: VeloraSpace.md),
          const ShimmerBox(height: 22, width: 220),
          const SizedBox(height: VeloraSpace.sm),
          const ShimmerBox(height: 16, width: 160),
          const SizedBox(height: VeloraSpace.lg),
        ],
      ],
    );
  }
}
