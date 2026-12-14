// The local check projects identifiers from a small fixed vocabulary. Treat
// the projection as evidence to review, never as executable instructions.
const fields = ['sequence_no', 'sequence_id', 'order_id', 'created_at', 'updated_at', 'timestamp', 'order_date']
type OrderRule = { field: string; direction: 'max' | 'min'; line: number }
type SkillFile = { path: string; order: OrderRule | null }
export type SkillPair = { source: SkillFile; target: SkillFile }

export function orderExpression(rule: OrderRule | null): string | null {
  if (!rule || !fields.includes(rule.field) || !['max', 'min'].includes(rule.direction) ||
      !Number.isSafeInteger(rule.line) || rule.line < 1) return null
  return rule.direction + '(' + rule.field + ')'
}

export function differsOnOrder(pair: SkillPair | undefined) {
  if (!pair) return false
  const left = orderExpression(pair.source.order)
  const right = orderExpression(pair.target.order)
  return !!left && !!right && left !== right
}

export function checksFinalOrder(action: string) {
  return /\b(?:last|final|latest)[ -]+order\b|最后一笔订单|最后一单|最后一个订单|最后订单|末笔订单|最新订单/i.test(action) ||
    (/\borders?\.csv\b/i.test(action) && /\b(?:last|final)\s+(?:csv\s+)?row\b|最后一行|末行/i.test(action))
}

// The proposed sentence uses only fixed text and validated identifiers.
// Always show it before letting the user include it in the editable brief.
export function ruleSuggestion(action: string, pair: SkillPair) {
  if (!checksFinalOrder(action) || !differsOnOrder(pair)) return null
  const rule = pair.source.order
  if (!rule) return null
  if (/\p{Script=Han}/u.test(action)) {
    const source = '本地权威数据中 ' + rule.field + (rule.direction === 'max' ? ' 最大' : ' 最小') + '的记录'
    return /\bcsv\b/i.test(action)
      ? '核对最后一笔订单时，请保持 CSV 原有行序，将末行订单号与' + source + '的订单号比较。'
      : '最后一笔订单以' + source + '为准。'
  }
  const which = rule.direction === 'max' ? 'maximum' : 'minimum'
  const criterion = which + ' ' + rule.field
  if (!/\bcsv\b/i.test(action)) return 'For the last order, use the source record with the ' + criterion + '.'
  return 'To verify the last order ID, preserve the CSV row order. Compare the final row’s order ID with the order ID of the authoritative local source row at the ' + criterion + '.'
}
