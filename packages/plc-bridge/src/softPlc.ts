import type { PlcTagBinding } from '@digitwin/des-core';
import type { PlcDriver, PlcValue } from './tagTable.js';

type TokenKind =
  | 'ident'
  | 'number'
  | 'bool'
  | 'assign'
  | 'semi'
  | 'comma'
  | 'lparen'
  | 'rparen'
  | 'op'
  | 'eof';

interface Token {
  kind: TokenKind;
  value: string;
  pos: number;
}

type ExprNode =
  | { type: 'literal'; value: PlcValue }
  | { type: 'var'; name: string }
  | { type: 'unary'; op: 'NOT' | '-'; operand: ExprNode }
  | { type: 'binary'; op: string; left: ExprNode; right: ExprNode }
  | { type: 'timer'; kind: 'TON' | 'TOF'; siteId: number; cond: ExprNode; presetMs: ExprNode };

interface StatementNode {
  target: string;
  expr: ExprNode;
}

interface TimerState {
  active: boolean;
  startMs: number | null;
  output: boolean;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Line comments // ...
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }

    // IEC ST block comments (* ... *)
    if (ch === '(' && source[i + 1] === '*') {
      const end = source.indexOf('*)', i + 2);
      if (end === -1) throw new SyntaxError(`Unterminated comment at position ${i}`);
      i = end + 2;
      continue;
    }

    if (ch === ':' && source[i + 1] === '=') {
      tokens.push({ kind: 'assign', value: ':=', pos: i });
      i += 2;
      continue;
    }

    if (ch === ';') {
      tokens.push({ kind: 'semi', value: ';', pos: i++ });
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma', value: ',', pos: i++ });
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen', value: '(', pos: i++ });
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', value: ')', pos: i++ });
      continue;
    }

    const twoChar = source.slice(i, i + 2);
    if (twoChar === '!=' || twoChar === '<>' || twoChar === '<=' || twoChar === '>=') {
      tokens.push({ kind: 'op', value: twoChar === '<>' ? '!=' : twoChar, pos: i });
      i += 2;
      continue;
    }

    if ('=<>+-*/'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch, pos: i++ });
      continue;
    }

    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < source.length && /[0-9.]/.test(source[i])) i++;
      const raw = source.slice(start, i);
      if (!/^\d+(\.\d+)?$/.test(raw)) {
        throw new SyntaxError(`Invalid numeric literal '${raw}' at position ${start}`);
      }
      tokens.push({ kind: 'number', value: raw, pos: start });
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < source.length && /[A-Za-z0-9_.]/.test(source[i])) i++;
      const word = source.slice(start, i);
      const upper = word.toUpperCase();
      if (upper === 'TRUE' || upper === 'FALSE') {
        tokens.push({ kind: 'bool', value: upper, pos: start });
      } else if (upper === 'AND' || upper === 'OR' || upper === 'NOT') {
        tokens.push({ kind: 'op', value: upper, pos: start });
      } else {
        tokens.push({ kind: 'ident', value: word, pos: start });
      }
      continue;
    }

    throw new SyntaxError(`Unexpected character '${ch}' at position ${i}`);
  }

  tokens.push({ kind: 'eof', value: '', pos: source.length });
  return tokens;
}

class Parser {
  private cursor = 0;
  private nextTimerSite = 0;

  constructor(private readonly tokens: Token[]) {}

  parseProgram(): StatementNode[] {
    const statements: StatementNode[] = [];
    while (this.peek().kind !== 'eof') {
      const targetTok = this.consume('ident', 'Expected target tag identifier');
      this.consume('assign', "Expected ':=' after target tag");
      const expr = this.parseOr();
      if (this.peek().kind === 'semi') {
        this.advance();
      } else if (this.peek().kind !== 'eof') {
        throw new SyntaxError(`Expected ';' after statement at position ${this.peek().pos}`);
      }
      statements.push({ target: targetTok.value, expr });
    }
    return statements;
  }

