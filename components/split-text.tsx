import { Fragment } from "react";

/** A heading's words split into masked characters, so lib/motion.ts can raise them.
 *  Put it in an element with `data-split` and the full text in `aria-label`. */
export function SplitText({ text }: { text: string }) {
  return text.split(" ").map((word, w) => (
    <Fragment key={w}>
      <span
        aria-hidden="true"
        className="inline-block max-w-full overflow-hidden whitespace-nowrap align-top"
        style={{ paddingBottom: ".14em", marginBottom: "-.14em" }}
      >
        {Array.from(word).map((c, i) => (
          <span key={i} data-ch className="inline-block">
            {c}
          </span>
        ))}
      </span>
      <span aria-hidden="true" style={{ wordSpacing: ".055em" }}> </span>
    </Fragment>
  ));
}
