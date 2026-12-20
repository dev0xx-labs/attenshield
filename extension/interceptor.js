(function () {
  "use strict";

  const INSTALLED_SYM = Symbol.for("attenshield.interceptorInstalled");
  const GRAPHQL_SYM = Symbol.for("attenshield.graphql");
  if (globalThis[INSTALLED_SYM]) return;
  globalThis[INSTALLED_SYM] = true;

  const graphql = globalThis[GRAPHQL_SYM];
  if (!graphql || typeof graphql.extractUsersFromPayload !== "function") return;

  const MESSAGE_SOURCE = "attenshield-interceptor";
  const MESSAGE_TYPE = "ATTENSHIELD_USERS";
  const REQUEST_SOURCE = "attenshield-content";
  const REQUEST_TYPE = "ATTENSHIELD_SYNC_REQUEST";
  const MAX_BUFFER = 2000;
  const bufferedByHandle = new Map();
  const handledResponses = new WeakSet();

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
        const mergedBatch = [];
        for (const u of users) {
          if (
            bufferedByHandle.size >= MAX_BUFFER &&
            !bufferedByHandle.has(u.handle)
          ) {
            const firstKey = bufferedByHandle.keys().next().value;
            bufferedByHandle.delete(firstKey);
          }
          const merged = graphql.mergeProfiles(bufferedByHandle.get(u.handle), u);
          bufferedByHandle.set(u.handle, merged);
          mergedBatch.push(merged);
        }
        emitUsers(mergedBatch);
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
    window.fetch = function attenshieldFetch(input, init) {
      const reqUrl = extractFetchUrl(input);
      const shouldInspectReq = graphql.isTargetApiUrl(reqUrl);
      const promise = origFetch.apply(this, arguments);

      if (promise && typeof promise.then === "function") {
        promise.then(
          (response) => {
            try {
              if (!response || !response.ok) return;
              const resUrl = typeof response.url === "string" ? response.url : "";
              if (!shouldInspectReq && !graphql.isTargetApiUrl(resUrl)) return;
              const ct =
                response.headers && response.headers.get
                  ? response.headers.get("content-type") || ""
                  : "";
              if (ct && !/json|javascript|text\/plain/i.test(ct)) return;
              const clone = response.clone();
              handledResponses.add(response);
              handledResponses.add(clone);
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

  // Passive fallback hooks on Response.prototype.json and Response.prototype.text
  if (typeof Response === "function" && Response.prototype) {
    const origJson = Response.prototype.json;
    if (typeof origJson === "function") {
      Response.prototype.json = function attenshieldResponseJson() {
        const promise = origJson.apply(this, arguments);
        try {
          if (
            !handledResponses.has(this) &&
            graphql.isTargetApiUrl(this.url) &&
            promise &&
            typeof promise.then === "function"
          ) {
            handledResponses.add(this);
            promise.then((data) => emitPayloadUsers(data), () => {});
          }
        } catch (_) {}
        return promise;
      };
    }

    const origText = Response.prototype.text;
    if (typeof origText === "function") {
      Response.prototype.text = function attenshieldResponseText() {
        const promise = origText.apply(this, arguments);
        try {
          if (
            !handledResponses.has(this) &&
            graphql.isTargetApiUrl(this.url) &&
            promise &&
            typeof promise.then === "function"
          ) {
            handledResponses.add(this);
            promise.then((text) => processJsonText(text), () => {});
          }
        } catch (_) {}
        return promise;
      };
    }
  }

  // Passive read-only XMLHttpRequest wrapper
  const XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    const xhrUrls = new WeakMap();
    const origOpen = XHR.prototype.open;
    const origSend = XHR.prototype.send;

    XHR.prototype.open = function attenshieldOpen(method, url) {
      try {
        xhrUrls.set(this, typeof url === "string" ? url : String(url || ""));
      } catch (_) {}
      return origOpen.apply(this, arguments);
    };

    XHR.prototype.send = function attenshieldSend() {
      try {
        const reqUrl = xhrUrls.get(this) || "";
        this.addEventListener(
          "load",
          function () {
            try {
              if (this.status < 200 || this.status >= 300) return;
              const targetUrl =
                graphql.isTargetApiUrl(reqUrl) ||
                graphql.isTargetApiUrl(this.responseURL);
              if (!targetUrl) return;

              if (this.responseType === "json") {
                emitPayloadUsers(this.response);
              } else if (!this.responseType || this.responseType === "text") {
                processJsonText(this.responseText);
              } else if (
                this.responseType === "arraybuffer" &&
                this.response instanceof ArrayBuffer &&
                this.response.byteLength > 1 &&
                this.response.byteLength < 10_000_000 &&
                typeof TextDecoder === "function"
              ) {
                processJsonText(new TextDecoder("utf-8").decode(this.response));
              }
            } catch (_) {}
          },
          { once: true }
        );
      } catch (_) {}
      return origSend.apply(this, arguments);
    };
  }
})();
