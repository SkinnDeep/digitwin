import { sampleDistribution } from './distributions.js';
import type { SeededRng } from './rng.js';
import type { GlobalTable, LabelValue, StationState } from './schema.js';

export type ScriptVal = LabelValue | null | undefined;

export interface FlexScriptContext {
  item: {
    id: number;
    type: string;
    age: number;
    labels: Record<string, LabelValue>;
  };
  sim: {
    time: number;
    wip: number;
    throughput: number;
  };
  station: {
    id: string;
    name: string;
    wip: number;
    state: StationState;
    throughput: number;
  };
  parameters: Record<string, LabelValue>;
  tables: ReadonlyArray<GlobalTable>;
  rng: SeededRng;
  onLog?: (message: string) => void;
}

export interface FlexScriptResult {
  value: ScriptVal;
  routeToNodeId?: string;
  sendToPort?: number;
}

type TokenKind =
  | 'number'
  | 'string'
  | 'ident'
  | 'punct'
  | 'op'
  | 'eof';

interface Token {
  kind: TokenKind;
  value: string;
  pos: number;
}

const TWO_CHAR_OPS = new Set([
  '==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=',
]);
const THREE_CHAR_OPS = new Set(['===', '!==']);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      while (i < len && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i++;
      let out = '';
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < len) {
          i++;
          const esc = source[i]!;
          out += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc;
        } else {
          out += source[i]!;
        }
        i++;
      }
      if (i >= len) throw new SyntaxError(`Unterminated string literal at ${start}`);
      i++;
      tokens.push({ kind: 'string', value: out, pos: start });
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && source[i + 1] !== undefined && source[i + 1]! >= '0' && source[i + 1]! <= '9')) {
      const start = i;
      let sawDot = ch === '.';
      i++;
      while (i < len) {
        const c = source[i]!;
        if (c >= '0' && c <= '9') {
          i++;
        } else if (c === '.' && !sawDot) {
          sawDot = true;
          i++;
        } else {
          break;
        }
      }
      tokens.push({ kind: 'number', value: source.slice(start, i), pos: start });
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$') {
      const start = i++;
      while (i < len) {
        const c = source[i]!;
        if (
          (c >= 'a' && c <= 'z') ||
          (c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') ||
          c === '_' ||
          c === '$'
        ) {
          i++;
        } else {
          break;
        }
      }
      tokens.push({ kind: 'ident', value: source.slice(start, i), pos: start });
      continue;
    }

    const tri = source.slice(i, i + 3);
    if (THREE_CHAR_OPS.has(tri)) {
      tokens.push({ kind: 'op', value: tri, pos: i });
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ kind: 'op', value: two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/%<>!='.includes(ch)) {
      tokens.push({ kind: 'op', value: ch, pos: i });
      i++;
      continue;
    }
    if ('(){}[],.;:?'.includes(ch)) {
      tokens.push({ kind: 'punct', value: ch, pos: i });
      i++;
      continue;
    }
    throw new SyntaxError(`Unexpected character "${ch}" at ${i}`);
  }

  tokens.push({ kind: 'eof', value: '', pos: len });
  return tokens;
}

type Expr =
  | { type: 'literal'; value: ScriptVal }
  | { type: 'ident'; name: string }
  | { type: 'member'; object: Expr; property: string }
  | { type: 'index'; object: Expr; index: Expr }
  | { type: 'unary'; op: '!' | '-' | '+'; arg: Expr }
  | { type: 'binary'; op: string; left: Expr; right: Expr }
  | { type: 'ternary'; test: Expr; consequent: Expr; alternate: Expr }
  | { type: 'assign'; op: string; target: Expr; value: Expr }
  | { type: 'call'; callee: Expr; args: Expr[] };

