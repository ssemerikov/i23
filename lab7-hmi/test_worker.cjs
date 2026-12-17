const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const script = fs.readFileSync(require("node:path").join(__dirname, "worker.js"), "utf8");
const scope = vm.createContext({ self: {}, Math: Object.create(Math) });
vm.runInContext(script, scope);
const responses = [];
scope.self.postMessage = response => responses.push(response);

async function request(message) {
  await scope.self.onmessage({ data: message });
  const response = responses.pop();
  assert.notEqual(response.type, "error", response.message);
  return response;
}

(async () => {
  const file = new Blob([fs.readFileSync(process.argv[2])]);
  assert.equal((await request({ type: "load", file })).order, 3);
  const results = [];
  for (const [text, prefix, k = 1, order = 3] of JSON.parse(process.argv[3])) {
    results.push((await request({ type: "suggest", text, prefix, k, order })).suggestions);
  }
  if (process.argv[4] === "generate") {
    scope.Math.random = () => 0.5;
    const result = await request({ type: "generate", text: "i like tea .", length: 5, order: 3 });
    assert.equal(result.text, "i like tea .\ni like tea .\ni");
    const emptySeed = await request({ type: "generate", text: "", length: 50, order: 3 });
    assert.equal(emptySeed.text.trim().split(/\s+/).length, 50);
  }
  console.log(JSON.stringify(results));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
