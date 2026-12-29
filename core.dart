import 'dart:convert';
import 'dart:io';
import 'dart:math';

typedef Json = Map<String, dynamic>;

class InputError implements Exception {
  final String message;
  InputError(this.message);
}

class LayoverCore {
  late final Json network;
  late final List<Json> stations;
  late final List<Json> places;
  late final Map<String, Json> stationById;
  late final Map<String, Json> routeById;
  final adjacency = <String, List<Json>>{};

  LayoverCore(Directory data) : this.fromJson(
    File('${data.path}/network.json').readAsStringSync(),
    File('${data.path}/places.json').readAsStringSync(),
  );

  LayoverCore.fromJson(String networkJson, String placesJson) {
    network = jsonDecode(networkJson) as Json;
    stations = (network['stations'] as List).cast<Json>();
    places = (jsonDecode(placesJson) as List).cast<Json>();
    for (final place in places) {
      final tags = (place['tags'] as List).cast<String>();
      place['category'] = ['play', 'theatre', 'cafe', 'shopping', 'food', 'museum', 'picnic', 'art', 'history', 'outdoors']
        .firstWhere(tags.contains, orElse: () => 'outdoors');
    }
    stationById = {for (final s in stations) s['id'] as String: s};
    routeById = {for (final r in (network['routes'] as List).cast<Json>()) r['id'] as String: r};
    for (final s in stations) { adjacency[s['id'] as String] = []; }
    for (final e in (network['edges'] as List).cast<Json>()) {
      adjacency[e['from']]!.add(e);
    }
    for (final t in [
      ['sikanderpur', 'sikanderpur-rapid-metro', 360],
      ['noida-sec-52', 'noida-sector-51', 600],
    ]) {
      final a = t[0] as String, b = t[1] as String, seconds = t[2] as int;
      adjacency[a]?.add({'from': a, 'to': b, 'route': 'walk', 'seconds': seconds});
      adjacency[b]?.add({'from': b, 'to': a, 'route': 'walk', 'seconds': seconds});
    }
  }

  Json metroRoute(String from, String to) {
    if (!stationById.containsKey(from) || !stationById.containsKey(to)) {
      throw InputError('Choose valid from and to station IDs.');
    }
    final start = '$from|';
    final distance = <String, int>{start: 0};
    final previous = <String, (String, Json, int)>{};
    final pending = <String>{start};
    String? finish;
    while (pending.isNotEmpty) {
      final current = pending.reduce((a, b) => distance[a]! <= distance[b]! ? a : b);
      pending.remove(current);
      final parts = current.split('|');
      final id = parts[0], lastRoute = parts[1];
      if (id == to) { finish = current; break; }
      for (final edge in adjacency[id]!) {
        final route = edge['route'] as String;
        final nextRoute = route == 'walk' ? '' : route;
        final transfer = lastRoute.isNotEmpty && nextRoute.isNotEmpty && lastRoute != nextRoute ? 300 : 0;
        final next = '${edge['to']}|$nextRoute';
        final cost = distance[current]! + (edge['seconds'] as int) + transfer;
        if (cost >= (distance[next] ?? 0x7fffffff)) continue;
        distance[next] = cost;
        previous[next] = (current, edge, transfer);
        pending.add(next);
      }
    }
    if (finish == null) return {'status': 'no_route', 'from': from, 'to': to, 'legs': [], 'estimatedMinutes': null};
    final edges = <(String, Json, int)>[];
    for (var at = finish; at != start;) {
      final item = previous[at]!;
      edges.add(item);
      at = item.$1;
    }
    final legs = <Json>[];
    final stationIds = <String>[from];
    for (final (_, edge, transfer) in edges.reversed) {
      stationIds.add(edge['to'] as String);
      final a = stationById[edge['from']]!['name'];
      final b = stationById[edge['to']]!['name'];
      if (transfer > 0) legs.add({'type': 'transfer', 'station': a, 'seconds': transfer});
      final route = routeById[edge['route']];
      final line = route?['line'] ?? 'Interchange walk';
      if (route != null && legs.isNotEmpty && legs.last['type'] == 'ride' && legs.last['line'] == line) {
        (legs.last['stations'] as List).add(b);
        legs.last['seconds'] = (legs.last['seconds'] as int) + (edge['seconds'] as int);
      } else {
        legs.add({'type': route == null ? 'walk' : 'ride', 'line': line,
          'stations': [a, b], 'seconds': edge['seconds']});
      }
    }
    return {'status': 'planned', 'from': from, 'to': to, 'legs': legs,
      'stationIds': stationIds, 'explorePlaces': placesAlongRoute(stationIds),
      'estimatedMinutes': (distance[finish]! / 60).ceil(), 'source': 'Static GTFS snapshot',
      'note': 'Times exclude waiting and service disruptions. Interchange times are estimates.'};
  }

