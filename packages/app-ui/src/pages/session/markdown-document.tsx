import { useFileLink } from "@zaovra-ai/session-ui/context/file-link"
import { sanitizeMarkdown } from "@zaovra-ai/session-ui/markdown-cache"
import { Marked } from "marked"
import { createMemo } from "solid-js"
import { usePlatform } from "@/context/platform"

// Preview workspace documents without fetching embedded assets or mounting
// author-provided HTML. Code blocks and GFM tables keep the chat typography.
const reader = new Marked({
  gfm: true,
  async: false,
  renderer: {
    html: () => "",
    image({ tokens }) {
      return this.parser.parseInline(tokens)
    },
  },
})

export function MarkdownDocument(props: { path: string; text: string }) {
  const open = useFileLink()
  const platform = usePlatform()
  const html = createMemo(() => sanitizeMarkdown(reader.parse(props.text, { async: false })))
  const navigate = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return
    const anchor = event.target.closest("a")
    if (!anchor) return
    event.preventDefault()
    event.stopPropagation()
    const href = anchor.getAttribute("href")?.trim()
    if (!href || href.startsWith("#") || href.startsWith("//")) return
    if (/^https?:\/\//i.test(href)) {
      if (!URL.canParse(href)) return
      const url = new URL(href)
      if (!url.username && !url.password) platform.openLink(url.href)
      return
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^(?:file:\/\/|[a-z]:[\\/])/i.test(href)) return
    const parent = props.path.slice(0, props.path.lastIndexOf("/") + 1)
    const absolute = /^(?:file:\/\/|[a-z]:[\\/]|[\\/])/i.test(href)
    open?.(absolute ? href : encodeURI(parent).replaceAll("#", "%23") + href, true)
  }
  return (
    <div data-component="markdown-document" class="h-full overflow-auto overscroll-contain select-text">
      <article
        data-component="markdown"
        class="mx-auto max-w-3xl px-5 py-5 sm:px-6"
        onClick={navigate}
        onAuxClick={navigate}
        innerHTML={html()}
      />
    </div>
  )
}
