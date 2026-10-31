/// Encodes the recording time with its local UTC offset.
String formatCaptureTime(DateTime value) {
  final local = value.toLocal();
  final offset = local.timeZoneOffset;
  final sign = offset.isNegative ? '-' : '+';
  final minutes = offset.inMinutes.abs();
  final hoursText = (minutes ~/ 60).toString().padLeft(2, '0');
  final minutesText = (minutes % 60).toString().padLeft(2, '0');
  return '${local.toIso8601String()}$sign$hoursText:$minutesText';
}
