import 'package:flutter_test/flutter_test.dart';
import 'package:second_brain_mobile/second_brain_mobile.dart';

void main() {
  test('encodes local timestamps with their signed numeric UTC offset', () {
    final value = DateTime(2026, 3, 4, 5, 6, 7, 8, 901);
    final encoded = encodeTimestamp(value)!;

    expect(
      encoded,
      matches(
          RegExp(r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?[+-]\d\d:\d\d$')),
    );
    expect(
      encoded.substring(0, encoded.length - 6),
      value.toIso8601String(),
    );
    expect(DateTime.parse(encoded).isAtSameMomentAs(value), isTrue);
    expect(
      decodeTimestamp(encoded)!.isAtSameMomentAs(value),
      isTrue,
    );
  });

  test('encodes UTC timestamps without changing their instant', () {
    final value = DateTime.utc(2026, 3, 4, 5, 6, 7);

    expect(encodeTimestamp(value), '2026-03-04T05:06:07.000Z');
    expect(decodeTimestamp(encodeTimestamp(value)), value);
  });
}
