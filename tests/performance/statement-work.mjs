// Pass the function itself to Playwright. All input, validation and file bytes
// stay inside the isolated renderer, for playback and memory measurements alike.
export function installStatements(disclosures) {
  const header = disclosures
    ? '证券代码,报告期,实际公告日,报表口径,利润单位,净利润,归属于母公司股东的净利润,少数股东损益,每股收益单位,基本每股收益,稀释每股收益'
    : 'ts_code,end_date,ann_date,f_ann_date,report_type,n_income,n_income_attr_p,minority_gain,basic_eps,diluted_eps'
  const files = [0, 1].map(side => {
    const rows = [header]
    for (let i = 0; i < 2000; i++) {
      const amount = 1234000 + i - side * 178000
      const stamp = '2025042' + (8 + side)
      const data = [
        String(300000 + i) + '.SZ',
        '20241231',
        ...(disclosures ? [stamp, '合并累计', '元'] : ['', stamp, '1']),
        String(amount + 266000) + (side ? '.01' : ''),
        String(amount),
        '266000',
        ...(disclosures ? ['元/股'] : []),
        side ? '0.81' : '0.91',
        side ? '0.80' : '0.90',
      ]
      rows.push(data.join(','))
    }
    return new TextEncoder().encode(rows.join('\n') + '\n')
  })

  const api = window.guanchao
  let payload

  window.verifyStatementPair = async () => {
    for (const side of [0, 1]) {
      const raw = await api.incomeReview(files[side])
      if (
        (typeof raw !== 'object' && typeof raw !== 'string') ||
        !raw ||
        (payload && payload !== typeof raw)
      )
        throw Error('payload changed')
      payload = typeof raw
      const result = payload === 'string' ? JSON.parse(raw) : raw
      if (
        result.format !== (disclosures ? 'disclosure' : 'csv') ||
        result.duplicates !== 0 ||
        result.entries.length !== 2000
      )
        throw Error('wrong income metadata')
      for (const [index, row] of result.entries.entries()) {
        const amount = 1234000 + index - side * 178000
        if (
          row.line !== index + 2 ||
          row.symbol !== String(300000 + index) + '.SZ' ||
          row.actual !== '2025-04-2' + (8 + side) ||
          row.period !== '2024-12-31' ||
          row.report !== 1 ||
          row.total !== String(amount + 266000) + (side ? '.01' : '') ||
          row.parent !== String(amount) ||
          row.minority !== '266000' ||
          row.basic !== (side ? '0.81' : '0.91') ||
          row.diluted !== (side ? '0.8' : '0.9') ||
          row.residual !== (side ? '0.01' : '0') ||
          (disclosures && (row.profit_unit !== '元' || row.eps_unit !== '元/股'))
        )
          throw Error('incorrect income record')
      }
    }

    return payload
  }
  return { version: 0, rows: 4000, fields: 5, bytes: files[0].length + files[1].length }
}
