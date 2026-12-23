# Getting started

[Русский](GETTING-STARTED.ru.md)

For a professor using the system for the first time. You will install it, look
round an example course, and then set up your own.

The system runs on your own computer and opens in your browser. You talk to an
assistant about your course. It drafts plans, slides, quizzes and grading
suggestions. **Students see nothing, and no mark counts, until you say so.**

## 1. Install

You need:

- [Node.js](https://nodejs.org) 22.18 or later
- [Git](https://git-scm.com)
- an API key from [DeepSeek](https://platform.deepseek.com), for the assistant.
  Usage is billed to that account. You can look round without a key.

In PowerShell, one line at a time:

```powershell
git clone https://github.com/ardakshalkar/ProfessorExoskeleton.git
cd ProfessorExoskeleton
npm install --legacy-peer-deps
```

The last line takes a few minutes. Do not leave out `--legacy-peer-deps`:
without it the install does not finish.

Then make a copy of the example course, so that you can change anything in it
without harm:

```powershell
Copy-Item -Recurse workspace "$HOME\ExampleCourse"
```

## 2. Start it

```powershell
.\bin\sample.cmd
```

On macOS or Linux it is `bin/sample`. Your browser should open; if not, go to
<http://127.0.0.1:3080>. Keep the terminal window open while you work, and press
`Ctrl+C` in it to stop.

The first time, you will see two messages:

1. **Internal Testing Notice**: press **Continue**.
2. **Add an API key to get started**: paste your DeepSeek key and press **Save
   and continue**, or press **Configure later**. You can add it afterwards in
   **Settings → Models**.

## 3. Look round the example course

1. Press **Choose workspace** and pick the `ExampleCourse` folder.
2. The course opens on **Today**: this week, and what is waiting for you.
3. Press **×** at the top right to close the page and see the chat.
4. If the left side shows a list of folders, press **Course view** at the bottom
   to see the course menu.

| In the menu | What it is for |
| --- | --- |
| **Today** | This week, what needs you, how the class is doing |
| **Weeks** | The term week by week, and what is missing |
| **Waiting** | Everything that needs your decision |
| **Students** | The class list and what each student handed in |
| **Gradebook** | Marks and the grading policy |
| **Concepts** | Which topics the class has shown it understands |
| **Materials** | Slides, briefs, exams |
| **Files** | Scanned papers and recordings |
| **Sync** | Differences between this course, Canvas and your grade sheets |
| **Course settings** | Canvas, Telegram and other connections |

With a key added, try asking in the chat: *"What needs my attention in this
course?"*

## 4. Set up your own course

1. Make a new empty folder for the course, outside the program's folder.
2. In the browser, press the folder name above the chat box, then **Add
   workspace…**, and pick your new folder. It will say *Not a course folder*.
   That is expected.
3. Type this in the chat and send it:

   ```
   /onboard-course
   ```

The assistant asks for the course code (such as `CSS-4008`), title, term dates,
where grades go, how the grade is divided, and your learning outcomes. It writes
down what you say and leaves `TODO` where you have not decided. The course code
is permanent, so choose it carefully.

Until the term starts, **Today** lists what is still missing, with a button for
each.

Then continue in this order. If you have a syllabus, put the file in the folder
first.

| Step | Type in the chat |
| --- | --- |
| List the topics and what depends on what | `/propose-concepts` |
| Plan the term week by week | `/plan-term` |
| Check that outcomes and assessments fit together | `/syllabus-review` |
| Draft slides | `/make-materials week 1` |
| Draft a quiz, homework or exam | `/design-assessment` |

You do not have to remember these. Type `/` to see the list, or ask in your own
words.

## 5. Add your students

**From Canvas.** Open **Course settings → Integrations**, fill in the Canvas
card, and press **Save and check**. Then type `/sync-roster` in the chat.

**From a file.** Save the class list as CSV with a student number, name and
email. Then, in a second PowerShell window in the program's folder, with your
own paths and course code:

```powershell
.\bin\ainar.cmd roster import "C:\path\to\class.csv" --run CSS-4008-2027-SPRING --root "C:\path\to\MyCourse" --dry-run
```

This only shows what would happen. If it looks right, run it again without
`--dry-run`.

The course files hold codes such as `STUDENT-RA7QLZ`, never names. Names are
kept in `.ainar` in your home folder. **Back that folder up**: without it the
codes cannot be turned back into names.

## 6. An ordinary week

1. Open **Today** and clear what is waiting.
2. Before class, type `/prepare-lesson`. It suggests what to teach and what to
   go over again, from last week's results.
3. When work comes in, type `/grade-batch`, or `/grade-scans` for scanned paper
   exams. The assistant suggests marks and says why.
4. Decide the marks. A suggestion is not a grade until you do.
5. To change something small, say it: *"On slide 4, change 2025 to 2026."*
6. When something is ready for students, press **Publish**.

## How accepting works

- A new draft of slides, a quiz, a brief or a rubric is marked
  `approval: draft`. Students never see it.
- Topics and the week plan have no draft mark: they are part of the course as
  soon as they are written. The assistant should agree them with you in the chat
  first, so read them carefully there.
- Marks are accepted in the grading page, not in the chat.
- To accept a draft, press **Accept** when the assistant asks, or tell it so:
  *"Accept the week 1 slides."*
- Accepting does not publish. That is a separate step, and you see what would go
  out before it does.

## Before you use it with real students

- **What you send to the assistant goes to the model provider.** That includes
  your messages, the course files it reads, and scanned papers, which can carry
  a student's handwritten name. Check that your university allows this.
- **Never paste a password or token into the chat.** Use **Course settings** for
  Canvas and Telegram, and **Settings → Models** for the model key.
- **It has no login.** It is for one person on one computer. To run it for
  several professors on a server, see [`deploy/`](../deploy/README.md).
- **It is still being tested.** Check anything that affects a grade.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| *running scripts is disabled on this system* | Use `npm.cmd install --legacy-peer-deps` |
| *the harness is not installed in this checkout* | Run `npm install --legacy-peer-deps` in the program's folder |
| The page does not open | Check that the terminal is still running. If another program uses the port, start with `.\bin\sample.cmd --port 3090` |
| *Choose workspace* seems to do nothing | The folder window may be behind the browser |
| *Not a course folder* | Pick the folder that **contains** `courses`, not `courses` itself or anything outside it. For a new course, run `/onboard-course` |
| **Settings** is partly hidden | Close the course page with **×** first |
| The assistant does not answer | Check the key in **Settings → Models**, and your balance with the provider |

To check a course for mistakes, in a second PowerShell window in the program's
folder:

```powershell
.\bin\ainar.cmd validate --root "C:\path\to\MyCourse"
```

## Read next

- [What happens when you ask for something](../PIPELINES.md), one page
- [README](../README.md), for how it is built and what is unfinished
- [The teachers' Telegram app](../teacher-app/README.md), a separate program for
  many teachers, not ready for real students yet
