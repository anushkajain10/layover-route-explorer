const $ = id => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';
const selected = new Set();
const chosenPlaces = new Set();
const maxVisitStops = 24;
let currentMetroRoute = null;
let activeExplorerRoute = null;
let metroAnimCleanups = [];
let tripAnimCleanups = [];

const fallbackLineColors = {
  'Red': '#ED1C24',
  'Yellow': '#E5A000',
  'Blue': '#0072BC',
  'Green': '#22B24C',
  'Violet': '#702C91',
  'Pink': '#E55A9B',
  'Magenta': '#C6168D',
  'Grey': '#787D82',
  'Airport Express': '#F36F32',
  'Rapid Metro': '#009ED4',
  'Aqua': '#2BA880',
  'Interchange walk': '#6C7A7E'
};
const lineColors = { ...fallbackLineColors };
const prefersReducedMotion = typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const categoryNames = {
  food: 'Food', museum: 'Museums', picnic: 'Picnic spots',
  art: 'Art & culture', history: 'Heritage', outdoors: 'Parks & outdoors',
  cafe: 'Cafés', theatre: 'Theatre & plays', play: 'Play & games', shopping: 'Shopping'
};
function lineColor(name) {
  return lineColors[name] || fallbackLineColors[name] || '#087568';
}
function categoryName(place) {
  return categoryNames[place.category] || categoryNames[place.tags?.[0]] || 'Places';
}
function sourceLink(place) {
  if (!place.sourceUrl) return null;
  const link = el('a', 'map-link', 'Venue information ↗');
  link.href = place.sourceUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
function rankedPlaces(route) {
  const score = item => (item.place.tags || []).filter(tag => selected.has(tag)).length;
  const limit = Number($('walk-limit').value);
  return [...(route.explorePlaces || [])].filter(item => !limit || item.distanceKm * 1.35 <= limit).sort((a, b) =>
    Number(!fitsTime(route, a)) - Number(!fitsTime(route, b)) ||
    score(b) - score(a) || a.distanceKm - b.distanceKm ||
    a.place.visitMinutes - b.place.visitMinutes || a.stationIndex - b.stationIndex);
}
function visitEstimate(item) {
  return item.place.visitMinutes + 2 * Math.max(1, Math.ceil(item.distanceKm * 1.35 / 4 * 60));
}
function fitsTime(route, item) {
  return 2 * route.estimatedMinutes + visitEstimate(item) + 10 <= Number($('duration').value);
}
function updateSelectionCount() {
  const items = (currentMetroRoute?.explorePlaces || []).filter(item => chosenPlaces.has(item.place.id));
  $('selection-count').textContent = chosenPlaces.size + ' stops selected' +
    (items.length ? ' · ' + items.map(item => item.place.name).join(', ') +
      ' · Plan selected stops to check the full timeline' : '');
}
let stations = [];
let stationById = new Map();
let places = [];
let currentPlan = null;
let currentInput = null;
let mapsConfig = { liveRoutes: false, embedKey: '' };
let saved = [];
try {
  const value = JSON.parse(localStorage.getItem('layover-plans') || '[]');
  if (Array.isArray(value)) saved = value.filter(p => p && p.input && Array.isArray(p.input.interests)).slice(0, 20);
} catch { /* Storage may be unavailable. */ }

// Geo helpers (Haversine distance, bearing, nearest station)
function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}
function formatDistance(km) {
  if (!Number.isFinite(km)) return '—';
  if (km < 1) return Math.round(km * 1000) + ' m';
  return km.toFixed(km < 10 ? 2 : 1) + ' km';
}
function compassBearing(lat1, lng1, lat2, lng2) {
  const toRad = d => d * Math.PI / 180;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  const deg = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}
async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}
function todayInDelhi() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  return ['year', 'month', 'day'].map(t => parts.find(p => p.type === t).value).join('-');
}
function nowTimeInDelhi() {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const h = parts.find(p => p.type === 'hour').value;
  const m = parts.find(p => p.type === 'minute').value;
  return (h === '24' ? '00' : h) + ':' + m;
}
function time(stamp) {
  // The API returns Delhi wall time with an explicit offset.
  const [h, m] = stamp.slice(11, 16).split(':').map(Number);
  return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM');
}
function directions(from, to, fromCoords = null, toCoords = null) {
  const url = new URL('https://www.google.com/maps/dir/');
  const origin = fromCoords ? `${fromCoords.lat},${fromCoords.lng}` : from + ', Delhi, India';
  const destination = toCoords ? `${toCoords.lat},${toCoords.lng}` : to + ', Delhi, India';
  url.search = new URLSearchParams({ api: '1', origin, destination, travelmode: 'walking' });
  return url.href;
}
function mapLink(from, to, fromCoords = null, toCoords = null) {
  const link = el('a', 'map-link', 'Directions ↗');
  link.href = directions(from, to, fromCoords, toCoords);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
function placeMapHref(place) {
  const query = (place.lat && place.lng) ? `${place.lat},${place.lng}` : place.name + ', Delhi, India';
  return 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query });
}
function makeGoStopButton(label, targetOpts) {
  const btn = el('button', 'go-stop-btn', label);
  btn.type = 'button';
  btn.addEventListener('click', () => goToStop(targetOpts));
  return btn;
}
function step(marker, stamp, name, detail, terminal = false, from = '', opts = {}) {
  const li = el('li', terminal ? 'terminal' : '');
  li.append(el('span', 'step-dot', marker), el('div', 'step-time', time(stamp)), el('div', 'step-name', name), el('div', 'step-detail', detail));
  const actions = el('div', 'step-actions');
  if (from) actions.append(mapLink(from, name, opts.fromCoords || null, opts.toCoords || null));
  if (opts.goStop) actions.append(makeGoStopButton(opts.goStopLabel || 'Go to Stop →', opts.goStop));
  if (actions.childElementCount) li.append(actions);
  return li;
}

// ---------------------------------------------------------------------------
// Notifications & in-app toasts
// ---------------------------------------------------------------------------
function showToast(title, body, durationMs = 9000) {
  const stack = $('gps-toast-container');
  if (!stack) return;
  const toast = el('div', 'gps-toast');
  const content = el('div');
  content.append(el('strong', '', title), el('p', '', body));
  const close = el('button', '', '✕');
  close.type = 'button';
  close.setAttribute('aria-label', 'Dismiss alert');
  close.addEventListener('click', () => toast.remove());
  toast.append(content, close);
  stack.append(toast);
  if (durationMs > 0) setTimeout(() => toast.remove(), durationMs);
}
function playAlertChime() {
  if (!$('gps-sound')?.checked) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.38);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch { /* Audio may be blocked until user interaction. */ }
}
function fireUserAlert(title, body) {
  showToast(title, body);
  playAlertChime();
  try { navigator.vibrate?.([180, 90, 180]); } catch { /* Optional. */ }
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification(title, { body, tag: 'layover-alert' }); } catch { /* Ignore SW-only restrictions. */ }
  }
}

// ---------------------------------------------------------------------------
// Live GPS tracking & distance alerts
// ---------------------------------------------------------------------------
const gpsState = {
  watchId: null,
  active: false,
  position: null, // { lat, lng, accuracy, timestamp }
  targets: [],    // [{ key, label, lat, lng, type, stationId }]
  targetKey: '',
  firedKeys: new Set() // dedupe per targetKey|radiusM
};

