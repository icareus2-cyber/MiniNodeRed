const test = require("node:test");
const assert = require("node:assert/strict");
const { CompileLine } = require("../lib/compileline");
const tick = () => new Promise((r) => setImmediate(r));

test("compiles wait for their turn, in order, and know how many are before them", async () => {
  const line = new CompileLine();
  const order = [];
  const end1 = await line.enter({ id: "one", who: "a" });
  const two = line.enter({ id: "two", who: "b" }).then((e) => (order.push("two"), e));
  const three = line.enter({ id: "three", who: "c" }).then((e) => (order.push("three"), e));
  assert.deepEqual([line.ahead("one"), line.ahead("two"), line.ahead("three"), line.ahead("x")], [0, 1, 2, null]);
  end1();
  end1(); // twice does not start two
  const end2 = await two;
  await tick();
  assert.deepEqual(order, ["two"]);
  assert.equal(line.ahead("three"), 1);
  end2();
  (await three)();
  assert.equal(line.running, null);
});
test("a visitor has one at a time; an account may have several; the line has an end", async () => {
  const line = new CompileLine({ max: 2 });
  await line.enter({ who: "a" });
  assert.throws(() => line.enter({ who: "a" }), /earlier compile is not finished/);
  line.enter({}).catch(() => {});
  line.enter({}).catch(() => {});
  assert.throws(() => line.enter({ who: "z" }), /Many people are compiling/);
});
test("stopping, or closing the page, while waiting leaves the line; an upload holds it", async () => {
  const line = new CompileLine();
  const end = await line.enter({ id: "one" });
  const two = line.enter({ id: "two" });
  let close;
  const three = line.enter({ id: "three", gone: (leave) => (close = leave) });
  assert.equal(line.stop("two", Error("stopped")), true);
  close();
  await assert.rejects(two, /stopped/);
  await assert.rejects(three, /Left/);
  let busy = true;
  line.blocked = () => busy;
  let went = false;
  line.enter({ id: "four" }).then(() => (went = true));
  end();
  await tick();
  assert.equal(went, false);
  busy = false;
  line.next();
  await tick();
  assert.equal(went, true);
});
