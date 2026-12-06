import { isValidElement, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CopyButton } from './components';

const textOf = (n: ReactNode): string => (typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : isValidElement(n) ? textOf((n.props as { children?: ReactNode }).children) : '');

/**
 * Safe Markdown for AI answers. Raw HTML in the answer is NOT rendered (react-markdown escapes it), links are limited to
 * http(s)/mailto and open in a new tab with rel=noopener, and images are not loaded (no tracking pixels from model output).
 */
export default function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-chat text-sm leading-relaxed [&_h1]:mt-4 [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-semibold [&_li]:my-0.5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_blockquote]:border-l-4 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url) => (/^(https?:|mailto:)/i.test(url) ? url : '')}
        components={{
          a: ({ href, children: c }) => (href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">{c}</a> : <span>{c}</span>),
          img: ({ alt }) => <span className="text-muted-foreground">[image: {alt ?? 'omitted'}]</span>,
          table: ({ children: c }) => <div className="my-2 overflow-x-auto"><table className="min-w-full border-collapse text-left text-sm">{c}</table></div>,
          th: ({ children: c }) => <th className="border-b bg-secondary px-3 py-1.5 font-semibold">{c}</th>,
          td: ({ children: c }) => <td className="border-b px-3 py-1.5">{c}</td>,
          pre: ({ children: c }) => {
            const code = isValidElement(c) ? (c.props as { className?: string; children?: ReactNode }) : null;
            const lang = /language-([\w+#-]+)/.exec(code?.className ?? '')?.[1];
            const raw = textOf(code?.children ?? c).replace(/\n$/, '');
            return (
              <div className="my-3 overflow-hidden rounded-md border bg-slate-950 text-slate-100">
                <div className="flex items-center justify-between border-b border-white/10 px-3 py-1 text-xs text-slate-400"><span>{lang ?? 'code'}</span><CopyButton text={raw} label="Copy code" className="h-6 text-slate-300 hover:bg-white/10 hover:text-white" /></div>
                <pre className="overflow-x-auto p-3 text-[13px] leading-snug"><code>{raw}</code></pre>
              </div>
            );
          },
          code: ({ children: c, className }) => <code className={className ?? 'rounded bg-secondary px-1 py-0.5 text-[0.85em]'}>{c}</code>,
        }}
      >{children}</ReactMarkdown>
    </div>
  );
}
