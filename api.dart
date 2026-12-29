import 'dart:convert';
import 'dart:io' as io;
import 'package:serverpod/serverpod.dart';
import 'core.dart';

class LayoverApi {
  final LayoverCore core;
  LayoverApi(io.Directory data) : core = LayoverCore(data);
  LayoverApi.fromJson(String network, String places) : core = LayoverCore.fromJson(network, places);

  Future<int Function(Json, Json)> googleTravel(Json input, String key) async {
    final station = core.stationById[input['destinationStationId'] ?? input['stationId']]!;
    final interests = (input['interests'] as List?) ?? [];
    final chosen = (input['placeIds'] as List?) ?? [];
    final points = <Json>[];
    if (chosen.isNotEmpty) {
      final route = core.metroRoute(input['stationId'] as String, station['id'] as String);
      for (final item in (route['explorePlaces'] as List).cast<Json>()) {
        if (chosen.contains(item['place']['id'])) {
          points.add(item['station'] as Json);
          points.add(item['place'] as Json);
        }
      }
    } else {
      points.addAll([station, ...core.nearby(station).where((p) =>
        interests.isEmpty || (p['tags'] as List).any(interests.contains)).take(8)]);
    }
    final unique = {for (final point in points) point['id'] as String: point}.values.toList();
    points..clear()..addAll(unique);
    final waypoints = points.map((p) => {'waypoint': {'location': {'latLng': {
      'latitude': p['lat'], 'longitude': p['lng'],
    }}}}).toList();
    if (points.length < 2) return (_, __) => 1000000;
    final client = io.HttpClient()..connectionTimeout = const Duration(seconds: 15);
    try {
      final minutes = <String, int>{};
      // Split matrices so longer outings stay within Google Routes limits.
      for (var origin = 0; origin < points.length; origin += 20) {
        for (var destination = 0; destination < points.length; destination += 20) {
      final request = await client.postUrl(Uri.parse(
        'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix'));
      request.headers.contentType = io.ContentType.json;
      request.headers.set('X-Goog-Api-Key', key);
      request.headers.set('X-Goog-FieldMask', 'originIndex,destinationIndex,status,condition,duration');
      request.write(jsonEncode({
        'origins': waypoints.skip(origin).take(20).toList(),
        'destinations': waypoints.skip(destination).take(20).toList(), 'travelMode': 'WALK'
      }));
      final response = await request.close().timeout(const Duration(seconds: 20));
      final text = await utf8.decoder.bind(response).join().timeout(const Duration(seconds: 20));
      if (response.statusCode != 200) throw StateError('Google Routes unavailable');
      final rows = jsonDecode(text) as List;
      for (final row in rows) {
        final a = origin + (row['originIndex'] ?? 0), b = destination + (row['destinationIndex'] ?? 0);
        final duration = double.tryParse((row['duration'] ?? '').toString().replaceAll('s', ''));
        if (a is int && b is int && a >= 0 && b >= 0 && a < points.length && b < points.length &&
          row['condition'] == 'ROUTE_EXISTS' && (row['status']?['code'] ?? 0) == 0 &&
          duration != null && duration >= 0) {
          minutes["${points[a]['id']}|${points[b]['id']}"] = (duration / 60).ceil().clamp(1, 1000000);
        }
      }
        }
      }
      return (a, b) => a['id'] == b['id'] ? 0 : minutes["${a['id']}|${b['id']}"] ?? 1000000;
    } finally {
      client.close(force: true);
    }
  }

  Future<Object?> handle(String path, Request request, Session session) async {
    final query = request.url.queryParameters;
    final routesKey = session.passwords['googleRoutesApiKey'] ?? '';
    final embedKey = session.passwords['googleEmbedApiKey'] ?? '';
    switch (path) {
      case '/api/health':
        return {'status': 'ok', 'mode': routesKey.isEmpty ? 'sample' : 'google-routes'};
      case '/api/stations': return core.stations;
      case '/api/maps-config': return {'liveRoutes': routesKey.isNotEmpty, 'embedKey': embedKey};
      case '/api/metro/routes': return {
        'routes': core.network['routes'], 'source': core.network['source'],
        'feedExpiration': core.network['feedExpiration'],
      };
      case '/api/metro/route': return core.metroRoute(query['from'] ?? '', query['to'] ?? '');
      case '/api/suggest-visits':
        final minutes = int.tryParse(query['minutes'] ?? '');
        final walk = num.tryParse(query['maxWalkKm'] ?? '0');
        if (minutes == null || walk == null) throw InputError('Invalid time or walking limit.');
        final tags = (query['interests'] ?? '').split(',').where((s) => s.isNotEmpty).toList();
        return core.autoVisits(query['from'] ?? '', query['to'], minutes, tags, walk);
      case '/api/start-options':
        final minutes = int.tryParse(query['minutes'] ?? '240');
        if (minutes == null || minutes < 30 || minutes > 720) throw InputError('Invalid time budget.');
        final walk = double.tryParse(query['maxWalkKm'] ?? '0');
        if (walk == null || ![0, 0.5, 1, 2].contains(walk)) throw InputError('Invalid walking limit.');
        final tags = (query['interests'] ?? '').split(',').where((s) => s.isNotEmpty).toList();
        return core.suggestStarts(tags, minutes, walk);
      case '/api/places':
        final id = query['stationId'];
        if (id == null || id.isEmpty) return core.places;
        final station = core.stationById[id];
        if (station == null) throw InputError('Unknown stationId.');
        return core.nearby(station);
      case '/api/itineraries':
        if (!(request.headers['content-type']?.firstOrNull ?? '').toLowerCase().startsWith('application/json')) {
          throw InputError('Send application/json.');
        }
        final body = jsonDecode(await request.readAsString());
        if (body is! Json) throw InputError('Expected a JSON object.');
        final preview = core.plan(body);
        if (routesKey.isEmpty) return preview;
        final travel = await googleTravel(body, routesKey);
        return core.plan(body, routeMinutes: travel);
    }
    throw InputError('Unknown endpoint.');
  }
}

class LayoverRoute extends Route {
  final LayoverApi api;
  LayoverRoute(this.api) : super(path: '/**', methods: {Method.get, Method.post});

  Response jsonResponse(Object? data, [int status = 200]) => Response(status,
    body: Body.fromString(jsonEncode(data), mimeType: MimeType.json));

  @override
  Future<Result> handleCall(Session session, Request request) async {
    final path = request.url.path;
    if (!{
      '/api/health', '/api/stations', '/api/places', '/api/maps-config',
      '/api/itineraries', '/api/metro/routes', '/api/metro/route', '/api/start-options', '/api/suggest-visits',
    }.contains(path)) return jsonResponse({'error': 'Not found.'}, 404);
    final expected = path == '/api/itineraries' ? Method.post : Method.get;
    if (request.method != expected) return jsonResponse({'error': 'Method not allowed.'}, 405);
    try {
      return jsonResponse(await api.handle(path, request, session));
    } on InputError catch (e) {
      return jsonResponse({'error': e.message}, 400);
    } on FormatException {
      return jsonResponse({'error': 'Invalid JSON.'}, 400);
    } catch (_) {
      return jsonResponse({'error': 'Unable to complete request. Check server configuration.'}, 502);
    }
  }
}
