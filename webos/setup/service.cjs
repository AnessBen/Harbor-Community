// LG runs this service on Node 12 on webOS 22. Keep the listener tied to the
// foreground setup subscription, including when the OS kills the web app.
const http = require("http");
const os = require("os");
const path = require("path");
const fs = require("fs");
const Service = require("webos-service");
const { WebSocketServer } = require("ws");
const service = new Service("app.harbor.tv.setup");
const root = path.join(__dirname, "phone");
const port = 11471;
const types = {
  ".js": "application/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".otf": "font/otf",
  ".ttf": "font/ttf",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
};
let active;

function address() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces).sort()) {
    const found = interfaces[name].find(
      (ip) =>
        !ip.internal &&
        ip.family === "IPv4" &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip.address),
    );
    if (found) return found.address;
  }
}

function serve(req, res) {
  const file = req.url.split("?")[0];
  const setup = file === "/setup";
  const type = setup ? "text/html" : types[path.extname(file)];
  if (req.method !== "GET" || !type || (!setup && !/^\/assets\/[a-zA-Z0-9._-]+$/.test(file))) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Type", type);
  const stream = fs.createReadStream(path.join(root, setup ? "webos/setup.html" : file));
  stream.on("error", () => {
    if (!res.headersSent) res.statusCode = 404;
    res.end();
  });
  stream.pipe(res);
}

function listen(message) {
  const ip = address();
  if (!ip) {
    message.respond({ returnValue: false, errorText: "noAddress" });
    return;
  }
  const server = http.createServer(serve);
  const sockets = new Set();
  const ws = new WebSocketServer({ noServer: true, maxPayload: 32768 });
  let id = 0;
  const send = (event) => message.respond({ returnValue: true, subscribed: true, ...event });
  function close() {
    if (active !== session) return;
    active = null;
    clearInterval(timer);
    for (const socket of sockets) socket.destroy();
    ws.close();
    server.close();
  }
  const session = { token: message.uniqueToken, close, ws };
  active = session;
  const timer = setInterval(() => {
    if (ip !== address()) {
      send({ event: "changed" });
      close();
    }
  }, 10000);
  server.maxConnections = 24;
  server.setTimeout(30000);
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("error", () => {
    message.respond({ returnValue: false, errorText: "bind" });
    close();
  });
  server.on("upgrade", (req, socket, head) => {
    if (
      req.headers.host !== ip + ":" + port ||
      req.headers.origin !== "http://" + ip + ":" + port ||
      req.url !== "/api/remote" ||
      ws.clients.size >= 5
    )
      return socket.destroy();
    ws.handleUpgrade(req, socket, head, (client) => {
      const clientId = ++id;
      send({ event: "join", clientId });
      let last = 0;
      let frames = 0;
      client.on("error", () => client.terminate());
      client.on("close", () => {
        if (active === session) send({ event: "leave", clientId });
      });
      client.on("message", (data, binary) => {
        if (Date.now() - last > 1000) {
          last = Date.now();
          frames = 0;
        }
        if (binary || ++frames > 16) return client.terminate();
        const raw = data.toString();
        if (active === session && raw.includes("harborSetup"))
          send({ event: "frame", clientId, raw });
      });
    });
  });
  server.listen(port, ip, () => {
    if (active === session) send({ event: "ready", ip });
    else server.close();
  });
}

function allowed(message) {
  return message.sender === "app.harbor.tv" || (message.sender || "").startsWith("app.harbor.tv ");
}

service.register(
  "open",
  (message) => {
    if (!allowed(message) || !message.isSubscription)
      return message.respond({ returnValue: false, errorText: "forbidden" });
    if (active) active.close();
    listen(message);
  },
  (message) => {
    if (active && active.token === message.uniqueToken) active.close();
  },
);

service.register("discover", async (message) => {
  if (!allowed(message)) return message.respond({ returnValue: false });
  const { discover } = require("./discovery.cjs");
  message.respond({ returnValue: true, devices: await discover() });
});

service.register("publish", (message) => {
  if (!allowed(message) || !active) return message.respond({ returnValue: false });
  const value = message.payload.frame;
  if (value && value.t === "harborSetup") {
    for (const client of active.ws.clients)
      if (client.readyState === 1) client.send(JSON.stringify(value));
  }
  message.respond({ returnValue: true });
});
