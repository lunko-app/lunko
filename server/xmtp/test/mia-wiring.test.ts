// Mia's retention lives in retention.ts (keepRetention, RETENTION_CLIENT_OPTIONS); mia.ts only has
// to call it. mia.ts cannot be loaded in a test (it connects at once), so this reads its syntax
// tree and checks the four places the retention hangs on: the client options, the call at start,
// the first line of handle(), and the stream loop that feeds handle(); and that a failed answer is
// logged by its kind only.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import ts from 'typescript'

import { RETENTION_CLIENT_OPTIONS } from '../retention.ts'

const path = join(import.meta.dirname, '..', 'mia.ts')
const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
/** A node's source text on one line, without a closing semicolon. */
const text = (node: ts.Node) => node.getText(source).replace(/\s+/g, ' ').replace(/;$/, '')

function every<T extends ts.Node>(is: (node: ts.Node) => node is T): T[] {
  const found: T[] = []
  const visit = (node: ts.Node) => {
    if (is(node)) found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const callsOf = (name: string) => every(ts.isCallExpression).filter((call) => text(call.expression) === name)
/** The top-level statement that holds `node`: top-level statements run once, at start, in order. */
const topLevel = (node: ts.Node) =>
  source.statements.find((statement) => statement.pos <= node.pos && node.end <= statement.end)
/** Names of an object literal's own keys. */
const keys = (object: ts.ObjectLiteralExpression) =>
  object.properties.flatMap((property) =>
    ts.isSpreadAssignment(property) || !property.name
      ? []
      : [property.name.getText(source).replace(/^['"`]|['"`]$/g, '')],
  )

describe("Mia's retention is wired in mia.ts", () => {
  it('takes keepRetention and the client options from retention.ts, and defines neither itself', () => {
    const imported = source.statements
      .filter(ts.isImportDeclaration)
      .filter((declaration) => text(declaration.moduleSpecifier) === "'./retention.ts'")
      .flatMap((declaration) => {
        const bindings = declaration.importClause?.namedBindings
        return bindings && ts.isNamedImports(bindings) ? bindings.elements.map((element) => element.name.text) : []
      })
    assert.ok(imported.includes('keepRetention') && imported.includes('RETENTION_CLIENT_OPTIONS'))
    const declared = [
      ...every(ts.isVariableDeclaration).map((declaration) => declaration.name.getText(source)),
      ...every(ts.isFunctionDeclaration).map((declaration) => declaration.name?.text ?? ''),
    ]
    assert.ok(!declared.includes('keepRetention') && !declared.includes('RETENTION_CLIENT_OPTIONS'))
  })

  it('makes her one client with the retention options and nothing that overrides them', () => {
    assert.equal(RETENTION_CLIENT_OPTIONS.deviceSync, false)
    const created = callsOf('Client.create')
    assert.equal(created.length, 1, 'one client')
    const options = created[0]?.arguments[1]
    assert.ok(options && ts.isObjectLiteralExpression(options), 'its options are written out where it is made')
    const spreads = options.properties.filter(ts.isSpreadAssignment).map((spread) => text(spread.expression))
    assert.deepEqual(spreads, ['RETENTION_CLIENT_OPTIONS'])
    assert.ok(!keys(options).includes('deviceSync'), 'no deviceSync of its own')
  })

  it('starts the retention once, at start, over her client, before the stream', () => {
    const kept = callsOf('keepRetention')
    assert.equal(kept.length, 1)
    const call = kept[0]
    assert.ok(call)
    const statement = topLevel(call)
    assert.ok(statement && ts.isVariableStatement(statement), 'a top-level statement')
    const declaration = statement.declarationList.declarations[0]
    assert.equal(declaration?.name.getText(source), 'retention')
    assert.equal(declaration?.initializer, call, 'the call itself, not a function that might never run')
    const options = call.arguments[0]
    assert.ok(options && ts.isObjectLiteralExpression(options))
    const store = options.properties.find(
      (property) => ts.isPropertyAssignment(property) && text(property.name) === 'store',
    )
    assert.ok(store && ts.isPropertyAssignment(store) && text(store.initializer) === 'client', 'store: client')
    const stream = callsOf('client.conversations.streamAllMessages')[0]
    assert.ok(stream)
    const streamStatement = topLevel(stream)
    assert.ok(streamStatement && statement.end <= streamStatement.pos, 'before the stream starts')
  })

  it('handle() drops reactions and read receipts before anything else', () => {
    const handle = source.statements.find(
      (statement): statement is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(statement) && statement.name?.text === 'handle',
    )
    assert.ok(handle?.body)
    const parameter = handle.parameters[0]?.name.getText(source)
    const first = handle.body.statements[0]
    assert.ok(first && ts.isIfStatement(first), 'an if first')
    assert.equal(text(first.expression), `await retention.dropIfUnused(${parameter})`)
    const then = first.thenStatement
    const returns =
      ts.isReturnStatement(then) ||
      (ts.isBlock(then) &&
        then.statements.length === 1 &&
        then.statements[0] !== undefined &&
        ts.isReturnStatement(then.statements[0]))
    assert.ok(returns && !first.elseStatement, 'and returns')
  })

  it('every message of the stream goes through handle(), by readMessages from stream.ts', () => {
    const imported = source.statements
      .filter(ts.isImportDeclaration)
      .filter((declaration) => text(declaration.moduleSpecifier) === "'./stream.ts'")
      .flatMap((declaration) => {
        const bindings = declaration.importClause?.namedBindings
        return bindings && ts.isNamedImports(bindings) ? bindings.elements.map((element) => element.name.text) : []
      })
    assert.ok(imported.includes('readMessages'))
    assert.equal(
      every(ts.isForOfStatement).filter((loop) => loop.awaitModifier).length,
      0,
      'no loop of her own over a stream',
    )
    const options = readOptions()
    const open = property(options, 'open')
    assert.ok(open && ts.isArrowFunction(open) && open.parameters.length === 0)
    assert.ok(text(open.body).startsWith('client.conversations.streamAllMessages('), 'open() opens her stream')
    assert.equal(callsOf('client.conversations.streamAllMessages').length, 1, 'and nothing else does')
    assert.equal(text(property(options, 'handle') as ts.Node), 'handle')
    assert.equal(text(property(options, 'signal') as ts.Node), 'abort.signal')
    assert.equal(text(property(options, 'heldElsewhere') as ts.Node), 'readerHeldElsewhere')
  })

  it('stops with the exit code readMessages gives: non-zero when the stream failed or ended', () => {
    const read = callsOf('readMessages')[0]
    assert.ok(read && ts.isAwaitExpression(read.parent) && ts.isBinaryExpression(read.parent.parent))
    assert.equal(text(read.parent.parent.left), 'exitCode')
    // Through exitAfterWatch, which settles the Edge watch's round first («Mia's exits wait for the Edge watch»).
    const exits = callsOf('exitAfterWatch').map(text)
    assert.ok(exits.includes('exitAfterWatch(exitCode)'), exits.join(', '))
  })
})

/** The options object mia.ts hands readMessages. */
function readOptions(): ts.ObjectLiteralExpression {
  const calls = callsOf('readMessages')
  assert.equal(calls.length, 1, 'one call of readMessages')
  const options = calls[0]?.arguments[0]
  assert.ok(options && ts.isObjectLiteralExpression(options))
  return options
}

/** The value of `name` in an object literal: a property's initializer, or a shorthand's name. */
function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  for (const item of object.properties) {
    if (ts.isPropertyAssignment(item) && text(item.name) === name) return item.initializer
    if (ts.isShorthandPropertyAssignment(item) && item.name.text === name) return item.name
  }
  return undefined
}

describe("Mia's hosted settings are checked in mia.ts", () => {
  it('stops with exit code 1 before any key, folder or file is made, when hosted settings are wrong', () => {
    const checked = callsOf('hostedSettingsProblems')
    assert.equal(checked.length, 1)
    const call = checked[0]
    assert.ok(call)
    const at = topLevel(call)
    assert.ok(at)
    const first = (name: string) => {
      const found = callsOf(name)[0]
      assert.ok(found, name)
      return topLevel(found)
    }
    for (const name of ['mkdirSync', 'writeFileSync', 'Client.generateKeys', 'generateKeyPairSync', 'Client.create']) {
      const later = first(name)
      assert.ok(later && at.end <= later.pos, `checked before ${name}`)
    }
    const declared = ts.isVariableStatement(at) ? at.declarationList.declarations[0] : undefined
    assert.equal(declared?.name.getText(source), 'hostedProblems')
    const next = source.statements[source.statements.indexOf(at) + 1]
    assert.ok(next && ts.isIfStatement(next), 'an if right after')
    assert.equal(text(next.expression), 'hostedProblems.length > 0')
    assert.ok(text(next.thenStatement).includes('process.exit(1)'), 'that stops her')
  })
})

describe("Mia's log of a failed answer", () => {
  it('names the failure by its kind only, with failureName from retention.ts: its message could quote a person', () => {
    const failed = callsOf('log').filter(
      (call) => call.arguments[1] !== undefined && text(call.arguments[1]) === "'answer failed'",
    )
    assert.equal(failed.length, 1)
    const detail = failed[0]?.arguments[2]
    assert.ok(detail)
    assert.equal(text(detail), 'failureName(error)')
    const imported = source.statements
      .filter(ts.isImportDeclaration)
      .filter((declaration) => text(declaration.moduleSpecifier) === "'./retention.ts'")
      .flatMap((declaration) => {
        const bindings = declaration.importClause?.namedBindings
        return bindings && ts.isNamedImports(bindings) ? bindings.elements.map((element) => element.name.text) : []
      })
    assert.ok(imported.includes('failureName'))
  })
})

describe("Mia's script is wired in mia.ts", () => {
  it('sends no text of her own: every message is a line of script.ts or a link', () => {
    const sent = callsOf('conversation.sendText')
    assert.ok(sent.length >= 10)
    for (const call of sent) {
      const argument = call.arguments[0]
      assert.ok(argument, text(call))
      assert.match(
        text(argument),
        /^(?:(?:said|lines)(?:\.[a-zA-Z]+|\[.+\])(?:\(.+\))?|ASSET_LINK|REQUEST_LINK|requestLink\(request, walletKey\))$/,
        text(call),
      )
    }
  })

  it('greets never in the reader’s language: the app’s greeting names it, else the conversation keeps hers, else English', () => {
    const chosen = every(ts.isVariableDeclaration).filter((declaration) => declaration.name.getText(source) === 'lines')
    assert.equal(chosen.length, 1)
    assert.equal(text(chosen[0]?.initializer as ts.Node), "SCRIPTS[writesFor(helloReader(text)) ?? spoken ?? 'en']")
    const kept = every(ts.isVariableDeclaration).filter((declaration) => declaration.name.getText(source) === 'said')
    assert.equal(kept.length, 1)
    assert.equal(text(kept[0]?.initializer as ts.Node), "SCRIPTS[spoken ?? 'en']")
    const spoken = every(ts.isVariableDeclaration).filter(
      (declaration) => declaration.name.getText(source) === 'spoken',
    )
    assert.equal(spoken.length, 1)
    assert.equal(text(spoken[0]?.initializer as ts.Node), 'await spokenIn(conversation)')
  })
})

describe("Mia's money is wired in mia.ts", () => {
  it('asks for money only through chooseMoney: her one request takes its amount, network and currency from the ask', () => {
    const chosen = every(ts.isVariableDeclaration).filter(
      (declaration) => declaration.initializer && text(declaration.initializer).startsWith('await chooseMoney('),
    )
    assert.equal(chosen.length, 1)
    const binding = chosen[0]?.name
    assert.ok(binding && ts.isObjectBindingPattern(binding))
    assert.ok(binding.elements.some((element) => element.name.getText(source) === 'ask'))
    const made = callsOf('newRequest')
    assert.equal(made.length, 1, 'one place makes a request')
    const fields = made[0]?.arguments[0]
    assert.ok(fields && ts.isObjectLiteralExpression(fields))
    const value = (name: string) => {
      const property = fields.properties.find((item) => ts.isPropertyAssignment(item) && text(item.name) === name)
      return property && ts.isPropertyAssignment(property) ? text(property.initializer) : undefined
    }
    assert.equal(value('amount'), 'ask.amount')
    assert.equal(value('cluster'), 'ask.cluster')
    assert.equal(value('currency'), 'ask.currency')
  })

  it('hands only real money to the refunder', () => {
    const refunds = callsOf('refunder.refund')
    assert.equal(refunds.length, 1)
    const call = refunds[0]
    assert.ok(call)
    let block: ts.Node = call
    while (!ts.isBlock(block.parent)) block = block.parent
    const statements = (block.parent as ts.Block).statements
    const at = statements.findIndex((statement) => statement === block)
    const guards = statements
      .slice(0, at)
      .filter((statement): statement is ts.IfStatement => ts.isIfStatement(statement))
      .filter((statement) => text(statement.expression).includes("request.cluster !== 'mainnet-beta'"))
    assert.equal(guards.length, 1, 'a practice payment returns before the refund')
    assert.ok(guards[0] && ts.isReturnStatement(guards[0].thenStatement))
  })

  it('starts the health check before her client, and says she streams only once the stream is there', () => {
    const served = callsOf('serveHealth')[0]
    const created = callsOf('Client.create')[0]
    assert.ok(served && created)
    const servedAt = topLevel(served)
    const createdAt = topLevel(created)
    assert.ok(servedAt && createdAt && servedAt.end <= createdAt.pos, 'serveHealth first')
    // readMessages says true only once open() has given it the stream (test/stream.test.ts).
    const told = property(readOptions(), 'streaming')
    assert.ok(told && ts.isArrowFunction(told) && told.parameters.length === 1)
    const name = told.parameters[0]?.name.getText(source)
    const body = ts.isBlock(told.body) && told.body.statements.length === 1 ? told.body.statements[0] : told.body
    assert.ok(body)
    assert.equal(text(body), `streaming = ${name}`)
    const set = every(ts.isBinaryExpression).filter(
      (node) => node.operatorToken.kind === ts.SyntaxKind.EqualsToken && text(node.left) === 'streaming',
    )
    assert.deepEqual(set.map(text).sort(), ['streaming = false', `streaming = ${name}`].sort(), 'nowhere else true')
  })
})

describe("Mia's exits wait for the Edge watch", () => {
  it('settles the round under way before she stops, so every start adds a round (edge-watch.ts)', () => {
    const helper = every(ts.isFunctionDeclaration).find((declaration) => declaration.name?.text === 'exitAfterWatch')
    assert.ok(helper?.body, 'exitAfterWatch is a function of mia.ts')
    const body = helper.body.statements.map(text)
    assert.deepEqual(body, ['await watch?.settle()', 'process.exit(code)'], 'settle first, then exit')
  })

  it('stops through it when her messaging cannot start, and when the stream ends with an error', () => {
    const created = callsOf('Client.create')[0]
    assert.ok(created)
    const caught = created.parent.parent
    assert.ok(
      ts.isCallExpression(caught) &&
        ts.isPropertyAccessExpression(caught.expression) &&
        caught.expression.name.text === 'catch',
      'Client.create(...).catch(...)',
    )
    const handler = caught.arguments[0]
    assert.ok(handler && text(handler).includes('return exitAfterWatch(1)'))
    assert.ok(text(handler).includes('failureName(error)'), 'named by its kind only')
    const exits = callsOf('process.exit').map(text)
    assert.deepEqual(exits.sort(), ['process.exit(1)', 'process.exit(code)'], 'no process.exit but the settings check')
    assert.equal(
      callsOf('exitAfterWatch').map(text).sort().join(' · '),
      'exitAfterWatch(1) · exitAfterWatch(1) · exitAfterWatch(1) · exitAfterWatch(exitCode)',
    )
  })

  it('lets no error end her past the watch once it runs: no top-level throw, and each top-level await caught', () => {
    const insideFunction = (node: ts.Node) => {
      for (let parent = node.parent; parent; parent = parent.parent) if (ts.isFunctionLike(parent)) return true
      return false
    }
    const watchStarts = source.statements.findIndex((statement) => text(statement).includes('startEdgeWatch('))
    assert.ok(watchStarts >= 0, 'the watch starts at the top level')
    const afterWatch = (node: ts.Node) => {
      const statement = topLevel(node)
      return statement !== undefined && source.statements.indexOf(statement) > watchStarts
    }
    const topThrows = every(ts.isThrowStatement).filter((node) => !insideFunction(node) && afterWatch(node))
    assert.deepEqual(topThrows.map(text), [], 'a throw at the top level would end her without the round')
    // What a top-level await waits for: caught into the watch, the watch's own way out, or a promise
    // that never rejects (readMessages answers an exit code; allSettled and a timer settle).
    const safe = (expression: ts.Expression): boolean => {
      if (ts.isParenthesizedExpression(expression)) return safe(expression.expression)
      if (ts.isConditionalExpression(expression)) return safe(expression.whenTrue) && safe(expression.whenFalse)
      if (!ts.isCallExpression(expression)) return false
      const callee = expression.expression
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'catch') return true
      return ['exitAfterWatch', 'readMessages', 'Promise.race'].includes(text(callee))
    }
    const awaits = every(ts.isAwaitExpression).filter((node) => !insideFunction(node) && afterWatch(node))
    assert.ok(awaits.length >= 6, `${awaits.length} top-level awaits`)
    for (const awaited of awaits) assert.ok(safe(awaited.expression), text(awaited))
  })
})
