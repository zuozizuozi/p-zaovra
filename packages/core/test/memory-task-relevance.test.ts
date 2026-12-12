import { expect, test } from "bun:test"
import { rankTask } from "../src/memory/task-relevance"

test("quoted paths retain spaces, punctuation and drive identity across matching path tails", () => {
  const score = rankTask('Check "modules/West console/rules file.test.ts" for the retry policy.')
  expect(score("Use a retry policy of three in “modules/West console/rules file.test.ts”")).toBeGreaterThan(0)
  expect(score("Run 'C:\\dev\\modules\\West console\\rules file.test.ts' for the retry policy.")).toBeGreaterThan(0)
  expect(score('Retry policy for "modules/East console/rules file.test.ts" is four.')).toBe(0)
  expect(score("Retry policy for 'modules/West console/other file.test.ts' is six.")).toBe(0)
  const rooted = rankTask('Check "C:\\Build work\\apps (prod)\\task.js" for the export limit.')
  expect(rooted('Export limit for "D:\\Build work\\apps (prod)\\task.js"')).toBe(0)
  expect(rooted('Export limit for "C:\\Build work\\apps (dev)\\task.js"')).toBe(0)
  expect(rooted("Export limit for 'apps (prod)/task.js'")).toBeGreaterThan(0)
  const drives = rankTask("Read C:\\repo\\apps\\task.js to check the export limit.")
  expect(drives("D:\\repo\\apps\\task.js export limit")).toBe(0)
  expect(drives("apps/task.js export limit")).toBeGreaterThan(0)
})

test("quoted commands and multiple adjacent files stay searchable without widening to same-tail siblings", () => {
  const score = rankTask("核对「产品 东区/导出 记录.ts」和“工具 管理/验证 价格.ts”的导出格式。")
  expect(score("「产品 东区/导出 记录.ts」的导出格式是 CSV。")).toBeGreaterThan(0)
  expect(score("“工具 管理/验证 价格.ts”的导出格式是 CSV。")).toBeGreaterThan(0)
  expect(score("「产品 西区/导出 记录.ts」的导出格式是 TSV。")).toBe(0)
  expect(score("“工具 管理/校验 价格.ts”的导出格式是 XML。")).toBe(0)
  const command = rankTask('Check the retry policy via `node --test "packages/Buyer UI/x.test.ts"`')
  expect(command('Retry policy for "packages/Buyer UI/x.test.ts" is 7.')).toBeGreaterThan(0)
  expect(command('Retry policy for "packages/Seller UI/x.test.ts" is 5.')).toBe(0)
  const legacy = rankTask("Run `node --test packages/a.test.ts` and verify the retry policy.")
  expect(legacy("Retry policy for packages/a.test.ts is 7.")).toBeGreaterThan(0)
  expect(legacy("Retry policy for packages/b.test.ts is 5.")).toBe(0)
  const script = rankTask("Run `node jobs/import.js` and check the retry policy.")
  expect(script("Retry policy for jobs/import.js is 7.")).toBeGreaterThan(0)
  expect(script("Retry policy for legacy/import.js is 5.")).toBe(0)
})

test("dot-prefixed project files are distinct from similarly named visible files", () => {
  const hidden = rankTask("Verify the release branch rule in `.github/rules.json`.")
  expect(hidden("./.github/rules.json defines a release branch rule.")).toBeGreaterThan(0)
  expect(hidden("github/rules.json defines a release branch rule.")).toBe(0)
  const visible = rankTask("Verify the release branch rule in github/rules.json.")
  expect(visible(".github/rules.json defines the release branch rule.")).toBe(0)
  expect(visible("release branch rule for ./github/rules.json")).toBeGreaterThan(0)
})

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
