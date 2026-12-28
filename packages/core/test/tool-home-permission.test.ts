import { expect, test } from "bun:test"
import path from "node:path"
import { Effect, Layer, Schema } from "effect"
import { AgentV2 } from "@zaovra-ai/core/agent"
import { Config } from "@zaovra-ai/core/config"
import { ConfigAgentPlugin } from "@zaovra-ai/core/config/plugin/agent"
import { Database } from "@zaovra-ai/core/database/database"
import { AppNodeBuilder } from "@zaovra-ai/core/effect/app-node-builder"
import { LayerNode } from "@zaovra-ai/core/effect/layer-node"
import { FSUtil } from "@zaovra-ai/core/fs-util"
import { Global } from "@zaovra-ai/core/global"
import { Location } from "@zaovra-ai/core/location"
import { Project } from "@zaovra-ai/core/project"
import { ProjectTable } from "@zaovra-ai/core/project/sql"
import { AbsolutePath } from "@zaovra-ai/core/schema"
import { SessionV2 } from "@zaovra-ai/core/session"
import { SessionTable } from "@zaovra-ai/core/session/sql"
import { EditTool } from "@zaovra-ai/core/tool/edit"
import { ReadTool } from "@zaovra-ai/core/tool/read"
import { ToolRegistry } from "@zaovra-ai/core/tool/registry"
import { ToolOutputStore } from "@zaovra-ai/core/tool-output-store"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"
import { executeTool, toolIdentity } from "./lib/tool"
import { agentHost, host } from "./plugin/host"

test("home rules protect real external reads and edits without blocking an allowed sibling", async () => {
  await using root = await tmpdir()
  await using home = await tmpdir()
  const directory = AbsolutePath.make(root.path)
  const sessionID = SessionV2.ID.make("ses_home_permissions")
  const actions = ["external_directory", "read", "edit"]
  const file = (dir: string) => path.join(home.path, dir, "sample.txt")
  for (const dir of [...actions, "public"]) await Bun.write(file(dir), "original-marker")
  const info = Schema.decodeUnknownSync(Config.Info)({
    permissions: actions.map((action) => ({ action, resource: "*", effect: "allow" })),
    agents: {
      build: {
        permissions: actions.map((action) => ({ action, resource: path.join("~", action, "**"), effect: "deny" })),
      },
    },
  })
  const config = Config.Service.of({
    entries: () => Effect.succeed([new Config.Document({ type: "document", info })]),
  })
  await Effect.runPromise(
    Effect.gen(function* () {
      const database = yield* Database.Service
      yield* database.db
        .insert(ProjectTable)
        .values({ id: Project.ID.global, worktree: directory, sandboxes: [] })
        .run()
      yield* database.db
        .insert(SessionTable)
        .values({
          id: sessionID,
          project_id: Project.ID.global,
          slug: "home",
          directory,
          title: "home",
          version: "test",
          agent: "build",
        })
        .run()
      const agents = yield* AgentV2.Service
      yield* ConfigAgentPlugin.Plugin.effect(host({ agent: agentHost(agents) }))
      const registry = yield* ToolRegistry.Service
      const call = (name: "read" | "edit", dir: string) =>
        executeTool(registry, {
          sessionID,
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: name + "-" + dir,
            name,
            input:
              name === "read"
                ? { path: file(dir) }
                : { path: file(dir), oldString: "original-marker", newString: "changed" },
          },
        })
      for (const name of ["read", "edit"] as const) {
        for (const dir of [name, "external_directory"]) {
          const blocked = yield* call(name, dir)
          expect(blocked.type).toBe("error")
          expect(blocked.value).toContain("permission policy blocked")
          expect(blocked.value).not.toContain("original-marker")
          expect(yield* Effect.promise(() => Bun.file(file(dir)).text())).toBe("original-marker")
        }
      }
      expect(yield* call("read", "public")).toMatchObject({
        type: "json",
        value: { content: expect.stringContaining("original-marker") },
      })
      expect((yield* call("edit", "public")).type).not.toBe("error")
      expect(yield* Effect.promise(() => Bun.file(file("public")).text())).toBe("changed")
    }).pipe(
      Effect.scoped,
      Effect.provide(
        AppNodeBuilder.build(
          LayerNode.group([
            ReadTool.node,
            EditTool.node,
            ToolRegistry.node,
            ToolRegistry.toolsNode,
            Database.node,
            AgentV2.node,
            Global.node,
            Config.node,
            FSUtil.node,
          ]),
          [
            [Location.node, Layer.succeed(Location.Service, Location.Service.of(location({ directory })))],
            [
              Global.node,
              Global.layerWith({
                home: home.path,
                data: path.join(root.path, "data"),
                config: path.join(root.path, "config"),
                state: path.join(root.path, "state"),
              }),
            ],
            [Config.node, Layer.succeed(Config.Service, config)],
            [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
          ],
        ),
      ),
    ),
  )
}, 15000)