function updateGpsBadge(state, text) {
  const badge = $('gps-status-badge');
  if (!badge) return;
  badge.dataset.state = state;
  badge.textContent = text;
}
function updateNotifyButton() {
  const btn = $('gps-notify-btn');
  if (!btn) return;
  if (!('Notification' in window)) {
    btn.textContent = 'In-app alerts only';
    btn.disabled = true;
    return;
  }
  if (Notification.permission === 'granted') {
    btn.textContent = '✓ Alerts enabled';
    btn.disabled = true;
  } else if (Notification.permission === 'denied') {
    btn.textContent = 'Alerts blocked';
    btn.disabled = true;
  } else {
    btn.textContent = 'Enable alerts';
    btn.disabled = false;
  }
}
function rebuildGpsTargets(preferredTarget = null) {
  const map = new Map();
  const add = (item) => {
    if (!item || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return;
    if (!map.has(item.key)) map.set(item.key, item);
  };
  if (preferredTarget) add(preferredTarget);
  if (activeExplorerRoute) {
    const dest = stationById.get(activeExplorerRoute.to);
    if (dest) add({ key: 'station:' + dest.id, label: dest.name + ' (route destination)', lat: dest.lat, lng: dest.lng, type: 'station', stationId: dest.id });
    for (const id of activeExplorerRoute.stationIds || []) {
      const s = stationById.get(id);
      if (s) add({ key: 'station:' + s.id, label: s.name + ' Metro', lat: s.lat, lng: s.lng, type: 'station', stationId: s.id });
    }
    for (const item of activeExplorerRoute.explorePlaces || []) {
      const p = item.place;
      add({ key: 'place:' + p.id, label: p.name + ' (near ' + item.station.name + ')', lat: p.lat, lng: p.lng, type: 'place', stationId: item.station.id });
    }
  }
  if (currentPlan?.stops?.length) {
    for (const s of currentPlan.stops) {
      const p = s.place;
      if (p) add({ key: 'place:' + p.id, label: p.name + ' (planned stop)', lat: p.lat, lng: p.lng, type: 'place', stationId: p.stationIds?.[0] || '' });
    }
  }
  const destSelect = $('destination')?.value || $('metro-to')?.value;
  if (destSelect && stationById.has(destSelect)) {
    const s = stationById.get(destSelect);
    add({ key: 'station:' + s.id, label: s.name + ' Metro', lat: s.lat, lng: s.lng, type: 'station', stationId: s.id });
  }
  gpsState.targets = [...map.values()];
  const select = $('gps-target');
  if (!select) return;
  const previous = preferredTarget?.key || gpsState.targetKey || select.value;
  select.replaceChildren();
  if (!gpsState.targets.length) {
    const opt = el('option', '', 'Choose a route or stop first');
    opt.value = '';
    select.append(opt);
    gpsState.targetKey = '';
  } else {
    for (const t of gpsState.targets) {
      const opt = el('option', '', t.label);
      opt.value = t.key;
      select.append(opt);
    }
    gpsState.targetKey = map.has(previous) ? previous : gpsState.targets[0].key;
    select.value = gpsState.targetKey;
  }
  updateGpsUI();
}
function activeGpsTarget() {
  return gpsState.targets.find(t => t.key === gpsState.targetKey) || null;
}
function updateGpsUI() {
  if (!gpsState.position) return;
  const { lat, lng, accuracy } = gpsState.position;
  $('gps-metrics').hidden = false;
  $('gps-acc-val').textContent = '±' + Math.round(accuracy) + ' m';
  $('gps-coords-val').textContent = lat.toFixed(4) + ', ' + lng.toFixed(4);
  const target = activeGpsTarget();
  if (!target) {
    $('gps-dist-val').textContent = '—';
    $('gps-dist-label').textContent = 'Select a target stop';
    $('gps-eta-val').textContent = '—';
    $('gps-dir-label').textContent = 'Est. walk · direction';
    return;
  }
  const km = haversineKm(lat, lng, target.lat, target.lng);
  const walkMin = Math.max(1, Math.ceil(km * 1.35 / 4 * 60));
  const dir = compassBearing(lat, lng, target.lat, target.lng);
  const radiusM = Number($('gps-radius').value || 500);
  const distM = km * 1000;
  $('gps-dist-val').textContent = formatDistance(km);
  $('gps-dist-label').textContent = distM <= radiusM ? 'Inside alert radius · ' + target.label : 'To ' + target.label;
  $('gps-eta-val').textContent = distM < 60 ? 'Arrived!' : walkMin + ' min walk';
  $('gps-dir-label').textContent = 'Heading ' + dir + ' · straight-line est.';

  const alertId = target.key + '|' + radiusM;
  if (distM <= radiusM && !gpsState.firedKeys.has(alertId)) {
    gpsState.firedKeys.add(alertId);
    const title = distM < 80 ? 'Arrived at ' + target.label : 'Approaching ' + target.label;
    const body = `You are ${formatDistance(km)} away (alert radius: ${radiusM >= 1000 ? (radiusM / 1000) + ' km' : radiusM + ' m'}).`;
    fireUserAlert(title, body);
    $('gps-message').textContent = 'Alert sent: ' + title + ' · ' + body;
  } else if (distM > radiusM + 150 && gpsState.firedKeys.has(alertId)) {
    // Hysteresis: re-arm only after moving clearly outside threshold.
    gpsState.firedKeys.delete(alertId);
  }
}
function handleGpsError(err) {
  const msgs = {
    1: 'Location permission denied. Allow location access in browser settings and try again.',
    2: 'Could not determine your position. Move to an open area or check device GPS.',
    3: 'GPS request timed out. Please try again.'
  };
  const msg = msgs[err.code] || err.message || 'Location error.';
  updateGpsBadge('error', '● GPS error');
  $('gps-message').textContent = msg;
  return msg;
}
function stopGpsTracking() {
  if (gpsState.watchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(gpsState.watchId);
  }
  gpsState.watchId = null;
  gpsState.active = false;
  $('gps-toggle').textContent = '◎ Start live GPS';
  updateGpsBadge('idle', '● GPS off');
  $('gps-message').textContent = 'Live GPS stopped. Location stays strictly on this device.';
}
function startGpsTracking() {
  if (!navigator.geolocation) {
    updateGpsBadge('error', '● Unavailable');
    $('gps-message').textContent = 'This browser does not support Geolocation.';
    return;
  }
  if (!window.isSecureContext && !['localhost', '127.0.0.1'].includes(location.hostname)) {
    updateGpsBadge('error', '● HTTPS needed');
    $('gps-message').textContent = 'Live GPS requires HTTPS (or localhost). Open the deployed HTTPS link on your phone to track position.';
    return;
  }
  if (gpsState.active) { stopGpsTracking(); return; }
  gpsState.active = true;
  $('gps-toggle').textContent = '■ Stop live GPS';
  updateGpsBadge('acquiring', '● Acquiring GPS…');
  $('gps-message').textContent = 'Waiting for your device location…';
  gpsState.watchId = navigator.geolocation.watchPosition(
    pos => {
      gpsState.position = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy || 0,
        timestamp: pos.timestamp
      };
      updateGpsBadge('active', '● GPS live');
      const target = activeGpsTarget();
      if (target) {
        $('gps-message').textContent = `Tracking ${target.label}. You'll get an alert within ${Number($('gps-radius').value) >= 1000 ? (Number($('gps-radius').value) / 1000) + ' km' : $('gps-radius').value + ' m'}.`;
      } else {
        $('gps-message').textContent = 'GPS active. Pick a route or stop to receive arrival distance alerts.';
      }
      updateGpsUI();
    },
    err => {
      handleGpsError(err);
      if (err.code === 1) stopGpsTracking();
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
  );
}

// Head-back reminder timer for active itineraries
let headbackFiredFor = '';
function checkHeadbackReminder() {
  if (!$('headback-toggle')?.checked) return;
  if (!currentPlan || currentPlan.status !== 'planned' || !currentPlan.finishAt) return;
  // Determine when to leave the last stop or start heading back
  const returnLeg = currentPlan.returnMetroLeg;
  const finishMs = Date.parse(currentPlan.finishAt);
  if (!Number.isFinite(finishMs)) return;
  const returnMins = (returnLeg?.estimatedMinutes || 0) + 10;
  const leaveMs = finishMs - returnMins * 60000;
  const remindMs = leaveMs - 15 * 60000;
  const now = Date.now();
  const key = currentPlan.startAt + '|' + currentPlan.finishAt;
  if (now >= remindMs && now < leaveMs + 5 * 60000 && headbackFiredFor !== key) {
    headbackFiredFor = key;
    fireUserAlert('Head-back reminder',
      `About 15 min until you should head back to ${currentPlan.station.name} (target return ${time(currentPlan.finishAt)}).`);
  }
}
setInterval(checkHeadbackReminder, 30000);

// ---------------------------------------------------------------------------
// Route-based animated metro visualizer
// ---------------------------------------------------------------------------
function clearCleanups(list) {
  while (list.length) {
    try { list.pop()(); } catch { /* Ignore cleanup error. */ }
  }
}

function buildRouteSegments(route) {
  const ids = route.stationIds || [];
  const legs = route.legs || [];
  const segments = [];
  const transferAt = new Map();
  let idx = 0;
  for (let l = 0; l < legs.length; l++) {
    const leg = legs[l];
    if (leg.type === 'transfer') {
      const nextLeg = legs.slice(l + 1).find(x => x.type !== 'transfer');
      transferAt.set(idx, {
        seconds: leg.seconds || 300,
        fromLine: segments.length ? segments[segments.length - 1].line : '',
        toLine: nextLeg?.line || 'Next line'
      });
      continue;
    }
    const hops = Math.max(1, (leg.stations?.length || 2) - 1);
    const hopSec = Math.max(30, (leg.seconds || 120) / hops);
    for (let h = 0; h < hops; h++) {
      const fromId = ids[idx];
      const toId = ids[idx + 1];
      if (!fromId || !toId) break;
      segments.push({
        fromId,
        toId,
        fromStation: stationById.get(fromId),
        toStation: stationById.get(toId),
        line: leg.line || 'Metro',
        color: lineColor(leg.line),
        type: leg.type === 'walk' ? 'walk' : 'ride',
        seconds: hopSec
      });
      idx++;
    }
  }
  return { ids, segments, transferAt };
}

function createMetroAnimation(route, options = {}) {
  const cleanupList = options.cleanupList || metroAnimCleanups;
  const autoPlay = options.autoPlay !== false && !prefersReducedMotion;
  const { ids, segments, transferAt } = buildRouteSegments(route);

  const card = el('div', 'metro-anim-card');
  const fromSt = stationById.get(route.from);
  const toSt = stationById.get(route.to);
  const totalStations = ids.length;
  const totalSec = Math.max(1, segments.reduce((sum, s) => sum + s.seconds, 0));

  // Header + line pills
  const top = el('div', 'metro-anim-top');
  const titleWrap = el('div');
  titleWrap.append(
    el('div', 'metro-anim-title', (fromSt?.name || route.from) + ' → ' + (toSt?.name || route.to)),
    el('div', 'metro-anim-sub',
      totalStations <= 1 ? 'Same station selected · No metro ride needed' :
      `${totalStations} stops · ${Math.max(0, transferAt.size)} interchange${transferAt.size === 1 ? '' : 's'} · ~${route.estimatedMinutes} min estimated`)
  );
  const pills = el('div', 'line-pills');
  const seenLines = new Set();
  for (const seg of segments) {
    if (seenLines.has(seg.line)) continue;
    seenLines.add(seg.line);
    const pill = el('span', 'line-pill');
    const swatch = el('span', 'line-swatch');
    swatch.style.background = seg.color;
    pill.append(swatch, document.createTextNode(seg.line));
    pills.append(pill);
  }
  top.append(titleWrap, pills);
  card.append(top);

  if (segments.length === 0) {
    const empty = el('p', 'muted', 'You are already at ' + (fromSt?.name || 'this station') + '. Use GPS tracking below for walking distance to nearby places.');
    card.append(empty);
    return card;
  }

  // Compute geographic projection from real lat/lng coordinates
  const W = 720, H = 260, PAD = 38;
  const routeStations = ids.map(id => stationById.get(id)).filter(Boolean);
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const s of routeStations) {
    if (s.lat < minLat) minLat = s.lat;
    if (s.lat > maxLat) maxLat = s.lat;
    if (s.lng < minLng) minLng = s.lng;
    if (s.lng > maxLng) maxLng = s.lng;
  }
  const cosLat = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
  const spanLng = Math.max(0.008, (maxLng - minLng) * cosLat);
  const spanLat = Math.max(0.008, maxLat - minLat);
  const scale = Math.min((W - PAD * 2) / spanLng, (H - PAD * 2) / spanLat);
  const midLng = (minLng + maxLng) / 2;
  const midLat = (minLat + maxLat) / 2;
  const project = (lat, lng) => ({
    x: W / 2 + (lng - midLng) * cosLat * scale,
    y: H / 2 - (lat - midLat) * scale
  });

  // Build SVG map
  const svgWrap = el('div', 'metro-svg-wrap');
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Animated Delhi Metro route from ${fromSt?.name} to ${toSt?.name}` });

  // Subtle background grid lines for geographic feel
  for (let gx = 60; gx < W; gx += 60) {
    svg.append(svgEl('line', { x1: gx, y1: 0, x2: gx, y2: H, stroke: '#e1ebe4', 'stroke-width': 1 }));
  }
  for (let gy = 52; gy < H; gy += 52) {
    svg.append(svgEl('line', { x1: 0, y1: gy, x2: W, y2: gy, stroke: '#e1ebe4', 'stroke-width': 1 }));
  }

  // Subtle background network stations within bounding box
  const routeIdSet = new Set(ids);
  for (const s of stations) {
    if (routeIdSet.has(s.id)) continue;
    const p = project(s.lat, s.lng);
    if (p.x < 10 || p.x > W - 10 || p.y < 10 || p.y > H - 10) continue;
    svg.append(svgEl('circle', { cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: 2.2, fill: '#b8cdc0', opacity: 0.6 }));
  }

  // Base dimmed track + active progress track per segment
  const segCoords = segments.map(seg => ({
    ...seg,
    p1: project(seg.fromStation.lat, seg.fromStation.lng),
    p2: project(seg.toStation.lat, seg.toStation.lng)
  }));
  const activeLines = [];
  for (const seg of segCoords) {
    const baseAttrs = {
      x1: seg.p1.x.toFixed(1), y1: seg.p1.y.toFixed(1),
      x2: seg.p2.x.toFixed(1), y2: seg.p2.y.toFixed(1),
      stroke: seg.color,
      'stroke-width': seg.type === 'walk' ? 3 : 6,
      'stroke-linecap': 'round',
      opacity: seg.type === 'walk' ? 0.45 : 0.28
    };
    if (seg.type === 'walk') baseAttrs['stroke-dasharray'] = '6 5';
    svg.append(svgEl('line', baseAttrs));

    const active = svgEl('line', {
      x1: seg.p1.x.toFixed(1), y1: seg.p1.y.toFixed(1),
      x2: seg.p1.x.toFixed(1), y2: seg.p1.y.toFixed(1),
      stroke: seg.color,
      'stroke-width': seg.type === 'walk' ? 3.5 : 6.5,
      'stroke-linecap': 'round'
    });
    if (seg.type === 'walk') active.setAttribute('stroke-dasharray', '6 5');
    svg.append(active);
    activeLines.push(active);
  }

  // Station dots & labels
  const stationDots = [];
  const projectedStops = ids.map(id => project(stationById.get(id).lat, stationById.get(id).lng));
  for (let i = 0; i < ids.length; i++) {
    const s = stationById.get(ids[i]);
    const pt = projectedStops[i];
    const isStart = i === 0;
    const isEnd = i === ids.length - 1;
    const isTransfer = transferAt.has(i);
    const strokeColor = isStart ? '#155b4e' : isEnd ? '#0d443a' : (segments[Math.min(i, segments.length - 1)]?.color || '#155b4e');
    const r = isStart || isEnd ? 8 : isTransfer ? 6.5 : 4.2;
    const circle = svgEl('circle', {
      cx: pt.x.toFixed(1), cy: pt.y.toFixed(1), r,
      fill: isStart || isEnd ? strokeColor : '#fff',
      stroke: strokeColor,
      'stroke-width': isTransfer ? 3 : 2.2,
      style: 'cursor:pointer'
    });
    const title = svgEl('title');
    title.textContent = s.name + (isTransfer ? ' (Interchange)' : isStart ? ' (Start)' : isEnd ? ' (Destination)' : '');
    circle.append(title);
    circle.addEventListener('click', () => jumpToStop(i));
    svg.append(circle);
    stationDots.push(circle);

    // Label start, end, and interchange stations cleanly
    if (isStart || isEnd || isTransfer) {
      const textY = pt.y < H / 2 ? pt.y - 13 : pt.y + 19;
      const anchor = pt.x < 95 ? 'start' : pt.x > W - 95 ? 'end' : 'middle';
      const label = svgEl('text', {
        x: pt.x.toFixed(1), y: Math.max(15, Math.min(H - 8, textY)).toFixed(1),
        'text-anchor': anchor,
        'font-size': isStart || isEnd ? 11.5 : 10,
        'font-weight': isStart || isEnd ? 750 : 650,
        fill: '#17352f',
        stroke: '#f8fbf6',
        'stroke-width': 3.5,
        'paint-order': 'stroke'
      });
      label.textContent = s.name;
      svg.append(label);
    }
  }


  // Animated train marker
  const trainGroup = svgEl('g');
  const trainPulse = svgEl('circle', { r: 10, fill: segCoords[0].color, opacity: 0.45, class: 'train-pulse' });
  const trainBody = svgEl('circle', { r: 8.5, fill: '#155b4e', stroke: '#fff', 'stroke-width': 2.5 });
  const trainIcon = svgEl('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 9, fill: '#fff', 'font-weight': 800 });
  trainIcon.textContent = 'M';
  trainGroup.append(trainPulse, trainBody, trainIcon);
  svg.append(trainGroup);

  svgWrap.append(svg);
  const legend = el('div', 'metro-map-legend');
  for (const [col, txt] of [['#155b4e', 'Train'], ['#6C7A7E', 'Walk transfer']]) {
    const item = el('span', 'legend-item');
    const dot = el('span', 'legend-dot');
    dot.style.background = col;
    item.append(dot, document.createTextNode(txt));
    legend.append(item);
  }
  svgWrap.append(legend);
  card.append(svgWrap);

  // Live status banner + progress bar
  const banner = el('div', 'metro-live-banner');
  const statusEl = el('div', 'metro-live-status');
  const statusDot = el('span', 'line-swatch');
  const statusText = el('span', '', 'Ready to depart from ' + fromSt.name);
  statusEl.append(statusDot, statusText);
  const metaEl = el('div', 'metro-live-meta', `Stop 1 / ${totalStations} · ~${route.estimatedMinutes} min left`);
  banner.append(statusEl, metaEl);
  card.append(banner);

  const track = el('div', 'metro-progress-track');
  const fill = el('div', 'metro-progress-fill');
  track.append(fill);
  card.append(track);

  // Controls
  const controls = el('div', 'metro-controls');
  const playBtn = el('button', 'primary', autoPlay ? '⏸ Pause' : '▶ Play');
  playBtn.type = 'button';
  const replayBtn = el('button', 'outline', '↺ Replay');
  replayBtn.type = 'button';
  const prevBtn = el('button', 'outline', '◀ Prev');
  prevBtn.type = 'button';
  const nextBtn = el('button', 'outline', 'Next ▶');
  nextBtn.type = 'button';
  const scrubber = el('input', 'metro-scrubber');
  scrubber.type = 'range';
  scrubber.min = '0';
  scrubber.max = String(totalStations - 1);
  scrubber.step = '0.01';
  scrubber.value = '0';
  scrubber.setAttribute('aria-label', 'Scrub metro route animation');

  let speed = 1;
  const speedBtns = [1, 2, 4].map(mult => {
    const b = el('button', 'outline metro-speed-btn', mult + '×');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(mult === speed));
    b.addEventListener('click', () => {
      speed = mult;
      speedBtns.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    });
    return b;
  });
  controls.append(playBtn, replayBtn, prevBtn, nextBtn, scrubber, ...speedBtns);
  card.append(controls);

  // Scrollable stop-by-stop strip
  const strip = el('div', 'stop-strip');
  const stopChips = ids.map((id, i) => {
    const s = stationById.get(id);
    const chip = el('button', 'stop-chip' + (transferAt.has(i) ? ' transfer' : ''), '');
    chip.type = 'button';
    const dot = el('span', 'stop-chip-dot');
    dot.style.background = segCoords[Math.min(i, segCoords.length - 1)]?.color || '#155b4e';
    chip.append(dot, document.createTextNode(s.name + (transferAt.has(i) ? ' ⇄' : '')));
    chip.addEventListener('click', () => jumpToStop(i));
    strip.append(chip);
    return chip;
  });
  card.append(strip);

  // Animation engine (proportional to real leg durations, target ~14s at 1x)
  const cumSec = [0];
  for (const s of segCoords) cumSec.push(cumSec[cumSec.length - 1] + s.seconds);
  const animDurationMs = Math.max(7000, Math.min(20000, segments.length * 1150));

  let progress = 0; // 0..1 across cumSec
  let playing = false;
  let rafId = null;
  let lastTs = 0;

  function renderAtProgress(p) {
    progress = Math.max(0, Math.min(1, p));
    const tSec = progress * totalSec;
    let segIdx = segCoords.length - 1;
    for (let i = 0; i < segCoords.length; i++) {
      if (tSec <= cumSec[i + 1] || i === segCoords.length - 1) { segIdx = i; break; }
    }
    const seg = segCoords[segIdx];
    const localT = Math.max(0, Math.min(1, (tSec - cumSec[segIdx]) / Math.max(1, seg.seconds)));
    const tx = seg.p1.x + (seg.p2.x - seg.p1.x) * localT;
    const ty = seg.p1.y + (seg.p2.y - seg.p1.y) * localT;

    // Update drawn active lines
    for (let i = 0; i < activeLines.length; i++) {
      const s = segCoords[i];
      if (i < segIdx) {
        activeLines[i].setAttribute('x2', s.p2.x.toFixed(1));
        activeLines[i].setAttribute('y2', s.p2.y.toFixed(1));
      } else if (i === segIdx) {
        activeLines[i].setAttribute('x2', tx.toFixed(1));
        activeLines[i].setAttribute('y2', ty.toFixed(1));
      } else {
        activeLines[i].setAttribute('x2', s.p1.x.toFixed(1));
        activeLines[i].setAttribute('y2', s.p1.y.toFixed(1));
      }
    }

    // Move train marker
    trainPulse.setAttribute('cx', tx.toFixed(1));
    trainPulse.setAttribute('cy', ty.toFixed(1));
    trainPulse.setAttribute('fill', seg.color);
    trainBody.setAttribute('cx', tx.toFixed(1));
    trainBody.setAttribute('cy', ty.toFixed(1));
    trainBody.setAttribute('fill', seg.color);
    trainIcon.setAttribute('x', tx.toFixed(1));
    trainIcon.setAttribute('y', ty.toFixed(1));
    trainIcon.textContent = seg.type === 'walk' ? 'W' : 'M';

    // Update status readout & progress
    const currentIdx = localT > 0.85 ? segIdx + 1 : segIdx;
    const remainMin = Math.max(0, Math.ceil(((1 - progress) * totalSec) / 60));
    statusDot.style.background = seg.color;
    if (progress >= 0.999) {
      statusText.textContent = `Arrived at ${toSt.name}!`;
    } else if (progress <= 0.001) {
      statusText.textContent = `Departing ${fromSt.name} · ${seg.line}`;
    } else if (transferAt.has(segIdx) && localT < 0.2) {
      const tr = transferAt.get(segIdx);
      statusText.textContent = `Change lines at ${seg.fromStation.name} → ${tr.toLine} (~${Math.ceil(tr.seconds / 60)} min)`;
    } else if (seg.type === 'walk') {
      statusText.textContent = `Interchange walk: ${seg.fromStation.name} → ${seg.toStation.name}`;
    } else {
      statusText.textContent = `${seg.line}: ${seg.fromStation.name} → ${seg.toStation.name}`;
    }
    metaEl.textContent = `Stop ${Math.min(totalStations, currentIdx + 1)} / ${totalStations} · ${remainMin > 0 ? '~' + remainMin + ' min left' : 'Complete'}`;
    fill.style.width = (progress * 100).toFixed(1) + '%';
    fill.style.background = seg.color;
    scrubber.value = (segIdx + localT).toFixed(2);

    // Highlight stop chips
    stopChips.forEach((chip, i) => {
      chip.classList.toggle('current', i === currentIdx);
      chip.classList.toggle('visited', i < currentIdx);
    });
    const activeChip = stopChips[currentIdx];
    if (activeChip && strip.scrollWidth > strip.clientWidth) {
      const left = activeChip.offsetLeft - strip.clientWidth / 2 + activeChip.clientWidth / 2;
      strip.scrollLeft = Math.max(0, left);
    }
  }

  function tick(ts) {
    if (!playing) return;
    if (!lastTs) lastTs = ts;
    const dt = ts - lastTs;
    lastTs = ts;
    const next = progress + (dt * speed) / animDurationMs;
    if (next >= 1) {
      renderAtProgress(1);
      stop();
      return;
    }
    renderAtProgress(next);
    rafId = requestAnimationFrame(tick);
  }
  function start() {
    if (playing) return;
    if (progress >= 0.999) progress = 0;
    playing = true;
    lastTs = 0;
    playBtn.textContent = '⏸ Pause';
    rafId = requestAnimationFrame(tick);
  }
  function stop() {
    playing = false;
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = null;
    playBtn.textContent = '▶ Play';
  }
  function jumpToStop(stopIndex) {
    stop();
    const clamped = Math.max(0, Math.min(totalStations - 1, stopIndex));
    renderAtProgress(cumSec[clamped] / totalSec);
  }

  playBtn.addEventListener('click', () => (playing ? stop() : start()));
  replayBtn.addEventListener('click', () => { stop(); renderAtProgress(0); start(); });
  prevBtn.addEventListener('click', () => jumpToStop(Math.max(0, Math.floor(Number(scrubber.value) - 0.05))));
  nextBtn.addEventListener('click', () => jumpToStop(Math.min(totalStations - 1, Math.floor(Number(scrubber.value) + 1.05))));
  scrubber.addEventListener('input', () => {
    stop();
    const val = Number(scrubber.value);
    const i = Math.min(segCoords.length - 1, Math.floor(val));
    const frac = Math.max(0, Math.min(1, val - i));
    const sec = cumSec[i] + frac * segCoords[i].seconds;
    renderAtProgress(sec / totalSec);
  });

  cleanupList.push(() => {
    stop();
  });

  renderAtProgress(0);
  if (autoPlay) start();
  return card;
}

// ---------------------------------------------------------------------------
// Metro leg list (color-coded with real DMRC colors)
// ---------------------------------------------------------------------------
function metroLegList(route) {
  const list = el('div', 'metro-leg-list');
  if (!route.legs.length) list.append(el('p', 'muted', 'Start and destination are the same station.'));
  for (const leg of route.legs) {
    const isTransfer = leg.type === 'transfer';
    const description = isTransfer ? 'Change lines at ' + leg.station :
      leg.line + ' · ' + leg.stations.join(' → ');
    const row = el('p', 'metro-leg-colored' + (isTransfer ? ' transfer' : ''),
      description + ' · ' + Math.ceil(leg.seconds / 60) + ' min');
    row.style.borderLeftColor = isTransfer ? '#6C7A7E' : lineColor(leg.line);
    list.append(row);
  }
  return list;
}

function routeStationList(route) {
  const details = el('details', 'route-places');
  const ids = route.stationIds || [];
  details.append(el('summary', '', 'Stations and metro lines · ' + ids.length + ' stops'));
  const list = el('ul', 'route-place-list');
  for (const id of ids) {
    const station = stationById.get(id);
    if (!station) continue;
    const names = (station.lines || []).map(line =>
      line === 'Rapid Metro' ? line : line === 'Airport Express' ? line : line + ' Line');
    const row = el('li', 'route-place');
    row.append(el('strong', '', station.name),
      el('span', 'muted', names.length ? 'Metro: ' + names.join(' · ') : 'Metro line information unavailable'));
    list.append(row);
  }
  details.append(list);
  return details;
}

// ---------------------------------------------------------------------------
// Core "Go to Stop" flow & Metro Route Explorer
// ---------------------------------------------------------------------------
let metroRequest = 0;
async function findMetroRoute(fromId, toId, preferredGpsTarget = null, autoPlay = true) {
  const request = ++metroRequest;
  clearCleanups(metroAnimCleanups);
  const root = $('metro-result');
  root.replaceChildren(el('p', 'muted', 'Finding route…'));
  try {
    const route = await api('/api/metro/route?' + new URLSearchParams({ from: fromId, to: toId }));
    if (request !== metroRequest) return;
    root.replaceChildren();
    if (route.status !== 'planned') {
      root.append(el('p', 'error', 'No route found in this snapshot.'));
      return;
    }
    activeExplorerRoute = route;
    const summary = el('p', 'step-name',
      'Estimated ride and transfer time · ' + route.estimatedMinutes + ' min · ' + route.stationIds.length + ' stops');
    root.append(summary);
    root.append(createMetroAnimation(route, { cleanupList: metroAnimCleanups, autoPlay }));
    root.append(metroLegList(route));
    root.append(routeStationList(route));
    const planBetween = el('button', 'primary', 'Plan an outing between these stations →');
    planBetween.type = 'button';
    planBetween.addEventListener('click', () => {
      $('station').value = route.from;
      $('destination').value = route.to === route.from ? '' : route.to;
      chosenPlaces.clear();
      previewMetro();
      $('planner').scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    });
    root.append(planBetween, routePlacesList(route, true, false));
    const dest = stationById.get(toId);
    const fallbackTarget = dest ? { key: 'station:' + dest.id, label: dest.name + ' (route destination)', lat: dest.lat, lng: dest.lng, type: 'station', stationId: dest.id } : null;
    rebuildGpsTargets(preferredGpsTarget || fallbackTarget);
  } catch (err) {
    if (request === metroRequest) root.replaceChildren(el('p', 'error', err.message));
  }
}

async function goToStop({ fromStationId, toStationId, place = null } = {}) {
  const targetStation = toStationId || place?.stationIds?.[0];
  if (!targetStation || !stationById.has(targetStation)) return;
  let origin = fromStationId;
  if (!origin || !stationById.has(origin)) {
    origin = $('station').value || $('metro-from').value || 'central-secretariat';
  }
  $('metro-from').value = origin;
  $('metro-to').value = targetStation;
  $('metro').scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  const formCard = $('metro-form');
  formCard.classList.remove('route-pulse');
  void formCard.offsetWidth;
  formCard.classList.add('route-pulse');

  const gpsTarget = place
    ? { key: 'place:' + place.id, label: place.name + ' (stop: ' + (stationById.get(targetStation)?.name || targetStation) + ')', lat: place.lat, lng: place.lng, type: 'place', stationId: targetStation }
    : { key: 'station:' + targetStation, label: (stationById.get(targetStation)?.name || targetStation) + ' Metro', lat: stationById.get(targetStation).lat, lng: stationById.get(targetStation).lng, type: 'station', stationId: targetStation };
  await findMetroRoute(origin, targetStation, gpsTarget);
}

// ---------------------------------------------------------------------------
// Route places & Trip planner
// ---------------------------------------------------------------------------
function routePlacesList(route, expanded = true, selectable = false) {
  const details = el('details', 'route-places');
  details.open = expanded;
  const suggestions = selectable ? rankedPlaces(route) : (route.explorePlaces || []);
  const intermediate = suggestions.filter(item => item.position === 'intermediate');
  details.append(el('summary', '', (selectable ? 'Recommended places · ' : 'Places along this route · ') + suggestions.length));
  if (selectable && suggestions.length) {
    const top = el('button', 'outline', 'Auto-fill available time');
    top.type = 'button';
    top.addEventListener('click', async () => {
      $('form-error').hidden = true;
      top.disabled = true;
      top.textContent = 'Finding stops…';
      try {
        const result = await api('/api/suggest-visits?' + new URLSearchParams({
          from: route.from, to: $('destination').value, minutes: $('duration').value,
          maxWalkKm: $('walk-limit').value, interests: [...selected].join(',')
        }));
        if (currentMetroRoute !== route) return;
        chosenPlaces.clear();
        for (const id of result.placeIds) chosenPlaces.add(id);
        if (!chosenPlaces.size) {
          $('form-error').textContent = 'No stops fit this time estimate. Increase available time or change the area.';
          $('form-error').hidden = false;
        }
        if (!$('destination').value && result.destinationStationId !== route.to) {
          $('destination').value = result.destinationStationId;
          await previewMetro();
        } else {
          renderTripRoute(route);
        }
      } catch (err) {
        $('form-error').textContent = err.message;
        $('form-error').hidden = false;
      } finally {
        top.disabled = false;
        top.textContent = 'Auto-fill available time';
      }
    });
    details.append(top);
  }
  const stationSearch = el('details', 'station-search');
  stationSearch.append(el('summary', '', 'Search near each intermediate station'));
  const stationList = el('ul', 'route-place-list');
  for (const id of (route.stationIds || []).slice(1, -1)) {
    const station = stationById.get(id);
    if (!station) continue;
    const row = el('li', 'route-place');
    const link = el('a', 'map-link', 'Find nearby places ↗');
    link.href = 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query: 'tourist attractions near ' + station.name + ' metro station Delhi NCR' });
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const goBtn = makeGoStopButton('Go to Stop →', { fromStationId: route.from, toStationId: station.id });
    const acts = el('div', 'route-place-actions');
    acts.append(goBtn, link);
    row.append(el('strong', '', station.name), acts);
    stationList.append(row);
  }
  if (stationList.childElementCount) stationSearch.append(stationList);
  if (!suggestions.length) {
    details.append(el('p', 'muted', selectable && (route.explorePlaces || []).length ?
      'No places match the walking limit. Try a longer limit.' : 'No curated places near these stations yet.'));
    if (stationList.childElementCount) details.append(stationSearch);
    return details;
  }
  details.append(el('p', 'note', selectable ?
    'Ranked by your interests, station distance and available time. Distances are approximate.' :
    intermediate.length + ' near intermediate stations. Distances are approximate straight-line distances. Check walking directions and opening hours.'));
  const list = el('ul', 'route-place-list');
  for (const item of selectable ? rankedPlaces(route) : suggestions) {
    const row = el('li', 'route-place');
    const position = item.position === 'intermediate' ? 'On the way' : item.position === 'start' ? 'Near start' : 'Near destination';
    const matches = item.place.tags.filter(tag => selected.has(tag));
    row.append(el('span', 'category-badge', categoryName(item.place)), el('strong', '', item.place.name),
      el('div', 'muted', position + ' · ' + item.station.name + ' · ~' + item.distanceKm + ' km'),
      el('div', 'muted', item.place.visitMinutes + ' min visit · ' +
        (matches.length ? 'Matches ' + matches.map(tag => categoryNames[tag] || tag).join(', ') : 'Near a station on your route') +
        (selectable ? (fitsTime(route, item) ? ' · Fits time estimate' : ' · May exceed time') : '')));
    if (item.place.description) row.append(el('p', 'muted', item.place.description));
    const actions = el('div', 'route-place-actions');
    const goStop = makeGoStopButton('Go to Stop →', { fromStationId: route.from, toStationId: item.station.id, place: item.place });
    const map = el('a', 'map-link', 'View on Maps ↗');
    map.href = placeMapHref(item.place);
    map.target = '_blank';
    map.rel = 'noopener noreferrer';
    const isChosen = chosenPlaces.has(item.place.id);
    const plan = el('button', 'outline', selectable ? (isChosen ? 'Remove stop' : 'Add stop') : 'Plan this place');
    plan.type = 'button';
    if (selectable) {
      plan.setAttribute('aria-pressed', String(isChosen));
      plan.disabled = !isChosen && chosenPlaces.size >= maxVisitStops;
    }
    plan.addEventListener('click', () => {
      if (selectable) {
        if (chosenPlaces.has(item.place.id)) chosenPlaces.delete(item.place.id);
        else if (chosenPlaces.size < maxVisitStops) chosenPlaces.add(item.place.id);
        renderTripRoute(route);
        return;
      }
      $('station').value = route.from;
      $('destination').value = item.station.id === route.from ? '' : item.station.id;
      chosenPlaces.clear();
      chosenPlaces.add(item.place.id);
      previewMetro();
      $('planner').scrollIntoView();
      $('destination').focus({ preventScroll: true });
    });
    actions.append(goStop, plan, map);
    const source = sourceLink(item.place);
    if (source) actions.append(source);
    row.append(actions);
    list.append(row);
  }
  details.append(list);
  if (stationList.childElementCount) details.append(stationSearch);
  return details;
}
let previewRequest = 0;
function renderTripRoute(route) {
  clearCleanups(tripAnimCleanups);
  const root = $('trip-metro-preview');
  const directionsEl = el('details', 'return-route');
  directionsEl.append(el('summary', '', 'View metro directions'), metroLegList(route));
  const animBtn = el('button', 'outline trip-anim-toggle', '▶ Animate route on map');
  animBtn.type = 'button';
  const animHolder = el('div');
  animBtn.addEventListener('click', () => {
    if (animHolder.childElementCount) {
      clearCleanups(tripAnimCleanups);
      animHolder.replaceChildren();
      animBtn.textContent = '▶ Animate route on map';
      return;
    }
    animHolder.append(createMetroAnimation(route, { cleanupList: tripAnimCleanups, autoPlay: true }));
    animBtn.textContent = 'Hide route animation';
  });
  root.replaceChildren(
    el('p', 'step-name', 'Metro route · ' + route.estimatedMinutes + ' min estimated'),
    ...(route.legs.length ? [animBtn, animHolder] : []),
    directionsEl,
    routePlacesList(route, true, true)
  );
  updateSelectionCount();
}
async function previewMetro() {
  const request = ++previewRequest;
  clearCleanups(tripAnimCleanups);
  const root = $('trip-metro-preview');
  currentMetroRoute = null;
  const from = $('station').value, to = $('destination').value || from;
  root.replaceChildren();
  if (!from || !to) return;
  root.append(el('p', 'muted', 'Finding metro route…'));
  try {
    const route = await api('/api/metro/route?' + new URLSearchParams({ from, to }));
    if (request !== previewRequest) return;
    root.replaceChildren();
    if (route.status !== 'planned') { root.append(el('p', 'error', 'No metro route found.')); return; }
    currentMetroRoute = route;
    const valid = new Set(rankedPlaces(route).map(item => item.place.id));
    for (const id of chosenPlaces) if (!valid.has(id)) chosenPlaces.delete(id);
    renderTripRoute(route);
  } catch (err) { if (request === previewRequest) root.replaceChildren(el('p', 'error', err.message)); }
}
function renderPlan(plan, input) {
  currentPlan = plan;
  currentInput = input;
  headbackFiredFor = '';
  const root = $('result');
  root.replaceChildren();
  $('save-plan').disabled = plan.status !== 'planned';
  updateSaveButton();
  rebuildGpsTargets();
  if (plan.segments) {
    renderSelectedPlan(root, plan);
    return;
  }
  if (plan.metroLeg) {
    root.append(el('p', 'step-name', plan.station.name + ' → ' + plan.destination.name + ' · ' + plan.metroLeg.estimatedMinutes + ' min by metro'), metroLegList(plan.metroLeg), routePlacesList(plan.metroLeg, false));
  }
  if (plan.status !== 'planned') {
    root.append(el('p', 'muted', 'No sample stops fit after the metro journey. Try more time or different interests.'));
    return;
  }
  const summary = el('div', 'summary');
  for (const [value, label] of [[plan.stops.length, 'Places'], [plan.totalMinutes + ' min', 'Including buffer'], [time(plan.finishAt), 'Back at start']]) {
    const cell = el('div');
    cell.append(el('strong', '', value), el('small', '', label));
    summary.append(cell);
  }
  const timeline = el('ol', 'timeline');
  timeline.append(step('S', plan.startAt, plan.station.name, 'Start at metro station', true));
  if (plan.station.id !== plan.destination.id) {
    timeline.append(step('M', plan.metroArriveAt, plan.destination.name, 'Arrive by metro · ' + plan.metroLeg.estimatedMinutes + ' min', true, '', {
      goStop: { fromStationId: plan.station.id, toStationId: plan.destination.id }
    }));
  }
  let previous = plan.destination.name + ' Metro Station';
  let prevCoords = plan.destination;
  plan.stops.forEach((stop, i) => {
    timeline.append(step(String(i + 1), stop.arriveAt, stop.place.name,
      stop.travelMinutes + ' min walk · ' + stop.visitMinutes + ' min visit · Leave ' + time(stop.leaveAt), false, previous, {
        fromCoords: prevCoords, toCoords: stop.place,
        goStop: { fromStationId: plan.station.id, toStationId: plan.destination.id, place: stop.place }
      }));
    previous = stop.place.name;
    prevCoords = stop.place;
  });
  timeline.append(step('R', plan.returnLeg.arriveAt, plan.destination.name + ' Metro Station', plan.returnLeg.travelMinutes + ' min return walk', true, previous, {
    fromCoords: prevCoords, toCoords: plan.destination
  }));
  if (plan.station.id !== plan.destination.id) {
    timeline.append(step('S', plan.finishAt, plan.station.name + ' Metro Station', 'Return by metro · ' + plan.returnMetroLeg.estimatedMinutes + ' min', true, '', {
      goStop: { fromStationId: plan.destination.id, toStationId: plan.station.id },
      goStopLabel: 'View return route →'
    }));
  }
  root.append(summary, el('p', 'route-source', plan.source === 'google-routes' ? '● Google Routes walking times' : '● Estimated walking times · Sample mode'), timeline);
  if (plan.station.id !== plan.destination.id) {
    const details = el('details', 'return-route');
    details.append(el('summary', '', 'Return metro route'), metroLegList(plan.returnMetroLeg));
    root.append(details);
  }
  if (mapsConfig.embedKey) {
    const show = el('button', 'outline map-toggle', 'Show Google map');
    const holder = el('div', 'map-holder');
    show.addEventListener('click', () => {
      if (holder.childElementCount) {
        holder.replaceChildren();
        show.textContent = 'Show Google map';
        return;
      }
      const frame = el('iframe', 'google-map');
      const url = new URL('https://www.google.com/maps/embed/v1/directions');
      url.search = new URLSearchParams({ key: mapsConfig.embedKey, origin: plan.destination.name + ' Metro Station Delhi',
        destination: plan.stops[0].place.name + ' Delhi', mode: 'walking' });
      frame.src = url.href;
      frame.title = 'Google Maps walking directions to first stop';
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.allowFullscreen = true;
      holder.append(frame);
      show.textContent = 'Hide Google map';
    });
    root.append(show, holder);
  }
  root.append(el('p', 'note', plan.bufferMinutes + ' min contingency included. ' + plan.remainingMinutes + ' min unallocated. ' + plan.note));
}
function renderSelectedPlan(root, plan) {
  if (plan.status === 'over_budget') {
    root.append(el('p', 'error', 'These stops need ' + plan.overBudgetMinutes + ' more minutes. Remove a stop or increase your available time.'));
  }
  const summary = el('div', 'summary');
  for (const [value, label] of [[plan.stops.length, 'Selected stops'], [plan.totalMinutes + ' min', 'Including buffer'], [time(plan.finishAt), 'Back at start']]) {
    const cell = el('div');
    cell.append(el('strong', '', value), el('small', '', label));
    summary.append(cell);
  }
  const timeline = el('ol', 'timeline');
  timeline.append(step('S', plan.startAt, plan.station.name, 'Start at metro station', true));
  let number = 0;
  for (const segment of plan.segments) {
    if (segment.type === 'metro') {
      const target = stationById.get(segment.route.to)?.name || segment.route.to;
      const row = step('M', segment.arriveAt, target, 'Metro · ' + segment.route.estimatedMinutes + ' min', true, '', {
        goStop: { fromStationId: segment.route.from, toStationId: segment.route.to },
        goStopLabel: 'Animate leg →'
      });
      const details = el('details', 'return-route');
      details.append(el('summary', '', 'View metro directions'), metroLegList(segment.route));
      row.append(details);
      timeline.append(row);
    } else {
      const row = step(String(++number), segment.arriveAt, segment.place.name,
        categoryName(segment.place) + ' · ' + segment.walkOutMinutes + ' min walk · ' +
        segment.place.visitMinutes + ' min visit · Leave ' + time(segment.leaveAt), false, segment.station.name + ' Metro Station', {
          fromCoords: segment.station, toCoords: segment.place,
          goStop: { fromStationId: plan.station.id, toStationId: segment.station.id, place: segment.place }
        });
      timeline.append(row);
      timeline.append(step('↩', segment.returnAt, segment.station.name + ' Metro Station',
        segment.walkBackMinutes + ' min return walk', true, segment.place.name, {
          fromCoords: segment.place, toCoords: segment.station
        }));
    }
  }
  root.append(summary, el('p', 'route-source', plan.source === 'google-routes' ? 'Google Routes walking times' : 'Estimated walking times'), timeline,
    el('p', 'note', plan.bufferMinutes + ' min buffer included · ' + plan.remainingMinutes + ' min unallocated. ' + plan.note));
}
function readForm() {
  return {
    stationId: $('station').value, destinationStationId: $('destination').value || $('station').value, date: $('date').value, startTime: $('time').value,
    maxWalkKm: Number($('walk-limit').value),
    availableMinutes: Number($('duration').value), interests: [...selected], placeIds: [...chosenPlaces]
  };
}
async function generate(event) {
  event?.preventDefault();
  const button = $('generate');
  const input = readForm();
  $('form-error').hidden = true;
  button.disabled = true;
  button.textContent = 'Planning…';
  try {
    // Allow start-only (no final stop) and destination-only (no manually added stops) planning.
    if (!input.placeIds.length) {
      const explicitDest = $('destination').value;
      const suggested = await api('/api/suggest-visits?' + new URLSearchParams({
        from: input.stationId,
        to: explicitDest,
        minutes: input.availableMinutes,
        maxWalkKm: input.maxWalkKm,
        interests: input.interests.join(',')
      }));
      input.destinationStationId = explicitDest || suggested.destinationStationId || input.stationId;
      input.placeIds = suggested.placeIds || [];
    }
    const plan = await api('/api/itineraries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    renderPlan(plan, input);
  } catch (err) {
    $('form-error').textContent = err.message;
    $('form-error').hidden = false;
  } finally {
    button.disabled = false;
    button.replaceChildren(document.createTextNode('Plan trip '), el('span', '', '→'));
  }
}
// Original illustrations for the catalogue categories.
function placeCover(category) {
  const palette = {
    cafe: ['#f6ddbc', '#e7b886', '#9b5737'],
    food: ['#f8e1b7', '#e8b66a', '#98552b'],
    theatre: ['#e8ddf4', '#c3afe2', '#684a91'],
    play: ['#dce8f8', '#a9c7e9', '#466b9e'],
    shopping: ['#f6dce1', '#eab0bb', '#a04f68'],
    picnic: ['#d8edc9', '#a8d49a', '#427c56'],
    outdoors: ['#d8edc9', '#a8d49a', '#427c56'],
    museum: ['#f0e4cd', '#d9c6a3', '#896b48'],
    history: ['#f0e4cd', '#d9c6a3', '#896b48'],
    art: ['#dcebe6', '#add4c7', '#3b8272']
  };
  const [sky, ground, ink] = palette[category] || palette.art;
  const motifs = {
    cafe: '<path d="M150 52h49v18q0 15-24 15t-25-15z" fill="#fff6e5"/><path d="M199 55h8q12 0 9 10t-17 11" fill="none" stroke-width="5"/><path d="M143 88h70M161 42q-6-7 1-13m13 13q-6-7 1-13m13 13q-6-7 1-13" fill="none"/>',
    food: '<path d="M143 61h70q-5 26-35 26t-35-26z" fill="#fff1d3"/><path d="M148 58q6-14 20-6 10-17 25-3 13-3 18 10M156 89h44" fill="none"/>',
    theatre: '<path d="M140 31h80v58h-80z" fill="#f7efff"/><path d="M140 31h34q-3 26-27 38l12 20h-19zm80 0h-34q3 26 27 38l-12 20h19z" fill="#8d6bb0"/><path d="M170 89h21" fill="none"/>',
    play: '<path d="M154 47q-11 0-15 16l-5 18q-1 12 10 10l18-12h35l18 12q11 2 10-10l-5-18q-4-16-15-16l-12 5h-27z" fill="#edf6ff"/><path d="M154 61v15m-7-7h14" fill="none"/><circle cx="202" cy="63" r="4" fill="currentColor"/><circle cx="211" cy="73" r="4" fill="currentColor"/>',
    shopping: '<path d="M151 46h55l7 43h-69z" fill="#fff0eb"/><path d="M162 50V39q0-12 17-12t17 12v11" fill="none"/><path d="M160 61h35" fill="none"/>',
    picnic: '<path d="M154 85V65m-22 1 22-39 22 39zm55 19V59m-18 2 18-32 19 32z" fill="#79ae74"/><path d="M128 87h86" fill="none"/>',
    museum: '<path d="M135 49l43-22 44 22zM140 84h76v7h-76z" fill="#fff2d8"/><path d="M147 52v29m20-29v29m22-29v29m20-29v29" fill="none" stroke-width="7"/>',
    art: '<path d="M142 34h73v52h-73z" fill="#f2faf1"/><path d="M149 78l19-25 13 15 12-12 15 22z" fill="#86b9a8"/><circle cx="193" cy="46" r="6" fill="#e9ad67"/>'
  };
  const motif = motifs[category] || (category === 'outdoors' ? motifs.picnic : category === 'history' ? motifs.museum : motifs.art);
  const cover = el('div', 'place-cover');
  cover.setAttribute('aria-hidden', 'true');
  cover.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 120" preserveAspectRatio="xMidYMid slice" style="color:${ink}">
    <rect width="360" height="120" fill="${sky}"/>
    <circle cx="294" cy="26" r="15" fill="#fff8e6" opacity=".65"/>
    <path d="M0 82Q55 57 108 78t110-4 142-4v50H0z" fill="${ground}"/>
    <path d="M0 102q64-19 123-5t119-1 118-8v32H0z" fill="${ink}" opacity=".18"/>
    <path d="M0 113l98-13 42 7 112-15 108 9" fill="none" stroke="#fff" stroke-width="2" opacity=".55"/>
    <ellipse cx="179" cy="94" rx="48" ry="5" fill="${ink}" opacity=".2"/>
    <g stroke="${ink}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${motif}</g>
  </svg>`;
  return cover;
}
async function renderPlaces() {
  const stationId = $('explore-station').value;
  const root = $('places');
  root.replaceChildren();
  let visible = places;
  try { if (stationId) visible = await api('/api/places?stationId=' + encodeURIComponent(stationId)); }
  catch (err) { root.append(el('p', 'error', err.message)); return; }
  if ($('explore-station').value !== stationId) return;
  const category = $('explore-category').value;
  if (category) visible = visible.filter(place => place.tags.includes(category));
  if (!visible.length) root.append(el('p', 'muted', 'No curated places near this station yet.'));
  for (const place of visible) {
    const card = el('article', 'place-card');
    const nearest = stationById.get(place.stationIds[0]);
    card.append(placeCover(place.category), el('span', 'category-badge', categoryName(place)), el('h3', '', place.name),
      el('p', 'muted', (nearest ? 'Near ' + nearest.name + ' · ' : '') + place.visitMinutes + ' min visit'),
      el('p', 'place-tags', place.tags.join(' · ')));
    if (place.description) card.append(el('p', 'muted', place.description));
    const goStopBtn = makeGoStopButton('Go to Stop →', {
      fromStationId: $('station').value,
      toStationId: place.stationIds[0],
      place
    });
    const button = el('button', '', 'Plan this place');
    button.type = 'button';
    button.addEventListener('click', () => {
      $('station').value = place.stationIds[0];
      $('destination').value = '';
      chosenPlaces.clear();
      chosenPlaces.add(place.id);
      previewMetro();
      selected.clear();
      document.querySelectorAll('[data-tag]').forEach(b => b.setAttribute('aria-pressed', 'false'));
      $('planner').scrollIntoView();
      $('station').focus({ preventScroll: true });
    });
    const links = el('div', 'place-actions');
    const map = el('a', 'map-link', 'View map ↗');
    map.href = placeMapHref(place);
    map.target = '_blank';
    map.rel = 'noopener noreferrer';
    links.append(goStopBtn, button, map);
    const source = sourceLink(place);
    if (source) links.append(source);
    card.append(links);
    root.append(card);
  }
}
function persist() {
  try { localStorage.setItem('layover-plans', JSON.stringify(saved)); } catch { /* Session-only if storage is blocked. */ }
  $('saved-count').textContent = String(saved.length);
}
function key(input) { return JSON.stringify(input); }
function updateSaveButton() {
  const exists = currentInput && saved.some(p => key(p.input) === key(currentInput));
  $('save-plan').textContent = exists ? '★ Saved' : '☆ Save';
}
function renderSaved() {
  const root = $('saved-list');
  root.replaceChildren();
  if (!saved.length) root.append(el('p', 'muted', 'No saved plans yet.'));
  saved.forEach((item, index) => {
    const row = el('div', 'saved-item');
    row.append(el('div', 'step-name', stationById.get(item.input.stationId)?.name || item.input.stationId),
      el('p', 'muted', item.input.date + ' · ' + item.input.startTime));
    const actions = el('div', 'saved-actions');
    const open = el('button', 'outline', 'Open');
    open.addEventListener('click', async () => {
      $('station').value = item.input.stationId;
      $('destination').value = item.input.destinationStationId === item.input.stationId ? '' : (item.input.destinationStationId || '');
      $('date').value = item.input.date;
      $('time').value = item.input.startTime;
      $('duration').value = String(item.input.availableMinutes);
      $('walk-limit').value = String(item.input.maxWalkKm || 0);
      selected.clear();
      item.input.interests.forEach(t => selected.add(t));
      chosenPlaces.clear();
      (item.input.placeIds || []).forEach(id => chosenPlaces.add(id));
      document.querySelectorAll('[data-tag]').forEach(b => b.setAttribute('aria-pressed', String(selected.has(b.dataset.tag))));
      await previewMetro();
      $('saved-dialog').close();
      $('planner').scrollIntoView();
      await generate();
    });
    const remove = el('button', 'outline', 'Remove');
    remove.addEventListener('click', () => { saved.splice(index, 1); persist(); renderSaved(); updateSaveButton(); });
    actions.append(open, remove);
    row.append(actions);
    root.append(row);
  });
}

