// Raw, intentionally incomplete synthetic files only. No outcome data.
import first from '../../../../docs/evidence/p2/year-Q01.csv?raw'
import second from '../../../../docs/evidence/p2/year-Q02.csv?raw'
import third from '../../../../docs/evidence/p2/year-Q03.csv?raw'
import fourth from '../../../../docs/evidence/p2/year-REF.csv?raw'

export function yearExample() {
  const encoder = new TextEncoder()
  return [first, second, third, fourth].map(s => encoder.encode(s))
}
