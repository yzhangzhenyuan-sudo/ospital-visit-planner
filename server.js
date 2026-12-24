const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const host = "127.0.0.1";
const port = Number(process.env.PORT || 8000);
const root = path.resolve(__dirname);
const key = process.env.AMAP_WEB_KEY?.trim() || "";
const upstreamLimit = 1024 * 1024;
const requestTimeoutMs = 8_000;
const defaultCity = "";
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};
const publicFiles = new Set(["index.html", "styles.css", "app.js"]);

if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error("PORT must be an integer between 1024 and 65535.");
}

class ApiError extends Error {
  constructor(code, status = 502) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  });
  response.end(JSON.stringify(body));
}

function isAllowedBrowserOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === "http:"
      && ["localhost", "127.0.0.1"].includes(parsed.hostname)
      && parsed.port === String(port);
  } catch {
    return false;
  }
}

function safeText(value, maxLength = 120) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function requiredParam(url, name, maxLength = 120) {
  const value = safeText(url.searchParams.get(name), maxLength);
  if (value.length < 1) throw new ApiError(`missing_${name}`, 400);
  return value;
}

function coordinatePair(longitude, latitude) {
  const lon = Number(longitude);
  const lat = Number(latitude);
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
    throw new ApiError("invalid_coordinates", 400);
  }
  return `${lon.toFixed(6)},${lat.toFixed(6)}`;
}

function parseAmapCoordinate(value) {
  if (typeof value !== "string") throw new ApiError("invalid_coordinates", 400);
  const match = value.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!match) throw new ApiError("invalid_coordinates", 400);
  return coordinatePair(match[1], match[2]);
}

function queryCoordinate(url, name) {
  return parseAmapCoordinate(requiredParam(url, name, 48));
}

async function readLimitedBody(response) {
  const contentLength = Number(response.headers.get("content-length") || 0);
  if (contentLength > upstreamLimit) {
    await response.body?.cancel();
    throw new ApiError("amap_response_too_large");
  }
  if (!response.body) throw new ApiError("amap_empty_response");

  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > upstreamLimit) {
        await reader.cancel();
        throw new ApiError("amap_response_too_large");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function amapGet(endpoint, parameters) {
  if (!key) throw new ApiError("key_missing", 503);
  const url = new URL(`https://restapi.amap.com${endpoint}`);
  for (const [name, value] of Object.entries(parameters)) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(name, String(value));
  }
  url.searchParams.set("output", "JSON");
  url.searchParams.set("key", key);

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(requestTimeoutMs) });
  } catch {
    throw new ApiError("amap_unavailable", 502);
  }
  if (!response.ok) throw new ApiError("amap_unavailable", 502);

  let result;
  try {
    result = JSON.parse(await readLimitedBody(response));
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError("amap_invalid_response", 502);
  }
  if (result.status !== "1") {
    const code = safeText(result.infocode, 32);
    if (["10001", "10002", "10003", "10007", "10008", "10044"].includes(code)) throw new ApiError("amap_key_or_quota", 502);
    throw new ApiError("amap_rejected", 502);
  }
  return result;
}

function normalizeHospital(poi) {
  let location;
  try {
    location = parseAmapCoordinate(poi.location);
  } catch {
    return null;
  }
  const id = safeText(poi.id, 64);
  const name = safeText(poi.name, 120);
  if (!id || !name) return null;
  return {
    id,
    name,
    address: safeText(poi.address, 180),
    location,
    type: safeText(poi.type, 120),
    typecode: safeText(poi.typecode, 16),
    city: safeText(poi.cityname || poi.pname, 40),
    citycode: safeText(poi.citycode, 12),
    adcode: safeText(poi.adcode, 12),
    area: safeText(poi.adname, 40),
    entranceLocation: safeText(poi.entr_location, 48)
  };
}

async function searchHospitals(url) {
  const keywords = requiredParam(url, "keywords", 80);
  const nearbyLocation = url.searchParams.get("location");
  let endpoint;
  let parameters;
  if (nearbyLocation) {
    endpoint = "/v3/place/around";
    parameters = {
      keywords,
      location: parseAmapCoordinate(nearbyLocation),
      radius: "5000",
      sortrule: "distance",
      offset: "20",
      page: "1",
      extensions: "all"
    };
  } else {
    endpoint = "/v3/place/text";
    const city = safeText(url.searchParams.get("city"), 40);
    const citylimit = safeText(url.searchParams.get("citylimit"), 5) === "true";
    parameters = { keywords, ...(city ? { city, citylimit: citylimit ? "true" : "false" } : {}), offset: "20", page: "1", extensions: "all" };
  }
  const result = await amapGet(endpoint, parameters);
  const hospitals = (Array.isArray(result.pois) ? result.pois : []).map(normalizeHospital).filter(Boolean).slice(0, 20);
  return { hospitals, queriedAt: new Date().toISOString(), source: "高德 Web 服务 POI 搜索" };
}

