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

test("Chinese sentences can touch both ends of a path without selecting its siblings", () => {
  for (const request of [
    "请按约定运行packages/nebula/ledger.test.cjs的测试。",
    "确认packages\\nebula\\ledger.test.cjs里正确的颜色配置。",
    "请执行./packages/nebula/ledger.test.cjs",
    "请核对packages/nebula/ledger.test.cjs和packages/ice/extra.ts的测试。",
  ]) {
    const score = rankTask(request)
    expect(score("运行packages/nebula/ledger.test.cjs的测试。")).toBeGreaterThan(0)
    expect(score("C:\\repo\\packages\\nebula\\ledger.test.cjs 记录结果。")).toBeGreaterThan(0)
    expect(score("Run packages/nebula/ledger.test.cjs to confirm.")).toBeGreaterThan(0)
    expect(score("Run packages/ice/ledger.test.cjs to confirm.")).toBe(0)
    expect(score("请运行packages/other/ledger.test.cjs的测试。")).toBe(0)
  }
  const both = rankTask("请核对alpha.rules.json和beta.rules.json的重试上限。")
  expect(both("alpha.rules.json 的重试上限是 2。")).toBeGreaterThan(0)
  expect(both("beta.rules.json 的重试上限是 3。")).toBeGreaterThan(0)
  expect(both("gamma.rules.json 的重试上限是 4。")).toBe(0)
})

test("Chinese components in a path remain part of its identity when prose touches the extension", () => {
  const score = rankTask("请查src/发票v2/校验.ts的导出格式。")
  expect(score("src/发票v2/校验.ts 的导出格式为 TSV。")).toBeGreaterThan(0)
  expect(score("src/账单v2/校验.ts 的导出格式为 CSV。")).toBe(0)
  expect(score("src/发票v2/导入.ts 的导出格式为 CSV。")).toBe(0)
  expect(score("src/发票v2/校验.ts.bak 的导出格式为 CSV。")).toBe(0)
})

test("similar mixed-script roots and Chinese filenames stay distinct even with a shared rule", () => {
  const score = rankTask("请看成都api/校验.ts的导出格式。")
  expect(score("成都api/校验.ts 的导出格式为 TSV。")).toBeGreaterThan(0)
  expect(score("合肥api/校验.ts 的导出格式为 CSV。")).toBe(0)
  expect(score("api/校验.ts 的导出格式为 CSV。")).toBe(0)
  const other = rankTask("核对“成都api/校验.ts”的导出格式。")
  expect(other("合肥api/校验.ts 的导出格式为 CSV。")).toBe(0)
  expect(other("api/校验.ts 的导出格式为 CSV。")).toBe(0)
  const files = rankTask("请检查退款.ts和退货.ts的收款规则。")
  expect(files("退款.ts 的收款规则是先核对流水。")).toBeGreaterThan(0)
  expect(files("退货.ts 的收款规则是先核对库存。")).toBeGreaterThan(0)
  expect(files("退款单.ts 的收款规则是先核对单据。")).toBe(0)
  const literal = rankTask("核对“运行api/价格.ts”的导出格式。")
  expect(literal("“运行api/价格.ts” 的导出格式为 TSV。")).toBeGreaterThan(0)
  expect(literal("“api/价格.ts” 的导出格式为 CSV。")).toBe(0)
})

test("a conjunction or an action in a quoted filename is part of the path", () => {
  const score = rankTask("请检查“运行库/价格.ts”和“和田/价格.ts”的导出格式。")
  expect(score("运行库/价格.ts 的导出格式为 TSV。")).toBeGreaterThan(0)
  expect(score("和田/价格.ts 的导出格式为 CSV。")).toBeGreaterThan(0)
  expect(score("库/价格.ts 的导出格式为 CSV。")).toBe(0)
  expect(score("田/价格.ts 的导出格式为 CSV。")).toBe(0)
})
