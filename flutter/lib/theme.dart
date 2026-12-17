import 'package:flutter/material.dart';

/// Velora design system — mirrors the Angular frontend
/// (frontend/src/styles.css): near-black background with a warm ambient
/// glow, warm ivory text, one champagne-gold accent, serif display type
/// (Fraunces on web; Georgia/serif fallback here so nothing is fetched
/// over the network) paired with a clean sans for body text.
abstract final class VeloraColors {
  static const bg = Color(0xFF0A0A0E);
  static const bgRaised = Color(0xFF101017);
  static const surface = Color(0xFF14141C);
  static const surface2 = Color(0xFF1A1A24);
  static const surface3 = Color(0xFF21212E);
  static const text = Color(0xFFF5F1E8);
  static const text2 = Color(0xFFC9C4B8);
  static const muted = Color(0xFF8F8B80);
  static const accent = Color(0xFFC9A45C); // champagne gold
  static const accentBright = Color(0xFFE2C07F);
  static const accentDeep = Color(0xFF9A7A3E);
  static const accentInk = Color(0xFF1A1407);
  static const success = Color(0xFF7FB069);
  static const danger = Color(0xFFE07A6A);

  /// Held / pending-payment seats: muted amber, distinct from both the
  /// gold "selected" fill and the grey "booked" fill.
  static const held = Color(0xFF8A6D3B);
  static const bookedText = Color(0xFF55524A);

  static Color get border => text.withValues(alpha: 0.09);
  static Color get borderStrong => text.withValues(alpha: 0.18);
  static Color get accentSoft => accent.withValues(alpha: 0.12);

  /// The one gradient used for primary actions and artwork highlights.
  static const goldGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [accentBright, accent, accentDeep],
  );
}

/// Spacing scale (4pt grid).
abstract final class VeloraSpace {
  static const xs = 4.0;
  static const sm = 8.0;
  static const md = 16.0;
  static const lg = 24.0;
  static const xl = 32.0;
  static const xxl = 48.0;

  /// Horizontal page gutter.
  static const gutter = 20.0;
}

/// Corner-radius scale, matching the web `--radius*` tokens.
abstract final class VeloraRadius {
  static const sm = 10.0;
  static const md = 16.0;
  static const lg = 22.0;
  static const xl = 28.0;
  static const pill = 999.0;
}

/// Typography. Display = serif (Fraunces on web), body = system sans.
abstract final class VeloraType {
  static const displayFamily = 'Georgia';
  static const displayFallback = <String>[
    'Fraunces',
    'Playfair Display',
    'Noto Serif',
    'serif',
  ];

  static TextStyle display(double size, {Color color = VeloraColors.text}) =>
      TextStyle(
        fontFamily: displayFamily,
        fontFamilyFallback: displayFallback,
        fontSize: size,
        height: 1.12,
        fontWeight: FontWeight.w600,
        color: color,
      );

  static const eyebrow = TextStyle(
    color: VeloraColors.accent,
    fontSize: 11,
    fontWeight: FontWeight.w700,
    letterSpacing: 3.2,
  );

  static const title = TextStyle(
    color: VeloraColors.text,
    fontSize: 17,
    fontWeight: FontWeight.w700,
    height: 1.25,
  );

  static const body = TextStyle(
    color: VeloraColors.text2,
    fontSize: 14.5,
    height: 1.5,
  );

  static const caption = TextStyle(
    color: VeloraColors.muted,
    fontSize: 12.5,
    height: 1.4,
  );
}

