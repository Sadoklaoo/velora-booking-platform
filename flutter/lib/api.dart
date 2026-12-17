import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'models.dart';

/// API base URL. Override at run/build time, e.g.
/// `flutter run --dart-define=API_BASE=http://10.0.2.2:3000`
/// (Android emulator) or your PC's LAN IP for a physical device.
/// The Socket.IO connection uses the same base.
const String apiBase = String.fromEnvironment(
  'API_BASE',
  defaultValue: 'http://localhost:3000',
);

/// An API failure with the backend's `{error: ...}` message preserved.
class ApiException implements Exception {
  const ApiException(this.statusCode, this.message, {this.code});

  final int statusCode;
  final String message;

  /// Machine-readable `error` value when it differs from a human message,
  /// e.g. `token_expired`, `refresh_token_expired`.
  final String? code;

  bool get isSeatTaken => statusCode == 409;

  /// Confirming an overdue simulated hold: 410 `{code: "hold_expired"}`.
  bool get isHoldExpired => statusCode == 410 || code == 'hold_expired';

  /// Hold no longer exists as a hold (expired, or cancelled under us).
  bool get isHoldGone => isHoldExpired || code == 'reservation_cancelled';

  @override
  String toString() => message;
}

/// REST client + session holder for the Velora backend.
///
/// Auth contract (backend/src/auth.ts + app.ts):
/// * `POST /api/auth/login|register` → `{token, accessToken, refreshToken, user}`
///   (access token lives 15 minutes, `token` is a legacy alias).
/// * Authenticated calls send `Authorization: Bearer <accessToken>`.
/// * An expired access token yields `401 {error: "token_expired"}` — we then
///   `POST /api/auth/refresh {refreshToken}` ONCE (rotation: the response is
///   a fresh pair, the old refresh token is revoked), store the rotated
///   pair and retry the original request once.
/// * `POST /api/auth/logout {refreshToken}` revokes the token family.
///
/// Tokens + user are persisted with shared_preferences so the session
/// survives app restarts. (For a production app, move the refresh token to
/// flutter_secure_storage; shared_preferences is plain on-device storage.)
class ApiClient {
  ApiClient({http.Client? httpClient}) : _http = httpClient ?? http.Client();

  final http.Client _http;

  static const _kAccess = 'velora_access_token';
  static const _kRefresh = 'velora_refresh_token';
  static const _kUser = 'velora_user';

  String? _accessToken;
  String? _refreshToken;

  /// Logged-in user, or null. UI listens to this for login state.
  final ValueNotifier<User?> user = ValueNotifier<User?>(null);

  bool get isLoggedIn => user.value != null && _accessToken != null;

  /// Single in-flight refresh shared by concurrent 401s (no stampede —
  /// rotating twice with the same token would look like token reuse).
  Future<bool>? _refreshInFlight;

  // ---- session persistence ---------------------------------------------

  /// Restore a persisted session at startup (no network call; an expired
  /// access token is refreshed lazily on the first authenticated call).
  Future<void> restoreSession() async {
    final prefs = await SharedPreferences.getInstance();
    _accessToken = prefs.getString(_kAccess);
    _refreshToken = prefs.getString(_kRefresh);
    final rawUser = prefs.getString(_kUser);
    if (_accessToken != null && rawUser != null) {
      try {
        user.value = User.fromJson(
          (jsonDecode(rawUser) as Map).cast<String, dynamic>(),
        );
      } catch (_) {
        await _clearSession();
      }
    }
  }

  Future<void> _storeSession(Map<String, dynamic> j) async {
    _accessToken = (j['accessToken'] ?? j['token'])?.toString();
    _refreshToken = j['refreshToken']?.toString();
    final u = j['user'] is Map
        ? User.fromJson((j['user'] as Map).cast<String, dynamic>())
        : user.value;
    user.value = u;
    final prefs = await SharedPreferences.getInstance();
    if (_accessToken != null) await prefs.setString(_kAccess, _accessToken!);
    if (_refreshToken != null) {
      await prefs.setString(_kRefresh, _refreshToken!);
    }
    if (u != null) await prefs.setString(_kUser, jsonEncode(u.toJson()));
  }

