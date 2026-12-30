/**
 * The pane itself — the run's header and the inspector under it — and the header
 * button that opens it.
 */

import { useCanvasWatch } from "./canvas-check.js";
import { Message, useDark, useJson } from "./common.js";
import { DefenceDesk } from "./defence-desk.js";
import { Inspector } from "./inspector.js";
import { followJob, pressWork } from "./jobs.js";
import { SheetNotice } from "./marks.js";
import { CourseMode, MaterialModal, materialUrl } from "./materials.js";
import { carryPlace, deliverCarried, PLACE_EVENT, takePendingPlace } from "./navigator.js";
import { enqueuePlacement, onPlacements, placementsNow, placementsWaiting } from "./scans-queue.js";
import { PublishModal } from "./publish.js";
import { h, React } from "./react.js";
import { usePlaceUrl, withoutWindows } from "./route-sync.js";
import { hashToPlace } from "../shared/route.js";
import { GradeBoard } from "./grade-board.js";
import { ScansModal } from "./scans.js";
import { BASE, scoped } from "./tabs.js";
import { AREAS, useVersion, useWorkspaceWatch, wrote } from "./data.js";
import { SendMarksModal } from "./send-marks.js";
import { BatchModal, UploadModal } from "./upload.js";

// ----------------------------------------------------------------- pane

/**
 * The pane.
 *
 * `sessionId` and the owner share arrive from the slot registration below;
 * `details` is a session-scoped slot, so this only ever renders with a
 * session open, which is also the only time there is anywhere to send a
 * widget's question.
 */
