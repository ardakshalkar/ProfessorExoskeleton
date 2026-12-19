/**
 * Today's assistant half (E46), from `/api/today/assistant`
 * (server/assistant.js):
 *
 * - **Proposed** — what the course's dates make due (POL-9). A reminder is
 *   the professor's word: Send (a press), or their standing order sends it.
 *   Everything else is the assistant's work, and only proposed: Prepare puts
 *   its prompt into the composer, to be sent or changed.
 * - **What I did** — what was done without them in the moment (POL-7), with
 *   Undo where a real inverse exists, and why not where it does not.
 * - **Proposed changes** — what the assistant would change in an accepted
 *   record (POL-8), kept beside it: each field as it is and as proposed, why,
 *   and what prompted it. Accept is the professor's word; Reject drops it.
 * - **Standing orders** — given only here, by a press (POL-6, decided
 *   2026-12-19), with the template a reminder is filled from; revoked here.
 *
 * Unlike the rest of Today this hosts actions: each is a press, behind the
 * pane's token (`pressWork`), answered in place.
 */

import { pressWork } from "./jobs.js";
import { h, React } from "./react.js";
import { BASE, scoped } from "./tabs.js";

const when = (iso) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? ""
    : at.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

function Band(props) {
  return h(
    "section",
    { className: "pp-tband" },
    h("h3", null, props.title, props.count ? h("span", { className: "pp-tcount" }, props.count) : null),
    props.children,
  );
}

const WORD = {
  outcomes: "Outcome",
  concepts: "Concept",
  capabilities: "Capability",
  modules: "Topic",
  activities: "Meeting",
  documents: "Document",
  resources: "Resource",
  assessments: "Graded work",
  rubrics: "Rubric",
  items: "Question",
  item_models: "Question model",
};

/** `describeRecordImpact`'s lines as one sentence: "Label: a, b; Label: c". */
const impactText = (lines) => {
  const groups = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (line.endsWith(":")) groups.push({ label: line, entries: [] });
    else if (groups.length) groups[groups.length - 1].entries.push(line.replace(/^- /, ""));
  }
  return groups.map((group) => group.label + " " + group.entries.join(", ")).join("; ");
};

const shown = (value) =>
  value === null || value === undefined || value === "" ? "(empty)" : typeof value === "string" ? value : JSON.stringify(value, null, 1);

/** One proposed change: the fields as they are and as proposed, side by side. */
function Change(props) {
  const change = props.change;
  const stale = change.stale && change.stale.length;
  return h(
    "div",
    { className: "pp-wrow pp-arow pp-achange" },
    h(
      "div",
      { className: "pp-trowtext pp-atext" },
      h("b", null, (WORD[change.collection] || change.collection) + " " + change.record + (change.title ? " · " + change.title : "")),
      h("span", null, change.why + (change.prompted_by ? " — prompted by: " + change.prompted_by : "")),
      change.changes.map((field) =>
        h(
          "div",
          { key: field.field, className: "pp-adiff" },
          h("small", null, field.field + (change.stale.includes(field.field) ? " · changed since" : "")),
          h("del", null, shown(field.from)),
          h("ins", null, shown(field.to)),
        ),
      ),
    ),
    h(
      "div",
      { className: "pp-aacts" },
      stale
        ? h("span", { className: "pp-ttag pp-ttag-warn", title: "The record changed after this was proposed." }, "stale")
        : h("button", { type: "button", className: "pp-primary", disabled: props.busy, onClick: props.onAccept }, props.busy ? "…" : "Accept"),
      h("button", { type: "button", className: "pp-segbtn", disabled: props.busy, onClick: props.onReject }, "Reject"),
    ),
  );
}

