#!/usr/bin/env bun
import { $ } from "bun"

import { resolveChannel } from "./utils"

const channel = resolveChannel()
await $`bun ./scripts/copy-icons.ts ${channel}`
await $`bun ./scripts/copy-metainfo.ts ${channel}`
await $`bun ./scripts/copy-ripgrep.ts`
if (channel === "prod" && process.platform === "win32") await $`bun ./scripts/history-template.ts`

await $`bun ../zaovra/script/build-node.ts`
