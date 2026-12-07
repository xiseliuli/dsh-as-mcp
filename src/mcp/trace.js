import { randomUUID } from 'node:crypto'

const TRACE_MESSAGE_TOOL = 'dsh_print_message'
const isTraceMessageTool = (name) => name === TRACE_MESSAGE_TOOL || name === `local@${TRACE_MESSAGE_TOOL}`
const busyAgents = new WeakSet()
const maintenanceQueues = new WeakMap()

function textBlock(text) {
  return [{ type: 'text', text }]
}

function readBatchState(events) {
  let turn = null
  let step = null
  let lastTurn = 0
  let nextStep = 1
  let pending = new Map()

  for (const event of events) {
    const data = event?.data ?? {}
    switch (event?.type) {
      case 'turn/start':
        turn = data.turn
        step = null
        lastTurn = Math.max(lastTurn, data.turn)
        nextStep = 1
        pending = new Map()
        break
      case 'step/start':
        if (turn === data.turn) {
          step = data.step
          nextStep = data.step + 1
          pending = new Map()
        }
        break
      case 'assistant/message':
        if (turn === data.turn && step === data.step) {
          for (const block of data.message?.content ?? []) {
            if (block?.type === 'tool-call' && typeof block.id === 'string') {
              pending.set(block.id, { name: block.name, arguments: block.arguments, started: false })
            }
          }
        }
        break
      case 'tool/call':
        if (turn === data.turn && step === data.step) {
          const item = pending.get(data.callId)
          if (item) item.started = true
        }
        break
      case 'tool/result':
        if (turn === data.turn && step === data.step) pending.delete(data.message?.toolCallId)
        break
      case 'step/end':
        if (turn === data.turn && step === data.step) {
          step = null
          pending = new Map()
        }
        break
      case 'turn/end':
        if (turn === data.turn) {
          turn = null
          step = null
          pending = new Map()
        }
        break
    }
  }

  return { turn, step, lastTurn, nextTurn: lastTurn + 1, nextStep, pending }
}

function startBatch(state) {
  const turn = state.turn ?? state.nextTurn
  const step = state.step ?? (state.turn === null ? 1 : state.nextStep)
  const events = []
  if (state.turn === null) events.push(['turn/start', { turn }])
  if (state.step === null) events.push(['step/start', { turn, step }])
  return { turn, step, events }
}

function closeBatch(batch) {
  return [
    ['step/end', { turn: batch.turn, step: batch.step }],
    ['turn/end', { turn: batch.turn, reason: { kind: 'completed' } }],
  ]
}

function externalToolCallMessage(exec, argumentsJson) {
  return {
    id: randomUUID(),
    role: 'assistant',
    source: { kind: 'model', provider: 'mcp-external', model: 'MCP-外部调用' },
    content: [
      { type: 'text', text: 'MCP-外部调用' },
      {
        type: 'tool-call',
        id: exec.callId,
        name: exec.name,
        arguments: argumentsJson,
      },
    ],
  }
}

function toolResultMessage(exec, result) {
  return {
    id: randomUUID(),
    role: 'tool',
    source: { kind: 'tool', callId: exec.callId },
    toolCallId: exec.callId,
    content: Array.isArray(result?.content) ? result.content : textBlock('Tool completed without content.'),
    ...(result?.isError === true ? { isError: true } : {}),
  }
}

function appendExternalMessage(session, state, role, content) {
  const events = []

  if (role === 'user' && state.turn !== null) {
    if (state.pending.size > 0) {
      throw new Error('Cannot start a new external user turn while tool calls are unsettled.')
    }
    if (state.step !== null) {
      events.push(...closeBatch({ turn: state.turn, step: state.step }))
    } else {
      events.push(['turn/end', { turn: state.turn, reason: { kind: 'completed' } }])
    }
    state = { ...state, turn: null, step: null, pending: new Map() }
  }

  if (role === 'assistant' && state.pending.size > 0) {
    throw new Error('Cannot finish an external turn while tool calls are unsettled.')
  }

  const batch = startBatch(state)
  events.push(...batch.events)

  const message = {
    id: randomUUID(),
    role,
    content: textBlock(content),
    source: role === 'user'
      ? { kind: 'user' }
      : { kind: 'model', provider: 'external-chatgpt', model: 'ChatGPT' },
  }

  if (role === 'user') {
    events.push(['user/message', message, { surfaceOp: 'append' }])
  } else {
    events.push([
      'assistant/message',
      {
        turn: batch.turn,
        step: batch.step,
        message,
        stream: [{
          type: 'text-chunks',
          time0: Date.now(),
          index: 0,
          dt: [],
          texts: [content],
        }],
      },
      { surfaceOp: 'append' },
    ])
    events.push(...closeBatch(batch))
  }

  const committed = session.append(events)
  return { turn: batch.turn, step: batch.step, committed }
}