async function geocodeOrigin(url) {
  const coordinates = url.searchParams.get("coordinates");
  if (coordinates) {
    if (safeText(url.searchParams.get("coordsys"), 8) !== "gps") throw new ApiError("invalid_coordinate_system", 400);
    const gps = parseAmapCoordinate(coordinates);
    const converted = await amapGet("/v3/assistant/coordinate/convert", { locations: gps, coordsys: "gps" });
    const location = parseAmapCoordinate(converted.locations);
    const reversed = await amapGet("/v3/geocode/regeo", { location, extensions: "base" });
    const address = reversed.regeocode || {};
    const component = address.addressComponent || {};
    return {
      location,
      formattedAddress: safeText(address.formatted_address, 180),
      city: safeText(component.city || component.province, 40),
      citycode: safeText(component.citycode, 12),
      adcode: safeText(component.adcode, 12),
      queriedAt: new Date().toISOString()
    };
  }

  const address = requiredParam(url, "address", 120);
  if (address.length < 2) throw new ApiError("invalid_address", 400);
  const result = await amapGet("/v3/geocode/geo", { address });
  const geocode = result.geocodes?.[0];
  if (!geocode?.location) throw new ApiError("address_not_found", 422);
  return {
    location: parseAmapCoordinate(geocode.location),
    formattedAddress: safeText(geocode.formatted_address, 180),
    city: safeText(geocode.city || geocode.province, 40),
    citycode: safeText(geocode.citycode, 12),
    adcode: safeText(geocode.adcode, 12),
    queriedAt: new Date().toISOString()
  };
}

function transitSummary(item) {
  const segments = Array.isArray(item.segments) ? item.segments : [];
  const details = [];
  for (const segment of segments) {
    const walkMeters = Number(segment.walking?.distance);
    if (Number.isFinite(walkMeters) && walkMeters > 0) details.push(`步行 ${walkMeters >= 1000 ? `${(walkMeters / 1000).toFixed(1)} 公里` : `${Math.round(walkMeters)} 米`}`);
    const lines = Array.isArray(segment.bus?.buslines) ? segment.bus.buslines : [];
    for (const line of lines) {
      const name = safeText(line.name, 64);
      if (name && details.length < 6) details.push(name);
    }
    const railwayName = safeText(segment.railway?.name, 64);
    if (railwayName && details.length < 6) details.push(railwayName);
  }
  if (details.length) return details.slice(0, 5).join(" → ");
  const walkingDistance = Number(item.walking_distance);
  if (Number.isFinite(walkingDistance)) return `含步行 ${Math.round(walkingDistance)} 米。站点与换乘信息请在高德导航中查看。`;
  return "站点与换乘信息请在高德导航中查看。";
}

function calculateDepartureMinutes(appointment, routeMinutes, bufferMinutes) { return new Date(new Date(appointment).getTime() - (routeMinutes + bufferMinutes) * 60000); }
function demoGeoJson(mode) { return { type: "Feature", geometry: { type: "LineString", coordinates: [[121.38,31.21],[121.40,31.22],[121.42,31.23]] }, properties: { mode } }; }

const supportedTravelModes = new Set(["driving", "transit", "walking"]);
const supportedIsochroneMinutes = new Set([15, 30, 45]);

function readTravelMode(url, name = "mode") {
  const mode = safeText(url.searchParams.get(name), 16).toLowerCase();
  if (!supportedTravelModes.has(mode)) throw new ApiError("invalid_travel_mode", 400);
  return mode;
}

function readIsochroneRequest(url) {
  const coordinates = url.searchParams.get("origin") || url.searchParams.get("coordinates");
  if (!coordinates) throw new ApiError("missing_origin", 400);
  const origin = parseAmapCoordinate(coordinates);
  const minutesValue = Number(url.searchParams.get("minutes"));
  if (!Number.isInteger(minutesValue) || !supportedIsochroneMinutes.has(minutesValue)) {
    throw new ApiError("invalid_isochrone_minutes", 400);
  }
  return { origin, minutes: minutesValue, mode: readTravelMode(url) };
}

