import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

/// Point at the deployed API in production.
/// Android emulator: use http://10.0.2.2:3000 instead of localhost.
const apiBase = 'http://localhost:3000';

void main() => runApp(const BookingApp());

class BookingApp extends StatelessWidget {
  const BookingApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Real-time Booking',
        theme: ThemeData(colorSchemeSeed: Colors.indigo, useMaterial3: true),
        home: const EventsScreen(),
      );
}

class EventItem {
  EventItem(this.title, this.venue, this.startsAt, this.priceCents);
  final String title, venue, startsAt;
  final int priceCents;
  factory EventItem.fromJson(Map<String, dynamic> j) => EventItem(
        j['title'] as String,
        '${j['venue_name']}, ${j['venue_city']}',
        j['starts_at'] as String,
        (j['price_cents'] as num).toInt(),
      );
}

class EventsScreen extends StatefulWidget {
  const EventsScreen({super.key});
  @override
  State<EventsScreen> createState() => _EventsScreenState();
}

class _EventsScreenState extends State<EventsScreen> {
  late Future<List<EventItem>> _events;

  Future<List<EventItem>> _load() async {
    final res = await http.get(Uri.parse('$apiBase/api/events'));
    if (res.statusCode != 200) throw Exception('API ${res.statusCode}');
    final list = (jsonDecode(res.body)['events'] as List).cast<Map<String, dynamic>>();
    return list.map(EventItem.fromJson).toList();
  }

  @override
  void initState() {
    super.initState();
    _events = _load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          title: const Text('Upcoming events'),
          actions: [
            IconButton(
              icon: const Icon(Icons.login),
              onPressed: () => Navigator.push(
                  context, MaterialPageRoute(builder: (_) => const LoginScreen())),
            ),
          ],
        ),
        body: FutureBuilder<List<EventItem>>(
          future: _events,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) {
              return const Center(child: CircularProgressIndicator());
            }
            if (snap.hasError) return Center(child: Text('Could not load events: ${snap.error}'));
            final events = snap.data!;
            return ListView.builder(
              itemCount: events.length,
              itemBuilder: (_, i) => ListTile(
                title: Text(events[i].title),
                subtitle: Text('${events[i].venue}\n${events[i].startsAt}'),
                isThreeLine: true,
                trailing: Text(events[i].priceCents == 0
                    ? 'Free'
                    : '€${(events[i].priceCents / 100).toStringAsFixed(2)}'),
              ),
            );
          },
        ),
      );
}

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _email = TextEditingController(text: 'demo@example.com');
  final _password = TextEditingController();
  String? _message;

  Future<void> _login() async {
    final res = await http.post(
      Uri.parse('$apiBase/api/auth/login'),
      headers: {'content-type': 'application/json'},
      body: jsonEncode({'email': _email.text, 'password': _password.text}),
    );
    setState(() => _message = res.statusCode == 200
        ? 'Logged in as ${jsonDecode(res.body)['user']['name']}'
        : 'Login failed (${res.statusCode})');
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Log in')),
        body: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(children: [
            TextField(controller: _email, decoration: const InputDecoration(labelText: 'Email')),
            TextField(
                controller: _password,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Password')),
            const SizedBox(height: 16),
            FilledButton(onPressed: _login, child: const Text('Log in')),
            if (_message != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_message!)),
          ]),
        ),
      );
}
