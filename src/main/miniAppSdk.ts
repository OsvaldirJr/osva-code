import type { MiniAppManifest } from '../shared/miniApps'
import { MINI_APP_LIMITS } from '../shared/miniApps'

/**
 * SDK carregado antes de qualquer script do Mini App (window.osva).
 *
 * O iframe roda com origem opaca (sandbox sem allow-same-origin), onde o
 * localStorage do navegador não existe. O SDK troca localStorage e
 * sessionStorage por versões em memória: a do localStorage já chega com os
 * dados gravados (embutidos neste arquivo) e cada escrita vai para o OsvaCode
 * pela ponte postMessage. Assim um HTML comum que usa localStorage continua
 * funcionando e os dados sobrevivem a reinicializações.
 */
export function miniAppSdkSource(manifest: MiniAppManifest, snapshot: Record<string, string>): string {
  const json = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c')
  return `(function () {
  'use strict';
  var MANIFEST = ${json(manifest)};
  var QUOTA = ${MINI_APP_LIMITS.maxStorageBytes};
  var store = new Map(Object.entries(${json(snapshot)}));
  var host = window.parent;
  var seq = 0;
  var pending = new Map();

  function post(message) {
    message.__osva = 1;
    try { host.postMessage(message, '*'); } catch (err) { /* sem host: nada a fazer */ }
  }

  function call(method, args) {
    return new Promise(function (resolve, reject) {
      var id = ++seq;
      pending.set(id, { resolve: resolve, reject: reject });
      post({ type: 'call', id: id, method: method, args: args || [] });
    });
  }

  function background(method, args) {
    call(method, args).catch(function (err) {
      console.error('[osva] ' + method + ' falhou:', err && err.message ? err.message : err);
    });
  }

  window.addEventListener('message', function (event) {
    if (event.source !== host) return;
    var data = event.data;
    if (!data || data.__osva !== 1) return;
    if (data.type === 'result') {
      var entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.ok) entry.resolve(data.value);
      else entry.reject(new Error(data.error || 'Falha na ponte do OsvaCode.'));
    } else if (data.type === 'ping') {
      post({ type: 'pong', n: data.n });
    }
  });

  function bytes(map) {
    var total = 0;
    map.forEach(function (value, key) { total += (key.length + value.length) * 2; });
    return total;
  }

  function makeStorage(map, persist) {
    var api = {
      getItem: function (key) {
        key = String(key);
        return map.has(key) ? map.get(key) : null;
      },
      setItem: function (key, value) {
        key = String(key);
        value = String(value);
        if (persist) {
          var previous = map.has(key) ? (key.length + map.get(key).length) * 2 : 0;
          if (bytes(map) - previous + (key.length + value.length) * 2 > QUOTA) {
            throw new DOMException('O Mini App passou do limite de 5 MB de dados.', 'QuotaExceededError');
          }
        }
        map.set(key, value);
        if (persist) background('storage.set', [key, value]);
      },
      removeItem: function (key) {
        key = String(key);
        if (!map.has(key)) return;
        map.delete(key);
        if (persist) background('storage.remove', [key]);
      },
      clear: function () {
        map.clear();
        if (persist) background('storage.clear', []);
      },
      key: function (index) {
        var keys = Array.from(map.keys());
        return index >= 0 && index < keys.length ? keys[index] : null;
      }
    };
    return new Proxy(api, {
      get: function (target, prop) {
        if (prop === 'length') return map.size;
        if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(target, prop)) return target[prop];
        if (typeof prop === 'string') return map.has(prop) ? map.get(prop) : undefined;
        return undefined;
      },
      set: function (target, prop, value) {
        if (typeof prop === 'string') api.setItem(prop, value);
        return true;
      },
      deleteProperty: function (target, prop) {
        if (typeof prop === 'string') api.removeItem(prop);
        return true;
      },
      has: function (target, prop) {
        return typeof prop === 'string' && (map.has(prop) || prop in target);
      },
      ownKeys: function () { return Array.from(map.keys()); },
      getOwnPropertyDescriptor: function (target, prop) {
        if (typeof prop === 'string' && map.has(prop)) {
          return { value: map.get(prop), writable: true, enumerable: true, configurable: true };
        }
        return undefined;
      }
    });
  }

  var local = makeStorage(store, true);
  var session = makeStorage(new Map(), false);
  try { Object.defineProperty(window, 'localStorage', { value: local, configurable: true, enumerable: true }); } catch (err) {}
  try { Object.defineProperty(window, 'sessionStorage', { value: session, configurable: true, enumerable: true }); } catch (err) {}

  var clipboard = {
    readText: function () { return call('clipboard.readText'); },
    writeText: function (text) { return call('clipboard.writeText', [String(text)]); }
  };
  try { Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true }); } catch (err) {}

  window.osva = Object.freeze({
    version: 1,
    manifest: MANIFEST,
    storage: Object.freeze({
      get: function (key, fallback) {
        var raw = local.getItem(key);
        if (raw === null) return fallback;
        try { return JSON.parse(raw); } catch (err) { return raw; }
      },
      set: function (key, value) { local.setItem(key, JSON.stringify(value)); },
      remove: function (key) { local.removeItem(key); },
      keys: function () { return Array.from(store.keys()); },
      clear: function () { local.clear(); }
    }),
    clipboard: Object.freeze(clipboard),
    project: Object.freeze({
      info: function () { return call('project.info'); },
      list: function () { return call('project.list'); },
      readFile: function (path) { return call('project.readFile', [String(path)]); }
    })
  });

  function report(kind, message, source, line) {
    post({ type: 'error', kind: kind, message: String(message || 'Erro desconhecido'), source: source || '', line: line || 0 });
  }
  window.addEventListener('error', function (event) {
    report('error', event.message || (event.error && event.error.message), event.filename, event.lineno);
  });
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    report('promise', reason && reason.message ? reason.message : reason, '', 0);
  });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { post({ type: 'ready' }); });
  } else {
    post({ type: 'ready' });
  }
})();
`
}