function demoIsochrone(request) {
  const [longitude, latitude] = request.origin.split(",").map(Number);
  const radius = request.minutes * 0.00035;
  const coordinates = [
    [longitude - radius, latitude],
    [longitude - radius * 0.7, latitude + radius * 0.75],
    [longitude, latitude + radius],
    [longitude + radius * 0.8, latitude + radius * 0.7],
    [longitude + radius, latitude],
    [longitude + radius * 0.75, latitude - radius * 0.7],
    [longitude, latitude - radius],
    [longitude - radius * 0.75, latitude - radius * 0.7],
    [longitude - radius, latitude]
  ];
  return {
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [coordinates] },
    properties: { minutes: request.minutes, mode: request.mode, source: "demo", origin: request.origin }
  };
}

function personalMapRequest(url) {
  const origin = parseAmapCoordinate(requiredParam(url, "origin", 48));
  const destination = parseAmapCoordinate(requiredParam(url, "destination", 48));
  const mode = readTravelMode(url);
  const fromLabel = safeText(url.searchParams.get("fromLabel"), 120) || "出发地";
  const toLabel = safeText(url.searchParams.get("toLabel"), 120) || "医院";
  const departureAt = safeText(url.searchParams.get("departureAt"), 40);
  const checklist = safeText(url.searchParams.get("checklist"), 240);
  const uriMode = mode === "driving" ? "car" : mode === "transit" ? "bus" : "walk";
  const params = new URLSearchParams({
    from: `${origin},${fromLabel}`,
    to: `${destination},${toLabel}`,
    mode: uriMode,
    callnative: "1"
  });
  return {
    url: `https://uri.amap.com/navigation?${params.toString()}`,
    source: "demo",
    mode,
    origin,
    destination,
    departureAt: departureAt || null,
    checklist: checklist ? checklist.split(",").map((item) => safeText(item, 40)).filter(Boolean).slice(0, 12) : []
  };
}

async function route(mode, url) {
  const origin = queryCoordinate(url, "origin");
  const destination = queryCoordinate(url, "destination");
  const originid = safeText(url.searchParams.get("originid"), 64);
  const destinationid = safeText(url.searchParams.get("destinationid"), 64);
  const common = { origin, destination, originid, destinationid };
  let endpoint;
  let parameters = common;
  if (mode === "driving") endpoint = "/v3/direction/driving";
  else if (mode === "walking") endpoint = "/v3/direction/walking";
  else if (mode === "transit") {
    endpoint = "/v3/direction/transit/integrated";
    const city = safeText(url.searchParams.get("city"), 40);
    parameters = city ? { ...common, city } : common;
    const cityd = safeText(url.searchParams.get("cityd"), 12);
    if (cityd) parameters.cityd = cityd;
  } else throw new ApiError("route_mode_invalid", 404);

  const result = await amapGet(endpoint, parameters);
  const routeBody = result.route || {};
  const item = mode === "transit" ? routeBody.transits?.[0] : routeBody.paths?.[0];
  if (!item) throw new ApiError("route_not_found", 422);
  const durationSeconds = Number(item.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) throw new ApiError("route_invalid", 502);
  const rawDistance = item.distance;
  const distanceMeters = rawDistance !== undefined && Number.isFinite(Number(rawDistance)) ? Number(rawDistance) : null;
  const rawWalkingDistance = item.walking_distance;
  const walkingDistanceMeters = rawWalkingDistance !== undefined && Number.isFinite(Number(rawWalkingDistance))
    ? Number(rawWalkingDistance)
    : null;
  const polyline = mode === "transit" ? item.segments?.flatMap(s => s.bus?.buslines?.flatMap(b => (b.polyline || "").split(";") ) || []) : (item.steps || []).flatMap(step => (step.polyline || "").split(";"));
  const coordinates = polyline.map(p => p.split(",").map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite));
  return {
    mode,
    geojson: { type: "Feature", geometry: { type: "LineString", coordinates }, properties: { mode } },
    minutes: Math.max(1, Math.ceil(durationSeconds / 60)),
    durationSeconds,
    distanceMeters,
    walkingDistanceMeters,
    summary: mode === "transit" ? transitSummary(item) : "高德路径规划估算",
    queriedAt: new Date().toISOString(),
    source: "高德 Web 服务路径规划"
  };
}

