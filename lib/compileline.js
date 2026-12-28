// The line for the compiler. It does one program at a time; who comes meanwhile waits here
// for their turn instead of being told to try again. In order of arrival, and each visitor
// (address) one at a time, so nobody can take the whole line.
class CompileLine {
  constructor({ max = 20 } = {}) {
    this.max = max;
    this.waiting = []; // { id, who, go, leave }
    this.running = null; // { id, who }
  }
  // Compiles before the one with this id: 0 when it runs, null when it is not here.
  ahead(id) {
    if (!id) return null;
    if (this.running?.id === id) return 0;
    const i = this.waiting.findIndex((w) => w.id === id);
    return i < 0 ? null : i + (this.running ? 1 : 0);
  }
  // Resolves at your turn, with the function that ends it. who: null for someone with an
  // account (they may have several). gone(leave): called with what takes you out of the line.
  enter({ id = null, who = null, gone = () => {} } = {}) {
    if (who && (this.running?.who === who || this.waiting.some((w) => w.who === who)))
      throw Object.assign(Error("Your earlier compile is not finished yet: wait for it, or press ■ Stop there."), { status: 429 });
    if (this.waiting.length >= this.max)
      throw Object.assign(Error(`Many people are compiling now (${this.waiting.length} waiting). Try again in a few minutes; your program stays in your browser.`), { status: 503 });
    return new Promise((go, fail) => {
      const me = { id, who, go };
      me.leave = (error) => {
        const i = this.waiting.indexOf(me);
        if (i < 0) return false;
        this.waiting.splice(i, 1);
        fail(error || Error("Left the line."));
        return true;
      };
      this.waiting.push(me);
      gone(me.leave);
      this.next();
    });
  }
  // blocked: something else has the compiler (an upload on the server's own port).
  next() {
    if (this.running || !this.waiting.length || this.blocked?.()) return;
    const me = this.waiting.shift();
    this.running = me;
    let ended = false;
    me.go(() => {
      if (ended) return;
      ended = true;
      this.running = null;
      this.next();
    });
  }
  // ■ Stop on one that still waits.
  stop(id, error) {
    return !!id && !!this.waiting.find((w) => w.id === id)?.leave(error);
  }
}
module.exports = { CompileLine };