type Stmt =
  | { type: 'block'; body: Stmt[] }
  | { type: 'let'; name: string; init?: Expr }
  | { type: 'if'; test: Expr; consequent: Stmt; alternate?: Stmt }
  | { type: 'return'; arg?: Expr }
  | { type: 'expr'; expr: Expr };

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos]!;
  }

  private consume(): Token {
    return this.tokens[this.pos++]!;
  }

  private match(kind: TokenKind, value?: string): boolean {
    const t = this.peek();
    if (t.kind !== kind) return false;
    if (value !== undefined && t.value !== value) return false;
    this.pos++;
    return true;
  }

  private expect(kind: TokenKind, value?: string): Token {
    const t = this.peek();
    if (t.kind !== kind || (value !== undefined && t.value !== value)) {
      throw new SyntaxError(`Expected ${value ?? kind}, found "${t.value || t.kind}" at ${t.pos}`);
    }
    return this.consume();
  }

  parseProgram(): Stmt[] {
    const body: Stmt[] = [];
    while (this.peek().kind !== 'eof') {
      if (this.match('punct', ';')) continue;
      body.push(this.parseStmt());
    }
    return body;
  }

  private parseStmt(): Stmt {
    const t = this.peek();
    if (t.kind === 'punct' && t.value === '{') {
      return this.parseBlock();
    }
    if (t.kind === 'ident' && (t.value === 'let' || t.value === 'var' || t.value === 'const')) {
      this.consume();
      const name = this.expect('ident').value;
      const init = this.match('op', '=') ? this.parseExpr() : undefined;
      this.match('punct', ';');
      return { type: 'let', name, init };
    }
    if (t.kind === 'ident' && t.value === 'if') {
      this.consume();
      this.expect('punct', '(');
      const test = this.parseExpr();
      this.expect('punct', ')');
      const consequent = this.parseStmt();
      let alternate: Stmt | undefined;
      if (this.peek().kind === 'ident' && this.peek().value === 'else') {
        this.consume();
        alternate = this.parseStmt();
      }
      return { type: 'if', test, consequent, alternate };
    }
    if (t.kind === 'ident' && t.value === 'return') {
      this.consume();
      const arg =
        this.peek().kind === 'eof' ||
        (this.peek().kind === 'punct' && (this.peek().value === ';' || this.peek().value === '}'))
          ? undefined
          : this.parseExpr();
      this.match('punct', ';');
      return { type: 'return', arg };
    }
    const expr = this.parseExpr();
    this.match('punct', ';');
    return { type: 'expr', expr };
  }

  private parseBlock(): Stmt {
    this.expect('punct', '{');
    const body: Stmt[] = [];
    while (!(this.peek().kind === 'punct' && this.peek().value === '}') && this.peek().kind !== 'eof') {
      if (this.match('punct', ';')) continue;
      body.push(this.parseStmt());
    }
    this.expect('punct', '}');
    return { type: 'block', body };
  }

  private parseExpr(): Expr {
    return this.parseAssign();
  }

  private parseAssign(): Expr {
    const left = this.parseTernary();
    const t = this.peek();
    if (t.kind === 'op' && (t.value === '=' || t.value === '+=' || t.value === '-=' || t.value === '*=' || t.value === '/=')) {
      this.consume();
      const right = this.parseAssign();
      return { type: 'assign', op: t.value, target: left, value: right };
    }
    return left;
  }

  private parseTernary(): Expr {
    const test = this.parseOr();
    if (this.match('punct', '?')) {
      const consequent = this.parseExpr();
      this.expect('punct', ':');
      const alternate = this.parseTernary();
      return { type: 'ternary', test, consequent, alternate };
    }
    return test;
  }

  private parseOr(): Expr {
    let left = this.parseAnd();
    while (this.match('op', '||')) {
      left = { type: 'binary', op: '||', left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): Expr {
    let left = this.parseEquality();
    while (this.match('op', '&&')) {
      left = { type: 'binary', op: '&&', left, right: this.parseEquality() };
    }
    return left;
  }

  private parseEquality(): Expr {
    let left = this.parseCompare();
    while (this.peek().kind === 'op' && ['==', '!=', '===', '!=='].includes(this.peek().value)) {
      const op = this.consume().value;
      left = { type: 'binary', op, left, right: this.parseCompare() };
    }
    return left;
  }

  private parseCompare(): Expr {
    let left = this.parseAdd();
    while (this.peek().kind === 'op' && ['<', '<=', '>', '>='].includes(this.peek().value)) {
      const op = this.consume().value;
      left = { type: 'binary', op, left, right: this.parseAdd() };
    }
    return left;
  }

  private parseAdd(): Expr {
    let left = this.parseMul();
    while (this.peek().kind === 'op' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      left = { type: 'binary', op, left, right: this.parseMul() };
    }
    return left;
  }

  private parseMul(): Expr {
    let left = this.parseUnary();
    while (this.peek().kind === 'op' && (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')) {
      const op = this.consume().value;
      left = { type: 'binary', op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): Expr {
    const t = this.peek();
    if (t.kind === 'op' && (t.value === '!' || t.value === '-' || t.value === '+')) {
      this.consume();
      return { type: 'unary', op: t.value as '!' | '-' | '+', arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary();
    while (true) {
      if (this.match('punct', '.')) {
        const prop = this.expect('ident').value;
        expr = { type: 'member', object: expr, property: prop };
      } else if (this.match('punct', '[')) {
        const index = this.parseExpr();
        this.expect('punct', ']');
        expr = { type: 'index', object: expr, index };
      } else if (this.match('punct', '(')) {
        const args: Expr[] = [];
        if (!(this.peek().kind === 'punct' && this.peek().value === ')')) {
          do {
            args.push(this.parseExpr());
          } while (this.match('punct', ','));
        }
        this.expect('punct', ')');
        expr = { type: 'call', callee: expr, args };
      } else {
        break;
      }
    }
    return expr;
  }

  private parsePrimary(): Expr {
    const t = this.peek();
    if (t.kind === 'number') {
      this.consume();
      return { type: 'literal', value: Number(t.value) };
    }
    if (t.kind === 'string') {
      this.consume();
      return { type: 'literal', value: t.value };
    }
    if (t.kind === 'ident') {
      this.consume();
      if (t.value === 'true') return { type: 'literal', value: true };
      if (t.value === 'false') return { type: 'literal', value: false };
      if (t.value === 'null') return { type: 'literal', value: null };
      return { type: 'ident', name: t.value };
    }
    if (this.match('punct', '(')) {
      const inner = this.parseExpr();
      this.expect('punct', ')');
      return inner;
    }
    throw new SyntaxError(`Unexpected token "${t.value || t.kind}" at ${t.pos}`);
  }
}

const astCache = new Map<string, Stmt[]>();

function compileFlexScript(source: string): Stmt[] {
  const cached = astCache.get(source);
  if (cached) return cached;
  const program = new Parser(tokenize(source)).parseProgram();
  if (astCache.size >= 500) astCache.clear();
  astCache.set(source, program);
  return program;
}

export function validateFlexScript(source: string): { ok: true } | { ok: false; error: string } {
  try {
    compileFlexScript(source);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function toLabelValue(v: unknown): LabelValue {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v;
  if (v === null || v === undefined) return '';
  return String(v);
}

function isTruthy(v: unknown): boolean {
  return Boolean(v);
}

const ITEM_HANDLE = Symbol('item');
const PARAM_HANDLE = Symbol('param');
const SIM_HANDLE = Symbol('sim');
const STATION_HANDLE = Symbol('station');

interface ReturnSignal {
  value: ScriptVal;
}

export function executeFlexScript(source: string, ctx: FlexScriptContext): FlexScriptResult {
  const program = compileFlexScript(source);
  const env = new Map<string, unknown>();
  let steps = 0;
  const MAX_STEPS = 2000;
  let routeToNodeId: string | undefined;
  let sendToPort: number | undefined;

  const stepGuard = () => {
    if (++steps > MAX_STEPS) {
      throw new Error(`FlexScript exceeded step limit (${MAX_STEPS})`);
    }
  };

  const findTable = (name: unknown): GlobalTable | undefined => {
    const target = String(name ?? '');
    return ctx.tables.find((t) => t.name === target || t.id === target);
  };

  const fns: Record<string, (...args: unknown[]) => unknown> = {
    getLabel: (key, fallback = null) => {
      const k = String(key ?? '');
      if (k === 'id') return ctx.item.id;
      if (k === 'type') return ctx.item.type;
      if (k === 'age') return ctx.item.age;
      return k in ctx.item.labels ? ctx.item.labels[k] : (fallback as ScriptVal);
    },
    setLabel: (key, val) => {
      const k = String(key ?? '');
      const clean = toLabelValue(val);
      if (k === 'type') ctx.item.type = String(clean);
      else ctx.item.labels[k] = clean;
      return clean;
    },
    param: (name, fallback = 0) => {
      const k = String(name ?? '');
      return k in ctx.parameters ? ctx.parameters[k] : (fallback as ScriptVal);
    },
    getParam: (name, fallback = 0) => {
      const k = String(name ?? '');
      return k in ctx.parameters ? ctx.parameters[k] : (fallback as ScriptVal);
    },
    setParam: (name, val) => {
      const k = String(name ?? '');
      const clean = toLabelValue(val);
      ctx.parameters[k] = clean;
      return clean;
    },
    table: (tableName, rowIdx, colNameOrIdx) => {
      const tbl = findTable(tableName);
      if (!tbl) return null;
      const rIdx = Math.trunc(Number(rowIdx));
      if (rIdx < 0 || rIdx >= tbl.rows.length) return null;
      const cIdx =
        typeof colNameOrIdx === 'number'
          ? Math.trunc(colNameOrIdx)
          : tbl.columns.indexOf(String(colNameOrIdx ?? ''));
      if (cIdx < 0 || cIdx >= tbl.rows[rIdx]!.length) return null;
      return tbl.rows[rIdx]![cIdx];
    },
    lookup: (tableName, matchCol, matchVal, returnCol) => {
      const tbl = findTable(tableName);
      if (!tbl) return null;
      const mIdx =
        typeof matchCol === 'number' ? Math.trunc(matchCol) : tbl.columns.indexOf(String(matchCol ?? ''));
      const rIdx =
        typeof returnCol === 'number' ? Math.trunc(returnCol) : tbl.columns.indexOf(String(returnCol ?? ''));
      if (mIdx < 0 || rIdx < 0) return null;
      const row = tbl.rows.find((r) => r[mIdx] === matchVal || String(r[mIdx]) === String(matchVal));
      return row ? row[rIdx] : null;
    },
    tableRows: (tableName) => findTable(tableName)?.rows.length ?? 0,
    random: () => ctx.rng.nextFloat(),
    uniform: (min = 0, max = 1) =>
      sampleDistribution({ type: 'uniform', min: Number(min), max: Number(max) }, ctx.rng),
    triangular: (min = 1, mode = 2, max = 3) =>
      sampleDistribution(
        { type: 'triangular', min: Number(min), mode: Number(mode), max: Number(max) },
        ctx.rng,
      ),
    normal: (mean = 1, sd = 0.2) =>
      sampleDistribution(
        { type: 'normal', mean: Number(mean), stdDev: Math.max(1e-6, Number(sd)), min: 0 },
        ctx.rng,
      ),
    exponential: (mean = 1) =>
      sampleDistribution({ type: 'exponential', rate: 1 / Math.max(1e-6, Number(mean)) }, ctx.rng),
    bernoulli: (p = 0.5) => ctx.rng.nextFloat() < Number(p),
    min: (...args) => Math.min(...args.map(Number)),
    max: (...args) => Math.max(...args.map(Number)),
    abs: (x) => Math.abs(Number(x)),
    round: (x) => Math.round(Number(x)),
    floor: (x) => Math.floor(Number(x)),
    ceil: (x) => Math.ceil(Number(x)),
    routeTo: (nodeId) => {
      routeToNodeId = String(nodeId ?? '');
      return routeToNodeId;
    },
    sendToPort: (portIndex) => {
      sendToPort = Math.max(0, Math.trunc(Number(portIndex)));
      return sendToPort;
    },
    log: (...args) => {
      const msg = args.map((a) => String(a ?? '')).join(' ');
      ctx.onLog?.(msg);
      return msg;
    },
  };

  const readMember = (target: unknown, prop: string): unknown => {
    if (target === ITEM_HANDLE) {
      if (prop === 'id') return ctx.item.id;
      if (prop === 'type') return ctx.item.type;
      if (prop === 'age') return ctx.item.age;
      if (prop === 'labels') return ctx.item.labels;
      return ctx.item.labels[prop] ?? null;
    }
    if (target === PARAM_HANDLE) {
      return ctx.parameters[prop] ?? 0;
    }
    if (target === SIM_HANDLE) {
      if (prop === 'time') return ctx.sim.time;
      if (prop === 'wip') return ctx.sim.wip;
      if (prop === 'throughput') return ctx.sim.throughput;
      return null;
    }
    if (target === STATION_HANDLE) {
      if (prop === 'id') return ctx.station.id;
      if (prop === 'name') return ctx.station.name;
      if (prop === 'wip') return ctx.station.wip;
      if (prop === 'state') return ctx.station.state;
      if (prop === 'throughput') return ctx.station.throughput;
      return null;
    }
    if (target && typeof target === 'object') {
      return (target as Record<string, unknown>)[prop];
    }
    return undefined;
  };

  const writeMember = (target: unknown, prop: string, rawVal: unknown): LabelValue => {
    const clean = toLabelValue(rawVal);
    if (target === ITEM_HANDLE) {
      if (prop === 'type') ctx.item.type = String(clean);
      else if (prop !== 'id' && prop !== 'age' && prop !== 'labels') ctx.item.labels[prop] = clean;
      return clean;
    }
    if (target === PARAM_HANDLE) {
      ctx.parameters[prop] = clean;
      return clean;
    }
    if (target && typeof target === 'object') {
      (target as Record<string, unknown>)[prop] = clean;
    }
    return clean;
  };

  const evalExpr = (node: Expr): unknown => {
    stepGuard();
    switch (node.type) {
      case 'literal':
        return node.value;
      case 'ident': {
        if (env.has(node.name)) return env.get(node.name);
        if (node.name === 'item') return ITEM_HANDLE;
        if (node.name === 'param') return PARAM_HANDLE;
        if (node.name === 'sim') return SIM_HANDLE;
        if (node.name === 'station') return STATION_HANDLE;
        if (node.name in fns) return fns[node.name];
        return undefined;
      }
      case 'member':
        return readMember(evalExpr(node.object), node.property);
      case 'index': {
        const obj = evalExpr(node.object);
        const key = String(evalExpr(node.index) ?? '');
        return readMember(obj, key);
      }
      case 'unary': {
        const v = evalExpr(node.arg);
        if (node.op === '!') return !isTruthy(v);
        if (node.op === '-') return -Number(v);
        return +Number(v);
      }
      case 'binary': {
        if (node.op === '&&') {
          const l = evalExpr(node.left);
          return isTruthy(l) ? evalExpr(node.right) : l;
        }
        if (node.op === '||') {
          const l = evalExpr(node.left);
          return isTruthy(l) ? l : evalExpr(node.right);
        }
        const l = evalExpr(node.left);
        const r = evalExpr(node.right);
        switch (node.op) {
          case '+':
            return typeof l === 'string' || typeof r === 'string'
              ? `${l ?? ''}${r ?? ''}`
              : Number(l) + Number(r);
          case '-':
            return Number(l) - Number(r);
          case '*':
            return Number(l) * Number(r);
          case '/':
            return Number(r) === 0 ? 0 : Number(l) / Number(r);
          case '%':
            return Number(r) === 0 ? 0 : Number(l) % Number(r);
          case '<':
            return (l as number) < (r as number);
          case '<=':
            return (l as number) <= (r as number);
          case '>':
            return (l as number) > (r as number);
          case '>=':
            return (l as number) >= (r as number);
          case '==':
          case '===':
            return l === r;
          case '!=':
          case '!==':
            return l !== r;
          default:
            return undefined;
        }
      }
      case 'ternary':
        return isTruthy(evalExpr(node.test)) ? evalExpr(node.consequent) : evalExpr(node.alternate);
      case 'assign': {
        const rhs = evalExpr(node.value);
        const applyOp = (curr: unknown) => {
          if (node.op === '=') return rhs;
          if (node.op === '+=') {
            return typeof curr === 'string' || typeof rhs === 'string'
              ? `${curr ?? ''}${rhs ?? ''}`
              : Number(curr ?? 0) + Number(rhs);
          }
          if (node.op === '-=') return Number(curr ?? 0) - Number(rhs);
          if (node.op === '*=') return Number(curr ?? 0) * Number(rhs);
          if (node.op === '/=') return Number(rhs) === 0 ? 0 : Number(curr ?? 0) / Number(rhs);
          return rhs;
        };
        if (node.target.type === 'ident') {
          const next = applyOp(env.get(node.target.name));
          env.set(node.target.name, next);
          return next;
        }
        if (node.target.type === 'member') {
          const obj = evalExpr(node.target.object);
          const next = applyOp(readMember(obj, node.target.property));
          return writeMember(obj, node.target.property, next);
        }
        if (node.target.type === 'index') {
          const obj = evalExpr(node.target.object);
          const prop = String(evalExpr(node.target.index) ?? '');
          const next = applyOp(readMember(obj, prop));
          return writeMember(obj, prop, next);
        }
        throw new SyntaxError('Invalid assignment target in FlexScript');
      }
      case 'call': {
        let fn: unknown;
        if (node.callee.type === 'ident' && node.callee.name === 'param') {
          fn = fns.param;
        } else {
          fn = evalExpr(node.callee);
        }
        if (typeof fn !== 'function') {
          throw new Error('Attempted to call non-function in FlexScript');
        }
        const args = node.args.map((a) => evalExpr(a));
        return (fn as (...a: unknown[]) => unknown)(...args);
      }
    }
  };

  let lastValue: ScriptVal = undefined;

  const execStmt = (stmt: Stmt): ReturnSignal | undefined => {
    stepGuard();
    switch (stmt.type) {
      case 'block': {
        for (const inner of stmt.body) {
          const sig = execStmt(inner);
          if (sig) return sig;
        }
        return undefined;
      }
      case 'let':
        env.set(stmt.name, stmt.init ? evalExpr(stmt.init) : undefined);
        return undefined;
      case 'if':
        if (isTruthy(evalExpr(stmt.test))) {
          return execStmt(stmt.consequent);
        }
        if (stmt.alternate) {
          return execStmt(stmt.alternate);
        }
        return undefined;
      case 'return': {
        const val = stmt.arg ? (evalExpr(stmt.arg) as ScriptVal) : undefined;
        return { value: val };
      }
      case 'expr':
        lastValue = evalExpr(stmt.expr) as ScriptVal;
        return undefined;
    }
  };

  for (const stmt of program) {
    const sig = execStmt(stmt);
    if (sig) {
      return { value: sig.value, routeToNodeId, sendToPort };
    }
  }
  return { value: lastValue, routeToNodeId, sendToPort };
}
