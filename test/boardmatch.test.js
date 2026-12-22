// The warning when the Device and the flow on screen are for different boards
// (public/boardmatch.js), e.g. a Freenove N8R8 example with the N16R8 chosen.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { boardMismatch } = require("../public/boardmatch");
const boards = require("../lib/boards").publicBoards();
const N8 = "freenove-s3cam",
  N16 = "freenove-s3cam-n16r8";
const chips = (a, b) => [{ id: "c1", name: "Board A", board: a }, { id: "c2", name: "Board B", board: b }];

test("a matching board, a flow made for no board and an unknown board give no warning", () => {
  assert.equal(boardMismatch({ boards, now: N16, made: N16 }), null);
  assert.equal(boardMismatch({ boards, now: N16, made: null, picked: null }), null);
  assert.equal(boardMismatch({ boards, now: N16, made: "gone" }), null);
  assert.equal(boardMismatch({ boards, now: N16, made: N16, chips: chips(N16, "esp32"), chip: "c1" }), null, "another chip may be another board");
});

test("the Device changed under a flow: warned, also for another memory module only", () => {
  const m = boardMismatch({ boards, now: N16, made: N8 });
  assert.deepEqual([m.kind, m.board, m.sameBoard], ["made", N8, true]);
  assert.equal(boardMismatch({ boards, now: "esp8266", made: N8 }).sameBoard, false);
});

test("opening a two-board example (#76) over the N16R8 choice: warned, for both boards", () => {
  const m = boardMismatch({ boards, now: N8, made: N8, picked: N16, chips: chips(N8, N8), chip: "c1" });
  assert.deepEqual([m.kind, m.board, m.sameBoard, m.others.map((c) => c.id)], ["picked", N16, true, ["c2"]]);
});

test("one board of a project put right: the other one is still named", () => {
  const m = boardMismatch({ boards, now: N16, made: N16, chips: chips(N16, N8), chip: "c1" });
  assert.deepEqual([m.kind, m.others.map((c) => c.name)], ["others", ["Board B"]]);
  assert.equal(boardMismatch({ boards, now: N16, made: N16, chips: chips(N16, N16), chip: "c1" }), null);
});
