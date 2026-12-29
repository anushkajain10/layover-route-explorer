import 'dart:io';
import '../lib/src/core.dart';

void main() {
  final core = LayoverCore(Directory('data'));
  if (core.stations.length != 262) throw StateError('Station count');
  for (final pair in [
    ['samaypur-badli', 'millennium-city-centre'],
    ['noida-sector-51', 'central-secretariat'],
    ['sikanderpur-rapid-metro', 'new-delhi'],
  ]) {
    if (core.metroRoute(pair[0], pair[1])['status'] != 'planned') {
      throw StateError('No route for $pair');
    }
  }
  final plan = core.plan({
    'stationId': 'central-secretariat', 'date': '2026-12-24',
    'startTime': '10:00', 'availableMinutes': 240, 'interests': ['history'],
  });
  if (plan['status'] != 'planned' || plan['totalMinutes'] > 240) {
    throw StateError('Invalid itinerary');
  }
  final trip = core.plan({
    'stationId': 'samaypur-badli', 'destinationStationId': 'central-secretariat',
    'date': '2026-12-24', 'startTime': '10:00', 'availableMinutes': 360,
    'interests': ['history'],
  });
  if (trip['metroLeg']['from'] != 'samaypur-badli' ||
      trip['metroLeg']['to'] != 'central-secretariat' ||
      trip['metroLeg']['estimatedMinutes'] <= 0 ||
      trip['returnMetroLeg']['to'] != 'samaypur-badli' ||
      trip['returnMetroLeg']['estimatedMinutes'] <= 0 ||
      trip['destination']['id'] != 'central-secretariat' ||
      (trip['status'] == 'planned' && (trip['returnMetroLeg']['to'] != 'samaypur-badli' || trip['finishAt'] == null))) {
    throw StateError('Invalid destination route');
  }
  try {
    core.plan({'stationId': 'samaypur-badli', 'destinationStationId': 'invalid'});
    throw StateError('Invalid destination accepted');
  } on InputError { /* Expected. */ }
  final corridor = core.metroRoute('samaypur-badli', 'millennium-city-centre');
  final suggestions = (corridor['explorePlaces'] as List).cast<Json>();
  if (!suggestions.any((s) => s['position'] == 'intermediate' && s['place']['id'] == 'metro-museum')) {
    throw StateError('Missing intermediate station suggestion');
  }
  for (final suggestion in suggestions) {
    if (!(corridor['stationIds'] as List).contains(suggestion['station']['id'])) {
      throw StateError('Suggestion station is outside route');
    }
  }
  final picnic = core.plan({
    'stationId': 'jor-bagh', 'destinationStationId': 'jor-bagh',
    'date': '2026-12-24', 'startTime': '10:00', 'availableMinutes': 480,
    'interests': ['picnic'], 'placeIds': ['lodhi-garden', 'safdarjung-tomb'],
  });
  if (picnic['status'] != 'planned' || (picnic['stops'] as List).length != 2 ||
      picnic['finishAt'] == null || picnic['segments'] == null) {
    throw StateError('Selected picnic stops were not planned.');
  }
  final over = core.plan({
    'stationId': 'jor-bagh', 'date': '2026-12-24', 'startTime': '10:00',
    'availableMinutes': 30, 'placeIds': ['lodhi-garden'],
  });
  if (over['status'] != 'over_budget' || over['overBudgetMinutes'] <= 0) {
    throw StateError('Time limit was not enforced.');
  }
  if (core.suggestStarts(['picnic'], 240).isEmpty) {
    throw StateError('No picnic starting stations recommended.');
  }
  final auto = core.autoVisits('central-secretariat', null, 720, ['history'], 0);
  final ids = (auto['placeIds'] as List).cast<String>();
  if (ids.length <= 3) throw StateError('Long outings should support more than three stops.');
  final longTrip = core.plan({'stationId': 'central-secretariat',
    'destinationStationId': auto['destinationStationId'], 'date': '2026-12-24',
    'startTime': '08:00', 'availableMinutes': 720, 'placeIds': ids});
  if (longTrip['status'] != 'planned' || (longTrip['stops'] as List).length != ids.length ||
      longTrip['totalMinutes'] > 720) throw StateError('Automatic trip exceeds its budget.');
  final shortIds = core.suggestVisits('central-secretariat', auto['destinationStationId'] as String,
    60, ['history'], 0);
  if (shortIds.length >= ids.length) throw StateError('Time budget did not affect recommendations.');
  for (final entry in {
    'blue-tokai-cp': 'cafe', 'shri-ram-centre': 'theatre',
    'tumble-house-defence': 'play', 'timezone-pacific': 'play',
    'nexus-citywalk': 'shopping', 'pacific-mall': 'shopping',
  }.entries) {
    final place = core.places.firstWhere((p) => p['id'] == entry.key);
    if (place['category'] != entry.value || (place['sourceUrl'] as String).isEmpty) {
      throw StateError('Missing venue category or source for ${entry.key}');
    }
    final stationId = (place['stationIds'] as List).first as String;
    final venuePlan = core.plan({'stationId': stationId, 'destinationStationId': stationId,
      'date': '2026-12-24', 'startTime': '10:00', 'availableMinutes': 480,
      'interests': [entry.value], 'placeIds': [entry.key]});
    if (venuePlan['status'] != 'planned' || (venuePlan['stops'] as List).length != 1) {
      throw StateError('Venue could not be planned: ${entry.key}');
    }
  }
  print('Core tests passed.');
}
