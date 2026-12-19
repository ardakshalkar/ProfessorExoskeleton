/**
 * How an `ainar` command line splits into its command words and its flags.
 * The CLI parses with this, and the policy (policy.ts) matches a command line
 * to an action with it, so the harness, the MCP server and the Telegram cards
 * read a command line exactly as the CLI will.
 */

/**
 * Flags that take no value, so the parse does not eat the argument after
 * them.
 *
 * Without this list `ainar roster import --dry-run export.csv` loses the file —
 * `--dry-run` swallows it as its value and the command reports a usage error
 * about an argument that is right there on the line. The same trap was waiting
 * for `--keep-absent`, which is what made it worth naming them all.
 */
export const BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  "dry-run",
  "no-pdf",
  "json",
  "verbose",
  "keep-absent",
  "drop-absent",
  "partial",
  "rescore",
  "ddl",
  "prune",
  // Accepted and ignored: `page` cannot produce a page that needs JavaScript
  // any more, so there is nothing left for this to refuse. A skill still
  // passing it should not fail.
  "static",
  // `lms`
  "allow-partial",
  "with-names",
  "no-comments",
  "comments",
  "confirm",
  // `homework publish` and `publish homework`. It takes no value, and left out
  // of this list it swallows whatever follows it — so `--private` written
  // before the assessment id loses the assessment id.
  "private",
  // `publish telegram --edit`: correct the last announcement rather than
  // posting a second one.
  "edit",
  // `publish … --rebuild`: run the producers behind the stale renderings
  // before publishing, rather than naming them and holding them back.
  "rebuild",
  "quiet",
  "overwrite-drift",
  "summary",
  "all",
  // `connections add`
  "default",
  // `deck render`
  "pdf",
  "draft",
  "timing",
  // `scans`
  "per-file",
  "replace",
  // `sync link`; `sync run` and `homework sync` printing pseudonyms, not names
  "unlink",
  "codes",
]);

/** Positional arguments only — a flag may sit before the command or after it. */
export const positionalOf = (args: readonly string[]): string[] => {
  const positional: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index]!;
    if (value.startsWith("--")) {
      if (!BOOLEAN_FLAGS.has(value.slice(2))) index += 1; // skip the flag's value
      continue;
    }
    positional.push(value);
  }
  return positional;
};
