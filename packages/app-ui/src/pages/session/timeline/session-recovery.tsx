import { createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { createQuery } from "@tanstack/solid-query"
import type { Message } from "@zaovra-ai/sdk/v2"
import { Button } from "@zaovra-ai/ui/button"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import { showToast } from "@/utils/toast"

function form() {
  const [state, setState] = createStore({
    tokens: "",
    minutes: "",
    dirty: false,
    pending: false,
    sent: false,
    error: "",
  })
  return { state, setState }
}

// A feed refresh can replace the row between pointer-down and submit.
// Keep edits and the in-flight guard with the timeline, scoped to one stop.
export function createRecoveryDraft() {
  let current: { key: string; form: ReturnType<typeof form> } | undefined
  return (key?: string) => {
    if (!key) return form()
    if (current?.key !== key) current = { key, form: form() }
    return current.form
  }
}

export function SessionRecovery(props: {
  message: Message
  targetID?: string
  failedCheck?: boolean
  draft: ReturnType<typeof createRecoveryDraft>
}) {
  const sdk = useSDK()
  const server = useServerSDK()
  const sync = useServerSync()
  const language = useLanguage()
  const selection = createMemo(() => ({
    client: sdk().client,
    scope: server().scope,
    sessionID: props.message.sessionID,
    messageID: props.targetID ?? props.message.id,
    active: !!props.targetID,
  }))
  const draft = createMemo(() => {
    const current = selection()
    return props.draft(
      current.active ? JSON.stringify([current.scope, current.sessionID, current.messageID]) : undefined,
    )
  })
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const outcome = createQuery(
    () => {
      const current = selection()
      return {
        queryKey: ["session-recovery-outcome", current.scope, current.sessionID, current.messageID],
        enabled: current.active,
        queryFn: () =>
          current.client.v2.session
            .outcome({ sessionID: current.sessionID }, { throwOnError: true })
            .then((result) => result.data.data),
        retry: false,
      }
    },
    () => sync().queryClient,
  )
  const currentOutcome = () => {
    const current = outcome.data
    if (!props.targetID || current?.messageID !== props.targetID) return
    return current
  }
  const checkIssue = createMemo(() => {
    const current = currentOutcome()
    if (current?.runtime !== "completed" || current.outcomeUnknown) return
    if (current.verification === "failed")
      return current.checks.findLast((check) => check.exit !== 0 && !check.supersededBy && !check.execution)
    if (current.verification !== "unverified") return
    const check = current.checks.findLast((check) => check.exit !== 0 && !check.supersededBy)
    if (check?.execution === "not-run" && check.notRunReason === "invalid-workdir") return check
  })
  const skipped = () => checkIssue()?.execution === "not-run"
  const recordedFailure = () =>
    props.failedCheck &&
    !checkIssue() &&
    (!props.targetID || outcome.isError || currentOutcome()?.verification === "failed")
  const coverageGap = createMemo(() => {
    const current = currentOutcome()
    if (current?.runtime !== "completed" || current.outcomeUnknown || current.verification !== "unverified") return
    if (!current.missing?.length) return
    const checks = current.checks.filter((check) => !check.supersededBy)
    if (!checks.length || checks.some((check) => check.execution || check.exit !== 0)) return
    // A zero exit alone says nothing about coverage or the files on disk now.
    if (current.missing.some((gap) => gap.startsWith("stale: "))) return "stale" as const
    const clauses = current.missing.flatMap((gap) => {
      const match = /^requirement ([1-9]\d{0,8}) unverified: ([\s\S]+)$/.exec(gap)
      return match?.[2].trim() ? [{ id: Number(match[1]), text: match[2] }] : []
    })
    if (clauses.length !== current.missing.length || new Set(clauses.map((item) => item.id)).size !== clauses.length)
      return
    return clauses
  })
  const terminal = () => {
    const current = currentOutcome()
    if (!current) return
    return checkIssue() || current.state === "failed" || current.state === "stopped" || current.state === "interrupted"
      ? current
      : undefined
  }
  const repairTimeout = () => terminal()?.termination?.phase === "delivery"
  const budgetStop = () => terminal()?.termination?.category === "budget" && !repairTimeout()
  const compactionStop = () => terminal()?.state === "stopped" && terminal()?.termination?.phase === "compaction"
  const toolStop = () => terminal()?.state === "stopped" && terminal()?.termination?.category === "provider_output"
  const outputStop = () => terminal()?.state === "stopped" && terminal()?.termination?.category === "output-exhausted"
  const interrupted = () => {
    const current = terminal()
    if (current?.state !== "interrupted") return false
    // A shell row can be the visible tail after Stop. Its shape cannot tell
    // a deliberate cancellation or a declined permission from process death.
    const source = current.termination?.source
    if (source === "user" || source === "permission") return false
    return (
      source === "process-exit" ||
      props.message.role === "user" ||
      props.message.time.completed === undefined ||
      current.outcomeUnknown
    )
  }
  const failure = () => (props.message.role === "assistant" ? props.message.error : undefined)
  const requestUnknown = () => {
    const error = failure()
    return error?.name === "APIError" && error.data.metadata?.requestOutcome === "unknown"
  }
  const failed = () => terminal()?.state === "failed" || (!!failure() && failure()?.name !== "MessageAbortedError")
  const budget = createQuery(
    () => {
      const current = selection()
      return {
        queryKey: ["session-recovery-budget", current.scope, current.sessionID, current.messageID],
        enabled: current.active && budgetStop(),
        queryFn: () =>
          current.client.v2.session
            .budget({ sessionID: current.sessionID }, { throwOnError: true })
            .then((result) => result.data.data),
        retry: false,
      }
    },
    () => sync().queryClient,
  )
  createEffect(() => {
    const current = budget.data
    const { state, setState } = draft()
    if (!current || state.dirty || !budgetStop()) return
    setState({
      tokens:
        current.limits.tokens === undefined
          ? ""
          : String(
              current.used.tokens >= current.limits.tokens
                ? Math.ceil(current.used.tokens * 1.25)
                : current.limits.tokens,
            ),
      minutes:
        current.limits.durationMs === undefined
          ? ""
          : String(
              current.used.durationMs >= current.limits.durationMs
                ? Math.ceil(current.used.durationMs / 60_000) + 30
                : current.limits.durationMs / 60_000,
            ),
    })
  })
  const resume = async () => {
    const current = selection()
    const { state, setState } = draft()
    if (!current.active || state.pending || state.sent || !terminal() || outcome.isFetching) return
    const status = budget.data
    const tokens = state.tokens.trim() ? Number(state.tokens) : undefined
    const durationMs = state.minutes.trim() ? Number(state.minutes) * 60_000 : undefined
    if (
      budgetStop() &&
      (!status ||
        budget.isFetching ||
        [tokens, durationMs].some((value) => value !== undefined && (!Number.isSafeInteger(value) || value <= 0)) ||
        (status.limits.tokens !== undefined &&
          (tokens === undefined || tokens <= status.used.tokens || tokens < status.limits.tokens)) ||
        (status.limits.durationMs !== undefined &&
          (durationMs === undefined ||
            durationMs <= status.used.durationMs ||
            durationMs < status.limits.durationMs)) ||
        !(
          (tokens !== undefined && (status.limits.tokens === undefined || tokens > status.limits.tokens)) ||
          (durationMs !== undefined &&
            (status.limits.durationMs === undefined || durationMs > status.limits.durationMs))
        ))
    ) {
      setState("error", language.t("session.recovery.invalidBudget"))
      return
    }
    setState({ pending: true, error: "" })
    await (async () => {
      if (budgetStop()) {
        await current.client.v2.session.update(
          {
            sessionID: current.sessionID,
            budget: {
              ...(tokens === undefined ? {} : { tokens }),
              ...(durationMs === undefined ? {} : { durationMs }),
            },
          },
          { throwOnError: true },
        )
        if (disposed || selection() !== current) {
          showToast({ title: language.t("session.recovery.updatedWithoutContinue") })
          return
        }
      }
      if (disposed || selection() !== current) return
      await current.client.v2.session.recover(
        {
          sessionID: current.sessionID,
          messageID: current.messageID,
          action: "continue",
        },
        { throwOnError: true },
      )
      setState("sent", true)
    })()
      .catch((error: unknown) => {
        setState("error", error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        setState("pending", false)
      })
  }
  return (
    <Show
      when={
        recordedFailure() ||
        checkIssue() ||
        budgetStop() ||
        repairTimeout() ||
        compactionStop() ||
        outputStop() ||
        toolStop() ||
        failed() ||
        interrupted() ||
        coverageGap() ||
        (props.targetID && outcome.isError)
      }
    >
      <section data-component="session-recovery" class="py-2 text-12-regular">
        <Show when={recordedFailure()}>
          <p role="alert" data-component="recorded-check-failure" class="text-13-medium text-icon-critical-base">
            {language.t("session.recovery.recordedFailure")}
          </p>
        </Show>
        <Switch
          fallback={
            <Show when={budgetStop() || failed()}>
              <p class="text-text-weak">
                {language.t(budgetStop() ? "session.recovery.budgetStopped" : "session.recovery.failed")}
              </p>
            </Show>
          }
        >
          <Match when={outcome.isError && props.targetID}>
            <p role="alert">{language.t("session.recovery.outcomeUnavailable")}</p>
            <Button size="small" onClick={() => void outcome.refetch()}>
              {language.t("common.retry")}
            </Button>
          </Match>
          <Match when={repairTimeout()}>
            <p role="alert" class="text-text-strong">
              {language.t("session.recovery.repairTimeout")}
            </p>
          </Match>
          <Match when={toolStop()}>
            <p role="alert" class="text-text-strong">
              {language.t("session.recovery.toolUnconfirmed")}
            </p>
          </Match>
          <Match when={compactionStop()}>
            <p role="alert" class="text-text-strong">
              {language.t("session.recovery.compactionStopped")}
            </p>
          </Match>
          <Match when={outputStop() && !checkIssue()}>
            <p role="alert" class="text-text-strong">
              {terminal()?.termination?.message}
            </p>
          </Match>
          <Match when={checkIssue()}>
            {(check) => (
              <div role="alert" class="flex flex-col items-start gap-1">
                <p class="text-13-medium text-icon-critical-base">
                  {language.t(skipped() ? "session.recovery.checkNotRun" : "session.recovery.checkFailed")}
                </p>
                <div class="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-text-strong">
                  <code class="min-w-0 whitespace-pre-wrap break-all line-clamp-2">{check().command}</code>
                  <Show when={!skipped()}>
                    <span class="tabular-nums">{language.t("session.recovery.exitCode", { code: check().exit })}</span>
                  </Show>
                </div>
                <p class="text-text-weak">
                  {language.t(skipped() ? "session.recovery.workdirHint" : "session.recovery.repairHint")}
                </p>
              </div>
            )}
          </Match>
          <Match when={coverageGap()} keyed>
            {(gap) => {
              const [expanded, setExpanded] = createSignal(false)
              return (
                <>
                  <p role="status" data-component="verification-scope" class="text-text-weak">
                    {gap === "stale"
                      ? language.t("session.recovery.staleCheck")
                      : language.t("session.recovery.coverageGap", { count: gap.length })}
                  </p>
                  {gap !== "stale" && (
                    <details
                      data-component="verification-requirements"
                      class="mt-1 min-w-0"
                      onToggle={(event) => setExpanded(event.currentTarget.open)}
                    >
                      <summary class="cursor-pointer w-fit text-text-base hover:text-text-strong">
                        {language.t("session.recovery.viewRequirements")}
                      </summary>
                      <Show when={expanded()}>
                        <ol class="mt-1 max-h-48 overflow-y-auto list-decimal pl-8 text-text-base">
                          <For each={gap}>
                            {(clause) => (
                              <li value={clause.id} class="py-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
                                {clause.text}
                              </li>
                            )}
                          </For>
                        </ol>
                      </Show>
                    </details>
                  )}
                </>
              )
            }}
          </Match>
          <Match when={interrupted() || (!budgetStop() && requestUnknown())}>
            <p role="alert" class="text-text-strong">
              {language.t(interrupted() ? "session.recovery.interrupted" : "session.recovery.requestUnknown")}
            </p>
          </Match>
        </Switch>
        <Show when={props.targetID && terminal() && !toolStop() && !outcome.isError}>
          <Show
            when={budgetStop()}
            fallback={
              <Button
                class="mt-2"
                size="small"
                disabled={draft().state.pending || draft().state.sent}
                onClick={() => void resume()}
              >
                {language.t(
                  draft().state.sent
                    ? "session.recovery.requested"
                    : skipped()
                      ? "session.recovery.verify"
                      : checkIssue()
                        ? "session.recovery.repair"
                        : "session.recovery.continue",
                )}
              </Button>
            }
          >
            <form
              data-component="session-budget-recovery"
              class="mt-2 rounded-lg border border-border-base p-3 flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                void resume()
              }}
            >
              <p>{language.t("session.recovery.budgetHint")}</p>
              <Show when={budget.isError}>
                <p role="alert">{language.t("session.recovery.budgetUnavailable")}</p>
                <Button size="small" type="button" onClick={() => void budget.refetch()}>
                  {language.t("common.retry")}
                </Button>
              </Show>
              <Show when={budget.data}>
                <div class="flex flex-wrap gap-3">
                  <label>
                    {language.t("session.budget.tokens")}
                    <input
                      class="ml-2 w-32 rounded border border-border-base px-2 py-1 tabular-nums"
                      type="number"
                      min="1"
                      step="1"
                      disabled={draft().state.pending || draft().state.sent}
                      value={draft().state.tokens}
                      placeholder={language.t("session.budget.unlimited")}
                      onInput={(event) => draft().setState({ tokens: event.currentTarget.value, dirty: true })}
                    />
                  </label>
                  <label>
                    {language.t("session.budget.minutes")}
                    <input
                      class="ml-2 w-24 rounded border border-border-base px-2 py-1 tabular-nums"
                      type="number"
                      min={1 / 60_000}
                      step="any"
                      disabled={draft().state.pending || draft().state.sent}
                      value={draft().state.minutes}
                      placeholder={language.t("session.budget.unlimited")}
                      onInput={(event) => draft().setState({ minutes: event.currentTarget.value, dirty: true })}
                    />
                  </label>
                </div>
                <Button
                  size="small"
                  type="submit"
                  disabled={draft().state.pending || draft().state.sent || budget.isFetching}
                >
                  {language.t(
                    draft().state.sent ? "session.recovery.requested" : "session.recovery.increaseAndContinue",
                  )}
                </Button>
              </Show>
            </form>
          </Show>
          <Show when={draft().state.error}>
            <p role="alert" class="mt-2 text-text-weak whitespace-pre-wrap break-words">
              {draft().state.error}
            </p>
          </Show>
        </Show>
      </section>
    </Show>
  )
}