// Event bindings
$('save-plan').addEventListener('click', () => {
  if (!currentPlan || currentPlan.status !== 'planned') return;
  const index = saved.findIndex(p => key(p.input) === key(currentInput));
  if (index >= 0) saved.splice(index, 1);
  else saved = [{ input: currentInput }, ...saved].slice(0, 20);
  persist();
  updateSaveButton();
});
$('saved-nav').addEventListener('click', () => { renderSaved(); $('saved-dialog').showModal(); });
$('close-saved').addEventListener('click', () => $('saved-dialog').close());
$('trip-form').addEventListener('submit', generate);
$('use-time-now').addEventListener('click', () => {
  $('date').value = todayInDelhi();
  $('time').value = nowTimeInDelhi();
});
$('gps-toggle').addEventListener('click', startGpsTracking);
$('gps-notify-btn').addEventListener('click', async () => {
  if (!('Notification' in window)) return;
  try {
    const perm = await Notification.requestPermission();
    updateNotifyButton();
    if (perm === 'granted') {
      showToast('Arrival alerts enabled', 'You will receive browser and in-app notifications when approaching your stop.');
    }
  } catch { updateNotifyButton(); }
});
$('gps-target').addEventListener('change', () => {
  gpsState.targetKey = $('gps-target').value;
  updateGpsUI();
});
$('gps-radius').addEventListener('change', updateGpsUI);
$('suggest-starts').addEventListener('click', async () => {
  const root = $('start-options');
  root.replaceChildren(el('p', 'muted', 'Finding stations…'));
  try {
    const options = await api('/api/start-options?' + new URLSearchParams({
      interests: [...selected].join(','), minutes: $('duration').value, maxWalkKm: $('walk-limit').value
    }));
    root.replaceChildren();
    if (!options.length) root.append(el('p', 'muted', 'No matching areas fit this time estimate.'));
    for (const option of options) {
      const row = el('div', 'route-place');
      row.append(el('strong', '', option.station.name),
        el('p', 'muted', option.places.map(p => p.name).join(' · ')));
      const use = el('button', 'outline', 'Use this station');
      use.type = 'button';
      use.addEventListener('click', () => {
        $('station').value = option.station.id;
        $('destination').value = '';
        chosenPlaces.clear();
        root.replaceChildren(el('p', 'muted', 'Starting at ' + option.station.name));
        previewMetro();
      });
      row.append(use);
      root.append(row);
    }
  } catch (err) { root.replaceChildren(el('p', 'error', err.message)); }
});
$('station').addEventListener('change', previewMetro);
$('destination').addEventListener('change', () => { previewMetro(); rebuildGpsTargets(); });
$('duration').addEventListener('change', () => { if (currentMetroRoute) renderTripRoute(currentMetroRoute); });
$('walk-limit').addEventListener('change', () => {
  if (!currentMetroRoute) return;
  const valid = new Set(rankedPlaces(currentMetroRoute).map(item => item.place.id));
  for (const id of chosenPlaces) if (!valid.has(id)) chosenPlaces.delete(id);
  renderTripRoute(currentMetroRoute);
});
$('explore-station').addEventListener('change', renderPlaces);
$('explore-category').addEventListener('change', renderPlaces);
$('metro-form').addEventListener('submit', async event => {
  event.preventDefault();
  const fromId = $('metro-from').value;
  let toId = $('metro-to').value;
  if (!toId) {
    const root = $('metro-result');
    root.replaceChildren(el('p', 'muted', 'Finding a suggested stop from ' + (stationById.get(fromId)?.name || fromId) + '…'));
    try {
      const suggested = await api('/api/suggest-visits?' + new URLSearchParams({
        from: fromId,
        to: '',
        minutes: $('duration').value,
        maxWalkKm: $('walk-limit').value,
        interests: [...selected].join(',')
      }));
      toId = suggested.destinationStationId || fromId;
      await findMetroRoute(fromId, toId);
      if (toId !== fromId) {
        const destName = stationById.get(toId)?.name || toId;
        const fromName = stationById.get(fromId)?.name || fromId;
        root.prepend(el('p', 'route-source', `● No final stop selected — suggested stop from ${fromName}: ${destName}`));
      }
    } catch (err) {
      root.replaceChildren(el('p', 'error', err.message));
    }
    return;
  }
  await findMetroRoute(fromId, toId);
});
document.querySelectorAll('[data-tag]').forEach(button => button.addEventListener('click', () => {
  const tag = button.dataset.tag;
  if (selected.has(tag)) selected.delete(tag); else selected.add(tag);
  button.setAttribute('aria-pressed', String(selected.has(tag)));
  if (currentMetroRoute) renderTripRoute(currentMetroRoute);
}));

