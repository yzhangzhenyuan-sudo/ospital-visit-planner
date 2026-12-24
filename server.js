const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const host = "127.0.0.1";
const port = Number(process.env.PORT || 8000);
const root = path.resolve(__dirname);
const key = process.env.AMAP_WEB_KEY?.trim() || "";
const bodyLimit = 8 * 1024;
const upstreamLimit = 1024 * 1024;
const requestTimeoutMs = 8_000;
const allowedModes = ["driving", "transit", "walking"];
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
    "X-Content-Type-Options": "nosniff"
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

async function readJsonBody(request) {
  const contentLength = Number(request.headers["content-length"] || 0);
  if (contentLength > bodyLimit) throw new ApiError("request_too_large", 413);

  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > bodyLimit) throw new ApiError("request_too_large", 413);
    chunks.push(chunk);
  }

  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new Error("invalid_body");
    }
    return body;
  } catch {
    throw new ApiError("invalid_json", 400);
  }
}

function safeText(value, maxLength = 120) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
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

function addressInput(value, name) {
  const address = safeText(value, 120);
  if (address.length < 2) throw new ApiError(`invalid_${name}`, 400);
  return address;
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
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(name, String(value));
    }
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

  if (result.status !== "1") throw new ApiError("amap_unavailable", 502);
  return result;
}

async function convertGpsLocation(coordinates) {
  const gps = coordinatePair(coordinates.longitude, coordinates.latitude);
  const result = await amapGet("/v3/assistant/coordinate/convert", {
    locations: gps,
    coordsys: "gps"
  });
  return parseAmapCoordinate(result.locations);
}

async function geocode(address) {
  const result = await amapGet("/v3/geocode/geo", { address });
  const first = result.geocodes?.[0];
  if (!first?.location) throw new ApiError("address_not_found", 422);
  return {
    location: parseAmapCoordinate(first.location),
    city: safeText(first.city, 50),
    citycode: safeText(first.citycode, 12),
    adcode: safeText(first.adcode, 12),
    formattedAddress: safeText(first.formatted_address, 160)
  };
}

async function reverseGeocode(location) {
  const result = await amapGet("/v3/geocode/regeo", {
    location,
    extensions: "base"
  });
  const component = result.regeocode?.addressComponent || {};
  return {
    city: safeText(component.city, 50),
    citycode: safeText(component.citycode, 12),
    adcode: safeText(component.adcode, 12)
  };
}

async function resolveOrigin(body) {
  if (body.origin?.type === "gps") {
    const location = await convertGpsLocation(body.origin.coordinates || {});
    const address = await reverseGeocode(location);
    return { ...address, location };
  }
  return geocode(addressInput(body.origin?.address, "origin"));
}

async function resolveDestination(body) {
  if (body.destination?.type === "poi") {
    const name = addressInput(body.destination.name, "destination");
    const poiId = safeText(body.destination.id, 64);
    if (!poiId) throw new ApiError("invalid_destination", 400);
    return {
      location: parseAmapCoordinate(body.destination.location),
      city: safeText(body.destination.city, 50),
      citycode: safeText(body.destination.citycode, 12),
      id: poiId,
      name
    };
  }
  return geocode(addressInput(body.destination?.address, "destination"));
}

function parseRoute(mode, result) {
  const route = result.route || {};
  const item = mode === "transit" ? route.transits?.[0] : route.paths?.[0];
  if (!item) throw new ApiError("amap_route_not_found", 422);

  const durationSeconds = Number(item.duration);
  const distanceMeters = Number(item.distance);
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0 || !Number.isFinite(distanceMeters) || distanceMeters < 0) {
    throw new ApiError("amap_invalid_route", 502);
  }
  return {
    mode,
    durationSeconds,
    distanceMeters,
    minutes: Math.max(1, Math.ceil(durationSeconds / 60))
  };
}

