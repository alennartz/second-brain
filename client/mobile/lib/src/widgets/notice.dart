import 'package:flutter/material.dart';

final class MobileNotice extends StatelessWidget {
  const MobileNotice({
    super.key,
    required this.message,
    this.icon,
    this.color,
  }) : assert((icon == null) == (color == null));

  final String message;
  final IconData? icon;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final icon = this.icon;
    final color = this.color;
    return Container(
      padding: EdgeInsets.all(icon == null ? 12 : 14),
      decoration: BoxDecoration(
        color: color?.withAlpha(24) ??
            Theme.of(context).colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(icon == null ? 12 : 14),
      ),
      child: icon == null
          ? Text(message)
          : Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(icon, color: color),
                const SizedBox(width: 10),
                Expanded(child: Text(message)),
              ],
            ),
    );
  }
}
