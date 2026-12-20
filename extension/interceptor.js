(function () {
  "use strict";

  const INSTALLED_SYM = Symbol.for("x-shield.interceptorInstalled");
  const GRAPHQL_SYM = Symbol.for("x-shield.graphql");
  if (globalThis[INSTALLED_SYM]) return;
  globalThis[INSTALLED_SYM] = true;

  const graphql = globalThis[GRAPHQL_SYM];
  if (!graphql || typeof graphql.extractUsersFromPayload !== "function") return;

  const MESSAGE_SOURCE = "x-shield-interceptor";
  const MESSAGE_TYPE = "X_SHIELD_USERS";
  const REQUEST_SOURCE = "x-shield-content";
  const REQUEST_TYPE = "X_SHIELD_SYNC_REQUEST";
  const MAX_BUFFER = 500;
  const bufferedByHandle = new Map();

  function emitUsers(users) {
    if (!users || users.length === 0) return;
    window.postMessage(
      {
        source: MESSAGE_SOURCE,
        type: MESSAGE_TYPE,
        users,
      },
      "*"
    );
  }

  function emitPayloadUsers(data) {
    try {
      if (!data || typeof data !== "object") return;
      const users = graphql.extractUsersFromPayload(data);
      if (users && users.length > 0) {
        for (const u of users) {
          if (bufferedByHandle.size >= MAX_BUFFER && !bufferedByHandle.has(u.handle)) {
            const firstKey = bufferedByHandle.keys().next().value;
            bufferedByHandle.delete(firstKey);
          }
          bufferedByHandle.set(
            u.handle,
            graphql.mergeProfiles(bufferedByHandle.get(u.handle), u)
          );
        }
        emitUsers(users);
      }
    } catch (_) {
      // Passive read-only interceptor: fail silently
    }
  }

  window.addEventListener("message", (event) => {
    try {
      if (event.source !== window) return;
      const data = event.data;
      if (data && data.source === REQUEST_SOURCE && data.type === REQUEST_TYPE) {
        if (bufferedByHandle.size > 0) {
          emitUsers(Array.from(bufferedByHandle.values()));
        }
      }
    } catch (_) {}
  });

  function processJsonText(text) {
    if (typeof text !== "string" || text.length < 2) return;
    const first = text.charCodeAt(0);
    // Quick check for '{' (123) or '[' (91) after skipping whitespace
    if (first !== 123 && first !== 91 && !/^\s*[\[{]/.test(text.slice(0, 16))) {
      return;
    }
    try {
      const parsed = JSON.parse(text);
      emitPayloadUsers(parsed);
    } catch (_) {
      // Non-JSON response; ignore
    }
  }

  function extractFetchUrl(input) {
    try {
      if (typeof input === "string") return input;
      if (input instanceof URL) return input.href;
      if (input && typeof input.url === "string") return input.url;
    } catch (_) {}
    return "";
  }

  // Passive read-only window.fetch wrapper
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function xShieldFetch(input, init) {
      const url = extractFetchUrl(input);
      const shouldInspect = graphql.isTargetApiUrl(url);
      const promise = origFetch.apply(this, arguments);

      if (shouldInspect && promise && typeof promise.then === "function") {
        promise.then(
          (response) => {
            try {
              if (!response || !response.ok) return;
              const ct =
                response.headers && response.headers.get
                  ? response.headers.get("content-type") || ""
                  : "";
              if (ct && !/json|javascript|text\/plain/i.test(ct)) return;
              const clone = response.clone();
              clone
                .text()
                .then(processJsonText)
                .catch(() => {});
            } catch (_) {}
          },
          () => {}
        );
      }

      return promise;
    };
  }

  // Passive read-only XMLHttpRequest wrapper
  const XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    const xhrUrls = new WeakMap();
    const origOpen = XHR.prototype.open;
    const origSend = XHR.prototype.send;

    XHR.prototype.open = function xShieldOpen(method, url) {
      try {
        xhrUrls.set(this, typeof url === "string" ? url : String(url || ""));
      } catch (_) {}
      return origOpen.apply(this, arguments);
    };

    XHR.prototype.send = function xShieldSend() {
      try {
        const url = xhrUrls.get(this) || "";
        if (graphql.isTargetApiUrl(url)) {
          this.addEventListener(
            "load",
            function () {
              try {
                if (this.status < 200 || this.status >= 300) return;
                if (this.responseType === "json") {
                  emitPayloadUsers(this.response);
                } else if (
                  !this.responseType ||
                  this.responseType === "text"
                ) {
                  processJsonText(this.responseText);
                }
              } catch (_) {}
            },
            { once: true }
          );
        }
      } catch (_) {}
      return origSend.apply(this, arguments);
    };
  }
})();