async function queryRoutes(body) {
  const [origin, destination] = await Promise.all([
    resolveOrigin(body),
    resolveDestination(body)
  ]);

  const common = {
    origin: origin.location,
    destination: destination.location
  };
  const transitCity = origin.citycode || origin.city;
  if (!transitCity) throw new ApiError("transit_city_unknown", 422);
  const transitParameters = { ...common, city: transitCity };
  if (origin.citycode && destination.citycode && origin.citycode !== destination.citycode) {
    transitParameters.cityd = destination.citycode;
  }

  const results = await Promise.all([
    amapGet("/v3/direction/driving", common),
    amapGet("/v3/direction/transit/integrated", transitParameters),
    amapGet("/v3/direction/walking", common)
  ]);

  return {
    routes: allowedModes.map((mode, index) => parseRoute(mode, results[index])),
    origin: { location: origin.location, label: safeText(origin.formattedAddress || origin.city, 100) },
    destination: { location: destination.location, name: safeText(destination.name || destination.formattedAddress, 120) },
    queriedAt: new Date().toISOString(),
    source: "高德 Web 服务 API"
  };
}

async function findNearbyHospitals(body) {
  const location = await convertGpsLocation(body.coordinates || {});
  const result = await amapGet("/v3/place/around", {
    keywords: "医院",
    location,
    radius: 5000,
    sortrule: "distance",
    offset: 20,
    page: 1,
    extensions: "base"
  });

  return {
    hospitals: (result.pois || []).slice(0, 20).map((poi) => ({
      id: safeText(poi.id, 64),
      name: safeText(poi.name, 120),
      address: safeText(poi.address, 160),
      location: parseAmapCoordinate(poi.location),
      distanceMeters: Number(poi.distance),
      city: safeText(poi.cityname, 50),
      citycode: safeText(poi.citycode, 12),
      area: safeText(poi.adname, 50)
    })).filter((poi) => poi.id && poi.name && Number.isFinite(poi.distanceMeters)),
    queriedAt: new Date().toISOString(),
    source: "高德 Web 服务周边 POI 搜索",
    distanceLabel: "高德返回的中心点距离"
  };
}

function safeError(error) {
  if (error instanceof ApiError) {
    const messages = {
      key_missing: "未配置高德 Web 服务 Key。当前仍可使用演示数据。",
      address_not_found: "没有找到可用于规划的地点，请补充城市或院区信息。",
      transit_city_unknown: "未能确认公交路线的起点城市，请补充较完整的出发地址。",
      invalid_coordinates: "定位坐标无效，请重新获取位置或手动输入出发地。",
      request_too_large: "请求内容过大，请检查输入。",
      amap_route_not_found: "高德暂未返回完整的驾车、公交和步行路线。"
    };
    return { status: error.status, message: messages[error.code] || "高德服务暂不可用，当前使用演示数据。" };
  }
  return { status: 500, message: "本机服务暂不可用，当前仍可使用演示数据。" };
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

async function handleApi(request, response, pathname) {
  if (pathname === "/api/status" && request.method === "GET") {
    sendJson(response, 200, { amapConfigured: Boolean(key) });
    return;
  }

  if (request.method !== "POST" || !["/api/amap/nearby", "/api/amap/routes"].includes(pathname)) {
    sendJson(response, 404, { message: "接口不存在。" });
    return;
  }
  if (!isAllowedBrowserOrigin(request)) {
    sendJson(response, 403, { message: "仅接受本机页面发起的请求。" });
    return;
  }
  if (!String(request.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
    sendJson(response, 415, { message: "请求格式不受支持。" });
    return;
  }

  try {
    const body = await readJsonBody(request);
    const result = pathname === "/api/amap/nearby"
      ? await findNearbyHospitals(body)
      : await queryRoutes(body);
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
  let pathname;
  try {
    pathname = new URL(request.url, `http://${host}:${port}`).pathname;
  } catch {
    response.writeHead(400);
    response.end("Bad request");
    return;
  }

  if (pathname.startsWith("/api/")) {
    await handleApi(request, response, pathname);
    return;
  }
  await handleStatic(request, response, pathname);
});

server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.listen(port, host, () => {
  console.log(`看病出行管家运行于 http://${host}:${port}`);
  console.log(`高德 Web 服务 Key：${key ? "已配置" : "未配置，使用演示数据"}`);
});
