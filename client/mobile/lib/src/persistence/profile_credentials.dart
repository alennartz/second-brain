import 'dart:convert';

import 'settings_store.dart';

String profileCredentialsKey(String id) =>
    'second_brain_mobile.profile.$id.access_credentials';

({String clientId, String clientSecret})? normalizeProfileCredentials(
  String? clientId,
  String? clientSecret,
) {
  final cleanId = clientId?.trim();
  final cleanSecret = clientSecret?.trim();
  if (cleanId == null ||
      cleanSecret == null ||
      cleanId.isEmpty ||
      cleanSecret.isEmpty) {
    return null;
  }
  return (clientId: cleanId, clientSecret: cleanSecret);
}

Future<void> saveProfileCredentials(
  SecretStore secretStore,
  String id,
  String? clientId,
  String? clientSecret,
) async {
  final credentials = normalizeProfileCredentials(clientId, clientSecret);
  if (credentials == null) {
    await secretStore.delete(profileCredentialsKey(id));
    return;
  }
  await writeProfileCredentials(secretStore, id, credentials);
}

Future<void> writeProfileCredentials(
  SecretStore secretStore,
  String id,
  ({String clientId, String clientSecret}) credentials,
) {
  return secretStore.write(
    profileCredentialsKey(id),
    jsonEncode({
      'client_id': credentials.clientId,
      'client_secret': credentials.clientSecret,
    }),
  );
}
