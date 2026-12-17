import 'package:flutter/material.dart';

import 'api.dart';
import 'screens/events_screen.dart';
import 'theme.dart';

/// Velora — Flutter client for the Real-time Booking Platform.
///
/// Flow: events (search) → event detail / slot picker → live seat map
/// (Socket.IO `seat:updated`) → book (simulated hold with countdown,
/// Stripe Checkout, or instant confirm for free events) → my bookings.
///
/// API base defaults to http://localhost:3000; override with
/// `--dart-define=API_BASE=...` (see README / api.dart).
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final api = ApiClient();
  await api.restoreSession();
  runApp(BookingApp(api: api));
}

class BookingApp extends StatelessWidget {
  const BookingApp({super.key, required this.api});

  final ApiClient api;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Velora — Real-time Booking',
      debugShowCheckedModeBanner: false,
      theme: veloraTheme(),
      home: EventsScreen(api: api),
    );
  }
}
