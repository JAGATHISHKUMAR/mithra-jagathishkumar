// Industry-specific steps: every module has its own activities, each builds a valid workflow, and nothing names a
// module that does not exist.
import assert from 'node:assert/strict'
import test from 'node:test'

const { INDUSTRY_RECIPES, RECIPES, activityProblems, activityToWorkflow, findRecipe, recipesFor } = await import('../src/modules/studio/workflowSteps.ts')
const { TEMPLATES } = await import('../server/platform/templates.ts')
const { WorkflowDef } = await import('../shared/metadata.ts')

test('Every industry module has its own steps, and each one builds a valid workflow', () => {
  const ids = TEMPLATES.map((t) => t.id)
  assert.deepEqual(Object.keys(INDUSTRY_RECIPES).sort(), [...ids].sort(), 'every module has recipes, and none is for a missing module')
  const seen = new Set(RECIPES.map((r) => r.id))
  for (const [industry, set] of Object.entries(INDUSTRY_RECIPES)) {
    assert.ok(set.recipes.length >= 2 && set.examples.length >= 3, `${industry} has steps and examples`)
    for (const r of set.recipes) {
      assert.ok(!seen.has(r.id), `${r.id} is unique`)
      seen.add(r.id)
      assert.deepEqual(activityProblems(r.activity), [], r.id)
      const wf = activityToWorkflow(structuredClone(r.activity), { object: 'c__x', api_name: 'c__x_flow', label: 'X', state_field: 'c__stage' })
      const parsed = WorkflowDef.safeParse(wf)
      assert.ok(parsed.success, `${r.id}: ${parsed.error?.message}`)
      assert.equal(findRecipe(r.id), r)
    }
  }
})

test('An account is offered its own industry first, and the general steps after', () => {
  const bank = recipesFor('bfsi-field-collection')
  assert.equal(bank.industry.label, 'Microfinance and banking')
  assert.ok(bank.industry.recipes.some((r) => r.label === 'Collection visit'))
  assert.equal(bank.general, RECIPES)
  const none = recipesFor(null)
  assert.equal(none.industry, null)
  assert.ok(none.examples.length > 0)
  assert.equal(recipesFor('unknown-module').industry, null)
})
