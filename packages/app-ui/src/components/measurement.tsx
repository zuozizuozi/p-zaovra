import { Show, onCleanup, onMount, useContext } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@zaovra-ai/ui/button"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { StartupContext } from "@/context/startup"
import { submissions, type MeasurementStatus } from "@/measurement"

export function Measurement(props: { banner?: boolean }) {
  const platform = usePlatform()
  const api = platform.measurement
  if (!api) return null
  const startup = useContext(StartupContext)
  const language = useLanguage()
  const zh = () => language.locale().startsWith("zh")
  const t = (cn: string, en: string) => (zh() ? cn : en)
  const [view, set] = createStore<{
    data?: MeasurementStatus
    ready: boolean
    pending: boolean
    failed: boolean
    compact: boolean
    expanded: boolean
  }>({
    ready: !props.banner,
    pending: false,
    failed: false,
    compact: false,
    expanded: false,
  })
  let closed = false
  let sequence = 0
  const refresh = async () => {
    const request = ++sequence
    const data = await api.status().catch(() => undefined)
    if (closed || sequence !== request) return
    set("data", data)
    submissions.configure(data, api)
  }
  onMount(() => {
    const stop = api.subscribe(() => void refresh())
    void refresh()
    const small = props.banner ? window.matchMedia("(max-width: 1100px), (max-height: 780px)") : undefined
    const resize = () => set("compact", !!small?.matches)
    resize()
    small?.addEventListener("change", resize)
    let timeout: number | undefined
    if (props.banner)
      void Promise.resolve(startup)
        .catch(() => {})
        .then(() => {
          if (!closed) timeout = window.setTimeout(() => set("ready", true), 1500)
        })
    onCleanup(() => {
      closed = true
      stop()
      small?.removeEventListener("change", resize)
      window.clearTimeout(timeout)
      if (props.banner) submissions.configure(undefined)
    })
  })
  const choose = async (allow: boolean) => {
    if (view.pending) return
    set({ pending: true, failed: false })
    try {
      const result = await api.choose(allow)
      if (!result) throw new Error("unavailable")
      await refresh()
    } catch {
      set("failed", true)
    } finally {
      set("pending", false)
    }
  }
  const active = () => view.data?.choice === "allowed"
  return (
    <Show when={view.ready && view.data && (!props.banner || view.data.choice === "undecided")}>
      <section
        aria-label={t("帮助改进造物", "Help improve Zaovra")}
        data-action={props.banner ? "measurement-invite" : "measurement-settings"}
        class={
          props.banner
            ? "fixed top-14 right-4 z-40 max-w-sm max-h-[75vh] overflow-y-auto rounded-xl border border-border-weak-base bg-surface-raised-base p-4 shadow-lg flex flex-col gap-2 text-text-base"
            : "flex flex-col gap-2 text-text-base"
        }
        style={
          props.banner
            ? { "max-width": "min(380px, calc(100vw - 32px))", "background-color": "var(--background-base)" }
            : {}
        }
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-14-medium text-text-strong">{t("帮助改进造物", "Help improve Zaovra")}</h3>
          <Show when={view.compact && view.expanded}>
            <button
              type="button"
              class="text-12-regular underline cursor-pointer"
              onClick={() => set("expanded", false)}
            >
              {t("收起", "Collapse")}
            </button>
          </Show>
        </div>
        <Show
          when={!view.compact || view.expanded}
          fallback={
            <>
              <p class="text-12-regular leading-5">
                {t(
                  "使用统计默认关闭，不参与也能使用全部功能。",
                  "Usage statistics are off by default. All features work with them off.",
                )}
              </p>
              <div class="flex flex-wrap items-center gap-2 pt-1">
                <Button size="small" variant="secondary" disabled={view.pending} onClick={() => void choose(false)}>
                  {t("暂不参与", "No thanks")}
                </Button>
                <Button size="small" variant="secondary" disabled={view.pending} onClick={() => set("expanded", true)}>
                  {t("查看统计选项", "Review options")}
                </Button>
              </div>
            </>
          }
        >
          <p class="text-12-regular leading-5">
            {t(
              "统计默认关闭。允许后，造物用随机安装编号统计参与和回访，仅记录版本、平台、日期及当天是否有你主动发起的任务被 Agent 接收。不会收集代码、对话、文件路径或密钥。",
              "Off by default. We measure use and return visits with a random installation ID, version, platform, dates and whether the Agent accepted a task you started that day. No code, chats, file paths or keys.",
            )}
          </p>
          <p class="text-12-regular leading-5">
            {t(
              "数据经美国 Vercel 处理，在美国东部 Neon 保存 60 天。随时可在「设置 → 通用」关闭并删除。拒绝不影响使用。",
              "Processed by Vercel in the US and stored in Neon (US East) for 60 days. Withdraw and delete under Settings → General. Your choice never limits access.",
            )}{" "}
            <button
              class="underline cursor-pointer"
              type="button"
              onClick={() =>
                platform.openLink("https://zaovra.com" + (zh() ? "/zh" : "") + "/legal/privacy-policy#measurement")
              }
            >
              {t("查看详情", "Details")}
            </button>
          </p>
          <div class="flex flex-wrap items-center gap-2 pt-1">
            <Show
              when={!active()}
              fallback={
                <Button size="small" variant="secondary" disabled={view.pending} onClick={() => void choose(false)}>
                  {t("关闭并删除统计记录", "Turn off and delete records")}
                </Button>
              }
            >
              <Show when={view.data?.choice === "undecided"}>
                <Button size="small" variant="secondary" disabled={view.pending} onClick={() => void choose(false)}>
                  {t("暂不参与", "No thanks")}
                </Button>
              </Show>
              <Button size="small" variant="secondary" disabled={view.pending} onClick={() => void choose(true)}>
                {t("同意统计并传输至美国", "Allow measurement and US transfer")}
              </Button>
            </Show>
          </div>
        </Show>
        <Show when={!props.banner}>
          <p class="text-12-regular text-text-weak" role="status">
            {active() ? t("使用统计已开启", "Measurement is on") : t("使用统计已关闭", "Measurement is off")}
            {view.data?.deleting ? t(" · 旧记录等待联网删除", " · Previous records pending deletion") : ""}
          </p>
        </Show>
        <Show when={view.failed}>
          <p role="alert" class="text-12-regular">
            {t("未能保存更改，请重试。", "Could not save your choice. Try again.")}
          </p>
        </Show>
      </section>
    </Show>
  )
}
