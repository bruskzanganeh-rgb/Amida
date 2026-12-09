import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it.each(['en', 'sv'])('%s translations remain valid JSON for the app loader', (locale) => {
  const messages = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'))
  expect(messages.documents.deleteRecordError).toEqual(expect.any(String))
  expect(messages.documents.retryLoad).toEqual(expect.any(String))
})
