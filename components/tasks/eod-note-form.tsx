"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { EOD_NOTE_LIMIT, type EodLookup } from "@/lib/eod";
import { formatClockTZ, formatDayShort } from "@/lib/time";
import { saveEodNote } from "@/app/(dashboard)/tasks/actions";

/** A stored report: its note and when it was last saved. */
type Saved = { note: string | null; at: string };
/** What the person is typing, the day it is for, and the save time it started from. */
type Draft = { text: string; date: string; base: string | null };

const LOOK = {
  plain: {
    muted: "text-muted-foreground",
    error: "text-red-600 dark:text-red-400",
    box: "border bg-background focus-visible:ring-ring",
    primary: "bg-primary text-primary-foreground shadow-sm hover:opacity-90 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background",
    secondary: "border hover:bg-muted focus-visible:ring-ring",
  },
  // Sits on the dashboard's #141620 panel in both themes.
  // "!" because globals.css sets every border colour outside a layer.
  dark: {
    muted: "text-white/75",
    error: "text-[#ff9aa0]",
    box: "border border-white/50! bg-white/10 text-white placeholder:text-white/70 focus-visible:ring-white",
    primary: "bg-white text-[#141620] hover:bg-white/90 focus-visible:ring-white focus-visible:ring-offset-2 ring-offset-[#141620]",
    secondary: "border border-white/60! text-white hover:bg-white/10 focus-visible:ring-white",
  },
};
const BUTTON =
  "min-h-11 rounded-full px-5 py-2 text-sm font-medium outline-none transition focus-visible:ring-2 disabled:opacity-60";

/**
 * Today's end-of-day report: write it, see it once sent, edit it. Saving
 * snapshots the day's activity counts alongside the optional note.
 *
 * Keep this mounted (no key): the draft lives here, so it survives the page
 * refreshing around it.
 */
