const siteTokens: ReadonlyMap<string, string> = new Map([
  ["orchid-testnet.mavix.workers.dev", "cf7a225b22da445fad3a82ae953c9676"],
]);

export const startWebAnalytics = () => {
  const token = siteTokens.get(window.location.hostname);

  if (token === undefined) return;

  const beacon = document.createElement("script");

  beacon.defer = true;
  beacon.src = "https://static.cloudflareinsights.com/beacon.min.js";
  beacon.dataset.cfBeacon = JSON.stringify({ token });
  document.head.insertAdjacentElement("beforeend", beacon);
};