  List<Json> placesAlongRoute(List<String> stationIds) {
    final results = <Json>[];
    for (final place in places) {
      var bestIndex = -1;
      var bestDistance = double.infinity;
      final linked = (place['stationIds'] as List).cast<String>();
      for (var i = 0; i < stationIds.length; i++) {
        final station = stationById[stationIds[i]]!;
        final distance = distanceKm(station, place);
        if (distance > 1.5 && !(linked.contains(stationIds[i]) && distance <= 3)) continue;
        if (distance < bestDistance) { bestIndex = i; bestDistance = distance; }
      }
      if (bestIndex < 0) continue;
      results.add({
        'place': place, 'station': stationById[stationIds[bestIndex]],
        'distanceKm': (bestDistance * 10).round() / 10, 'stationIndex': bestIndex,
        'position': bestIndex == 0 ? 'start' : bestIndex == stationIds.length - 1 ? 'destination' : 'intermediate',
      });
    }
    results.sort((a, b) {
      final order = (a['stationIndex'] as int).compareTo(b['stationIndex'] as int);
      return order != 0 ? order : (a['distanceKm'] as num).compareTo(b['distanceKm'] as num);
    });
    return results;
  }

  double distanceKm(Json a, Json b) {
    double rad(num n) => n * pi / 180;
    final lat1 = rad(a['lat'] as num), lat2 = rad(b['lat'] as num);
    final dLat = lat2 - lat1, dLng = rad((b['lng'] as num) - (a['lng'] as num));
    final h = pow(sin(dLat / 2), 2) + cos(lat1) * cos(lat2) * pow(sin(dLng / 2), 2);
    return 6371 * 2 * asin(sqrt(min(1, h)));
  }

  List<Json> nearby(Json station) => places.where((p) =>
    (p['stationIds'] as List).contains(station['id']) || distanceKm(station, p) <= 2.5).toList();

  static const maxVisitStops = 24;

  Json autoVisits(String from, String? to, int budget, List<String> interests, num maxWalk) {
    final start = stationById[from];
    if (start == null) throw InputError('Choose a valid starting station.');
    if (to != null && to.isNotEmpty) {
      return {'destinationStationId': to, 'placeIds': suggestVisits(from, to, budget, interests, maxWalk)};
    }
    // Compare nearby corridors when the traveller has not chosen an end station.
    final scores = <String, double>{from: 0};
    for (final place in places) {
      final tags = (place['tags'] as List).cast<String>();
      for (final id in (place['stationIds'] as List).cast<String>()) {
        final s = stationById[id];
        if (s == null) continue;
        final km = distanceKm(start, s);
        scores[id] = (scores[id] ?? 0) + 1 + tags.where(interests.contains).length * 2 - km * .03;
      }
    }
    final options = scores.keys.toList()..sort((a, b) => scores[b]!.compareTo(scores[a]!));
    final ends = {from, ...options.take(8)};
    var bestEnd = from;
    var best = <String>[];
    var bestScore = -1;
    final byId = {for (final p in places) p['id'] as String: p};
    for (final end in ends) {
      final ids = suggestVisits(from, end, budget, interests, maxWalk);
      final score = ids.length * 10 + ids.fold<int>(0, (sum, id) =>
        sum + (byId[id]!['tags'] as List).where(interests.contains).length);
      if (score > bestScore) { best = ids; bestEnd = end; bestScore = score; }
    }
    return {'destinationStationId': bestEnd, 'placeIds': best};
  }

