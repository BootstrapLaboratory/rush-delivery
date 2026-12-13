import { test } from "node:test";
import assert from "node:assert/strict";
import { processColumns, servicesStopped } from "./scripts/lib/managed-service-processes.ts";

test("fixture cleanup requires PID-filterable output and rejects surviving services", () => {
  assert.equal(processColumns, "pid,comm");
  for (const header of ["PID COMMAND", "   PID     CMD", "PID COMM"]) {
    assert.ok(servicesStopped(header + "\n 14 tini\n 25 dagger-engine\n"));
    for (const service of ["postgres", "redis-server"])
      assert.equal(servicesStopped(header + "\n 14 tini\n 126 " + service), false);
  }
  for (const bad of ["", "PID COMMAND", "COMMAND\ntini", "PID COMMAND\nno-pid tini"])
    assert.equal(servicesStopped(bad), false);
});