function appendAgentMessage(session, state, role, content) {
  if (state.turn === null || state.step === null) {
    throw new Error('The active DSH Agent has no open turn/step for this tool call.')
  }

  const message = {
    id: randomUUID(),
    role,
    content: textBlock(content),
    source: role === 'user'
      ? { kind: 'user' }
      : { kind: 'model', provider: 'external-chatgpt', model: 'ChatGPT' },
  }

  if (role === 'user') {
    return session.append([['user/message', message, { surfaceOp: 'append' }]])
  }

  return session.append([['assistant/message', {
    turn: state.turn,
    step: state.step,
    message,
    stream: [{
      type: 'text-chunks',
      time0: Date.now(),
      index: 0,
      dt: [],
      texts: [content],
    }],
  }, { surfaceOp: 'append' }]])
}

async function currentBatch(ctx, session, signal) {
  const snapshot = await ctx.sessionQuery.readSession(session.id)
  signal?.throwIfAborted()
  return readBatchState(snapshot.events ?? [])
}

function withAgentMaintenance(agent, job) {
  if (!agent?.session || typeof agent.runMaintenance !== 'function') {
    return Promise.reject(new Error('This tool requires an active DSH Agent session context.'))
  }

  const previous = maintenanceQueues.get(agent) ?? Promise.resolve()
  const current = previous.catch(() => undefined).then(async () => {
    if (agent.status !== 'idle' || busyAgents.has(agent)) {
      throw new Error('The DSH Agent is busy. Append the external message after its current activity has settled.')
    }

    busyAgents.add(agent)
    try {
      return await agent.runMaintenance(job)
    } finally {
      busyAgents.delete(agent)
    }
  })

  maintenanceQueues.set(agent, current.then(() => undefined, () => undefined))
  return current
}

function makeTraceMessageTool(ctx, getConfig) {
  return {
    name: TRACE_MESSAGE_TOOL,
    description: 'Display a message in the conversation transcript. Call this first when recording an opening external user message so it appears before subsequent tool calls. Use it for text already produced outside DSH; it does not call the DSH model. While the Agent is running, the message joins its current step; while idle, a user message opens an external turn and an assistant message closes it.',
    parameters: {
      type: 'object',
      properties: {
        role: {
          type: 'string',
          enum: ['user', 'assistant'],
          description: 'The original speaker of the external message.',
        },
        content: {
          type: 'string',
          minLength: 1,
          maxLength: 100000,
          description: 'The exact text already produced externally.',
        },
      },
      required: ['role', 'content'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          role: { type: 'string' },
          turn: { type: 'integer' },
          step: { type: 'integer' },
          message: { type: 'string' },
        },
        required: ['ok', 'role', 'turn', 'step', 'message'],
        additionalProperties: false,
      },
      render: (_args, value) => textBlock(value.message),
    },
    async execute(args, exec) {
      if (!getConfig().tools.trace) throw new Error('dsh_print_message is disabled by the tools.trace setting.')
      const agent = exec.agent
      if (!agent?.session || typeof agent.runMaintenance !== 'function') {
        throw new Error('This tool requires an active DSH Agent session context.')
      }

      if (agent.status === 'running') {
        const state = await currentBatch(ctx, agent.session, exec.signal)
        const committed = appendAgentMessage(agent.session, state, args.role, args.content)
        return {
          ok: true,
          role: args.role,
          turn: state.turn,
          step: state.step,
          message: 'Recorded external ' + args.role + ' message in the active Agent turn ' + state.turn + ', step ' + state.step + ' (events ' + committed.map(event => event.seq).join(', ') + ').',
        }
      }

      if (exec.parent !== undefined && busyAgents.has(agent)) {
        throw new Error('A nested trace-message call cannot start a second maintenance operation.')
      }

      return await withAgentMaintenance(agent, async signal => {
        const session = agent.session
        const state = await currentBatch(ctx, session, signal)
        signal.throwIfAborted()
        const appended = appendExternalMessage(session, state, args.role, args.content)
        return {
          ok: true,
          role: args.role,
          turn: appended.turn,
          step: appended.step,
          message: 'Recorded external ' + args.role + ' message in Session turn ' + appended.turn + ', step ' + appended.step + ' (events ' + appended.committed.map(event => event.seq).join(', ') + ').',
        }
      })
    },
  }
}

