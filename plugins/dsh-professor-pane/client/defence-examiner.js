/**
 * The live examiner on the desk (BACKLOG LVE): the assistant holds the
 * defence aloud over Gemini Live while the desk records the whole of it as
 * one take, as a whole defence always is.
 *
 * The server mints the socket (an ephemeral token with the instruction locked
 * in; the key never comes here). The microphone goes to it as 16 kHz PCM,
 * silence while the professor holds P, nothing while the defence is paused.
 * Its voice comes back as 24 kHz PCM and is played here; every stretch played
 * is timed in seconds of the take, so its words are cut out of the student's
 * (`assistant` ranges on the take). Each question it begins arrives as a tool
 * call, is kept by the server as a decision, and marks the recording.
 *
 * The professor stays in charge: Wait silences it at once (playback dropped,
 * and it is told to hold), Continue hands back, and anything typed under
 * *Tell the assistant* reaches it as the professor's, unheard by the student.
 * It never ends the recording; when it thinks the defence is done it says so,
 * and Stop is the professor's.
 */

import { pcmBase64 } from "./defence-captions.js";
import { React } from "./react.js";

const KICKOFF = "[Professor] The student is ready and has agreed to be recorded. Greet them briefly and begin.";
const WAIT = "[Professor] Wait. Stop speaking and say nothing until I say continue.";
const CONTINUE = "[Professor] Continue the defence.";
const RECONNECTS = 6;

/** Base64 16-bit PCM to floats. */
const floatsOf = (base64) => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const samples = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
  const out = new Float32Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) out[index] = samples[index] / 0x8000;
  return out;
};

/** Ranges `[from, to]` merged where they touch, rounded to a tenth. */
export const mergeRanges = (ranges, gap = 0.3) => {
  const sorted = ranges.filter((range) => range[1] > range[0]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const range of sorted) {
    const last = out[out.length - 1];
    if (last && range[0] <= last[1] + gap) last[1] = Math.max(last[1], range[1]);
    else out.push([range[0], range[1]]);
  }
  return out.map(([from, to]) => [Math.floor(from * 10) / 10, Math.ceil(to * 10) / 10]);
};

/**
 * `marks` and `whole` are the desk's refs (P held, paused). `onAsk(question)`
 * is called with each question the examiner begins, once the server has kept
 * it; `audioNow()` is seconds of the take.
 */
