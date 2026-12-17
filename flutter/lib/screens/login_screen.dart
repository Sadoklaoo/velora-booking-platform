import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../theme.dart';
import 'common.dart';

/// Log in / create account. On success the session (access + refresh
/// token) is stored by [ApiClient] and this screen pops with `true`.
class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.api});

  final ApiClient api;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _name = TextEditingController();
  final _email = TextEditingController(text: 'demo@example.com');
  final _password = TextEditingController();
  bool _registerMode = false;
  bool _busy = false;
  bool _showPassword = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final user = _registerMode
          ? await widget.api.register(_name.text, _email.text, _password.text)
          : await widget.api.login(_email.text, _password.text);
      if (!mounted) return;
      HapticFeedback.lightImpact();
      showSnack(
        context,
        'Welcome, ${user.name.isEmpty ? user.email : user.name}',
      );
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = errorMessage(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _fillDemo() {
    HapticFeedback.selectionClick();
    setState(() {
      _registerMode = false;
      _email.text = 'demo@example.com';
      _password.text = 'Demo123!';
      _error = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(_registerMode ? 'Create account' : 'Log in'),
      ),
      body: VeloraBackground(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(
              VeloraSpace.gutter,
              VeloraSpace.md,
              VeloraSpace.gutter,
              VeloraSpace.xl,
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: FadeSlideIn(
                index: 0,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Center(child: VeloraLogo(size: 46)),
                    const SizedBox(height: VeloraSpace.lg),
                    Text(
                      _registerMode
                          ? 'Join Velora'
                          : 'Welcome back to\nthe front row.',
                      textAlign: TextAlign.center,
                      style: VeloraType.display(31),
                    ),
                    const SizedBox(height: VeloraSpace.sm),
                    Text(
                      _registerMode
                          ? 'Create an account to hold and book seats.'
                          : 'Log in to hold seats, check out and see '
                              'your tickets.',
                      textAlign: TextAlign.center,
                      style: VeloraType.body,
                    ),
                    const SizedBox(height: VeloraSpace.xl),
                    Container(
                      padding: const EdgeInsets.all(VeloraSpace.lg),
                      decoration: BoxDecoration(
                        color: VeloraColors.surface.withValues(alpha: 0.92),
                        borderRadius: BorderRadius.circular(VeloraRadius.xl),
                        border: Border.all(color: VeloraColors.border),
                        boxShadow: const [
                          BoxShadow(
                            color: Color(0x73000000),
                            blurRadius: 44,
                            offset: Offset(0, 22),
                            spreadRadius: -12,
                          ),
                        ],
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _ModeToggle(
                            registerMode: _registerMode,
                            onChanged: _busy
                                ? null
                                : (register) => setState(() {
                                      _registerMode = register;
                                      _error = null;
                                    }),
                          ),
                          const SizedBox(height: VeloraSpace.lg),
                          AnimatedSize(
                            duration: const Duration(milliseconds: 260),
                            curve: Curves.easeOutCubic,
                            alignment: Alignment.topCenter,
                            child: _registerMode
                                ? Padding(
                                    padding: const EdgeInsets.only(
                                      bottom: VeloraSpace.md,
                                    ),
                                    child: TextField(
                                      controller: _name,
                                      textInputAction: TextInputAction.next,
                                      autofillHints: const [
                                        AutofillHints.name,
                                      ],
                                      style: const TextStyle(
                                        color: VeloraColors.text,
                                      ),
                                      decoration: const InputDecoration(
                                        labelText: 'Name',
                                        prefixIcon: Icon(
                                          Icons.person_outline,
                                        ),
                                      ),
                                    ),
                                  )
                                : const SizedBox.shrink(),
                          ),
                          TextField(
                            controller: _email,
                            keyboardType: TextInputType.emailAddress,
                            textInputAction: TextInputAction.next,
                            autofillHints: const [AutofillHints.email],
                            style: const TextStyle(color: VeloraColors.text),
                            decoration: const InputDecoration(
                              labelText: 'Email',
                              prefixIcon: Icon(Icons.mail_outline),
                            ),
                          ),
                          const SizedBox(height: VeloraSpace.md),
                          TextField(
                            controller: _password,
                            obscureText: !_showPassword,
                            textInputAction: TextInputAction.done,
                            autofillHints: const [AutofillHints.password],
                            onSubmitted: (_) => _submit(),
                            style: const TextStyle(color: VeloraColors.text),
                            decoration: InputDecoration(
                              labelText: 'Password',
                              prefixIcon: const Icon(Icons.lock_outline),
                              helperText: _registerMode
                                  ? 'At least 8 characters'
                                  : null,
                              suffixIcon: IconButton(
                                tooltip: _showPassword
                                    ? 'Hide password'
                                    : 'Show password',
                                icon: Icon(
                                  _showPassword
                                      ? Icons.visibility_off_outlined
                                      : Icons.visibility_outlined,
                                ),
                                onPressed: () => setState(
                                  () => _showPassword = !_showPassword,
                                ),
                              ),
                            ),
                          ),
                          AnimatedSwitcher(
                            duration: const Duration(milliseconds: 220),
                            child: _error == null
                                ? const SizedBox.shrink()
                                : Container(
                                    key: ValueKey(_error),
                                    margin: const EdgeInsets.only(
                                      top: VeloraSpace.md,
                                    ),
                                    padding: const EdgeInsets.all(
                                      VeloraSpace.md,
                                    ),
                                    decoration: BoxDecoration(
                                      color: VeloraColors.danger.withValues(
                                        alpha: 0.1,
                                      ),
                                      borderRadius: BorderRadius.circular(
                                        VeloraRadius.md,
                                      ),
                                      border: Border.all(
                                        color: VeloraColors.danger.withValues(
                                          alpha: 0.4,
                                        ),
                                      ),
                                    ),
                                    child: Row(
                                      children: [
                                        const Icon(
                                          Icons.error_outline,
                                          size: 19,
                                          color: VeloraColors.danger,
                                        ),
                                        const SizedBox(width: VeloraSpace.sm),
                                        Expanded(
                                          child: Text(
                                            _error!,
                                            style: const TextStyle(
                                              color: VeloraColors.danger,
                                              fontSize: 13.5,
                                              height: 1.4,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                          ),
                          const SizedBox(height: VeloraSpace.lg),
                          GoldButton(
                            label: _registerMode ? 'Create account' : 'Log in',
                            icon: _registerMode
                                ? Icons.person_add_outlined
                                : Icons.login,
                            busy: _busy,
                            expand: true,
                            onPressed: _submit,
                          ),
                          if (!_registerMode) ...[
                            const SizedBox(height: VeloraSpace.md),
                            OutlinedButton.icon(
                              onPressed: _busy ? null : _fillDemo,
                              icon: const Icon(
                                Icons.bolt_outlined,
                                size: 18,
                                color: VeloraColors.accentBright,
                              ),
                              label: const Text('Use the demo account'),
                            ),
                            const SizedBox(height: VeloraSpace.sm),
                            const Text(
                              'demo@example.com · Demo123!',
                              textAlign: TextAlign.center,
                              style: VeloraType.caption,
                            ),
                          ],
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Segmented Log in / Create account toggle.
class _ModeToggle extends StatelessWidget {
  const _ModeToggle({required this.registerMode, required this.onChanged});

  final bool registerMode;
  final ValueChanged<bool>? onChanged;

  @override
  Widget build(BuildContext context) {
    Widget segment(String label, bool register) {
      final selected = registerMode == register;
      return Expanded(
        child: GestureDetector(
          onTap: onChanged == null ? null : () => onChanged!(register),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 240),
            curve: Curves.easeOutCubic,
            padding: const EdgeInsets.symmetric(vertical: 11),
            decoration: BoxDecoration(
              gradient: selected ? VeloraColors.goldGradient : null,
              borderRadius: BorderRadius.circular(VeloraRadius.pill),
            ),
            child: Text(
              label,
              textAlign: TextAlign.center,
              style: TextStyle(
                color: selected ? VeloraColors.accentInk : VeloraColors.muted,
                fontSize: 14,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: VeloraColors.surface2,
        borderRadius: BorderRadius.circular(VeloraRadius.pill),
        border: Border.all(color: VeloraColors.border),
      ),
      child: Row(
        children: [segment('Log in', false), segment('Create account', true)],
      ),
    );
  }
}
