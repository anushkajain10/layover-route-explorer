import 'dart:io';
import 'package:serverpod/serverpod.dart';
import 'package:serverpod/protocol.dart' as framework;
import 'src/api.dart';
import 'src/bundled_files.dart';

// This application exposes HTTP routes through Serverpod's web server.
class WebOnlyEndpoints extends EndpointDispatch {
  @override
  void initializeEndpoints(Server server) {}
}

// Serve the compiled copy when Cloud does not retain the source web files.
class BundledRoute extends Route {
  final String content;
  final MimeType mimeType;
  BundledRoute(this.content, this.mimeType) : super(path: '/', methods: {Method.get, Method.head});

  @override
  Future<Result> handleCall(Session session, Request request) async =>
    Response.ok(body: Body.fromString(content, mimeType: mimeType));
}

Future<void> run(List<String> args) async {
  final pod = Serverpod(args, framework.Protocol(), WebOnlyEndpoints());
  final data = Directory('data');
  final api = File('data/network.json').existsSync() && File('data/places.json').existsSync()
    ? LayoverApi(data)
    : LayoverApi.fromJson(bundledText('data/network.json'), bundledText('data/places.json'));
  pod.webServer.addRoute(LayoverRoute(api), '/api');
  for (final entry in {
    '/': 'index.html',
    '/styles.css': 'styles.css',
    '/app.js': 'app.js',
    '/map.svg': 'map.svg',
  }.entries) {
    final file = File('web/app/${entry.value}');
    final type = switch (entry.value) {
      'index.html' => MimeType.html,
      'styles.css' => MimeType.css,
      'app.js' => MimeType.javascript,
      _ => const MimeType('image', 'svg+xml'),
    };
    final route = file.existsSync() ? StaticRoute.file(file)
      : BundledRoute(bundledText('web/app/${entry.value}'), type);
    pod.webServer.addRoute(route, entry.key);
  }
  await pod.start();
}
