import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'

import { DshDriver } from '../src/dsh/driver.js'
import { testConfig } from './harness.js'

const contexts: Context[] = []
const available = [
  { name: 'allowed-skill', description: 'Visible skill', content: 'allowed body' },
  { name: 'blocked-skill', description: 'Blocked skill', content: 'blocked body' },
]

function driverWith(policy: { default?: 'allow' | 'deny'; deny?: string[] } = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  let getCalls = 0
  ctx.provide('skills', {
    snapshot: async () => ({ skills: available, complete: true }),
    list: async () => available,
    get: async (name: string) => {
      getCalls += 1
      return available.find((skill) => skill.name === name)
    },
  })
  const base = testConfig()
  const config = {
    ...base,
    skills: {
      default: policy.default ?? 'allow',
      deny: policy.deny ?? [],
    },
  }
  return { driver: new DshDriver(ctx, () => config), getCalls: () => getCalls }
}

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

describe('Skill allow/deny policy', () => {
  it('uses the blacklist when the default is allow', async () => {
    const { driver } = driverWith({ deny: ['blocked-skill'] })
    const result = await driver.listSkills()
    expect(result.complete).toBe(true)
    expect(result.skills.map((skill) => skill.name)).toEqual(['allowed-skill'])
  })

  it('actively blocks reads for blacklisted skills before accessing the registry', async () => {
    const { driver, getCalls } = driverWith({ deny: ['blocked-skill'] })
    await expect(driver.readSkill({ name: 'blocked-skill' })).rejects.toThrow(/blocked by this endpoint/)
    expect(getCalls()).toBe(0)
  })

  it('shows blocked skills in the administrative catalog so they can be unblocked', async () => {
    const { driver } = driverWith({ deny: ['blocked-skill'] })
    const catalog = await driver.listSkillCatalog()
    expect(catalog.skills.map((skill) => skill.name)).toEqual(['allowed-skill', 'blocked-skill'])
  })

  it('supports default deny independently from the blacklist', async () => {
    const { driver, getCalls } = driverWith({ default: 'deny' })
    const result = await driver.listSkills()
    expect(result.skills).toEqual([])
    await expect(driver.readSkill({ name: 'allowed-skill' })).rejects.toThrow(/blocked by this endpoint/)
    expect(getCalls()).toBe(0)
  })
})
