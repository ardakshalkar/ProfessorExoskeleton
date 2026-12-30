/** A letter put off by the mail server is tried again; one refused for good is not. */

import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";

import { smtpMailer } from "../src/mail.ts";

/** A mail server that answers RCPT with each of these in turn, and then takes everything. */
const serverSaying = async (answers: string[]) => {
  const seen = { asked: 0, taken: 0 };
  const server = net.createServer((socket) => {
    let letter = false;
    socket.on("error", () => {});
    socket.write("220 test\r\n");
    socket.on("data", (chunk) => {
      const text = chunk.toString();
      if (letter) {
        if (!text.endsWith("\r\n.\r\n")) return;
        letter = false;
        seen.taken += 1;
        return void socket.write("250 taken\r\n");
      }
      if (/^RCPT/i.test(text)) return void ((seen.asked += 1), socket.write(`${answers.shift() ?? "250 ok"}\r\n`));
      if (/^DATA/i.test(text)) return void ((letter = true), socket.write("354 go on\r\n"));
      socket.write("250 ok\r\n");
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { seen, server, url: `smtp://127.0.0.1:${(server.address() as net.AddressInfo).port}` };
};

test("put off twice, it goes the third time; refused for good, it is not tried again; put off for ever, it says so", async () => {
  for (const [answers, asked, taken] of [
    [["451 later", "421 later"], 3, 1],
    [["550 no such person"], 1, 0],
    [["451 later", "451 later", "451 later"], 3, 0],
  ] as const) {
    const { seen, server, url } = await serverSaying([...answers]);
    const mailer = smtpMailer(url, "a@uni.example", [5, 5]);
    const sent = await mailer.send("b@uni.example", "x", "y").then(() => true, () => false);
    assert.deepEqual([sent, seen.asked, seen.taken], [Boolean(taken), asked, taken], answers.join());
    mailer.close!();
    server.close();
  }
});
