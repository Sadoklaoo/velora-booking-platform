# Flutter client (skeleton)

Minimal client for the same REST API: browse events + login.
Not built in CI (no Flutter SDK in the dev VM) — run locally with:

```bash
cd flutter
flutter create .   # generates android/ios/web platform folders
flutter pub get
flutter run        # API expected at http://localhost:3000 (see lib/main.dart)
```

Roadmap: seat map with socket_io_client live updates, my bookings, booking flow.
