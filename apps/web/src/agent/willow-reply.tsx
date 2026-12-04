import Markdown, { type MarkdownToJSX } from "markdown-to-jsx/react";

const secureLink = (value: string) =>
  value.startsWith("https://") ? value : null;

const replyOptions = (streaming: boolean): MarkdownToJSX.Options => ({
  disableParsingRawHTML: true,
  forceBlock: true,
  optimizeForStreaming: streaming,
  sanitizer: secureLink,
  wrapper: null,
  overrides: {
    img: () => null,
    a: { props: { target: "_blank", rel: "noopener noreferrer" } },
    h1: "p",
    h2: "p",
    h3: "p",
    h4: "p",
    h5: "p",
    h6: "p",
  },
});

export function WillowReply({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}) {
  return (
    <div className="willow-reply">
      <Markdown options={replyOptions(streaming)}>{text}</Markdown>
    </div>
  );
}