  private parseOr(): ExprNode {
    let left = this.parseAnd();
    while (this.matchOp('OR')) {
      left = { type: 'binary', op: 'OR', left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): ExprNode {
    let left = this.parseComparison();
    while (this.matchOp('AND')) {
      left = { type: 'binary', op: 'AND', left, right: this.parseComparison() };
    }
    return left;
  }

  private parseComparison(): ExprNode {
    let left = this.parseAdditive();
    while (this.peek().kind === 'op' && ['=', '!=', '<', '>', '<=', '>='].includes(this.peek().value)) {
      const op = this.advance().value;
      left = { type: 'binary', op, left, right: this.parseAdditive() };
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative();
    while (this.peek().kind === 'op' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.advance().value;
      left = { type: 'binary', op, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parseUnary();
    while (this.peek().kind === 'op' && (this.peek().value === '*' || this.peek().value === '/')) {
      const op = this.advance().value;
      left = { type: 'binary', op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): ExprNode {
    if (this.matchOp('NOT')) {
      return { type: 'unary', op: 'NOT', operand: this.parseUnary() };
    }
    if (this.matchOp('-')) {
      return { type: 'unary', op: '-', operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek();
    if (tok.kind === 'number') {
      this.advance();
      return { type: 'literal', value: Number(tok.value) };
    }
    if (tok.kind === 'bool') {
      this.advance();
      return { type: 'literal', value: tok.value === 'TRUE' };
    }
    if (tok.kind === 'lparen') {
      this.advance();
      const inner = this.parseOr();
      this.consume('rparen', "Expected ')'");
      return inner;
    }
    if (tok.kind === 'ident') {
      this.advance();
      const upper = tok.value.toUpperCase();
      if (this.peek().kind === 'lparen') {
        if (upper !== 'TON' && upper !== 'TOF') {
          throw new SyntaxError(`Unsupported function '${tok.value}' at position ${tok.pos}`);
        }
        this.advance();
        const cond = this.parseOr();
        this.consume('comma', `Expected ',' in ${upper}(cond, presetMs)`);
        const presetMs = this.parseOr();
        this.consume('rparen', `Expected ')' closing ${upper}`);
        return { type: 'timer', kind: upper, siteId: this.nextTimerSite++, cond, presetMs };
      }
      return { type: 'var', name: tok.value };
    }

    throw new SyntaxError(`Unexpected token '${tok.value || 'EOF'}' at position ${tok.pos}`);
  }

  private peek(): Token {
    return this.tokens[this.cursor];
  }

  private advance(): Token {
    return this.tokens[this.cursor++];
  }

  private matchOp(op: string): boolean {
    const tok = this.peek();
    if (tok.kind === 'op' && tok.value === op) {
      this.advance();
      return true;
    }
    return false;
  }

  private consume(kind: TokenKind, message: string): Token {
    const tok = this.peek();
    if (tok.kind !== kind) {
      throw new SyntaxError(`${message} at position ${tok.pos}`);
    }
    return this.advance();
  }
}

function toNumber(value: PlcValue): number {
  return typeof value === 'boolean' ? (value ? 1 : 0) : value;
}

export class SoftPlcDriver implements PlcDriver {
  readonly name = 'soft-plc';
  private connected = false;
  private statements: StatementNode[] = [];
  private readonly timers = new Map<number, TimerState>();
  private readonly memory = new Map<string, PlcValue>();

  constructor(
    programSource: string,
    private readonly clockFn: () => number = () => Date.now(),
  ) {
    this.setProgram(programSource);
  }

  setProgram(source: string): void {
    const tokens = tokenize(source);
    this.statements = new Parser(tokens).parseProgram();
    this.timers.clear();
  }

  async connect(): Promise<void> {
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.timers.clear();
    this.memory.clear();
  }

  isConnected(): boolean {
    return this.connected;
  }

  async exchange(
    inputs: Record<string, PlcValue>,
    _outputBindings: PlcTagBinding[],
  ): Promise<Record<string, PlcValue>> {
    if (!this.connected) {
      throw new Error('SoftPlcDriver is not connected');
    }

    const env = new Map<string, PlcValue>(this.memory);
    for (const [key, value] of Object.entries(inputs)) {
      env.set(key, value);
    }

    const nowMs = this.clockFn();
    const outputs: Record<string, PlcValue> = {};

    for (const stmt of this.statements) {
      const value = this.evalExpr(stmt.expr, env, nowMs);
      env.set(stmt.target, value);
      this.memory.set(stmt.target, value);
      outputs[stmt.target] = value;
    }

    return outputs;
  }

  private evalExpr(node: ExprNode, env: Map<string, PlcValue>, nowMs: number): PlcValue {
    switch (node.type) {
      case 'literal':
        return node.value;
      case 'var':
        return env.get(node.name) ?? false;
      case 'unary': {
        const operand = this.evalExpr(node.operand, env, nowMs);
        return node.op === 'NOT' ? !Boolean(operand) : -toNumber(operand);
      }
      case 'binary': {
        const left = this.evalExpr(node.left, env, nowMs);
        const right = this.evalExpr(node.right, env, nowMs);
        switch (node.op) {
          case 'AND':
            return Boolean(left) && Boolean(right);
          case 'OR':
            return Boolean(left) || Boolean(right);
          case '=':
            return left === right;
          case '!=':
            return left !== right;
          case '<':
            return toNumber(left) < toNumber(right);
          case '>':
            return toNumber(left) > toNumber(right);
          case '<=':
            return toNumber(left) <= toNumber(right);
          case '>=':
            return toNumber(left) >= toNumber(right);
          case '+':
            return toNumber(left) + toNumber(right);
          case '-':
            return toNumber(left) - toNumber(right);
          case '*':
            return toNumber(left) * toNumber(right);
          case '/': {
            const denom = toNumber(right);
            return denom === 0 ? 0 : toNumber(left) / denom;
          }
          default:
            return false;
        }
      }
      case 'timer': {
        const cond = Boolean(this.evalExpr(node.cond, env, nowMs));
        const presetMs = Math.max(0, toNumber(this.evalExpr(node.presetMs, env, nowMs)));
        let state = this.timers.get(node.siteId);
        if (!state) {
          state = { active: false, startMs: null, output: false };
          this.timers.set(node.siteId, state);
        }

        if (node.kind === 'TON') {
          if (!cond) {
            state.active = false;
            state.startMs = null;
            state.output = false;
          } else {
            if (!state.active || state.startMs === null) {
              state.active = true;
              state.startMs = nowMs;
            }
            state.output = nowMs - state.startMs >= presetMs;
          }
          return state.output;
        }

        // TOF: output turns TRUE immediately when cond is TRUE, stays TRUE for presetMs after cond goes FALSE
        if (cond) {
          state.active = true;
          state.startMs = null;
          state.output = true;
        } else if (state.active) {
          if (state.startMs === null) {
            state.startMs = nowMs;
          }
          if (nowMs - state.startMs >= presetMs) {
            state.active = false;
            state.output = false;
          } else {
            state.output = true;
          }
        } else {
          state.output = false;
        }
        return state.output;
      }
    }
  }
}
