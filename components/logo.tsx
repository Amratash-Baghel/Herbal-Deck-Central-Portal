/**
 * Studio 23 by Herbal Deck wordmark. Two files, one per theme (the text colour
 * is baked into each); CSS shows the one that matches `html.dark`, so there is
 * no flash and no JS. Width is the rendered size; the height follows the
 * artwork's 2160:933 ratio.
 */
export function Logo({ width = 156, className = "" }: { width?: number; className?: string }) {
  const height = Math.round((width * 933.2) / 2160);
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/studio23/logo-on-light.svg"
        alt="Studio 23 by Herbal Deck"
        width={width}
        height={height}
        className={`block dark:hidden ${className}`}
        style={{ width, height: "auto" }}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/studio23/logo-on-dark.svg"
        alt=""
        aria-hidden="true"
        width={width}
        height={height}
        className={`hidden object-cover object-top dark:block ${className}`}
        style={{ width, aspectRatio: "2160 / 933.2", height: "auto" }}
      />
    </>
  );
}
