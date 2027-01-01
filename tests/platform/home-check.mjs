import { homeFailureCategory } from '../../packages/contracts/online.ts'

// Only the names of reviewed checks and exact enumeration matches may be logged.
// No user-provided text, stack, screenshot or response body.
export async function checkHomeAlert(board, stage) {
  const label = { first: 'First query', home: 'Favorites', refresh: 'Manual refresh' }
  if (!Object.hasOwn(label, stage)) throw Error('unknown check')
  const error = board.getByRole('alert')
  if (!(await error.count())) return
  const code = await error.first().getAttribute('data-quote-issue')
  console.error(label[stage], 'stopped', homeFailureCategory(code))
  throw Error('no verification')
}
