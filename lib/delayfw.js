// delay() in a C/C++ node, on an ESP32: only that node waits, as in the simulation
// (lib/runtime.js). Arduino's own delay() stops the whole board: WiFi, MQTT, every node.
//
// Such a node runs in a FreeRTOS task of its own. The tasks and loop() take turns: only
// who holds `turn` runs, and it is passed on in delay() (and once in every loop()). So
// no two pieces of code ever run at the same moment: variables, shared or not, need no
// locks. Values that arrive while the node waits are kept, and handled one after another.
const FAMILY = "esp32";
// Does this node need it? code: its sections without comments and texts.
const uses = (code, family) => family === FAMILY && /\bdelay\s*\(/.test(code) && !/\bvoid\s+delay\s*\(/.test(code);

// One for the program, before the nodes.
const globals = `// delay() in a C/C++ node: that node waits, the rest of the board goes on.
namespace mfWait {
SemaphoreHandle_t turn = nullptr; // whoever holds it runs
TaskHandle_t mainTask = nullptr;
const int ROOM = 20; // values kept for a node that is waiting
struct Node {
  const char* name;
  void (*job)(int, const String&);
  void (*loop)();
  TaskHandle_t task;
  bool direct; // no memory for a task: it runs in loop(), and its delay() stops the board
  int which[ROOM];
  String value[ROOM];
  int first, count;
};
void delayMs(unsigned long ms) {
  if (!turn || xTaskGetCurrentTaskHandle() == mainTask || xSemaphoreGetMutexHolder(turn) != xTaskGetCurrentTaskHandle()) { ::delay(ms); return; }
  xSemaphoreGive(turn);
  vTaskDelay(ms ? pdMS_TO_TICKS(ms) : 1);
  xSemaphoreTake(turn, portMAX_DELAY);
}
void run(void* p) {
  Node& n = *(Node*)p;
  for (;;) {
    if (n.count || n.loop) vTaskDelay(1);
    else ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    xSemaphoreTake(turn, portMAX_DELAY);
    if (n.count) {
      int which = n.which[n.first];
      String v = n.value[n.first];
      n.value[n.first] = "";
      n.first = (n.first + 1) % ROOM;
      n.count--;
      n.job(which, v);
    }
    if (n.loop) n.loop();
    xSemaphoreGive(turn);
  }
}
// A value for the node: which = the input it came from.
void put(Node& n, int which, const String& v) {
  if (n.direct) { n.job(which, v); return; }
  if (n.count == ROOM) { Serial.println(String(n.name) + ": still waiting in delay(), a value was dropped"); return; }
  int k = (n.first + n.count++) % ROOM;
  n.which[k] = which;
  n.value[k] = v;
  if (n.task) xTaskNotifyGive(n.task);
}
void begin(Node& n) {
  if (!turn) {
    mainTask = xTaskGetCurrentTaskHandle();
    turn = xSemaphoreCreateMutex();
    if (turn) xSemaphoreTake(turn, portMAX_DELAY);
  }
  if (turn && xTaskCreatePinnedToCore(run, "mfNode", 8192, &n, 2, &n.task, xPortGetCoreID()) == pdPASS) return;
  n.task = nullptr;
  n.direct = true;
  Serial.println(String(n.name) + ": no memory for its own task: its delay() stops the board");
  while (n.count) {
    int k = n.first;
    n.first = (n.first + 1) % ROOM;
    n.count--;
    n.job(n.which[k], n.value[k]);
  }
}
// In loop(): the nodes whose wait is over have their turn.
void others() {
  if (!turn) return;
  xSemaphoreGive(turn);
  xSemaphoreTake(turn, portMAX_DELAY);
}
}`;
// In the node's namespace, before its code.
const own = "void delay(unsigned long ms) { ::mfWait::delayMs(ms); } // only this node waits (lib/delayfw.js)";
module.exports = { uses, globals, own, FAMILY };