ThemeData veloraTheme() {
  const scheme = ColorScheme.dark(
    primary: VeloraColors.accent,
    onPrimary: VeloraColors.accentInk,
    secondary: VeloraColors.accentBright,
    onSecondary: VeloraColors.accentInk,
    surface: VeloraColors.surface,
    onSurface: VeloraColors.text,
    error: VeloraColors.danger,
  );
  // Roboto as the base sans (system fallback where unavailable);
  // serif display styles override the family explicitly.
  final base = ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    fontFamily: 'Roboto',
  );
  return base.copyWith(
    scaffoldBackgroundColor: VeloraColors.bg,
    canvasColor: VeloraColors.bg,
    splashFactory: InkSparkle.splashFactory,
    textTheme: base.textTheme.apply(
      bodyColor: VeloraColors.text,
      displayColor: VeloraColors.text,
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: Colors.transparent,
      foregroundColor: VeloraColors.text,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(
        // Explicit family so app-bar text (incl. the logo tagline,
        // which inherits this style) doesn't fall back unpredictably.
        fontFamily: 'Roboto',
        color: VeloraColors.text,
        fontSize: 17,
        fontWeight: FontWeight.w700,
        letterSpacing: 0.2,
      ),
      iconTheme: IconThemeData(color: VeloraColors.text2),
    ),
    cardTheme: CardThemeData(
      color: VeloraColors.surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(VeloraRadius.lg),
        side: BorderSide(color: VeloraColors.border),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: VeloraColors.accent,
        foregroundColor: VeloraColors.accentInk,
        disabledBackgroundColor: VeloraColors.surface3,
        disabledForegroundColor: VeloraColors.muted,
        minimumSize: const Size(0, 52),
        textStyle: const TextStyle(
          fontFamily: 'Roboto',
          fontSize: 15,
          fontWeight: FontWeight.w700,
          letterSpacing: 0.2,
        ),
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(VeloraRadius.pill),
        ),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: VeloraColors.text,
        side: BorderSide(color: VeloraColors.borderStrong),
        minimumSize: const Size(0, 52),
        textStyle: const TextStyle(
          fontFamily: 'Roboto',
          fontSize: 15,
          fontWeight: FontWeight.w600,
        ),
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(VeloraRadius.pill),
        ),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: VeloraColors.accentBright,
        textStyle: const TextStyle(
          fontFamily: 'Roboto',
          fontSize: 14.5,
          fontWeight: FontWeight.w600,
        ),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(VeloraRadius.pill),
        ),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: VeloraColors.surface2.withValues(alpha: 0.85),
      labelStyle: const TextStyle(color: VeloraColors.muted),
      hintStyle: const TextStyle(color: VeloraColors.muted),
      prefixIconColor: VeloraColors.muted,
      suffixIconColor: VeloraColors.muted,
      contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(VeloraRadius.md),
        borderSide: BorderSide(color: VeloraColors.border),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(VeloraRadius.md),
        borderSide: BorderSide(color: VeloraColors.border),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(VeloraRadius.md),
        borderSide: const BorderSide(color: VeloraColors.accent, width: 1.4),
      ),
      errorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(VeloraRadius.md),
        borderSide: BorderSide(
          color: VeloraColors.danger.withValues(alpha: 0.7),
        ),
      ),
      focusedErrorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(VeloraRadius.md),
        borderSide: const BorderSide(color: VeloraColors.danger, width: 1.4),
      ),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: VeloraColors.surface2,
      selectedColor: VeloraColors.accent,
      disabledColor: VeloraColors.surface2,
      checkmarkColor: VeloraColors.accentInk,
      labelStyle: const TextStyle(
        color: VeloraColors.text2,
        fontWeight: FontWeight.w600,
        fontSize: 13,
      ),
      secondaryLabelStyle: const TextStyle(
        color: VeloraColors.accentInk,
        fontWeight: FontWeight.w700,
        fontSize: 13,
      ),
      side: BorderSide(color: VeloraColors.border),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(VeloraRadius.pill),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
    ),
    snackBarTheme: SnackBarThemeData(
      backgroundColor: VeloraColors.surface3,
      contentTextStyle: const TextStyle(color: VeloraColors.text, fontSize: 14),
      behavior: SnackBarBehavior.floating,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(VeloraRadius.md),
        side: BorderSide(color: VeloraColors.borderStrong),
      ),
      insetPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: VeloraColors.surface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(VeloraRadius.xl),
        side: BorderSide(color: VeloraColors.border),
      ),
      titleTextStyle: VeloraType.display(22),
      contentTextStyle: VeloraType.body,
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: VeloraColors.surface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      showDragHandle: true,
      dragHandleColor: VeloraColors.surface3,
    ),
    popupMenuTheme: PopupMenuThemeData(
      color: VeloraColors.surface2,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(VeloraRadius.md),
        side: BorderSide(color: VeloraColors.border),
      ),
      textStyle: const TextStyle(color: VeloraColors.text, fontSize: 14.5),
    ),
    dividerTheme: DividerThemeData(color: VeloraColors.border, thickness: 1),
    iconTheme: const IconThemeData(color: VeloraColors.text2),
    progressIndicatorTheme: const ProgressIndicatorThemeData(
      color: VeloraColors.accent,
      linearTrackColor: VeloraColors.surface3,
    ),
    pageTransitionsTheme: const PageTransitionsTheme(
      builders: {
        TargetPlatform.android: FadeUpwardsPageTransitionsBuilder(),
        TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
        TargetPlatform.macOS: CupertinoPageTransitionsBuilder(),
        TargetPlatform.windows: FadeUpwardsPageTransitionsBuilder(),
        TargetPlatform.linux: FadeUpwardsPageTransitionsBuilder(),
        TargetPlatform.fuchsia: FadeUpwardsPageTransitionsBuilder(),
      },
    ),
  );
}