export function EodNoteForm({
  date,
  lookup,
  tone,
}: {
  date: string;
  lookup: EodLookup;
  tone?: "dark";
}) {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState<(Saved & { date: string }) | null>(null);
  const [conflict, setConflict] = useState<Saved | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const sending = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null); // selector to focus after the next render

  useEffect(() => {
    if (!focusNext.current || retrying) return;
    const target = root.current?.querySelector<HTMLElement>(focusNext.current);
    focusNext.current = null;
    // Not if they have already moved on to something else on the page.
    const at = document.activeElement;
    if (!at || at === document.body || root.current?.contains(at)) target?.focus();
  });

  const look = LOOK[tone ?? "plain"];
  const failed = lookup.state === "failed";
  const fromServer: Saved | null =
    lookup.state === "ok" && lookup.report
      ? { note: lookup.report.manual_note, at: lookup.report.updated_at ?? lookup.report.created_at }
      : null;
  // Our own save shows at once; a newer one from the server replaces it.
  const mine = saved?.date === date ? saved : null;
  const current =
    mine && (!fromServer || Date.parse(mine.at) > Date.parse(fromServer.at)) ? mine : fromServer;
  const writing = draft !== null || (!failed && !current);
  const otherDay = draft !== null && draft.date !== date;
  const text = draft?.text ?? "";

  async function submit(base = draft?.base ?? null) {
    if (sending.current) return;
    sending.current = true;
    const sent: Draft = { text, date: draft?.date ?? date, base };
    setDraft(sent);
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      const res = await saveEodNote(sent.text, { date: sent.date, basedOn: sent.base });
      if (res.ok) {
        setSaved({ note: sent.text.trim() || null, at: res.savedAt, date: sent.date });
        setDraft(null);
        setConflict(null);
        setNotice("Report saved.");
        focusNext.current = "[data-eod=edit]";
      } else if (res.conflict) {
        setConflict({ note: res.conflict.note, at: res.conflict.updatedAt });
        focusNext.current = "[data-eod=conflict]";
      } else {
        setError(res.error ?? "Could not save your report. Please try again.");
        focusNext.current = "[data-eod=submit]";
        if (res.newDay) {
          if (!sent.text.trim()) setDraft(null);
          router.refresh(); // Bring in the new day; the note stays here.
        }
      }
    } catch {
      setError("Could not confirm your report. Please try again.");
      focusNext.current = "[data-eod=submit]";
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  /** Leave the editor, optionally accepting the version saved elsewhere. */
  function close(accept?: Saved) {
    if (accept) setSaved({ ...accept, date });
    setDraft(null);
    setConflict(null);
    setError(null);
    focusNext.current = "[data-eod=edit], textarea";
  }

  const savedNote = (note: string | null) =>
    note ? (
      <div
        role="region"
        aria-label="Saved note"
        tabIndex={0}
        className={`mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-sm outline-none focus-visible:ring-2 ${look.box}`}
      >
        {note}
      </div>
    ) : (
      <p className={`mt-1 text-sm ${look.muted}`}>No note added.</p>
    );

  return (
    <div ref={root} className={`mt-4 ${tone === "dark" ? "text-white" : ""}`}>
      <p role="status" aria-live="polite" className="sr-only">
        {busy
          ? "Saving your report…"
          : retrying
            ? "Checking today's report…"
            : failed
              ? "Couldn't check today's report."
              : notice}
      </p>

      {failed && (
        <div className="mb-3">
          <p className={`text-sm ${look.error}`}>Couldn&rsquo;t check today&rsquo;s report</p>
          <button
            type="button"
            data-eod="retry"
            disabled={retrying}
            onClick={() => {
              focusNext.current = "[data-eod=retry], [data-eod=edit], textarea";
              startRetry(() => router.refresh());
            }}
            className={`mt-2 ${BUTTON} ${look.secondary}`}
          >
            {retrying ? "Checking…" : "Retry"}
          </button>
        </div>
      )}

      {current && !writing && (
        <div>
          <p className="text-sm font-medium">Report sent at {formatClockTZ(current.at)}</p>
          {savedNote(current.note)}
          {!failed && (
            <button
              type="button"
              data-eod="edit"
              onClick={() => {
                setDraft({ text: current.note ?? "", date, base: current.at });
                setNotice("");
                focusNext.current = "textarea";
              }}
              className={`mt-3 ${BUTTON} ${look.secondary}`}
            >
              Edit report
            </button>
          )}
        </div>
      )}

      {writing && (
        <div>
          <label className={`text-xs font-medium ${look.muted}`} htmlFor="eod-note">
            Add a note to your end-of-day report (optional)
          </label>
          <textarea
            id="eod-note"
            value={text}
            maxLength={EOD_NOTE_LIMIT}
            readOnly={busy}
            onChange={(e) =>
              setDraft({ date, base: null, ...draft, text: e.target.value })
            }
            placeholder="Anything worth flagging — blockers, wins, what's next…"
            className={`mt-1.5 min-h-20 w-full resize-y rounded-xl px-3 py-2 text-sm outline-none transition focus-visible:ring-2 ${look.box}`}
          />

          {error && (
            <p role="alert" className={`mt-2 text-sm ${look.error}`}>
              {error}
            </p>
          )}

          {!failed &&
            (otherDay ? (
              <div className="mt-2">
                <p className="text-sm">
                  You wrote this on {formatDayShort(draft.date, date)}. Use it for today&rsquo;s report?
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDraft({ text, date, base: null });
                      setConflict(null);
                      setError(null);
                      focusNext.current = "textarea";
                    }}
                    className={`${BUTTON} ${look.primary}`}
                  >
                    Use it for today
                  </button>
                  <button type="button" onClick={() => close()} className={`${BUTTON} ${look.secondary}`}>
                    Discard
                  </button>
                </div>
              </div>
            ) : conflict ? (
              <div className="mt-3">
                <p role="alert" data-eod="conflict" tabIndex={-1} className="text-sm font-medium outline-none">
                  Yours wasn&rsquo;t saved. A different version was saved at {formatClockTZ(conflict.at)}:
                </p>
                {savedNote(conflict.note)}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => close(conflict)}
                    className={`${BUTTON} ${look.primary}`}
                  >
                    Use the saved version
                  </button>
                  {/* An empty box never replaces a note; clearing one goes through Edit. */}
                  {text.trim() && (
                    <button
                      type="button"
                      data-eod="submit"
                      disabled={busy}
                      onClick={() => submit(conflict.at)}
                      className={`${BUTTON} ${look.secondary}`}
                    >
                      {busy ? "Saving…" : "Replace with mine"}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  data-eod="submit"
                  disabled={busy}
                  onClick={() => submit()}
                  className={`${BUTTON} ${look.primary}`}
                >
                  {busy ? "Saving…" : current ? "Update report" : "Submit report"}
                </button>
                {current && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => close()}
                    className={`${BUTTON} ${look.secondary}`}
                  >
                    Cancel
                  </button>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