  List<String> suggestVisits(String from, String to, int budget,
      List<String> interests, num maxWalk) {
    if (budget < 30 || budget > 720 || ![0, 0.5, 1, 2].contains(maxWalk)) {
      throw InputError('Invalid time or walking limit.');
    }
    final route = metroRoute(from, to);
    if (route['status'] != 'planned') throw InputError('No metro route found.');
    final cache = <String, int>{};
    int ride(String a, String b) {
      if (a == b) return 0;
      return cache.putIfAbsent('$a|$b', () {
        final r = metroRoute(a, b);
        return r['status'] == 'planned' ? r['estimatedMinutes'] as int : 1000000;
      });
    }
    final candidates = (route['explorePlaces'] as List).cast<Json>().where((item) =>
      maxWalk == 0 || (item['distanceKm'] as num) * 1.35 <= maxWalk).toList();
    int matches(Json item) => (item['place']['tags'] as List).where(interests.contains).length;
    int order(Json a, Json b) {
      final index = (a['stationIndex'] as int).compareTo(b['stationIndex'] as int);
      return index != 0 ? index : (a['distanceKm'] as num).compareTo(b['distanceKm'] as num);
    }
    candidates.sort((a, b) {
      final match = matches(b).compareTo(matches(a));
      return match != 0 ? match : order(a, b);
    });
    // Keep the selected visits in route order, including the return to start.
    final chosen = <Json>[];
    var total = ride(from, to) + ride(to, from) + 10;
    for (final item in candidates) {
      if (chosen.length >= maxVisitStops) break;
      // Theatre and play sessions need explicit selection because schedules vary.
      final category = item['place']['category'];
      if ((category == 'theatre' || category == 'play') && !interests.contains(category)) continue;
      var index = 0;
      while (index < chosen.length && order(chosen[index], item) <= 0) { index++; }
      final before = index == 0 ? from : chosen[index - 1]['station']['id'] as String;
      final after = index == chosen.length ? to : chosen[index]['station']['id'] as String;
      final here = item['station']['id'] as String;
      final distance = item['distanceKm'] as num;
      final walk = max(1, (distance * 1.35 / 4 * 60).ceil());
      final added = ride(before, here) + ride(here, after) - ride(before, after)
        + 2 * walk + (item['place']['visitMinutes'] as int);
      if (total + added > budget) continue;
      total += added;
      chosen.insert(index, item);
    }
    return chosen.map((item) => item['place']['id'] as String).toList();
  }

  List<Json> suggestStarts(List<String> interests, int budget, [double maxWalk = 0]) {
    final groups = <String, Json>{};
    for (final place in places) {
      final tags = (place['tags'] as List).cast<String>();
      if (interests.isNotEmpty && !tags.any(interests.contains)) continue;
      final linked = (place['stationIds'] as List).cast<String>()
        .where(stationById.containsKey).map((id) => stationById[id]!).toList()
        ..sort((a, b) => distanceKm(a, place).compareTo(distanceKm(b, place)));
      if (linked.isEmpty) continue;
      final station = linked.first;
      final km = distanceKm(station, place);
      if (maxWalk > 0 && km * 1.35 > maxWalk) continue;
      final minutes = (place['visitMinutes'] as int) + 2 * max(1, (km * 1.35 / 4 * 60).ceil()) + 10;
      if (minutes > budget) continue;
      final group = groups.putIfAbsent(station['id'] as String, () =>
        {'station': station, 'places': <Json>[], 'score': 0});
      (group['places'] as List).add(place);
      group['score'] = (group['score'] as num) + 10 + tags.where(interests.contains).length * 3 - km;
    }
    final result = groups.values.toList()
      ..sort((a, b) => (b['score'] as num).compareTo(a['score'] as num));
    return result.take(5).toList();
  }

