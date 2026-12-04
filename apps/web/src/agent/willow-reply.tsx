import Markdown, { type MarkdownToJSX } from "markdown-to-jsx/react";

const secureLink = (value: string) =>
  value.startsWith("https://") ? value : null;

function ReplyLink({ href, children }: React.ComponentProps<"a">) {
  return href === undefined ? (
    children
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function ReplyLine({ children }: { children?: React.ReactNode }) {
  return <p>{children}</p>;
}

const Hidden = () => null;

const overrides: MarkdownToJSX.Overrides = {
  a: ReplyLink,
  img: Hidden,
  h1: ReplyLine,
  h2: ReplyLine,
  h3: ReplyLine,
  h4: ReplyLine,
  h5: ReplyLine,
  h6: ReplyLine,
};

const settledOptions: MarkdownToJSX.Options = {
  disableParsingRawHTML: true,
  forceBlock: true,
  optimizeForStreaming: false,
  sanitizer: secureLink,
  wrapper: null,
  overrides,
};

const streamingOptions: MarkdownToJSX.Options = {
  ...settledOptions,
  optimizeForStreaming: true,
};

export function WillowReply({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}) {
  return (
    <div className="willow-reply">
      <Markdown options={streaming ? streamingOptions : settledOptions}>
        {text}
      </Markdown>
    </div>
  );
}
