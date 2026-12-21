import { Bonjour } from "bonjour-service";

// Only browse Harbor advertisements. No listener remains between requests.
export function discover() {
  return new Promise((resolve) => {
    const devices = [];
    let mdns;
    let browser;
    let done = false;
    const timer = setTimeout(finish, 2200);
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (browser) browser.stop();
      if (mdns) mdns.destroy();
      resolve(devices);
    }
    try {
      mdns = new Bonjour({}, finish);
      mdns.server.mdns.on("error", finish);
      browser = mdns.find({ type: "harbor-app" }, ({ txt, addresses, port }) => {
        if (devices.length >= 32 || !txt || txt.cmd !== "1" || port !== 11471) return;
        const host = addresses.find((ip) =>
          /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip),
        );
        if (host) devices.push({ id: txt.id, name: txt.name, host, port, commandable: true });
      });
    } catch {
      finish();
    }
  });
}