export function ProfessorPane(props) {
  // Which card Integrations should bring into view, from a jump elsewhere
  // (the sheet notice, Students' "Sync from sheet"). The tick makes the same
  // jump work twice.
  const [integrationsFocus, setIntegrationsFocus] = React.useState({ service: null, tick: 0 });
  // ON by default, which reverses the original decision here and is worth
  // recording rather than quietly flipping.
  //
  // The argument for `Record` was that the record is what a student may be
  // shown and what an LMS may be given, so the drafts view — what the term
  // looks like with every proposal marked `approval: draft` in it — is a
  // different question and the professor should be the one who asks it.
  //
  // That argument holds for a course being taught. It fails for a course
  // being BUILT, which is every course this pane has actually been opened
  // on: CSS-4007 has 15 drafted modules, 66 concepts, 8 assessments and 7
  // slide decks, and a record holding none of it. Defaulting to `Record`
  // meant the pane's first impression was sixteen empty weeks and a Tasks
  // tab saying there was nothing to do — while the work sat one toggle away.
  // An accurate view of an empty record is still the wrong thing to open on.
  //
  // The safeguard is unchanged and is what makes this safe: the merged view
  // carries a banner naming the directory it came from, so nothing drafted
  // is ever mistaken for something recorded. The professor can still ask the
  // other question — `Record` is one press away, and the segmented row makes
  // which one is live plain on screen.
  const [drafts, setDrafts] = React.useState(true);

  // Real names on the class list, on by default — see `IDENTITY_MODES`.
  //
  // Still not persisted, and that is no longer a safeguard but a
  // simplification: the initial state is the same every time, so what the
  // pane shows never depends on what was pressed in some earlier session.
  const [names, setNames] = React.useState(true);


  // What changed, per area of the course and per tag (client/data.js): each
  // reader below follows what it reads, so a write redraws only those. The
  // course mode, the inspector and the navigator read across everything.
  const everything = useVersion(AREAS.everything);
  const marksVersion = useVersion(AREAS.marks);
  const gradeVersion = useVersion(AREAS.grade);
  const scansVersion = useVersion(AREAS.scans);
  const deskVersion = useVersion(AREAS.files);
  // After a write made here: `tags` for what it changed outside the course
  // files; what it changed inside them the revision says at once.
  const write = (tags) => wrote(props.sessionId, tags);

  // The publication the professor is looking at, or null.
  //
  // Opened by the Publish button in the header, or by a press inside the
  // assessments frame, and held here for the reason the material overlay
  // is: the frame it came from remounts when the theme changes, and a plan
  // that vanished because the OS went dark would be a plan somebody re-ran
  // against GitHub for nothing.
  //
  // `phase` is idle | running | preview | done | error, the approval
  // strip's states and for its reason: only `preview` offers the writing
  // button, so a plan read before the message was edited cannot be sent.
  const [publishing, setPublishing] = React.useState(null);

  /** A fresh dialog for one target, with whatever is already known filled in. */
  const openPublish = (target, extra) =>
    setPublishing({
      target,
      assessment: "",
      label: "",
      repo: "",
      group: "",
      message: "",
      edit: false,
      act: "send",
      phase: "idle",
      text: "",
      ...(extra || {}),
    });

  /**
   * Editing any input throws the plan away.
   *
   * The rule `Send to Canvas` established: the red button may only ever
   * send what the plan above it described. Changing the target, the
   * assessment, the repository or a word of the announcement means the
   * plan on screen is about something else, so it goes back to `idle` and
   * the writing button disappears until the professor reads a new one.
   */
  const setPublishField = (field, value) =>
    setPublishing((state) =>
      state === null ? state : { ...state, [field]: value, phase: "idle", text: "" },
    );

  // The material the professor is reading over the page, or null.
  //
  // Held on the pane rather than in the frame that opened it. The widget
  // frames are re-keyed on run, theme, drafts and identity and remount on
  // any of them; an overlay owned by one of those would vanish mid-slide
  // because the OS went dark. It closes when the professor closes it.
  const [material, setMaterial] = React.useState(null);
  // The upload dialog, open or not. Not held by a frame for the material
  // overlay's reason: a theme change mid-upload must not lose the files.
  const [uploading, setUploading] = React.useState(false);
  // One assessment's marks being published from its window on Students: `{assessment, label, zeros}`.
  const [publishingMarks, setPublishingMarks] = React.useState(null);
  // Course mode open or not. Not persisted: like the column itself, it
  // opens on a press, and a reload is back in the conversation.
  const [courseMode, setCourseMode] = React.useState(false);
  // Read by the message handler, which is registered once per `ask` and
  // would otherwise see the value from when it was registered.
  const courseModeRef = React.useRef(false);
  courseModeRef.current = courseMode;
  // The chat beside an open place, or not. A press that starts a turn or
  // writes into the composer opens it, so the professor sees the answer
  // without leaving the place; the Chat button in course mode puts it away.
  const [chatBeside, setChatBeside] = React.useState(false);
  // What the left sidebar last asked course mode to show — `{ mode }`,
  // `{ view }` — numbered, so the same place pressed twice still lands.
  const [placeRequest, setPlaceRequest] = React.useState(null);
  const placeCount = React.useRef(0);
  /**
   * Open a place in course mode, from this column: `{ mode }`, or `{ view,
   * sub }`. The column has no places of its own since the tabs went (see
   * client/inspector.js), so every jump that used to switch a tab lands here.
   */
  const openPlace = (request) => {
    placeCount.current += 1;
    setPlaceRequest({ ...request, n: "pane-" + placeCount.current });
    setCourseMode(true);
  };
  const focusCard = (service) => {
    setIntegrationsFocus((value) => ({ service, tick: value.tick + 1 }));
    openPlace({ view: "settings", sub: "integrations" });
  };
  // The run on screen, for the same reason: *Start defence* is answered by
  // that handler, and the run is chosen after it was registered.
  const currentRunRef = React.useRef(null);
  // The defence desk, open on one student or not.
  const [desk, setDesk] = React.useState(null);
  // The recorded-defences dialog (DEF-6), open or not.
  const [batch, setBatch] = React.useState(false);
  // The Grade view and the Scans window, opened from an assessment chip in
  // course mode: `{ assessment, label }` and an assessment id, or null.
  const [grading, setGrading] = React.useState(null);
  const [scansPile, setScansPile] = React.useState(null);
  // The step Scans opens on, or null for the pile's current one.
  const [scansStep, setScansStep] = React.useState(null);
  // The place and those three windows as the URL's hash (client/route-sync.js):
  // a place can be linked, reloaded, and stepped through with Back and Forward.
  const reportPlace = usePlaceUrl({
    open: courseMode,
    windows: {
      grade: grading ? grading.assessment : null,
      scans: scansPile,
      desk: desk && desk.student ? { assessment: desk.assessment, student: desk.student } : null,
    },
    apply: (place, same) => {
      if (!place) {
        setCourseMode(false);
        setPlaceRequest(null);
        setChatBeside(false);
        setGrading(null);
        setScansPile(null);
        setScansStep(null);
        setDesk(null);
        return;
      }
      if (!same || !courseModeRef.current) openPlace(withoutWindows(place));
      setGrading((open) => (!place.grade ? null : open && open.assessment === place.grade ? open : { assessment: place.grade, label: place.grade }));
      setScansPile(place.scans || null);
      if (!place.scans) setScansStep(null);
      setDesk((open) =>
        !place.desk || !place.desk.student
          ? null
          : open && open.assessment === place.desk.assessment && open.student === place.desk.student
            ? open
            : { assessment: place.desk.assessment, student: place.desk.student },
      );
    },
  });
  // The Students view's exam window as it last said — `{ panel, scroll }` or
  // null — and when a placement last came back: its redraws reopen it.
  const examWindow = React.useRef(null);
  const placedAt = React.useRef(0);
  // The line of placements, told to every frame as it moves, so the exam
  // window marks what is queued whichever page pressed it.
  React.useEffect(
    () =>
      onPlacements((line) => {
        for (const frame of document.querySelectorAll("iframe")) {
          if (frame.contentWindow) {
            frame.contentWindow.postMessage({ source: "professor-pane", kind: "scans-queue", running: line.running, queued: line.queued }, "*");
          }
        }
      }),
    [],
  );

  // Open the column this pane lives in, once per session.
  //
  // `details` starts closed and its geometry is transient: `ui-layout`'s
  // store "never reads or writes localStorage", a reload restores it
  // closed, and selecting a different session closes it before paint. So
  // without this the pane is a button press away every single time, which
  // is not what a professor asked for when they asked for a course pane.
  //
  // Keyed on the session and nothing else, through a ref, so it fires on
  // mount and on a session switch but NEVER on a re-render. That is the
  // whole reason for the ref: the owner share is rebuilt as the entry
  // re-renders, and an effect depending on the function's identity would
  // re-open the column moments after the professor pressed × — a close
  // button that does not close is worse than no close button.
  //
  // Not guarded on window width, deliberately. Below about 1220px the
  // concession chain derives a zero width without touching the preference,
  // and "the panel restores itself when the window widens" — so asking for
  // it open on a narrow window is the right request to have on file.
  const openRef = React.useRef(props.openDetails);
  openRef.current = props.openDetails;
  React.useEffect(() => {
    openRef.current();
  }, [props.sessionId]);

  // The chosen run belongs to the workspace it was chosen in. Switching
  // sessions may switch workspaces, and a stale id would silently fall back
  // to "the first run of the first course" — right by luck, wrong when the
  // new workspace has several.
  React.useEffect(() => {
    setChosen(null);
  }, [props.sessionId]);
  const [chosen, setChosen] = React.useState(null);

  // A place pressed in the course navigator (client/navigator.js). A request
  // made before this pane mounted — a press that started a chat in another
  // course — is taken on mount; later ones arrive as the event. Declared
  // after the effect that clears `chosen` on a session switch, so on the
  // mount of a new session the run the press named is the one that stays.
  React.useEffect(() => {
    const answer = (request) => {
      if (!request) return;
      if (typeof request.run === "string" && request.run) setChosen(request.run);
      // `chat`: the place was open beside a chat the professor switched
      // away from, and comes back the same way beside the new one.
      if (request.chat) setChatBeside(true);
      // `compose`: a new chat started with a place open. The place stays the
      // page and its own composer takes the first message (CourseComposer).
      if (request.compose) setChatBeside(false);
      setPlaceRequest(request);
      setCourseMode(true);
      // `scans`: a pile pressed under Held papers, opened in Scans over the
      // place at Match, where the held papers are named.
      if (typeof request.scans === "string" && /^[A-Z0-9][A-Z0-9-]*$/.test(request.scans)) {
        setScansStep("match");
        setScansPile(request.scans);
      }
    };
    answer(takePendingPlace());
    const onPlace = (event) => {
      takePendingPlace();
      answer(event.detail);
    };
    window.addEventListener(PLACE_EVENT, onPlace);
    return () => window.removeEventListener(PLACE_EVENT, onPlace);
  }, [props.sessionId]);
  const dark = useDark();
  // Re-fetched when the session changes, because a different session may be
  // a different workspace and therefore a different set of courses.
  const runs = useJson(scoped(BASE + "/api/runs", props.sessionId));

  // Anything that writes to the course files redraws what reads them, whoever
  // wrote it — the assistant, an editor, this pane. One watcher per session,
  // shared with the navigator.
  useWorkspaceWatch(props.sessionId);

  // Two things the widgets send up. They reach the harness as a
  // postMessage from a sandboxed frame, so the origin check is `null` — an
  // opaque origin is what a frame with no `allow-same-origin` has, and
  // requiring the page's own origin here would reject every message the
  // pane is meant to receive. What makes each one safe is its payload
  // contract, not the origin:
  //
  // * `ask` is one string, sent as a prompt, into the session the
  //   professor already has open.
  // * `view` is a URL that is opened only if it is this app's own material
  //   route — see `materialUrl`, which is the whole of the check. A frame
  //   that asked for anything else gets silence, not a frame.
  React.useEffect(() => {
    const onMessage = (event) => {
      const data = event.data;
      if (!data || data.source !== "professor-pane") return;
      if (data.kind === "ask") {
        if (typeof data.prompt !== "string" || data.prompt.trim() === "") return;
        props.ask(data.prompt);
        // Chat as a button: a press in course mode starts the turn and
        // brings the chat in beside the place, so the professor watches it
        // answer without losing where they were.
        if (courseModeRef.current) setChatBeside(true);
        return;
      }
      // *Start defence*: clone the fork here, through the server, then hand
      // the drafting to the session — the model the professor is talking
      // to drafts the questions. A failed clone goes to the session too,
      // with what `defence prepare` said, so the answer arrives where the
      // professor is already looking; the pane has no place of its own
      // for it, and the redraw puts the button back.
      if (data.kind === "defence-desk") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        if (!id.test(String(data.assessment)) || !id.test(String(data.student))) return;
        setDesk({ assessment: data.assessment, student: data.student });
        return;
      }
      // *Defended* / *Not defended*: the professor's word, written onto the
      // submission by the server (`defence mark`); the redraw shows it.
      if (data.kind === "defended") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        if (!run || !id.test(String(data.assessment)) || !id.test(String(data.student))) return;
        if (!["defended", "not_defended", "clear"].includes(data.outcome)) return;
        pressWork(
          scoped(
            BASE + "/api/defence/mark?run=" + encodeURIComponent(run) +
              "&assessment=" + encodeURIComponent(data.assessment) +
              "&student=" + encodeURIComponent(data.student) +
              "&outcome=" + encodeURIComponent(data.outcome),
            props.sessionId,
          ),
          { method: "POST" },
          props.sessionId,
        )
          .then(() => write(["defence"]))
          .catch(() => write(["defence"]));
        return;
      }
      // *In class* / *At home* on the Students place: whether these
      // assessments were supervised (`ainar assessment setting`); the redraw
      // moves them onto a side.
      if (data.kind === "setting") {
        const id = /^ASSESSMENT-[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        const ids = Array.isArray(data.assessments) ? data.assessments.map(String) : [];
        if (!run || !ids.length || !ids.every((a) => id.test(a))) return;
        if (!["supervised", "unsupervised"].includes(data.setting)) return;
        fetch(
          scoped(
            BASE + "/api/assessment/setting?run=" + encodeURIComponent(run) +
              "&assessments=" + encodeURIComponent(ids.join(",")) +
              "&setting=" + encodeURIComponent(data.setting),
            props.sessionId,
          ),
          { method: "POST" },
        )
          .then(() => write(["assessments"]))
          .catch(() => write(["assessments"]));
        return;
      }
      // *Apply curve* / *Take the curve off* in the exam window: the server
      // runs `ainar curve`. The redraw closes the window, so it is reopened
      // as a placement's is; a refusal is said here, the frame has no place.
      if (data.kind === "curve") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        if (!run || !id.test(String(data.assessment))) return;
        const body = data.clear
          ? { clear: true }
          : {
              anchor: Number(data.anchor),
              exponent: Number(data.exponent),
              exclude: Array.isArray(data.exclude) ? data.exclude.map(String) : [],
              note: data.note ? String(data.note) : "",
            };
        pressWork(
          scoped(BASE + "/api/grade/curve?run=" + encodeURIComponent(run) + "&assessment=" + encodeURIComponent(data.assessment), props.sessionId),
          { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
          props.sessionId,
        )
          .then((result) => {
            if (!result.ok) {
              window.alert(String(result.error || result.output || "the curve was not written").trim().split("\n").slice(-2).join(" "));
            }
            placedAt.current = Date.now();
            write(["grading"]);
          })
          .catch((error) => {
            window.alert(String(error));
            write(["grading"]);
          });
        return;
      }
      // A column's missing-work rule, from its menu on the Students page:
      // written by the server (`ainar grading missing-work`), refused while
      // the policy is locked. The redraw shows the zeros, or their absence.
      if (data.kind === "missing-work") {
        const run = currentRunRef.current;
        if (!run || !/^[A-Z0-9][A-Z0-9-]*$/.test(String(data.assessment)) || !["zero", "blank", "run"].includes(data.rule)) return;
        fetch(
          scoped(
            BASE + "/api/assessment/missing-work?run=" + encodeURIComponent(run) + "&assessment=" + encodeURIComponent(data.assessment) +
              "&rule=" + encodeURIComponent(data.rule),
            props.sessionId,
          ),
          { method: "POST" },
        )
          .then((response) => response.json())
          .then((result) => {
            if (!result.ok) window.alert(String(result.error || "the rule was not changed"));
            placedAt.current = Date.now();
            write(["grading", "assessments"]);
          })
          .catch((error) => {
            window.alert(String(error));
            write(["grading", "assessments"]);
          });
        return;
      }
      // *Publish* at the top of an assessment's window on Students, with or
      // without giving the missing 0 first: the send dialog, which checks
      // Canvas before its own red press sends anything.
      if (data.kind === "publish-marks") {
        if (!/^[A-Z0-9][A-Z0-9-]*$/.test(String(data.assessment))) return;
        setPublishingMarks({
          assessment: data.assessment,
          label: typeof data.label === "string" && data.label.trim() ? data.label.trim() : data.assessment,
          zeros: data.zeros === "zero" || data.zeros === "run" ? data.zeros : null,
        });
        return;
      }
      // The column menu's "Open the policy", when a locked policy holds a rule.
      if (data.kind === "policy") {
        openPlace({ view: "gradebook", sub: "policy" });
        return;
      }
      // *Close now* in the assessment window: the server writes `closes_at`
      // and sends Canvas its `lock_at`. What Canvas said is told here when it
      // was not a plain success; the redraw shows "closed".
      if (data.kind === "close-submissions") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        if (!run || !id.test(String(data.assessment))) return;
        fetch(
          scoped(BASE + "/api/assessment/close?run=" + encodeURIComponent(run) + "&assessment=" + encodeURIComponent(data.assessment), props.sessionId),
          { method: "POST" },
        )
          .then((response) => response.json())
          .then((result) => {
            const failed = (result.canvas || []).filter((entry) => !entry.ok);
            if (!result.ok) window.alert(String(result.error || "it was not closed"));
            else if (failed.length) {
              window.alert(
                "Closed here, but Canvas did not take it" + (failed[0].group ? " in " + failed[0].group : "") + ": " +
                  String(failed[0].output).trim().split("\n").slice(-2).join(" "),
              );
            } else if ((result.canvas || []).some((entry) => /nothing to send/.test(entry.output))) {
              // Drift: a closing date set in Canvas by hand is not overwritten.
              window.alert("Closed here. Canvas already has its own closing date for this, set there, and keeps it.");
            } else if (result.note) window.alert("Closed here. " + result.note);
            placedAt.current = Date.now();
            write(["assessments"]);
          })
          .catch((error) => {
            window.alert(String(error));
            write(["assessments"]);
          });
        return;
      }
      // An integrity case: *Open a case* on a hand-in, or *Clear* / *Uphold* /
      // *Reopen* in the exam window's Integrity tab. The server writes it in
      // its own process (src/integrity.ts); the redraw shows the case, and a
      // refusal is said here.
      if (data.kind === "integrity") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        if (!run || !id.test(String(data.assessment))) return;
        const body =
          data.action === "open"
            ? { action: "open", student: String(data.student), note: data.note ? String(data.note) : "" }
            : {
                action: "decide",
                case: String(data.case),
                state: String(data.state),
                ...(data.outcome ? { outcome: String(data.outcome) } : {}),
                note: data.note ? String(data.note) : "",
              };
        pressWork(
          scoped(BASE + "/api/grade/integrity?run=" + encodeURIComponent(run) + "&assessment=" + encodeURIComponent(data.assessment), props.sessionId),
          { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
          props.sessionId,
        )
          .then((result) => {
            if (!result.ok) {
              window.alert(String(result.error || result.output || "the case was not written").trim().split("\n").slice(-2).join(" "));
            }
            placedAt.current = Date.now();
            write(["grading"]);
          })
          .catch((error) => {
            window.alert(String(error));
            write(["grading"]);
          });
        return;
      }
      // Exam reports from the exam window. *Make* runs `report exam` (about a
      // minute). *Send* asks for the plan, shows it, and only on the
      // professor's OK sends with --confirm — each student then sees theirs
      // in Canvas. Either way the window is reopened after the redraw.
      if (data.kind === "reports-make" || data.kind === "reports-send") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        if (!run || !id.test(String(data.assessment))) return;
        const post = (what, body) =>
          pressWork(
            scoped(BASE + "/api/reports/" + what + "?run=" + encodeURIComponent(run) + "&assessment=" + encodeURIComponent(data.assessment), props.sessionId),
            { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
            props.sessionId,
          );
        const said = (result) => String(result.error || result.output || "").trim();
        const done = () => {
          placedAt.current = Date.now();
          write(["grading"]);
        };
        if (data.kind === "reports-make") {
          post("make", {})
            .then((result) => {
              if (!result.ok) window.alert(said(result).split("\n").slice(-3).join(" ") || "the reports were not made");
              done();
            })
            .catch((error) => {
              window.alert(String(error));
              done();
            });
          return;
        }
        post("send", { confirm: false })
          .then((plan) => {
            if (!plan.ok) {
              window.alert(said(plan).split("\n").slice(-3).join(" ") || "the send could not be planned");
              done();
              return null;
            }
            const text = said(plan).replace(/\n*Nothing was sent\..*$/s, "");
            // One "N report(s) to send" per Canvas course.
            const total = [...text.matchAll(/(\d+) report\(s\) to send/g)].reduce((sum, match) => sum + Number(match[1]), 0);
            if (!total) {
              window.alert(text + "\n\nNobody to send to.");
              done();
              return null;
            }
            if (!window.confirm(text + "\n\nSend these now? Each student sees theirs in Canvas at once.")) {
              done();
              return null;
            }
            return post("send", { confirm: true }).then((result) => {
              window.alert(said(result).split("\n").slice(-3).join("\n") || (result.ok ? "sent" : "not sent"));
              done();
            });
          })
          .catch((error) => {
            window.alert(String(error));
            done();
          });
        return;
      }
      // A fork the student brought in person (`defence fork`). A link the
      // command refuses comes back as its own words, since the frame that
      // asked has no place to show them.
      // *Audio defence* on a homework with nothing handed in: a submission
      // with no link is recorded first, so the desk has one to file under.
      // That is a CLI run of a few seconds, so the desk opens at once and
      // reads its session only once the submission is there.
      if (data.kind === "defence-audio") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        if (!run || !id.test(String(data.assessment)) || !id.test(String(data.student))) return;
        setDesk({ assessment: data.assessment, student: data.student, preparing: true });
        const settle = (next) =>
          setDesk((open) => (open && open.assessment === data.assessment && open.student === data.student ? next : open));
        fetch(
          scoped(
            BASE + "/api/defence/fork?run=" + encodeURIComponent(run) +
              "&assessment=" + encodeURIComponent(data.assessment) +
              "&student=" + encodeURIComponent(data.student) + "&inperson=1",
            props.sessionId,
          ),
          { method: "POST" },
        )
          .then((response) => response.json())
          .then((result) => {
            write(["defence"]);
            if (!result.ok) {
              settle(null);
              window.alert(String(result.error || result.output || "the defence could not be started").trim().split("\n").slice(-2).join(" "));
              return;
            }
            settle({ assessment: data.assessment, student: data.student });
          })
          .catch((error) => {
            settle(null);
            window.alert("the defence could not be started: " + String(error));
            write(["defence"]);
          });
        return;
      }
      // *Find forks*: the starter's public forks, looked up on GitHub by the
      // server; the redraw offers each student their own.
      if (data.kind === "homework-forks") {
        const run = currentRunRef.current;
        if (!run || !/^ASSESSMENT-[A-Z0-9][A-Z0-9-]*$/.test(String(data.assessment))) return;
        // *Fetch from GitHub* on Students · Forks: the commits as well, as a
        // background job the navigator shows; the page redraws when it ends.
        if (data.activity === true) {
          pressWork(
            scoped(
              BASE + "/api/homework/forks?run=" + encodeURIComponent(run) +
                "&assessment=" + encodeURIComponent(data.assessment) + "&activity=1",
              props.sessionId,
            ),
            { method: "POST" },
            props.sessionId,
          )
            .then((answer) => followJob(answer, props.sessionId))
            .then((result) => {
              if (result && !result.ok) {
                window.alert(String(result.error || result.output || "the forks could not be fetched from GitHub").trim().split("\n").slice(-2).join(" "));
              }
              write(["files", "defence"]);
            })
            .catch(() => write(["files", "defence"]));
          return;
        }
        fetch(
          scoped(
            BASE + "/api/homework/forks?run=" + encodeURIComponent(run) +
              "&assessment=" + encodeURIComponent(data.assessment),
            props.sessionId,
          ),
          { method: "POST" },
        )
          .then((response) => response.json())
          .then((result) => {
            if (!result.ok) {
              window.alert(String(result.error || result.output || "the forks could not be looked up").trim().split("\n").slice(-2).join(" "));
            }
            write(["files", "defence"]);
          })
          .catch(() => write(["files", "defence"]));
        return;
      }
      // *Match* (or ×) on Students · Forks: this account is this student's,
      // kept in the roster store for every homework after this one.
      if (data.kind === "fork-match" && Array.isArray(data.pairs)) {
        // *Match* and *Match all suggested*: answered to the page that
        // asked, which moves its rows itself — no redraw, so no jump.
        const run = currentRunRef.current;
        const frame = event.source;
        const pairs = data.pairs
          .filter((pair) => pair && /^STUDENT-[A-Z0-9][A-Z0-9-]*$/.test(String(pair.student)) && /^[A-Za-z0-9-]{1,39}$/.test(String(pair.login)))
          .slice(0, 500)
          .map((pair) => ({ student: pair.student, login: pair.login }));
        const reply = (answer) => {
          if (frame && typeof frame.postMessage === "function") {
            frame.postMessage(Object.assign({ source: "professor-pane", kind: "fork-matched", ticket: String(data.ticket || "") }, answer), "*");
          }
        };
        if (!run || !pairs.length) return reply({ error: "Nothing to match." });
        pressWork(
          scoped(BASE + "/api/homework/fork-match?run=" + encodeURIComponent(run), props.sessionId),
          { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pairs }) },
          props.sessionId,
        )
          .then((result) => reply(result))
          .catch((error) => reply({ error: "the accounts were not saved: " + String(error) }));
        return;
      }
      if (data.kind === "fork-match") {
        const run = currentRunRef.current;
        if (!run || !/^STUDENT-[A-Z0-9][A-Z0-9-]*$/.test(String(data.student))) return;
        const clear = data.clear === true;
        if (!clear && (typeof data.login !== "string" || !/^[A-Za-z0-9-]{1,39}$/.test(data.login))) return;
        pressWork(
          scoped(
            BASE + "/api/homework/fork-match?run=" + encodeURIComponent(run) +
              "&student=" + encodeURIComponent(data.student) +
              (clear ? "&clear=1" : "&login=" + encodeURIComponent(data.login)),
            props.sessionId,
          ),
          { method: "POST" },
          props.sessionId,
        )
          .then((result) => {
            if (!result.ok) window.alert(String(result.error || "the account was not saved"));
            else if (result.note) window.alert(result.note);
            write(["defence", "roster"]);
          })
          .catch(() => write(["defence", "roster"]));
        return;
      }
      if (data.kind === "defence-fork") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        if (!run || !id.test(String(data.assessment)) || !id.test(String(data.student))) return;
        if (typeof data.url !== "string" || !/^https:\/\/\S+$/.test(data.url.trim())) {
          window.alert("A fork link starts with https://");
          write(["defence"]);
          return;
        }
        fetch(
          scoped(
            BASE + "/api/defence/fork?run=" + encodeURIComponent(run) +
              "&assessment=" + encodeURIComponent(data.assessment) +
              "&student=" + encodeURIComponent(data.student) +
              "&url=" + encodeURIComponent(data.url.trim()),
            props.sessionId,
          ),
          { method: "POST" },
        )
          .then((response) => response.json())
          .then((result) => {
            if (!result.ok) {
              const said = String(result.error || result.output || "the link was not saved").trim().split("\n").slice(-2).join(" ");
              window.alert(said);
            }
            write(["defence"]);
          })
          .catch(() => write(["defence"]));
        return;
      }
      // One rubric criterion checked at the defence (`defence mark --criterion`):
      // the mark changes in the course, and the redraw shows it.
      if (data.kind === "defence-check") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        if (!run || !id.test(String(data.assessment)) || !id.test(String(data.student)) || !id.test(String(data.criterion))) return;
        if (!["confirmed", "partly", "not_confirmed", "clear"].includes(data.outcome)) return;
        const score = typeof data.score === "number" && Number.isFinite(data.score) ? "&score=" + data.score : "";
        pressWork(
          scoped(
            BASE + "/api/defence/mark?run=" + encodeURIComponent(run) +
              "&assessment=" + encodeURIComponent(data.assessment) +
              "&student=" + encodeURIComponent(data.student) +
              "&criterion=" + encodeURIComponent(data.criterion) +
              "&outcome=" + encodeURIComponent(data.outcome) + score,
            props.sessionId,
          ),
          { method: "POST" },
          props.sessionId,
        )
          .then(() => write(["defence"]))
          .catch(() => write(["defence"]));
        return;
      }
      if (data.kind === "defence") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        if (!run || !id.test(String(data.assessment)) || !id.test(String(data.student))) return;
        fetch(
          scoped(
            BASE + "/api/defence/prepare?run=" + encodeURIComponent(run) +
              "&assessment=" + encodeURIComponent(data.assessment) +
              "&student=" + encodeURIComponent(data.student),
            props.sessionId,
          ),
          { method: "POST" },
        )
          .then((response) => response.json())
          .then((result) => {
            write(["defence"]);
            if (result.ok && result.ask) {
              props.ask(result.ask);
              return;
            }
            const said = String(result.error || result.output || "no output").trim().split("\n").slice(-3).join(" ");
            props.ask(
              "/defend-submission " + data.assessment + " " + run + " " + data.student +
                " — the clone failed: " + said,
            );
          })
          .catch(() => write(["defence"]));
        return;
      }
      // "This is …" on a held paper in the Students view's exam window:
      // `scans assign`, in the same line the Scans tab's presses wait in, so
      // one press need not wait for the last. The frame has nowhere to say a
      // refusal, so it is said here.
      if (data.kind === "scans-place") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        const run = currentRunRef.current;
        if (!run || !id.test(String(data.assessment)) || !/^STUDENT-[A-Z0-9]+$/.test(String(data.student))) return;
        const pages = String(data.pages || "");
        enqueuePlacement({
          runId: run,
          sessionId: props.sessionId,
          assessment: data.assessment,
          file: String(data.file || ""),
          pages: pages,
          answer: { student: data.student },
          onDone: (result) => {
            placedAt.current = Date.now();
            if (result.error || !result.ok) {
              window.alert(
                "pp. " + pages + " was not placed: " +
                  String(result.error || result.output || "no answer").trim().split("\n").slice(-2).join(" "),
              );
            }
            write(["scans", "files"]);
          },
        });
        return;
      }
      // The exam window, which every placement redraws: what it has open,
      // and on load the line as it stands — with that panel to reopen while
      // placements are going through, so the professor keeps pressing.
      if (data.kind === "aw-state") {
        const panel = typeof data.panel === "string" && /^[A-Z0-9][A-Z0-9-]*$/.test(data.panel) ? data.panel : null;
        const tab = typeof data.tab === "string" && /^[a-z]+$/.test(data.tab) ? data.tab : null;
        examWindow.current = panel ? { panel: panel, scroll: Math.max(0, Number(data.scroll) || 0), tab: tab } : null;
        return;
      }
      if (data.kind === "scans-queue-hello") {
        if (!event.source) return;
        const line = placementsNow();
        const going = placementsWaiting(line) || Date.now() - placedAt.current < 15000;
        event.source.postMessage(
          { source: "professor-pane", kind: "scans-queue", running: line.running, queued: line.queued, restore: going ? examWindow.current : null },
          "*",
        );
        return;
      }
      // Planning writes its own dates now (client/course/planning.jsx).
      // From an assessment chip in course mode: the Grade view, or the Scans
      // tab as a window on that pile. Each opens over course mode, which stays.
      if (data.kind === "grade" || data.kind === "scans") {
        const id = /^[A-Z0-9][A-Z0-9-]*$/;
        if (!id.test(String(data.assessment))) return;
        if (data.kind === "scans") setScansPile(data.assessment);
        else setGrading({ assessment: data.assessment, label: typeof data.label === "string" && data.label.trim() ? data.label.trim() : data.assessment });
        return;
      }
      // "Upload scans…" on a paper assessment's row with no pile yet: the
      // upload dialog, already knowing which assessment the papers are.
      if (data.kind === "upload") {
        if (!/^[A-Z0-9][A-Z0-9-]*$/.test(String(data.assessment))) return;
        setUploading({
          assessment: data.assessment,
          label: typeof data.label === "string" && data.label.trim() ? data.label.trim() : data.assessment,
        });
        return;
      }
      // A door into the Concepts grid (BACKLOG HOME-9): a student from the
      // class list, a concept from a week's chip, a week from Evidence.
      if (data.kind === "concepts") {
        const door = { view: "concepts" };
        if (/^STUDENT-[A-Z0-9]+$/.test(String(data.student || ""))) door.student = data.student;
        if (/^[A-Z0-9][A-Z0-9-]*$/.test(String(data.concept || ""))) door.concept = data.concept;
        if (Number.isInteger(data.week) && data.week > 0) door.week = data.week;
        openPlace(door);
        return;
      }
      // The Students tab's "Sync from sheet": Sync, where the sheets are run;
      // setting one up is a link from there to Course settings. From a
      // column's menu, with that assessment's line To Canvas opened.
      if (data.kind === "syncs") {
        if (/^[A-Z0-9][A-Z0-9-]*$/.test(String(data.assessment || ""))) openPlace({ view: "syncs", focus: "marks", assessment: data.assessment });
        else openPlace({ view: "syncs" });
        return;
      }
      if (data.kind === "publish") {
        if (typeof data.assessment !== "string" || data.assessment.trim() === "") return;
        // The starter repository unless the press names the Canvas brief.
        openPublish(data.target === "canvas" ? "canvas" : "homework", {
          assessment: data.assessment.trim(),
          label: typeof data.label === "string" ? data.label : data.assessment,
        });
        return;
      }
      if (data.kind === "view") {
        const url = materialUrl(data.url);
        if (url === null) return;
        const label = typeof data.label === "string" && data.label.trim() !== ""
          ? data.label.trim()
          : "Material";
        // The extension decides how the frame is sandboxed and nothing
        // else; an unrecognised one takes the stricter branch.
        const format = typeof data.format === "string" ? data.format.toLowerCase() : "";
        // The versions of an exam, when the chip carried them. Each URL
        // passes the same `materialUrl` check the single one does, so a list
        // is no wider a door than a link: an entry that fails is dropped,
        // and a list that ends up with one paper is just that paper.
        let papers = [];
        try {
          const listed = typeof data.papers === "string" ? JSON.parse(data.papers) : data.papers;
          papers = (Array.isArray(listed) ? listed : [])
            .slice(0, 8)
            .map((paper) => ({
              url: materialUrl(paper && paper.url),
              label: paper && typeof paper.label === "string" && paper.label.trim() !== ""
                ? paper.label.trim()
                : "Paper",
              format: paper && typeof paper.format === "string" ? paper.format.toLowerCase() : "",
            }))
            .filter((paper) => paper.url !== null);
        } catch {
          papers = [];
        }
        setMaterial({ url, label, format, papers });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [props.ask]);

  // Which run the pane is on: the professor's choice if they made one, else
  // the first run of the first course that has one. A workspace with no
  // readable offering leaves this null and the body says so.
  const courses = runs.phase === "ready" && !runs.value.error ? runs.value.courses || [] : [];
  const options = [];
  for (const course of courses) {
    for (const run of course.runs) {
      options.push({
        runId: run.run_id,
        courseId: course.course_id,
        term: run.term,
        label: course.course_id + " · " + run.term,
        title: course.title,
        start: run.start_date,
        end: run.end_date,
        instructors: run.instructors || [],
      });
    }
  }
  const current = options.find((option) => option.runId === chosen) || options[0] || null;
  currentRunRef.current = current ? current.runId : null;

  // Check every run against Canvas the moment the pane opens, then keep the
  // current one checked whichever page is open: a finished check redraws
  // every Canvas count.
  useCanvasWatch(
    current ? current.runId : null,
    props.sessionId,
    options.map((option) => option.runId),
  );

  // The landing: a chat with nothing asked in it yet opens on Today, once per
  // session, so opening the course answers "where are we, what is waiting".
  // A chat with messages stays a chat, and a place already asked for — the
  // navigator's New chat carrying one — wins. BACKLOG E37, HOME-2.
  const landed = React.useRef(null);
  React.useEffect(() => {
    if (current === null || landed.current === props.sessionId) return;
    landed.current = props.sessionId;
    // A place in the URL is where the professor asked to be (a link, a
    // reload): it wins over the landing too.
    if (courseModeRef.current || placeRequest || hashToPlace(window.location.hash)) return;
    const chat = props.chatTitle ? props.chatTitle() : null;
    if (chat && chat.blank) openPlace({ view: "today" });
  }, [props.sessionId, current ? current.runId : null]);

  // Switching run returns to the default rather than carrying the last
  // press across. It matters in one direction now: a professor who pressed
  // `Pseudonyms` to cover one class list was covering THAT list, and the
  // press should not go on quietly hiding a different cohort they navigate
  // to next and expect to be able to read.
  React.useEffect(() => {
    setNames(true);
  }, [current ? current.runId : null]);

  /**
   * Plan or perform a publication, on the server.
   *
   * The same route either way; `confirm` is the difference between reading
   * and writing, and the professor supplies it by pressing the second
   * button rather than the first. What is typed here — a repository the
   * assessment does not name, a subgroup, the announcement itself — is
   * passed through and never guessed, on either side of the wire.
   *
   */
  const runPublish = (confirm) => {
    if (!current || !publishing) return;
    setPublishing((state) => ({
      ...state,
      phase: "running",
      text: confirm ? "Publishing…" : "Reading…",
    }));
    // Marks leave the machine by the first, so it is a press the server checks.
    const asked = publishing.target === "students"
      ? pressWork(
          scoped(BASE + "/api/my-course/send?run=" + encodeURIComponent(current.runId), props.sessionId),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ confirm, act: publishing.act || "send", daily: publishing.act === "assistant" && publishing.assistantOn !== false ? Number(publishing.daily || 10) : null, plan: publishing.plan }),
          },
          props.sessionId,
        )
      : fetch(scoped(BASE + "/api/publish?run=" + encodeURIComponent(current.runId), props.sessionId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target: publishing.target,
        assessment: (publishing.assessment || "").trim(),
        repo: (publishing.repo || "").trim(),
        group: (publishing.group || "").trim(),
        message: publishing.message || "",
        edit: publishing.edit === true,
        confirm,
      }),
    }).then((response) => response.json());
    asked
      .then((result) => {
        if (result.error) {
          setPublishing((state) => state && { ...state, phase: "error", text: result.error });
          return;
        }
        setPublishing(
          (state) =>
            state && {
              ...state,
              phase: result.ok ? (confirm ? "done" : "preview") : "error",
              plan: result.plan || null,
              text: result.output || "(the command said nothing)",
            },
        );
        // Publishing can write `extensions.github` back onto the record, so
        // the frames are re-fetched for the same reason approval re-fetches.
        if (confirm && result.ok) write([]);
      })
      .catch((error) =>
        setPublishing((state) => state && { ...state, phase: "error", text: String(error) }),
      );
  };

  // A press puts words into the composer; under course mode the composer is
  // covered unless the chat is beside the place, so bring it in, as an
  // `ask` does.
  const mentionAndShow = props.mention && ((text) => {
    const written = props.mention(text);
    if (written && courseModeRef.current) setChatBeside(true);
    return written;
  });

  // The other choice: a new chat, with the place carried into it and the words
  // in the place's own composer (`draft`), ready for the first message — the
  // navigator's New chat, with something already said.
  const startChatWith = props.startChat && current && ((request) => {
    const carried = carryPlace({ ...request, compose: true, run: current.runId });
    props.startChat();
    setTimeout(() => deliverCarried(carried), 1500);
  });

  const body = () => {
    if (runs.phase === "loading") return h(Message, null, "Reading the workspace…");
    if (runs.value.error) return h(Message, { error: true }, runs.value.error);
    if (current === null) {
      // Not an empty state. A course whose `runs` came back empty is a
      // course the loader read and found no offering in, and the pane says
      // which courses those are rather than looking like it failed to load.
      return h(
        Message,
        { error: true },
        courses.length === 0
          ? "This workspace holds no courses."
          : "No course here has an offering the course model can read: " +
            courses.map((course) => course.course_id).join(", ") +
            ". A run needs version.yaml with start_date and end_date. " +
            "Run `python -m ainar validate` for the specifics.",
      );
    }
    return h(Inspector, {
      runId: current.runId,
      sessionId: props.sessionId,
      revision: everything,
      mention: mentionAndShow,
      openPlace: openPlace,
      key: current.runId,
    });
  };

  return h(
    "div",
    { className: "pp-root" },
    h(
      "div",
      { className: "pp-head" },
      h(
        "div",
        { className: "pp-titlerow" },
        h("div", { className: "pp-title" }, current ? current.title : "Course"),
        // The course's places, over the conversation: the way in when the
        // course navigator is not in the sidebar. Beside Publish because,
        // like it, it is about the run rather than about this column.
        current
          ? h(
              "button",
              {
                type: "button",
                className: "pp-publishbtn",
                title:
                  "The whole term in three columns over the conversation. Press a hole " +
                  "to have the assistant fill it; Esc returns to the chat.",
                onClick: () => setCourseMode(true),
              },
              "Open course",
            )
          : null,
        // Publishing is not a tab and not a sub-view, and putting it here
        // is the argument: every other control in this header chooses what
        // to LOOK at, and this one is the only thing in the pane a person
        // outside this machine ever sees the result of. It sits beside the
        // title because it belongs to the run rather than to whichever
        // view happens to be open — a professor deciding to put the week
        // in front of the class should not first have to be on the right
        // tab. Absent with no offering, since there would be nothing to
        // publish.
        current
          ? h(
              "button",
              {
                type: "button",
                className: "pp-publishbtn",
                title:
                  "The course page, an announcement, a homework repository or a " +
                  "Canvas brief. Reads and shows a plan first; anything still marked " +
                  "approval: draft is left out.",
                onClick: () => openPublish("page"),
              },
              "Publish",
            )
          : null,
        // The way in for files the chat cannot take: a scanned pile, an
        // exam paper, its key. Beside Publish because it is the other half
        // of the same edge — what comes in from paper, against what goes out.
        current
          ? h(
              "button",
              {
                type: "button",
                className: "pp-publishbtn",
                title:
                  "Scanned papers, or an exam paper and its key. Kept outside the course; " +
                  "the assistant is told where they are and asks before filing or grading anything.",
                onClick: () => setUploading(true),
              },
              "Upload",
            )
          : null,
        h(
          "button",
          {
            type: "button",
            className: "pp-close",
            "aria-label": "Close the pane",
            onClick: props.closeDetails,
          },
          "×",
        ),
      ),
      h(
        "p",
        { className: "pp-sub" },
        current
          ? current.runId +
            " · " +
            (current.start && current.end
              ? current.start + " to " + current.end
              : "term dates not recorded")
          : runs.phase === "loading"
            ? " "
            : "no offering",
      ),
      options.length > 1
        ? h(
            "select",
            {
              className: "pp-runs",
              value: current ? current.runId : "",
              onChange: (event) => setChosen(event.target.value),
              "aria-label": "Which run",
            },
            options.map((option) =>
              h("option", { value: option.runId, key: option.runId }, option.label),
            ),
          )
        : null,
    ),
    // Marks a grade-sheet sync brought in since this browser last looked,
    // whoever ran it. Above the inspector, since a sync is news wherever one is.
    current
      ? h(SheetNotice, {
          runId: current.runId,
          sessionId: props.sessionId,
          revision: marksVersion,
          key: "notice|" + current.runId,
          onOpen: () => openPlace({ view: "gradebook" }),
          onSync: () => {
            focusCard("sheets");
          },
        })
      : null,
    h("div", { className: "pp-body" }, body()),
    publishing === null
      ? null
      : h(PublishModal, {
          state: publishing,
          run: runPublish,
          setTarget: (target) => setPublishField("target", target),
          setField: setPublishField,
          onClose: () => setPublishing(null),
        }),
    courseMode && current
      ? h(CourseMode, {
          title: current.title || current.label,
          runId: current.runId,
          start: current.start,
          end: current.end,
          request: placeRequest,
          onShown: reportPlace,
          // The window over the place, as the last crumb of the trail.
          windowTitle: grading ? "Grade · " + grading.label : scansPile ? "Scans · " + scansPile : desk ? "Defence desk" : null,
          sessionId: props.sessionId,
          dark: dark,
          drafts: drafts,
          setDrafts: setDrafts,
          covered:
            material !== null || publishing !== null || uploading || batch ||
            desk !== null || grading !== null || scansPile !== null || publishingMarks !== null,
          onPublish: () => openPublish("page"),
          onUpload: () => setUploading(true),
          // For Files: a pile in the Scans window, the batch in the recordings dialog.
          onOpenScans: (assessment) => setScansPile(assessment),
          onRecordings: () => setBatch(true),
          // For Today: marks waiting on one assessment, in the Grade view.
          onGrade: (assessment, label) => setGrading({ assessment, label: label || assessment }),
          // For Students, Gradebook, Tasks and Sync: the pane's own identity choice, and what
          // Sync's Marks for Canvas needs to send.
          names: names,
          setNames: setNames,
          ask: props.ask,
          // A press beside an item on the weeks names it in the chat's
          // composer and brings the chat in beside the place.
          mention: mentionAndShow,
          startChat: startChatWith,
          chatTitle: props.chatTitle,
          chatState: props.chatState,
          openPublish: openPublish,
          // Each view inside names what its own writes changed.
          wrote: write,
          // For Course settings: Preferences is per course and term, and
          // Integrations scrolls to the card a jump named.
          courseId: current.courseId,
          term: current.term,
          integrationsFocus: integrationsFocus,
          chat: chatBeside,
          setChat: setChatBeside,
          compose: Boolean(placeRequest && placeRequest.compose),
          draft: placeRequest && placeRequest.draft ? { text: placeRequest.draft, n: placeRequest.n } : null,
          onClose: () => {
            setCourseMode(false);
            setPlaceRequest(null);
            setChatBeside(false);
          },
        })
      : null,
    desk && current
      ? h(DefenceDesk, {
          runId: current.runId,
          sessionId: props.sessionId,
          assessment: desk.assessment,
          student: desk.student,
          ask: props.ask,
          reload: deskVersion,
          preparing: Boolean(desk.preparing),
          onClose: () => setDesk(null),
        })
      : null,
    publishingMarks && current
      ? h(SendMarksModal, {
          key: "publish|" + publishingMarks.assessment + "|" + (publishingMarks.zeros || ""),
          runId: current.runId,
          sessionId: props.sessionId,
          assessment: publishingMarks.assessment,
          label: publishingMarks.label,
          zeros: publishingMarks.zeros,
          names: names,
          revision: marksVersion,
          ask: props.ask,
          onWrite: write,
          onPolicy: () => {
            setPublishingMarks(null);
            openPlace({ view: "gradebook", sub: "policy" });
          },
          onClose: () => setPublishingMarks(null),
        })
      : null,
    grading && current
      ? h(GradeBoard, {
          runId: current.runId,
          sessionId: props.sessionId,
          assessmentId: grading.assessment,
          title: grading.label,
          names: names,
          revision: gradeVersion,
          ask: props.ask,
          onWrite: () => write(["grading"]),
          onClose: () => setGrading(null),
        })
      : null,
    scansPile && current
      ? h(ScansModal, {
          runId: current.runId,
          sessionId: props.sessionId,
          pile: scansPile,
          step: scansStep,
          // Opened at Match from Held papers: the held lane first.
          lane: scansStep === "match" ? "held" : null,
          names: names,
          revision: scansVersion,
          ask: props.ask,
          onWrite: () => write(["scans", "files"]),
          onClose: () => {
            setScansPile(null);
            setScansStep(null);
          },
        })
      : null,
    batch && current
      ? h(BatchModal, {
          runId: current.runId,
          sessionId: props.sessionId,
          onClose: () => setBatch(false),
        })
      : null,
    uploading && current
      ? h(UploadModal, {
          runId: current.runId,
          sessionId: props.sessionId,
          ask: props.ask,
          // Pressed on an assessment's row: which one the papers are.
          assessment: uploading === true ? null : uploading,
          onRecordings: () => setBatch(true),
          onClose: () => setUploading(false),
        })
      : null,
    material === null
      ? null
      : h(MaterialModal, {
          url: material.url,
          label: material.label,
          format: material.format,
          papers: material.papers,
          // A draft written under course mode's veil is a draft nobody sees:
          // the mention lands in the composer, so the chat comes in beside
          // the place, as for an `ask` from the page.
          mention: mentionAndShow,
          onClose: () => setMaterial(null),
        }),
  );
}

// --------------------------------------------------------------- plugin

/**
 * `layout` for the open/close verbs, `slots` for the two seats, `sessions`
 * to resolve the session a widget's question should be asked in.
 */
export const inject = ["slots", "layout", "sessions", "conversation", "workspaces"];

/**
 * The opener.
 *
 * Nothing in the shipped harness opens the details column, so a pane that
 * only registered into `details` would be a pane nobody could reach. This
 * puts one button in the session header beside the job list.
 */
export function OpenPaneAction(props) {
  return h(
    "button",
    {
      type: "button",
      className: "pp-tab",
      title: "The course, in the right pane",
      onClick: props.openPane,
    },
    "Course",
  );
}