function safeError(error) {
  if (error instanceof ApiError) {
    const messages = {
      key_missing: "未配置高德 Web 服务 Key。医院搜索和真实路线不可用，演示数据仍可使用。",
      invalid_coordinates: "地点坐标无效。请重新搜索医院或使用手动出发地。",
      invalid_coordinate_system: "定位坐标格式无效。请重新获取位置或手动输入出发地。",
      address_not_found: "高德没有找到可规划的出发地。请补充更完整的街道、城市或地标。",
      search_scope_invalid: "医院搜索范围暂不可用，请重新搜索。",
      route_not_found: "高德没有返回这类路线。对应卡片会使用明确标记的演示耗时。",
      route_invalid: "高德路线数据格式不完整。对应卡片会使用明确标记的演示耗时。",
      amap_key_or_quota: "高德服务拒绝了请求。请核对 Web 服务 Key、服务权限或账户配额。",
      amap_unavailable: "暂时无法连接高德服务。请稍后重试，演示数据仍可使用。",
      invalid_travel_mode: "出行方式无效，请选择驾车、公交或步行。",
      invalid_isochrone_minutes: "等时圈时长仅支持 15、30 或 45 分钟。",
      missing_origin: "缺少等时圈起点坐标。",
      missing_destination: "缺少导航目标坐标。"
    };
    return { status: error.status, message: messages[error.code] || "高德服务暂不可用。对应路线会标记为演示数据。" };
  }
  return { status: 500, message: "本机服务暂不可用。路线会标记为演示数据。" };
}

function safeStaticPath(urlPath) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decodedPath.split(/[\\/]/).some((segment) => segment.startsWith("."))) return null;
  const requestedPath = decodedPath === "/" ? "/index.html" : decodedPath;
  const resolved = path.resolve(root, `.${requestedPath}`);
  const relative = path.relative(root, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  if (!publicFiles.has(relative.replaceAll(path.sep, "/"))) return null;
  return resolved;
}

async function handleApi(request, response, url) {
  const { pathname } = url;
  if (pathname === "/api/status" && request.method === "GET") {
    sendJson(response, 200, { amapConfigured: Boolean(key) });
    return;
  }
  if (request.method !== "GET") {
    sendJson(response, 405, { message: "此接口仅接受 GET 请求。" });
    return;
  }
  if (!isAllowedBrowserOrigin(request)) {
    sendJson(response, 403, { message: "仅接受本机页面发起的请求。" });
    return;
  }

  try {
    let result;
    if (pathname === "/api/amap/place/search") result = await searchHospitals(url);
    else if (pathname === "/api/amap/place/geocode") result = await geocodeOrigin(url);
    else if (pathname === "/api/amap/route/driving") result = await route("driving", url);
    else if (pathname === "/api/amap/route/transit") result = await route("transit", url);
    else if (pathname === "/api/amap/route/walking") result = await route("walking", url);
    else if (pathname === "/api/amap/isochrone") result = demoIsochrone(readIsochroneRequest(url));
    else if (pathname === "/api/amap/personal-map") result = personalMapRequest(url);
    else {
      sendJson(response, 404, { message: "接口不存在。" });
      return;
    }
    sendJson(response, 200, result);
  } catch (error) {
    const safe = safeError(error);
    sendJson(response, safe.status, { message: safe.message });
  }
}

async function handleStatic(request, response, pathname) {
  if (!["GET", "HEAD"].includes(request.method)) {
    response.writeHead(405, { Allow: "GET, HEAD" });
    response.end();
    return;
  }
  const filename = safeStaticPath(pathname);
  if (!filename) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }
  let file;
  try {
    file = await fs.promises.readFile(filename);
  } catch {
    response.writeHead(404);
    response.end("Not found");
    return;
  }
  response.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": mimeTypes[path.extname(filename)] || "application/octet-stream",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(request.method === "HEAD" ? undefined : file);
}

const server = http.createServer(async (request, response) => {
  let url;
  try {
    url = new URL(request.url, `http://${host}:${port}`);
  } catch {
    response.writeHead(400);
    response.end("Bad request");
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    await handleApi(request, response, url);
    return;
  }
  await handleStatic(request, response, url.pathname);
});

server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
if (require.main === module) server.listen(port, host, () => {
  console.log(`看病出行管家运行于 http://${host}:${port}`);
  console.log(`高德 Web 服务 Key：${key ? "已配置" : "未配置，使用演示数据"}`);
});

module.exports = { calculateDepartureMinutes, demoGeoJson, readIsochroneRequest, demoIsochrone, personalMapRequest };

