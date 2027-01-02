// Only historic versions actually covered by the backup and migration fixtures.
// An unreviewed version must fail before either disposable profile is opened.
import { strict as assert } from 'node:assert'

const schemas = new Map(
  [
    ['4', 4],
    ['5', 4],
    ['6', 4],
    ['7', 4],
    ['7.1', 4],
    ['8', 4],
    ['9', 5],
    ['9.1', 5],
    ['9.2', 5],
    ['9.3', 5],
    ['9.4', 5],
    ['9.5', 5],
    ['9.6', 5],
    ['9.7', 5],
    ['9.8', 5],
    ['9.9', 5],
    ['9.10', 5],
    ['9.11', 5],
  ].map(([suffix, schema]) => ['1.0.0-alpha.1.p1.' + suffix, schema]),
)

export function schema(version) {
  assert.ok(schemas.has(version), 'Unknown preview database version')
  return schemas.get(version)
}

export function upgrading(previous, current) {
  schema(previous)
  schema(current)
  const versions = [...schemas.keys()]
  assert.ok(
    versions.indexOf(previous) < versions.indexOf(current),
    'Expected an upgrade across tested releases',
  )
}