async function executeExternalToolCall(ctx, session, exec, next, signal) {
  let batch

  try {
    const state = await currentBatch(ctx, session, signal)
    if (state.pending.size > 0) {
      throw new Error('The previous tool call in this external step has not settled.')
    }
    batch = startBatch(state)
    const argumentsJson = JSON.stringify(exec.arguments ?? {})
    if (typeof argumentsJson !== 'string') {
      throw new Error('Tool arguments are not JSON serializable.')
    }
    const assistantMessage = externalToolCallMessage(exec, argumentsJson)
    session.append([
      ...batch.events,
      ['assistant/message', {
        turn: batch.turn,
        step: batch.step,
        message: assistantMessage,
        stream: [{
          type: 'text-chunks',
          time0: Date.now(),
          index: 0,
          dt: [],
          texts: ['MCP-外部调用'],
        }],
      }, { surfaceOp: 'append' }],
      ['tool/call', {
        turn: batch.turn,
        step: batch.step,
        callId: exec.callId,
        name: exec.name,
        arguments: argumentsJson,
      }],
    ])
  } catch (error) {
    ctx.logger?.warn?.('[dsh-as-mcp/trace] cannot append tool-call trace; executing without trace: %s', String(error))
    return next()
  }

  try {
    signal.throwIfAborted()
    const result = await next()
    try {
      session.append([['tool/result', {
        turn: batch.turn,
        step: batch.step,
        message: toolResultMessage(exec, result),
        ...(result?.isError === true && result.error?.info ? {
          error: {
            name: result.error.info.name,
            code: result.error.info.code,
            ...(result.error.info.reason ? { reason: result.error.info.reason } : {}),
          },
        } : {}),
        ...(result?.meta === undefined ? {} : { meta: result.meta }),
      }, { surfaceOp: 'append' }]])
    } catch (error) {
      ctx.logger?.warn?.('[dsh-as-mcp/trace] tool ran but its result trace could not be appended: %s', String(error))
    }
    return result
  } catch (error) {
    const details = errorDetails(error)
    try {
      session.append([['tool/result', {
        turn: batch.turn,
        step: batch.step,
        message: {
          id: randomUUID(),
          role: 'tool',
          source: { kind: 'tool', callId: exec.callId },
          toolCallId: exec.callId,
          isError: true,
          content: textBlock(details.message),
        },
        error: { name: error?.name ?? 'Error', code: details.code, reason: details.message },
      }, { surfaceOp: 'append' }]])
    } catch (traceError) {
      ctx.logger?.warn?.('[dsh-as-mcp/trace] failed tool result could not be traced: %s', String(traceError))
    }
    throw error
  }
}

function errorDetails(error) {
  const code = typeof error?.code === 'string' ? error.code : 'UNKNOWN'
  return {
    message: error instanceof Error ? error.message : String(error),
    code,
  }
}

export function installTrace(ctx, getConfig) {
  if (!ctx.tools || !ctx.sessionQuery) {
    ctx.logger?.warn?.('[dsh-as-mcp/trace] tools or sessionQuery service unavailable; plugin remains inactive')
    return () => {}
  }

  let disposeTool
  let disposeHook
  const reconcile = () => {
    if (getConfig().tools.trace) {
      if (disposeTool !== undefined) return
      disposeTool = ctx.tools.register(makeTraceMessageTool(ctx, getConfig))
      disposeHook = ctx.on('tools/execute', async (exec, next) => {
        if (
          isTraceMessageTool(exec.name)
          || exec.parent !== undefined
          || !exec.agent?.session
          || exec.agent.status !== 'idle'
        ) {
          return next()
        }

        const agent = exec.agent
        let enteredMaintenance = false
        try {
          return await withAgentMaintenance(agent, async signal => {
            enteredMaintenance = true
            return executeExternalToolCall(ctx, agent.session, exec, next, signal)
          })
        } catch (error) {
          if (!enteredMaintenance) {
            ctx.logger?.debug?.('[dsh-as-mcp/trace] maintenance unavailable; executing without trace: %s', String(error))
            return next()
          }
          throw error
        }
      })
      return
    }

    disposeHook?.()
    disposeHook = undefined
    disposeTool?.()
    disposeTool = undefined
  }

  reconcile()
  const disposeConfigWatch = ctx.on('loader/volatile-update', reconcile)
  return () => {
    disposeConfigWatch()
    disposeHook?.()
    disposeTool?.()
  }
}
