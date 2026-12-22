import assert from "node:assert/strict";
import { type Socket, createServer } from "node:net";
import { test } from "node:test";

import { Pool } from "pg";

import { asOwner } from "../src/store.ts";

test("a connection dropped inside a transaction is an error to its caller, not the end of the process", async () => {
  const message = (type: string, body: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeInt32BE(body.length + 4);
    return Buffer.concat([Buffer.from(type), length, body]);
  };
  const ready = message("Z", Buffer.from("T"));
  let socket!: Socket;
  // Just enough of PostgreSQL: let in, say yes to BEGIN, then go away.
  const server = createServer((incoming) => {
    socket = incoming;
    let started = false;
    incoming.on("error", () => {});
    incoming.on("data", () => {
      incoming.write(started ? Buffer.concat([message("C", Buffer.from("BEGIN\0")), ready]) : Buffer.concat([message("R", Buffer.alloc(4)), ready]));
      started = true;
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const pool = new Pool({ host: "127.0.0.1", port: (server.address() as any).port, user: "x", database: "x", password: "x", ssl: false });
  pool.on("error", () => {});
  await assert.rejects(
    asOwner(pool as any, async (client) => {
      socket.destroy();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await client.query("SELECT 1");
    }),
  );
  await pool.end();
  server.close();
});