  Json plan(Json input, {int Function(Json, Json)? routeMinutes}) {
    final station = stationById[input['stationId']];
    if (station == null) throw InputError('Choose a valid stationId.');
    final destination = stationById[input['destinationStationId'] ?? station['id']];
    if (destination == null) throw InputError('Choose a valid destinationStationId.');
    final metro = metroRoute(station['id'] as String, destination['id'] as String);
    if (metro['status'] != 'planned') throw InputError('No metro route found between these stations.');
    final returnMetro = metroRoute(destination['id'] as String, station['id'] as String);
    if (returnMetro['status'] != 'planned') throw InputError('No return metro route found.');
    final metroMinutes = metro['estimatedMinutes'] as int;
    final returnMetroMinutes = returnMetro['estimatedMinutes'] as int;
    final date = input['date'];
    final startTime = input['startTime'];
    if (date is! String || !RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(date)) throw InputError('Invalid date.');
    final day = DateTime.tryParse('${date}T00:00:00Z');
    if (day == null || day.toIso8601String().substring(0, 10) != date) throw InputError('Invalid date.');
    if (startTime is! String || !RegExp(r'^([01]\d|2[0-3]):[0-5]\d$').hasMatch(startTime)) throw InputError('Invalid startTime.');
    final budget = input['availableMinutes'];
    final maxStops = input['maxStops'] ?? maxVisitStops;
    final interests = input['interests'] ?? [];
    final tags = places.expand((p) => (p['tags'] as List).cast<String>()).toSet();
    if (budget is! int || budget < 30 || budget > 720) throw InputError('availableMinutes must be 30 to 720.');
    if (maxStops is! int || maxStops < 1 || maxStops > maxVisitStops) throw InputError('maxStops must be 1 to 24.');
    if (interests is! List || interests.any((t) => t is! String || !tags.contains(t))) throw InputError('Invalid interests.');
    final hm = startTime.split(':').map(int.parse).toList();
    String stamp(int offset) => day.add(Duration(minutes: hm[0] * 60 + hm[1] + offset))
      .toIso8601String().substring(0, 16) + ':00+05:30';
    int travel(Json a, Json b) => a['id'] == b['id'] ? 0 :
      routeMinutes?.call(a, b) ?? max(1, (distanceKm(a, b) * 1.35 / 4 * 60).ceil());
    final requested = input['placeIds'] ?? [];
    final maxWalk = input['maxWalkKm'] ?? 0;
    if (maxWalk is! num || ![0, 0.5, 1, 2].contains(maxWalk)) throw InputError('Invalid walking limit.');
    if (requested is! List || requested.length > maxVisitStops ||
        requested.any((id) => id is! String) || requested.toSet().length != requested.length) {
      throw InputError('Choose up to 24 different places.');
    }
    if (requested.isNotEmpty) {
      final along = (metro['explorePlaces'] as List).cast<Json>();
      final visits = <Json>[];
      for (final id in requested) {
        final match = along.where((item) => item['place']['id'] == id).firstOrNull;
        if (match == null) throw InputError('A selected place is outside this metro route.');
        if (maxWalk > 0 && (match['distanceKm'] as num) * 1.35 > maxWalk) {
          throw InputError('A selected place exceeds your estimated walking limit.');
        }
        visits.add(match);
      }
      visits.sort((a, b) {
        final order = (a['stationIndex'] as int).compareTo(b['stationIndex'] as int);
        return order != 0 ? order : (a['distanceKm'] as num).compareTo(b['distanceKm'] as num);
      });
      var elapsed = 0;
      var at = station;
      final segments = <Json>[];
      final stops = <Json>[];
      void rideTo(Json next) {
        if (at['id'] == next['id']) return;
        final route = metroRoute(at['id'] as String, next['id'] as String);
        if (route['status'] != 'planned') throw InputError('No route to a selected stop.');
        final arrive = elapsed + (route['estimatedMinutes'] as int);
        segments.add({'type': 'metro', 'route': route, 'departAt': stamp(elapsed), 'arriveAt': stamp(arrive)});
        elapsed = arrive;
        at = next;
      }
      for (final item in visits) {
        final stopStation = item['station'] as Json;
        final place = item['place'] as Json;
        rideTo(stopStation);
        final out = travel(stopStation, place), back = travel(place, stopStation);
        if (out >= 100000 || back >= 100000) throw InputError('Walking directions unavailable for a selected place.');
        final arrive = elapsed + out;
        final leave = arrive + (place['visitMinutes'] as int);
        final returnAt = leave + back;
        final visit = {'type': 'visit', 'place': place, 'station': stopStation,
          'departAt': stamp(elapsed), 'arriveAt': stamp(arrive), 'leaveAt': stamp(leave),
          'returnAt': stamp(returnAt), 'walkOutMinutes': out, 'walkBackMinutes': back};
        segments.add(visit);
        stops.add({'place': place, 'arriveAt': stamp(arrive), 'leaveAt': stamp(leave),
          'travelMinutes': out, 'visitMinutes': place['visitMinutes']});
        elapsed = returnAt;
      }
      rideTo(destination);
      rideTo(station);
      final total = elapsed + 10;
      return {'station': station, 'destination': destination, 'metroLeg': metro, 'returnMetroLeg': returnMetro,
        'metroArriveAt': stamp(metroMinutes), 'date': date, 'startAt': stamp(0), 'deadline': stamp(budget),
        'source': routeMinutes == null ? 'sample' : 'google-routes',
        'status': total <= budget ? 'planned' : 'over_budget', 'segments': segments, 'stops': stops,
        'finishAt': stamp(elapsed), 'bufferMinutes': 10, 'totalMinutes': total,
        'remainingMinutes': max(0, budget - total), 'overBudgetMinutes': max(0, total - budget),
        'note': 'Check opening hours and walking directions before travelling. Metro waiting times are excluded.'};
    }
    if (maxStops > 3) {
      final ids = suggestVisits(station['id'] as String, destination['id'] as String,
        budget, interests.cast<String>(), maxWalk);
      if (ids.isNotEmpty) {
        return plan({...input, 'placeIds': ids.take(maxStops).toList()}, routeMinutes: routeMinutes);
      }
      return {'station': station, 'destination': destination, 'metroLeg': metro, 'returnMetroLeg': returnMetro,
        'date': date, 'startAt': stamp(0), 'deadline': stamp(budget), 'status': 'no_feasible_stops',
        'stops': <Json>[], 'finishAt': null, 'totalMinutes': 0, 'remainingMinutes': budget,
        'bufferMinutes': 0, 'source': routeMinutes == null ? 'sample' : 'google-routes',
        'note': 'No visits fit the available time.'};
    }
    final candidates = nearby(destination).where((p) => interests.isEmpty ||
      (p['tags'] as List).any(interests.contains)).take(8).toList();
    List<Json> best = [], bestLegs = [];
    var bestTotal = 1 << 30, bestMatches = -1, bestBack = 0, bestElapsed = 0;
    void visit(List<Json> path, Json current, int elapsed, List<Json> legs, int matches) {
      if (path.isNotEmpty) {
        final back = travel(current, destination);
        final total = elapsed + back + returnMetroMinutes + 10;
        if (total <= budget && (matches > bestMatches || (matches == bestMatches &&
          (path.length > best.length || (path.length == best.length && total < bestTotal))))) {
          best = path; bestLegs = legs; bestTotal = total; bestMatches = matches;
          bestBack = back; bestElapsed = elapsed;
        }
      }
      if (path.length == maxStops) return;
      for (final p in candidates) {
        if (path.contains(p)) continue;
        final minutes = travel(current, p), arrive = elapsed + minutes;
        final leave = arrive + (p['visitMinutes'] as int);
        if (leave + returnMetroMinutes + 10 > budget) continue;
        visit([...path, p], p, leave, [...legs, {
          'place': p, 'from': current['id'], 'to': p['id'], 'travelMinutes': minutes,
          'departAt': stamp(elapsed), 'arriveAt': stamp(arrive), 'leaveAt': stamp(leave),
          'visitMinutes': p['visitMinutes'],
        }], matches + (p['tags'] as List).where(interests.contains).length);
      }
    }
    visit([], destination, metroMinutes, [], 0);
    return {
      'station': station, 'destination': destination, 'metroLeg': metro, 'returnMetroLeg': returnMetro,
      'metroArriveAt': stamp(metroMinutes),
      'date': date, 'startAt': stamp(0), 'deadline': stamp(budget),
      'source': routeMinutes == null ? 'sample' : 'google-routes',
      'status': best.isEmpty ? 'no_feasible_stops' : 'planned', 'stops': bestLegs,
      'returnLeg': best.isEmpty ? null : {'from': best.last['id'], 'to': destination['id'],
        'travelMinutes': bestBack, 'departAt': stamp(bestElapsed), 'arriveAt': stamp(bestElapsed + bestBack)},
      'finishAt': best.isEmpty ? null : stamp(bestElapsed + bestBack + returnMetroMinutes),
      'bufferMinutes': best.isEmpty ? 0 : 10, 'totalMinutes': best.isEmpty ? 0 : bestTotal,
      'remainingMinutes': budget - (best.isEmpty ? 0 : bestTotal),
      'note': 'Check opening hours, access and weather before travelling. Walking routes may be missing clear sidewalks or pedestrian paths.',
    };
  }
}