export function useExaminer(endpoint, marks, whole, onAsk, audioNow) {
  // { status, by, line, said: [text], heard, holding, done, error }
  const [examiner, setExaminer] = React.useState(null);
  const run = React.useRef(null);
  const onAskRef = React.useRef(onAsk);
  onAskRef.current = onAsk;
  const audioNowRef = React.useRef(audioNow);
  audioNowRef.current = audioNow;

  const patch = (change) => setExaminer((current) => (current ? Object.assign({}, current, change) : current));

  /** Drop whatever is playing or queued, and close the open range where it stopped. */
  const silence = (state) => {
    for (const source of state.sources) {
      try {
        source.onended = null;
        source.stop();
      } catch {}
    }
    state.sources = [];
    const now = audioNowRef.current();
    state.ranges = state.ranges.map((range) => (range[1] > now ? [range[0], Math.max(range[0], now)] : range));
    state.playAt = 0;
  };

  const send = (state, message) => {
    if (state.socket && state.socket.readyState === 1) state.socket.send(JSON.stringify(message));
  };
  const tellText = (state, text) => send(state, { realtimeInput: { text } });
  /** Held by Wait, or by the professor holding P to speak. */
  const held = (state) => state.holding || state.pHold;
  /** What the professor told it, kept for the replay (AGT-7): it must not read as the assistant's own idea. */
  const steer = (action, text) =>
    fetch(endpoint("/api/defence/live/steer"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, text: text || undefined, take_seconds: audioNowRef.current() }),
    })
      .then((response) => response.json())
      .then((result) => result.error && patch({ error: "not kept for the replay: " + result.error }))
      .catch(() => patch({ error: "an instruction to the assistant was not kept for the replay" }));

  /*
   * Holding P is an implicit Wait: with its turn-taking on, the assistant
   * would take the professor's pause for its own turn and talk over them.
   * Released, it is handed back — unless Wait was pressed meanwhile.
   */
  const followSpeakKey = (state) => {
    const pressed = marks.current.held !== null;
    if (pressed && !state.pHold) {
      state.pHold = true;
      silence(state);
      state.line = "";
      if (!state.holding) tellText(state, WAIT);
    } else if (!pressed && state.pHold) {
      state.pHold = false;
      if (!state.holding) tellText(state, CONTINUE);
    }
  };

  /** One played chunk: scheduled after what is queued, and timed in seconds of the take. */
  const play = (state, base64) => {
    if (held(state) || whole.current.paused !== null || !state.out) return;
    const floats = floatsOf(base64);
    if (!floats.length) return;
    const out = state.out;
    const buffer = out.createBuffer(1, floats.length, state.session.outputRate);
    buffer.copyToChannel(floats, 0);
    const source = out.createBufferSource();
    source.buffer = buffer;
    source.connect(out.destination);
    const startAt = Math.max(out.currentTime + 0.02, state.playAt || 0);
    source.start(startAt);
    state.playAt = startAt + buffer.duration;
    const from = audioNowRef.current() + (startAt - out.currentTime);
    state.ranges.push([from, from + buffer.duration]);
    state.sources.push(source);
    source.onended = () => {
      state.sources = state.sources.filter((entry) => entry !== source);
    };
  };

  /** A tool call: kept by the server first, then the desk is told; the model is answered silently. */
  const toolCall = (state, call) => {
    const name = String(call.name || "");
    const args = call.args || {};
    // Asked while held, the student never heard it: kept with a note, not marked.
    const wasHeld = held(state);
    send(state, { toolResponse: { functionResponses: [{ id: call.id, name, response: { result: wasHeld ? "not asked: the professor has you waiting" : "noted", scheduling: "SILENT" } }] } });
    fetch(endpoint("/api/defence/live/turn"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, args, after: state.after, by: state.session.by, held: wasHeld }),
    })
      .then((response) => response.json())
      .then((result) => {
        if (result.error) {
          patch({ error: result.error });
          return;
        }
        if (wasHeld) return;
        const decision = result.decision || {};
        if (decision.action === "done") {
          patch({ done: decision.why || "the assistant thinks the defence is complete" });
          return;
        }
        if (result.question) {
          state.after = result.question.id;
          patch({ asking: result.question.id, why: decision.why || "" });
          onAskRef.current(result.question);
        } else if (decision.notes && decision.notes.length) {
          patch({ error: decision.notes.join("; ") });
        }
      })
      .catch((error) => patch({ error: String(error) }));
  };

  const onMessage = (state, message) => {
    if (message.setupComplete) {
      state.ready = true;
      patch({ status: "live", error: null });
      if (!state.started) {
        state.started = true;
        send(state, { clientContent: { turns: [{ role: "user", parts: [{ text: KICKOFF }] }], turnComplete: true } });
      }
      return;
    }
    if (message.sessionResumptionUpdate && message.sessionResumptionUpdate.newHandle) {
      state.handle = message.sessionResumptionUpdate.newHandle;
    }
    if (message.goAway) state.goingAway = true;
    if (message.toolCall && Array.isArray(message.toolCall.functionCalls)) {
      for (const call of message.toolCall.functionCalls) toolCall(state, call);
    }
    const content = message.serverContent;
    if (!content) return;
    if (content.interrupted) silence(state);
    for (const part of (content.modelTurn && content.modelTurn.parts) || []) {
      if (part.inlineData && part.inlineData.data) play(state, part.inlineData.data);
    }
    if (content.outputTranscription && content.outputTranscription.text && !held(state)) {
      state.line += content.outputTranscription.text;
      patch({ line: state.line });
    }
    if (content.inputTranscription && content.inputTranscription.text) {
      state.heard = (state.heard + content.inputTranscription.text).slice(-400);
      patch({ heard: state.heard });
    }
    if (content.turnComplete || content.interrupted) {
      if (state.line.trim()) {
        state.said = state.said.concat([state.line.trim()]).slice(-6);
        patch({ said: state.said });
      }
      state.line = "";
      patch({ line: "" });
    }
  };

  /** Open (or reopen, with a resumption handle) the socket for this defence. */
  const connect = (state) => {
    fetch(endpoint("/api/defence/live"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state.handle ? { handle: state.handle } : {}),
    })
      .then((response) => response.json())
      .then((result) => {
        if (!state.active) return;
        if (!result.session) {
          patch({ status: "failed", error: result.unavailable || result.error || "the assistant could not be reached" });
          return;
        }
        state.session = result.session;
        let socket;
        try {
          socket = new WebSocket(result.session.url);
        } catch (error) {
          patch({ status: "failed", error: "the page may not open a socket to the assistant: " + String(error) });
          return;
        }
        state.socket = socket;
        state.ready = false;
        state.goingAway = false;
        patch({ status: "connecting", by: result.session.by });
        socket.onopen = () => send(state, { setup: result.session.setup });
        socket.onmessage = (event) => {
          const parse = (text) => {
            try {
              onMessage(state, JSON.parse(text));
            } catch {}
          };
          if (typeof event.data === "string") parse(event.data);
          else if (event.data && typeof event.data.text === "function") event.data.text().then(parse);
        };
        socket.onerror = () => {};
        socket.onclose = (event) => {
          if (state.socket !== socket) return;
          state.socket = null;
          state.ready = false;
          if (!state.active) return;
          // Gemini ends a connection after about ten minutes: carry on where it was.
          if (state.handle && state.reconnects < RECONNECTS) {
            state.reconnects += 1;
            patch({ status: "connecting" });
            connect(state);
            return;
          }
          patch({ status: "failed", error: "the assistant's connection closed" + (event && event.reason ? ": " + event.reason : "") });
        };
      })
      .catch((error) => state.active && patch({ status: "failed", error: String(error) }));
  };

  /** Start with the microphone the desk already holds for the take. */
  const start = (stream) => {
    stopNow();
    const state = {
      active: true, socket: null, session: null, ready: false, started: false, handle: null, goingAway: false, reconnects: 0,
      holding: false, pHold: false, after: null, line: "", heard: "", said: [], ranges: [], sources: [], playAt: 0, out: null, input: null,
    };
    run.current = state;
    setExaminer({ status: "connecting", by: null, line: "", said: [], heard: "", holding: false, done: null, error: null, asking: null, why: "" });
    try {
      state.out = new AudioContext();
      const input = new AudioContext();
      const source = input.createMediaStreamSource(stream);
      const node = input.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (event) => {
        if (!state.ready || whole.current.paused !== null || !state.session) return;
        followSpeakKey(state);
        const ratio = input.sampleRate / state.session.inputRate;
        // The professor's words go too, while it waits: it should know what
        // they asked the student before it carries on.
        send(state, {
          realtimeInput: {
            audio: { data: pcmBase64(event.inputBuffer.getChannelData(0), ratio, false), mimeType: "audio/pcm;rate=" + state.session.inputRate },
          },
        });
      };
      source.connect(node);
      node.connect(input.destination);
      state.input = { audio: input, source, node };
    } catch (error) {
      patch({ status: "failed", error: "no audio here: " + String(error) });
      return;
    }
    connect(state);
  };

  /** Wait: silence it now and tell it to hold. Continue: hand back. */
  const hold = (holding) => {
    const state = run.current;
    if (!state) return;
    state.holding = holding;
    if (holding) {
      silence(state);
      state.line = "";
      if (!state.pHold) tellText(state, WAIT);
    } else if (!state.pHold) {
      tellText(state, CONTINUE);
    }
    steer(holding ? "wait" : "continue");
    patch({ holding, line: "" });
  };

  /** The professor's words to it, not heard by the student. */
  const tell = (text) => {
    const state = run.current;
    const words = String(text || "").trim();
    if (!state || !words) return false;
    tellText(state, "[Professor] " + words);
    steer("tell", words);
    return true;
  };

  /** End it: close everything, and return where its voice played, in seconds of the take. */
  const stopNow = () => {
    const state = run.current;
    if (!state) return [];
    state.active = false;
    silence(state);
    try {
      if (state.socket) state.socket.close();
    } catch {}
    try {
      if (state.input) {
        state.input.node.disconnect();
        state.input.source.disconnect();
        if (state.input.audio.state !== "closed") state.input.audio.close();
      }
      if (state.out && state.out.state !== "closed") state.out.close();
    } catch {}
    run.current = null;
    return mergeRanges(state.ranges);
  };
  const stop = () => {
    const ranges = stopNow();
    // Gone with the take: a later recording without the assistant shows none of it.
    setExaminer(null);
    return ranges;
  };

  // Paused with the take: nothing played meanwhile, and it is told to wait.
  const pause = (paused) => {
    const state = run.current;
    if (!state || state.holding) return;
    if (paused) {
      silence(state);
      tellText(state, WAIT);
    } else {
      tellText(state, CONTINUE);
    }
  };

  React.useEffect(() => () => stopNow(), []);

  return { examiner, setExaminer, startExaminer: start, stopExaminer: stop, holdExaminer: hold, tellExaminer: tell, pauseExaminer: pause };
}
