// Stand-in for the claude.ai page runtime: the same doc/collection calls the game uses,
// carried over retained MQTT messages on a public broker. No accounts; anyone with the page can play or watch.
(function () {
  var PREFIX = 'sussaum-tennis/v3/';
  var qs = new URLSearchParams(location.search);
  var BROKER = qs.get('broker') || 'wss://broker.emqx.io:8084/mqtt';
  var RETAIN = !qs.get('noretain'), TAG = Math.random().toString(36).slice(2, 10);
  var client = null, ready = null, helloT = 0, echoT = 0;
  var cache = {}, seen = {}, mine = {}, docL = {}, colL = [], subbed = {};
  var parent = function (p) { return p.split('/').slice(0, -1).join('/'); };
  var clone = function (d) { return JSON.parse(JSON.stringify(d)); };
  function merge(a, b) {
    for (var k in b) {
      if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') merge(a[k], b[k]);
      else a[k] = b[k];
    }
    return a;
  }
  function snap(path) { var d = cache[path]; return { id: path.split('/').pop(), exists: !!d, data: function () { return d; } }; }
  function fire(path) {
    (docL[path] || []).slice().forEach(function (f) { f(snap(path)); });
    colL.forEach(function (c) { if (parent(path) === c.path) c.emit(); });
  }
  function netState(up) { try { window.dispatchEvent(new CustomEvent('tennis-net', { detail: { up: up } })); } catch (e) {} }
  // Retained messages are not something every public broker keeps. So besides retaining, a page that just
  // subscribed says hello, and every page that holds documents sends them again.
  function hello() { clearTimeout(helloT); helloT = setTimeout(function () { if (client && client.connected) client.publish(PREFIX + 'hello', TAG, { qos: 0 }); }, 300); }
  function resend(all) {
    if (!client || !client.connected) return;
    Object.keys(cache).forEach(function (path) {
      var isInput = path.indexOf('/inputs/') > 0, d = cache[path];
      if (all ? (mine[path] || isInput) : (mine[path] && !isInput && d && d.status === 'waiting')) client.publish(PREFIX + path, JSON.stringify(d), { qos: 1, retain: RETAIN });
    });
  }
  setInterval(function () { resend(false); }, 5000); // keep my open waiting room visible to newcomers
  function connect() {
    if (ready) return ready;
    ready = new Promise(function (res, rej) {
      if (!window.mqtt) return rej(new Error('mqtt library missing'));
      var done = false;
      client = window.mqtt.connect(BROKER, { clean: true, reconnectPeriod: 2000, connectTimeout: 8000 });
      client.on('connect', function () {
        client.subscribe(PREFIX + 'hello', { qos: 0 });
        Object.keys(subbed).forEach(function (t) { client.subscribe(t, { qos: 1 }); });
        netState(true); hello();
        if (!done) { done = true; res(); }
      });
      client.on('error', function () {});
      client.on('close', function () { netState(false); });
      client.on('message', function (topic, payload) {
        if (topic.indexOf(PREFIX) !== 0) return;
        var path = topic.slice(PREFIX.length), txt = payload.toString(), d = null;
        if (path === 'hello') { if (txt !== TAG) { clearTimeout(echoT); echoT = setTimeout(function () { resend(true); }, 100 + Math.random() * 400); } return; }
        // a player's own choice log has one writer; ignore its echoes so a late echo cannot roll it back
        if (mine[path] && path.indexOf('/inputs/') > 0) return;
        if (txt) { try { d = JSON.parse(txt); } catch (e) { return; } }
        if (d && typeof d === 'object') cache[path] = d; else delete cache[path];
        seen[path] = true; fire(path);
      });
      setTimeout(function () { if (!done) { done = true; rej(new Error('timeout')); } }, 9000);
    });
    return ready;
  }
  function sub(t) { if (subbed[t]) return; subbed[t] = true; if (client && client.connected) { client.subscribe(t, { qos: 1 }); hello(); } }
  function pub(path, d) {
    return new Promise(function (res, rej) {
      client.publish(PREFIX + path, JSON.stringify(d), { qos: 1, retain: RETAIN }, function (e) { e ? rej(e) : res(); });
    });
  }
  function doc(path) {
    return {
      id: path.split('/').pop(), path: path,
      get: function () {
        sub(PREFIX + path);
        return seen[path] ? Promise.resolve(snap(path)) : new Promise(function (r) { setTimeout(function () { r(snap(path)); }, 800); });
      },
      set: function (d) { cache[path] = clone(d); seen[path] = true; mine[path] = true; fire(path); return pub(path, cache[path]); },
      update: function (d) {
        if (!cache[path]) return Promise.reject({ code: 'invalid_argument', message: 'no such document' });
        merge(cache[path], clone(d)); mine[path] = true; fire(path); return pub(path, cache[path]);
      },
      delete: function () { delete cache[path]; fire(path); return new Promise(function (res) { client.publish(PREFIX + path, '', { qos: 1, retain: true }, function () { res(); }); }); },
      onSnapshot: function (cb) {
        (docL[path] = docL[path] || []).push(cb); sub(PREFIX + path);
        if (seen[path]) setTimeout(function () { cb(snap(path)); }, 0);
        else setTimeout(function () { if (!seen[path]) { seen[path] = true; cb(snap(path)); } }, 1500);
        return function () { docL[path] = (docL[path] || []).filter(function (f) { return f !== cb; }); };
      },
      collection: function (s) { return col(path + '/' + s); }
    };
  }
  function col(path) {
    var q = {
      orderBy: function () { return q; }, limit: function () { return q; }, where: function () { return q; },
      doc: function (id) { return doc(path + '/' + id); },
      onSnapshot: function (cb) {
        var c = { path: path, t: 0, emit: function () {
          clearTimeout(c.t);
          c.t = setTimeout(function () {
            var docs = Object.keys(cache).filter(function (k) { return parent(k) === path; }).map(snap)
              .sort(function (a, b) { return (b.data().created || 0) - (a.data().created || 0); }).slice(0, 60);
            cb({ docs: docs });
          }, 40);
        } };
        colL.push(c); sub(PREFIX + path + '/+'); setTimeout(c.emit, 1200);
        return function () { colL = colL.filter(function (x) { return x !== c; }); };
      }
    };
    return q;
  }
  var myId;
  try { myId = localStorage.getItem('tennis-id'); if (!myId) { myId = 'p' + Math.random().toString(36).slice(2, 12); localStorage.setItem('tennis-id', myId); } }
  catch (e) { myId = 'p' + Math.random().toString(36).slice(2, 12); }
  var user = { id: function () { return Promise.resolve(myId); }, can: function () { return Promise.resolve(true); }, profiles: function () { return Promise.resolve({}); } };
  window.STANDALONE = true;
  window.claude = { use: function (name) {
    if (name === 'db') return connect().then(function () { return { doc: doc, collection: col }; }, function () { return null; });
    return Promise.resolve(name === 'user' ? user : null);
  } };
})();
