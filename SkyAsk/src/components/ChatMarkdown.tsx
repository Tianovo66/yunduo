import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { memo } from 'react';

/** Model replies are untrusted text: render Markdown without executing raw HTML. */
function ChatMarkdown({ content }: { content: string }) {
  return (
    <div className="chat-markdown min-w-0 max-w-full">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          a: ({ children, href }) => href ? (
            <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
          ) : <span>{children}</span>,
          img: ({ alt }) => <span>{alt ? `图片：${alt}` : '图片'}</span>,
          table: ({ children }) => (
            <div className="max-w-full overflow-x-auto" role="region" aria-label="回复中的表格" tabIndex={0}>
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default memo(ChatMarkdown);
