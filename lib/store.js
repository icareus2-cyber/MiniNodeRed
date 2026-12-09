const Database = require("better-sqlite3");
const {
  randomUUID,
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} = require("node:crypto");
// Ordered migrations (SQL, or a function for data changes); PRAGMA user_version
// records how many have run.
const migrations = [
  `CREATE TABLE IF NOT EXISTS flows (id TEXT PRIMARY KEY, name TEXT NOT NULL, document TEXT NOT NULL, updated TEXT NOT NULL);`,
  `CREATE TABLE flow_revisions (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
     name TEXT NOT NULL, document TEXT NOT NULL, created TEXT NOT NULL);
   CREATE INDEX flow_revisions_flow ON flow_revisions(flow_id, id);
   INSERT INTO flow_revisions (flow_id, name, document, created) SELECT id, name, document, updated FROM flows;
   CREATE TABLE tests (
     id TEXT PRIMARY KEY,
     flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
     name TEXT NOT NULL, document TEXT NOT NULL, updated TEXT NOT NULL);
   CREATE INDEX tests_flow ON tests(flow_id);
   CREATE TABLE test_runs (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     test_id TEXT NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
     device TEXT NOT NULL, passed INTEGER NOT NULL, result TEXT NOT NULL,
     started TEXT NOT NULL, duration_ms INTEGER NOT NULL);
   CREATE INDEX test_runs_test ON test_runs(test_id, id);
   CREATE TABLE devices (
     id TEXT PRIMARY KEY, status TEXT, telemetry TEXT,
     first_seen TEXT NOT NULL, last_seen TEXT NOT NULL);
   CREATE TABLE deployments (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     flow_id TEXT, flow_name TEXT NOT NULL, action TEXT NOT NULL, board TEXT NOT NULL,
     port TEXT, build TEXT NOT NULL, ok INTEGER NOT NULL, size TEXT, message TEXT, created TEXT NOT NULL);
   CREATE INDEX deployments_build ON deployments(build);`,
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  // MQTT in/out became Radio in/out (protocol MQTT): rename boxes that still have
  // the old default name and record the protocol. Custom names stay as they are.
  (db) => {
    const rename = { "MQTT in": "Radio in", "MQTT out": "Radio out" };
    const update = db.prepare("UPDATE flows SET document = ? WHERE id = ?");
    for (const row of db.prepare("SELECT id, document FROM flows").all()) {
      const flow = JSON.parse(row.document);
      let changed = false;
      for (const n of flow.nodes || [])
        if (n.type === "mqtt-in" || n.type === "mqtt-out") {
          if (rename[n.label]) ((n.label = rename[n.label]), (changed = true));
          n.config ||= {};
          if (!n.config.protocol)
            ((n.config.protocol = "mqtt"), (changed = true));
        }
      if (changed) update.run(JSON.stringify(flow), row.id);
    }
  },
  // User accounts (admin-created), login sessions, settings per user, and who owns
  // each flow. Flows with no owner (made before accounts) go to the first admin.
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL UNIQUE COLLATE NOCASE,
     hash TEXT NOT NULL,
     admin INTEGER NOT NULL DEFAULT 0,
     disabled INTEGER NOT NULL DEFAULT 0,
     created TEXT NOT NULL,
     last_login TEXT);
   CREATE TABLE sessions (
     token TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created TEXT NOT NULL,
     expires TEXT NOT NULL);
   CREATE TABLE user_settings (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     key TEXT NOT NULL,
     value TEXT NOT NULL,
     PRIMARY KEY (user_id, key));
   ALTER TABLE flows ADD COLUMN owner INTEGER REFERENCES users(id) ON DELETE CASCADE;
   ALTER TABLE flows ADD COLUMN shared INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE deployments ADD COLUMN owner INTEGER;
   CREATE INDEX flows_owner ON flows(owner);`,
  // Products: a complete circuit (a board with its parts wired, wiring steps and a
  // starter flow). The ones in examples/products/ are added once (builtin = 1, with
  // their number); an admin saves more from the editor. document = the starter flow.
  `CREATE TABLE products (
     name TEXT PRIMARY KEY,
     number INTEGER,
     title TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     wiring TEXT NOT NULL DEFAULT '[]',
     safety TEXT NOT NULL DEFAULT '',
     document TEXT NOT NULL,
     tests TEXT NOT NULL DEFAULT '[]',
     builtin INTEGER NOT NULL DEFAULT 0,
     owner INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created TEXT NOT NULL,
     updated TEXT NOT NULL);
   CREATE TABLE product_seeds (name TEXT PRIMARY KEY);`,
  // Device IDs given out by the 📱 PWA button: each belongs to one account (owner;
  // NULL: this PC before accounts) and to one board, a chip of one flow, so two
  // boards never share an ID (their MQTT topics and .local names would mix up).
  // Unique on the whole server, letter case ignored (.local names ignore it too).
  `CREATE TABLE device_ids (
     id TEXT PRIMARY KEY COLLATE NOCASE,
     owner INTEGER REFERENCES users(id) ON DELETE CASCADE,
     flow_id TEXT REFERENCES flows(id) ON DELETE SET NULL,
     chip TEXT NOT NULL DEFAULT '',
     created TEXT NOT NULL,
     updated TEXT NOT NULL);
   CREATE INDEX device_ids_owner ON device_ids(owner);
   CREATE INDEX device_ids_flow ON device_ids(flow_id, chip);`,
  // The board's QR link: it carries its access key (and a broker password), so only
  // its owner reads it (Account → My boards → QR, to add phones).
  `ALTER TABLE device_ids ADD COLUMN link TEXT;`,
  // The phones that may switch a board: each has its own access key and QR link, so
  // one can be removed without the others (the board's firmware lists the keys).
  `CREATE TABLE phone_keys (
     device_id TEXT NOT NULL COLLATE NOCASE REFERENCES device_ids(id) ON DELETE CASCADE,
     position INTEGER NOT NULL,
     name TEXT NOT NULL,
     key TEXT NOT NULL,
     link TEXT NOT NULL,
     created TEXT NOT NULL,
     PRIMARY KEY (device_id, position));`,
  // Control panels (lib/controlpanel.js): screens that control and watch boards over
  // MQTT. document = the checked panel, with its broker password (never sent to pages).
  `CREATE TABLE control_panels (
     id TEXT PRIMARY KEY,
     owner INTEGER REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     document TEXT NOT NULL,
     created TEXT NOT NULL,
     updated TEXT NOT NULL);
   CREATE INDEX control_panels_owner ON control_panels(owner);`,
];
// Products: the row stored (JSON text for the lists and the flow) and the object read.
function productRow(p, owner) {
  const time = new Date().toISOString();
  return {
    name: p.name,
    number: Number.isInteger(p.number) ? p.number : null,
    title: p.title,
    description: p.description || "",
    wiring: JSON.stringify(p.wiring || []),
    safety: p.safety || "",
    document: JSON.stringify(p.flow),
    tests: JSON.stringify(p.tests || []),
    builtin: p.builtin ? 1 : 0,
    owner,
    created: time,
    updated: time,
  };
}
function productOf(r) {
  return {
    name: r.name,
    number: r.number,
    title: r.title,
    description: r.description,
    wiring: JSON.parse(r.wiring),
    safety: r.safety,
    flow: JSON.parse(r.document),
    tests: JSON.parse(r.tests),
    builtin: !!r.builtin,
    owner: r.owner,
    ownerName: r.owner_name ?? null,
    created: r.created,
    updated: r.updated,
  };
}
// Passwords: scrypt with a random salt ("scrypt$<salt hex>$<hash hex>").
const SCRYPT = { N: 16384, r: 8, p: 1 };
function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(password), salt, 32, SCRYPT);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}
function checkPassword(password, stored) {
  const [kind, salt, hash] = String(stored || "").split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "hex");
  const got = scryptSync(String(password), Buffer.from(salt, "hex"), want.length, SCRYPT);
  return want.length === got.length && timingSafeEqual(want, got);
}
// Rules for names and passwords of accounts.
function checkAccount(name, password) {
  if (name !== undefined && !/^[A-Za-z0-9._-]{2,32}$/.test(String(name)))
    throw Error("User name: 2–32 letters, digits, . _ or -.");
  if (password !== undefined && String(password).length < 8)
    throw Error("Password: at least 8 characters.");
  if (password !== undefined && String(password).length > 200)
    throw Error("Password: at most 200 characters.");
}
const SESSION_DAYS = 14;
const tokenHash = (token) => createHash("sha256").update(String(token)).digest("hex");
const KEEP_REVISIONS = 50,
  KEEP_RUNS = 20;
const now = () => new Date().toISOString();
const json = (text) => (text ? JSON.parse(text) : null);
function openStore(file) {
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  const version = db.pragma("user_version", { simple: true });
  db.transaction(() => {
    for (let v = version; v < migrations.length; v++)
      typeof migrations[v] === "function"
        ? migrations[v](db)
        : db.exec(migrations[v]);
    db.pragma(`user_version = ${migrations.length}`);
  })();
  const q = (sql) => db.prepare(sql);
  const stmt = {
    listFlows: q(
      `SELECT f.id, f.name, f.updated, f.owner, f.shared, u.name AS owner_name,
         (SELECT COUNT(*) FROM tests t WHERE t.flow_id = f.id) AS tests
       FROM flows f LEFT JOIN users u ON u.id = f.owner ORDER BY f.updated DESC`,
    ),
    getFlow: q("SELECT document FROM flows WHERE id = ?"),
    getFlowRow: q("SELECT id, owner, shared FROM flows WHERE id = ?"),
    upsertFlow: q(
      "INSERT INTO flows (id, name, document, updated, owner) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, document=excluded.document, updated=excluded.updated",
    ),
    shareFlow: q("UPDATE flows SET shared = ? WHERE id = ?"),
    // Products
    listProducts: q(
      `SELECT p.*, u.name AS owner_name FROM products p LEFT JOIN users u ON u.id = p.owner
       ORDER BY p.number IS NULL, p.number, p.title COLLATE NOCASE`,
    ),
    getProduct: q("SELECT * FROM products WHERE name = ?"),
    insertProduct: q(
      `INSERT INTO products (name, number, title, description, wiring, safety, document, tests, builtin, owner, created, updated)
       VALUES (@name, @number, @title, @description, @wiring, @safety, @document, @tests, @builtin, @owner, @created, @updated)`,
    ),
    updateProduct: q(
      `UPDATE products SET title = @title, description = @description, wiring = @wiring, safety = @safety,
         document = @document, tests = @tests, updated = @updated WHERE name = @name`,
    ),
    deleteProduct: q("DELETE FROM products WHERE name = ?"),
    seeded: q("SELECT 1 FROM product_seeds WHERE name = ?"),
    markSeeded: q("INSERT OR IGNORE INTO product_seeds VALUES (?)"),
    // Users and sessions
    countUsers: q("SELECT COUNT(*) AS n FROM users"),
    countAdmins: q("SELECT COUNT(*) AS n FROM users WHERE admin = 1 AND disabled = 0"),
    listUsers: q(
      `SELECT u.id, u.name, u.admin, u.disabled, u.created, u.last_login,
         (SELECT COUNT(*) FROM flows f WHERE f.owner = u.id) AS flows
       FROM users u ORDER BY u.name`,
    ),
    getUser: q("SELECT * FROM users WHERE id = ?"),
    userByName: q("SELECT * FROM users WHERE name = ?"),
    addUser: q("INSERT INTO users (name, hash, admin, created) VALUES (?,?,?,?)"),
    setHash: q("UPDATE users SET hash = ? WHERE id = ?"),
    setAdmin: q("UPDATE users SET admin = ? WHERE id = ?"),
    setDisabled: q("UPDATE users SET disabled = ? WHERE id = ?"),
    deleteUser: q("DELETE FROM users WHERE id = ?"),
    loggedIn: q("UPDATE users SET last_login = ? WHERE id = ?"),
    claimFlows: q("UPDATE flows SET owner = ? WHERE owner IS NULL"),
    claimDeployments: q("UPDATE deployments SET owner = ? WHERE owner IS NULL"),
    claimPanels: q("UPDATE control_panels SET owner = ? WHERE owner IS NULL"),
    addSession: q("INSERT INTO sessions VALUES (?,?,?,?)"),
    getSession: q(
      `SELECT u.id, u.name, u.admin, u.disabled, s.expires FROM sessions s
       JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
    ),
    deleteSession: q("DELETE FROM sessions WHERE token = ?"),
    deleteUserSessions: q("DELETE FROM sessions WHERE user_id = ?"),
    pruneSessions: q("DELETE FROM sessions WHERE expires < ?"),
    getUserSettings: q("SELECT key, value FROM user_settings WHERE user_id = ?"),
    putUserSetting: q(
      "INSERT INTO user_settings VALUES (?,?,?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value",
    ),
    deleteUserSetting: q("DELETE FROM user_settings WHERE user_id = ? AND key = ?"),
    lastRevision: q(
      "SELECT document FROM flow_revisions WHERE flow_id = ? ORDER BY id DESC LIMIT 1",
    ),
    addRevision: q(
      "INSERT INTO flow_revisions (flow_id, name, document, created) VALUES (?,?,?,?)",
    ),
    pruneRevisions: q(
      "DELETE FROM flow_revisions WHERE flow_id = ? AND id NOT IN (SELECT id FROM flow_revisions WHERE flow_id = ? ORDER BY id DESC LIMIT ?)",
    ),
    listRevisions: q(
      "SELECT id, name, created, json_array_length(document, '$.nodes') AS nodes, json_array_length(document, '$.edges') AS edges FROM flow_revisions WHERE flow_id = ? ORDER BY id DESC",
    ),
    getRevision: q(
      "SELECT document FROM flow_revisions WHERE flow_id = ? AND id = ?",
    ),
    deleteFlow: q("DELETE FROM flows WHERE id = ?"),
    listTests: q(
      `SELECT t.id, t.document, r.passed, r.started, r.device FROM tests t
       LEFT JOIN test_runs r ON r.id = (SELECT MAX(id) FROM test_runs WHERE test_id = t.id)
       WHERE t.flow_id = ? ORDER BY t.name`,
    ),
    getTest: q("SELECT flow_id, document FROM tests WHERE id = ?"),
    upsertTest: q(
      "INSERT INTO tests VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, document=excluded.document, updated=excluded.updated WHERE tests.flow_id = excluded.flow_id",
    ),
    deleteTest: q("DELETE FROM tests WHERE id = ?"),
    addRun: q(
      "INSERT INTO test_runs (test_id, device, passed, result, started, duration_ms) VALUES (?,?,?,?,?,?)",
    ),
    pruneRuns: q(
      "DELETE FROM test_runs WHERE test_id = ? AND id NOT IN (SELECT id FROM test_runs WHERE test_id = ? ORDER BY id DESC LIMIT ?)",
    ),
    listRuns: q(
      "SELECT id, device, passed, result, started, duration_ms FROM test_runs WHERE test_id = ? ORDER BY id DESC",
    ),
    getDevice: q("SELECT * FROM devices WHERE id = ?"),
    upsertDevice: q(
      `INSERT INTO devices (id, status, telemetry, first_seen, last_seen) VALUES (@id, @status, @telemetry, @time, @time)
       ON CONFLICT(id) DO UPDATE SET status = COALESCE(@status, status), telemetry = COALESCE(@telemetry, telemetry), last_seen = @time`,
    ),
    listDevices: q(
      `SELECT d.*, (SELECT json_object('flow_name', flow_name, 'created', created, 'board', board) FROM deployments
        WHERE build = json_extract(d.telemetry, '$.build') AND ok = 1 AND action = 'upload' ORDER BY id DESC LIMIT 1) AS deployment
       FROM devices d ORDER BY last_seen DESC`,
    ),
    deleteDevice: q("DELETE FROM devices WHERE id = ?"),
    addDeployment: q(
      `INSERT INTO deployments (flow_id, flow_name, action, board, port, build, ok, size, message, created, owner)
       VALUES (@flowId, @flowName, @action, @board, @port, @build, @ok, @size, @message, @created, @owner)`,
    ),
    listDeployments: q("SELECT * FROM deployments ORDER BY id DESC LIMIT ?"),
    listOwnDeployments: q(
      "SELECT * FROM deployments WHERE owner = ? ORDER BY id DESC LIMIT ?",
    ),
    getSettings: q("SELECT key, value FROM settings"),
    putSetting: q(
      "INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ),
    deleteSetting: q("DELETE FROM settings WHERE key = ?"),
    // Device IDs
    listDeviceIds: q(
      `SELECT d.id, d.owner, d.flow_id, d.chip, d.updated, d.link, f.name AS flow_name
       FROM device_ids d LEFT JOIN flows f ON f.id = d.flow_id
       WHERE d.owner IS ? ORDER BY d.updated DESC`,
    ),
    getDeviceId: q(
      `SELECT d.id, d.owner, d.flow_id, d.chip, f.name AS flow_name
       FROM device_ids d LEFT JOIN flows f ON f.id = d.flow_id WHERE d.id = ?`,
    ),
    putDeviceId: q(
      `INSERT INTO device_ids (id, owner, flow_id, chip, link, created, updated) VALUES (@id, @owner, @flow, @chip, @link, @time, @time)
       ON CONFLICT(id) DO UPDATE SET flow_id = excluded.flow_id, chip = excluded.chip, updated = excluded.updated,
         link = CASE WHEN excluded.link IS NOT NULL THEN excluded.link
                     WHEN device_ids.flow_id IS excluded.flow_id AND device_ids.chip = excluded.chip THEN device_ids.link END`,
    ),
    // The board's old ID, when it gets another one.
    releaseDeviceIds: q("DELETE FROM device_ids WHERE owner IS ? AND flow_id = ? AND chip = ? AND id <> ?"),
    deleteDeviceId: q("DELETE FROM device_ids WHERE id = ? AND owner IS ?"),
    listPhones: q("SELECT name, key, link, created FROM phone_keys WHERE device_id = ? ORDER BY position"),
    clearPhones: q("DELETE FROM phone_keys WHERE device_id = ?"),
    addPhone: q("INSERT INTO phone_keys (device_id, position, name, key, link, created) VALUES (?,?,?,?,?,?)"),
    // Control panels
    listPanels: q(
      `SELECT p.id, p.name, p.owner, p.updated, u.name AS owner_name,
         json_array_length(p.document, '$.widgets') AS widgets
       FROM control_panels p LEFT JOIN users u ON u.id = p.owner ORDER BY p.updated DESC`,
    ),
    getPanel: q("SELECT * FROM control_panels WHERE id = ?"),
    insertPanel: q("INSERT INTO control_panels (id, owner, name, document, created, updated) VALUES (?,?,?,?,?,?)"),
    updatePanel: q("UPDATE control_panels SET name = ?, document = ?, updated = ? WHERE id = ?"),
    deletePanel: q("DELETE FROM control_panels WHERE id = ?"),
  };
  // Who may do what with a flow. user: { id, admin } of the logged-in account, or
  // undefined without accounts (one person on this PC: everything allowed).
  const canRead = (row, user) =>
    !!row && (!user || user.admin || row.owner === user.id || !!row.shared);
  const canWrite = (row, user) =>
    !!row && (!user || user.admin || row.owner === user.id);
  const flowRow = (id) => stmt.getFlowRow.get(id);
  // Control panels belong to one account (an admin sees all; without accounts, all).
  const ownsPanel = (row, user) => !!row && (!user || user.admin || row.owner === user.id);
  return {
    db,
    close: () => db.close(),
    listPanels: (user) =>
      stmt.listPanels
        .all()
        .filter((r) => ownsPanel(r, user))
        .map((r) => ({ id: r.id, name: r.name, updated: r.updated, widgets: r.widgets, owner: r.owner_name ?? null })),
    // The panel (with its broker password), or null when missing or not the user's.
    getPanel: (id, user) => {
      const row = stmt.getPanel.get(String(id));
      return ownsPanel(row, user) ? { id: row.id, ...JSON.parse(row.document), updated: row.updated } : null;
    },
    // doc: a checked panel (lib/controlpanel.js checkPanel). A new id without one, or
    // when the id is someone else's.
    savePanel: db.transaction((id, doc, user) => {
      const time = now();
      const row = id ? stmt.getPanel.get(String(id)) : null;
      const { id: _drop, updated: _u, ...body } = doc;
      if (row && ownsPanel(row, user)) {
        stmt.updatePanel.run(body.name, JSON.stringify(body), time, row.id);
        return { id: row.id, ...body, updated: time };
      }
      const fresh = randomUUID();
      stmt.insertPanel.run(fresh, user?.id ?? null, body.name, JSON.stringify(body), time, time);
      return { id: fresh, ...body, updated: time };
    }),
    deletePanel: (id, user) => {
      const row = stmt.getPanel.get(String(id));
      if (!ownsPanel(row, user)) return false;
      return stmt.deletePanel.run(row.id).changes > 0;
    },
    // Own flows and shared examples (an admin sees everyone's).
    listFlows: (user) =>
      stmt.listFlows
        .all()
        .filter((r) => canRead(r, user))
        .map((r) => ({
          id: r.id,
          name: r.name,
          updated: r.updated,
          tests: r.tests,
          shared: !!r.shared,
          owner: r.owner_name || null,
          mine: !user || r.owner === user.id,
        })),
    getFlow: (id, user) =>
      canRead(flowRow(id), user) ? json(stmt.getFlow.get(id)?.document) : null,
    canReadFlow: (id, user) => canRead(flowRow(id), user),
    canWriteFlow: (id, user) => canWrite(flowRow(id), user),
    // Saves the flow and records a revision when the graph actually changed. A
    // flow the user may not change (a shared example) is saved as their own copy.
    saveFlow: db.transaction((flow, user) => {
      let id = flow.id || randomUUID();
      const row = flowRow(id);
      if (row && !canWrite(row, user)) id = randomUUID();
      const doc = {
        ...flow,
        id,
        name: String(flow.name || "Untitled flow").slice(0, 100),
      };
      const text = JSON.stringify(doc),
        time = now();
      stmt.upsertFlow.run(id, doc.name, text, time, user ? user.id : null);
      if (stmt.lastRevision.get(id)?.document !== text) {
        stmt.addRevision.run(id, doc.name, text, time);
        stmt.pruneRevisions.run(id, id, KEEP_REVISIONS);
      }
      return doc;
    }),
    deleteFlow: (id, user) =>
      canWrite(flowRow(id), user) && stmt.deleteFlow.run(id).changes > 0,
    // All-or-nothing bulk delete; returns how many flows existed and were removed.
    deleteFlows: db.transaction((ids, user) => {
      if (ids.some((id) => flowRow(id) && !canWrite(flowRow(id), user)))
        throw Object.assign(Error("You can only delete your own flows."), {
          status: 403,
        });
      return ids.reduce((count, id) => count + stmt.deleteFlow.run(id).changes, 0);
    }),
    // Shared examples: every user sees them (and saves changes as a copy).
    shareFlow: (id, shared) => stmt.shareFlow.run(shared ? 1 : 0, id).changes > 0,
    listRevisions: (flowId) => stmt.listRevisions.all(flowId),
    getRevision: (flowId, id) =>
      json(stmt.getRevision.get(flowId, id)?.document),
    listTests: (flowId) =>
      stmt.listTests.all(flowId).map((r) => ({
        ...json(r.document),
        last: r.started
          ? { passed: !!r.passed, started: r.started, device: r.device }
          : null,
      })),
    getTest: (id) => {
      const r = stmt.getTest.get(id);
      return r && { ...json(r.document), flowId: r.flow_id };
    },
    saveTest(flowId, test) {
      if (!stmt.getFlow.get(flowId))
        throw Object.assign(Error("Save the flow before adding tests."), {
          status: 404,
        });
      const doc = { ...test, id: test.id || randomUUID() };
      const r = stmt.upsertTest.run(
        doc.id,
        flowId,
        doc.name,
        JSON.stringify(doc),
        now(),
      );
      if (!r.changes) throw Error("That test belongs to another flow.");
      return doc;
    },
    deleteTest: (id) => stmt.deleteTest.run(id).changes > 0,
    recordRun: db.transaction((testId, result) => {
      stmt.addRun.run(
        testId,
        result.device,
        result.passed ? 1 : 0,
        JSON.stringify(result),
        now(),
        result.durationMs,
      );
      stmt.pruneRuns.run(testId, testId, KEEP_RUNS);
    }),
    listRuns: (testId) =>
      stmt.listRuns
        .all(testId)
        .map((r) => ({ ...r, passed: !!r.passed, result: json(r.result) })),
    touchDevice(id, { status, telemetry }) {
      stmt.upsertDevice.run({
        id,
        status: status === undefined ? null : String(status).slice(0, 32),
        telemetry:
          telemetry === undefined
            ? null
            : JSON.stringify(telemetry).slice(0, 2048),
        time: now(),
      });
    },
    listDevices: () =>
      stmt.listDevices.all().map((d) => ({
        ...d,
        telemetry: json(d.telemetry),
        deployment: json(d.deployment),
      })),
    deleteDevice: (id) => stmt.deleteDevice.run(id).changes > 0,
    addDeployment: (d) =>
      stmt.addDeployment.run({
        port: null,
        message: null,
        flowId: null,
        owner: null,
        ...d,
        ok: d.ok ? 1 : 0,
        size: d.size ? JSON.stringify(d.size) : null,
        created: now(),
      }),
    // A user sees their own build and upload history (an admin sees all).
    listDeployments: (limit = 30, user) =>
      (user && !user.admin
        ? stmt.listOwnDeployments.all(user.id, limit)
        : stmt.listDeployments.all(limit)
      ).map((d) => ({ ...d, ok: !!d.ok, size: json(d.size) })),
    // Secrets live in the same table but are never returned by getSettings().
    getSecret: (key) =>
      stmt.getSettings.all().find((r) => r.key === "secret:" + key)?.value ??
      null,
    setSecret: (key, value) => stmt.putSetting.run("secret:" + key, value),
    getSettings: () =>
      Object.fromEntries(
        stmt.getSettings
          .all()
          .filter((r) => !r.key.startsWith("secret:"))
          .map((r) => [r.key, r.value]),
      ),
    // Empty values are removed so "forget" leaves nothing behind.
    saveSettings: db.transaction((values) => {
      for (const [key, value] of Object.entries(values))
        value === ""
          ? stmt.deleteSetting.run(key)
          : stmt.putSetting.run(key, value);
    }),
    // ── Accounts ──
    userCount: () => stmt.countUsers.get().n,
    listUsers: () =>
      stmt.listUsers.all().map((u) => ({
        ...u,
        admin: !!u.admin,
        disabled: !!u.disabled,
      })),
    // The first admin also gets the flows, history and settings made before accounts.
    createUser: db.transaction(({ name, password, admin = false }) => {
      checkAccount(name, password);
      if (stmt.userByName.get(name))
        throw Object.assign(Error(`User “${name}” already exists.`), { status: 409 });
      const first = stmt.countUsers.get().n === 0;
      const id = Number(
        stmt.addUser.run(String(name), hashPassword(password), admin || first ? 1 : 0, now())
          .lastInsertRowid,
      );
      if (first) {
        stmt.claimFlows.run(id);
        stmt.claimDeployments.run(id);
        stmt.claimPanels.run(id);
        for (const r of stmt.getSettings.all())
          if (!r.key.startsWith("secret:")) stmt.putUserSetting.run(id, r.key, r.value);
      }
      return { id, name: String(name), admin: !!(admin || first) };
    }),
    updateUser: db.transaction((id, { password, admin, disabled }) => {
      const u = stmt.getUser.get(id);
      if (!u) throw Object.assign(Error("User not found"), { status: 404 });
      checkAccount(undefined, password);
      // There must always be an admin who can log in.
      const losesAdmin =
        (admin === false && u.admin) || (disabled === true && u.admin && !u.disabled);
      if (losesAdmin && stmt.countAdmins.get().n <= 1)
        throw Error("Keep at least one admin who can log in.");
      if (password !== undefined) {
        stmt.setHash.run(hashPassword(password), id);
        stmt.deleteUserSessions.run(id); // logged out everywhere
      }
      if (admin !== undefined) stmt.setAdmin.run(admin ? 1 : 0, id);
      if (disabled !== undefined) {
        stmt.setDisabled.run(disabled ? 1 : 0, id);
        if (disabled) stmt.deleteUserSessions.run(id);
      }
      return true;
    }),
    // Deletes the account and its flows (shared examples it owned too).
    deleteUser: db.transaction((id) => {
      const u = stmt.getUser.get(id);
      if (!u) return false;
      if (u.admin && !u.disabled && stmt.countAdmins.get().n <= 1)
        throw Error("Keep at least one admin who can log in.");
      return stmt.deleteUser.run(id).changes > 0;
    }),
    // Checks a login; returns { id, name, admin } or null.
    checkLogin(name, password) {
      const u = stmt.userByName.get(String(name || ""));
      // Hash anyway so unknown names take as long as wrong passwords.
      const ok = checkPassword(password, u ? u.hash : hashPassword("x"));
      if (!u || !ok || u.disabled) return null;
      stmt.loggedIn.run(now(), u.id);
      return { id: u.id, name: u.name, admin: !!u.admin };
    },
    checkPassword: (id, password) =>
      checkPassword(password, stmt.getUser.get(id)?.hash),
    // Sessions: the browser keeps a random token; the database keeps its hash.
    createSession(userId) {
      const token = randomBytes(32).toString("base64url");
      const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
      stmt.pruneSessions.run(now());
      stmt.addSession.run(tokenHash(token), userId, now(), expires);
      return { token, expires };
    },
    sessionUser(token) {
      if (!token) return null;
      const r = stmt.getSession.get(tokenHash(token));
      if (!r || r.disabled || r.expires < now()) return null;
      return { id: r.id, name: r.name, admin: !!r.admin };
    },
    deleteSession: (token) => stmt.deleteSession.run(tokenHash(token)),
    // ── Device IDs (📱 PWA button) ──
    // The account's IDs: [{ id, flowId, flowName, chip, updated }].
    listDeviceIds: (user) =>
      stmt.listDeviceIds.all(user?.id ?? null).map((r) => ({
        id: r.id,
        flowId: r.flow_id,
        flowName: r.flow_name,
        chip: r.chip,
        updated: r.updated,
        link: r.link || null,
        phones: stmt.listPhones.all(r.id),
      })),
    // Gives the board (a chip of a flow) this Device ID. Not given when another
    // account has it ({ ok: false, taken: "account" }) or another board of this
    // account does ({ ok: false, taken: "board", flowName }), unless move: then that
    // board loses it. The board's previous ID is released.
    // link: the board's QR link, kept with it (null: unchanged; dropped when the ID
    // moves to another board).
    claimDeviceId: db.transaction((id, flowId, chip, user, move = false, link = null) => {
      const owner = user?.id ?? null;
      const was = stmt.getDeviceId.get(id);
      if (was && was.owner !== owner) return { ok: false, taken: "account" };
      if (was && was.flow_id && (was.flow_id !== flowId || was.chip !== chip) && !move)
        return { ok: false, taken: "board", flowName: was.flow_name || "another flow", flowId: was.flow_id };
      stmt.releaseDeviceIds.run(owner, flowId, chip, id);
      // Another board now: the old board's phones (their keys) don't come with it.
      if (was && (was.flow_id !== flowId || was.chip !== chip)) stmt.clearPhones.run(was.id);
      stmt.putDeviceId.run({ id, owner, flow: flowId, chip, link, time: now() });
      return { ok: true, id: stmt.getDeviceId.get(id).id };
    }),
    releaseDeviceId: (id, user) => stmt.deleteDeviceId.run(id, user?.id ?? null).changes > 0,
    // The phones of the board with this ID: [{ name, key, link }] replaces the list
    // (checked by the caller). False when the ID is not the user's.
    setPhones: db.transaction((id, user, phones) => {
      const was = stmt.getDeviceId.get(id);
      if (!was || was.owner !== (user?.id ?? null)) return false;
      const created = new Map(stmt.listPhones.all(was.id).map((p) => [p.key, p.created]));
      stmt.clearPhones.run(was.id);
      phones.forEach((p, i) => stmt.addPhone.run(was.id, i, p.name, p.key, p.link, created.get(p.key) || now()));
      return true;
    }),
    // ── Products ──
    // A product as the API gives it: { name, number, title, description, wiring,
    // safety, flow, tests, builtin, owner, ownerName, created, updated }.
    listProducts: () => stmt.listProducts.all().map(productOf),
    getProduct: (name) => {
      const row = stmt.getProduct.get(String(name));
      return row ? productOf(row) : null;
    },
    // Adds the products shipped in examples/products/ that were never added before.
    // One an admin deleted stays deleted (product_seeds remembers it was added). A
    // shipped one nobody changed (updated = created) follows the shipped copy.
    seedProducts: db.transaction((list) => {
      let added = 0;
      for (const p of list) {
        if (stmt.seeded.get(p.name)) {
          const was = stmt.getProduct.get(p.name);
          if (!was?.builtin || was.updated !== was.created) continue;
          const row = productRow(p, null);
          const same = ["title", "description", "wiring", "safety", "document", "tests"].every((k) => was[k] === row[k]);
          if (!same) stmt.updateProduct.run({ ...row, updated: was.created });
          continue;
        }
        if (!stmt.getProduct.get(p.name)) {
          stmt.insertProduct.run(productRow({ ...p, builtin: 1 }, null));
          added++;
        }
        stmt.markSeeded.run(p.name);
      }
      return added;
    }),
    // A new product (name: free, else a number is added) or a change to one (name
    // given and found). p is checked by the caller (lib/products.js).
    saveProduct: db.transaction((p, user, name = null) => {
      if (name) {
        const was = stmt.getProduct.get(name);
        if (!was) throw Object.assign(Error("Product not found."), { status: 404 });
        const row = productRow({ ...p, name }, null);
        stmt.updateProduct.run({
          name,
          title: row.title,
          description: row.description,
          wiring: row.wiring,
          safety: row.safety,
          document: row.document,
          tests: row.tests,
          updated: row.updated,
        });
        return productOf(stmt.getProduct.get(name));
      }
      let free = p.name;
      for (let i = 2; stmt.getProduct.get(free) || stmt.seeded.get(free); i++)
        free = `${p.name.slice(0, 60)}-${i}`;
      stmt.insertProduct.run(productRow({ ...p, name: free, number: null, builtin: 0 }, user?.id ?? null));
      return productOf(stmt.getProduct.get(free));
    }),
    deleteProduct: (name) => stmt.deleteProduct.run(String(name)).changes > 0,
    // Settings of one user (WiFi, language, Custom node library…).
    getUserSettings: (userId) =>
      Object.fromEntries(stmt.getUserSettings.all(userId).map((r) => [r.key, r.value])),
    saveUserSettings: db.transaction((userId, values) => {
      for (const [key, value] of Object.entries(values))
        value === ""
          ? stmt.deleteUserSetting.run(userId, key)
          : stmt.putUserSetting.run(userId, key, value);
    }),
  };
}
module.exports = { openStore, migrations, hashPassword, checkPassword, checkAccount, SESSION_DAYS };
