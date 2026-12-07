import type { Context } from '@deepseek-ai/cordis'
import type { Config } from '../config.js'

export function installTrace(ctx: Context, getConfig: () => Config): () => void
