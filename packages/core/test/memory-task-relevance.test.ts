import { expect, test } from "bun:test"
import { rankTask } from "../src/memory/task-relevance"

test("a named file excludes a conflicting sibling while keeping compatible path suffixes", () => {
  const score = rankTask("Read packages/one/src/math.test.ts and verify the rounding policy.")
  for (const path of [
    "math.test.ts",
    "src/math.test.ts",
    "./packages/one/src/math.test.ts",
    "C:\\repo\\packages\\one\\src\\math.test.ts",
  ])
    expect(score("Rounding policy for " + path + ": half-even.")).toBeGreaterThan(0)
  for (const path of ["packages/two/src/math.test.ts", "packages/one/src/math.test.ts.old", "src/other.ts"])
    expect(score("Rounding policy for " + path + ": half-up.")).toBe(0)
  expect(score("All prices use the same rounding policy.")).toBeGreaterThan(0)
})

test("comparing multiple files keeps both requested scopes and excludes a third", () => {
  const score = rankTask("Compare the retry policy for alpha.config.json and beta.config.json.")
  expect(score("Retry policy in alpha.config.json is conditional.")).toBeGreaterThan(0)
  expect(score("Retry policy in beta.config.json is immediate.")).toBeGreaterThan(0)
  expect(score("Retry policy in gamma.config.json is manual.")).toBe(0)
})

test("an explicitly named directory in Chinese is also part of the file identity", () => {
  const score = rankTask("核对 modules/成都/价格.ts 的导出格式，不能带入其他模块的约定。")
  expect(score("modules/成都/价格.ts 的导出格式为 decimal。")).toBeGreaterThan(0)
  expect(score("modules/合肥/价格.ts 的导出格式为 currency。")).toBe(0)
})

test("two different identifiers do not match just because the surrounding words agree", () => {
  const score = rankTask("Investigate the conversion handler convert_xyz_units.")
  expect(score("The conversion handler convert_xyz_units expects cents.")).toBeGreaterThan(0)
  expect(score("The conversion handler convert_abc_units expects dollars.")).toBe(0)
  expect(score("The conversion handler convert_xyz_units_extended expects decimals.")).toBe(0)
})

test("a bare matching phrase cannot expand the set of unchecked notes", () => {
  const rank = rankTask(
    "Please identify the current account policy and document every other detail about shipment costs.",
  )
  expect(rank("Account policy: validated by current fixtures.", true)).toBeGreaterThan(0)
  expect(rank("Account policy: speculative hint.", false)).toBe(0)
})