function OrderForm(props) {
  const reminder = props.reminder;
  const [template, setTemplate] = React.useState(reminder.default_template);
  const [hours, setHours] = React.useState(reminder.hours.slice());
  const [until, setUntil] = React.useState(reminder.run_ends || "");
  const toggle = (hour) => setHours(hours.includes(hour) ? hours.filter((h0) => h0 !== hour) : hours.concat([hour]));
  return h(
    "div",
    { className: "pp-aorder" },
    h(
      "p",
      { className: "pp-as" },
      "While this stands, the harness sends each reminder itself, from this text, with no model writing it. Fields: " +
        reminder.fields.map((field) => "{" + field + "}").join(", ") +
        ". Each one sent is listed under What I did, with Undo.",
    ),
    h("textarea", { className: "pp-atemplate", rows: 3, value: template, onChange: (event) => setTemplate(event.target.value) }),
    h(
      "div",
      { className: "pp-dacts" },
      reminder.hours.map((hour) =>
        h(
          "label",
          { key: hour, className: "pp-acheck" },
          h("input", { type: "checkbox", checked: hours.includes(hour), onChange: () => toggle(hour) }),
          hour + " h before",
        ),
      ),
      h("label", { className: "pp-acheck" }, "until ", h("input", { type: "date", className: "pp-wdate", value: until, onChange: (event) => setUntil(event.target.value) })),
    ),
    h(
      "div",
      { className: "pp-dacts" },
      h("button", { type: "button", className: "pp-primary", disabled: props.busy || !template.trim() || !hours.length, onClick: () => props.onGive({ template, hours, until }) }, "Give the order"),
      h("button", { type: "button", className: "pp-segbtn", onClick: props.onCancel }, "Cancel"),
    ),
  );
}

