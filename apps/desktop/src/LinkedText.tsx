import { useMemo } from "react";
import { splitLinks } from "@quanta/shared/feed";
import { bridge } from "./bridge";

export default function LinkedText({ text }: { text: string }) {
  const parts = useMemo(() => splitLinks(text), [text]);
  return parts.map((part, i) =>
    part.url ? (
      <a
        key={i}
        href={part.url}
        className="quanta-link"
        onClick={(e) => {
          e.preventDefault();
          void bridge.openLink(part.url!).catch(() => {});
        }}
      >
        {part.text}
      </a>
    ) : (
      part.text
    ),
  );
}