async function init() {
  $('date').value = todayInDelhi();
  persist();
  updateNotifyButton();
  try {
    let metroRoutesData = null;
    [stations, places, mapsConfig, metroRoutesData] = await Promise.all([
      api('/api/stations'),
      api('/api/places'),
      api('/api/maps-config'),
      api('/api/metro/routes').catch(() => null)
    ]);
    stationById = new Map(stations.map(s => [s.id, s]));
    if (metroRoutesData?.routes) {
      for (const r of metroRoutesData.routes) {
        if (r.line && r.color) lineColors[r.line] = r.color;
      }
    }
    $('network-badge').textContent = '● ' + stations.length + ' Delhi NCR stations';
    $('maps-status').textContent = mapsConfig.liveRoutes ? '● Google Routes enabled' : '● Sample estimates';
    $('station').replaceChildren();
    const nearbyOption = el('option', '', 'Near starting station');
    nearbyOption.value = '';
    $('destination').replaceChildren(nearbyOption);
    const optionalTo = el('option', '', 'No final stop yet (auto-suggest)');
    optionalTo.value = '';
    $('metro-to').replaceChildren(optionalTo);
    for (const station of stations) {
      const option = el('option', '', station.name);
      option.value = station.id;
      $('station').append(option);
      const destination = option.cloneNode(true);
      $('destination').append(destination);
      const filter = el('option', '', station.name);
      filter.value = station.id;
      $('explore-station').append(filter);
      for (const id of ['metro-from', 'metro-to']) {
        const item = el('option', '', station.name + ' · ' + station.lines.join(' / '));
        item.value = station.id;
        $(id).append(item);
      }
    }
    $('station').value = 'jor-bagh';
    $('destination').value = '';
    $('metro-from').value = 'central-secretariat';
    $('metro-to').value = 'rajiv-chowk';
    renderPlaces();
    previewMetro();
    rebuildGpsTargets();
    // Pre-populate the metro route visualizer once on load (paused so it doesn't distract).
    findMetroRoute('central-secretariat', 'rajiv-chowk', null, false);
    $('result').replaceChildren(el('p', 'muted', 'Choose a start station and select “Plan trip” — adding a final stop or manual stops is optional.'));
  } catch (err) {
    $('form-error').textContent = 'Could not load the planner. Check that the server is running. ' + err.message;
    $('form-error').hidden = false;
  }
}
init();