  Future<void> _clearSession() async {
    _accessToken = null;
    _refreshToken = null;
    user.value = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_kAccess);
    await prefs.remove(_kRefresh);
    await prefs.remove(_kUser);
  }

  // ---- low-level request plumbing ---------------------------------------

  Uri _uri(String path, [Map<String, String>? query]) =>
      Uri.parse('$apiBase$path').replace(queryParameters: query);

  Map<String, String> _headers({required bool auth, bool json = false}) => {
        if (json) 'content-type': 'application/json',
        if (auth && _accessToken != null)
          'authorization': 'Bearer $_accessToken',
      };

  Future<http.Response> _raw(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, String>? query,
    bool auth = true,
  }) {
    final uri = _uri(path, query);
    final headers = _headers(auth: auth, json: body != null);
    final encoded = body == null ? null : jsonEncode(body);
    return switch (method) {
      'POST' => _http.post(uri, headers: headers, body: encoded),
      'DELETE' => _http.delete(uri, headers: headers),
      _ => _http.get(uri, headers: headers),
    };
  }

  static bool _isTokenExpired(http.Response res) {
    if (res.statusCode != 401) return false;
    try {
      return (jsonDecode(res.body) as Map)['error'] == 'token_expired';
    } catch (_) {
      return false;
    }
  }

  /// Run an authenticated request; on `401 token_expired`, refresh once
  /// and retry once. A second 401 (or failed refresh) surfaces to caller.
  Future<http.Response> _authed(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, String>? query,
  }) async {
    var res = await _raw(method, path, body: body, query: query);
    if (_isTokenExpired(res) && _refreshToken != null) {
      if (await _refreshSession()) {
        res = await _raw(method, path, body: body, query: query);
      }
    }
    return res;
  }

  Future<bool> _refreshSession() {
    return _refreshInFlight ??= () async {
      try {
        final refreshToken = _refreshToken;
        if (refreshToken == null) return false;
        final res = await _raw(
          'POST',
          '/api/auth/refresh',
          body: {'refreshToken': refreshToken},
          auth: false,
        );
        if (res.statusCode != 200) {
          await _clearSession();
          return false;
        }
        await _storeSession(
          (jsonDecode(res.body) as Map).cast<String, dynamic>(),
        );
        return true;
      } catch (_) {
        await _clearSession();
        return false;
      } finally {
        _refreshInFlight = null;
      }
    }();
  }

  Map<String, dynamic> _decode(http.Response res, {Set<int> ok = const {200}}) {
    Map<String, dynamic> json = const {};
    if (res.body.isNotEmpty) {
      try {
        final decoded = jsonDecode(res.body);
        if (decoded is Map) json = decoded.cast<String, dynamic>();
      } catch (_) {
        // Non-JSON body — fall through to the status-based error below.
      }
    }
    if (!ok.contains(res.statusCode)) {
      final error = json['error']?.toString();
      final message = json['message']?.toString() ??
          (error != null && !error.contains('_')
              ? error
              : 'Request failed (${res.statusCode})');
      throw ApiException(
        res.statusCode,
        message,
        code: json['code']?.toString() ?? error,
      );
    }
    return json;
  }

  // ---- auth ---------------------------------------------------------------

  Future<User> login(String email, String password) async {
    final res = await _raw(
      'POST',
      '/api/auth/login',
      body: {'email': email.trim(), 'password': password},
      auth: false,
    );
    await _storeSession(_decode(res));
    return user.value!;
  }

  Future<User> register(String name, String email, String password) async {
    final res = await _raw(
      'POST',
      '/api/auth/register',
      body: {'name': name.trim(), 'email': email.trim(), 'password': password},
      auth: false,
    );
    await _storeSession(_decode(res, ok: const {200, 201}));
    return user.value!;
  }

  Future<void> logout() async {
    final refreshToken = _refreshToken;
    try {
      if (refreshToken != null) {
        await _raw(
          'POST',
          '/api/auth/logout',
          body: {'refreshToken': refreshToken},
          auth: false,
        );
      }
    } catch (_) {
      // Server unreachable — still clear the local session.
    }
    await _clearSession();
  }

  // ---- catalogue ------------------------------------------------------------

  /// `GET /api/events?q=&page=&limit=` → `{events, pagination}`.
  Future<List<EventItem>> events({String query = ''}) async {
    final res = await _raw(
      'GET',
      '/api/events',
      auth: false,
      query: {'limit': '50', if (query.trim().isNotEmpty) 'q': query.trim()},
    );
    final list = (_decode(res)['events'] as List? ?? const []);
    return list
        .whereType<Map>()
        .map((e) => EventItem.fromJson(e.cast<String, dynamic>()))
        .toList();
  }

  /// `GET /api/events/:id` → `{event, slots}` (slots carry seat counts).
  Future<(EventItem, List<Slot>)> eventDetail(String eventId) async {
    final res = await _raw('GET', '/api/events/$eventId', auth: false);
    final json = _decode(res);
    final event = EventItem.fromJson(
      (json['event'] as Map).cast<String, dynamic>(),
    );
    final slots = (json['slots'] as List? ?? const [])
        .whereType<Map>()
        .map((s) => Slot.fromJson(s.cast<String, dynamic>()))
        .toList();
    return (event, slots);
  }

  /// `GET /api/slots/:id/seats` → `{seats: [{id, slot_id, label, status}]}`.
  Future<List<Seat>> seats(String slotId) async {
    final res = await _raw('GET', '/api/slots/$slotId/seats', auth: false);
    return (_decode(res)['seats'] as List? ?? const [])
        .whereType<Map>()
        .map((s) => Seat.fromJson(s.cast<String, dynamic>()))
        .toList();
  }

  // ---- reservations ---------------------------------------------------------

  /// `POST /api/reservations {seatId}` → 201 `{reservation, seat, payment}`.
  /// Paid + simulated → `pending_payment` hold with `expires_at` /
  /// `holdTtlSeconds`; Stripe → `payment.checkoutUrl`; free → `confirmed`.
  /// Losing the race for a seat → 409.
  Future<BookingResult> book(String seatId) async {
    final res = await _authed(
      'POST',
      '/api/reservations',
      body: {'seatId': seatId},
    );
    return BookingResult.fromJson(_decode(res, ok: const {200, 201}));
  }

  /// `POST /api/reservations/:id/confirm` — confirm a simulated hold.
  /// 410/409 when the hold has already expired.
  Future<BookingResult> confirmReservation(String reservationId) async {
    final res = await _authed(
      'POST',
      '/api/reservations/$reservationId/confirm',
      body: const {},
    );
    return BookingResult.fromJson(_decode(res, ok: const {200, 201}));
  }

  /// `DELETE /api/reservations/:id` — cancel a booking or release a hold;
  /// the seat goes back on sale (and a `seat:updated` is broadcast).
  Future<void> cancelReservation(String reservationId) async {
    final res = await _authed('DELETE', '/api/reservations/$reservationId');
    _decode(res);
  }

  /// `GET /api/reservations/me` → `{reservations: [...]}` (joined fields:
  /// seat_label, event_title, venue_name, starts_at, expires_at).
  Future<List<Reservation>> myBookings() async {
    final res = await _authed('GET', '/api/reservations/me');
    return (_decode(res)['reservations'] as List? ?? const [])
        .whereType<Map>()
        .map((r) => Reservation.fromJson(r.cast<String, dynamic>()))
        .toList();
  }
}

/// Friendly message for anything thrown by [ApiClient] / http.
String errorMessage(Object e) {
  if (e is ApiException) return e.message;
  final s = e.toString();
  if (s.contains('SocketException') || s.contains('ClientException')) {
    return 'Could not reach the API at $apiBase — is the backend running?';
  }
  return s;
}
