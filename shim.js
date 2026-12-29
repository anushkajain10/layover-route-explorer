// Standalone demo shim: mirrors lib/src/core.dart and lib/src/api.dart in the browser
// using the bundled data/network.json and data/places.json snapshots.
(() => {
  const realFetch = typeof window !== 'undefined' && window.fetch ? window.fetch.bind(window) : null;
  const MAX_VISIT_STOPS = 24;
  const TRANSFER_PENALTY_SEC = 300;
  const WALK_BRIDGES = [
    ['sikanderpur', 'sikanderpur-rapid-metro', 360],
    ['noida-sec-52', 'noida-sector-51', 600],
  ];
  const CATEGORY_ORDER = ['play', 'theatre', 'cafe', 'shopping', 'food', 'museum', 'picnic', 'art', 'history', 'outdoors'];
  const VALID_WALKS = new Set([0, 0.5, 1, 2]);

  class InputError extends Error {}

  function createCore(net, rawPlaces) {
    const stations = net.stations;
    const places = rawPlaces.map(p => {
      const tags = Array.isArray(p.tags) ? p.tags : [];
      const category = CATEGORY_ORDER.find(t => tags.includes(t)) || 'outdoors';
      return { ...p, tags, category };
    });
    const stationById = Object.fromEntries(stations.map(s => [s.id, s]));
    const routeById = Object.fromEntries(net.routes.map(r => [r.id, r]));
    const adjacency = {};
    for (const s of stations) adjacency[s.id] = [];
    for (const e of net.edges) {
      adjacency[e.from]?.push(e);
    }
    for (const [a, b, seconds] of WALK_BRIDGES) {
      adjacency[a]?.push({ from: a, to: b, route: 'walk', seconds });
      adjacency[b]?.push({ from: b, to: a, route: 'walk', seconds });
    }

    function distanceKm(a, b) {
      const rad = n => n * Math.PI / 180;
      const lat1 = rad(a.lat), lat2 = rad(b.lat);
      const dLat = lat2 - lat1;
      const dLng = rad(b.lng - a.lng);
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
      return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
    }

    function placesAlongRoute(stationIds) {
      const results = [];
      for (const place of places) {
        let bestIndex = -1;
        let bestDistance = Infinity;
        const linked = Array.isArray(place.stationIds) ? place.stationIds : [];
        for (let i = 0; i < stationIds.length; i++) {
          const station = stationById[stationIds[i]];
          const d = distanceKm(station, place);
          if (d > 1.5 && !(linked.includes(stationIds[i]) && d <= 3)) continue;
          if (d < bestDistance) {
            bestIndex = i;
            bestDistance = d;
          }
        }
        if (bestIndex < 0) continue;
        results.push({
          place,
          station: stationById[stationIds[bestIndex]],
          distanceKm: Math.round(bestDistance * 10) / 10,
          stationIndex: bestIndex,
          position: bestIndex === 0 ? 'start' : bestIndex === stationIds.length - 1 ? 'destination' : 'intermediate',
        });
      }
      results.sort((a, b) => (a.stationIndex - b.stationIndex) || (a.distanceKm - b.distanceKm));
      return results;
    }

    function metroRoute(from, to) {
      if (!stationById[from] || !stationById[to]) {
        throw new InputError('Choose valid from and to station IDs.');
      }
      const start = `${from}|`;
      const distance = { [start]: 0 };
      const previous = {};
      const pending = new Set([start]);
      let finish = null;

      while (pending.size > 0) {
        let current = null;
        let bestCost = Infinity;
        for (const key of pending) {
          if (distance[key] < bestCost) {
            bestCost = distance[key];
            current = key;
          }
        }
        pending.delete(current);
        const sep = current.indexOf('|');
        const id = current.slice(0, sep);
        const lastRoute = current.slice(sep + 1);
        if (id === to) {
          finish = current;
          break;
        }
        for (const edge of adjacency[id] || []) {
          const route = edge.route;
          const nextRoute = route === 'walk' ? '' : route;
          const transfer = lastRoute && nextRoute && lastRoute !== nextRoute ? TRANSFER_PENALTY_SEC : 0;
          const next = `${edge.to}|${nextRoute}`;
          const cost = distance[current] + edge.seconds + transfer;
          if (cost >= (distance[next] ?? Number.MAX_SAFE_INTEGER)) continue;
          distance[next] = cost;
          previous[next] = [current, edge, transfer];
          pending.add(next);
        }
      }

      if (finish === null) {
        return { status: 'no_route', from, to, legs: [], estimatedMinutes: null };
      }

      const edges = [];
      for (let at = finish; at !== start;) {
        const item = previous[at];
        edges.push(item);
        at = item[0];
      }
      edges.reverse();

      const legs = [];
      const stationIds = [from];
      for (const [, edge, transfer] of edges) {
        stationIds.push(edge.to);
        const a = stationById[edge.from].name;
        const b = stationById[edge.to].name;
        if (transfer > 0) legs.push({ type: 'transfer', station: a, seconds: transfer });
        const route = routeById[edge.route];
        const line = route ? route.line : 'Interchange walk';
        const last = legs[legs.length - 1];
        if (route && last && last.type === 'ride' && last.line === line) {
          last.stations.push(b);
          last.seconds += edge.seconds;
        } else {
          legs.push({ type: route ? 'ride' : 'walk', line, stations: [a, b], seconds: edge.seconds });
        }
      }

      return {
        status: 'planned',
        from,
        to,
        legs,
        stationIds,
        explorePlaces: placesAlongRoute(stationIds),
        estimatedMinutes: Math.ceil(distance[finish] / 60),
        source: 'Static GTFS snapshot',
        note: 'Times exclude waiting and service disruptions. Interchange times are estimates.',
      };
    }

    function nearby(station) {
      return places.filter(p => p.stationIds.includes(station.id) || distanceKm(station, p) <= 2.5);
    }

    function suggestVisits(from, to, budget, interests, maxWalk) {
      if (!Number.isFinite(budget) || budget < 30 || budget > 720 || !VALID_WALKS.has(maxWalk)) {
        throw new InputError('Invalid time or walking limit.');
      }
      const route = metroRoute(from, to);
      if (route.status !== 'planned') throw new InputError('No metro route found.');
      const cache = new Map();
      const ride = (a, b) => {
        if (a === b) return 0;
        const key = `${a}|${b}`;
        if (!cache.has(key)) {
          const r = metroRoute(a, b);
          cache.set(key, r.status === 'planned' ? r.estimatedMinutes : 1000000);
        }
        return cache.get(key);
      };
      const candidates = route.explorePlaces.filter(item => maxWalk === 0 || item.distanceKm * 1.35 <= maxWalk);
      const matches = item => item.place.tags.filter(t => interests.includes(t)).length;
      const order = (a, b) => (a.stationIndex - b.stationIndex) || (a.distanceKm - b.distanceKm);
      candidates.sort((a, b) => (matches(b) - matches(a)) || order(a, b));

      const chosen = [];
      let total = ride(from, to) + ride(to, from) + 10;
      for (const item of candidates) {
        if (chosen.length >= MAX_VISIT_STOPS) break;
        const category = item.place.category;
        if ((category === 'theatre' || category === 'play') && !interests.includes(category)) continue;
        let index = 0;
        while (index < chosen.length && order(chosen[index], item) <= 0) index++;
        const before = index === 0 ? from : chosen[index - 1].station.id;
        const after = index === chosen.length ? to : chosen[index].station.id;
        const here = item.station.id;
        const walk = Math.max(1, Math.ceil(item.distanceKm * 1.35 / 4 * 60));
        const added = ride(before, here) + ride(here, after) - ride(before, after) + 2 * walk + item.place.visitMinutes;
        if (total + added > budget) continue;
        total += added;
        chosen.splice(index, 0, item);
      }
      return chosen.map(item => item.place.id);
    }

    function autoVisits(from, to, budget, interests, maxWalk) {
      const start = stationById[from];
      if (!start) throw new InputError('Choose a valid starting station.');
      if (to) {
        return { destinationStationId: to, placeIds: suggestVisits(from, to, budget, interests, maxWalk) };
      }
      const scores = { [from]: 0 };
      for (const place of places) {
        for (const id of place.stationIds) {
          const s = stationById[id];
          if (!s) continue;
          const km = distanceKm(start, s);
          const tagHits = place.tags.filter(t => interests.includes(t)).length;
          scores[id] = (scores[id] ?? 0) + 1 + tagHits * 2 - km * 0.03;
        }
      }
      const options = Object.keys(scores).sort((a, b) => scores[b] - scores[a]);
      const ends = [...new Set([from, ...options.slice(0, 8)])];
      const byId = Object.fromEntries(places.map(p => [p.id, p]));
      let bestEnd = from;
      let best = [];
      let bestScore = -1;
      for (const end of ends) {
        const ids = suggestVisits(from, end, budget, interests, maxWalk);
        const score = ids.length * 10 + ids.reduce((sum, id) =>
          sum + byId[id].tags.filter(t => interests.includes(t)).length, 0);
        if (score > bestScore) {
          best = ids;
          bestEnd = end;
          bestScore = score;
        }
      }
      return { destinationStationId: bestEnd, placeIds: best };
    }

    function suggestStarts(interests, budget, maxWalk = 0) {
      const groups = new Map();
      for (const place of places) {
        if (interests.length && !place.tags.some(t => interests.includes(t))) continue;
        const linked = place.stationIds
          .filter(id => stationById[id])
          .map(id => stationById[id])
          .sort((a, b) => distanceKm(a, place) - distanceKm(b, place));
        if (!linked.length) continue;
        const station = linked[0];
        const km = distanceKm(station, place);
        if (maxWalk > 0 && km * 1.35 > maxWalk) continue;
        const minutes = place.visitMinutes + 2 * Math.max(1, Math.ceil(km * 1.35 / 4 * 60)) + 10;
        if (minutes > budget) continue;
        if (!groups.has(station.id)) {
          groups.set(station.id, { station, places: [], score: 0 });
        }
        const group = groups.get(station.id);
        group.places.push(place);
        group.score += 10 + place.tags.filter(t => interests.includes(t)).length * 3 - km;
      }
      return [...groups.values()].sort((a, b) => b.score - a.score).slice(0, 5);
    }

    function makeStamp(dayMs, startMin, offsetMin) {
      const dt = new Date(dayMs + (startMin + offsetMin) * 60000);
      return dt.toISOString().slice(0, 16) + ':00+05:30';
    }

    function plan(input) {
      const station = stationById[input.stationId];
      if (!station) throw new InputError('Choose a valid stationId.');
      const destination = stationById[input.destinationStationId ?? station.id];
      if (!destination) throw new InputError('Choose a valid destinationStationId.');
      const metro = metroRoute(station.id, destination.id);
      if (metro.status !== 'planned') throw new InputError('No metro route found between these stations.');
      const returnMetro = metroRoute(destination.id, station.id);
      if (returnMetro.status !== 'planned') throw new InputError('No return metro route found.');

      const date = input.date;
      const startTime = input.startTime;
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new InputError('Invalid date.');
      const day = new Date(`${date}T00:00:00Z`);
      if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) throw new InputError('Invalid date.');
      if (typeof startTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) throw new InputError('Invalid startTime.');

      const budget = input.availableMinutes;
      const maxStops = input.maxStops ?? MAX_VISIT_STOPS;
      const interests = input.interests ?? [];
      const allTags = new Set(places.flatMap(p => p.tags));
      if (!Number.isInteger(budget) || budget < 30 || budget > 720) throw new InputError('availableMinutes must be 30 to 720.');
      if (!Number.isInteger(maxStops) || maxStops < 1 || maxStops > MAX_VISIT_STOPS) throw new InputError('maxStops must be 1 to 24.');
      if (!Array.isArray(interests) || interests.some(t => typeof t !== 'string' || !allTags.has(t))) {
        throw new InputError('Invalid interests.');
      }

      const [hh, mm] = startTime.split(':').map(Number);
      const startMin = hh * 60 + mm;
      const stamp = offset => makeStamp(day.getTime(), startMin, offset);
      const travel = (a, b) => a.id === b.id ? 0 : Math.max(1, Math.ceil(distanceKm(a, b) * 1.35 / 4 * 60));

      const requested = input.placeIds ?? [];
      const maxWalk = input.maxWalkKm ?? 0;
      if (typeof maxWalk !== 'number' || !VALID_WALKS.has(maxWalk)) throw new InputError('Invalid walking limit.');
      if (!Array.isArray(requested) || requested.length > MAX_VISIT_STOPS ||
          requested.some(id => typeof id !== 'string') || new Set(requested).size !== requested.length) {
        throw new InputError('Choose up to 24 different places.');
      }

      if (requested.length > 0) {
        const along = metro.explorePlaces;
        const visits = [];
        for (const id of requested) {
          const match = along.find(item => item.place.id === id);
          if (!match) throw new InputError('A selected place is outside this metro route.');
          if (maxWalk > 0 && match.distanceKm * 1.35 > maxWalk) {
            throw new InputError('A selected place exceeds your estimated walking limit.');
          }
          visits.push(match);
        }
        visits.sort((a, b) => (a.stationIndex - b.stationIndex) || (a.distanceKm - b.distanceKm));
        let elapsed = 0;
        let at = station;
        const segments = [];
        const stops = [];
        const rideTo = next => {
          if (at.id === next.id) return;
          const r = metroRoute(at.id, next.id);
          if (r.status !== 'planned') throw new InputError('No route to a selected stop.');
          const arrive = elapsed + r.estimatedMinutes;
          segments.push({ type: 'metro', route: r, departAt: stamp(elapsed), arriveAt: stamp(arrive) });
          elapsed = arrive;
          at = next;
        };
        for (const item of visits) {
          const stopStation = item.station;
          const place = item.place;
          rideTo(stopStation);
          const out = travel(stopStation, place);
          const back = travel(place, stopStation);
          const arrive = elapsed + out;
          const leave = arrive + place.visitMinutes;
          const returnAt = leave + back;
          segments.push({
            type: 'visit',
            place,
            station: stopStation,
            departAt: stamp(elapsed),
            arriveAt: stamp(arrive),
            leaveAt: stamp(leave),
            returnAt: stamp(returnAt),
            walkOutMinutes: out,
            walkBackMinutes: back,
          });
          stops.push({ place, arriveAt: stamp(arrive), leaveAt: stamp(leave), travelMinutes: out, visitMinutes: place.visitMinutes });
          elapsed = returnAt;
        }
        rideTo(destination);
        rideTo(station);
        const total = elapsed + 10;
        return {
          station,
          destination,
          metroLeg: metro,
          returnMetroLeg: returnMetro,
          metroArriveAt: stamp(metro.estimatedMinutes),
          date,
          startAt: stamp(0),
          deadline: stamp(budget),
          source: 'sample',
          status: total <= budget ? 'planned' : 'over_budget',
          segments,
          stops,
          finishAt: stamp(elapsed),
          bufferMinutes: 10,
          totalMinutes: total,
          remainingMinutes: Math.max(0, budget - total),
          overBudgetMinutes: Math.max(0, total - budget),
          note: 'Check opening hours and walking directions before travelling. Metro waiting times are excluded.',
        };
      }

      if (maxStops > 3) {
        const ids = suggestVisits(station.id, destination.id, budget, interests, maxWalk);
        if (ids.length > 0) {
          return plan({ ...input, placeIds: ids.slice(0, maxStops) });
        }
        return {
          station,
          destination,
          metroLeg: metro,
          returnMetroLeg: returnMetro,
          date,
          startAt: stamp(0),
          deadline: stamp(budget),
          status: 'no_feasible_stops',
          stops: [],
          finishAt: null,
          totalMinutes: 0,
          remainingMinutes: budget,
          bufferMinutes: 0,
          source: 'sample',
          note: 'No visits fit the available time.',
        };
      }

      const candidates = nearby(destination)
        .filter(p => !interests.length || p.tags.some(t => interests.includes(t)))
        .slice(0, 8);
      let best = [], bestLegs = [], bestTotal = 1 << 30, bestMatches = -1, bestBack = 0, bestElapsed = 0;
      const visit = (path, current, elapsed, legs, matches) => {
        if (path.length > 0) {
          const back = travel(current, destination);
          const total = elapsed + back + returnMetro.estimatedMinutes + 10;
          if (total <= budget && (matches > bestMatches || (matches === bestMatches &&
              (path.length > best.length || (path.length === best.length && total < bestTotal))))) {
            best = path; bestLegs = legs; bestTotal = total; bestMatches = matches;
            bestBack = back; bestElapsed = elapsed;
          }
        }
        if (path.length === maxStops) return;
        for (const p of candidates) {
          if (path.includes(p)) continue;
          const minutes = travel(current, p);
          const arrive = elapsed + minutes;
          const leave = arrive + p.visitMinutes;
          if (leave + returnMetro.estimatedMinutes + 10 > budget) continue;
          visit(
            [...path, p], p, leave,
            [...legs, { place: p, from: current.id, to: p.id, travelMinutes: minutes, departAt: stamp(elapsed), arriveAt: stamp(arrive), leaveAt: stamp(leave), visitMinutes: p.visitMinutes }],
            matches + p.tags.filter(t => interests.includes(t)).length,
          );
        }
      };
      visit([], destination, metro.estimatedMinutes, [], 0);
      return {
        station,
        destination,
        metroLeg: metro,
        returnMetroLeg: returnMetro,
        metroArriveAt: stamp(metro.estimatedMinutes),
        date,
        startAt: stamp(0),
        deadline: stamp(budget),
        source: 'sample',
        status: best.length === 0 ? 'no_feasible_stops' : 'planned',
        stops: bestLegs,
        returnLeg: best.length === 0 ? null : {
          from: best[best.length - 1].id,
          to: destination.id,
          travelMinutes: bestBack,
          departAt: stamp(bestElapsed),
          arriveAt: stamp(bestElapsed + bestBack),
        },
        finishAt: best.length === 0 ? null : stamp(bestElapsed + bestBack + returnMetro.estimatedMinutes),
        bufferMinutes: best.length === 0 ? 0 : 10,
        totalMinutes: best.length === 0 ? 0 : bestTotal,
        remainingMinutes: budget - (best.length === 0 ? 0 : bestTotal),
        note: 'Check opening hours, access and weather before travelling. Walking routes may be missing clear sidewalks or pedestrian paths.',
      };
    }

    return { net, stations, places, stationById, routeById, distanceKm, placesAlongRoute, metroRoute, nearby, suggestVisits, autoVisits, suggestStarts, plan };
  }

  // Export for Node verification when imported via require/CommonJS.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createCore, InputError };
    return;
  }

  let ready = null;
  const load = () => {
    ready ||= Promise.all([
      realFetch('network.json').then(r => r.json()),
      realFetch('places.json').then(r => r.json()),
    ]).then(([net, places]) => createCore(net, places));
    return ready;
  };

  window.fetch = async (input, opts = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (!url.pathname.includes('/api/')) return realFetch(input, opts);

    const json = (o, code = 200) => new Response(JSON.stringify(o), {
      status: code,
      headers: { 'Content-Type': 'application/json' },
    });

    try {
      const core = await load();
      const name = url.pathname.split('/api/')[1];
      const q = url.searchParams;
      const method = (opts.method || 'GET').toUpperCase();

      if (name === 'health') return json({ status: 'ok', mode: 'demo' });
      if (name === 'stations') return json(core.stations);
      if (name === 'maps-config') return json({ liveRoutes: false, embedKey: '' });
      if (name === 'metro/routes') {
        return json({ routes: core.net.routes, source: core.net.source, feedExpiration: core.net.feedExpiration });
      }
      if (name === 'metro/route') return json(core.metroRoute(q.get('from') || '', q.get('to') || ''));
      if (name === 'places') {
        const id = q.get('stationId');
        if (!id) return json(core.places);
        const station = core.stationById[id];
        if (!station) return json({ error: 'Unknown stationId.' }, 400);
        return json(core.nearby(station));
      }
      if (name === 'suggest-visits') {
        const minutes = Number(q.get('minutes'));
        const maxWalk = Number(q.get('maxWalkKm') || '0');
        if (!Number.isInteger(minutes) || Number.isNaN(maxWalk)) {
          return json({ error: 'Invalid time or walking limit.' }, 400);
        }
        const tags = (q.get('interests') || '').split(',').filter(Boolean);
        return json(core.autoVisits(q.get('from') || '', q.get('to'), minutes, tags, maxWalk));
      }
      if (name === 'start-options') {
        const minutes = Number(q.get('minutes') || '240');
        const maxWalk = Number(q.get('maxWalkKm') || '0');
        if (!Number.isInteger(minutes) || minutes < 30 || minutes > 720) {
          return json({ error: 'Invalid time budget.' }, 400);
        }
        if (!VALID_WALKS.has(maxWalk)) {
          return json({ error: 'Invalid walking limit.' }, 400);
        }
        const tags = (q.get('interests') || '').split(',').filter(Boolean);
        return json(core.suggestStarts(tags, minutes, maxWalk));
      }
      if (name === 'itineraries') {
        if (method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
        const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          return json({ error: 'Expected a JSON object.' }, 400);
        }
        return json(core.plan(body));
      }
      return json({ error: 'Not found.' }, 404);
    } catch (err) {
      if (err instanceof InputError) return json({ error: err.message }, 400);
      if (err instanceof SyntaxError) return json({ error: 'Invalid JSON.' }, 400);
      return json({ error: 'Unable to complete request.' }, 500);
    }
  };
})();