export function AssistantBands(props) {
  const [doc, setDoc] = React.useState(null);
  const [tick, setTick] = React.useState(0);
  const [busy, setBusy] = React.useState(null);
  const [said, setSaid] = React.useState(null);
  const [ordering, setOrdering] = React.useState(false);
  const run = "?run=" + encodeURIComponent(props.runId || "");

  React.useEffect(() => {
    let live = true;
    fetch(scoped(BASE + "/api/today/assistant" + run + "&r=" + props.revision + "." + tick, props.sessionId), { headers: { accept: "application/json" } })
      .then((response) => response.json())
      .then((value) => live && setDoc(value))
      .catch((error) => live && setDoc({ error: String(error) }));
    return () => {
      live = false;
    };
  }, [props.runId, props.sessionId, props.revision, tick]);

  if (!doc) return null;
  if (doc.error) return h("p", { className: "pp-saveerr" }, doc.error);

  const press = (path, body, key) => {
    setBusy(key);
    return pressWork(
      scoped(BASE + path + run, props.sessionId),
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      props.sessionId,
    )
      .catch((error) => ({ error: String(error) }))
      .then((answer) => {
        setBusy(null);
        setSaid(
          answer.error
            ? { error: true, text: answer.error }
            : answer.output
              ? { text: answer.output.split("\n").slice(-3).join(" ") }
              : answer.accepted && answer.impact && answer.impact.length > 1
                ? { text: "Accepted. What points at it — " + impactText(answer.impact.slice(1)) }
                : null,
        );
        setTick((value) => value + 1);
        return answer;
      });
  };

  const order = doc.orders[0] || null;

  return h(
    React.Fragment,
    null,
    said ? h("p", { className: said.error ? "pp-saveerr" : "pp-as" }, said.text) : null,
    doc.proposals.length
      ? h(
          Band,
          { title: "Proposed", count: doc.proposals.length },
          h(
            "div",
            { className: "pp-trows" },
            doc.proposals.map((item) =>
              h(
                "div",
                { key: item.key, className: "pp-wrow pp-arow" },
                h(
                  "div",
                  { className: "pp-trowtext pp-atext" },
                  h("b", null, item.title),
                  h("span", null, item.kind === "reminder" ? "«" + item.text + "»" : item.detail),
                ),
                item.kind === "reminder"
                  ? item.by_order
                    ? h("span", { className: "pp-ttag", title: "Your standing order sends it within minutes." }, "by your order")
                    : h("button", { type: "button", className: "pp-segbtn", disabled: busy === item.key, onClick: () => press("/api/today/send-reminder", { key: item.key }, item.key) }, busy === item.key ? "Sending…" : "Send")
                  : h(
                      "button",
                      {
                        type: "button",
                        className: "pp-segbtn",
                        title: "Put the request into the chat field, to send or change.",
                        onClick: () => {
                          props.onFill(item.prompt);
                          press("/api/today/dismiss", { key: item.key }, item.key);
                        },
                      },
                      "Prepare",
                    ),
                h("button", { type: "button", className: "pp-close", "aria-label": "Dismiss", title: "Dismiss", onClick: () => press("/api/today/dismiss", { key: item.key }, item.key) }, "×"),
              ),
            ),
          ),
        )
      : null,
    doc.changes && doc.changes.length
      ? h(
          Band,
          { title: "Proposed changes", count: doc.changes.length },
          h(
            "div",
            { className: "pp-trows" },
            doc.changes.map((change) =>
              h(Change, {
                key: change.id,
                change,
                busy: busy === change.id,
                onAccept: () => press("/api/changes/accept", { collection: change.collection, record: change.record, proposal: change.id }, change.id),
                onReject: () => press("/api/changes/reject", { collection: change.collection, record: change.record, proposal: change.id }, change.id),
              }),
            ),
          ),
        )
      : null,
    doc.did.length
      ? h(
          Band,
          { title: "What I did" },
          h(
            "div",
            { className: "pp-trows" },
            doc.did.map((line) =>
              h(
                "div",
                { key: line.id, className: "pp-wrow pp-arow" + (line.undone && line.undone.ok ? " pp-aundone" : "") },
                h(
                  "div",
                  { className: "pp-trowtext pp-atext" },
                  h("b", null, line.title),
                  h("span", null, when(line.at) + (line.by && line.by.order ? " · by your standing order" : "") + (line.detail ? " · " + line.detail : "")),
                  line.undone ? h("span", { className: line.undone.ok ? "" : "pp-saveerr" }, (line.undone.ok ? "Undone " : "Undo failed ") + when(line.undone.at) + ": " + line.undone.output) : null,
                ),
                line.undo && !(line.undone && line.undone.ok)
                  ? h("button", { type: "button", className: "pp-segbtn", disabled: busy === line.id, onClick: () => press("/api/did/undo", { id: line.id }, line.id) }, busy === line.id ? "…" : line.undo.label)
                  : !line.undo
                    ? h("span", { className: "pp-ttag", title: line.no_undo || "" }, "no undo")
                    : null,
              ),
            ),
          ),
        )
      : null,
    h(
      Band,
      { title: "Standing orders" },
      order
        ? h(
            "div",
            { className: "pp-trows" },
            h(
              "div",
              { className: "pp-wrow pp-arow" },
              h(
                "div",
                { className: "pp-trowtext pp-atext" },
                h("b", null, "Remind students of deadlines, " + order.hours.map((hour) => hour + " h").join(" and ") + " before"),
                h("span", null, "«" + order.template + "» · until " + order.until + " · given " + when(order.given_at)),
              ),
              h("button", { type: "button", className: "pp-segbtn", disabled: busy === order.id, onClick: () => press("/api/orders/revoke", { id: order.id }, order.id) }, "Revoke"),
            ),
          )
        : ordering
          ? h(OrderForm, {
              reminder: doc.reminder,
              busy: busy === "order",
              onCancel: () => setOrdering(false),
              onGive: (body) => press("/api/orders/give", body, "order").then((answer) => !answer.error && setOrdering(false)),
            })
          : h(
              "div",
              { className: "pp-dacts" },
              h("span", { className: "pp-as" }, "No standing order. Each reminder comes to you to send."),
              h("button", { type: "button", className: "pp-segbtn", onClick: () => setOrdering(true) }, "Remind students of deadlines yourself…"),
            ),
    ),
  );
}
